use crate::agy_bridge::{
    detect_agy_executable, identity, ingest_poll, verified_poll, PollOrigin, VerifiedPoll,
};
use crate::{cdp_collector::broadcast_state, AppState};
use chrono::Utc;
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub(crate) async fn query(path: &Path, args: &[&str]) -> Result<String, String> {
    let mut child = tokio::process::Command::new(path);
    child
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    child.creation_flags(0x08000000);
    let output = tokio::time::timeout(Duration::from_secs(30), child.output())
        .await
        .map_err(|_| "Antigravity 查询超时，保留上次记录")?
        .map_err(|_| "无法启动 Antigravity CLI")?;
    if !output.status.success() {
        return Err(if args[0] == "login" {
            "无法确认 Antigravity CLI 登录状态，请检查客户端。已保留上次记录"
        } else {
            "Antigravity 暂时无法返回额度"
        }
        .into());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

// Reuse the switch probe as the first check. Always verify again after reading usage.
async fn collect(
    observed: &mut Option<String>,
    probe: Option<(PathBuf, String)>,
    mut run: impl AsyncFnMut(&Path, &[&str]) -> Result<String, String>,
) -> Result<VerifiedPoll, String> {
    let (path, before) = match probe {
        Some(checked) => checked,
        None => {
            let path = detect_agy_executable().ok_or("未检测到 Antigravity CLI")?;
            let before = run(&path, &["login", "--status"]).await?;
            (path, before)
        }
    };
    *observed = Some(identity(&before).ok_or("无法确认 Antigravity 登录邮箱")?);
    let usage = run(&path, &["usage", "--json"]).await?;
    let credits = run(&path, &["-p", "/credits", "--output-format", "json"])
        .await
        .ok();
    let after = run(&path, &["login", "--status"]).await?;
    verified_poll(&before, &usage, credits.as_deref(), &after)
}

#[tokio::test]
async fn switch_reuses_first_check_but_requires_matching_final_login() {
    for (after, valid) in [("b", true), ("a", false)] {
        let mut calls = Vec::new();
        let mut observed = None;
        let probe = (
            PathBuf::from("mock-only"),
            "Signed in as b@example.org".into(),
        );
        let result = collect(&mut observed, Some(probe), async |path: &Path, args: &[&str]| {
            assert_eq!(path, Path::new("mock-only"));
            calls.push(args.join(" "));
            match args {
                ["usage", "--json"] => Ok(r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"buckets":[{"id":"gemini-5h","remaining_fraction":0}]}]}}}"#.into()),
                ["-p", "/credits", "--output-format", "json"] => Err("offline".into()),
                ["login", "--status"] => Ok(format!("Signed in as {after}@example.org")),
                _ => panic!("unexpected command"),
            }
        }).await;
        assert_eq!(
            calls,
            [
                "usage --json",
                "-p /credits --output-format json",
                "login --status"
            ]
        );
        assert_eq!(result.is_ok(), valid);
    }
}

pub(crate) enum Probe {
    Open,
    Visible,
    Hidden,
}

fn begin_probe(store: &mut crate::store::AppStore, reason: Probe, now: Instant) -> bool {
    if store.agy_polling || !store.config.auto_refresh_enabled {
        return false;
    }
    // Allow a little jitter on minute ticks. Opening/focus takes priority over idle backoff.
    let gap = match reason {
        Probe::Open => 5,
        Probe::Visible => 55,
        Probe::Hidden => 295,
    };
    if store
        .agy_last_probe
        .is_some_and(|last| now.duration_since(last) < Duration::from_secs(gap))
    {
        return false;
    }
    store.agy_last_probe = Some(now);
    true
}

#[test]
fn hidden_checks_are_sparse_but_opening_checks_promptly() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = crate::store::AppStore::load_from_dir(dir.path()).unwrap();
    store.config.auto_refresh_enabled = true;
    let start = Instant::now();
    let mut checks = 0;
    for minute in 0..60 {
        if begin_probe(
            &mut store,
            Probe::Hidden,
            start + Duration::from_secs(minute * 60),
        ) {
            checks += 1;
        }
    }
    assert_eq!(checks, 12);
    let opened = start + Duration::from_secs(56 * 60);
    assert!(begin_probe(&mut store, Probe::Open, opened));
    assert!(!begin_probe(
        &mut store,
        Probe::Open,
        opened + Duration::from_secs(2)
    ));
    assert!(begin_probe(
        &mut store,
        Probe::Open,
        opened + Duration::from_secs(6)
    ));
    assert!(begin_probe(
        &mut store,
        Probe::Visible,
        opened + Duration::from_secs(62)
    ));
    store.config.auto_refresh_enabled = false;
    assert!(!begin_probe(
        &mut store,
        Probe::Open,
        opened + Duration::from_secs(180)
    ));
}

