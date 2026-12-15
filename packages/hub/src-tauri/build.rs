// The window may call these commands and nothing else (capabilities/main.json lists them).
const COMMANDS: &[&str] = &[
    "version",
    "list_projects",
    "get_project",
    "add_project",
    "remove_project",
    "templates",
    "create_project",
    "open_in_editor",
    "show_folder",
    "open_external",
    "choose_folder",
    "releases",
    "registry",
    "registry_preview",
    "tools",
    "settings",
    "set_settings",
    "run_task",
    "stop_task",
    "tasks",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("tauri build");
}
