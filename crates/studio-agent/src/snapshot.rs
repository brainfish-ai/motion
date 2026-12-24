//! What the model is told about the scene and the conversation so far.

use crate::provider::Message;
use serde_json::{Map, Value, json};
use studio_cmd::{Studio, TurnStatus};
use studio_db::{SceneObject, SceneStore};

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
        "assets": assets,
    }))
    .to_string()
}

/// The last `limit` exchanges of a thread on the current branch, as chat messages.
pub fn history(studio: &Studio, thread: &str, limit: usize) -> Vec<Message> {
    let turns: Vec<_> = studio
        .turns()
        .iter()
        .filter(|t| t.thread == thread && t.branch == studio.branch())
        .collect();
    let mut messages = Vec::new();
    for turn in turns.iter().skip(turns.len().saturating_sub(limit)) {
        let mut reply = turn.reply.clone();
        match turn.status {
            TurnStatus::Applied if !turn.ops.is_empty() => {
                let ops: Vec<&str> = turn.ops.iter().take(12).map(String::as_str).collect();
                reply = format!("{reply}\n(Edits: {})", ops.join("; "));
            }
            TurnStatus::Reverted | TurnStatus::Undone => {
                reply = format!("{reply}\n(These edits were later undone.)");
            }
            _ => {}
        }
        let saved: Vec<&str> = turn
            .assets
            .iter()
            .filter_map(|a| a.path.as_deref())
            .collect();
        if !saved.is_empty() {
            reply = format!("{reply}\n(Saved: {})", saved.join(", "));
        }
        messages.push(Message::user(turn.prompt.clone()));
        messages.push(Message::model(reply));
    }
    messages
}
