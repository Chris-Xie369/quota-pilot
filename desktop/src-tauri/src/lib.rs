mod accounts;
pub mod chrome_bridge;
pub mod agy_bridge;
mod agy_poll;
pub mod cdp_collector;
pub mod cloud_sync;
pub mod models;
pub mod store;
pub mod tray;
mod updater;
pub mod window;

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::ShortcutState;

use crate::cdp_collector::{CollectorRuntime, CollectorRuntimeState};
use crate::models::{
    AccountRenamePatch, AlertDismissInput, DesktopBridgeStatus, DesktopConfigPatch,
    HudBridgeSnapshot, PoolCalibrationPatch,
};
use crate::store::{resolve_data_dir, AppStore};

pub struct AppState {
    pub store: Arc<Mutex<AppStore>>,
    pub collector: Arc<CollectorRuntime>,
    pub cloud_sync_tx: Option<tokio::sync::mpsc::UnboundedSender<()>>,
    pub cloud_sync_in_flight: Arc<AtomicBool>,
    pub cloud_sync_lock: Arc<tokio::sync::Mutex<()>>,
    pub pinned: Arc<AtomicBool>,
    pub window_initialized: Arc<AtomicBool>,
    pub bounds_save_tx: Option<tokio::sync::mpsc::UnboundedSender<()>>,
    pub agy_login: Arc<agy_poll::AgyLoginController>,
    pub updater: Arc<updater::UpdaterRuntime>,
    pub last_shown_ms: Arc<AtomicU64>,
    pub last_blur_hidden_ms: Arc<AtomicU64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupManualPoolsResponse {
    pub removed_count: usize,
    pub snapshot: HudBridgeSnapshot,
}

pub(crate) fn build_snapshot(
    store: &mut AppStore,
    collector: &CollectorRuntimeState,
    pinned: bool,
    cloud_sync_in_flight: bool,
) -> Result<HudBridgeSnapshot, String> {
    let now = Utc::now();
    store
        .read_state_with_resets(now)
        .map_err(|e| format!("读取本地状态失败: {}", e))?;

    let mut cfg = store.config.clone();
    let state = &store.state;
    let has_pending_agy = state.pending_agy_snapshot.is_some();
    let pending_agy_summary = state
        .pending_agy_snapshot
        .as_ref()
        .and_then(|s| s.summary.clone());
    let agy_active_email = state.active_agy_email.clone().filter(|_| store.agy_poll_error.is_none()).or_else(|| {
        state
            .pending_agy_snapshot
            .as_ref()
            .and_then(|s| s.email.clone())
    });
    let hook_inspect = agy_bridge::inspect_current_hooks_status();

    let cloud_sync_state = if cfg.cloud_sync_url.is_empty() || cfg.cloud_sync_api_key.is_empty() {
        "disabled".to_string()
    } else if cloud_sync_in_flight {
        "syncing".to_string()
    } else if state.last_cloud_sync_error.is_some() {
        "offline".to_string()
    } else if state.last_cloud_sync_at.is_some() {
        "synced".to_string()
    } else {
        "idle".to_string()
    };

    cfg.cloud_sync_api_key.clear();
    let mut agy_checked_at = std::collections::HashMap::new();
    let mut agy_verified_ids = Vec::new();
    for account in &state.accounts {
        let Some((email, at)) = state.agy_verified_history.get(&account.id) else { continue };
        let key = account.account_key.as_deref().filter(|s| s.contains('@')).or(account.email_hint.as_deref());
        if key.is_some_and(|s| s.trim().eq_ignore_ascii_case(email)) {
            agy_verified_ids.push(account.id.clone());
            agy_checked_at.insert(account.id.clone(), *at);
        }
    }
    let bridge_status = DesktopBridgeStatus {
        app_version: store.app_version.clone(),
        verified_google_ids: state.accounts.iter().filter(|a|{
            let Some(email)=a.account_key.as_deref().filter(|s|s.contains('@')).or(a.email_hint.as_deref()) else {return false};
            let prefix=format!("{}:",email.trim().to_ascii_lowercase());
            a.sync_status!="needs_login" && (state.browser_updates.keys().any(|k|k.starts_with(&prefix))
                || (store.has_account_profile(&a.id) && a.last_synced_at.is_some()))
        }).map(|a|a.id.clone()).collect(),
        agy_verified_id: state.agy_verified_id.clone().filter(|_|store.agy_poll_error.is_none()),
        agy_verified_ids,
        agy_checked_at,
        agy_polling: store.agy_polling,
        agy_login_busy: store.agy_login_busy,
        agy_login_no_browser: cfg.agy_login_no_browser,
        agy_login_url: store.agy_login_url.clone(),
        agy_poll_error: store.agy_poll_error.clone(),
        chrome_notices: state.chrome_notices.clone(),
        chrome_connected: chrome_bridge::connected(&store.data_dir),
        chrome_profile_bindings: cfg.chrome_profile_bindings.clone(),
        last_gemini_web_id: state.last_gemini_web_id.clone(),
        collector_busy: collector.collector_busy,
        collector_error: collector.last_error.clone(),
        local_profile_ids: state.accounts.iter().filter(|a| store.has_account_profile(&a.id))
            .map(|a| a.id.clone()).collect(),
        collector_available: collector.collector_available,
        refreshing_account_id: collector.refreshing_account_id.clone(),
        refresh_progress_label: collector.refresh_progress_label.clone(),
        pinned,
        shortcut: cfg.hotkey.clone(),
        autostart_enabled: cfg.autostart_enabled,
        auto_refresh_enabled: cfg.auto_refresh_enabled,
        interval_minutes: cfg.interval_minutes,
        max_concurrency: cfg.max_concurrency,
        include_cloud_billing: cfg.include_cloud_billing,
        tray_show_remaining: cfg.tray_show_remaining,
        agy_hooks_installed: hook_inspect.installed,
        agy_active_email,
        agy_binding_confirmed: cfg.agy_binding_confirmed,
        agy_bound_account_id: cfg.agy_bound_account_id.clone(),
        has_pending_agy_snapshot: has_pending_agy,
        pending_agy_summary,
        agy_conflict_warning: hook_inspect.conflict_warning,
        cloud_sync_url: cfg.cloud_sync_url.clone(),
        cloud_sync_api_key: cfg.cloud_sync_api_key.clone(),
        cloud_sync_api_key_set: cfg.cloud_sync_api_key_set,
        cloud_sync_state,
        last_cloud_sync_at: state.last_cloud_sync_at.clone(),
        last_cloud_sync_error: state.last_cloud_sync_error.clone(),
    };

    Ok(HudBridgeSnapshot {
        accounts: state.accounts.clone(),
        settings: state.settings.clone(),
        config: cfg,
        bridge_status,
        server_time: now.to_rfc3339(),
    })
}

pub(crate) fn broadcast_snapshot<R: tauri::Runtime>(
    app: &AppHandle<R>,
    snapshot: &HudBridgeSnapshot,
) {
    tray::update_tray_from_snapshot(app, snapshot);
    let _ = app.emit("qp://state-updated", snapshot);
}

#[test]
fn hud_reports_configuration_without_returning_cloud_credentials() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = AppStore::load_from_dir(dir.path()).unwrap();
    store.config.cloud_sync_api_key = "dummy-sentinel".into();
    store.config.cloud_sync_api_key_set = true;
    let snap = build_snapshot(&mut store, &CollectorRuntime::new().snapshot_state(), false, false).unwrap();
    assert!(snap.bridge_status.cloud_sync_api_key_set);
    assert!(!serde_json::to_string(&snap).unwrap().contains("dummy-sentinel"));
    assert_eq!(store.config.cloud_sync_api_key, "dummy-sentinel");
}

