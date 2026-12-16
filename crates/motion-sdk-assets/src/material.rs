//! Library materials (`materials/<name>`): generated texture sets. Scenes
//! put one on a mesh with `"material": "materials/brick-red"`, and library
//! slots name one in `library` to texture their parts. Either way the
//! resolver adds the textures and a scene material whose maps repeat at the
//! texture's real size, then keeps the scene within the renderer's texture
//! slots ([`MAX_SLOTS`]) by dropping the least visible maps first.

use std::path::PathBuf;

use serde_json::{json, Map, Value};

use crate::library::Library;
use crate::manifest::{Manifest, Source, TextureFile};
use crate::resolve::{relative, short_id, ResolveOptions};
use crate::sha256;

/// What a mesh's `material` starts with to name a library material.
pub const PREFIX: &str = "materials/";
/// Where texture files are fetched from when only the embedded index is
/// available (each is checked against its manifest sha256).
pub const TEXTURE_URL: &str =
    "https://raw.githubusercontent.com/brainfish-ai/motion/main/assets/library/materials";
/// Texture maps (material x map) the renderer's material table holds.
pub const MAX_SLOTS: usize = 64;
const MAP_KEYS: [&str; 6] = [
    "map",
    "emissive_map",
    "occlusion_map",
    "alpha_map",
    "normal_map",
    "metallic_roughness_map",
];

fn r4(x: f64) -> f64 {
    (x * 1e4).round() / 1e4
}

/// A texture file: next to the manifest in the library, else in the cache
/// (downloaded from [`TEXTURE_URL`] when `opts.fetch`).
pub fn texture_path(
    lib: &Library,
    f: &TextureFile,
    opts: &ResolveOptions,
) -> Result<PathBuf, String> {
    if let Some(root) = &lib.root {
        let p = root.join("materials").join(&f.file);
        if p.is_file() {
            return Ok(p);
        }
    }
    let dir = opts.cache.clone().unwrap_or_else(crate::fetch::cache_dir);
    let ext = f.file.rsplit_once('.').map_or("webp", |(_, e)| e);
    let p = dir.join(format!("{}.{ext}", f.sha256));
    if std::fs::read(&p).is_ok_and(|b| sha256::hex(&b) == f.sha256) {
        return Ok(p);
    }
    if !opts.fetch {
        return Err(format!(
            "texture `{}` is in neither the library nor the cache (fetching is off)",
            f.file
        ));
    }
    crate::fetch::download(&format!("{TEXTURE_URL}/{}", f.file), &f.sha256, f.bytes, &p)?;
    Ok(p)
}

