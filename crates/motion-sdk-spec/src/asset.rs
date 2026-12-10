//! Library assets placed by id (`{"asset": "street/lamp-post-iron"}`).
//!
//! The spec only carries the reference. Native tools (the CLI, export,
//! verify) resolve it before anything else reads the scene: the asset
//! becomes a prefab of model parts, one per material slot, plus its
//! materials and practical lights (see the `motion-sdk-assets` crate and
//! `motion-sdk assets`). Browser hosts resolve with `@motion-sdk/assets`
//! first, so no browser bundle carries this type.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, ModelAnimation};

/// A library asset at this node: an id (`"nature/tree-oak"`), or the id
/// with options. Find ids with `motion-sdk assets search <words>`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum AssetRef {
    /// Just the id, `<category>/<name>`.
    Id(String),
    /// The id and how to place it.
    Use(AssetUse),
}

/// An asset id with options.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AssetUse {
    /// `<category>/<name>`, e.g. `street/lamp-post-iron`.
    pub id: String,
    /// Reseeds a procedural asset: another tree of the same species, a
    /// different rock. Default: the library's seed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
    /// Generator parameters merged over the library's (`{"height": 6}`).
    /// `motion-sdk assets info <id>` lists them.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[schemars(with = "BTreeMap<String, serde_json::Value>")]
    pub params: BTreeMap<String, serde_json::Value>,
    /// Level of detail: 0 (default) is full detail, 1 about half the
    /// triangles for distant copies.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0, max = 1))]
    pub lod: u32,
    /// Material slot to a material in this scene's `materials`, replacing
    /// the library's own (`{"wood": "my_oak"}`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub materials: BTreeMap<String, String>,
    /// Base colour of the asset's tintable slots (a car's paint, a bench's
    /// slats).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tint: Option<Color>,
    /// Clip for a character (same shape as `model.animation`). Default: the
    /// asset's idle clip.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animation: Option<ModelAnimation>,
    /// Add the asset's own lights (a lamp's bulb, a candle's flame).
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub lights: bool,
}

fn yes() -> bool {
    true
}
fn is_true(b: &bool) -> bool {
    *b
}
fn is_zero(v: &u32) -> bool {
    *v == 0
}

impl AssetRef {
    pub fn id(&self) -> &str {
        match self {
            AssetRef::Id(id) => id,
            AssetRef::Use(u) => &u.id,
        }
    }

    /// The options, with defaults for the bare-id form.
    pub fn options(&self) -> AssetUse {
        match self {
            AssetRef::Id(id) => AssetUse {
                id: id.clone(),
                seed: None,
                params: BTreeMap::new(),
                lod: 0,
                materials: BTreeMap::new(),
                tint: None,
                animation: None,
                lights: true,
            },
            AssetRef::Use(u) => u.clone(),
        }
    }
}

/// `None` when `id` is a well-formed asset id (`<category>/<name>`, each
/// lowercase letters, digits and dashes), else the closest well-formed id.
pub fn asset_id_fix(id: &str) -> Option<String> {
    let part_ok = |s: &str| {
        !s.is_empty()
            && s.len() <= 48
            && s.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    let ok = match id.split_once('/') {
        Some((c, n)) => part_ok(c) && part_ok(n),
        None => false,
    };
    if ok {
        return None;
    }
    let clean = |s: &str| -> String {
        let mut out = String::new();
        for c in s.trim().chars() {
            let c = c.to_ascii_lowercase();
            if c.is_ascii_lowercase() || c.is_ascii_digit() {
                out.push(c);
            } else if !out.ends_with('-') && !out.is_empty() {
                out.push('-');
            }
        }
        out.trim_end_matches('-').chars().take(48).collect()
    };
    let (c, n) = id.split_once(['/', ':', '.']).unwrap_or(("props", id));
    let (c, n) = (clean(c), clean(n));
    Some(format!(
        "{}/{}",
        if c.is_empty() { "props".into() } else { c },
        if n.is_empty() { "asset".into() } else { n }
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_forms_parse() {
        let a: AssetRef = serde_json::from_str(r#""street/bench-park""#).unwrap();
        assert_eq!(a.id(), "street/bench-park");
        let b: AssetRef =
            serde_json::from_str(r#"{"id": "nature/tree-oak", "seed": 4, "lod": 1}"#).unwrap();
        assert_eq!(b.options().seed, Some(4));
        assert!(b.options().lights);
    }

    #[test]
    fn ids_are_checked_and_fixed() {
        assert_eq!(asset_id_fix("street/lamp-post-iron"), None);
        assert_eq!(
            asset_id_fix("Street/Lamp Post"),
            Some("street/lamp-post".into())
        );
        assert_eq!(asset_id_fix("bench"), Some("props/bench".into()));
        assert_eq!(
            asset_id_fix("nature:tree_oak"),
            Some("nature/tree-oak".into())
        );
    }
}
