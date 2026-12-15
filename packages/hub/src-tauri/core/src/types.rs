//! What the window receives: the same shapes as `src/api.ts`, serialised in camelCase.
use serde::{Deserialize, Serialize};

/// Which engine a project runs on, read from its `@blacklight/core` dependency.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum EngineRef {
    /// A GitHub release of the engine.
    Release { version: String },
    /// Tarballs copied into the project (`file:../vendor/blacklight-core-1.4.0.tgz`).
    Vendored {
        #[serde(skip_serializing_if = "Option::is_none")]
        version: Option<String>,
    },
    /// A local engine checkout (`link:` or `workspace:`).
    Local,
    /// No `@blacklight/core` dependency could be read.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPlugin {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub package: Option<String>,
    pub enabled: bool,
    pub installed: bool,
    /// Its `blacklight.icon`, read from `node_modules`, as a `data:` URL.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PackageManager {
    Pnpm,
    Npm,
    Yarn,
    Bun,
}

impl PackageManager {
    pub fn command(self) -> &'static str {
        match self {
            Self::Pnpm => "pnpm",
            Self::Npm => "npm",
            Self::Yarn => "yarn",
            Self::Bun => "bun",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubProject {
    pub id: String,
    pub path: String,
    pub name: String,
    pub engine: EngineRef,
    pub scenes: usize,
    pub objects: usize,
    pub plugins: Vec<InstalledPlugin>,
    /// Asset packs and objects copied from the market (`blacklight.content` of package.json).
    pub content: Vec<CopiedContent>,
    pub package_manager: PackageManager,
    pub installed: bool,
    pub missing: bool,
    pub added_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opened_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateInfo {
    pub name: String,
    pub label: String,
    pub hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EngineRelease {
    pub version: String,
    pub date: String,
    pub url: String,
    pub notes: String,
    pub prerelease: bool,
}

/// What a market item is, from the key its package declares in its `blacklight` field.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    /// Code: a dependency plus an entry under `modules` in game.config.ts.
    Module,
    /// Files copied into the game's `assets/<name>/`.
    Assets,
    /// Object and behavior folders copied into the game's `objects/` and `behaviors/`.
    Object,
    /// A starting point for a new game.
    Template,
}

impl ItemKind {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "module" => Some(Self::Module),
            "assets" => Some(Self::Assets),
            "object" => Some(Self::Object),
            "template" => Some(Self::Template),
            _ => None,
        }
    }
}

/// How far the market vouches for an item; on a name clash the higher tier wins.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tier {
    /// Maintained with the engine.
    Official,
    /// An entry file in the index repository, reviewed before it was merged.
    Verified,
    /// Listed automatically from npm keywords and GitHub topics, not reviewed.
    Community,
}

/// Where an item's files come from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ItemSource {
    Npm {
        package: String,
    },
    Github {
        repo: String,
        #[serde(rename = "ref")]
        reference: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryModule {
    pub name: String,
    pub kind: ItemKind,
    pub tier: Tier,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<ItemSource>,
    pub package: String,
    pub version: String,
    pub description: String,
    pub platforms: Vec<String>,
    pub permissions: Vec<String>,
    /// `tier == Official`, kept for older windows.
    pub official: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    pub license: String,
    /// Absolute URL while parsing; the `data:` URL of the image (or none) once handed to the window.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// The screenshot's absolute URL; the window gets it through `registry_preview`, one per card.
    #[serde(skip)]
    pub preview_url: Option<String>,
    /// A screenshot can be asked for with `registry_preview`.
    pub has_preview: bool,
    /// npm downloads of the last month, for sorting community items.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub downloads: Option<u64>,
}

/// An asset pack or objects copied into a game, as its package.json `blacklight.content` records it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopiedContent {
    pub name: String,
    pub kind: ItemKind,
    /// The npm package or GitHub spec it was copied from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// The folders it copied, relative to the game folder.
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskKind {
    Install,
    Dev,
    Build,
    Add,
    Remove,
    Upgrade,
    Doctor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TaskState {
    Running,
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub id: String,
    pub project_id: String,
    pub kind: TaskKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arg: Option<String>,
    pub command: String,
    pub state: TaskState,
    pub started_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pnpm: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub git: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HubSettings {
    pub projects_dir: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub projects_dir: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRequest {
    pub name: String,
    pub parent: String,
    pub template: String,
    pub engine_version: String,
    /// The person's yes to a community template nobody reviewed (`create-blacklight --yes`).
    #[serde(default)]
    pub confirmed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Created {
    pub project: HubProject,
    pub task: TaskInfo,
}

/// Build targets, as `blacklight build --target` takes them.
pub const TARGETS: [&str; 7] = ["web", "win", "mac", "linux", "android", "ios", "steam"];

/// Milliseconds since 1970.
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
