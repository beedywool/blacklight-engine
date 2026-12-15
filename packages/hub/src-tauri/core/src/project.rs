//! Reads a game folder as the hub shows it: name, engine version, scenes, objects, plugins. Plain
//! file reads; the tests run it on folders they write.
use crate::types::{
    CopiedContent, EngineRef, HubProject, InstalledPlugin, ItemKind, PackageManager,
};
use regex::Regex;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

pub const CONFIG_FILES: [&str; 2] = ["game.config.ts", "game.config.js"];
/// Where a game may sit inside a repository: the root, or a monorepo's game or client folder.
const GAME_FOLDERS: [&str; 3] = [".", "game", "client"];

fn has_config(dir: &Path) -> bool {
    CONFIG_FILES.iter().any(|f| dir.join(f).is_file())
}

/// The game folder for a folder someone picked: itself, a game folder inside it (`numx/game`), or
/// the game folder above it.
pub fn find_game(path: &Path) -> Option<PathBuf> {
    if !path.exists() {
        return None;
    }
    let dir = if path.is_dir() { path } else { path.parent()? };
    for sub in GAME_FOLDERS {
        let candidate = if sub == "." {
            dir.to_path_buf()
        } else {
            dir.join(sub)
        };
        if has_config(&candidate) {
            return Some(candidate);
        }
    }
    dir.ancestors()
        .skip(1)
        .find(|up| has_config(up))
        .map(Path::to_path_buf)
}

const VERSION: &str = r"(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)";
static TARBALL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!(r"blacklight-core-{VERSION}\.tgz$")).unwrap());
static PLAIN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!(r"^[~^=]?{VERSION}$")).unwrap());
static LOCAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(link|workspace|portal):").unwrap());
static NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bname\s*:\s*['"`]([^'"`]+)['"`]"#).unwrap());
static MODULES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bmodules\s*:\s*\{").unwrap());

/// The engine a project depends on, from the `@blacklight/core` range of its package.json.
pub fn engine_of(range: Option<&str>) -> EngineRef {
    let Some(range) = range else {
        return EngineRef::Unknown;
    };
    if LOCAL.is_match(range) {
        return EngineRef::Local;
    }
    let tarball = TARBALL.captures(range).map(|c| c[1].to_string());
    if range.starts_with("file:") {
        return EngineRef::Vendored { version: tarball };
    }
    if let Some(version) = tarball {
        return EngineRef::Release { version };
    }
    if let Some(c) = PLAIN.captures(range) {
        return EngineRef::Release {
            version: c[1].to_string(),
        };
    }
    EngineRef::Unknown
}

/// Module names listed under `modules` in game.config.ts: the top-level keys of that object.
pub fn config_modules(source: &str) -> Vec<String> {
    let Some(start) = MODULES.find(source) else {
        return vec![];
    };
    let bytes = source.as_bytes();
    let mut names: Vec<String> = vec![];
    let mut depth = 1;
    let mut token = String::new();
    let mut i = start.end();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c == b'-';
    while i < bytes.len() && depth > 0 {
        let c = bytes[i];
        // Comments and strings never open or close the object.
        if c == b'/' && bytes.get(i + 1) == Some(&b'/') {
            match source[i..].find('\n') {
                Some(n) => i += n + 1,
                None => break,
            }
            continue;
        }
        if c == b'/' && bytes.get(i + 1) == Some(&b'*') {
            match source[i..].find("*/") {
                Some(n) => i += n + 2,
                None => break,
            }
            continue;
        }
        if c == b'\'' || c == b'"' || c == b'`' {
            let Some(len) = source[i + 1..].find(c as char) else {
                break;
            };
            if depth == 1 {
                token = source[i + 1..i + 1 + len].to_string();
            }
            i += len + 2;
            continue;
        }
        match c {
            b'{' | b'[' | b'(' => depth += 1,
            b'}' | b']' | b')' => depth -= 1,
            b':' if depth == 1 && !token.is_empty() => {
                if !names.contains(&token) {
                    names.push(token.clone());
                }
                token.clear();
            }
            b',' if depth == 1 => token.clear(),
            _ if depth == 1 && word(c) => {
                if i > 0 && word(bytes[i - 1]) {
                    token.push(c as char);
                } else {
                    token = (c as char).to_string();
                }
            }
            _ => {}
        }
        i += 1;
    }
    names
}

