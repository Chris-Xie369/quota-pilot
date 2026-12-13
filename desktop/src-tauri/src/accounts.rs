use crate::models::{BatchPoolInput, HudBridgeSnapshot};
use crate::{broadcast_snapshot, build_snapshot, schedule_cloud_sync, AppState};
use chrono::Utc;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, State};

#[derive(Deserialize)]
struct ChromeIndex {
    profile: Profiles,
}

#[derive(Deserialize)]
struct Profiles {
    info_cache: BTreeMap<String, DisplayProfile>,
}

#[derive(Deserialize)]
struct DisplayProfile {
    user_name: Option<String>,
}

pub fn valid_email(email: &str) -> bool {
    email.len() <= 120
        && !email.contains(char::is_whitespace)
        && email.split_once('@').is_some_and(|(user, host)| {
            !user.is_empty()
                && !host.contains('@')
                && host.contains('.')
                && host.split('.').all(|part| !part.is_empty())
        })
}

// Only display addresses offered by the local Chrome profile picker. Never open a profile.
fn suggestions(reader: impl std::io::Read) -> Result<Vec<String>, String> {
    let index: ChromeIndex = serde_json::from_reader(reader)
        .map_err(|_| "暂时读不到 Chrome 账号列表，可直接粘贴邮箱".to_string())?;
    let mut addresses: Vec<_> = index
        .profile
        .info_cache
        .into_values()
        .filter_map(|p| p.user_name)
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| valid_email(s))
        .collect();
    addresses.sort();
    addresses.dedup();
    Ok(addresses)
}

#[tauri::command]
pub fn chrome_account_suggestions() -> Result<Vec<String>, String> {
    #[cfg(target_os = "windows")]
    let location = ("LOCALAPPDATA", "Google/Chrome/User Data/Local State");
    #[cfg(target_os = "macos")]
    let location = (
        "HOME",
        "Library/Application Support/Google/Chrome/Local State",
    );
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let location = ("HOME", ".config/google-chrome/Local State");
    let Some(base) = std::env::var_os(location.0) else {
        return Ok(vec![]);
    };
    let path = std::path::PathBuf::from(base).join(location.1);
    let file = std::fs::File::open(path)
        .map_err(|_| "找不到 Chrome 账号列表，可直接粘贴邮箱".to_string())?;
    suggestions(std::io::BufReader::new(file))
}

fn save_changes(
    app: &AppHandle,
    state: &AppState,
    change: impl FnOnce(&mut crate::store::AppStore) -> anyhow::Result<()>,
) -> Result<HudBridgeSnapshot, String> {
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "无法读取本地数据".to_string())?;
        change(&mut store).map_err(|e| e.to_string())?;
        build_snapshot(
            &mut store,
            &state.collector.snapshot_state(),
            state.pinned.load(Ordering::Relaxed),
            state.cloud_sync_in_flight.load(Ordering::Relaxed),
        )?
    };
    broadcast_snapshot(app, &snapshot);
    schedule_cloud_sync(state);
    Ok(snapshot)
}

#[tauri::command]
pub fn add_local_accounts(
    app: AppHandle,
    state: State<'_, AppState>,
    emails: Vec<String>,
) -> Result<HudBridgeSnapshot, String> {
    save_changes(&app, &state, |store| {
        store.add_local_accounts(emails, Utc::now())
    })
}

#[tauri::command]
pub fn add_manual_pool(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    pool: BatchPoolInput,
) -> Result<HudBridgeSnapshot, String> {
    save_changes(&app, &state, |store| {
        store.add_manual_pool(&account_id, pool, Utc::now())
    })
}

#[tauri::command]
pub fn import_google_page(
    app: AppHandle,
    state: State<'_, AppState>,
    batch: crate::models::BatchSyncInput,
) -> Result<HudBridgeSnapshot, String> {
    save_changes(&app, &state, |store| {
        let now = Utc::now();
        store.read_state_with_resets(now)?;
        let email = batch.account_key.trim().to_ascii_lowercase();
        if !valid_email(&email)
            || batch.account.as_ref().and_then(|m| m.email_hint.as_deref()) != Some(&email)
        {
            anyhow::bail!("无法确认导入邮箱");
        }
        let id = store
            .state
            .accounts
            .iter()
            .find(|a| {
                a.account_key
                    .as_deref()
                    .filter(|key| key.contains('@'))
                    .or(a.email_hint.as_deref())
                    .is_some_and(|key| key.trim().eq_ignore_ascii_case(&email))
            })
            .map(|a| a.id.clone());
        store.upsert_account_from_batch(batch, id.as_deref(), now)?;
        Ok(())
    })
}

#[tauri::command]
pub fn open_chrome_source(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: Option<String>,
    source: String,
) -> Result<(), String> {
    use tauri::Manager;
    let chrome = crate::cdp_collector::detect_local_chrome(None).ok_or("未找到 Chrome")?;
    let mut cmd = std::process::Command::new(chrome);
    let url = match source.as_str() {
        "connect" => "chrome://extensions/",
        "gemini" => "https://gemini.google.com/usage",
        "one" => "https://one.google.com/settings",
        "colab" => "https://colab.research.google.com/signup",
        "flow" => "https://flow.google.com/",
        "credits" => "https://one.google.com/ai/activity",
        "studio" => "https://aistudio.google.com/billing",
        "cloud" => "https://console.cloud.google.com/billing",
        "developer" => "https://me.developers.google.com/benefits",
        _ => return Err("未知权益页面".into()),
    };
    if let Some(id) = account_id {
        let email = {
            let mut store = state.store.lock().map_err(|_| "无法读取账号")?;
            store
                .read_state_with_resets(Utc::now())
                .map_err(|e| e.to_string())?;
            store
                .state
                .accounts
                .iter()
                .find(|a| a.id == id)
                .and_then(|a| a.email_hint.clone())
        };
        #[cfg(windows)]
        if let Some(email) = email {
            let path =
                std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("缺少用户目录")?)
                    .join("Google/Chrome/User Data/Local State");
            if let Some(index) = std::fs::File::open(path).ok().and_then(|f| {
                serde_json::from_reader::<_, ChromeIndex>(std::io::BufReader::new(f)).ok()
            }) {
                if let Some((key, _)) = index.profile.info_cache.into_iter().find(|(k, p)| {
                    (k == "Default"
                        || k.strip_prefix("Profile ")
                            .is_some_and(|s| s.parse::<u32>().is_ok()))
                        && p.user_name
                            .as_deref()
                            .is_some_and(|s| s.eq_ignore_ascii_case(&email))
                }) {
                    cmd.arg(format!("--profile-directory={key}"));
                }
            }
        }
    }
    if source == "connect" {
        let folder = app
            .path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("resources/extension");
        if !folder.join("manifest.json").is_file() {
            return Err("缺少配套扩展，请重新安装桌面端".into());
        }
        crate::chrome_bridge::register().map_err(|e| e.to_string())?;
        #[cfg(windows)]
        std::process::Command::new("explorer.exe")
            .arg(&folder)
            .spawn()
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        std::process::Command::new("open")
            .arg(&folder)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    cmd.arg(url).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[test]
fn only_unique_profile_display_emails_are_suggested() {
    let raw = br#"{"other":"ignore@x.org","profile":{"info_cache":{"Default":{"user_name":"A@x.org"},"Profile 1":{"user_name":"a@x.org"},"Profile 2":{"user_name":"b@x.org"},"Guest":{"name":"c@x.org"}}}}"#;
    assert_eq!(suggestions(&raw[..]).unwrap(), ["a@x.org", "b@x.org"]);
}
