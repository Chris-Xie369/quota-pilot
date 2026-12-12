use std::str::FromStr;
use std::sync::atomic::Ordering;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, PhysicalPosition, Rect, Runtime, WebviewWindow};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::AppState;

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn normalize_shortcut_str(raw: &str) -> String {
    raw.split('+')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(|part| match part.to_ascii_lowercase().as_str() {
            "option" | "opt" => "Alt".to_string(),
            "cmd" | "command" | "meta" | "win" => "Super".to_string(),
            "ctrl" | "control" => "Control".to_string(),
            _ => part.to_string(),
        })
        .collect::<Vec<_>>()
        .join("+")
}

pub fn register_hotkey<R: Runtime>(app: &AppHandle<R>, raw_hotkey: &str) -> Result<(), String> {
    let gs = app.global_shortcut();
    gs.unregister_all().map_err(|e| format!("注销旧快捷键失败: {}", e))?;

    let trimmed = raw_hotkey.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    let normalized = normalize_shortcut_str(trimmed);
    let shortcut = Shortcut::from_str(&normalized)
        .map_err(|e| format!("无效快捷键格式 \"{}\": {}", trimmed, e))?;

    gs.register(shortcut)
        .map_err(|e| format!("注册全局快捷键 \"{}\" 失败: {}", trimmed, e))?;
    Ok(())
}

pub fn sync_autostart<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|e| format!("启用开机自启失败: {}", e))
    } else {
        manager
            .disable()
            .map_err(|e| format!("关闭开机自启失败: {}", e))
    }
}

pub fn position_popover<R: Runtime>(window: &WebviewWindow<R>, tray_rect: Option<Rect>) {
    let Ok(win_size) = window.outer_size() else {
        return;
    };
    let win_w = win_size.width as i32;
    let win_h = win_size.height as i32;

    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());

    let Some(monitor) = monitor else {
        return;
    };

    let scale = monitor.scale_factor();
    let wa = monitor.work_area();
    let wa_x = wa.position.x;
    let wa_y = wa.position.y;
    let wa_w = wa.size.width as i32;
    let wa_h = wa.size.height as i32;

    let min_x = wa_x + 8;
    let max_x = (wa_x + wa_w - win_w - 8).max(min_x);
    let min_y = wa_y + 8;
    let max_y = (wa_y + wa_h - win_h - 8).max(min_y);

    let (x, y) = if let Some(rect) = tray_rect {
        let r_pos = rect.position.to_physical::<i32>(scale);
        let r_size = rect.size.to_physical::<u32>(scale);
        let center_x = r_pos.x + (r_size.width as i32) / 2;
        let target_x = (center_x - win_w / 2).clamp(min_x, max_x);

        #[cfg(target_os = "macos")]
        let target_y = (r_pos.y + r_size.height as i32 + 4).clamp(wa_y + 4, max_y);

        #[cfg(not(target_os = "macos"))]
        let target_y = if r_pos.y < wa_y + wa_h / 2 {
            min_y
        } else {
            max_y
        };

        (target_x, target_y)
    } else {
        #[cfg(target_os = "macos")]
        let target_y = min_y;
        #[cfg(not(target_os = "macos"))]
        let target_y = (wa_y + wa_h - win_h - 12).clamp(min_y, max_y);

        ((wa_x + wa_w - win_w - 12).clamp(min_x, max_x), target_y)
    };

    let _ = window.set_position(PhysicalPosition::new(x, y));
}

pub fn show_popover<R: Runtime>(app: &AppHandle<R>, tray_rect: Option<Rect>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Some(state) = app.try_state::<AppState>() {
        state.last_shown_ms.store(now_millis(), Ordering::Relaxed);
    }
    position_popover(&window, tray_rect);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn hide_popover<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

pub fn toggle_popover<R: Runtime>(app: &AppHandle<R>, tray_rect: Option<Rect>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    if visible {
        hide_popover(app);
    } else {
        show_popover(app, tray_rect);
    }
}

pub fn handle_focus_lost<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if state.pinned.load(Ordering::Relaxed) {
        return;
    }
    let elapsed = now_millis().saturating_sub(state.last_shown_ms.load(Ordering::Relaxed));
    if elapsed < 250 {
        return;
    }
    hide_popover(app);
}

#[cfg(test)]
mod tests {
    use super::normalize_shortcut_str;

    #[test]
    fn test_normalize_shortcut_str() {
        assert_eq!(normalize_shortcut_str("Option+Q"), "Alt+Q");
        assert_eq!(normalize_shortcut_str("Cmd + Shift + Q"), "Super+Shift+Q");
        assert_eq!(normalize_shortcut_str("ctrl+alt+p"), "Control+alt+p");
    }
}
