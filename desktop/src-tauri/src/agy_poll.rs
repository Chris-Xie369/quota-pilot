use crate::agy_bridge::{detect_agy_executable, ingest_inbox_into_state, verified_poll};
use crate::{cdp_collector::broadcast_state, models::AgyInboxPayload, AppState};
use chrono::Utc;
use std::{path::Path, process::Stdio, time::Duration};
use tauri::{AppHandle, Manager, Runtime};

async fn query(path: &Path, args: &[&str]) -> Result<String, String> {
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
            "请先登录 Antigravity CLI"
        } else {
            "Antigravity 暂时无法返回额度"
        }
        .into());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

async fn collect() -> Result<AgyInboxPayload, String> {
    let path = detect_agy_executable().ok_or("未检测到 Antigravity CLI")?;
    let before = query(&path, &["login", "--status"]).await?;
    let usage = query(&path, &["usage", "--json"]).await?;
    let credits = query(&path, &["-p", "/credits", "--output-format", "json"])
        .await
        .ok();
    let after = query(&path, &["login", "--status"]).await?;
    verified_poll(&before, &usage, credits.as_deref(), &after)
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
        // Keep the previous failure visible until the new identity is verified.
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        broadcast_state(&handle, false);
        let result = collect().await;
        let state = handle.state::<AppState>();
        let saved = {
            let Ok(mut store) = state.store.lock() else {
                return;
            };
            store.agy_polling = false;
            let result = result.and_then(|inbox| {
                let mut next = store.state.clone();
                let mut cfg = store.config.clone();
                let outcome = ingest_inbox_into_state(&mut next, &mut cfg, &inbox, Utc::now());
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
