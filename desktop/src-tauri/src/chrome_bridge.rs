//! Chrome starts this same executable with the registered extension origin.
//! Only the running desktop process writes state.json. Each message gets its own receipt.
use crate::{
    accounts::valid_email,
    models::BatchSyncInput,
    store::{resolve_data_dir, write_atomic_json_fast, AppStore},
};
use anyhow::{bail, ensure, Result};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

const ORIGIN: &str = "chrome-extension://mfabcmljcbmfjbolkdjmifdbcnjkiagp/";
const MAX_BYTES: usize = 65536;

fn read_frame(input: &mut impl Read) -> Result<Value> {
    let mut header = [0u8; 4];
    input.read_exact(&mut header)?;
    let size = u32::from_ne_bytes(header) as usize;
    ensure!((1..=MAX_BYTES).contains(&size), "消息长度无效");
    let mut bytes = vec![0; size];
    input.read_exact(&mut bytes)?;
    Ok(serde_json::from_slice(&bytes)?)
}

fn send(value: Value) -> Result<()> {
    let bytes = serde_json::to_vec(&value)?;
    let mut output = std::io::stdout().lock();
    output.write_all(&(bytes.len() as u32).to_ne_bytes())?;
    output.write_all(&bytes)?;
    output.flush()?;
    Ok(())
}

fn validated(v: &Value) -> Result<(BatchSyncInput, DateTime<Utc>)> {
    let mut data: BatchSyncInput = serde_json::from_value(v.clone())?;
    let date = DateTime::parse_from_rfc3339(v["capturedAt"].as_str().unwrap_or_default())?
        .with_timezone(&Utc);
    ensure!(
        (-60..=900).contains(&(Utc::now() - date).num_seconds()),
        "快照时间无效"
    );
    let email = &data.account_key;
    ensure!(
        valid_email(email) && email == &email.to_ascii_lowercase(),
        "邮箱无效"
    );
    let Some(meta) = data.account.as_mut() else {
        bail!("缺少账号")
    };
    ensure!(
        v["mode"] == "batch"
            && data.source.as_deref() == Some("chrome_extension")
            && meta.email_hint.as_ref() == Some(email),
        "账号不符"
    );
    ensure!(
        meta.plan_tier
            .as_deref()
            .is_none_or(|s| matches!(s, "AI Plus" | "AI Pro" | "AI Ultra"))
            && meta
                .monthly_cost
                .is_none_or(|n| (0.0..=100000.0).contains(&n))
            && meta.billing_day.is_none_or(|n| (1..=31).contains(&n))
            && meta
                .billing_provider
                .as_ref()
                .is_none_or(|s| s.len() <= 120),
        "套餐信息无效"
    );
    for d in [&meta.renewal_date, &meta.expiry_date]
        .into_iter()
        .flatten()
    {
        chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d")?;
    }
    let source = v["pageSource"].as_str().unwrap_or_default();
    ensure!(
        matches!(
            source,
            "gemini_web"
                | "google_one"
                | "google_ai_credits"
                | "google_flow"
                | "cloud_billing"
                | "developer"
                | "ai_studio"
                | "colab"
        ),
        "页面不支持"
    );
    if let Some(notice) = v["notice"].as_str() {
        ensure!(
            matches!(
                (source, notice),
                ("developer", "claimed" | "claim_required") | ("ai_studio", "prepay_required")
            ),
            "无效权益状态"
        );
    }
    ensure!(
        data.pools.len() <= 40
            && (!data.pools.is_empty()
                || v["notice"].is_string()
                || meta.plan_tier.is_some()
                || meta.billing_provider.is_some()
                || meta.monthly_cost.is_some()
                || meta.billing_day.is_some()
                || meta.expiry_date.is_some()
                || meta.renewal_date.is_some()),
        "没有可更新字段"
    );
    for p in &data.pools {
        let category = match (source, p.pool_key.as_str()) {
            ("gemini_web", "gemini_web" | "gemini_weekly") => "gemini",
            ("gemini_web", "nano_banana") => "daily_feature",
            ("google_ai_credits", "ai_credits" | "flow_credits") | ("google_flow", "flow_credits") => "credits",
            ("cloud_billing", "cloud_credit") | ("ai_studio", "api_prepaid") => "cloud_credit",
            ("cloud_billing" | "developer", key) if key.starts_with("cloud_grant_") && key.len() <= 40 => {
                "cloud_credit"
            }
            ("colab", "colab_cu") => "colab",
            ("colab", key) if key.starts_with("colab_expiry_") && key.len() == 21 => "colab",
            _ => bail!("数据源与额度不匹配"),
        };
        ensure!(
            p.category.as_deref() == Some(category)
                && p.name.as_ref().is_none_or(|n| n.chars().count() <= 60),
            "无效额度"
        );
        if category == "gemini" {
            ensure!(
                p.mode.as_deref() == Some("status")
                    && p.percentage.is_some_and(|n| (0.0..=100.0).contains(&n)),
                "比例无效"
            );
        } else {
            ensure!(
                p.mode.as_deref() == Some("numeric")
                    && p.remaining_value
                        .is_some_and(|n| (0.0..=10000000.0).contains(&n)),
                "余额无效"
            );
        }
        if let Some(Some(reset)) = &p.next_reset_at {
            DateTime::parse_from_rfc3339(reset)?;
        }
    }
    meta.default_name = None;
    meta.chrome_profile = Some("Chrome 扩展".to_string());
    data.sync_status = Some("synced".into());
    data.sync_error = None;
    Ok((data, date))
}