pub(crate) fn schedule_cloud_sync(state: &AppState) {
    if let Some(tx) = &state.cloud_sync_tx {
        let _ = tx.send(());
    }
}

#[tauri::command]
fn get_hud_snapshot(app: AppHandle, state: State<'_, AppState>) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    tray::update_tray_from_snapshot(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
fn update_desktop_config(
    app: AppHandle,
    state: State<'_, AppState>,
    patch: DesktopConfigPatch,
) -> Result<HudBridgeSnapshot, String> {
    if let Some(ref raw) = patch.hotkey {
        if !raw.trim().is_empty() {
            window::parse_hotkey(raw)?;
        }
    }

    let prev_hotkey;
    let prev_autostart;
    let prev_cloud_url;
    let prev_cloud_key;
    let next_hotkey;
    let next_autostart;

    {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        prev_hotkey = store.config.hotkey.clone();
        prev_autostart = store.config.autostart_enabled;
        prev_cloud_url = store.config.cloud_sync_url.clone();
        prev_cloud_key = store.config.cloud_sync_api_key.clone();
        if patch.cloud_sync_url.as_ref().is_some_and(|url| url.trim() != prev_cloud_url)
            && !prev_cloud_key.is_empty() && patch.cloud_sync_api_key.is_none() {
            return Err("更换云端地址时请重新填写密钥".into());
        }
        let bound_patch_supplied = patch.agy_bound_account_id.is_some();

        let updated = store
            .update_config(patch)
            .map_err(|e| format!("保存桌面配置失败: {}", e))?;
        let cloud_cfg_changed =
            prev_cloud_url != updated.cloud_sync_url || prev_cloud_key != updated.cloud_sync_api_key;
        let mut state_dirty = false;
        if cloud_cfg_changed && store.state.last_cloud_sync_error.is_some() {
            store.state.last_cloud_sync_error = None;
            state_dirty = true;
        }
        if bound_patch_supplied {
            // A manually selected fallback is not a verified email report.
            if store.state.active_agy_email.is_some() {
                store.state.active_agy_email = None;
                state_dirty = true;
            }
        }
        if state_dirty {
            let _ = store.save_atomic();
        }
        next_hotkey = updated.hotkey.clone();
        next_autostart = updated.autostart_enabled;
    };

    if next_hotkey != prev_hotkey {
        if let Err(err) = window::register_hotkey(&app, &next_hotkey) {
            if let Ok(mut store) = state.store.lock() {
                store.config.hotkey = prev_hotkey.clone();
                let _ = store.save_config_atomic();
            }
            let _ = window::register_hotkey(&app, &prev_hotkey);
            return Err(err);
        }
    }
    if next_autostart != prev_autostart {
        if let Err(err) = window::sync_autostart(&app, next_autostart) {
            let _ = app.emit(
                "qp://notify",
                serde_json::json!({ "kind": "error", "text": err }),
            );
        }
    }

    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);

    Ok(snapshot)
}

