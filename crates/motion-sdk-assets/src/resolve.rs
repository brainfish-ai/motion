//! Turning `asset` references into ordinary scene JSON.
//!
//! A placed model becomes a prefab `asset-<category>-<name>` (plus a short
//! hash for non-default options) whose template nodes are the asset's
//! material slots, each a glTF `model` part with its own material; the node
//! gets `use`. Materials are added as `<category>-<name>-<slot>` unless the
//! scene already defines that id (the scene wins). Practical lights go into
//! `lighting.lights` riding on the node. Skies merge into `environment`,
//! effects set the node's `weather`, and downloaded skies add a backdrop.
//! Slots textured by a library material share one scene material per
//! texture set and tint (`materials-<name>`), and meshes may name a library
//! material directly (see [`crate::material`]).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use motion_sdk_spec::{AssetRef, AssetUse, Issue, MaterialPreset, Severity};
use serde_json::{json, Map, Value};

use crate::build::{generate, Generated};
use crate::library::Library;
use crate::manifest::{Kind, Manifest, Slot, Source};
use crate::sha256;

/// User lights the engine draws (`MAX_LIGHTS` in the renderer).
pub const MAX_LIGHTS: usize = 8;
/// Radius of a downloaded sky's backdrop sphere, inside the default camera
/// far plane (200).
pub const BACKDROP_RADIUS: f64 = 150.0;

#[derive(Debug, Clone, Default)]
pub struct ResolveOptions {
    /// Write `.glb` files here and reference them by path relative to
    /// `relative_to`, instead of embedding data URIs.
    pub files: Option<PathBuf>,
    /// The scene's folder, for `files` paths.
    pub relative_to: Option<PathBuf>,
    /// Download cache (default [`crate::fetch::cache_dir`]).
    pub cache: Option<PathBuf>,
    /// Download skies that are not cached yet.
    pub fetch: bool,
}

/// One asset variant the scene uses.
#[derive(Debug, Clone, PartialEq)]
pub struct Used {
    pub id: String,
    /// The prefab it became (models) or what it set.
    pub prefab: Option<String>,
    /// Bytes of the asset file (the `.glb`, the backdrop PNG or the preset
    /// JSON) this scene loads.
    pub bytes: u64,
    pub sha256: String,
    pub placements: usize,
}

#[derive(Debug, Clone, Default)]
pub struct Resolution {
    pub used: Vec<Used>,
    pub issues: Vec<Issue>,
    /// Things worth telling the author (lights dropped over the limit).
    pub notes: Vec<String>,
}

impl Resolution {
    pub fn bytes(&self) -> u64 {
        self.used.iter().map(|u| u.bytes).sum()
    }
}

pub(crate) fn issue(code: &str, path: String, message: String, fix: String) -> Issue {
    Issue {
        severity: Severity::Error,
        code: code.into(),
        path,
        message,
        suggested_fix: fix,
    }
}

pub(crate) fn escape(s: &str) -> String {
    s.replace('~', "~0").replace('/', "~1")
}

/// An id of at most 64 characters (long ones end in a hash).
pub fn short_id(s: &str) -> String {
    if s.len() <= 64 {
        return s.to_string();
    }
    let h = sha256::hex(s.as_bytes());
    format!("{}-{}", &s[..55], &h[..8])
}

fn base_name(id: &str) -> String {
    id.replace('/', "-")
}

/// Does the scene mention assets or library materials at all (cheap check
/// before parsing)?
pub fn mentions_assets(text: &str) -> bool {
    text.contains("\"asset\"") || text.contains("\"materials/")
}

/// Count one more use of a library material (`bytes` of textures the first
/// time it is added).
pub(crate) fn count_use(res: &mut Resolution, m: &Manifest, bytes: u64) {
    if let Some(u) = res.used.iter_mut().find(|u| u.id == m.id) {
        u.placements += 1;
        u.bytes += bytes;
    } else {
        res.used.push(Used {
            id: m.id.clone(),
            prefab: None,
            bytes,
            sha256: m
                .build
                .as_ref()
                .map(|b| b.sha256.clone())
                .unwrap_or_default(),
            placements: 1,
        });
    }
}

