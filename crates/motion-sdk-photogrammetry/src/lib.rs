//! # motion-sdk-photogrammetry
//!
//! Virtual photogrammetry for heads: a recipe names a head mesh with UVs
//! and a set of calibrated portrait views (front, three-quarters, profiles,
//! chin up), plus optional peak-expression views, and the pipeline bakes
//! them into a reusable head asset pack:
//!
//! - `albedo.png`: the views projected onto the UV atlas, each weighted by
//!   `max(dot(N, V), 0)^p` and feathered away from silhouettes and
//!   occlusion edges, exposure matched, and stitched with a screened
//!   Poisson solve that keeps the sharpest view's gradients and the
//!   feathered blend's low frequencies (no seams).
//! - `normal_detail.png`: pores and micro relief from a multi-scale
//!   high-pass of the projected luminance (Scharr gradients), plus seeded
//!   pores and vertical lip creases masked by face region.
//! - `roughness.png` / `metallic_roughness.png`: region-aware roughness
//!   (oily T-zone, glossy lips, matte cheeks) modulated by the detail.
//! - `thickness.png`: a subsurface mask from inward ray casts, raised for
//!   ears, nose and lips.
//! - `lip_mask.png`: the lips, from a landmark prior refined by colour.
//! - `wrinkle_<expression>_normal.png` / `_albedo.png`: what changes
//!   between the neutral and the expression views, masked to the regions
//!   the expression's ARKit blendshapes move.
//!
//! Every stage is keyed by the SHA-256 of its config and its inputs, and the
//! run writes a manifest of every input, stage key and output hash. Reruns
//! skip stages whose key and outputs match, and produce the same bytes:
//! no clocks, no unseeded randomness, single-threaded fixed-order math and
//! `libm` for transcendental functions. Native only; nothing here enters a
//! browser bundle.

pub mod arkit;
pub mod bake;
pub mod camera;
pub mod decide;
pub mod eval;
pub mod fixture;
pub mod image;
pub mod manifest;
pub mod maps;
pub mod mesh;
pub mod pack;
pub mod pipeline;
pub mod provider;
pub mod raster;
pub mod recipe;
pub mod refine;
pub mod regions;
pub mod wrinkle;

use std::fmt;

pub use manifest::Manifest;
pub use pack::HeadPack;
pub use pipeline::{check, run, CheckReport, RunOptions, RunReport, StageStatus};
pub use recipe::Recipe;

/// Format tag of the run manifest (`manifest.json`).
pub const MANIFEST_FORMAT: &str = "motion-sdk-photogrammetry/1";
/// Format tag of the head pack (`<name>.pack.json`).
pub const PACK_FORMAT: &str = "motion-sdk-head-pack/1";
/// Bumped whenever an algorithm change alters output bytes, so cached
/// stages from an older build rerun.
pub const ALGORITHM: u32 = 1;

/// Why a run stopped.
#[derive(Debug)]
pub enum Error {
    /// The recipe has errors; each names a JSON Pointer and a fix.
    Recipe(Vec<motion_sdk_spec::Issue>),
    /// Reading or writing a file failed.
    Io { path: String, message: String },
    /// An input could not be used (undecodable image, mesh without UVs, a
    /// generator that failed, ...).
    Input(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Recipe(issues) => {
                for (i, issue) in issues.iter().enumerate() {
                    if i > 0 {
                        writeln!(f)?;
                    }
                    write!(f, "{issue}")?;
                }
                Ok(())
            }
            Error::Io { path, message } => write!(f, "{path}: {message}"),
            Error::Input(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for Error {}

pub(crate) fn io_err(path: &std::path::Path, e: impl fmt::Display) -> Error {
    Error::Io {
        path: path.display().to_string(),
        message: e.to_string(),
    }
}

/// JSON Schemas for the recipe, the run manifest and the head pack, as
/// `(file name, schema)`. Committed under `schema/`; regenerate with
/// `UPDATE_SCHEMA=1 cargo test -p motion-sdk-photogrammetry --test schema`.
pub fn schemas() -> Vec<(&'static str, serde_json::Value)> {
    use serde_json::Value;
    fn generate<T: schemars::JsonSchema>(file: &str, title: &str, description: &str) -> Value {
        let generator = schemars::generate::SchemaSettings::draft2020_12().into_generator();
        let mut v = generator.into_root_schema_for::<T>().to_value();
        if let Value::Object(map) = &mut v {
            map.insert(
                "$id".into(),
                Value::String(format!("{}/{file}", motion_sdk_spec::schema::SCHEMA_BASE)),
            );
            map.insert("title".into(), Value::String(title.into()));
            map.insert("description".into(), Value::String(description.into()));
        }
        v
    }
    vec![
        (
            "photogrammetry-recipe.schema.json",
            generate::<Recipe>(
                "photogrammetry-recipe.schema.json",
                "Motion SDK Photogrammetry Recipe",
                "Head mesh, calibrated portrait views and expression views for `motion-sdk photogrammetry run`",
            ),
        ),
        (
            "photogrammetry-manifest.schema.json",
            generate::<Manifest>(
                "photogrammetry-manifest.schema.json",
                "Motion SDK Photogrammetry Manifest",
                "Content-addressed record of a photogrammetry run: input, stage and output SHA-256 hashes",
            ),
        ),
        (
            "head-pack.schema.json",
            generate::<HeadPack>(
                "head-pack.schema.json",
                "Motion SDK Head Pack",
                "A baked head asset: mesh, PBR and skin maps, and wrinkle maps bound to ARKit blendshapes",
            ),
        ),
        (
            "photogrammetry-eval.schema.json",
            generate::<eval::EvalReport>(
                "photogrammetry-eval.schema.json",
                "Motion SDK Photogrammetry Quality Report",
                "Quality checks of a photogrammetry run (`eval/report.json`): each measured value, its threshold and the view or stage it is about",
            ),
        ),
        (
            "photogrammetry-judge-input.schema.json",
            generate::<decide::JudgeInput>(
                "photogrammetry-judge-input.schema.json",
                "Motion SDK Photogrammetry Judge Input",
                "What `motion-sdk photogrammetry refine --agent` writes to the judge's stdin after each iteration",
            ),
        ),
        (
            "photogrammetry-decision.schema.json",
            generate::<decide::Decision>(
                "photogrammetry-decision.schema.json",
                "Motion SDK Photogrammetry Decision",
                "A judge's answer on stdout: accept, regenerate views, tune a stage or abort, with a rationale",
            ),
        ),
        (
            "photogrammetry-decision-log.schema.json",
            generate::<refine::DecisionRecord>(
                "photogrammetry-decision-log.schema.json",
                "Motion SDK Photogrammetry Decision Log Record",
                "One line of `decision_log.jsonl`: an iteration's input and output hashes, quality report, decision and outcome",
            ),
        ),
    ]
}

/// `smoothstep(e0, e1, x)`: 0 below `e0`, 1 above `e1`, a smooth ramp between.
pub(crate) fn smoothstep(e0: f64, e1: f64, x: f64) -> f64 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Hex SHA-256 of `bytes`.
pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    motion_sdk_assets::sha256::hex(bytes)
}