#[tauri::command]
fn update_pool_manual(
    app: AppHandle,
    state: State<'_, AppState>,
    pool_id: String,
    patch: PoolCalibrationPatch,
) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        store
            .update_pool_calibration(&pool_id, patch, Utc::now())
            .map_err(|e| format!("更新额度池失败: {}", e))?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);
    schedule_cloud_sync(&state);
    Ok(snapshot)
}

#[tauri::command]
fn rename_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    patch: AccountRenamePatch,
) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        store
            .rename_account(&account_id, patch, Utc::now())
            .map_err(|e| format!("更新账号失败: {}", e))?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);
    schedule_cloud_sync(&state);
    Ok(snapshot)
}

#[tauri::command]
fn delete_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        store
            .delete_account(&account_id)
            .map_err(|e| format!("删除账号失败: {}", e))?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);
    schedule_cloud_sync(&state);
    Ok(snapshot)
}

#[tauri::command]
fn reorder_accounts(
    app: AppHandle,
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        store
            .reorder_accounts(&ordered_ids, Utc::now())
            .map_err(|e| format!("保存账号排序失败: {}", e))?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);
    schedule_cloud_sync(&state);
    Ok(snapshot)
}

#[tauri::command]
fn cleanup_manual_pools(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CleanupManualPoolsResponse, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let (removed_count, snapshot) = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        let removed = store
            .cleanup_manual_pools()
            .map_err(|e| format!("清理手动池失败: {}", e))?;
        let snap = build_snapshot(&mut store, &collector_status, pinned, syncing)?;
        (removed, snap)
    };
    broadcast_snapshot(&app, &snapshot);
    if removed_count > 0 {
        schedule_cloud_sync(&state);
    }
    Ok(CleanupManualPoolsResponse {
        removed_count,
        snapshot,
    })
}

