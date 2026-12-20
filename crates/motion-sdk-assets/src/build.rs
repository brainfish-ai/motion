//! Making an asset (running its generator or reading its download) and
//! computing the facts its manifest records.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{json, Value};

use crate::gen::{self, Output, Params};
use crate::glb;
use crate::manifest::*;
use crate::sha256;

/// Levels of detail every procedural model gets.
pub const LODS: u32 = 2;

/// A generated asset.
pub struct Generated {
    pub out: Output,
    /// The `.glb` (models and characters).
    pub glb: Option<Vec<u8>>,
    /// Parameters the generator read, with the values used.
    pub params: BTreeMap<String, Value>,
}

/// Run a procedural asset's generator with the placement's overrides.
pub fn generate(
    m: &Manifest,
    seed: Option<u64>,
    params: &BTreeMap<String, Value>,
    lod: u32,
) -> Result<Generated, String> {
    let Source::Procedural {
        generator,
        seed: s0,
        params: p0,
    } = &m.source
    else {
        return Err(format!("`{}` is not procedural", m.id));
    };
    let mut map = p0.clone();
    map.extend(params.iter().map(|(k, v)| (k.clone(), v.clone())));
    let p = Params::new(map.clone(), seed.unwrap_or(*s0), lod);
    let out = gen::run(generator, &p).ok_or_else(|| {
        format!(
            "`{}` names generator `{generator}`, which does not exist",
            m.id
        )
    })?;
    if let Some(bad) = map.keys().find(|k| !p.defaults().contains_key(*k)) {
        let known: Vec<_> = p.defaults().into_keys().collect();
        return Err(format!(
            "`{}` has no parameter `{bad}` (it reads: {})",
            m.id,
            if known.is_empty() {
                "none".to_string()
            } else {
                known.join(", ")
            }
        ));
    }
    let glb = out
        .has_mesh
        .then(|| glb::write(&out.mesh, out.rig.as_ref()));
    let mut used = p.defaults();
    for (k, v) in map {
        used.insert(k, v);
    }
    Ok(Generated {
        out,
        glb,
        params: used,
    })
}

fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// The settings environments and effects stand for, hashed canonically.
pub fn preset_json(out: &Output) -> Value {
    json!({
        "environment": out.environment,
        "weather": out.weather,
        "lights": out.lights,
    })
}

/// Compute `build` for a manifest. Downloads need their file in `cache`
/// (see [`crate::fetch`]); without it the previous `build` is kept.
pub fn compute(m: &Manifest, cache: Option<&Path>) -> Result<Build, String> {
    let prev_thumb = m.build.as_ref().and_then(|b| b.thumbnail.clone());
    let mut b = match &m.source {
        Source::Procedural { .. } => procedural(m)?,
        Source::Download { .. } => match crate::fetch::cached(m, cache) {
            Some(path) => crate::hdri::build(m, &path)?,
            None => m.build.clone().ok_or_else(|| {
                format!(
                    "`{}`: fetch it first (`motion-sdk assets fetch {}`)",
                    m.id, m.id
                )
            })?,
        },
        Source::Textures { files, .. } => textures(files),
        Source::File { path } => {
            return Err(format!(
                "`{}`: stored files (`{path}`) are not supported yet",
                m.id
            ))
        }
    };
    b.thumbnail = prev_thumb;
    Ok(b)
}

fn procedural(m: &Manifest) -> Result<Build, String> {
    let g0 = generate(m, None, &BTreeMap::new(), 0)?;
    let out = &g0.out;
    let mut lods = Vec::new();
    let (sha, bytes) = match &g0.glb {
        Some(bytes0) => {
            for level in 0..LODS {
                let g = if level == 0 {
                    None
                } else {
                    Some(generate(m, None, &BTreeMap::new(), level)?)
                };
                let (mesh, bytes) = match &g {
                    None => (&out.mesh, bytes0),
                    Some(g) => (&g.out.mesh, g.glb.as_ref().unwrap_or(bytes0)),
                };
                lods.push(Lod {
                    level,
                    triangles: mesh.triangles() as u64,
                    vertices: mesh.parts.iter().map(|p| p.pos.len() as u64).sum(),
                    bytes: bytes.len() as u64,
                    sha256: sha256::hex(bytes),
                });
            }
            (sha256::hex(bytes0), bytes0.len() as u64)
        }
        None => {
            let canon = serde_json::to_vec(&preset_json(out)).unwrap_or_default();
            (sha256::hex(&canon), canon.len() as u64)
        }
    };
    let (size, bounds, pivot) = if out.has_mesh {
        let (lo, hi) = out.mesh.bounds();
        (
            Some([r3(hi[0] - lo[0]), r3(hi[1] - lo[1]), r3(hi[2] - lo[2])]),
            Some(Bounds {
                min: lo.map(r3),
                max: hi.map(r3),
            }),
            Pivot::GroundCenter,
        )
    } else {
        (None, None, Pivot::None)
    };
    let used: std::collections::BTreeSet<&str> =
        out.mesh.parts.iter().map(|p| p.slot.as_str()).collect();
    let materials = out
        .slots
        .iter()
        .filter(|(n, _)| used.contains(n.as_str()))
        .map(|(n, s)| (n.clone(), s.clone()))
        .collect();
    let (animations, rig) = match &out.rig {
        Some(r) => (
            r.clips
                .iter()
                .map(|c| Animation {
                    name: c.name.clone(),
                    duration: r3(c.times.last().copied().unwrap_or(0.0)),
                    looped: true,
                })
                .collect(),
            Some(RigInfo {
                skeleton: "humanoid".into(),
                joints: r.joints.len() as u32,
                humanoid: out.humanoid.clone(),
                default_clip: out.default_clip.clone(),
            }),
        ),
        None => (Vec::new(), None),
    };
    Ok(Build {
        sha256: sha,
        bytes,
        pivot,
        size,
        bounds,
        lods,
        materials,
        lights: out.lights.clone(),
        environment: out.environment.clone(),
        weather: out.weather.clone(),
        animations,
        rig,
        params: g0.params.clone(),
        derived: None,
        thumbnail: None,
    })
}