// The minute tick checks only the CLI identity. Unchanged accounts keep their quota interval.
pub(crate) async fn check_switch<R: Runtime>(app: &AppHandle<R>, reason: Probe) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let started = Instant::now();
    let previous = {
        let Ok(mut store) = state.store.lock() else {
            return;
        };
        if !begin_probe(&mut store, reason, started) {
            return;
        }
        store.agy_observed_email.clone()
    };
    let probe = match detect_agy_executable() {
        Some(path) => query(&path, &["login", "--status"])
            .await
            .ok()
            .map(|raw| (path, raw)),
        None => None,
    };
    let current = probe.as_ref().and_then(|(_, raw)| identity(raw));
    let refresh = current.is_some();
    {
        let Ok(mut store) = state.store.lock() else {
            return;
        };
        // A full refresh may have completed while the identity command was running.
        if store.agy_last_probe != Some(started)
            || !observe_login(&mut store, previous.as_deref(), current)
        {
            return;
        }
        store.agy_polling = refresh;
    }
    if refresh {
        run_poll(app, probe);
    } else {
        broadcast_state(app, false);
    }
}

fn observe_login(
    store: &mut crate::store::AppStore,
    previous: Option<&str>,
    current: Option<String>,
) -> bool {
    if store.agy_polling
        || !store.config.auto_refresh_enabled
        || store.agy_observed_email.as_deref() != previous
        || current.as_deref() == previous
    {
        return false;
    }
    store.agy_poll_error = Some(if current.is_some() {
        "检测到账号切换，正在核对额度".into()
    } else {
        "无法确认当前登录账号，已保留历史记录".into()
    });
    store.agy_observed_email = current;
    true
}

#[test]
fn switch_check_respects_pause_and_discards_stale_results() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = crate::store::AppStore::load_from_dir(dir.path()).unwrap();
    let a = Some("a@example.org");
    let b = Some("b@example.org".to_string());
    store.agy_observed_email = a.map(str::to_owned);
    store.config.auto_refresh_enabled = false;
    assert!(!observe_login(&mut store, a, b.clone()));
    store.config.auto_refresh_enabled = true;
    store.agy_polling = true;
    assert!(!observe_login(&mut store, a, b.clone()));
    store.agy_polling = false;
    assert!(!observe_login(&mut store, a, a.map(str::to_owned)));
    assert!(observe_login(&mut store, a, b.clone()));
    assert!(!observe_login(&mut store, a, None));
    assert!(!observe_login(&mut store, b.as_deref(), b.clone()));
    assert!(observe_login(&mut store, b.as_deref(), None));
    assert!(!observe_login(&mut store, None, None));
    assert!(observe_login(&mut store, None, a.map(str::to_owned)));
    assert!(store.state.accounts.is_empty());
}

// Queries run outside the store lock. Collapse overlapping startup, timer and toolbar requests.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    {
        let Ok(mut store) = state.store.lock() else {
            return;
        };
        if store.agy_polling {
            return;
        }
        store.agy_polling = true;
        store.agy_last_probe = Some(Instant::now());
        // Keep the previous failure visible until the new identity is verified.
    }
    run_poll(app, None);
}

