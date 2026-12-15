//! Blacklight Hub's Tauri shell: one window, the commands of `hub_core::service::Hub`, nothing more.
//! Each command runs off the main thread (they read folders, run programs, reach GitHub).
use hub_core::service::{Desktop, Hub, HubOptions};
use hub_core::types::*;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

type Hubs<'a> = State<'a, Arc<Hub>>;

/// Runs blocking work on Tauri's thread pool.
async fn off<T: Send + 'static>(
    hub: &Hubs<'_>,
    work: impl FnOnce(&Hub) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let hub = Arc::clone(hub.inner());
    tauri::async_runtime::spawn_blocking(move || work(&hub))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn version(hub: Hubs<'_>) -> String {
    hub.version()
}
#[tauri::command]
async fn list_projects(hub: Hubs<'_>) -> Result<Vec<HubProject>, String> {
    off(&hub, |h| Ok(h.list_projects())).await
}
#[tauri::command]
async fn get_project(hub: Hubs<'_>, id: String) -> Result<HubProject, String> {
    off(&hub, move |h| h.get_project(&id)).await
}
#[tauri::command]
async fn add_project(hub: Hubs<'_>, path: Option<String>) -> Result<Option<HubProject>, String> {
    off(&hub, move |h| h.add_project(path)).await
}
#[tauri::command]
async fn remove_project(hub: Hubs<'_>, id: String) -> Result<(), String> {
    off(&hub, move |h| h.remove_project(&id)).await
}
#[tauri::command]
async fn templates(hub: Hubs<'_>) -> Result<Vec<TemplateInfo>, String> {
    off(&hub, |h| Ok(h.templates())).await
}
#[tauri::command]
async fn create_project(hub: Hubs<'_>, request: CreateRequest) -> Result<Created, String> {
    off(&hub, move |h| h.create_project(request)).await
}
#[tauri::command]
async fn open_in_editor(hub: Hubs<'_>, id: String) -> Result<(), String> {
    off(&hub, move |h| h.open_in_editor(&id)).await
}
#[tauri::command]
async fn show_folder(hub: Hubs<'_>, id: String) -> Result<(), String> {
    off(&hub, move |h| h.show_folder(&id)).await
}
#[tauri::command]
async fn open_external(hub: Hubs<'_>, url: String) -> Result<(), String> {
    off(&hub, move |h| h.open_external(&url)).await
}
#[tauri::command]
async fn choose_folder(hub: Hubs<'_>, start: Option<String>) -> Result<Option<String>, String> {
    off(&hub, move |h| Ok(h.choose_folder(start))).await
}
#[tauri::command]
async fn releases(hub: Hubs<'_>) -> Result<Vec<EngineRelease>, String> {
    off(&hub, |h| h.releases()).await
}
#[tauri::command]
async fn registry(hub: Hubs<'_>) -> Result<Vec<RegistryModule>, String> {
    off(&hub, |h| h.registry()).await
}
#[tauri::command]
async fn registry_preview(hub: Hubs<'_>, name: String) -> Result<Option<String>, String> {
    off(&hub, move |h| h.registry_preview(&name)).await
}
#[tauri::command]
async fn tools(hub: Hubs<'_>) -> Result<ToolStatus, String> {
    off(&hub, |h| Ok(h.tools())).await
}
#[tauri::command]
fn settings(hub: Hubs<'_>) -> HubSettings {
    hub.settings()
}
#[tauri::command]
async fn set_settings(hub: Hubs<'_>, settings: SettingsPatch) -> Result<HubSettings, String> {
    off(&hub, move |h| h.set_settings(settings)).await
}
#[tauri::command]
async fn run_task(
    hub: Hubs<'_>,
    project_id: String,
    kind: TaskKind,
    arg: Option<String>,
    confirmed: Option<bool>,
) -> Result<TaskInfo, String> {
    off(&hub, move |h| h.run_task(&project_id, kind, arg, confirmed.unwrap_or(false))).await
}
#[tauri::command]
fn stop_task(hub: Hubs<'_>, id: String) -> Result<(), String> {
    hub.stop_task(&id)
}
#[tauri::command]
fn tasks(hub: Hubs<'_>) -> Vec<TaskInfo> {
    hub.tasks()
}

/// Dialogs, the browser and the file manager, through Tauri's plugins (Rust side only: the window
/// has no permission for them).
struct TauriDesktop(AppHandle);

impl Desktop for TauriDesktop {
    fn choose_folder(&self, start: Option<&Path>) -> Option<PathBuf> {
        let mut dialog = self.0.dialog().file();
        if let Some(window) = self.0.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        if let Some(start) = start.filter(|s| s.is_dir()) {
            dialog = dialog.set_directory(start);
        }
        dialog.blocking_pick_folder()?.into_path().ok()
    }
    fn open_url(&self, url: &str) -> Result<(), String> {
        self.0.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
    }
    fn show_item(&self, path: &Path) -> Result<(), String> {
        self.0.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = match std::env::var("BLACKLIGHT_HUB_DATA") {
                Ok(dir) if !dir.is_empty() => PathBuf::from(dir),
                _ => app.path().app_data_dir()?,
            };
            let create_dir = app.path().resource_dir()?.join("create-blacklight");
            let emitter = handle.clone();
            let hub = Hub::new(HubOptions::new(
                &app.package_info().version.to_string(),
                data_dir,
                create_dir,
                Arc::new(TauriDesktop(handle)),
                Arc::new(move |task: TaskInfo| {
                    let _ = emitter.emit("hub:task", task);
                }),
            ));
            app.manage(Arc::new(hub));
            Ok(())
        })
        .on_window_event(|window, event| {
            // Dev servers and builds end with the hub.
            if let tauri::WindowEvent::Destroyed = event {
                window.state::<Arc<Hub>>().runner.stop_all();
            }
        })
        .invoke_handler(tauri::generate_handler![
            version, list_projects, get_project, add_project, remove_project, templates,
            create_project, open_in_editor, show_folder, open_external, choose_folder, releases,
            registry, registry_preview, tools, settings, set_settings, run_task, stop_task, tasks
        ])
        .run(tauri::generate_context!())
        .expect("Blacklight Hub could not start");
}