/// A material's `build`: one hash over its files' hashes (each file's own
/// hash is in the manifest and checked by `assets check`).
fn textures(files: &BTreeMap<String, TextureFile>) -> Build {
    let canon: String = files
        .iter()
        .map(|(role, f)| format!("{role} {}\n", f.sha256))
        .collect();
    Build {
        sha256: sha256::hex(canon.as_bytes()),
        bytes: files.values().map(|f| f.bytes).sum(),
        pivot: Pivot::None,
        size: None,
        bounds: None,
        lods: Vec::new(),
        materials: BTreeMap::new(),
        lights: Vec::new(),
        environment: None,
        weather: None,
        animations: Vec::new(),
        rig: None,
        params: BTreeMap::new(),
        derived: None,
        thumbnail: None,
    }
}

/// The index of a set of manifests.
pub fn index(assets: &[Manifest]) -> Index {
    let mut by_category = BTreeMap::new();
    let mut by_source = BTreeMap::new();
    let mut by_licence = BTreeMap::new();
    for m in assets {
        *by_category
            .entry(m.category.name().to_string())
            .or_insert(0) += 1;
        *by_source.entry(m.source.label().to_string()).or_insert(0) += 1;
        *by_licence.entry(m.licence.clone()).or_insert(0) += 1;
    }
    let mut assets = assets.to_vec();
    for a in &mut assets {
        a.schema = None;
    }
    Index {
        schema: Some("../../schema/asset-index.schema.json".into()),
        version: crate::library::INDEX_VERSION,
        generated_by: "motion-sdk assets build".into(),
        count: assets.len(),
        by_category,
        by_source,
        by_licence,
        assets,
    }
}

/// Pretty JSON with a trailing newline (how manifests and the index are
/// written).
pub fn pretty<T: serde::Serialize>(v: &T) -> String {
    let mut s = serde_json::to_string_pretty(v).unwrap_or_default();
    s.push('\n');
    s
}

/// `motion-sdk assets build`: recompute every manifest's `build` and the
/// index. Returns the ids whose manifest changed.
pub fn build_dir(dir: &Path, cache: Option<&Path>) -> Result<Vec<String>, String> {
    let lib = crate::library::Library::from_dir(dir)?;
    let mut changed = Vec::new();
    let mut assets = Vec::new();
    // Generators are independent and deterministic, so they run in
    // parallel; files are written in the library's order afterwards.
    let built: Vec<Result<Build, String>> = {
        use rayon::prelude::*;
        lib.assets.par_iter().map(|m| compute(m, cache)).collect()
    };
    for (mut m, b) in lib.assets.clone().into_iter().zip(built) {
        let b = b?;
        let path = lib.manifest_path(&m.id).ok_or("no manifest path")?;
        if m.schema.is_none() {
            m.schema = Some("../../../schema/asset.schema.json".into());
        }
        m.build = Some(b);
        let text = pretty(&m);
        if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
            std::fs::write(&path, &text).map_err(|e| format!("{}: {e}", path.display()))?;
            changed.push(m.id.clone());
        }
        assets.push(m);
    }
    let idx = pretty(&index(&assets));
    let ip = dir.join("index.json");
    if std::fs::read_to_string(&ip).ok().as_deref() != Some(idx.as_str()) {
        std::fs::write(&ip, idx).map_err(|e| format!("{}: {e}", ip.display()))?;
        changed.push("index.json".into());
    }
    Ok(changed)
}
