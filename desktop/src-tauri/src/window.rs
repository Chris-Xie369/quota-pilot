use std::str::FromStr;
use std::sync::atomic::Ordering;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, Rect, Runtime, WebviewWindow,
};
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
            "cmdorctrl" | "commandorcontrol" => {
                if cfg!(target_os = "macos") {
                    "Super".to_string()
                } else {
                    "Control".to_string()
                }
            }
            _ => part.to_string(),
        })
        .collect::<Vec<_>>()
        .join("+")
}

pub fn parse_hotkey(raw: &str) -> Result<Shortcut, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("快捷键不能为空".to_string());
    }
    if trimmed.split('+').any(|part| part.trim().is_empty()) {
        return Err(format!("无效快捷键格式 \"{}\"", trimmed));
    }
    let normalized = normalize_shortcut_str(trimmed);
    Shortcut::from_str(&normalized)
        .map_err(|e| format!("无效快捷键格式 \"{}\": {}", trimmed, e))
}

pub fn register_hotkey<R: Runtime>(app: &AppHandle<R>, raw_hotkey: &str) -> Result<(), String> {
    let trimmed = raw_hotkey.trim();
    let shortcut = if trimmed.is_empty() {
        None
    } else {
        Some(parse_hotkey(trimmed)?)
    };

    let gs = app.global_shortcut();
    gs.unregister_all()
        .map_err(|e| format!("注销旧快捷键失败: {}", e))?;

    if let Some(shortcut) = shortcut {
        gs.register(shortcut)
            .map_err(|e| format!("注册全局快捷键 \"{}\" 失败: {}", trimmed, e))?;
    }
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

    let monitor = tray_rect
        .as_ref()
        .and_then(|rect| {
            let monitors = window.available_monitors().ok()?;
            let geometries: Vec<MonitorGeometry> = monitors
                .iter()
                .map(|m| MonitorGeometry {
                    x: m.position().x,
                    y: m.position().y,
                    width: m.size().width as i32,
                    height: m.size().height as i32,
                    scale_factor: m.scale_factor(),
                })
                .collect();
            select_monitor_index_for_rect(&geometries, rect)
                .and_then(|idx| monitors.into_iter().nth(idx))
        })
        .or_else(|| window.current_monitor().ok().flatten())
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
    let max_y = (wa_y + wa_h - win_h - 12).max(min_y);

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
        state.last_blur_hidden_ms.store(0, Ordering::Relaxed);

        let pinned = state.pinned.load(Ordering::Relaxed);
        let syncing = state.cloud_sync_in_flight.load(Ordering::Relaxed);
        let collector_status = state.collector.snapshot_state();
        let snap = {
            state
                .store
                .lock()
                .ok()
                .and_then(|mut store| {
                    crate::build_snapshot(&mut store, &collector_status, pinned, syncing).ok()
                })
        };
        if let Some(snap) = snap {
            crate::broadcast_snapshot(app, &snap);
        }
    }
    position_popover(&window, tray_rect);
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn hide_popover<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<AppState>() {
        state.last_blur_hidden_ms.store(0, Ordering::Relaxed);
    }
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
        if tray_rect.is_some() {
            if let Some(state) = app.try_state::<AppState>() {
                let last_blur_ms = state.last_blur_hidden_ms.load(Ordering::Relaxed);
                if should_suppress_tray_reshow(now_millis(), last_blur_ms, TRAY_BLUR_DEBOUNCE_MS) {
                    state.last_blur_hidden_ms.store(0, Ordering::Relaxed);
                    return;
                }
            }
        }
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
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    let now = now_millis();
    let elapsed = now.saturating_sub(state.last_shown_ms.load(Ordering::Relaxed));
    if elapsed < 250 {
        return;
    }
    // Record blur-hide timestamp so a tray MouseDown->Focused(false) doesn't immediately reopen on MouseUp
    state
        .last_blur_hidden_ms
        .store(now.max(1), Ordering::Relaxed);
    let _ = window.hide();
}

pub fn resize_popover<R: Runtime>(app: &AppHandle<R>, width: f64, height: f64) {
    if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    let logical_size = LogicalSize::new(width, height);
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());

    let Some(monitor) = monitor else {
        let _ = window.set_size(logical_size);
        return;
    };

    let scale = monitor.scale_factor();
    let wa = monitor.work_area();
    let work_area = WorkAreaRect {
        x: wa.position.x,
        y: wa.position.y,
        width: wa.size.width as i32,
        height: wa.size.height as i32,
    };

    let new_phys = logical_size.to_physical::<u32>(scale);
    let new_w = new_phys.width as i32;
    let new_h = new_phys.height as i32;

    if let (Ok(old_pos), Ok(old_size)) = (window.outer_position(), window.outer_size()) {
        let current = WindowRect {
            x: old_pos.x,
            y: old_pos.y,
            width: old_size.width as i32,
            height: old_size.height as i32,
        };
        let (new_x, new_y) = compute_resized_popover_position(current, new_w, new_h, work_area);

        if new_y < old_pos.y {
            let _ = window.set_position(PhysicalPosition::new(new_x, new_y));
            let _ = window.set_size(logical_size);
        } else {
            let _ = window.set_size(logical_size);
            let _ = window.set_position(PhysicalPosition::new(new_x, new_y));
        }
    } else {
        let _ = window.set_size(logical_size);
    }
}