/// The material a slot gets: its own, or the engine preset it is meant to
/// look like when the engine has one by that name (keeping the colour).
pub fn slot_material(slot: &Slot, tint: Option<&str>) -> Value {
    let mut m = slot.material.clone();
    if let Some(p) = slot.preset.as_deref().and_then(MaterialPreset::from_name) {
        let color = m.get("color").cloned();
        m = json!({ "preset": p.name() });
        if let Some(c) = color {
            m["color"] = c;
        }
    }
    if let (true, Some(t)) = (slot.tint, tint) {
        m["color"] = json!(t);
    }
    if let Some(o) = m.as_object_mut() {
        o.retain(|k, _| !k.ends_with("_map") && k != "map" && k != "tile");
    }
    m
}

struct Variant {
    prefab: String,
    gen: Generated,
}

/// Resolve every `asset` in `scene` (nodes and prefab templates) in place.
pub fn resolve(scene: &mut Value, lib: &Library, opts: &ResolveOptions) -> Resolution {
    let mut res = Resolution::default();
    if !scene.is_object() {
        return res;
    }
    let mut sites: Vec<(String, Option<String>, String)> = Vec::new();
    if let Some(nodes) = scene.get("nodes").and_then(Value::as_object) {
        for (id, n) in nodes {
            if n.get("asset").is_some() {
                sites.push((format!("/nodes/{}", escape(id)), None, id.clone()));
            }
        }
    }
    if let Some(prefabs) = scene.get("prefabs").and_then(Value::as_object) {
        for (pid, p) in prefabs {
            if let Some(nodes) = p.get("nodes").and_then(Value::as_object) {
                for (id, n) in nodes {
                    if n.get("asset").is_some() {
                        sites.push((
                            format!("/prefabs/{}/nodes/{}", escape(pid), escape(id)),
                            Some(pid.clone()),
                            id.clone(),
                        ));
                    }
                }
            }
        }
    }
    let mut variants: BTreeMap<String, Variant> = BTreeMap::new();
    let mut lights_used = scene
        .pointer("/lighting/lights")
        .and_then(Value::as_object)
        .map_or(0, Map::len);
    let mut dropped = 0usize;
    let mut textured: Vec<(String, String)> = Vec::new();

    for (path, in_prefab, node_id) in sites {
        let Some(node) = scene.pointer(&path).cloned() else {
            continue;
        };
        let raw = node["asset"].clone();
        if raw.as_str().is_some_and(|s| s.starts_with('=')) {
            res.notes.push(format!(
                "{path}/asset: expressions are not resolved; write the id"
            ));
            continue;
        }
        let Ok(r) = serde_json::from_value::<AssetRef>(raw) else {
            continue; // the validator explains the shape
        };
        if motion_sdk_spec::asset_id_fix(r.id()).is_some() {
            continue; // invalid_asset_id
        }
        let has_content = ["mesh", "text", "particles", "splats", "use", "svg", "html"]
            .iter()
            .any(|k| node.get(*k).is_some());
        if has_content {
            continue; // asset_with_content
        }
        let id_path = match &r {
            AssetRef::Id(_) => format!("{path}/asset"),
            AssetRef::Use(_) => format!("{path}/asset/id"),
        };
        let Some(m) = lib.get(r.id()) else {
            let words = r.id().rsplit('/').next().unwrap_or("").replace('-', " ");
            let fix = match lib.suggest(r.id()) {
                Some(s) => format!("{{\"op\":\"replace\",\"path\":\"{id_path}\",\"value\":\"{s}\"}} (or `motion-sdk assets search {words}`)"),
                None => format!("find one with `motion-sdk assets search {words}`, or model it from primitives"),
            };
            res.issues.push(issue(
                "unknown_asset",
                id_path,
                format!("no library asset `{}`", r.id()),
                fix,
            ));
            continue;
        };
        let u = r.options();
        let outcome = match m.kind {
            Kind::Model | Kind::Character => place_model(
                scene,
                lib,
                &mut variants,
                m,
                &u,
                &path,
                opts,
                &mut res,
                &mut textured,
            )
            .map(|prefab| (Some(prefab), true)),
            Kind::Environment | Kind::Effect | Kind::Hdri => {
                place_preset(scene, m, &u, &path, opts, &mut res).map(|p| (p, false))
            }
            Kind::Material => Err(format!(
                "`{}` is a material, not a model: put it on a mesh (\"mesh\": {{\"geometry\": {{\"plane\": {{\"size\": [10, 10]}}}}, \"material\": \"{}\"}})",
                m.id, m.id
            )),
        };
        let (prefab, is_model) = match outcome {
            Ok(v) => v,
            Err(e) => {
                res.issues.push(issue(
                    "asset_unavailable",
                    id_path,
                    e,
                    format!("check `motion-sdk assets info {}`", m.id),
                ));
                continue;
            }
        };
        if let Some(n) = scene.pointer_mut(&path).and_then(Value::as_object_mut) {
            n.remove("asset");
            if let Some(p) = &prefab {
                n.insert("use".into(), json!(p));
            }
            if m.kind == Kind::Effect {
                if let Some(w) = m.build.as_ref().and_then(|b| b.weather.clone()) {
                    n.entry("weather").or_insert(w);
                }
            }
        }
        // Lights: on the placed node (and each copy of a `repeat`), or
        // unparented for skies.
        let lights = m
            .build
            .as_ref()
            .map(|b| b.lights.clone())
            .unwrap_or_default();
        let lights = if is_model {
            variants
                .values()
                .find(|v| Some(&v.prefab) == prefab.as_ref())
                .map(|v| v.gen.out.lights.clone())
                .unwrap_or(lights)
        } else {
            lights
        };
        if !u.lights || lights.is_empty() {
            continue;
        }
        if in_prefab.is_some() {
            res.notes.push(format!(
                "{path}: lights of `{}` inside a prefab are left out (place the asset as a scene node to get them)",
                m.id
            ));
            continue;
        }
        let copies = copy_ids(&node, &node_id);
        let mut add: Vec<(String, Value)> = Vec::new();
        for copy in &copies {
            for (k, l) in lights.iter().enumerate() {
                if lights_used >= MAX_LIGHTS {
                    dropped += 1;
                    continue;
                }
                let mut l = l.clone();
                if is_model {
                    if let Some(inner) = l.as_object_mut().and_then(|o| o.values_mut().next()) {
                        inner["parent"] = json!(copy);
                    }
                }
                let lid = short_id(&format!(
                    "{}-light{}",
                    copy.replace(['.', '#'], "-"),
                    if k == 0 { String::new() } else { k.to_string() }
                ));
                add.push((lid, l));
                lights_used += 1;
            }
        }
        let lighting = scene
            .as_object_mut()
            .map(|o| o.entry("lighting").or_insert_with(|| json!({})));
        if let Some(lighting) = lighting.and_then(Value::as_object_mut) {
            let ls = lighting.entry("lights").or_insert_with(|| json!({}));
            if let Some(ls) = ls.as_object_mut() {
                for (id, l) in add {
                    ls.entry(id).or_insert(l);
                }
            }
        }
    }
    crate::material::resolve_mesh_refs(scene, lib, opts, &mut res, &mut textured);
    if let Some(note) = crate::material::fit_slots(scene, lib, &textured) {
        res.notes.push(note);
    }
    if dropped > 0 {
        res.notes.push(format!(
            "{dropped} asset light(s) left out: the engine draws at most {MAX_LIGHTS} lights (place `\"asset\": {{\"id\": ..., \"lights\": false}}` on the far ones, or use emissive glow alone)"
        ));
    }
    res
}

