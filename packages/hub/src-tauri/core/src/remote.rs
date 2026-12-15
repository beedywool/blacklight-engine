//! What the hub reads from the internet: the engine's releases on GitHub and the module registry.
//! Read by the Rust side (the window's CSP allows no outside address); the last answer is kept on
//! disk so both lists still show offline.
use crate::types::{EngineRelease, ItemKind, ItemSource, RegistryModule, Tier};
use regex::Regex;
use serde::Deserialize;
use serde_json::Value;
use std::cmp::Ordering;
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

pub const ENGINE_REPOSITORY: &str = "beedywool/blacklight-engine";
pub const DEFAULT_REGISTRY: &str = "https://beedywool.github.io/blacklight-engine/registry";

#[derive(Deserialize)]
struct GithubRelease {
    tag_name: Option<String>,
    published_at: Option<String>,
    html_url: Option<String>,
    body: Option<String>,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    draft: bool,
}

fn is_version(text: &str) -> bool {
    let core = text.split('-').next().unwrap_or("");
    let parts: Vec<_> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

/// GitHub's release list as the hub shows it: newest first, drafts left out.
pub fn parse_releases(list: &Value) -> Vec<EngineRelease> {
    let releases: Vec<GithubRelease> = serde_json::from_value(list.clone()).unwrap_or_default();
    let mut out: Vec<EngineRelease> = releases
        .into_iter()
        .filter(|r| !r.draft)
        .filter_map(|r| {
            let version = r.tag_name.as_deref()?.trim_start_matches('v').to_string();
            is_version(&version).then(|| EngineRelease {
                version,
                date: r.published_at.unwrap_or_default(),
                url: r
                    .html_url
                    .unwrap_or_else(|| format!("https://github.com/{ENGINE_REPOSITORY}/releases")),
                notes: r.body.unwrap_or_default(),
                prerelease: r.prerelease,
            })
        })
        .collect();
    out.sort_by(|a, b| compare_versions(&b.version, &a.version));
    out
}

/// Compares two versions (`1.10.0` > `1.9.2`; a prerelease comes before its release).
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let split = |v: &str| {
        let (core, pre) = v.split_once('-').unwrap_or((v, ""));
        let nums: Vec<u64> = core.split('.').map(|n| n.parse().unwrap_or(0)).collect();
        (nums, pre.to_string())
    };
    let (na, pa) = split(a);
    let (nb, pb) = split(b);
    na.cmp(&nb)
        .then_with(|| match (pa.is_empty(), pb.is_empty()) {
            (true, true) => Ordering::Equal,
            (true, false) => Ordering::Greater,
            (false, true) => Ordering::Less,
            _ => pa.cmp(&pb),
        })
}

/// A market item's name, as `blacklight add` takes it and the registry checks it.
pub static ITEM_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z][a-z0-9-]{0,63}$").unwrap());
static NPM_PACKAGE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$").unwrap());
static GITHUB_REPO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$").unwrap());
static GIT_REF: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$").unwrap());

/// An item's `source`, or `None` when it is missing or not one the hub can trust to show.
fn parse_source(v: &Value) -> Option<ItemSource> {
    let text = |key: &str| v.get(key).and_then(Value::as_str);
    match text("type")? {
        "npm" => {
            let package = text("package")?;
            (package.len() <= 214 && NPM_PACKAGE.is_match(package)).then(|| ItemSource::Npm {
                package: package.into(),
            })
        }
        "github" => {
            let (repo, reference) = (text("repo")?, text("ref")?);
            (GITHUB_REPO.is_match(repo) && GIT_REF.is_match(reference) && !reference.contains(".."))
                .then(|| ItemSource::Github {
                    repo: repo.into(),
                    reference: reference.into(),
                })
        }
        _ => None,
    }
}

