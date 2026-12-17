//! Everything the hub does, behind the commands the window calls. Tauri is only reached through
//! `Desktop` (dialogs, the browser, the file manager), so the tests drive this with a fake one.
//! Every argument is checked here: the window is never trusted.
use crate::env::{command, shell_env, tool_status, Env};
use crate::project::{cli_command, find_game, read_project};
use crate::remote::{
    cached_json, fetch_json, parse_registry, parse_releases, DEFAULT_REGISTRY, ENGINE_REPOSITORY,
    ITEM_NAME,
};
use crate::store::HubStore;
use crate::tasks::{TaskRunner, TaskSpec};
use crate::types::*;
use regex::Regex;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, LazyLock, Mutex};

/// What the hub needs from the desktop: the folder dialog, the browser and the file manager.
pub trait Desktop: Send + Sync {
    fn choose_folder(&self, start: Option<&Path>) -> Option<PathBuf>;
    fn open_url(&self, url: &str) -> Result<(), String>;
    fn show_item(&self, path: &Path) -> Result<(), String>;
}

pub type Fetch = Arc<dyn Fn(&str) -> Result<Value, String> + Send + Sync>;

pub struct HubOptions {
    pub version: String,
    pub data_dir: PathBuf,
    /// create-blacklight as the engine release ships it: dist/, templates/, shared/.
    pub create_dir: PathBuf,
    pub desktop: Arc<dyn Desktop>,
    pub emit: crate::tasks::Emit,
    pub env: Arc<dyn Fn() -> Env + Send + Sync>,
    pub fetch: Fetch,
    /// Downloads icons (`crate::icons::fetch_bytes` in the app).
    pub fetch_bytes: crate::icons::FetchBytes,
    /// A local engine checkout new projects link to instead of a release (tests, engine work).
    pub link: Option<String>,
}

impl HubOptions {
    /// The options of the real app.
    pub fn new(
        version: &str,
        data_dir: PathBuf,
        create_dir: PathBuf,
        desktop: Arc<dyn Desktop>,
        emit: crate::tasks::Emit,
    ) -> Self {
        Self {
            version: version.into(),
            data_dir,
            create_dir,
            desktop,
            emit,
            env: Arc::new(shell_env),
            fetch: Arc::new(fetch_json),
            fetch_bytes: Arc::new(crate::icons::fetch_bytes),
            link: std::env::var("BLACKLIGHT_HUB_LINK")
                .ok()
                .filter(|l| !l.is_empty()),
        }
    }
}

const TEMPLATE_TEXT: [(&str, &str, &str); 7] = [
    ("empty", "Empty", "One scene and nothing else."),
    (
        "platformer",
        "Platformer",
        "A character that runs, jumps and collects.",
    ),
    (
        "persona-menu",
        "Menus",
        "A title screen and a stylised pause menu.",
    ),
    (
        "visual-novel",
        "Visual novel",
        "Ink dialogue with choices and portraits.",
    ),
    (
        "rpg",
        "Role-playing game",
        "Towns, a quest, a party and turn-based battles.",
    ),
    ("2d-with-3d", "2D with 3D", "glTF models between 2D layers."),
    (
        "party-game",
        "Party game",
        "Up to 8 players, mini-games, online play.",
    ),
];

static VERSION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$").unwrap());
static FOLDER_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$").unwrap());
/// A module as `blacklight add` takes it: a registry name or an npm package name.
static MODULE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(@[a-z0-9][\w.-]*/)?[a-z0-9][\w.-]*$").unwrap());

fn text<'a>(value: &'a str, what: &str) -> Result<&'a str, String> {
    if value.is_empty() || value.len() > 4096 {
        Err(format!("{what} is missing."))
    } else {
        Ok(value)
    }
}

fn version(value: &str) -> Result<String, String> {
    let v = text(value, "The version")?.trim_start_matches('v');
    if VERSION.is_match(v) {
        Ok(v.to_string())
    } else {
        Err(format!("{v} is not a version."))
    }
}