/// Ids a node expands to: itself, or `<id>.<k>` per `repeat` copy.
fn copy_ids(node: &Value, id: &str) -> Vec<String> {
    let Some(r) = node.get("repeat") else {
        return vec![id.to_string()];
    };
    let n = if let Some(c) = r.get("count").and_then(Value::as_u64) {
        c
    } else if let Some(g) = r.get("grid").and_then(Value::as_array) {
        g.iter().map(|v| v.as_u64().unwrap_or(1)).product()
    } else if let Some(e) = r.get("each").and_then(Value::as_array) {
        e.len() as u64
    } else {
        1
    };
    (0..n.min(1024)).map(|k| format!("{id}.{k}")).collect()
}

fn options_key(u: &AssetUse) -> Option<String> {
    let mut o = u.clone();
    o.id = String::new();
    o.animation = None;
    o.lights = true;
    let canon = serde_json::to_string(&o).unwrap_or_default();
    let plain = serde_json::to_string(&AssetUse {
        id: String::new(),
        seed: None,
        params: BTreeMap::new(),
        lod: 0,
        materials: BTreeMap::new(),
        tint: None,
        animation: None,
        lights: true,
    })
    .unwrap_or_default();
    (canon != plain).then(|| sha256::hex(canon.as_bytes())[..8].to_string())
}

