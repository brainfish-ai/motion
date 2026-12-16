//! Finding assets: the manifests on disk (`assets/library/`) or the index
//! compiled into the binary, lookup by id and search.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::manifest::{Category, Index, Manifest};

/// The index as committed, compiled in so an installed CLI works anywhere.
pub const EMBEDDED_INDEX: &str = include_str!("../../../assets/library/index.json");

/// Bumped when the index layout changes.
pub const INDEX_VERSION: u32 = 1;

pub struct Library {
    pub assets: Vec<Manifest>,
    /// The `assets/library` folder the manifests came from (`None` when
    /// they came from the embedded index).
    pub root: Option<PathBuf>,
}

impl Library {
    pub fn embedded() -> Library {
        let index: Index = serde_json::from_str(EMBEDDED_INDEX).unwrap_or_else(|_| Index {
            schema: None,
            version: INDEX_VERSION,
            generated_by: String::new(),
            count: 0,
            by_category: BTreeMap::new(),
            by_source: BTreeMap::new(),
            by_licence: BTreeMap::new(),
            assets: Vec::new(),
        });
        Library {
            assets: index.assets,
            root: None,
        }
    }

    /// Every `*.asset.json` under `dir/<category>/`, sorted by id.
    pub fn from_dir(dir: &Path) -> Result<Library, String> {
        let mut assets = Vec::new();
        for cat in Category::ALL {
            let sub = dir.join(cat.name());
            let Ok(rd) = std::fs::read_dir(&sub) else {
                continue;
            };
            let mut files: Vec<PathBuf> = rd
                .filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.to_string_lossy().ends_with(".asset.json"))
                .collect();
            files.sort();
            for f in files {
                let text =
                    std::fs::read_to_string(&f).map_err(|e| format!("{}: {e}", f.display()))?;
                let m: Manifest =
                    serde_json::from_str(&text).map_err(|e| format!("{}: {e}", f.display()))?;
                assets.push(m);
            }
        }
        assets.sort_by(|a, b| a.id.cmp(&b.id));
        Ok(Library {
            assets,
            root: Some(dir.to_path_buf()),
        })
    }

    /// `MOTION_SDK_LIBRARY`, else an `assets/library` folder in the current
    /// directory or one above it (a checkout of this repository), else the
    /// embedded index.
    pub fn locate() -> Library {
        if let Some(dir) = std::env::var_os("MOTION_SDK_LIBRARY") {
            if let Ok(l) = Library::from_dir(Path::new(&dir)) {
                return l;
            }
        }
        if let Some(dir) = find_library_dir() {
            if let Ok(l) = Library::from_dir(&dir) {
                if !l.assets.is_empty() {
                    return l;
                }
            }
        }
        Library::embedded()
    }

    pub fn get(&self, id: &str) -> Option<&Manifest> {
        self.assets.iter().find(|m| m.id == id)
    }

    /// The manifest file of `id` (when loaded from disk).
    pub fn manifest_path(&self, id: &str) -> Option<PathBuf> {
        let root = self.root.as_ref()?;
        let (cat, name) = id.split_once('/')?;
        Some(root.join(cat).join(format!("{name}.asset.json")))
    }

    /// Assets matching every word of `query` (in the id, name, tags or
    /// description), best first.
    pub fn search(&self, query: &str, category: Option<Category>) -> Vec<&Manifest> {
        let words: Vec<String> = query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .map(|w| w.to_lowercase())
            .collect();
        let mut hits: Vec<(i64, &Manifest)> = self
            .assets
            .iter()
            .filter(|m| category.is_none_or(|c| m.category == c))
            .filter_map(|m| {
                let mut total = 0;
                for w in &words {
                    let s = score(m, w);
                    if s == 0 {
                        return None;
                    }
                    total += s;
                }
                Some((total, m))
            })
            .collect();
        hits.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.id.cmp(&b.1.id)));
        hits.into_iter().map(|(_, m)| m).collect()
    }

    /// The closest id to a missing one.
    pub fn suggest(&self, id: &str) -> Option<&str> {
        let name = id.rsplit('/').next().unwrap_or(id);
        if let Some(m) = self
            .search(&name.replace('-', " "), None)
            .first()
            .filter(|_| !name.is_empty())
        {
            return Some(&m.id);
        }
        self.assets
            .iter()
            .map(|m| (edit_distance(id, &m.id), m.id.as_str()))
            .filter(|(d, _)| *d <= id.len().max(4) / 2)
            .min()
            .map(|(_, id)| id)
    }
}

fn score(m: &Manifest, w: &str) -> i64 {
    let w = w.trim_end_matches('s');
    let mut s = 0;
    let id_words = m.id.split(['/', '-']);
    if id_words
        .clone()
        .any(|x| x == w || x.trim_end_matches('s') == w)
    {
        s += 4;
    } else if m.id.contains(w) {
        s += 2;
    }
    if m.category.name().starts_with(w) {
        s += 2;
    }
    for t in &m.tags {
        let t = t.to_lowercase();
        if t == w || t.trim_end_matches('s') == w {
            s += 3;
        } else if t.split([' ', '-']).any(|x| x.starts_with(w)) {
            s += 1;
        }
    }
    if m.name.to_lowercase().contains(w) {
        s += 2;
    }
    if m.description.to_lowercase().contains(w) {
        s += 1;
    }
    s
}

fn edit_distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut prev = row[0];
        row[0] = i + 1;
        for j in 0..b.len() {
            let cur = row[j + 1];
            row[j + 1] = (prev + usize::from(ca != b[j]))
                .min(row[j] + 1)
                .min(cur + 1);
            prev = cur;
        }
    }
    row[b.len()]
}

/// `assets/library` in the current directory or any parent.
pub fn find_library_dir() -> Option<PathBuf> {
    let mut dir = std::env::current_dir().ok()?;
    loop {
        let cand = dir.join("assets").join("library");
        if cand.join("index.json").is_file() {
            return Some(cand);
        }
        if !dir.pop() {
            return None;
        }
    }
}