pub struct Hub {
    o: HubOptions,
    store: Mutex<HubStore>,
    pub runner: TaskRunner,
}

impl Hub {
    pub fn new(o: HubOptions) -> Self {
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
            .unwrap_or_default();
        let projects_dir = PathBuf::from(home).join("Blacklight Projects");
        let store = HubStore::open(
            o.data_dir.join("hub.json"),
            HubSettings {
                projects_dir: projects_dir.to_string_lossy().into(),
            },
        );
        let runner = TaskRunner::new(o.emit.clone(), o.env.clone());
        Self {
            o,
            store: Mutex::new(store),
            runner,
        }
    }

    pub fn version(&self) -> String {
        self.o.version.clone()
    }

    fn entry(&self, id: &str) -> Result<crate::project::ProjectEntry, String> {
        self.store.lock().unwrap().find(text(id, "The project")?)
    }

    pub fn list_projects(&self) -> Vec<HubProject> {
        let entries = self.store.lock().unwrap().projects().to_vec();
        let mut projects: Vec<HubProject> = entries.iter().map(read_project).collect();
        projects.sort_by_key(|p| std::cmp::Reverse(p.opened_at.unwrap_or(p.added_at)));
        projects
    }

    pub fn get_project(&self, id: &str) -> Result<HubProject, String> {
        Ok(read_project(&self.entry(id)?))
    }

    /// Adds a game folder; asks for one when `path` is `None`. `None` when the dialog is cancelled.
    pub fn add_project(&self, path: Option<String>) -> Result<Option<HubProject>, String> {
        let picked = match path {
            Some(p) => PathBuf::from(text(&p, "The folder")?),
            None => match self.o.desktop.choose_folder(None) {
                Some(p) => p,
                None => return Ok(None),
            },
        };
        let game = find_game(&picked)
            .ok_or("No game.config.ts in this folder: pick the folder of a game.")?;
        let entry = self.store.lock().unwrap().add(&game)?;
        Ok(Some(read_project(&entry)))
    }

    pub fn remove_project(&self, id: &str) -> Result<(), String> {
        let entry = self.entry(id)?;
        for task in self.runner.list() {
            if task.project_id == entry.id && task.state == TaskState::Running {
                self.runner.stop(&task.id);
            }
        }
        self.store.lock().unwrap().remove(&entry.id)
    }

