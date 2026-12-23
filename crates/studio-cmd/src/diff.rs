//! Semantic scene diff shown on bot turn cards.

use crate::format;
use serde::{Deserialize, Serialize};
use studio_db::{Modifier, SceneStore};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DiffField {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DiffLine {
    pub sign: String,
    pub fields: Vec<DiffField>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct SceneDiff {
    pub lines: Vec<DiffLine>,
    pub added: usize,
    pub removed: usize,
}

type Change = (String, Option<String>, Option<String>);

fn push(changes: &mut Vec<Change>, key: String, old: Option<String>, new: Option<String>) {
    if old != new {
        changes.push((key, old, new));
    }
}

fn modifier_key(modifier: &str, param: &str) -> String {
    match (modifier, param) {
        ("radial_knurl", "pitch_mm") => "knurlPitch".into(),
        ("radial_knurl", "teeth") => "teeth".into(),
        ("radial_knurl", "depth_mm") => "depth".into(),
        ("bevel", "width_mm") => "chamfer".into(),
        ("bevel", "segments") => "rings".into(),
        _ => format!("{modifier}.{param}"),
    }
}

fn modifier_changes(changes: &mut Vec<Change>, before: &[Modifier], after: &[Modifier]) {
    let mut ids: Vec<&str> = after.iter().map(|m| m.id.as_str()).collect();
    for m in before {
        if !ids.contains(&m.id.as_str()) {
            ids.push(&m.id);
        }
    }
    for id in ids {
        let old = before.iter().find(|m| m.id == id);
        let new = after.iter().find(|m| m.id == id);
        let params = new
            .or(old)
            .map(|m| m.params.keys().cloned().collect::<Vec<_>>());
        for param in params.unwrap_or_default() {
            let read = |m: Option<&Modifier>| {
                m.and_then(|m| m.params.get(&param))
                    .map(|v| format::num(*v, 0))
            };
            push(changes, modifier_key(id, &param), read(old), read(new));
        }
        if let (Some(old), Some(new)) = (old, new) {
            push(
                changes,
                format!("{id}.enabled"),
                Some(old.enabled.to_string()),
                Some(new.enabled.to_string()),
            );
        }
    }
}

fn emit(diff: &mut SceneDiff, changes: Vec<Change>) {
    if changes.is_empty() {
        return;
    }
    let side = |pick: fn(&Change) -> &Option<String>| {
        changes
            .iter()
            .filter_map(|c| {
                pick(c).as_ref().map(|value| DiffField {
                    key: c.0.clone(),
                    value: value.clone(),
                })
            })
            .collect::<Vec<_>>()
    };
    let old = side(|c| &c.1);
    let new = side(|c| &c.2);
    // The counts are the rows a diff card shows, not the number of values in them.
    if !old.is_empty() {
        diff.removed += 1;
        diff.lines.push(DiffLine {
            sign: "-".into(),
            fields: old,
            comment: None,
        });
    }
    if !new.is_empty() {
        diff.added += 1;
        let comment = if new.iter().any(|f| f.key == "knurlPitch") {
            Some("mm".to_string())
        } else if new.iter().any(|f| f.key == "post.ao") {
            Some("contact occlusion".to_string())
        } else {
            None
        };
        diff.lines.push(DiffLine {
            sign: "+".into(),
            fields: new,
            comment,
        });
    }
}

pub fn diff(before: &SceneStore, after: &SceneStore) -> SceneDiff {
    let mut out = SceneDiff::default();
    let mut grouped: Vec<String> = Vec::new();

    for material in after.materials() {
        let mut changes = Vec::new();
        let prefix = material.diff_key.as_deref().unwrap_or(&material.id);
        if let Some(old) = before.material(&material.id) {
            for (name, a, b) in [
                ("roughness", old.roughness, material.roughness),
                ("metallic", old.metallic, material.metallic),
                ("anisotropy", old.anisotropy, material.anisotropy),
            ] {
                push(
                    &mut changes,
                    format!("{prefix}.{name}"),
                    Some(format::num(a, 0)),
                    Some(format::num(b, 0)),
                );
            }
            push(
                &mut changes,
                format!("{prefix}.bump"),
                old.bump.map(|v| format::num(v, 0)),
                material.bump.map(|v| format::num(v, 0)),
            );
            push(
                &mut changes,
                format!("{prefix}.albedo"),
                Some(old.base_color.clone()),
                Some(material.base_color.clone()),
            );
        }
        for object in after.objects() {
            if object.material.as_deref() == Some(material.id.as_str()) {
                let previous = before.object(&object.id);
                modifier_changes(
                    &mut changes,
                    previous.map_or(&[], |o| &o.modifiers),
                    &object.modifiers,
                );
                grouped.push(object.id.clone());
            }
        }
        emit(&mut out, changes);
    }

    for object in after.objects() {
        let Some(old) = before.object(&object.id) else {
            continue;
        };
        let mut changes = Vec::new();
        let key = object
            .diff_key
            .clone()
            .unwrap_or_else(|| object.name.clone());
        let (a, b) = (&old.transform, &object.transform);
        for (name, from, to) in [
            ("pos", a.position, b.position),
            ("rot", a.rotation, b.rotation),
            ("scale", a.scale, b.scale),
        ] {
            push(
                &mut changes,
                format!("{key}.{name}"),
                Some(format::vec3(from, 0)),
                Some(format::vec3(to, 0)),
            );
        }
        if let (Some(a), Some(b)) = (old.light, object.light) {
            push(
                &mut changes,
                format!("{key}.kelvin"),
                Some(format::num(a.kelvin, 0)),
                Some(format::num(b.kelvin, 0)),
            );
            push(
                &mut changes,
                format!("{key}.intensity"),
                Some(format::num(a.intensity, 0)),
                Some(format::num(b.intensity, 0)),
            );
        }
        if let (Some(a), Some(b)) = (old.camera, object.camera) {
            for (name, from, to) in [
                ("focalMm", a.focal_mm, b.focal_mm),
                ("aperture", a.aperture, b.aperture),
                ("iso", a.iso, b.iso),
            ] {
                push(
                    &mut changes,
                    format!("camera.{name}"),
                    Some(format::num(from, 0)),
                    Some(format::num(to, 0)),
                );
            }
        }
        push(
            &mut changes,
            format!("{}.visible", object.name),
            Some(old.visible.to_string()),
            Some(object.visible.to_string()),
        );
        if !grouped.contains(&object.id) {
            modifier_changes(&mut changes, &old.modifiers, &object.modifiers);
        }
        emit(&mut out, changes);
    }

    let (a, b) = (&before.settings.post, &after.settings.post);
    let mut changes = Vec::new();
    push(
        &mut changes,
        "post.ao".into(),
        a.ao.map(|v| format::num(v, 0)),
        b.ao.map(|v| format::num(v, 0)),
    );
    push(
        &mut changes,
        "post.aoEnabled".into(),
        Some(a.ao_enabled.to_string()),
        Some(b.ao_enabled.to_string()),
    );
    push(
        &mut changes,
        "post.exposureEv".into(),
        Some(format::num(a.exposure_ev, 0)),
        Some(format::num(b.exposure_ev, 0)),
    );
    emit(&mut out, changes);
    out
}
