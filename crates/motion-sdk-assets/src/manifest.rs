//! The per-asset manifest (`assets/library/<category>/<name>.asset.json`)
//! and the generated index. Everything above `build` is written by hand
//! (or by `motion-sdk assets add`); `build` is computed by `motion-sdk
//! assets build` from the asset itself and checked in CI.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One library asset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    #[serde(rename = "$schema", default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    /// Stable id `<category>/<name>`, what scenes write in `asset`.
    pub id: String,
    /// Display name.
    pub name: String,
    pub category: Category,
    pub kind: Kind,
    /// One or two sentences an agent can match a brief against.
    pub description: String,
    /// Search words: what it is, style, era, mood, where it goes.
    pub tags: Vec<String>,
    /// SPDX licence expression of the asset file (see `LICENCE_ALLOW`).
    pub licence: String,
    /// Who made it.
    pub author: String,
    /// Credit line to show, required for licences that need attribution.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attribution: Option<String>,
    /// Where it comes from: the generator source for procedural assets,
    /// the asset's page for downloads.
    pub source_url: String,
    pub source: Source,
    /// Computed by `motion-sdk assets build` (and `thumbnails`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build: Option<Build>,
}

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum Category {
    Street,
    Buildings,
    Nature,
    Interior,
    Characters,
    Skies,
    Fx,
    Materials,
}

impl Category {
    pub const ALL: [Category; 8] = [
        Category::Street,
        Category::Buildings,
        Category::Nature,
        Category::Interior,
        Category::Characters,
        Category::Skies,
        Category::Fx,
        Category::Materials,
    ];
    pub fn name(self) -> &'static str {
        match self {
            Category::Street => "street",
            Category::Buildings => "buildings",
            Category::Nature => "nature",
            Category::Interior => "interior",
            Category::Characters => "characters",
            Category::Skies => "skies",
            Category::Fx => "fx",
            Category::Materials => "materials",
        }
    }
    pub fn from_name(s: &str) -> Option<Category> {
        Category::ALL.into_iter().find(|c| c.name() == s)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// A static model: one glTF part per material slot.
    Model,
    /// A rigged, skinned model with clips.
    Character,
    /// Sky, sun and ambient settings (no geometry).
    Environment,
    /// A weather or particle preset (no geometry).
    Effect,
    /// A downloaded high dynamic range sky photo, shown as a backdrop.
    Hdri,
    /// Textures for a scene material: a seamless tiling set (albedo,
    /// normal, occlusion/roughness/metal) or a decal, sign or leaf sheet.
    Material,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Model => "model",
            Kind::Character => "character",
            Kind::Environment => "environment",
            Kind::Effect => "effect",
            Kind::Hdri => "hdri",
            Kind::Material => "material",
        }
    }
}

/// How the asset's file is made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Source {
    /// Built by one of our seeded generators (`motion-sdk assets info`
    /// lists each generator's parameters).
    Procedural {
        generator: String,
        #[serde(default)]
        seed: u64,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        params: BTreeMap<String, Value>,
    },
    /// Downloaded from a pinned URL and checked against its sha256.
    Download {
        url: String,
        sha256: String,
        bytes: u64,
        /// Derived files are made from it on fetch (`hdri`: a tonemapped
        /// equirectangular PNG this many pixels wide).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        width: Option<u32>,
        /// Exposure in stops applied before tonemapping (`hdri`).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        exposure: Option<f64>,
    },
    /// A file stored next to the manifest.
    File { path: String },
    /// Generated images stored next to the manifest (webp), with the model
    /// and prompt that made them.
    Textures {
        /// Image model, e.g. `google/gemini-nano-banana-3`.
        model: String,
        prompt: String,
        /// What was done to the image after generation.
        process: String,
        /// Metres one repeat of the image covers `[u, v]` on library
        /// meshes, whose texture coordinates are in metres (cards and
        /// decals: `[1, 1]` across their 0..1 coordinates).
        tile: [f64; 2],
        /// The material takes a placement's `tint` as its colour.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        tint: bool,
        /// Role (`albedo`, `normal`, `orm`) to file.
        files: BTreeMap<String, TextureFile>,
        /// Scene material (spec `Material` shape) whose `texture` fields
        /// name a role instead of an image.
        material: Value,
        /// The look without the textures (their average colour and
        /// roughness), for scenes past the renderer's texture slots.
        #[serde(default, skip_serializing_if = "Value::is_null")]
        fallback: Value,
    },
}

/// One generated image of a `textures` source.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TextureFile {
    pub file: String,
    pub sha256: String,
    pub bytes: u64,
    pub width: u32,
    pub height: u32,
}

impl Source {
    pub fn label(&self) -> &'static str {
        match self {
            Source::Procedural { .. } => "procedural",
            Source::Download { .. } => "download",
            Source::File { .. } => "file",
            Source::Textures { .. } => "textures",
        }
    }
}

/// Where the asset's origin sits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Pivot {
    /// Centre of the footprint, on the ground (lowest point at y = 0).
    GroundCenter,
    /// No geometry (environments, effects).
    None,
}