fn run_poll<R: Runtime>(app: &AppHandle<R>, probe: Option<(PathBuf, String)>) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        broadcast_state(&handle, false);
        let mut observed = None;
        let result = collect(&mut observed, probe, query).await;
        let state = handle.state::<AppState>();
        let saved = {
            let Ok(mut store) = state.store.lock() else {
                return;
            };
            store.agy_polling = false;
            store.agy_observed_email = observed;
            let result = result.and_then(|inbox| {
                let mut next = store.state.clone();
                let mut cfg = store.config.clone();
                let outcome =
                    ingest_poll(&mut next, PollOrigin::Local(&mut cfg), inbox, Utc::now())?;
                if outcome.updated_account_id.is_none() {
                    return Err("无法确认 Antigravity 账号".into());
                }
                crate::store::write_atomic_json(&store.data_dir.join("state.json"), &next)
                    .map_err(|_| "无法保存 Antigravity 用量")?;
                store.state = next;
                if outcome.config_changed {
                    store.config = cfg;
                    store
                        .save_config_atomic()
                        .map_err(|_| "无法保存 Antigravity 账号配置")?;
                }
                Ok(())
            });
            store.agy_poll_error = result.err();
            store.agy_poll_error.is_none()
        };
        broadcast_state(&handle, saved);
    });
}