/// Add library material `m` as scene material `id` unless the scene
/// already defines `id` (the scene wins). Maps repeat `scale / tile` times
/// (`scale` is the surface's size in metres across its 0..1 texture
/// coordinates; library meshes are already in metres, so `[1, 1]`), and
/// `color` replaces the colour (a tint) and `extra` adds fields (maps in it
/// may name the material's own textures by role, `{"texture": "albedo"}`).
/// Returns the bytes of its files.
#[allow(clippy::too_many_arguments)]
pub fn provide(
    scene: &mut Value,
    lib: &Library,
    m: &Manifest,
    id: &str,
    scale: [f64; 2],
    color: Option<&str>,
    extra: &Map<String, Value>,
    opts: &ResolveOptions,
) -> Result<u64, String> {
    let Source::Textures {
        files,
        material,
        tile,
        ..
    } = &m.source
    else {
        return Err(format!("`{}` is not a material", m.id));
    };
    let defined = scene
        .get("materials")
        .and_then(Value::as_object)
        .is_some_and(|ms| ms.contains_key(id));
    if defined {
        return Ok(0);
    }
    let base = m.id.replace('/', "-");
    let rep = [
        r4(scale[0] / tile[0].max(1e-6)),
        r4(scale[1] / tile[1].max(1e-6)),
    ];
    let mut mat = material.clone();
    if let Some(o) = mat.as_object_mut() {
        for (k, v) in extra {
            o.insert(k.clone(), v.clone());
        }
    }
    let mut textures: Vec<(String, &TextureFile)> = Vec::new();
    for key in MAP_KEYS {
        let Some(map) = mat.get_mut(key).and_then(Value::as_object_mut) else {
            continue;
        };
        let Some(role) = map.get("texture").and_then(Value::as_str) else {
            continue;
        };
        let f = files
            .get(role)
            .ok_or_else(|| format!("`{}` has no `{role}` texture", m.id))?;
        let tid = short_id(&format!("{base}-{role}"));
        map.insert("texture".into(), json!(tid));
        if rep != [1.0, 1.0] {
            map.insert("repeat".into(), json!(rep));
        }
        if !textures.iter().any(|(t, _)| *t == tid) {
            textures.push((tid, f));
        }
    }
    let mut srcs = Vec::new();
    for (tid, f) in &textures {
        let path = texture_path(lib, f, opts)?;
        let src = match &opts.files {
            Some(dir) => {
                std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
                let to = dir.join(&f.file);
                if !to.is_file() {
                    std::fs::copy(&path, &to).map_err(|e| format!("{}: {e}", to.display()))?;
                }
                relative(&to, opts.relative_to.as_deref())
            }
            None => path.to_string_lossy().into_owned(),
        };
        srcs.push((tid.clone(), src));
    }
    if let Some(c) = color {
        mat["color"] = json!(c);
    }
    let root = scene.as_object_mut().ok_or("scene is not an object")?;
    if let Some(t) = root
        .entry("textures")
        .or_insert_with(|| json!({}))
        .as_object_mut()
    {
        for (tid, src) in srcs {
            t.entry(tid).or_insert(json!({ "src": src }));
        }
    }
    if let Some(ms) = root
        .entry("materials")
        .or_insert_with(|| json!({}))
        .as_object_mut()
    {
        ms.insert(id.to_string(), mat);
    }
    Ok(textures.iter().map(|(_, f)| f.bytes).sum())
}

/// Size in metres `[u, v]` a primitive's 0..1 texture coordinates span
/// (boxes: their largest face).
pub fn geometry_scale(geometry: &Value) -> [f64; 2] {
    let Some((kind, g)) = geometry.as_object().and_then(|o| o.iter().next()) else {
        return [1.0, 1.0];
    };
    let num = |k: &str, d: f64| g.get(k).and_then(Value::as_f64).unwrap_or(d);
    let arr = |k: &str, d: &[f64]| -> Vec<f64> {
        g.get(k)
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_f64).collect())
            .filter(|a: &Vec<f64>| a.len() == d.len())
            .unwrap_or_else(|| d.to_vec())
    };
    let tau = std::f64::consts::TAU;
    match kind.as_str() {
        "plane" => {
            let s = arr("size", &[1.0, 1.0]);
            [s[0], s[1]]
        }
        "box" | "rounded_box" => {
            let s = arr("size", &[1.0, 1.0, 1.0]);
            let faces = [[s[2], s[1]], [s[0], s[2]], [s[0], s[1]]];
            faces
                .into_iter()
                .max_by(|a, b| (a[0] * a[1]).total_cmp(&(b[0] * b[1])))
                .unwrap_or([1.0, 1.0])
        }
        "sphere" => {
            let r = num("radius", 1.0);
            [tau * r, tau * r * 0.5]
        }
        "cylinder" | "cone" => [tau * num("radius", 0.5), num("height", 1.0)],
        _ => [1.0, 1.0],
    }
}

fn size_tag(s: [f64; 2]) -> String {
    let f = |x: f64| {
        let t = format!("{}", (x * 100.0).round() / 100.0);
        t.replace('.', "p")
    };
    format!("{}x{}", f(s[0]), f(s[1]))
}