/// The registry's `v1/index.json` items as the hub shows them: names checked, unknown kinds left
/// out, one item per name (the higher tier wins). `index_url` resolves relative icon and preview
/// paths.
pub fn parse_registry(index: &Value, index_url: &str) -> Vec<RegistryModule> {
    let strings = |v: &Value| -> Vec<String> {
        v.as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| s.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default()
    };
    let text = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).map(String::from);
    let items = index
        .get("modules")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut out: Vec<RegistryModule> = Vec::new();
    for m in items {
        let Some(name) = text(m, "name").filter(|n| ITEM_NAME.is_match(n)) else {
            continue;
        };
        // An index older than the market has no kind: every item was a module then.
        let kind = match m.get("kind").and_then(Value::as_str) {
            None => ItemKind::Module,
            Some(k) => match ItemKind::parse(k) {
                Some(kind) => kind,
                None => continue,
            },
        };
        let official = m.get("official").and_then(Value::as_bool).unwrap_or(false);
        let tier = match m.get("tier").and_then(Value::as_str) {
            Some("official") => Tier::Official,
            Some("verified") => Tier::Verified,
            Some("community") => Tier::Community,
            Some(_) => continue,
            None if official => Tier::Official,
            None => Tier::Verified,
        };
        let preview_url = text(m, "preview")
            .and_then(|p| crate::icons::resolve(&p, index_url))
            .filter(|u| crate::icons::preview_mime(u).is_some());
        let item = RegistryModule {
            kind,
            tier,
            source: m.get("source").and_then(parse_source),
            package: text(m, "package").unwrap_or_else(|| name.clone()),
            version: text(m, "version").unwrap_or_default(),
            description: text(m, "description").unwrap_or_default(),
            platforms: strings(m.get("platforms").unwrap_or(&Value::Null)),
            permissions: strings(m.get("permissions").unwrap_or(&Value::Null)),
            official: tier == Tier::Official,
            repository: text(m, "repository"),
            license: text(m, "license").unwrap_or_default(),
            icon: text(m, "icon").and_then(|icon| crate::icons::resolve(&icon, index_url)),
            has_preview: preview_url.is_some(),
            preview_url,
            downloads: m.get("downloads").and_then(Value::as_u64),
            name,
        };
        match out.iter_mut().find(|o| o.name == item.name) {
            Some(kept) if item.tier < kept.tier => *kept = item,
            Some(_) => {}
            None => out.push(item),
        }
    }
    out
}

/// Fetches JSON over https.
pub fn fetch_json(url: &str) -> Result<Value, String> {
    let mut response = ureq::get(url)
        .header("Accept", "application/json")
        .header("User-Agent", "blacklight-hub")
        .call()
        .map_err(|e| e.to_string())?;
    response
        .body_mut()
        .read_json::<Value>()
        .map_err(|e| e.to_string())
}