#[allow(clippy::too_many_arguments)]
fn place_model(
    scene: &mut Value,
    lib: &Library,
    variants: &mut BTreeMap<String, Variant>,
    m: &Manifest,
    u: &AssetUse,
    path: &str,
    opts: &ResolveOptions,
    res: &mut Resolution,
    textured: &mut Vec<(String, String)>,
) -> Result<String, String> {
    let base = base_name(&m.id);
    let prefab = short_id(&match options_key(u) {
        None => format!("asset-{base}"),
        Some(h) => format!("asset-{base}-{h}"),
    });
    let tint = u.tint.map(|c| color_hex(&c));
    if !variants.contains_key(&prefab) {
        let gen = generate(m, u.seed, &u.params, u.lod)?;
        let glb = gen.glb.clone().ok_or("the asset has no geometry")?;
        let sha = sha256::hex(&glb);
        let uri = match &opts.files {
            Some(dir) => {
                std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
                let file = dir.join(format!(
                    "{}.glb",
                    short_id(&format!("{base}-{}", &sha[..12]))
                ));
                std::fs::write(&file, &glb).map_err(|e| format!("{}: {e}", file.display()))?;
                relative(&file, opts.relative_to.as_deref())
            }
            None => crate::glb::data_uri(&glb),
        };
        let mut nodes = Map::new();
        let used: Vec<&str> = gen.out.mesh.parts.iter().map(|p| p.slot.as_str()).collect();
        let animation = if gen.out.rig.is_some() {
            Some(match &u.animation {
                Some(a) => serde_json::to_value(a).unwrap_or(Value::Null),
                None => json!({ "clip": gen.out.default_clip }),
            })
        } else {
            None
        };
        for (slot_name, slot) in &gen.out.slots {
            if !used.contains(&slot_name.as_str()) {
                continue;
            }
            let mid = match u.materials.get(slot_name) {
                Some(mapped) => mapped.clone(),
                None => {
                    let suffix = match (&tint, slot.tint) {
                        (Some(t), true) => format!("-{}", t.trim_start_matches('#')),
                        _ => String::new(),
                    };
                    let mid = short_id(&format!("{base}-{slot_name}{suffix}"));
                    let defined = scene
                        .get("materials")
                        .and_then(Value::as_object)
                        .is_some_and(|ms| ms.contains_key(&mid));
                    let library = slot
                        .library
                        .as_deref()
                        .and_then(|id| lib.get(id))
                        .filter(|_| !defined);
                    match library
                        .map(|lm| library_slot(scene, lib, lm, slot, tint.as_deref(), opts))
                    {
                        Some(Ok((lmid, bytes))) => {
                            if !textured.iter().any(|(id, _)| *id == lmid) {
                                textured.push((
                                    lmid.clone(),
                                    library.map(|l| l.id.clone()).unwrap_or_default(),
                                ));
                            }
                            if let Some(lm) = library {
                                count_use(res, lm, bytes);
                            }
                            lmid
                        }
                        other => {
                            if let Some(Err(e)) = other {
                                res.notes.push(format!(
                                    "{path}: slot `{slot_name}` keeps its plain material ({e})"
                                ));
                            }
                            let mats = scene
                                .as_object_mut()
                                .map(|o| o.entry("materials").or_insert_with(|| json!({})));
                            if let Some(mats) = mats.and_then(Value::as_object_mut) {
                                mats.entry(mid.clone())
                                    .or_insert_with(|| slot_material(slot, tint.as_deref()));
                            }
                            mid
                        }
                    }
                }
            };
            let mut model = json!({ "src": uri, "mesh": slot_name });
            if let Some(a) = &animation {
                model["animation"] = a.clone();
            }
            nodes.insert(
                slot_name.clone(),
                json!({ "mesh": { "geometry": { "model": model }, "material": mid } }),
            );
        }
        let prefabs = scene
            .as_object_mut()
            .map(|o| o.entry("prefabs").or_insert_with(|| json!({})));
        if let Some(p) = prefabs.and_then(Value::as_object_mut) {
            if p.contains_key(&prefab) {
                res.notes.push(format!(
                    "{path}: the scene defines prefab `{prefab}` itself; using it"
                ));
            } else {
                p.insert(prefab.clone(), json!({ "nodes": nodes }));
            }
        }
        res.used.push(Used {
            id: m.id.clone(),
            prefab: Some(prefab.clone()),
            bytes: glb.len() as u64,
            sha256: sha,
            placements: 0,
        });
        variants.insert(
            prefab.clone(),
            Variant {
                prefab: prefab.clone(),
                gen,
            },
        );
    }
    if let Some(used) = res
        .used
        .iter_mut()
        .find(|x| x.prefab.as_deref() == Some(&prefab))
    {
        used.placements += 1;
    }
    Ok(prefab)
}

