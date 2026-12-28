//! What the model is told about the scene: in full, in outline, or in detail on demand.

use serde_json::{Map, Value, json};
use studio_db::{Geometry, ObjectKind, SceneObject, SceneStore};

/// Drops `null` entries so the snapshot stays small.
fn compact(value: Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.into_iter()
                .filter(|(_, v)| !v.is_null())
                .map(|(k, v)| (k, compact(v)))
                .collect::<Map<_, _>>(),
        ),
        Value::Array(items) => Value::Array(items.into_iter().map(compact).collect()),
        other => other,
    }
}

fn base(object: &SceneObject) -> Map<String, Value> {
    let t = object.transform;
    let value = compact(json!({
        "id": object.id,
        "name": object.name,
        "parent": object.parent.as_deref().filter(|p| *p != "scene_root"),
        "visible": (!object.visible).then_some(false),
        "locked": object.locked.then_some(true),
        "position": (t.position != [0.0; 3]).then_some(t.position),
        "rotation": (t.rotation != [0.0; 3]).then_some(t.rotation),
        "scale": (t.scale != [1.0; 3]).then_some(t.scale),
    }));
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

fn extend(mut map: Map<String, Value>, more: Value) -> Value {
    if let Value::Object(more) = compact(more) {
        map.extend(more);
    }
    Value::Object(map)
}

/// A compact structured description of the scene.
pub fn scene(store: &SceneStore, selection: Option<&str>, assets: &[String]) -> String {
    let doc = &store.settings;
    let active = doc.active_camera.clone().or_else(|| {
        store
            .objects()
            .find(|o| o.camera.is_some())
            .map(|o| o.id.clone())
    });
    let mut objects = Vec::new();
    let mut lights = Vec::new();
    let mut cameras = Vec::new();
    for object in store.objects() {
        if let Some(light) = &object.light {
            lights.push(extend(base(object), json!(light)));
        } else if let Some(camera) = &object.camera {
            let mut value = json!(camera);
            value["active"] = json!(active.as_deref() == Some(object.id.as_str()));
            cameras.push(extend(base(object), value));
        } else {
            objects.push(extend(
                base(object),
                json!({
                    "kind": object.kind,
                    "geometry": object.geometry,
                    "svg": object.svg,
                    "text": object.text,
                    "layer": object.layer,
                    "clip": object.clip,
                    "opacity": object.opacity,
                    "color": object.color,
                    "with": object.with_overrides,
                    "material": object.material,
                    "size_mm": object.size_mm,
                    "modifiers": (!object.modifiers.is_empty()).then_some(&object.modifiers),
                }),
            ));
        }
    }
    let materials: Vec<Value> = store.materials().map(|m| compact(json!(m))).collect();
    let tracks: Vec<Value> = doc
        .timeline
        .tracks
        .iter()
        .map(|t| {
            let keys: Vec<Value> = t
                .keys
                .iter()
                .map(|k| match k.easing {
                    Some(easing) => json!([k.frame, k.value, easing]),
                    None => json!([k.frame, k.value]),
                })
                .collect();
            json!({"id": t.id, "object_id": t.object, "property": t.property, "keys": keys})
        })
        .collect();
    compact(json!({
        "selection": selection,
        "objects": objects,
        "materials": materials,
        "lights": lights,
        "cameras": cameras,
        "environment": doc.environment,
        "post": doc.post,
        "timeline": {
            "fps": doc.timeline.fps,
            "frames": doc.timeline.frames,
            "loop": doc.timeline.looped.unwrap_or(true),
            "tracks": tracks,
        },
        "shots": (!doc.shots.is_empty()).then_some(&doc.shots),
        "assets": assets,
    }))
    .to_string()
}

fn active_camera(store: &SceneStore) -> Option<String> {
    store.settings.active_camera.clone().or_else(|| {
        store
            .objects()
            .find(|o| o.camera.is_some())
            .map(|o| o.id.clone())
    })
}

/// Half the size of an object in metres, before rotation.
fn half_size(object: &SceneObject) -> Option<[f64; 3]> {
    let half = match &object.geometry {
        Some(Geometry::Box { size, .. }) => size.map(|v| v / 2.0),
        Some(Geometry::Sphere { radius }) => [*radius; 3],
        Some(Geometry::Cylinder { radius, height } | Geometry::Cone { radius, height }) => {
            [*radius, height / 2.0, *radius]
        }
        Some(Geometry::Torus { radius, tube }) => [radius + tube, *tube, radius + tube],
        Some(Geometry::Plane { size }) => [size[0] / 2.0, 0.0, size[1] / 2.0],
        Some(Geometry::Capsule { radius, length }) => [*radius, length / 2.0 + radius, *radius],
        Some(Geometry::Lathe { points, .. }) => {
            let radius = points.iter().map(|p| p[0].abs()).fold(0.0, f64::max);
            let height = points.iter().map(|p| p[1].abs()).fold(0.0, f64::max);
            [radius, height, radius]
        }
        // The backdrop or the ground would swallow the bounds of everything on it.
        Some(
            Geometry::Cyclorama { .. } | Geometry::Heightfield { .. } | Geometry::Scatter { .. },
        ) => {
            return None;
        }
        Some(Geometry::Extrude { points, depth, .. }) => {
            let x = points.iter().map(|p| p[0].abs()).fold(0.0, f64::max);
            let y = points.iter().map(|p| p[1].abs()).fold(0.0, f64::max);
            [x, y, depth / 2.0]
        }
        Some(Geometry::Shape(shape)) => {
            if let Some([w, h]) = shape.rect {
                [w / 2.0, h / 2.0, 0.05]
            } else if let Some(r) = shape.circle {
                [r, r, 0.05]
            } else if let Some([rx, ry]) = shape.ellipse {
                [rx, ry, 0.05]
            } else if let Some(pts) = shape
                .polygon
                .as_deref()
                .or(shape.bezier.as_deref())
                .or(shape.line.as_deref())
            {
                let max_x = pts.iter().map(|p| p[0].abs()).fold(0.05, f64::max);
                let max_y = pts.iter().map(|p| p[1].abs()).fold(0.05, f64::max);
                [max_x, max_y, 0.05]
            } else {
                [0.5, 0.5, 0.05]
            }
        }
        None if object.svg.is_some() => {
            let w = object.svg.as_ref().and_then(|s| s.width).unwrap_or(2.0);
            [w / 2.0, w / 2.0, 0.05]
        }
        None if object.text.is_some() => {
            let t = object.text.as_ref().unwrap();
            let size = t.size.unwrap_or(0.5);
            let w = t
                .max_width
                .unwrap_or((t.content.chars().count().max(1) as f64) * size * 0.55);
            [w / 2.0, size * 0.75, t.depth.unwrap_or(0.05) / 2.0]
        }
        None => {
            let size = object.size_mm?;
            [
                size.diameter / 2000.0,
                size.height / 2000.0,
                size.diameter / 2000.0,
            ]
        }
    };
    let scale = object.transform.scale;
    Some([0, 1, 2].map(|i| half[i] * scale[i].abs()))
}

fn round(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

/// An axis-aligned box around the meshes, ignoring rotation.
fn bounds(store: &SceneStore) -> Option<Value> {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for object in store.objects() {
        if object.kind == ObjectKind::Floor || object.light.is_some() || object.camera.is_some() {
            continue;
        }
        let Some(half) = half_size(object) else {
            continue;
        };
        let mut centre = object.transform.position;
        let mut parent = object.parent.as_deref();
        // The depth limit guards against a parent cycle in a hand-edited file.
        for _ in 0..32 {
            let Some(next) = parent.and_then(|id| store.object(id)) else {
                break;
            };
            centre = [0, 1, 2].map(|i| centre[i] + next.transform.position[i]);
            parent = next.parent.as_deref();
        }
        for i in 0..3 {
            min[i] = min[i].min(centre[i] - half[i]);
            max[i] = max[i].max(centre[i] + half[i]);
        }
    }
    min[0]
        .is_finite()
        .then(|| json!({"min": min.map(round), "max": max.map(round)}))
}

/// Counts, ids and framing: enough to know what exists and what to inspect.
pub fn compact_scene(store: &SceneStore, selection: Option<&str>, assets: &[String]) -> String {
    let doc = &store.settings;
    let mut objects = Vec::new();
    let mut lights = Vec::new();
    let mut cameras = Vec::new();
    for object in store.objects() {
        let entry = match object.parent.as_deref().filter(|p| *p != "scene_root") {
            Some(parent) => format!("{}<{parent}", object.id),
            None => object.id.clone(),
        };
        if object.light.is_some() {
            lights.push(entry);
        } else if object.camera.is_some() {
            cameras.push(entry);
        } else {
            objects.push(entry);
        }
    }
    let materials: Vec<&str> = store.materials().map(|m| m.id.as_str()).collect();
    let tracks: Vec<String> = doc
        .timeline
        .tracks
        .iter()
        .map(|t| {
            format!(
                "{}: {}.{} ({} keys)",
                t.id,
                t.object,
                t.property,
                t.keys.len()
            )
        })
        .collect();
    compact(json!({
        "selection": selection,
        "counts": {
            "objects": objects.len(), "lights": lights.len(), "cameras": cameras.len(),
            "materials": materials.len(), "tracks": tracks.len(), "assets": assets.len(),
        },
        "objects": objects,
        "lights": lights,
        "cameras": cameras,
        "materials": materials,
        "tracks": tracks,
        "bounds": bounds(store),
        "active_camera": active_camera(store),
        "exposure_ev": doc.post.exposure_ev,
        "timeline": {"fps": doc.timeline.fps, "frames": doc.timeline.frames},
        "shots": doc.shots.len(),
        "sky_asset": doc.environment.as_ref().and_then(|e| e.sky_asset.clone()),
    }))
    .to_string()
}

const TARGETS: [&str; 9] = [
    "objects",
    "lights",
    "cameras",
    "materials",
    "tracks",
    "scripts",
    "settings",
    "assets",
    "all",
];

pub fn inspect_targets() -> &'static [&'static str] {
    &TARGETS
}

/// The full details of the things named by `query`, capped at `max_chars`.
pub fn inspect(store: &SceneStore, assets: &[String], query: &Value, max_chars: usize) -> String {
    let target = query["target"].as_str().unwrap_or("all");
    if !TARGETS.contains(&target) {
        return format!(
            "Unknown target `{target}`. Use one of {}.",
            TARGETS.join(", ")
        );
    }
    let ids: Vec<&str> = query["ids"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let mut found = Vec::new();
    let wants = |group: &str| target == group || (target == "all" && !ids.is_empty());
    let named = |id: &str| ids.is_empty() || ids.contains(&id);
    let mut seen = Vec::new();
    let mut add = |ids: &[&str], group: &str, value: Value| {
        seen.extend(ids.iter().map(|id| id.to_string()));
        found.push(json!({ group: compact(value) }));
    };
    for object in store.objects().filter(|o| named(&o.id)) {
        let group = if object.light.is_some() {
            "lights"
        } else if object.camera.is_some() {
            "cameras"
        } else {
            "objects"
        };
        if wants(group) {
            add(&[&object.id], group, json!(object));
        }
    }
    if wants("materials") {
        for material in store.materials().filter(|m| named(&m.id)) {
            add(&[&material.id], "materials", json!(material));
        }
    }
    if wants("tracks") {
        for track in &store.settings.timeline.tracks {
            // A track answers to its own id or to the object it animates.
            if named(&track.id) || named(&track.object) {
                add(&[&track.id, &track.object], "tracks", json!(track));
            }
        }
    }
    let doc = &store.settings;
    if target == "scripts" || (target == "all" && !ids.is_empty()) {
        for script in &doc.scripts {
            let chosen = if ids.is_empty() {
                script.name == doc.main_script
            } else {
                ids.contains(&script.name.as_str())
            };
            if chosen {
                seen.push(script.name.clone());
                found.push(json!({"script": script.name, "source": script.source}));
            }
        }
    }
    if target == "settings" {
        found.push(compact(json!({
            "environment": doc.environment, "post": doc.post, "render": doc.render,
            "timeline": {"fps": doc.timeline.fps, "frames": doc.timeline.frames,
                         "loop": doc.timeline.looped, "markers": doc.timeline.markers},
            "shots": (!doc.shots.is_empty()).then_some(&doc.shots),
            "active_camera": active_camera(store),
        })));
    }
    if target == "assets" {
        found.push(json!({ "assets": assets }));
    }
    let out = if target == "all" && ids.is_empty() {
        compact_scene(store, None, assets)
    } else {
        let missing: Vec<&str> = ids
            .iter()
            .copied()
            .filter(|id| !seen.iter().any(|s| s == id))
            .collect();
        let mut out = json!({ "found": found });
        if !missing.is_empty() {
            out["missing"] = json!(missing);
        }
        out.to_string()
    };
    match out.char_indices().nth(max_chars) {
        Some((at, _)) => format!("{}… (cut off; inspect fewer ids at a time)", &out[..at]),
        None => out,
    }
}
