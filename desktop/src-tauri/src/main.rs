#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--register-chrome") {
        if quotapilot_desktop_lib::chrome_bridge::register().is_err() { std::process::exit(1); }
        return;
    }
    if quotapilot_desktop_lib::chrome_bridge::handle_extension() { return; }
    if quotapilot_desktop_lib::agy_bridge::maybe_handle_cli_flag() {
        return;
    }
    quotapilot_desktop_lib::run();
}