#[tauri::command]
fn dismiss_alert(
    app: AppHandle,
    state: State<'_, AppState>,
    input: AlertDismissInput,
) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        store
            .dismiss_alert(input, Utc::now())
            .map_err(|e| format!("忽略提醒失败: {}", e))?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);
    schedule_cloud_sync(&state);
    Ok(snapshot)
}

#[tauri::command]
fn set_window_pinned(
    app: AppHandle,
    state: State<'_, AppState>,
    pinned: bool,
) -> Result<HudBridgeSnapshot, String> {
    state.pinned.store(pinned, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_always_on_top(pinned);
    }
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snap = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snap);
    Ok(snap)
}

#[tauri::command]
fn export_backup_json(state: State<'_, AppState>) -> Result<String, String> {
    let mut store = state
        .store
        .lock()
        .map_err(|_| "状态锁已损坏".to_string())?;
    store
        .export_backup_json(Utc::now())
        .map_err(|e| format!("导出备份失败: {}", e))
}

#[tauri::command]
fn import_backup_json(
    app: AppHandle,
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        store
            .import_backup_json(&raw_json, Utc::now())
            .map_err(|e| format!("导入备份失败: {}", e))?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);
    schedule_cloud_sync(&state);
    Ok(snapshot)
}

#[tauri::command]
fn hide_popover(app: AppHandle) {
    window::hide_popover(&app);
}

#[tauri::command]
fn minimize_window(app: AppHandle) {
    window::minimize_window(&app);
}

#[tauri::command]
fn resize_popover(app: AppHandle, width: f64, height: f64) {
    window::resize_popover(&app, width, height);
}

#[tauri::command]
fn trigger_agy_login(
    app: AppHandle,
    account_id: Option<String>,
    target_email: Option<String>,
) -> Result<(), String> {
    agy_poll::start_login(&app, account_id, target_email)
}

#[tauri::command]
fn submit_agy_login_code(app: AppHandle, code: String) -> Result<(), String> {
    agy_poll::submit_login_code(&app, code)
}

