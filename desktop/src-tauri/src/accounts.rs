use crate::models::{BatchPoolInput, HudBridgeSnapshot};
use crate::{broadcast_snapshot, build_snapshot, schedule_cloud_sync, AppState};
use chrono::Utc;
use serde::{Deserialize, Serialize};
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
    name: Option<String>,
    gaia_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChromeProfileOption {
    pub directory: String,
    pub display_name: String,
    pub email: Option<String>,
}

pub fn is_valid_chrome_profile_dir(dir: &str) -> bool {
    dir == "Default"
        || dir
            .strip_prefix("Profile ")
            .is_some_and(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
}

fn chrome_local_state_path() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    let location = ("LOCALAPPDATA", "Google/Chrome/User Data/Local State");
    #[cfg(target_os = "macos")]
    let location = (
        "HOME",
        "Library/Application Support/Google/Chrome/Local State",
    );
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let location = ("HOME", ".config/google-chrome/Local State");
    let base = std::env::var_os(location.0)?;
    Some(std::path::PathBuf::from(base).join(location.1))
}

fn parse_chrome_profiles(reader: impl std::io::Read) -> Result<Vec<ChromeProfileOption>, String> {
    let index: ChromeIndex = serde_json::from_reader(reader)
        .map_err(|_| "暂时读不到 Chrome 个人资料列表".to_string())?;
    let mut items: Vec<ChromeProfileOption> = index
        .profile
        .info_cache
        .into_iter()
        .filter(|(dir, _)| is_valid_chrome_profile_dir(dir))
        .map(|(dir, profile)| {
            let display_name = profile
                .name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    profile
                        .gaia_name
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                })
                .unwrap_or(&dir)
                .to_string();
            let email = profile
                .user_name
                .as_deref()
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| valid_email(s));
            ChromeProfileOption {
                directory: dir,
                display_name,
                email,
            }
        })
        .collect();

    items.sort_by_key(|item| {
        if item.directory == "Default" {
            (0u8, 0u32)
        } else {
            let num = item
                .directory
                .strip_prefix("Profile ")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(u32::MAX);
            (1u8, num)
        }
    });
    Ok(items)
}

pub fn resolve_chrome_profile_dir_from_list(
    bound_dir: Option<&str>,
    email: Option<&str>,
    profiles: &[ChromeProfileOption],
) -> Option<String> {
    if let Some(bound) = bound_dir
        .map(str::trim)
        .filter(|dir| is_valid_chrome_profile_dir(dir))
    {
        return Some(bound.to_string());
    }
    let normalized_email = email.map(str::trim).filter(|s| !s.is_empty())?;
    profiles
        .iter()
        .find(|p| {
            p.email
                .as_deref()
                .is_some_and(|e| e.eq_ignore_ascii_case(normalized_email))
        })
        .map(|p| p.directory.clone())
}

pub fn resolve_chrome_profile_dir_for_account(
    bound_dir: Option<&str>,
    email: Option<&str>,
) -> Option<String> {
    if let Some(bound) = bound_dir
        .map(str::trim)
        .filter(|dir| is_valid_chrome_profile_dir(dir))
    {
        return Some(bound.to_string());
    }
    let path = chrome_local_state_path()?;
    let file = std::fs::File::open(path).ok()?;
    let profiles = parse_chrome_profiles(std::io::BufReader::new(file)).ok()?;
    resolve_chrome_profile_dir_from_list(None, email, &profiles)
}

pub fn focus_chrome_profile_for_login(profile_dir: &str) -> Result<(), String> {
    let trimmed = profile_dir.trim();
    if !is_valid_chrome_profile_dir(trimmed) {
        return Err("无效的 Chrome 个人资料目录".to_string());
    }
    let chrome = crate::cdp_collector::detect_local_chrome(None).ok_or("未找到 Chrome")?;
    std::process::Command::new(chrome)
        .arg(format!("--profile-directory={trimmed}"))
        .spawn()
        .map_err(|e| format!("无法唤起 Chrome 个人资料: {}", e))?;
    Ok(())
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
    let Some(path) = chrome_local_state_path() else {
        return Ok(vec![]);
    };
    let file = std::fs::File::open(path)
        .map_err(|_| "找不到 Chrome 账号列表，可直接粘贴邮箱".to_string())?;
    suggestions(std::io::BufReader::new(file))
}

#[tauri::command]
pub fn list_chrome_profiles() -> Result<Vec<ChromeProfileOption>, String> {
    let Some(path) = chrome_local_state_path() else {
        return Ok(vec![]);
    };
    let Ok(file) = std::fs::File::open(path) else {
        return Ok(vec![]);
    };
    Ok(parse_chrome_profiles(std::io::BufReader::new(file)).unwrap_or_default())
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
        let (bound_dir, email) = {
            let mut store = state.store.lock().map_err(|_| "无法读取账号")?;
            store
                .read_state_with_resets(Utc::now())
                .map_err(|e| e.to_string())?;
            let bound = store.config.chrome_profile_bindings.get(&id).cloned();
            let mail = store
                .state
                .accounts
                .iter()
                .find(|a| a.id == id)
                .and_then(|a| {
                    a.account_key
                        .as_deref()
                        .filter(|k| k.contains('@'))
                        .or(a.email_hint.as_deref())
                        .map(ToString::to_string)
                });
            (bound, mail)
        };
        if let Some(dir) = resolve_chrome_profile_dir_for_account(bound_dir.as_deref(), email.as_deref()) {
            cmd.arg(format!("--profile-directory={dir}"));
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

#[test]
fn parses_and_resolves_chrome_profiles_with_manual_override() {
    assert!(is_valid_chrome_profile_dir("Default"));
    assert!(is_valid_chrome_profile_dir("Profile 1"));
    assert!(is_valid_chrome_profile_dir("Profile 12"));
    assert!(!is_valid_chrome_profile_dir("Guest"));
    assert!(!is_valid_chrome_profile_dir("System Profile"));
    assert!(!is_valid_chrome_profile_dir("Profile abc"));

    let raw = br#"{"profile":{"info_cache":{
        "Profile 10":{"user_name":"ten@x.org","name":"Ten"},
        "Profile 2":{"user_name":"TWO@x.org","gaia_name":"Two Display"},
        "Default":{"user_name":"main@x.org","name":"Main"},
        "Guest Profile":{"user_name":"guest@x.org","name":"Guest"}
    }}}"#;
    let list = parse_chrome_profiles(&raw[..]).unwrap();
    assert_eq!(
        list.iter().map(|p| p.directory.as_str()).collect::<Vec<_>>(),
        vec!["Default", "Profile 2", "Profile 10"]
    );
    assert_eq!(list[1].display_name, "Two Display");
    assert_eq!(list[1].email.as_deref(), Some("two@x.org"));

    assert_eq!(
        resolve_chrome_profile_dir_from_list(Some("Profile 10"), Some("main@x.org"), &list).as_deref(),
        Some("Profile 10")
    );
    assert_eq!(
        resolve_chrome_profile_dir_from_list(Some("Guest"), Some("TWO@x.org"), &list).as_deref(),
        Some("Profile 2")
    );
    assert_eq!(
        resolve_chrome_profile_dir_from_list(None, Some("missing@x.org"), &list),
        None
    );
}
