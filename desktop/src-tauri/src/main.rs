#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if quotapilot_desktop_lib::agy_bridge::maybe_handle_cli_flag() {
        return;
    }
    quotapilot_desktop_lib::run();
}
