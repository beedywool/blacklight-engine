//! Plugin icons and market previews for the window. Its CSP loads no image from the internet, so the Rust side reads
//! each icon (from the registry or a package in `node_modules`) and hands it over as a `data:` URL.

use std::fs;
use std::io::Read;
use std::path::Path;

/// Larger files are not icons; they are skipped rather than inlined into every registry answer.
pub const MAX_ICON: usize = 256 * 1024;
/// A market item's screenshot may be larger than an icon, never more than this.
pub const MAX_PREVIEW: usize = 1024 * 1024;

pub type FetchBytes = std::sync::Arc<dyn Fn(&str) -> Result<Vec<u8>, String> + Send + Sync>;

/// Downloads an image over https, at most `MAX_PREVIEW` bytes (each caller then applies its own cap).
pub fn fetch_bytes(url: &str) -> Result<Vec<u8>, String> {
    let mut response = ureq::get(url)
        .header("User-Agent", "blacklight-hub")
        .call()
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    response
        .body_mut()
        .as_reader()
        .take(MAX_PREVIEW as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_PREVIEW {
        return Err("image too large".into());
    }
    Ok(bytes)
}

/// The image type of an icon path, `None` for anything the registry does not allow.
pub fn mime(path: &str) -> Option<&'static str> {
    let path = path
        .split(['?', '#'])
        .next()
        .unwrap_or(path)
        .to_ascii_lowercase();
    match path.rsplit('.').next()? {
        "svg" => Some("image/svg+xml"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

/// The image type of a preview: a screenshot, so no SVG (a drawing could carry script).
pub fn preview_mime(path: &str) -> Option<&'static str> {
    mime(path).filter(|m| *m != "image/svg+xml")
}

/// `icon` of a registry entry as an absolute URL: relative ones are relative to the index file.
pub fn resolve(icon: &str, index_url: &str) -> Option<String> {
    if icon.starts_with("https://") {
        return Some(icon.into());
    }
    if icon.contains("://") || icon.starts_with('/') || icon.split('/').any(|p| p == "..") {
        return None;
    }
    let base = &index_url[..index_url.rfind('/')? + 1];
    Some(format!("{base}{}", icon.trim_start_matches("./")))
}

pub fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", base64(bytes))
}

/// An icon from the internet as a `data:` URL, kept in `cache_dir` so it also shows offline.
pub fn remote_icon(url: &str, cache_dir: &Path, fetch: &FetchBytes) -> Option<String> {
    remote_image(url, mime(url)?, MAX_ICON, cache_dir, fetch)
}

/// A market item's screenshot as a `data:` URL, through the same cache as icons.
pub fn remote_preview(url: &str, cache_dir: &Path, fetch: &FetchBytes) -> Option<String> {
    remote_image(url, preview_mime(url)?, MAX_PREVIEW, cache_dir, fetch)
}

fn remote_image(
    url: &str,
    mime: &str,
    max: usize,
    cache_dir: &Path,
    fetch: &FetchBytes,
) -> Option<String> {
    let file = cache_dir.join(cache_name(url));
    let bytes = match fetch(url) {
        Ok(bytes) if bytes.len() <= max => {
            let _ = fs::create_dir_all(cache_dir);
            let _ = fs::write(&file, &bytes);
            bytes
        }
        _ => fs::read(&file).ok().filter(|b| b.len() <= max)?,
    };
    Some(data_url(mime, &bytes))
}

/// The icon a package declares (`blacklight.icon` of its `package.json`), read from its folder.
pub fn package_icon(package_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(package_dir.join("package.json")).ok()?;
    let manifest: serde_json::Value = serde_json::from_str(&text).ok()?;
    let icon = manifest.get("blacklight")?.get("icon")?.as_str()?;
    if icon.starts_with('/') || icon.split(['/', '\\']).any(|p| p == "..") {
        return None;
    }
    let mime = mime(icon)?;
    let bytes = fs::read(package_dir.join(icon)).ok()?;
    (bytes.len() <= MAX_ICON).then(|| data_url(mime, &bytes))
}

/// A file name for a URL, readable and unique enough for a cache (a hash keeps it short).
fn cache_name(url: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in url.bytes() {
        hash = (hash ^ b as u64).wrapping_mul(0x0100_0000_01b3);
    }
    let ext = url.rsplit('.').next().unwrap_or("img");
    format!("{hash:016x}.{ext}")
}

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, &b)| n | (b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn encodes_base64() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn resolves_icon_urls() {
        let index = "https://x.io/registry/v1/index.json";
        assert_eq!(
            resolve("icons/sqlite.svg", index).as_deref(),
            Some("https://x.io/registry/v1/icons/sqlite.svg")
        );
        assert_eq!(
            resolve("https://cdn.jsdelivr.net/npm/a@1/i.png", index).as_deref(),
            Some("https://cdn.jsdelivr.net/npm/a@1/i.png")
        );
        assert_eq!(resolve("../secret.svg", index), None);
        assert_eq!(resolve("http://plain.io/i.svg", index), None);
        assert_eq!(resolve("file:///etc/passwd", index), None);
        assert_eq!(mime("a/b.SVG"), Some("image/svg+xml"));
        assert_eq!(mime("a/b.gif"), None);
    }

    #[test]
    fn caches_remote_icons_for_offline() {
        let dir = tempfile::tempdir().unwrap();
        let online: FetchBytes = Arc::new(|_| Ok(b"<svg/>".to_vec()));
        let offline: FetchBytes = Arc::new(|_| Err("offline".into()));
        let url = "https://x.io/v1/icons/http.svg";
        let want = Some("data:image/svg+xml;base64,PHN2Zy8+".to_string());
        assert_eq!(remote_icon(url, dir.path(), &offline), None);
        assert_eq!(remote_icon(url, dir.path(), &online), want);
        assert_eq!(remote_icon(url, dir.path(), &offline), want);
    }

    #[test]
    fn previews_have_their_own_cap_and_types() {
        let dir = tempfile::tempdir().unwrap();
        let big: FetchBytes = Arc::new(|_| Ok(vec![0u8; MAX_ICON + 1]));
        let huge: FetchBytes = Arc::new(|_| Ok(vec![0u8; MAX_PREVIEW + 1]));
        let png = "https://x.io/v1/previews/pack.png";
        assert!(remote_preview(png, dir.path(), &big).is_some());
        assert_eq!(
            remote_icon("https://x.io/v1/icons/big.png", dir.path(), &big),
            None
        );
        assert_eq!(
            remote_preview("https://x.io/v1/previews/other.png", dir.path(), &huge),
            None
        );
        assert_eq!(
            remote_preview("https://x.io/v1/previews/pack.svg", dir.path(), &big),
            None
        );
        assert_eq!(preview_mime("shot.WEBP"), Some("image/webp"));
        assert_eq!(preview_mime("shot.svg"), None);
    }

    #[test]
    fn reads_package_icons() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("package.json"),
            r#"{"blacklight":{"module":"chat","icon":"media/icon.png"}}"#,
        )
        .unwrap();
        assert_eq!(package_icon(dir.path()), None);
        fs::create_dir_all(dir.path().join("media")).unwrap();
        fs::write(dir.path().join("media/icon.png"), b"png").unwrap();
        assert_eq!(
            package_icon(dir.path()).as_deref(),
            Some("data:image/png;base64,cG5n")
        );
    }
}