/// Slot material fields a library material keeps (the rest, colour,
/// roughness and metalness, come from the textures).
const SLOT_EXTRAS: [&str; 10] = [
    "emissive",
    "emissive_intensity",
    "emissive_map",
    "opacity",
    "double_sided",
    "clearcoat",
    "clearcoat_roughness",
    "sheen",
    "alpha_cutoff",
    "water",
];

/// A slot textured by library material `lm`: one scene material per
/// texture set, colour and extra fields, shared by every asset that uses it.
fn library_slot(
    scene: &mut Value,
    lib: &Library,
    lm: &Manifest,
    slot: &Slot,
    tint: Option<&str>,
    opts: &ResolveOptions,
) -> Result<(String, u64), String> {
    let (tintable, own_tile) = match &lm.source {
        Source::Textures { tint, tile, .. } => (*tint, *tile),
        _ => (false, [1.0, 1.0]),
    };
    // A slot can stretch the repeat a little (`tile`, metres) so a pattern
    // lands whole on panels that tile side by side.
    let tile = slot
        .material
        .get("tile")
        .and_then(|t| serde_json::from_value::<[f64; 2]>(t.clone()).ok())
        .filter(|t| t.iter().all(|v| *v > 0.0));
    let own = || {
        slot.material
            .get("color")
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let color = match (tintable, slot.tint) {
        (true, true) => tint.map(str::to_string).or_else(own),
        (true, false) => own(),
        (false, _) => None,
    };
    let extra: Map<String, Value> = slot
        .material
        .as_object()
        .map(|o| {
            o.iter()
                .filter(|(k, _)| SLOT_EXTRAS.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect()
        })
        .unwrap_or_default();
    let mut mid = base_name(&lm.id);
    if let Some(c) = &color {
        mid = format!("{mid}-{}", c.trim_start_matches('#').to_ascii_lowercase());
    }
    let mut keyed = extra.clone();
    if let Some(t) = tile {
        keyed.insert("tile".into(), json!(t));
    }
    if !keyed.is_empty() {
        let key = Value::Object(keyed).to_string();
        mid = format!("{mid}-{}", &sha256::hex(key.as_bytes())[..6]);
    }
    let mid = short_id(&mid);
    let bytes = crate::material::provide(
        scene,
        lib,
        lm,
        &mid,
        tile.map_or([1.0, 1.0], |t| [own_tile[0] / t[0], own_tile[1] / t[1]]),
        color.as_deref(),
        &extra,
        opts,
    )?;
    Ok((mid, bytes))
}

fn place_preset(
    scene: &mut Value,
    m: &Manifest,
    u: &AssetUse,
    path: &str,
    opts: &ResolveOptions,
    res: &mut Resolution,
) -> Result<Option<String>, String> {
    let b = m
        .build
        .as_ref()
        .ok_or_else(|| format!("`{}` has not been built (`motion-sdk assets build`)", m.id))?;
    let (env, weather) = if u.seed.is_some() || !u.params.is_empty() {
        let g = generate(m, u.seed, &u.params, 0)?;
        (g.out.environment, g.out.weather)
    } else {
        (b.environment.clone(), b.weather.clone())
    };
    if let Some(env) = env {
        let root = scene.as_object_mut().ok_or("scene is not an object")?;
        let cur = root.entry("environment").or_insert_with(|| json!({}));
        let mut merged = env.clone();
        if let (Some(mo), Some(co)) = (merged.as_object_mut(), cur.as_object()) {
            for (k, v) in co {
                mo.insert(k.clone(), v.clone());
            }
        }
        *cur = merged;
    }
    if weather.is_some() && m.kind == Kind::Effect {
        if let Some(n) = scene.pointer_mut(path).and_then(Value::as_object_mut) {
            if let Some(w) = &weather {
                n.entry("weather").or_insert(w.clone());
            }
        }
    }
    let mut bytes = b.bytes;
    let mut sha = b.sha256.clone();
    let mut prefab = None;
    if m.kind == Kind::Hdri {
        let hdr = match crate::fetch::cached(m, opts.cache.as_deref()) {
            Some(p) => p,
            None if opts.fetch => crate::fetch::fetch(m, opts.cache.as_deref())?,
            None => {
                return Err(format!(
                    "`{}` is a download that is not cached yet: run `motion-sdk assets fetch {}`",
                    m.id, m.id
                ))
            }
        };
        let png = crate::hdri::backdrop(m, &hdr)?;
        let src = match &opts.files {
            Some(dir) => {
                std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
                let to = dir.join(crate::hdri::derived_name(m));
                std::fs::copy(&png, &to).map_err(|e| format!("{}: {e}", to.display()))?;
                relative(&to, opts.relative_to.as_deref())
            }
            None => png.to_string_lossy().into_owned(),
        };
        let data = std::fs::read(&png).map_err(|e| format!("{}: {e}", png.display()))?;
        bytes = data.len() as u64;
        sha = sha256::hex(&data);
        let base = base_name(&m.id);
        let root = scene.as_object_mut().ok_or("scene is not an object")?;
        if let Some(t) = root
            .entry("textures")
            .or_insert_with(|| json!({}))
            .as_object_mut()
        {
            t.entry(base.clone()).or_insert(json!({ "src": src }));
        }
        if let Some(mats) = root
            .entry("materials")
            .or_insert_with(|| json!({}))
            .as_object_mut()
        {
            mats.entry(base.clone()).or_insert(json!({
                "color": "#ffffff", "unlit": true, "double_sided": true,
                "map": { "texture": base },
            }));
        }
        let id = format!("asset-{base}");
        if let Some(p) = root
            .entry("prefabs")
            .or_insert_with(|| json!({}))
            .as_object_mut()
        {
            let r = BACKDROP_RADIUS;
            p.entry(id.clone())
                .or_insert(json!({ "nodes": { "backdrop": {
                    "transform": { "scale": [-r, r, r] },
                    "mesh": { "geometry": { "sphere": { "segments": 48 } }, "material": base, "cast_shadows": false, "receive_shadows": false },
                }}}));
        }
        prefab = Some(id);
    }
    if let Some(used) = res.used.iter_mut().find(|x| x.id == m.id) {
        used.placements += 1;
    } else {
        res.used.push(Used {
            id: m.id.clone(),
            prefab: prefab.clone(),
            bytes,
            sha256: sha,
            placements: 1,
        });
    }
    Ok(prefab)
}

fn color_hex(c: &motion_sdk_spec::Color) -> String {
    serde_json::to_value(c)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_else(|| "#ffffff".into())
}

pub(crate) fn relative(file: &Path, base: Option<&Path>) -> String {
    match base.and_then(|b| file.strip_prefix(b).ok()) {
        Some(r) => r.to_string_lossy().replace('\\', "/"),
        None => file.to_string_lossy().into_owned(),
    }
}