pub const TRAY_BLUR_DEBOUNCE_MS: u64 = 350;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WorkAreaRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorGeometry {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale_factor: f64,
}

impl MonitorGeometry {
    pub fn contains_point(&self, px: i32, py: i32) -> bool {
        px >= self.x
            && px < self.x.saturating_add(self.width)
            && py >= self.y
            && py < self.y.saturating_add(self.height)
    }
}

pub fn select_monitor_index_for_point(
    monitors: &[MonitorGeometry],
    px: i32,
    py: i32,
) -> Option<usize> {
    monitors.iter().position(|m| m.contains_point(px, py))
}

pub fn select_monitor_index_for_rect(
    monitors: &[MonitorGeometry],
    rect: &Rect,
) -> Option<usize> {
    for (idx, m) in monitors.iter().enumerate() {
        let r_pos = rect.position.to_physical::<i32>(m.scale_factor);
        let r_size = rect.size.to_physical::<u32>(m.scale_factor);
        let center_x = r_pos.x.saturating_add((r_size.width as i32) / 2);
        let center_y = r_pos.y.saturating_add((r_size.height as i32) / 2);
        if m.contains_point(center_x, center_y) {
            return Some(idx);
        }
    }
    None
}

pub fn should_suppress_tray_reshow(
    now_ms: u64,
    last_blur_hidden_ms: u64,
    debounce_ms: u64,
) -> bool {
    if last_blur_hidden_ms == 0 {
        return false;
    }
    match now_ms.checked_sub(last_blur_hidden_ms) {
        Some(elapsed) => elapsed <= debounce_ms,
        None => false,
    }
}

pub fn compute_resized_popover_position(
    current: WindowRect,
    new_width: i32,
    new_height: i32,
    work_area: WorkAreaRect,
) -> (i32, i32) {
    let min_x = work_area.x + 8;
    let max_x = (work_area.x + work_area.width - new_width - 8).max(min_x);
    let min_y = if cfg!(target_os = "macos") {
        work_area.y + 4
    } else {
        work_area.y + 8
    };
    let max_y = (work_area.y + work_area.height - new_height - 12).max(min_y);

    let new_x = current.x.clamp(min_x, max_x);

    let dist_top = current.y - work_area.y;
    let dist_bottom = (work_area.y + work_area.height) - (current.y + current.height);
    let target_y = if dist_bottom <= dist_top {
        (current.y + current.height) - new_height
    } else {
        current.y
    };

    let new_y = target_y.clamp(min_y, max_y);
    (new_x, new_y)
}

#[cfg(test)]
mod tests {
    use super::{
        compute_resized_popover_position, normalize_shortcut_str, parse_hotkey,
        select_monitor_index_for_point, select_monitor_index_for_rect, should_suppress_tray_reshow,
        MonitorGeometry, WindowRect, WorkAreaRect, TRAY_BLUR_DEBOUNCE_MS,
    };
    use tauri::{LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize, Position, Rect, Size};

    #[test]
    fn test_normalize_shortcut_str() {
        assert_eq!(normalize_shortcut_str("Option+Q"), "Alt+Q");
        assert_eq!(normalize_shortcut_str("Cmd + Shift + Q"), "Super+Shift+Q");
        assert_eq!(normalize_shortcut_str("ctrl+alt+p"), "Control+alt+p");
    }

    #[test]
    fn test_parse_hotkey_valid_and_invalid() {
        assert!(parse_hotkey("Alt+Q").is_ok());
        assert!(parse_hotkey("Option+Q").is_ok());
        assert!(parse_hotkey("CmdOrCtrl+Shift+Q").is_ok());

        assert!(parse_hotkey("NotAKey+++").is_err());
        assert!(parse_hotkey("Ctrl+").is_err());
        assert!(parse_hotkey("").is_err());
        assert!(parse_hotkey("   ").is_err());
    }