/// One library material put on a mesh: where, which, and the geometry.
struct MeshRef {
    path: String,
    id: String,
    geometry: Value,
}

fn mesh_refs(scene: &Value) -> Vec<MeshRef> {
    let mut out = Vec::new();
    let mut visit = |base: String, nodes: &Map<String, Value>| {
        for (id, n) in nodes {
            let Some(r) = n.pointer("/mesh/material").and_then(Value::as_str) else {
                continue;
            };
            if r.starts_with(PREFIX) {
                out.push(MeshRef {
                    path: format!("{base}/{}/mesh/material", crate::resolve::escape(id)),
                    id: r.to_string(),
                    geometry: n.pointer("/mesh/geometry").cloned().unwrap_or(Value::Null),
                });
            }
        }
    };
    if let Some(nodes) = scene.get("nodes").and_then(Value::as_object) {
        visit("/nodes".into(), nodes);
    }
    if let Some(prefabs) = scene.get("prefabs").and_then(Value::as_object) {
        for (pid, p) in prefabs {
            if let Some(nodes) = p.get("nodes").and_then(Value::as_object) {
                visit(
                    format!("/prefabs/{}/nodes", crate::resolve::escape(pid)),
                    nodes,
                );
            }
        }
    }
    out
}

/// Replace every `"material": "materials/<name>"` on a mesh with a scene
/// material sized to the mesh (`materials-<name>-<w>x<h>`). Unknown ids and
/// unavailable textures become issues; the mesh then keeps the reference
/// and draws with the default material.
pub fn resolve_mesh_refs(
    scene: &mut Value,
    lib: &Library,
    opts: &ResolveOptions,
    res: &mut crate::resolve::Resolution,
    order: &mut Vec<(String, String)>,
) {
    for r in mesh_refs(scene) {
        let Some(m) = lib
            .get(&r.id)
            .filter(|m| matches!(m.source, Source::Textures { .. }))
        else {
            let words = r.id.trim_start_matches(PREFIX).replace('-', " ");
            let fix = match lib.suggest(&r.id).filter(|s| s.starts_with(PREFIX)) {
                Some(s) => format!(
                    "{{\"op\":\"replace\",\"path\":\"{}\",\"value\":\"{s}\"}} (or `motion-sdk assets search {words} --category materials`)",
                    r.path
                ),
                None => format!(
                    "find one with `motion-sdk assets search {words} --category materials`"
                ),
            };
            res.issues.push(crate::resolve::issue(
                "unknown_asset",
                r.path.clone(),
                format!("no library material `{}`", r.id),
                fix,
            ));
            continue;
        };
        let scale = geometry_scale(&r.geometry);
        let base = m.id.replace('/', "-");
        let mid = if scale == [1.0, 1.0] {
            base.clone()
        } else {
            short_id(&format!("{base}-{}", size_tag(scale)))
        };
        match provide(scene, lib, m, &mid, scale, None, &Map::new(), opts) {
            Ok(bytes) => {
                if let Some(v) = scene.pointer_mut(&r.path) {
                    *v = json!(mid);
                }
                if !order.iter().any(|(id, _)| *id == mid) {
                    order.push((mid.clone(), m.id.clone()));
                }
                crate::resolve::count_use(res, m, bytes);
            }
            Err(e) => res.issues.push(crate::resolve::issue(
                "asset_unavailable",
                r.path.clone(),
                e,
                format!("check `motion-sdk assets info {}`", m.id),
            )),
        }
    }
}

fn maps_in(m: &Value, textures: &Map<String, Value>) -> usize {
    MAP_KEYS
        .iter()
        .filter(|k| {
            m.get(**k)
                .and_then(|v| v.get("texture"))
                .and_then(Value::as_str)
                .is_some_and(|t| textures.contains_key(t))
        })
        .count()
}