pub(crate) fn extract_first_https_url(text: &str) -> Option<String> {
    let start = text.find("https://")?;
    let rest = &text[start..];
    let end = rest
        .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`'))
        .unwrap_or(rest.len());
    let candidate = rest[..end].trim_end_matches(['.', ',', ';', ')', ']', '}', '!', '?']);
    (candidate.len() > "https://".len()).then(|| candidate.to_string())
}

#[derive(Default)]
pub struct AgyLoginController {
    busy: AtomicBool,
    cancel_tx: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    code_tx: Mutex<Option<tokio::sync::oneshot::Sender<String>>>,
}

impl AgyLoginController {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn try_begin(
        &self,
    ) -> Option<(
        tokio::sync::oneshot::Receiver<()>,
        tokio::sync::oneshot::Receiver<String>,
    )> {
        if self
            .busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return None;
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        let (code_tx, code_rx) = tokio::sync::oneshot::channel();
        if let Ok(mut guard) = self.cancel_tx.lock() {
            *guard = Some(tx);
        }
        if let Ok(mut guard) = self.code_tx.lock() {
            *guard = Some(code_tx);
        }
        Some((rx, code_rx))
    }

    pub fn submit_code(&self, code: String) -> Result<(), String> {
        let trimmed = code.trim().to_string();
        if trimmed.is_empty() {
            return Err("请粘贴或输入授权码".to_string());
        }
        let tx = self.code_tx.lock().ok().and_then(|mut guard| guard.take());
        let Some(sender) = tx else {
            return Err("当前未处于等待授权码状态".to_string());
        };
        sender
            .send(trimmed)
            .map_err(|_| "当前登录流程已结束，请重试".to_string())
    }

    pub fn cancel(&self) -> bool {
        let tx = self.cancel_tx.lock().ok().and_then(|mut guard| guard.take());
        if let Ok(mut guard) = self.code_tx.lock() {
            *guard = None;
        }
        let had = tx.is_some();
        if let Some(sender) = tx {
            let _ = sender.send(());
        }
        self.busy.store(false, Ordering::SeqCst);
        had
    }

    pub fn finish(&self) {
        if let Ok(mut guard) = self.cancel_tx.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = self.code_tx.lock() {
            *guard = None;
        }
        self.busy.store(false, Ordering::SeqCst);
    }

    pub fn is_busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }
}

fn emit_notify<R: Runtime>(app: &AppHandle<R>, kind: &str, text: impl Into<String>) {
    let _ = app.emit(
        "qp://notify",
        serde_json::json!({ "kind": kind, "text": text.into() }),
    );
}

fn set_login_busy_and_broadcast<R: Runtime>(app: &AppHandle<R>, busy: bool, ping_cloud: bool) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut store) = state.store.lock() {
            store.agy_login_busy = busy;
            if !busy {
                store.agy_login_url = None;
            }
        }
    }
    broadcast_state(app, ping_cloud);
}

async fn finish_successful_login<R: Runtime>(handle: &AppHandle<R>, expected: Option<&str>) {
    let mut observed = None;
    let poll_res = collect(&mut observed, None, query).await;
    let mut synced_email: Option<String> = None;
    let mut save_err: Option<String> = None;

    if let Some(st) = handle.try_state::<AppState>() {
        if let Ok(mut store) = st.store.lock() {
            store.agy_observed_email = observed.clone();
            match poll_res.and_then(|inbox| {
                let mut next = store.state.clone();
                let mut cfg = store.config.clone();
                let res = ingest_poll(&mut next, PollOrigin::Local(&mut cfg), inbox, Utc::now())?;
                if res.updated_account_id.is_none() {
                    return Err("无法确认登录后的 Antigravity 账号".into());
                }
                crate::store::write_atomic_json(&store.data_dir.join("state.json"), &next)
                    .map_err(|_| "无法保存 Antigravity 用量".to_string())?;
                store.state = next;
                if res.config_changed {
                    store.config = cfg;
                    store
                        .save_config_atomic()
                        .map_err(|_| "无法保存 Antigravity 账号配置".to_string())?;
                }
                synced_email = res.active_email;
                Ok(())
            }) {
                Ok(()) => store.agy_poll_error = None,
                Err(err) => {
                    store.agy_poll_error = Some(err.clone());
                    save_err = Some(err);
                }
            }
        }
        st.agy_login.finish();
    }

    set_login_busy_and_broadcast(handle, false, save_err.is_none());

    if let Some(err) = save_err {
        emit_notify(handle, "error", err);
    } else if let Some(actual) = synced_email {
        if expected.is_some_and(|exp| exp != actual) {
            emit_notify(
                handle,
                "info",
                format!("已完成登录（当前为 {}），已按实际账号同步", actual),
            );
        } else {
            emit_notify(
                handle,
                "info",
                format!("Antigravity 已登录 {} 并同步额度", actual),
            );
        }
    } else {
        emit_notify(handle, "info", "Antigravity 登录并同步完成");
    }
}

pub fn start_login<R: Runtime>(
    app: &AppHandle<R>,
    account_id: Option<String>,
    target_email: Option<String>,
) -> Result<(), String> {
    let Some(state) = app.try_state::<AppState>() else {
        return Err("应用状态尚未就绪".to_string());
    };
    let path = detect_agy_executable().ok_or_else(|| "未检测到 Antigravity CLI".to_string())?;
    let (no_browser, bound_dir) = {
        let guard = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        let bound = account_id
            .as_deref()
            .and_then(|id| guard.config.chrome_profile_bindings.get(id).cloned());
        (guard.config.agy_login_no_browser, bound)
    };
    let Some((cancel_rx, code_rx)) = state.agy_login.try_begin() else {
        return Err("已有 Antigravity 登录正在进行中".to_string());
    };

    set_login_busy_and_broadcast(app, true, false);
    let handle = app.clone();
    let expected = target_email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());

    tauri::async_runtime::spawn(async move {
        if no_browser {
            let mut cmd = tokio::process::Command::new(&path);
            cmd.args(["login", "--no-browser"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true);
            #[cfg(windows)]
            cmd.creation_flags(0x08000000);

            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(err) => {
                    if let Some(st) = handle.try_state::<AppState>() {
                        st.agy_login.finish();
                    }
                    set_login_busy_and_broadcast(&handle, false, false);
                    emit_notify(&handle, "error", format!("无法启动 Antigravity 登录: {}", err));
                    return;
                }
            };

            if let Some(mut stdin) = child.stdin.take() {
                tokio::spawn(async move {
                    if let Ok(code) = code_rx.await {
                        use tokio::io::AsyncWriteExt;
                        let line = format!("{}\n", code.trim());
                        let _ = stdin.write_all(line.as_bytes()).await;
                        let _ = stdin.flush().await;
                    }
                    drop(stdin);
                });
            }

            let (out_tx, mut out_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
            if let Some(mut stdout) = child.stdout.take() {
                let tx = out_tx.clone();
                tokio::spawn(async move {
                    use tokio::io::AsyncReadExt;
                    let mut buf = [0u8; 1024];
                    while let Ok(n) = stdout.read(&mut buf).await {
                        if n == 0 {
                            break;
                        }
                        let _ = tx.send(String::from_utf8_lossy(&buf[..n]).into_owned());
                    }
                });
            }
            if let Some(mut stderr) = child.stderr.take() {
                let tx = out_tx.clone();
                tokio::spawn(async move {
                    use tokio::io::AsyncReadExt;
                    let mut buf = [0u8; 1024];
                    while let Ok(n) = stderr.read(&mut buf).await {
                        if n == 0 {
                            break;
                        }
                        let _ = tx.send(String::from_utf8_lossy(&buf[..n]).into_owned());
                    }
                });
            }
            drop(out_tx);

            let url_handle = handle.clone();
            let log_task = tokio::spawn(async move {
                let mut text = String::new();
                let mut url_found = false;
                while let Some(chunk) = out_rx.recv().await {
                    text.push_str(&chunk);
                    if text.len() > 16384 {
                        let drain_to = text.len() - 8192;
                        if let Some((idx, _)) = text.char_indices().find(|(i, _)| *i >= drain_to) {
                            text.drain(..idx);
                        }
                    }
                    if !url_found {
                        if let Some(url) = extract_first_https_url(&text) {
                            url_found = true;
                            if let Some(st) = url_handle.try_state::<AppState>() {
                                if let Ok(mut store) = st.store.lock() {
                                    store.agy_login_url = Some(url.clone());
                                }
                            }
                            broadcast_state(&url_handle, false);
                            let _ = url_handle.emit(
                                "qp://agy-login-url",
                                serde_json::json!({ "url": url }),
                            );
                        }
                    }
                }
                text
            });

            enum NoBrowserOutcome {
                Completed(std::io::Result<std::process::ExitStatus>),
                Cancelled,
                TimedOut,
            }

            let outcome = tokio::select! {
                res = child.wait() => NoBrowserOutcome::Completed(res),
                _ = cancel_rx => NoBrowserOutcome::Cancelled,
                _ = tokio::time::sleep(Duration::from_secs(180)) => NoBrowserOutcome::TimedOut,
            };

            match outcome {
                NoBrowserOutcome::Cancelled => {
                    drop(child);
                    if let Some(st) = handle.try_state::<AppState>() {
                        st.agy_login.finish();
                    }
                    set_login_busy_and_broadcast(&handle, false, false);
                    emit_notify(&handle, "info", "已取消 Antigravity 登录");
                }
                NoBrowserOutcome::TimedOut => {
                    drop(child);
                    if let Some(st) = handle.try_state::<AppState>() {
                        st.agy_login.finish();
                    }
                    set_login_busy_and_broadcast(&handle, false, false);
                    emit_notify(&handle, "error", "Antigravity 登录超时，请重试");
                }
                NoBrowserOutcome::Completed(Err(err)) => {
                    if let Some(st) = handle.try_state::<AppState>() {
                        st.agy_login.finish();
                    }
                    set_login_busy_and_broadcast(&handle, false, false);
                    emit_notify(&handle, "error", format!("Antigravity 登录执行失败: {}", err));
                }
                NoBrowserOutcome::Completed(Ok(status)) => {
                    let output_text = log_task.await.unwrap_or_default();
                    if !status.success() {
                        let detail = output_text
                            .lines()
                            .map(str::trim)
                            .find(|s| !s.is_empty())
                            .unwrap_or("官方 CLI 未完成登录");
                        if let Some(st) = handle.try_state::<AppState>() {
                            st.agy_login.finish();
                        }
                        set_login_busy_and_broadcast(&handle, false, false);
                        emit_notify(&handle, "error", format!("Antigravity 登录失败: {}", detail));
                        return;
                    }
                    finish_successful_login(&handle, expected.as_deref()).await;
                }
            }
            return;
        }

        drop(code_rx);
        if let Some(profile_dir) = crate::accounts::resolve_chrome_profile_dir_for_account(
            bound_dir.as_deref(),
            expected.as_deref(),
        ) {
            if crate::accounts::focus_chrome_profile_for_login(&profile_dir).is_ok() {
                tokio::time::sleep(Duration::from_millis(650)).await;
            }
        }
        if !handle
            .try_state::<AppState>()
            .map(|st| st.agy_login.is_busy())
            .unwrap_or(false)
        {
            return;
        }

        let mut cmd = tokio::process::Command::new(&path);
        cmd.arg("login")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);

        let spawned = cmd.spawn();
        let child = match spawned {
            Ok(c) => c,
            Err(err) => {
                if let Some(st) = handle.try_state::<AppState>() {
                    st.agy_login.finish();
                }
                set_login_busy_and_broadcast(&handle, false, false);
                emit_notify(&handle, "error", format!("无法启动 Antigravity 登录: {}", err));
                return;
            }
        };

        enum LoginOutcome {
            Completed(std::io::Result<std::process::Output>),
            Cancelled,
            TimedOut,
        }

        let outcome = tokio::select! {
            res = child.wait_with_output() => LoginOutcome::Completed(res),
            _ = cancel_rx => LoginOutcome::Cancelled,
            _ = tokio::time::sleep(Duration::from_secs(180)) => LoginOutcome::TimedOut,
        };

        match outcome {
            LoginOutcome::Cancelled => {
                if let Some(st) = handle.try_state::<AppState>() {
                    st.agy_login.finish();
                }
                set_login_busy_and_broadcast(&handle, false, false);
                emit_notify(&handle, "info", "已取消 Antigravity 登录");
            }
            LoginOutcome::TimedOut => {
                if let Some(st) = handle.try_state::<AppState>() {
                    st.agy_login.finish();
                }
                set_login_busy_and_broadcast(&handle, false, false);
                emit_notify(&handle, "error", "Antigravity 登录超时，请重试");
            }
            LoginOutcome::Completed(Err(err)) => {
                if let Some(st) = handle.try_state::<AppState>() {
                    st.agy_login.finish();
                }
                set_login_busy_and_broadcast(&handle, false, false);
                emit_notify(&handle, "error", format!("Antigravity 登录执行失败: {}", err));
            }
            LoginOutcome::Completed(Ok(output)) => {
                if !output.status.success() {
                    let stderr_text = String::from_utf8_lossy(&output.stderr);
                    let stdout_text = String::from_utf8_lossy(&output.stdout);
                    let detail = stderr_text
                        .lines()
                        .chain(stdout_text.lines())
                        .map(str::trim)
                        .find(|s| !s.is_empty())
                        .unwrap_or("官方 CLI 未完成登录");
                    if let Some(st) = handle.try_state::<AppState>() {
                        st.agy_login.finish();
                    }
                    set_login_busy_and_broadcast(&handle, false, false);
                    emit_notify(
                        &handle,
                        "error",
                        format!("Antigravity 登录失败: {}", detail),
                    );
                    return;
                }

                finish_successful_login(&handle, expected.as_deref()).await;
            }
        }
    });

    Ok(())
}

pub fn submit_login_code<R: Runtime>(app: &AppHandle<R>, code: String) -> Result<(), String> {
    let Some(state) = app.try_state::<AppState>() else {
        return Err("应用状态尚未就绪".to_string());
    };
    state.agy_login.submit_code(code)
}

pub fn cancel_login<R: Runtime>(app: &AppHandle<R>) {
    let had = app
        .try_state::<AppState>()
        .map(|st| st.agy_login.cancel())
        .unwrap_or(false);
    set_login_busy_and_broadcast(app, false, false);
    if had {
        emit_notify(app, "info", "已取消 Antigravity 登录");
    }
}

#[test]
fn agy_login_controller_rejects_concurrent_attempt_and_cleans_up_on_cancel() {
    let ctrl = AgyLoginController::new();
    assert!(!ctrl.is_busy());

    let rx = ctrl.try_begin();
    assert!(rx.is_some());
    assert!(ctrl.is_busy());
    assert!(ctrl.try_begin().is_none());

    assert!(ctrl.submit_code("   ".to_string()).is_err());

    assert!(ctrl.cancel());
    assert!(!ctrl.is_busy());
    assert!(!ctrl.cancel());

    let (_cancel_rx2, mut code_rx2) = ctrl.try_begin().unwrap();
    assert!(ctrl.submit_code("  auth-code-123  ".to_string()).is_ok());
    assert_eq!(code_rx2.try_recv().unwrap(), "auth-code-123");
    assert!(ctrl.submit_code("another".to_string()).is_err());
    ctrl.finish();
    assert!(!ctrl.is_busy());
}

#[test]
fn extracts_first_https_url_from_cli_prompt() {
    assert_eq!(extract_first_https_url("no link here"), None);
    assert_eq!(
        extract_first_https_url("Visit https://accounts.google.com/o/oauth2/auth?code_challenge=abc."),
        Some("https://accounts.google.com/o/oauth2/auth?code_challenge=abc".to_string())
    );
    assert_eq!(
        extract_first_https_url("Open \"https://example.org/auth?x=1&y=2\", then paste code"),
        Some("https://example.org/auth?x=1&y=2".to_string())
    );
}