    #[test]
    fn test_select_monitor_for_point_and_rect_multi_monitor() {
        let right_setup = [
            MonitorGeometry {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
            },
            MonitorGeometry {
                x: 1920,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
            },
        ];

        assert_eq!(select_monitor_index_for_point(&right_setup, 1850, 1060), Some(0));
        assert_eq!(select_monitor_index_for_point(&right_setup, 3750, 1060), Some(1));
        assert_eq!(select_monitor_index_for_point(&right_setup, 5000, 1060), None);

        let right_tray_rect = Rect {
            position: Position::Physical(PhysicalPosition::new(3740, 1044)),
            size: Size::Physical(PhysicalSize::new(32, 32)),
        };
        assert_eq!(select_monitor_index_for_rect(&right_setup, &right_tray_rect), Some(1));

        // Negative left monitor (-1920..0) + primary (0..1920)
        let left_setup = [
            MonitorGeometry {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
            },
            MonitorGeometry {
                x: -1920,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
            },
        ];
        assert_eq!(select_monitor_index_for_point(&left_setup, -120, 1060), Some(1));
        let left_tray_rect = Rect {
            position: Position::Physical(PhysicalPosition::new(-160, 1044)),
            size: Size::Physical(PhysicalSize::new(32, 32)),
        };
        assert_eq!(select_monitor_index_for_rect(&left_setup, &left_tray_rect), Some(1));

        // Logical rect on HiDPI secondary monitor (scale 2.0, physical 1920..5760)
        let hidpi_setup = [
            MonitorGeometry {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
            },
            MonitorGeometry {
                x: 1920,
                y: 0,
                width: 3840,
                height: 2160,
                scale_factor: 2.0,
            },
        ];
        let logical_tray_rect = Rect {
            position: Position::Logical(LogicalPosition::new(2200.0, 1040.0)),
            size: Size::Logical(LogicalSize::new(24.0, 24.0)),
        };
        assert_eq!(
            select_monitor_index_for_rect(&hidpi_setup, &logical_tray_rect),
            Some(1)
        );
    }

    #[test]
    fn test_should_suppress_tray_reshow() {
        assert!(!should_suppress_tray_reshow(100, 0, TRAY_BLUR_DEBOUNCE_MS));
        assert!(should_suppress_tray_reshow(
            10_200,
            10_000,
            TRAY_BLUR_DEBOUNCE_MS
        ));
        assert!(should_suppress_tray_reshow(
            10_350,
            10_000,
            TRAY_BLUR_DEBOUNCE_MS
        ));
        assert!(!should_suppress_tray_reshow(
            10_351,
            10_000,
            TRAY_BLUR_DEBOUNCE_MS
        ));
        assert!(!should_suppress_tray_reshow(
            9_900,
            10_000,
            TRAY_BLUR_DEBOUNCE_MS
        ));
    }

    #[test]
    fn test_resize_popover_bottom_anchored_grows_upward_and_shrinks_back() {
        let wa = WorkAreaRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
        };
        let initial = WindowRect {
            x: 1408,
            y: 668,
            width: 500,
            height: 360,
        };

        let (x_grown, y_grown) = compute_resized_popover_position(initial, 500, 520, wa);
        assert_eq!((x_grown, y_grown), (1408, 508));
        assert!(y_grown + 520 <= wa.y + wa.height - 12);

        let grown = WindowRect {
            x: x_grown,
            y: y_grown,
            width: 500,
            height: 520,
        };
        let (x_shrunk, y_shrunk) = compute_resized_popover_position(grown, 500, 360, wa);
        assert_eq!((x_shrunk, y_shrunk), (1408, 668));
    }

    #[test]
    fn test_resize_popover_clamps_bottom_overflow_and_small_screen_top() {
        let wa = WorkAreaRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1040,
        };
        let tight_bottom = WindowRect {
            x: 1408,
            y: 672,
            width: 500,
            height: 360,
        };
        assert_eq!(
            compute_resized_popover_position(tight_bottom, 500, 520, wa),
            (1408, 508)
        );

        let short_wa = WorkAreaRect {
            x: 0,
            y: 0,
            width: 1280,
            height: 500,
        };
        let short_initial = WindowRect {
            x: 768,
            y: 128,
            width: 500,
            height: 360,
        };
        let expected_min_y = if cfg!(target_os = "macos") { 4 } else { 8 };
        assert_eq!(
            compute_resized_popover_position(short_initial, 500, 520, short_wa),
            (768, expected_min_y)
        );

        let offset_wa = WorkAreaRect {
            x: 1920,
            y: 40,
            width: 1920,
            height: 1000,
        };
        let offset_initial = WindowRect {
            x: 3328,
            y: 668,
            width: 500,
            height: 360,
        };
        assert_eq!(
            compute_resized_popover_position(offset_initial, 580, 520, offset_wa),
            (3252, 508)
        );
    }

    #[test]
    fn test_resize_popover_top_anchored_stays_anchored_unless_overflowing() {
        let mac_wa = WorkAreaRect {
            x: 0,
            y: 25,
            width: 1440,
            height: 875,
        };
        let top_initial = WindowRect {
            x: 928,
            y: 33,
            width: 500,
            height: 360,
        };
        assert_eq!(
            compute_resized_popover_position(top_initial, 500, 520, mac_wa),
            (928, 33)
        );

        let short_top_wa = WorkAreaRect {
            x: 0,
            y: 25,
            width: 1440,
            height: 560,
        };
        let low_top_initial = WindowRect {
            x: 928,
            y: 100,
            width: 500,
            height: 360,
        };
        assert_eq!(
            compute_resized_popover_position(low_top_initial, 500, 520, short_top_wa),
            (928, 53)
        );
    }
}
