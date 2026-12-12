use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Runtime};

use crate::models::{LocalConfig, LocalState};
use crate::window;

pub const TRAY_ID: &str = "main-tray";

pub fn setup_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "打开面板", true, None::<&str>)?;
    let refresh_item = MenuItem::with_id(app, "refresh_all", "立即刷新全部", true, None::<&str>)?;
    let connect_item =
        MenuItem::with_id(app, "connect_google", "添加 Google 账号", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&open_item, &refresh_item, &connect_item, &separator, &quit_item],
    )?;

    #[cfg(target_os = "macos")]
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
    #[cfg(not(target_os = "macos"))]
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

    #[allow(unused_mut)]
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("QuotaPilot · 额度领航");

    #[cfg(target_os = "macos")]
    {
        builder = builder.icon_as_template(true);
    }

    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                window::show_popover(app, None);
            }
            "refresh_all" => {
                window::show_popover(app, None);
                let _ = app.emit(
                    "qp://notify",
                    serde_json::json!({
                        "kind": "info",
                        "text": "本地自动采集引擎将在下一阶段接入"
                    }),
                );
            }
            "connect_google" => {
                window::show_popover(app, None);
                let _ = app.emit(
                    "qp://notify",
                    serde_json::json!({
                        "kind": "info",
                        "text": "Google 账号登录采集将在下一阶段接入"
                    }),
                );
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                window::toggle_popover(tray.app_handle(), Some(rect));
            }
        })
        .build(app)?;

    Ok(())
}

pub fn compute_tray_display_pct(state: &LocalState) -> Option<i32> {
    let mut best_account_headroom: Option<f64> = None;

    for account in &state.accounts {
        let mut account_bottleneck: Option<f64> = None;
        for pool in &account.pools {
            if !pool.enabled || pool.layer != "core" {
                continue;
            }
            if matches!(
                pool.category.as_str(),
                "credits" | "cloud_credit" | "colab"
            ) {
                continue;
            }
            let pct = pool.percentage.unwrap_or_else(|| match pool.status.as_deref() {
                Some("limited") => 0.0,
                Some("low") => 20.0,
                Some("half") => 50.0,
                _ => 100.0,
            });
            account_bottleneck = Some(match account_bottleneck {
                Some(prev) => prev.min(pct),
                None => pct,
            });
        }
        if let Some(acc_pct) = account_bottleneck {
            best_account_headroom = Some(match best_account_headroom {
                Some(prev) => prev.max(acc_pct),
                None => acc_pct,
            });
        }
    }

    best_account_headroom.map(|v| v.round().clamp(0.0, 100.0) as i32)
}

pub fn update_tray_status<R: Runtime>(app: &AppHandle<R>, state: &LocalState, config: &LocalConfig) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };

    let display_pct = compute_tray_display_pct(state);
    let tooltip = match (state.accounts.len(), display_pct) {
        (0, _) => "QuotaPilot · 尚未添加 Google 账号".to_string(),
        (n, Some(pct)) => format!("QuotaPilot · {} 个账号 · 可用余量 {}%", n, pct),
        (n, None) => format!("QuotaPilot · {} 个账号", n),
    };
    let _ = tray.set_tooltip(Some(tooltip));

    #[cfg(target_os = "macos")]
    {
        if config.tray_show_remaining {
            if let Some(pct) = display_pct {
                let _ = tray.set_title(Some(format!("QP {}%", pct)));
                return;
            }
        }
        let _ = tray.set_title(None::<&str>);
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = config;
    }
}