/// Fetches JSON and keeps it in `cache`; offline (or on an error answer) returns the kept copy, and
/// fails only when there is none.
pub fn cached_json(
    url: &str,
    cache: &Path,
    fetch: &dyn Fn(&str) -> Result<Value, String>,
) -> Result<Value, String> {
    match fetch(url) {
        Ok(value) => {
            if let Some(dir) = cache.parent() {
                let _ = fs::create_dir_all(dir);
            }
            let _ = fs::write(cache, value.to_string());
            Ok(value)
        }
        Err(error) => fs::read_to_string(cache)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .ok_or_else(|| {
                let host = url.split('/').nth(2).unwrap_or(url);
                format!("Cannot reach {host}: check the connection. ({error})")
            }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn releases_newest_first_without_drafts() {
        let list = json!([
            { "tag_name": "v1.9.0", "published_at": "2026-10-01", "html_url": "https://g/1.9.0", "body": "Notes" },
            { "tag_name": "v1.10.0", "published_at": "2026-12-01", "html_url": "https://g/1.10.0" },
            { "tag_name": "v2.0.0", "draft": true },
            { "tag_name": "v1.10.0-rc.1", "prerelease": true },
            { "tag_name": "nightly" }
        ]);
        let versions: Vec<_> = parse_releases(&list)
            .into_iter()
            .map(|r| (r.version, r.prerelease))
            .collect();
        assert_eq!(
            versions,
            vec![
                ("1.10.0".into(), false),
                ("1.10.0-rc.1".into(), true),
                ("1.9.0".into(), false)
            ]
        );
        assert!(parse_releases(&json!({ "message": "rate limited" })).is_empty());
    }

    #[test]
    fn registry_modules() {
        let index = json!({ "modules": [
            { "name": "sqlite", "package": "@blacklight/module-sqlite", "version": "1.6.0",
              "description": "SQLite", "platforms": ["web", "desktop"], "permissions": ["storage"],
              "official": true, "license": "MIT" },
            { "description": "no name: left out" }
        ]});
        let modules = parse_registry(&index, "https://r.io/v1/index.json");
        assert_eq!(modules.len(), 1);
        assert_eq!(modules[0].platforms, vec!["web", "desktop"]);
        assert!(modules[0].official);
    }

    #[test]
    fn market_items() {
        let index = json!({ "modules": [
            { "name": "mii-pack", "kind": "assets", "tier": "community", "version": "1.2.0",
              "source": { "type": "github", "repo": "someone/mii-pack", "ref": "v1.2.0" },
              "preview": "previews/mii-pack.png", "downloads": 42, "license": "CC-BY-4.0" },
            { "name": "platformer-kit", "kind": "template", "tier": "verified",
              "source": { "type": "npm", "package": "blacklight-template-platformer-kit" },
              "preview": "https://cdn.jsdelivr.net/npm/x@1/shot.webp" },
            { "name": "old-style", "official": true },
            { "name": "Bad Name", "kind": "assets" },
            { "name": "../escape" },
            { "name": "theme", "kind": "shader" },
            { "name": "odd-tier", "tier": "gold" },
            { "name": "evil-src", "kind": "object", "source": { "type": "github", "repo": "a/b", "ref": "../../x" },
              "preview": "previews/evil.svg" },
            { "name": "mii-pack", "kind": "assets", "tier": "verified", "version": "2.0.0" },
            { "name": "mii-pack", "kind": "assets", "tier": "community", "version": "3.0.0" }
        ]});
        let items = parse_registry(&index, "https://r.io/v1/index.json");
        let names: Vec<_> = items.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(
            names,
            vec!["mii-pack", "platformer-kit", "old-style", "evil-src"]
        );
        // The verified mii-pack wins over both community ones.
        assert_eq!(items[0].tier, Tier::Verified);
        assert_eq!(items[0].version, "2.0.0");
        assert!(!items[0].has_preview);
        assert_eq!(items[1].kind, ItemKind::Template);
        assert_eq!(
            items[1].source,
            Some(ItemSource::Npm {
                package: "blacklight-template-platformer-kit".into()
            })
        );
        assert_eq!(
            items[1].preview_url.as_deref(),
            Some("https://cdn.jsdelivr.net/npm/x@1/shot.webp")
        );
        assert_eq!(
            (items[2].kind, items[2].tier, items[2].official),
            (ItemKind::Module, Tier::Official, true)
        );
        // A ref that climbs out is not a source; an SVG is not a preview.
        assert_eq!(items[3].source, None);
        assert!(!items[3].has_preview);
        let only_community = json!({ "modules": [
            { "name": "mii-pack", "kind": "assets", "tier": "community", "downloads": 42,
              "source": { "type": "github", "repo": "someone/mii-pack", "ref": "v1.2.0" },
              "preview": "previews/mii-pack.png" }
        ]});
        let item = &parse_registry(&only_community, "https://r.io/v1/index.json")[0];
        assert_eq!(item.downloads, Some(42));
        assert!(item.has_preview);
        assert_eq!(
            item.preview_url.as_deref(),
            Some("https://r.io/v1/previews/mii-pack.png")
        );
        let json = serde_json::to_value(item).unwrap();
        assert_eq!(json["kind"], "assets");
        assert_eq!(json["tier"], "community");
        assert_eq!(
            json["source"],
            json!({ "type": "github", "repo": "someone/mii-pack", "ref": "v1.2.0" })
        );
        assert_eq!(json["hasPreview"], true);
        assert!(json.get("previewUrl").is_none());
    }

    #[test]
    fn offline_answers_from_the_cache() {
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join("cache/releases.json");
        let online = |_: &str| Ok(json!([1, 2]));
        let offline = |_: &str| Err::<Value, String>("no network".into());
        assert!(cached_json("https://api.github.com/x", &cache, &offline)
            .unwrap_err()
            .contains("api.github.com"));
        assert_eq!(
            cached_json("https://api.github.com/x", &cache, &online).unwrap(),
            json!([1, 2])
        );
        assert_eq!(
            cached_json("https://api.github.com/x", &cache, &offline).unwrap(),
            json!([1, 2])
        );
    }
}