/// The module a package holds, by the registry's naming conventions.
fn module_of_package(name: &str) -> Option<&str> {
    name.strip_prefix("@blacklight/module-")
        .or_else(|| name.strip_prefix("blacklight-module-"))
        .or_else(|| {
            let (scope, rest) = name.split_once('/')?;
            scope.starts_with('@').then_some(())?;
            rest.strip_prefix("blacklight-module-")
        })
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    package_manager: Option<String>,
    #[serde(default)]
    dependencies: HashMap<String, String>,
    #[serde(default)]
    dev_dependencies: HashMap<String, String>,
    #[serde(default)]
    blacklight: serde_json::Value,
}

/// Asset packs and objects copied from the market, as `blacklight add` records them under
/// `blacklight.content` of the game's package.json. Entries with a name or kind the hub would not
/// pass back to `blacklight remove`, or with folders outside the game, are left out.
pub fn copied_content(blacklight: &serde_json::Value) -> Vec<CopiedContent> {
    use serde_json::Value;
    let Some(content) = blacklight.get("content").and_then(Value::as_object) else {
        return vec![];
    };
    let inside = |f: &str| {
        !f.is_empty()
            && !f.starts_with(['/', '\\'])
            && !f.contains(':')
            && !f.split(['/', '\\']).any(|p| p == "..")
    };
    let mut out: Vec<CopiedContent> = content
        .iter()
        .filter(|(name, _)| crate::remote::ITEM_NAME.is_match(name))
        .filter_map(|(name, entry)| {
            let kind = ItemKind::parse(entry.get("kind")?.as_str()?)
                .filter(|k| matches!(k, ItemKind::Assets | ItemKind::Object))?;
            let text = |key: &str| entry.get(key).and_then(Value::as_str).map(String::from);
            let files: Vec<String> = entry
                .get("files")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default();
            files.iter().all(|f| inside(f)).then(|| CopiedContent {
                name: name.clone(),
                kind,
                source: text("source"),
                version: text("version"),
                files,
            })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// Folders of `dir` holding a `<name>.<kind>.ts` file named after them.
fn count_conventional(dir: &Path, kind: &str) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            ["ts", "js"]
                .iter()
                .any(|ext| e.path().join(format!("{name}.{kind}.{ext}")).is_file())
        })
        .count()
}

fn package_manager_of(root: &Path, manifest: &Manifest) -> PackageManager {
    let declared = manifest
        .package_manager
        .as_deref()
        .and_then(|p| match p.split('@').next() {
            Some("pnpm") => Some(PackageManager::Pnpm),
            Some("npm") => Some(PackageManager::Npm),
            Some("yarn") => Some(PackageManager::Yarn),
            Some("bun") => Some(PackageManager::Bun),
            _ => None,
        });
    // A lockfile above the game counts too: a monorepo installs from its root.
    for dir in root.ancestors() {
        if dir.join("pnpm-lock.yaml").exists() {
            return PackageManager::Pnpm;
        }
        if dir.join("bun.lock").exists() || dir.join("bun.lockb").exists() {
            return PackageManager::Bun;
        }
        if dir.join("yarn.lock").exists() {
            return PackageManager::Yarn;
        }
        if dir.join("package-lock.json").exists() {
            return PackageManager::Npm;
        }
        if declared.is_some() {
            break;
        }
    }
    declared.unwrap_or(PackageManager::Pnpm)
}

/// One entry of the hub's list.
#[derive(Debug, Clone, serde::Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntry {
    pub id: String,
    pub path: String,
    pub added_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<u64>,
}