#[tauri::command]
fn set_account_chrome_profile(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    profile_dir: Option<String>,
) -> Result<HudBridgeSnapshot, String> {
    let pinned = state.pinned.load(Ordering::Relaxed);
    let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
    let collector_status = state.collector.snapshot_state();
    let snapshot = {
        let mut store = state
            .store
            .lock()
            .map_err(|_| "状态锁已损坏".to_string())?;
        store
            .set_account_chrome_profile(&account_id, profile_dir)
            .map_err(|e| format!("保存 Chrome 资料绑定失败: {}", e))?;
        build_snapshot(&mut store, &collector_status, pinned, syncing)?
    };
    broadcast_snapshot(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
fn cancel_agy_login(app: AppHandle) {
    agy_poll::cancel_login(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::show_popover(app, None);
        }))
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        window::toggle_popover(app, None);
                    }
                })
                .build(),
        )
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let data_dir = resolve_data_dir();
            let mut store = AppStore::load_from_dir(&data_dir)?;
            store.app_version = app.package_info().version.to_string();
            let inbox_tracker = agy_bridge::InboxTracker::new();
            let boot_inbox_changed = agy_bridge::ingest_inbox_on_boot(&mut store, &inbox_tracker);
            let initial_hotkey = store.config.hotkey.clone();
            let initial_autostart = store.config.autostart_enabled;
            let initial_state = store.state.clone();
            let initial_config = store.config.clone();
            let initial_state_existed = store.state_existed_on_load;

            let (cloud_sync_tx, cloud_sync_rx) = tokio::sync::mpsc::unbounded_channel::<()>();
            let (bounds_save_tx, mut bounds_save_rx) = tokio::sync::mpsc::unbounded_channel::<()>();
            let cloud_sync_in_flight = Arc::new(AtomicBool::new(false));
            let cloud_sync_lock = Arc::new(tokio::sync::Mutex::new(()));

            app.manage(AppState {
                store: Arc::new(Mutex::new(store)),
                collector: Arc::new(CollectorRuntime::new()),
                cloud_sync_tx: Some(cloud_sync_tx.clone()),
                cloud_sync_in_flight,
                cloud_sync_lock,
                pinned: Arc::new(AtomicBool::new(false)),
                window_initialized: Arc::new(AtomicBool::new(false)),
                bounds_save_tx: Some(bounds_save_tx),
                agy_login: Arc::new(agy_poll::AgyLoginController::new()),
                updater: Arc::new(updater::UpdaterRuntime::new()),
                last_shown_ms: Arc::new(AtomicU64::new(0)),
                last_blur_hidden_ms: Arc::new(AtomicU64::new(0)),
            });

            window::initialize_window_bounds(app.handle());
            let bounds_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while bounds_save_rx.recv().await.is_some() {
                    loop {
                        let sleep = tokio::time::sleep(std::time::Duration::from_millis(400));
                        tokio::pin!(sleep);
                        tokio::select! {
                            msg = bounds_save_rx.recv() => {
                                if msg.is_none() {
                                    break;
                                }
                            }
                            _ = &mut sleep => {
                                break;
                            }
                        }
                    }
                    window::capture_and_save_window_bounds(&bounds_handle);
                }
            });

            tray::setup_tray(app.handle())?;
            chrome_bridge::listen(app.handle().clone(),data_dir.clone());
            tray::update_tray_status(app.handle(), &initial_state, &initial_config);
            agy_bridge::spawn_inbox_watcher(app.handle().clone(), inbox_tracker);
            cdp_collector::spawn_background_scheduler(app.handle().clone());
            cloud_sync::CloudSyncWorker::spawn(app.handle().clone(), cloud_sync_rx);
            updater::spawn_startup_update_check(app.handle().clone());

            if boot_inbox_changed
                && !initial_state.accounts.is_empty()
                && cloud_sync::is_configured(&initial_config)
            {
                let _ = cloud_sync_tx.send(());
            }

            if !initial_state_existed
                && initial_state.accounts.is_empty()
                && cloud_sync::is_configured(&initial_config)
            {
                cloud_sync::spawn_startup_cloud_bootstrap(app.handle().clone());
            } else {
                cdp_collector::bootstrap_unmapped_profiles(app.handle().clone());
            }

            if !initial_hotkey.is_empty() {
                if let Err(err) = window::register_hotkey(app.handle(), &initial_hotkey) {
                    let _ = app.emit(
                        "qp://notify",
                        serde_json::json!({ "kind": "error", "text": err }),
                    );
                }
            }

            if initial_autostart {
                let _ = window::sync_autostart(app.handle(), true);
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        window::hide_popover(window.app_handle());
                    }
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                        if let Some(state) = window.app_handle().try_state::<AppState>() {
                            if let Some(tx) = &state.bounds_save_tx {
                                let _ = tx.send(());
                            }
                        }
                    }
                    WindowEvent::Focused(false) => {
                        window::handle_focus_lost(window.app_handle());
                    }
                    WindowEvent::Focused(true) => {
                        window::handle_focus_gained(window.app_handle());
                    }
                    _ => {}
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_hud_snapshot,
            accounts::chrome_account_suggestions,
            accounts::list_chrome_profiles,
            accounts::open_chrome_source,
            accounts::add_local_accounts,
            accounts::import_google_page,
            accounts::add_manual_pool,
            set_account_chrome_profile,
            update_desktop_config,
            update_pool_manual,
            rename_account,
            delete_account,
            reorder_accounts,
            cleanup_manual_pools,
            dismiss_alert,
            set_window_pinned,
            export_backup_json,
            import_backup_json,
            hide_popover,
            minimize_window,
            resize_popover,
            trigger_agy_login,
            submit_agy_login_code,
            cancel_agy_login,
            cdp_collector::connect_google_account,
            cdp_collector::relogin_google_account,
            cdp_collector::refresh_accounts,
            cdp_collector::cancel_collector,
            cdp_collector::get_collector_runtime_state,
            agy_bridge::install_agy_hooks,
            agy_bridge::uninstall_agy_hooks,
            agy_bridge::bind_pending_agy_account,
            agy_bridge::get_agy_bridge_status,
            cloud_sync::push_cloud_snapshot_now,
            cloud_sync::pull_cloud_snapshot_now,
            updater::check_app_update,
            updater::install_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running QuotaPilot desktop application");
}