/// Keep the scene's texture maps within [`MAX_SLOTS`] (past it, the
/// renderer draws maps plain). Library materials give up maps in this
/// order: occlusion, then metal/roughness (roughness from the texture's
/// average), then normals, then a tiling texture altogether (its average
/// colour). Within each step the finest-grained textures go first (cloth,
/// skin and hair detail is the first to vanish with distance, walls and
/// roads keep theirs), then the most recently placed. Cut-outs and decals
/// keep their one map. Returns a note when anything was dropped.
pub fn fit_slots(scene: &mut Value, lib: &Library, order: &[(String, String)]) -> Option<String> {
    let textures = scene
        .get("textures")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let count = |scene: &Value| -> usize {
        scene
            .get("materials")
            .and_then(Value::as_object)
            .map_or(0, |ms| ms.values().map(|m| maps_in(m, &textures)).sum())
    };
    let mut total = count(scene);
    if total <= MAX_SLOTS {
        return None;
    }
    let before = total;
    let grain = |id: &str| match lib.get(id).map(|m| &m.source) {
        Some(Source::Textures { tile, .. }) => tile[0] * tile[1],
        _ => f64::MAX,
    };
    let mut ranked: Vec<(usize, &(String, String))> = order.iter().enumerate().collect();
    ranked.sort_by(|(i, a), (j, b)| grain(&a.1).total_cmp(&grain(&b.1)).then(j.cmp(i)));
    let ranked: Vec<&(String, String)> = ranked.into_iter().map(|(_, x)| x).collect();
    let mut dropped = [0usize; 4];
    for (step, keys) in [
        &["occlusion_map"][..],
        &["metallic_roughness_map"],
        &["normal_map"],
        &["map"],
    ]
    .iter()
    .enumerate()
    {
        for (mid, lib_id) in &ranked {
            if total <= MAX_SLOTS {
                break;
            }
            let Some(Source::Textures {
                fallback, files, ..
            }) = lib.get(lib_id).map(|m| &m.source)
            else {
                continue;
            };
            if step == 3 && !files.contains_key("normal") {
                continue;
            }
            let Some(mat) = scene.pointer_mut(&format!("/materials/{mid}")) else {
                continue;
            };
            let Some(o) = mat.as_object_mut() else {
                continue;
            };
            let mut n = 0;
            for k in *keys {
                if o.remove(*k).is_some() {
                    n += 1;
                }
            }
            if n == 0 {
                continue;
            }
            let fb = |k: &str| fallback.get(k).cloned();
            match step {
                1 => {
                    for k in ["roughness", "metalness"] {
                        if let Some(v) = fb(k) {
                            o.insert(k.into(), v);
                        }
                    }
                }
                2 => {
                    o.remove("normal_scale");
                }
                3 => {
                    if let Some(c) = fb("color") {
                        if o.get("color").and_then(Value::as_str) == Some("#ffffff") {
                            o.insert("color".into(), c);
                        }
                    }
                }
                _ => {}
            }
            dropped[step] += 1;
            total -= n;
        }
    }
    let names = ["occlusion", "metal/roughness", "normal", "colour"];
    let parts: Vec<String> = dropped
        .iter()
        .zip(names)
        .filter(|(n, _)| **n > 0)
        .map(|(n, name)| format!("{name} maps of {n}"))
        .collect();
    Some(format!(
        "{before} texture maps is over the renderer's {MAX_SLOTS}: dropped the {} library material(s) (now {total})",
        parts.join(", ")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primitive_scales() {
        assert_eq!(
            geometry_scale(&json!({"plane": {"size": [60, 10]}})),
            [60.0, 10.0]
        );
        assert_eq!(
            geometry_scale(&json!({"box": {"size": [60, 0.15, 4.5]}})),
            [60.0, 4.5]
        );
        assert_eq!(geometry_scale(&json!({"model": {}})), [1.0, 1.0]);
        assert_eq!(size_tag([60.0, 4.5]), "60x4p5");
    }
}