    fn template_names(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.o.create_dir.join("templates"))
            .map(|it| {
                it.flatten()
                    .filter(|e| e.path().join("package.json").is_file())
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default();
        let rank = |n: &str| TEMPLATE_TEXT.iter().position(|t| t.0 == n).unwrap_or(99);
        names.sort_by_key(|n| (rank(n), n.clone()));
        names
    }

    pub fn templates(&self) -> Vec<TemplateInfo> {
        self.template_names()
            .into_iter()
            .map(|name| {
                let known = TEMPLATE_TEXT.iter().find(|t| t.0 == name);
                TemplateInfo {
                    label: known
                        .map(|t| t.1.to_string())
                        .unwrap_or_else(|| name.clone()),
                    hint: known.map(|t| t.2.to_string()).unwrap_or_default(),
                    name,
                }
            })
            .collect()
    }

    /// Copies a template with create-blacklight (the engine's own scaffolder, run by the Node the
    /// project needs anyway), lists the project and starts its install.
    pub fn create_project(&self, request: CreateRequest) -> Result<Created, String> {
        let name = text(request.name.trim(), "The project name")?;
        if !FOLDER_NAME.is_match(name) {
            return Err(
                "Use letters, digits, dots, dashes or underscores for the folder name.".into(),
            );
        }
        let parent = PathBuf::from(text(&request.parent, "The location")?);
        if !parent.is_absolute() || !parent.is_dir() {
            return Err("The location does not exist: choose another folder.".into());
        }
        let template = text(&request.template, "The template")?;
        if !self.template_names().iter().any(|t| t == template)
            && !self.is_market_template(template)
        {
            return Err(format!("Unknown template \"{template}\"."));
        }
        let engine_version = version(&request.engine_version)?;
        let dir = parent.join(name);
        if dir.exists()
            && fs::read_dir(&dir)
                .map(|mut d| d.next().is_some())
                .unwrap_or(true)
        {
            return Err(format!(
                "{name} already exists there and is not empty: choose another name."
            ));
        }
        let mut args = vec![
            self.o
                .create_dir
                .join("dist/index.js")
                .to_string_lossy()
                .to_string(),
            dir.to_string_lossy().to_string(),
            "--template".into(),
            template.to_string(),
            "--engine-version".into(),
            engine_version,
        ];
        if let Some(link) = &self.o.link {
            args.extend(["--link".into(), link.clone()]);
        }
        // create-blacklight asks before it copies a community template; the window asked already.
        if request.confirmed && self.is_market_template(template) {
            args.push("--yes".into());
        }
        let out = command("node", &args, &(self.o.env)())
            .current_dir(&parent)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    "Node.js was not found: install it (Settings > Tools lists what a project needs).".to_string()
                } else {
                    e.to_string()
                }
            })?;
        if !out.status.success() {
            let error = String::from_utf8_lossy(&out.stderr);
            let error = crate::tasks::plain(&error);
            return Err(error
                .trim()
                .trim_start_matches("create-blacklight: ")
                .to_string());
        }
        let entry = self.store.lock().unwrap().add(&dir)?;
        let task = self.run_task(&entry.id, TaskKind::Install, None, false)?;
        Ok(Created {
            project: read_project(&entry),
            task,
        })
    }

    pub fn open_in_editor(&self, id: &str) -> Result<(), String> {
        let entry = self.entry(id)?;
        let env = (self.o.env)();
        let spawned = command("code", std::slice::from_ref(&entry.path), &env)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if spawned.is_err() {
            // On macOS the app is there even when its `code` command was never put in PATH.
            let fallback = cfg!(target_os = "macos")
                && command(
                    "open",
                    &[
                        "-b".into(),
                        "com.microsoft.VSCode".into(),
                        entry.path.clone(),
                    ],
                    &env,
                )
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if !fallback {
                return Err("VS Code's code command was not found. In VS Code, run \"Shell Command: Install 'code' command in PATH\".".into());
            }
        }
        self.store.lock().unwrap().touch(&entry.id)
    }

    pub fn show_folder(&self, id: &str) -> Result<(), String> {
        self.o.desktop.show_item(Path::new(&self.entry(id)?.path))
    }

    /// Opens a web page (release notes, docs) or the running game on this machine.
    pub fn open_external(&self, url: &str) -> Result<(), String> {
        let url = text(url, "The address")?;
        let local = [
            "http://localhost:",
            "http://127.0.0.1:",
            "http://localhost/",
            "http://127.0.0.1/",
        ]
        .iter()
        .any(|p| url.starts_with(p));
        if !(url.starts_with("https://") || local) || url.chars().any(char::is_whitespace) {
            return Err("Only web pages can be opened.".into());
        }
        self.o.desktop.open_url(url)
    }

    pub fn choose_folder(&self, start: Option<String>) -> Option<String> {
        let start = start
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(self.store.lock().unwrap().settings().projects_dir));
        self.o
            .desktop
            .choose_folder(Some(&start))
            .map(|p| p.to_string_lossy().into())
    }

    pub fn releases(&self) -> Result<Vec<EngineRelease>, String> {
        let url = format!("https://api.github.com/repos/{ENGINE_REPOSITORY}/releases?per_page=50");
        let list = cached_json(
            &url,
            &self.o.data_dir.join("cache/releases.json"),
            &*self.o.fetch,
        )?;
        Ok(parse_releases(&list))
    }

    fn registry_index(&self) -> (String, PathBuf) {
        let env = (self.o.env)();
        let registry = env
            .get("BLACKLIGHT_REGISTRY")
            .filter(|r| !r.is_empty())
            .map(String::as_str)
            .unwrap_or(DEFAULT_REGISTRY);
        (
            format!("{}/v1/index.json", registry.trim_end_matches('/')),
            self.o.data_dir.join("cache/registry.json"),
        )
    }

    /// The market as last read: the kept copy when there is one (no network), else a fresh read.
    fn known_items(&self) -> Vec<RegistryModule> {
        let (url, cache) = self.registry_index();
        let index = fs::read_to_string(&cache)
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .or_else(|| cached_json(&url, &cache, &*self.o.fetch).ok());
        index
            .map(|index| parse_registry(&index, &url))
            .unwrap_or_default()
    }

    fn is_market_template(&self, name: &str) -> bool {
        ITEM_NAME.is_match(name)
            && self
                .known_items()
                .iter()
                .any(|i| i.name == name && i.kind == ItemKind::Template)
    }

    pub fn registry(&self) -> Result<Vec<RegistryModule>, String> {
        let (url, cache) = self.registry_index();
        let index = cached_json(&url, &cache, &*self.o.fetch)?;
        let icons = self.o.data_dir.join("cache/icons");
        let mut modules = parse_registry(&index, &url);
        // One download per icon and then from the cache; items without one show a puzzle piece.
        // A few at a time: the community tier can list hundreds.
        for chunk in modules.chunks_mut(8) {
            std::thread::scope(|scope| {
                for module in chunk {
                    let (icons, fetch) = (&icons, &self.o.fetch_bytes);
                    scope.spawn(move || {
                        module.icon = module
                            .icon
                            .take()
                            .and_then(|u| crate::icons::remote_icon(&u, icons, fetch));
                    });
                }
            });
        }
        Ok(modules)
    }

    /// A market item's screenshot as a `data:` URL, asked for by its card (not inlined into the
    /// registry answer: up to 1 MiB each). `None` when it has none or it cannot be read.
    pub fn registry_preview(&self, name: &str) -> Result<Option<String>, String> {
        let name = text(name, "The item")?;
        if !ITEM_NAME.is_match(name) {
            return Err(format!("\"{name}\" is not a market item name."));
        }
        let url = self
            .known_items()
            .into_iter()
            .find(|i| i.name == name)
            .and_then(|i| i.preview_url);
        Ok(url.and_then(|u| {
            crate::icons::remote_preview(
                &u,
                &self.o.data_dir.join("cache/previews"),
                &self.o.fetch_bytes,
            )
        }))
    }

    pub fn tools(&self) -> ToolStatus {
        tool_status(&(self.o.env)())
    }

    pub fn settings(&self) -> HubSettings {
        self.store.lock().unwrap().settings()
    }

    pub fn set_settings(&self, patch: SettingsPatch) -> Result<HubSettings, String> {
        let mut store = self.store.lock().unwrap();
        match patch.projects_dir {
            Some(dir) => {
                let path = PathBuf::from(text(&dir, "The projects folder")?);
                if !path.is_absolute() || !path.is_dir() {
                    return Err("That folder does not exist: choose another one.".into());
                }
                store.set_projects_dir(path.to_string_lossy().into())
            }
            None => Ok(store.settings()),
        }
    }

    /// Runs one of the project's commands. `confirmed` is the person's yes to a question the CLI
    /// would ask: adding a community item that nobody reviewed (`add --yes`), removing copied
    /// content whose files changed since (`remove --force`).
    pub fn run_task(
        &self,
        project_id: &str,
        kind: TaskKind,
        arg: Option<String>,
        confirmed: bool,
    ) -> Result<TaskInfo, String> {
        let entry = self.entry(project_id)?;
        let project = read_project(&entry);
        if project.missing {
            return Err("The project folder or its game.config.ts is gone.".into());
        }
        let pm = project.package_manager;
        let mut kept_arg = None;
        let (program, args) = match kind {
            TaskKind::Install => (pm.command().to_string(), vec!["install".to_string()]),
            TaskKind::Dev => cli_command(pm, &["dev"]),
            TaskKind::Doctor => cli_command(pm, &["doctor"]),
            TaskKind::Build => {
                let target = text(arg.as_deref().unwrap_or(""), "The target")?.to_string();
                if !TARGETS.contains(&target.as_str()) {
                    return Err(format!("Unknown target \"{target}\"."));
                }
                kept_arg = Some(target.clone());
                cli_command(pm, &["build", "--target", &target])
            }
            TaskKind::Add | TaskKind::Remove => {
                let module = text(arg.as_deref().unwrap_or(""), "The plugin")?.to_string();
                if !MODULE.is_match(&module) {
                    return Err(format!("\"{module}\" is not a plugin name."));
                }
                kept_arg = Some(module.clone());
                let (verb, flag) = if kind == TaskKind::Add {
                    ("add", "--yes")
                } else {
                    ("remove", "--force")
                };
                let mut args = vec![verb, module.as_str()];
                if confirmed {
                    args.push(flag);
                }
                cli_command(pm, &args)
            }
            TaskKind::Upgrade => {
                let v = version(arg.as_deref().unwrap_or(""))?;
                kept_arg = Some(v.clone());
                cli_command(pm, &["upgrade", &v])
            }
        };
        if !matches!(kind, TaskKind::Install | TaskKind::Upgrade) && !project.installed {
            return Err("Install the project first: its packages are missing.".into());
        }
        Ok(self.runner.start(TaskSpec {
            project_id: entry.id,
            kind,
            arg: kept_arg,
            cwd: PathBuf::from(entry.path),
            program,
            args,
        }))
    }

    pub fn stop_task(&self, id: &str) -> Result<(), String> {
        self.runner.stop(text(id, "The task")?);
        Ok(())
    }

    pub fn tasks(&self) -> Vec<TaskInfo> {
        self.runner.list()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(Default)]
    struct FakeDesktop {
        folder: Mutex<Option<PathBuf>>,
        opened: Mutex<Vec<String>>,
    }
    impl Desktop for FakeDesktop {
        fn choose_folder(&self, _start: Option<&Path>) -> Option<PathBuf> {
            self.folder.lock().unwrap().clone()
        }
        fn open_url(&self, url: &str) -> Result<(), String> {
            self.opened.lock().unwrap().push(url.into());
            Ok(())
        }
        fn show_item(&self, path: &Path) -> Result<(), String> {
            self.opened
                .lock()
                .unwrap()
                .push(path.to_string_lossy().into());
            Ok(())
        }
    }

    fn hub(dir: &Path, desktop: Arc<FakeDesktop>) -> Hub {
        let create = dir.join("create");
        fs::create_dir_all(create.join("templates/empty")).unwrap();
        fs::write(create.join("templates/empty/package.json"), "{}").unwrap();
        fs::create_dir_all(create.join("templates/platformer")).unwrap();
        fs::write(create.join("templates/platformer/package.json"), "{}").unwrap();
        fs::create_dir_all(create.join("templates/_notatemplate")).unwrap();
        Hub::new(HubOptions {
            version: "1.6.0".into(),
            data_dir: dir.join("data"),
            create_dir: create,
            desktop,
            emit: Arc::new(|_| {}),
            env: Arc::new(|| std::env::vars().collect()),
            fetch: Arc::new(|url| {
                if url.contains("api.github.com") {
                    Ok(json!([{ "tag_name": "v1.6.0" }, { "tag_name": "v1.5.0" }]))
                } else {
                    Ok(json!({ "modules": [
                        { "name": "sqlite", "icon": "icons/sqlite.svg" },
                        { "name": "dungeon", "kind": "template", "tier": "community",
                          "preview": "previews/dungeon.png" },
                        { "name": "mii-pack", "kind": "assets", "tier": "verified" }
                    ] }))
                }
            }),
            fetch_bytes: Arc::new(|url| {
                if url.ends_with("/registry/v1/previews/dungeon.png") {
                    return Ok(b"png".to_vec());
                }
                assert!(url.ends_with("/registry/v1/icons/sqlite.svg"), "{url}");
                Ok(b"<svg/>".to_vec())
            }),
            link: None,
        })
    }

    fn game(dir: &Path, installed: bool) -> PathBuf {
        let game = dir.join("games/numx/game");
        fs::create_dir_all(game.join("scenes/title")).unwrap();
        fs::write(
            game.join("game.config.ts"),
            "export default { name: 'NumX' };",
        )
        .unwrap();
        fs::write(game.join("scenes/title/title.scene.ts"), "").unwrap();
        if installed {
            fs::create_dir_all(game.join("node_modules")).unwrap();
        }
        game
    }

    #[test]
    fn add_list_remove() {
        let dir = tempfile::tempdir().unwrap();
        let desktop = Arc::new(FakeDesktop::default());
        let hub = hub(dir.path(), desktop.clone());
        let game = game(dir.path(), false);
        // A repository root finds its game folder.
        *desktop.folder.lock().unwrap() = Some(dir.path().join("games/numx"));
        let added = hub.add_project(None).unwrap().unwrap();
        assert_eq!(added.name, "NumX");
        assert_eq!(PathBuf::from(&added.path), game);
        assert_eq!(hub.list_projects().len(), 1);
        *desktop.folder.lock().unwrap() = None;
        assert!(hub.add_project(None).unwrap().is_none(), "cancelled dialog");
        assert!(hub
            .add_project(Some(dir.path().join("nothing").to_string_lossy().into()))
            .unwrap_err()
            .contains("game.config.ts"));
        hub.show_folder(&added.id).unwrap();
        hub.remove_project(&added.id).unwrap();
        assert!(hub.list_projects().is_empty());
        assert!(game.exists(), "the folder stays");
    }

    #[test]
    fn checks_every_argument() {
        let dir = tempfile::tempdir().unwrap();
        let hub = hub(dir.path(), Arc::new(FakeDesktop::default()));
        let id = hub
            .add_project(Some(game(dir.path(), false).to_string_lossy().into()))
            .unwrap()
            .unwrap()
            .id;
        let run = |kind, arg: &str| {
            hub.run_task(&id, kind, Some(arg.into()), false)
                .unwrap_err()
        };
        assert!(run(TaskKind::Build, "playstation").contains("Unknown target"));
        assert!(run(TaskKind::Add, "http; rm -rf /").contains("not a plugin name"));
        assert!(run(TaskKind::Upgrade, "latest").contains("not a version"));
        assert!(hub
            .run_task(&id, TaskKind::Dev, None, false)
            .unwrap_err()
            .contains("Install the project first"));
        assert!(hub
            .run_task("nope", TaskKind::Dev, None, false)
            .unwrap_err()
            .contains("no longer in the hub"));
        assert!(hub.open_external("file:///etc/passwd").is_err());
        assert!(hub.open_external("javascript:alert(1)").is_err());
        assert!(hub
            .open_external("https://github.com/beedywool/blacklight-engine/releases")
            .is_ok());
        assert!(hub.open_external("http://localhost:5173/").is_ok());
        let create = |name: &str, template: &str, version: &str| {
            hub.create_project(CreateRequest {
                name: name.into(),
                parent: dir.path().to_string_lossy().into(),
                template: template.into(),
                engine_version: version.into(),
                confirmed: false,
            })
            .unwrap_err()
        };
        assert!(create("../escape", "empty", "1.6.0").contains("folder name"));
        assert!(create("ok", "evil", "1.6.0").contains("Unknown template"));
        // A market item is a template only when the registry says so.
        assert!(create("ok", "mii-pack", "1.6.0").contains("Unknown template"));
        assert!(create("ok", "--help", "1.6.0").contains("Unknown template"));
        assert!(create("ok", "empty", "main").contains("not a version"));
        assert!(create("games", "empty", "1.6.0").contains("not empty"));
        assert!(hub
            .set_settings(SettingsPatch {
                projects_dir: Some("relative/dir".into())
            })
            .is_err());
    }

    #[test]
    fn templates_releases_registry() {
        let dir = tempfile::tempdir().unwrap();
        let hub = hub(dir.path(), Arc::new(FakeDesktop::default()));
        let names: Vec<_> = hub
            .templates()
            .into_iter()
            .map(|t| (t.name, t.label))
            .collect();
        assert_eq!(
            names,
            vec![
                ("empty".into(), "Empty".into()),
                ("platformer".into(), "Platformer".into())
            ]
        );
        assert_eq!(hub.releases().unwrap()[0].version, "1.6.0");
        let registry = hub.registry().unwrap();
        assert_eq!(registry[0].name, "sqlite");
        assert_eq!(
            registry[0].icon.as_deref(),
            Some("data:image/svg+xml;base64,PHN2Zy8+")
        );
        assert_eq!(
            (registry[1].kind, registry[1].tier),
            (ItemKind::Template, Tier::Community)
        );
        assert!(hub.is_market_template("dungeon"));
        assert!(!hub.is_market_template("mii-pack"));
        assert_eq!(
            hub.registry_preview("dungeon").unwrap().as_deref(),
            Some("data:image/png;base64,cG5n")
        );
        assert_eq!(hub.registry_preview("sqlite").unwrap(), None);
        assert!(hub.registry_preview("../x").is_err());
        assert!(hub.registry_preview("").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn runs_the_project_cli() {
        let dir = tempfile::tempdir().unwrap();
        let hub = hub(dir.path(), Arc::new(FakeDesktop::default()));
        let game = game(dir.path(), true);
        // A fake package manager in PATH that prints what it was asked.
        let bin = dir.path().join("bin");
        fs::create_dir_all(&bin).unwrap();
        let fake = bin.join("pnpm");
        fs::write(&fake, "#!/bin/sh\necho \"pnpm $*\"\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!(
            "{}:{}",
            bin.display(),
            std::env::var("PATH").unwrap_or_default()
        );
        let hub = Hub {
            o: HubOptions {
                env: Arc::new(move || {
                    let mut e: Env = std::env::vars().collect();
                    e.insert("PATH".into(), path.clone());
                    e
                }),
                ..hub.o
            },
            store: hub.store,
            runner: hub.runner,
        };
        let hub = Hub {
            runner: TaskRunner::new(Arc::new(|_| {}), hub.o.env.clone()),
            ..hub
        };
        let id = hub
            .add_project(Some(game.to_string_lossy().into()))
            .unwrap()
            .unwrap()
            .id;
        let task = hub
            .run_task(&id, TaskKind::Build, Some("web".into()), false)
            .unwrap();
        let done = hub.runner.wait(&task.id).unwrap();
        assert_eq!(done.state, TaskState::Done, "{}", done.output);
        assert_eq!(
            done.output.trim(),
            "pnpm exec blacklight build --target web"
        );
        assert_eq!(done.arg.as_deref(), Some("web"));
        // A confirmed add or remove answers the CLI's question with its flag.
        let output = |kind, confirmed| {
            let task = hub
                .run_task(&id, kind, Some("mii-pack".into()), confirmed)
                .unwrap();
            hub.runner.wait(&task.id).unwrap().output.trim().to_string()
        };
        assert_eq!(
            output(TaskKind::Add, false),
            "pnpm exec blacklight add mii-pack"
        );
        assert_eq!(
            output(TaskKind::Add, true),
            "pnpm exec blacklight add mii-pack --yes"
        );
        assert_eq!(
            output(TaskKind::Remove, true),
            "pnpm exec blacklight remove mii-pack --force"
        );
    }
}
