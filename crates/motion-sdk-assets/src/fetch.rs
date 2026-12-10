//! Downloaded assets: a pinned URL, checked against the sha256 in the
//! manifest, kept in a local cache. Downloads run `curl` as an external
//! program (no network code in the engine).

use std::path::{Path, PathBuf};
use std::process::Command;

use crate::manifest::{Manifest, Source};
use crate::sha256;

/// `MOTION_SDK_CACHE`, else `$XDG_CACHE_HOME/motion-sdk/assets`, else
/// `~/.cache/motion-sdk/assets`.
pub fn cache_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("MOTION_SDK_CACHE") {
        return PathBuf::from(d);
    }
    if let Some(d) = std::env::var_os("XDG_CACHE_HOME") {
        return PathBuf::from(d).join("motion-sdk").join("assets");
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    home.join(".cache").join("motion-sdk").join("assets")
}

/// Where a download lives in the cache: `<sha256>.<ext>`.
pub fn cache_path(m: &Manifest, cache: &Path) -> Option<PathBuf> {
    let Source::Download { url, sha256, .. } = &m.source else {
        return None;
    };
    let ext = url
        .rsplit('/')
        .next()
        .and_then(|f| f.rsplit_once('.'))
        .map(|(_, e)| e)
        .unwrap_or("bin");
    Some(cache.join(format!("{sha256}.{ext}")))
}

/// The cached download, if present and matching its sha256.
pub fn cached(m: &Manifest, cache: Option<&Path>) -> Option<PathBuf> {
    let dir = cache.map(Path::to_path_buf).unwrap_or_else(cache_dir);
    let path = cache_path(m, &dir)?;
    let Source::Download { sha256: want, .. } = &m.source else {
        return None;
    };
    let bytes = std::fs::read(&path).ok()?;
    (sha256::hex(&bytes) == *want).then_some(path)
}

/// Download (unless cached) and verify. Returns the cached file.
pub fn fetch(m: &Manifest, cache: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(p) = cached(m, cache) {
        return Ok(p);
    }
    let Source::Download {
        url,
        sha256: want,
        bytes,
        ..
    } = &m.source
    else {
        return Err(format!("`{}` is not a download", m.id));
    };
    if !url.starts_with("https://") {
        return Err(format!(
            "`{}`: only https downloads are allowed ({url})",
            m.id
        ));
    }
    let dir = cache.map(Path::to_path_buf).unwrap_or_else(cache_dir);
    let path = cache_path(m, &dir).ok_or("no cache path")?;
    download(url, want, *bytes, &path).map_err(|e| format!("`{}`: {e}", m.id))?;
    Ok(path)
}

/// Download `url` to `path` with `curl`, keeping it only when it has the
/// pinned sha256 and size.
pub fn download(url: &str, want: &str, bytes: u64, path: &Path) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err(format!("only https downloads are allowed ({url})"));
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    let tmp = path.with_extension("part");
    let status = Command::new("curl")
        .args(["-fsSL", "--retry", "3", "--max-time", "300", "-o"])
        .arg(&tmp)
        .arg(url)
        .status()
        .map_err(|e| format!("could not run curl to download {url}: {e}"))?;
    if !status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("downloading {url} failed ({status})"));
    }
    let data = std::fs::read(&tmp).map_err(|e| format!("{}: {e}", tmp.display()))?;
    let got = sha256::hex(&data);
    if got != want || data.len() as u64 != bytes {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!(
            "{url} has sha256 {got} ({} bytes), the manifest pins {want} ({bytes} bytes)",
            data.len()
        ));
    }
    std::fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}
