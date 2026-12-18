use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime, State};
use tauri_plugin_updater::UpdaterExt;

use crate::AppState;

const RELEASE_NOTES_MAX_CHARS: usize = 400;
const PROGRESS_EMIT_STEP_BYTES: u64 = 65_536;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateProgress {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<u8>,
}

#[derive(Default)]
pub struct UpdaterRuntime {
    busy: AtomicBool,
}

struct BusyGuard<'a>(&'a AtomicBool);

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl UpdaterRuntime {
    pub fn new() -> Self {
        Self::default()
    }

    fn try_begin(&self) -> Option<BusyGuard<'_>> {
        self.busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| BusyGuard(&self.busy))
    }
}

pub fn compute_download_percent(downloaded: u64, total: Option<u64>) -> Option<u8> {
    let total_bytes = total.filter(|&n| n > 0)?;
    let clamped = downloaded.min(total_bytes);
    let pct = ((clamped as f64 / total_bytes as f64) * 100.0).round();
    Some((pct as u64).min(100) as u8)
}

pub fn summarize_release_notes(body: Option<&str>) -> Option<String> {
    let trimmed = body?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let count = trimmed.chars().count();
    if count <= RELEASE_NOTES_MAX_CHARS {
        return Some(trimmed.to_string());
    }
    let prefix: String = trimmed.chars().take(RELEASE_NOTES_MAX_CHARS).collect();
    Some(format!("{}…", prefix.trim_end()))
}

async fn check_update_inner<R: Runtime>(app: &AppHandle<R>) -> Result<AppUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let updater = app
        .updater()
        .map_err(|e| format!("初始化更新检查失败: {}", e))?;
    let maybe_update = updater
        .check()
        .await
        .map_err(|e| format!("检查更新失败: {}", e))?;

    match maybe_update {
        Some(update) => Ok(AppUpdateInfo {
            available: true,
            current_version,
            latest_version: Some(update.version),
            notes: summarize_release_notes(update.body.as_deref()),
            published_at: update.date.map(|d| d.to_string()),
        }),
        None => Ok(AppUpdateInfo {
            available: false,
            current_version,
            latest_version: None,
            notes: None,
            published_at: None,
        }),
    }
}

#[tauri::command]
pub async fn check_app_update(app: AppHandle) -> Result<AppUpdateInfo, String> {
    check_update_inner(&app).await
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let Some(_guard) = state.updater.try_begin() else {
        return Err("正在下载或安装更新，请稍候".to_string());
    };

    let updater = app
        .updater()
        .map_err(|e| format!("初始化更新器失败: {}", e))?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("检查更新失败: {}", e))?
    else {
        return Err("当前已是最新版本".to_string());
    };

    let mut downloaded_bytes: u64 = 0;
    let mut last_emitted_bytes: u64 = 0;
    let mut last_percent: Option<u8> = None;

    let _ = app.emit(
        "qp://update-progress",
        AppUpdateProgress {
            stage: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(0),
        },
    );

    let progress_app = app.clone();
    let finish_app = app.clone();

    update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded_bytes = downloaded_bytes.saturating_add(chunk_length as u64);
                let percent = compute_download_percent(downloaded_bytes, content_length);
                let step_reached =
                    downloaded_bytes.saturating_sub(last_emitted_bytes) >= PROGRESS_EMIT_STEP_BYTES;
                if percent != last_percent || step_reached {
                    last_percent = percent;
                    last_emitted_bytes = downloaded_bytes;
                    let _ = progress_app.emit(
                        "qp://update-progress",
                        AppUpdateProgress {
                            stage: "downloading".to_string(),
                            downloaded_bytes,
                            total_bytes: content_length,
                            percent,
                        },
                    );
                }
            },
            move || {
                let _ = finish_app.emit(
                    "qp://update-progress",
                    AppUpdateProgress {
                        stage: "installing".to_string(),
                        downloaded_bytes,
                        total_bytes: Some(downloaded_bytes),
                        percent: Some(100),
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("下载或安装更新失败: {}", e))?;

    let _ = app.emit(
        "qp://update-progress",
        AppUpdateProgress {
            stage: "restarting".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(100),
        },
    );

    tokio::time::sleep(Duration::from_millis(150)).await;
    app.restart();
}

pub fn spawn_startup_update_check<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        if let Ok(info) = check_update_inner(&app).await {
            if info.available {
                let _ = app.emit("qp://update-available", info);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{compute_download_percent, summarize_release_notes, UpdaterRuntime};

    #[test]
    fn computes_download_percent_with_safe_bounds() {
        assert_eq!(compute_download_percent(0, None), None);
        assert_eq!(compute_download_percent(512, Some(0)), None);
        assert_eq!(compute_download_percent(0, Some(1000)), Some(0));
        assert_eq!(compute_download_percent(500, Some(1000)), Some(50));
        assert_eq!(compute_download_percent(1500, Some(1000)), Some(100));
    }

    #[test]
    fn summarizes_release_notes_respecting_utf8_boundaries() {
        assert_eq!(summarize_release_notes(None), None);
        assert_eq!(summarize_release_notes(Some("   \n\t  ")), None);
        assert_eq!(
            summarize_release_notes(Some("  修复已知问题  ")),
            Some("修复已知问题".to_string())
        );

        let long_cn = "中".repeat(450);
        let summary = summarize_release_notes(Some(&long_cn)).unwrap();
        assert!(summary.ends_with('…'));
        assert_eq!(summary.chars().count(), 401);
    }

    #[test]
    fn updater_runtime_guard_prevents_concurrent_runs_and_resets_on_drop() {
        let rt = UpdaterRuntime::new();
        {
            let guard = rt.try_begin();
            assert!(guard.is_some());
            assert!(rt.try_begin().is_none());
        }
        assert!(rt.try_begin().is_some());
    }
}