/// Computed facts about an asset.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Build {
    /// sha256 of the asset file (the LOD 0 `.glb`; the downloaded file; or
    /// the canonical JSON of an environment or effect).
    pub sha256: String,
    pub bytes: u64,
    pub pivot: Pivot,
    /// Real-world size in metres `[width x, height y, depth z]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds: Option<Bounds>,
    /// Levels of detail, finest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lods: Vec<Lod>,
    /// Material slots: the glTF part named after the slot and its default
    /// material.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub materials: BTreeMap<String, Slot>,
    /// Practical lights in asset space (scene `lighting.lights` shape,
    /// riding on the asset's node).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lights: Vec<Value>,
    /// `environment` fields the asset sets (skies).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<Value>,
    /// `weather` the asset's node gets (rain, snow, mist).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weather: Option<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub animations: Vec<Animation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rig: Option<RigInfo>,
    /// Generator parameters and their defaults (procedural assets).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, Value>,
    /// Files made from a download on fetch (`hdri`: the backdrop PNG).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub derived: Option<Derived>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<Thumbnail>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Bounds {
    pub min: [f64; 3],
    pub max: [f64; 3],
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Lod {
    pub level: u32,
    pub triangles: u64,
    pub vertices: u64,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    /// A material preset this slot is meant to look like. Used as-is when
    /// the engine has a preset of that name (`brick`, `bark`, ...), else
    /// `material` stands in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    /// The slot takes the placement's `tint` as its colour.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub tint: bool,
    /// A library material (`materials/<name>`) that textures this slot;
    /// `material`'s colours and settings apply on top where the library
    /// material leaves them out, and `material` alone stands in when the
    /// textures are not available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub library: Option<String>,
    /// Scene material (spec `Material` shape).
    pub material: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Animation {
    pub name: String,
    /// Seconds.
    pub duration: f64,
    #[serde(rename = "loop")]
    pub looped: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RigInfo {
    /// Skeleton family: `humanoid`.
    pub skeleton: String,
    pub joints: u32,
    /// Canonical humanoid bone (`hips`, `left_upper_arm`, ...) to joint
    /// name in the file.
    pub humanoid: BTreeMap<String, String>,
    /// The clip a placement plays by default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_clip: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Derived {
    pub file: String,
    pub sha256: String,
    pub bytes: u64,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Thumbnail {
    /// PNG next to the manifest.
    pub file: String,
    pub sha256: String,
    /// What it was rendered from (asset sha256, resolved materials and the
    /// thumbnail recipe): a different key means the thumbnail is stale.
    pub key: String,
}

/// `assets/library/index.json`: every manifest, generated.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Index {
    #[serde(rename = "$schema", default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    pub version: u32,
    /// `motion-sdk assets build` writes this file; don't edit it.
    pub generated_by: String,
    pub count: usize,
    pub by_category: BTreeMap<String, usize>,
    pub by_source: BTreeMap<String, usize>,
    pub by_licence: BTreeMap<String, usize>,
    pub assets: Vec<Manifest>,
}

/// Licences an asset may carry. Attribution licences need `attribution`.
pub const LICENCE_ALLOW: [(&str, bool); 9] = [
    ("CC0-1.0", false),
    ("MIT", false),
    ("Apache-2.0", false),
    ("MIT OR Apache-2.0", false),
    ("BSD-2-Clause", false),
    ("BSD-3-Clause", false),
    ("Unlicense", false),
    ("CC-BY-3.0", true),
    ("CC-BY-4.0", true),
];

/// Why a licence is not allowed, or `None` when it is (with attribution
/// where needed).
pub fn licence_problem(licence: &str, attribution: Option<&str>) -> Option<String> {
    let l = licence.trim();
    let upper = l.to_ascii_uppercase();
    for bad in ["-NC", "-ND", "NONCOMMERCIAL", "NO-DERIVATIVES", "EDITORIAL"] {
        if upper.contains(bad) {
            return Some(format!(
                "`{l}` restricts commercial use or changes (non-commercial, no-derivatives and editorial licences are never allowed)"
            ));
        }
    }
    match LICENCE_ALLOW.iter().find(|(name, _)| *name == l) {
        None => Some(format!(
            "`{l}` is not on the allow-list ({})",
            LICENCE_ALLOW.map(|(n, _)| n).join(", ")
        )),
        Some((_, true)) if attribution.is_none_or(|a| a.trim().is_empty()) => {
            Some(format!("`{l}` needs an `attribution` credit line"))
        }
        _ => None,
    }
}

/// `schema/asset.schema.json` and `schema/asset-index.schema.json`.
pub fn schemas() -> Vec<(&'static str, Value)> {
    fn generate(file: &str, title: &str, mut s: Value) -> Value {
        if let Some(o) = s.as_object_mut() {
            o.insert(
                "$id".into(),
                format!("{}/{file}", motion_sdk_spec::schema::SCHEMA_BASE).into(),
            );
            o.insert("title".into(), title.into());
        }
        s
    }
    let value = |s: schemars::Schema| serde_json::to_value(s).unwrap_or_default();
    vec![
        (
            "asset.schema.json",
            generate(
                "asset.schema.json",
                "Motion SDK library asset",
                value(schemars::schema_for!(Manifest)),
            ),
        ),
        (
            "asset-index.schema.json",
            generate(
                "asset-index.schema.json",
                "Motion SDK asset library index",
                value(schemars::schema_for!(Index)),
            ),
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn licences() {
        assert_eq!(licence_problem("CC0-1.0", None), None);
        assert_eq!(licence_problem("MIT OR Apache-2.0", None), None);
        assert!(licence_problem("CC-BY-4.0", None).is_some());
        assert_eq!(licence_problem("CC-BY-4.0", Some("Jane Doe")), None);
        assert!(licence_problem("CC-BY-NC-4.0", Some("x")).is_some());
        assert!(licence_problem("CC-BY-ND-4.0", Some("x")).is_some());
        assert!(licence_problem("Editorial use only", None).is_some());
        assert!(licence_problem("Royalty free", None).is_some());
    }
}