fn apply(store: &mut AppStore, v: &Value) -> Result<()> {
    let (data, captured) = validated(v)?;
    let now = Utc::now();
    store.read_state_with_resets(now)?;
    let email = &data.account_key;
    let matches: Vec<_> = store
        .state
        .accounts
        .iter()
        .filter(|a| {
            a.account_key
                .as_deref()
                .filter(|s| s.contains('@'))
                .or(a.email_hint.as_deref())
                .is_some_and(|s| s.trim().eq_ignore_ascii_case(email))
        })
        .collect();
    ensure!(matches.len() <= 1, "多个账号使用相同邮箱");
    let id = matches.first().map(|a| a.id.clone());
    if let Some(existing) = matches.first() {
        for pool in &data.pools {
            if let Some(prev) = existing.pools.iter().find(|p| p.pool_key == pool.pool_key) {
                ensure!(
                    !DateTime::parse_from_rfc3339(&prev.updated_at).is_ok_and(|d| d > captured),
                    "已有更新数据"
                );
            }
        }
    }
    let key = format!("{}:{}", email, v["pageSource"].as_str().unwrap());
    ensure!(
        store
            .state
            .browser_updates
            .get(&key)
            .is_none_or(|old| *old < captured.timestamp_millis()),
        "过期快照"
    );
    let mut next = store.state.clone();
    let saved = crate::store::apply_batch_sync_to_state(&mut next, data, id.as_deref(), now)?;
    let service = v["pageSource"].as_str().unwrap();
    let notice_key = format!("{}:{}", saved.id, service);
    if let Some(notice) = v["notice"].as_str() {
        next.chrome_notices.insert(notice_key, notice.to_string());
    } else if service == "ai_studio" {
        next.chrome_notices.remove(&notice_key);
    }
    next.browser_updates
        .insert(key, captured.timestamp_millis());
    if v["pageSource"] == "gemini_web" && v["foreground"] == true {
        next.last_gemini_web_id = Some(saved.id);
    }
    crate::store::write_atomic_json(&store.data_dir.join("state.json"), &next)?;
    store.state = next;
    Ok(())
}