/// Everything the hub shows about one game folder, read now.
pub fn read_project(entry: &ProjectEntry) -> HubProject {
    let root = Path::new(&entry.path);
    let folder = root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut project = HubProject {
        id: entry.id.clone(),
        path: entry.path.clone(),
        name: folder,
        engine: EngineRef::Unknown,
        scenes: 0,
        objects: 0,
        plugins: vec![],
        content: vec![],
        package_manager: PackageManager::Pnpm,
        installed: false,
        missing: true,
        added_at: entry.added_at,
        opened_at: entry.opened_at,
    };
    let Some(source) = CONFIG_FILES
        .iter()
        .find_map(|f| fs::read_to_string(root.join(f)).ok())
    else {
        return project;
    };
    let manifest: Manifest = fs::read_to_string(root.join("package.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let mut deps = manifest.dev_dependencies.clone();
    deps.extend(manifest.dependencies.clone());
    let enabled = config_modules(&source);
    let mut plugins: BTreeMap<String, InstalledPlugin> = BTreeMap::new();
    for package in deps.keys() {
        if let Some(name) = module_of_package(package) {
            plugins.insert(
                name.to_string(),
                InstalledPlugin {
                    name: name.to_string(),
                    package: Some(package.clone()),
                    enabled: enabled.iter().any(|e| e == name),
                    installed: true,
                    icon: root
                        .ancestors()
                        .map(|dir| dir.join("node_modules").join(package))
                        .find(|dir| dir.is_dir())
                        .and_then(|dir| crate::icons::package_icon(&dir)),
                },
            );
        }
    }
    for name in &enabled {
        plugins
            .entry(name.clone())
            .or_insert_with(|| InstalledPlugin {
                name: name.clone(),
                package: None,
                enabled: true,
                installed: false,
                icon: None,
            });
    }
    let scenes_dir = root.join("scenes");
    let scene_objects: usize = fs::read_dir(&scenes_dir)
        .map(|it| {
            it.flatten()
                .map(|scene| count_conventional(&scene.path().join("objects"), "object"))
                .sum()
        })
        .unwrap_or(0);
    if let Some(c) = NAME.captures(&source) {
        project.name = c[1].to_string();
    }
    project.engine = engine_of(deps.get("@blacklight/core").map(String::as_str));
    project.scenes = count_conventional(&scenes_dir, "scene");
    project.objects = count_conventional(&root.join("objects"), "object") + scene_objects;
    project.plugins = plugins.into_values().collect();
    project.content = copied_content(&manifest.blacklight);
    project.package_manager = package_manager_of(root, &manifest);
    project.installed = root.join("node_modules").is_dir();
    project.missing = false;
    project
}

/// The command that runs the project's own CLI, as typed in a terminal of the game folder.
pub fn cli_command(pm: PackageManager, args: &[&str]) -> (String, Vec<String>) {
    let (program, prefix): (&str, &[&str]) = match pm {
        PackageManager::Pnpm => ("pnpm", &["exec", "blacklight"]),
        PackageManager::Yarn => ("yarn", &["blacklight"]),
        PackageManager::Bun => ("bunx", &["blacklight"]),
        PackageManager::Npm => ("npx", &["blacklight"]),
    };
    (
        program.to_string(),
        prefix
            .iter()
            .chain(args.iter())
            .map(|s| s.to_string())
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, file: &str, text: &str) {
        let path = root.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn engine_versions() {
        let tgz = "https://github.com/x/y/releases/download/v1.6.0/blacklight-core-1.6.0.tgz";
        assert_eq!(
            engine_of(Some(tgz)),
            EngineRef::Release {
                version: "1.6.0".into()
            }
        );
        assert_eq!(
            engine_of(Some("file:../vendor/blacklight-core-1.4.0.tgz")),
            EngineRef::Vendored {
                version: Some("1.4.0".into())
            }
        );
        assert_eq!(
            engine_of(Some("link:../../engine/packages/core")),
            EngineRef::Local
        );
        assert_eq!(engine_of(Some("workspace:*")), EngineRef::Local);
        assert_eq!(
            engine_of(Some("^1.2.0")),
            EngineRef::Release {
                version: "1.2.0".into()
            }
        );
        assert_eq!(engine_of(Some("latest")), EngineRef::Unknown);
        assert_eq!(engine_of(None), EngineRef::Unknown);
    }

    #[test]
    fn modules_of_the_config() {
        let source = r#"export default defineGame({
  name: 'X',
  modules: {
    http: {},
    // sqlite: {},
    oidc: { issuer: 'https://sso', scopes: ['a', 'b'], nested: { deep: 1 } },
    'save-cloud': {},
    /* steam: {} */
  },
  other: { notAModule: 1 },
});"#;
        assert_eq!(config_modules(source), vec!["http", "oidc", "save-cloud"]);
        assert!(config_modules("export default {}").is_empty());
    }

    #[test]
    fn finds_the_game_folder() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "game/game.config.ts", "");
        write(dir.path(), "game/scenes/title/title.scene.ts", "");
        let game = dir.path().join("game");
        assert_eq!(find_game(dir.path()), Some(game.clone()));
        assert_eq!(find_game(&game), Some(game.clone()));
        assert_eq!(find_game(&game.join("scenes/title")), Some(game));
        assert_eq!(find_game(&dir.path().join("nope")), None);
    }

    #[test]
    fn reads_a_project() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(
            root,
            "game.config.ts",
            "export default { name: 'Party Night', modules: { http: {}, oidc: {} } };",
        );
        write(
            root,
            "package.json",
            r#"{ "packageManager": "pnpm@12.16.1",
                 "dependencies": { "@blacklight/core": "https://h/v1.6.0/blacklight-core-1.6.0.tgz",
                                   "@blacklight/module-http": "1.6.0", "@me/blacklight-module-steam": "1.0.0" } }"#,
        );
        write(root, "scenes/title/title.scene.ts", "");
        write(root, "scenes/match/match.scene.ts", "");
        write(root, "scenes/match/objects/ball/ball.object.ts", "");
        write(root, "scenes/notes.md", "");
        write(root, "objects/player/player.object.ts", "");
        write(root, "objects/helpers/util.ts", "");
        let p = read_project(&ProjectEntry {
            id: "a".into(),
            path: root.to_string_lossy().into(),
            added_at: 1,
            opened_at: None,
        });
        assert!(!p.missing);
        assert_eq!(p.name, "Party Night");
        assert_eq!(
            p.engine,
            EngineRef::Release {
                version: "1.6.0".into()
            }
        );
        assert_eq!((p.scenes, p.objects), (2, 2));
        assert_eq!(p.package_manager, PackageManager::Pnpm);
        assert!(!p.installed);
        let summary: Vec<_> = p
            .plugins
            .iter()
            .map(|m| (m.name.as_str(), m.enabled, m.installed))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("http", true, true),
                ("oidc", true, false),
                ("steam", false, true)
            ]
        );
    }

    #[test]
    fn reads_copied_content() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(root, "game.config.ts", "export default { name: 'X' };");
        write(
            root,
            "package.json",
            r#"{ "blacklight": { "content": {
                "mii-pack": { "kind": "assets", "source": "blacklight-assets-mii-pack", "version": "1.2.0",
                              "files": ["assets/mii-pack"], "hashes": { "assets/mii-pack/a.png": "x" } },
                "door": { "kind": "object", "source": "github:someone/door#v1.0.0", "version": "1.0.0",
                          "files": ["objects/door", "behaviors/opens"] },
                "escape": { "kind": "assets", "files": ["../outside"] },
                "absolute": { "kind": "assets", "files": ["/etc"] },
                "Bad Name": { "kind": "assets", "files": ["assets/x"] },
                "a-module": { "kind": "module", "files": [] },
                "no-kind": { "files": ["assets/y"] }
            } } }"#,
        );
        let p = read_project(&ProjectEntry {
            id: "a".into(),
            path: root.to_string_lossy().into(),
            added_at: 1,
            opened_at: None,
        });
        assert_eq!(
            p.content,
            vec![
                CopiedContent {
                    name: "door".into(),
                    kind: ItemKind::Object,
                    source: Some("github:someone/door#v1.0.0".into()),
                    version: Some("1.0.0".into()),
                    files: vec!["objects/door".into(), "behaviors/opens".into()],
                },
                CopiedContent {
                    name: "mii-pack".into(),
                    kind: ItemKind::Assets,
                    source: Some("blacklight-assets-mii-pack".into()),
                    version: Some("1.2.0".into()),
                    files: vec!["assets/mii-pack".into()],
                },
            ]
        );
        assert!(copied_content(&serde_json::json!({ "content": [] })).is_empty());
        assert!(copied_content(&serde_json::Value::Null).is_empty());
    }

    #[test]
    fn a_missing_folder_reads_as_missing() {
        let p = read_project(&ProjectEntry {
            id: "a".into(),
            path: "/no/such/game".into(),
            added_at: 1,
            opened_at: None,
        });
        assert!(p.missing);
        assert_eq!(p.name, "game");
    }

    #[test]
    fn cli_commands_per_package_manager() {
        assert_eq!(
            cli_command(PackageManager::Pnpm, &["dev"]),
            (
                "pnpm".into(),
                vec!["exec".into(), "blacklight".into(), "dev".into()]
            )
        );
        assert_eq!(cli_command(PackageManager::Npm, &["dev"]).0, "npx");
        assert_eq!(cli_command(PackageManager::Bun, &["dev"]).0, "bunx");
    }
}
