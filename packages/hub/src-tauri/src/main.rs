// No console window next to the hub on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    blacklight_hub_lib::run();
}