fn submit(dir: &Path, v: &Value) -> Result<()> {
    validated(v)?;
    let id = Uuid::new_v4();
    let request = dir.join(format!("{id}.json"));
    let receipt = request.with_extension("done");
    write_atomic_json_fast(&request, v)?;
    for _ in 0..80 {
        std::thread::sleep(Duration::from_millis(100));
        if let Ok(result) = fs::read_to_string(&receipt) {
            let _ = fs::remove_file(receipt);
            ensure!(result == "true", "桌面端未接受此次更新");
            return Ok(());
        }
    }
    let _ = fs::remove_file(request);
    bail!("请先启动 QuotaPilot 桌面端")
}

fn run_host() -> Result<()> {
    let dir = resolve_data_dir().join("chrome-inbox");
    fs::create_dir_all(&dir)?;
    let trigger = dir.join("refresh");
    let mut previous = fs::read(&trigger).ok();
    let marker = dir.join(format!("{}.connected", Uuid::new_v4()));
    let heartbeat = marker.clone();
    std::thread::spawn(move || {
        let mut tick = 0;
        loop {
            if tick % 10 == 0 {
                let _ = fs::write(&heartbeat, [1]);
            }
            tick += 1;
            let current = fs::read(&trigger).ok();
            if current != previous {
                previous = current;
                if send(json!({"type":"refresh"})).is_err() {
                    break;
                }
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    });
    let mut stdin = std::io::stdin().lock();
    while let Ok(msg) = read_frame(&mut stdin) {
        let result = if msg["type"] == "ping" {
            Ok(())
        } else {
            submit(&dir, &msg["data"])
        };
        if send(
            json!({"id":msg["id"],"ok":result.is_ok(),"error":result.err().map(|e|e.to_string())}),
        )
        .is_err()
        {
            break;
        }
    }
    let _ = fs::remove_file(marker);
    Ok(())
}

pub fn handle_extension() -> bool {
    let Some(origin) = std::env::args().nth(1) else {
        return false;
    };
    if !origin.starts_with("chrome-extension://") {
        return false;
    }
    if origin == ORIGIN {
        let _ = run_host();
    }
    true
}

pub fn register() -> Result<()> {
    let exe = std::env::current_exe()?;
    let manifest = resolve_data_dir().join("chrome-host.json");
    let spec = json!({"name":"app.quotapilot.desktop","description":"QuotaPilot local sync",
        "path":exe,"type":"stdio","allowed_origins":[ORIGIN]});
    write_atomic_json_fast(&manifest, &spec)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let status = std::process::Command::new("reg.exe")
            .args([
                "add",
                r"HKCU\Software\Google\Chrome\NativeMessagingHosts\app.quotapilot.desktop",
                "/ve",
                "/t",
                "REG_SZ",
                "/d",
            ])
            .arg(manifest)
            .arg("/f")
            .creation_flags(0x08000000)
            .output()?;
        ensure!(status.status.success(), "无法注册本机 Chrome 连接");
    }
    #[cfg(not(windows))]
    {
        let base = std::path::PathBuf::from(std::env::var("HOME")?);
        let path = if cfg!(target_os = "macos") {
            "Library/Application Support/Google/Chrome/NativeMessagingHosts"
        } else {
            ".config/google-chrome/NativeMessagingHosts"
        };
        write_atomic_json_fast(&base.join(path).join("app.quotapilot.desktop.json"), &spec)?;
    }
    Ok(())
}

pub fn connected(dir: &Path) -> bool {
    fs::read_dir(dir.join("chrome-inbox"))
        .into_iter()
        .flatten()
        .flatten()
        .any(|entry| {
            entry.path().extension().is_some_and(|e| e == "connected")
                && entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_some_and(|d| d.as_secs() < 30)
        })
}

pub fn request_refresh(dir: &Path) -> Result<()> {
    write_atomic_json_fast(
        &dir.join("chrome-inbox/refresh"),
        &Uuid::new_v4().to_string(),
    )
}

pub fn listen(app: AppHandle, base: std::path::PathBuf) {
    std::thread::spawn(move || {
        let dir = base.join("chrome-inbox");
        let mut was_connected = false;
        loop {
            std::thread::sleep(Duration::from_millis(750));
            let active = connected(&base);
            let mut changed = false;
            let state = app.state::<crate::AppState>();
            for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
                let path = entry.path();
                if !path.extension().is_some_and(|e| e == "json")
                    || !path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .is_some_and(|s| Uuid::parse_str(s).is_ok())
                {
                    continue;
                }
                let Ok(bytes) = fs::read(&path) else { continue };
                let ok = bytes.len() <= MAX_BYTES
                    && serde_json::from_slice(&bytes).ok().is_some_and(|data| {
                        state
                            .store
                            .lock()
                            .is_ok_and(|mut store| apply(&mut store, &data).is_ok())
                    });
                changed |= ok;
                let _ = fs::remove_file(&path);
                let _ = write_atomic_json_fast(&path.with_extension("done"), &ok);
            }
            if changed || active != was_connected {
                was_connected = active;
                if let Ok(snap) = crate::get_hud_snapshot(app.clone(), app.state()) {
                    crate::broadcast_snapshot(&app, &snap);
                }
                if changed {
                    crate::schedule_cloud_sync(&state);
                }
            }
        }
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    fn input(email: &str) -> Value {
        json!({"mode":"batch","source":"chrome_extension","pageSource":"gemini_web","capturedAt":Utc::now().to_rfc3339(),
             "accountKey":email,"account":{"emailHint":email,"planTier":"AI Pro"},
             "pools":[{"poolKey":"gemini_web","category":"gemini","mode":"status","percentage":42}]})
    }
    #[test]
    fn host_rejects_wrong_identity_expired_or_unrelated_data() {
        for (key, value) in [
            ("accountKey", json!("other@x.org")),
            ("capturedAt", json!("2020-01-01T00:00:00Z")),
            ("pageSource", json!("google_auth")),
            ("pools", json!([{"poolKey":"ag_gemini","percentage":20}])),
            (
                "pools",
                json!([{"poolKey":"gemini_web","category":"gemini","mode":"status","percentage":999}]),
            ),
        ] {
            let mut v = input("a@x.org");
            v[key] = value;
            assert!(validated(&v).is_err());
        }
        let oversized = (1000000u32).to_ne_bytes();
        assert!(read_frame(&mut &oversized[..]).is_err());
    }

    #[test]
    fn notices_are_per_account_without_inventing_a_balance() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        let mut data = input("a@x.org");
        data["pageSource"] = json!("developer");
        data["pools"] = json!([]);
        data["account"] = json!({"emailHint":"a@x.org"});
        data["notice"] = json!("claim_required");
        apply(&mut store, &data).unwrap();
        let acc = &store.state.accounts[0];
        assert_eq!(
            store.state.chrome_notices[&format!("{}:developer", acc.id)],
            "claim_required"
        );
        assert!(acc.pools.is_empty());
        data["notice"] = json!("prepay_required");
        assert!(validated(&data).is_err());
    }

    #[test]
    fn two_profiles_update_only_matching_cards_and_survive_restart() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = AppStore::load_from_dir(dir.path()).unwrap();
        store
            .add_local_accounts(vec!["b@x.org".into()], Utc::now())
            .unwrap();
        let mut a = input("a@x.org");
        let b = input("b@x.org");
        a["pools"][0]["percentage"] = json!(0);
        apply(&mut store, &a).unwrap();
        apply(&mut store, &b).unwrap();
        let mut old = input("a@x.org");
        old["capturedAt"] = json!((Utc::now() - chrono::Duration::seconds(60)).to_rfc3339());
        assert!(apply(&mut store, &old).is_err());
        let data = AppStore::load_from_dir(dir.path()).unwrap().state;
        assert_eq!(data.accounts.len(), 2);
        assert_eq!(data.accounts[0].pools[0].percentage, Some(42.0));
        assert_eq!(data.accounts[1].pools[0].percentage, Some(0.0));
        assert_eq!(data.active_agy_email, None);
    }
}
