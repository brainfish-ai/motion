//! Semantic scene diff shown on bot turn cards.

use crate::format;
use serde::{Deserialize, Serialize};
use studio_db::{
    Haze, Material, Modifier, SceneObject, SceneStore, SkyColors, SkyCue, TextureSet, Track,
};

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

fn textures(set: Option<&TextureSet>) -> Option<String> {
    let set = set?;
    let parts: Vec<String> = TextureSet::SLOTS
        .iter()
        .filter_map(|slot| set.slot(slot).map(|path| format!("{slot}={path}")))
        .collect();
    (!parts.is_empty()).then(|| parts.join(" "))
}

fn material_extras(changes: &mut Vec<Change>, prefix: &str, old: &Material, new: &Material) {
    let num = |v: Option<f64>| v.map(|v| format::num(v, 0));
    for (name, a, b) in [
        ("clearcoat", old.clearcoat, new.clearcoat),
        (
            "clearcoatRoughness",
            old.clearcoat_roughness,
            new.clearcoat_roughness,
        ),
        ("transmission", old.transmission, new.transmission),
        ("ior", old.ior, new.ior),
        ("opacity", old.opacity, new.opacity),
        ("normalScale", old.normal_scale, new.normal_scale),
        (
            "emissiveIntensity",
            old.emissive_intensity,
            new.emissive_intensity,
        ),
    ] {
        push(changes, format!("{prefix}.{name}"), num(a), num(b));
    }
    push(
        changes,
        format!("{prefix}.emissive"),
        old.emissive.clone(),
        new.emissive.clone(),
    );
    push(
        changes,
        format!("{prefix}.textures"),
        textures(old.textures.as_ref()),
        textures(new.textures.as_ref()),
    );
    let rect = |r: Option<[f64; 4]>| {
        r.map(|r| {
            r.iter()
                .map(|v| format::num(*v, 0))
                .collect::<Vec<_>>()
                .join(" ")
        })
    };
    push(
        changes,
        format!("{prefix}.decalRect"),
        rect(old.decal_rect),
        rect(new.decal_rect),
    );
    push(
        changes,
        format!("{prefix}.unlit"),
        old.unlit.map(|v| v.to_string()),
        new.unlit.map(|v| v.to_string()),
    );
    push(
        changes,
        format!("{prefix}.preset"),
        old.preset.map(|v| format!("{v:?}").to_lowercase()),
        new.preset.map(|v| format!("{v:?}").to_lowercase()),
    );
}

fn object_kind(object: &SceneObject) -> String {
    if let Some(geometry) = &object.geometry {
        geometry.kind_name().to_string()
    } else if object.svg.is_some() {
        "svg".into()
    } else if object.text.is_some() {
        "text".into()
    } else if object.light.is_some() {
        "light".into()
    } else if object.camera.is_some() {
        "camera".into()
    } else {
        "group".into()
    }
}

fn object_extras(changes: &mut Vec<Change>, key: &str, old: &SceneObject, new: &SceneObject) {
    if old.geometry != new.geometry {
        let describe = |o: &SceneObject| {
            o.geometry
                .as_ref()
                .map(|g| serde_json::to_string(g).unwrap_or_default())
        };
        let (a, b) = (describe(old), describe(new));
        let (a, b) = if old.geometry.as_ref().map(|g| g.kind_name())
            == new.geometry.as_ref().map(|g| g.kind_name())
        {
            (
                a.map(|_| "previous shape".into()),
                b.map(|_| "new shape".into()),
            )
        } else {
            (
                old.geometry.as_ref().map(|g| g.kind_name().to_string()),
                new.geometry.as_ref().map(|g| g.kind_name().to_string()),
            )
        };
        push(changes, format!("{key}.geometry"), a, b);
    }
    push(
        changes,
        format!("{key}.material"),
        old.material.clone(),
        new.material.clone(),
    );
    push(
        changes,
        format!("{key}.layer"),
        old.layer.map(|v| v.to_string()),
        new.layer.map(|v| v.to_string()),
    );
    push(
        changes,
        format!("{key}.opacity"),
        old.opacity.map(|v| format::num(v, 0)),
        new.opacity.map(|v| format::num(v, 0)),
    );
    push(
        changes,
        format!("{key}.color"),
        old.color.clone(),
        new.color.clone(),
    );
    if old.svg != new.svg {
        push(
            changes,
            format!("{key}.svg"),
            old.svg.as_ref().map(|_| "previous svg".into()),
            new.svg.as_ref().map(|_| "new svg".into()),
        );
    }
    if old.text != new.text {
        push(
            changes,
            format!("{key}.text"),
            old.text.as_ref().map(|t| t.content.clone()),
            new.text.as_ref().map(|t| t.content.clone()),
        );
    }
    if old.clip != new.clip {
        push(
            changes,
            format!("{key}.clip"),
            old.clip.as_ref().map(|_| "clip".into()),
            new.clip.as_ref().map(|_| "clip".into()),
        );
    }
    if old.with_overrides != new.with_overrides {
        push(
            changes,
            format!("{key}.with"),
            old.with_overrides.as_ref().map(|_| "overrides".into()),
            new.with_overrides.as_ref().map(|_| "overrides".into()),
        );
    }
    let vec = |v: Option<[f64; 3]>| v.map(|v| format::vec3(v, 0));
    if let (Some(a), Some(b)) = (&old.light, &new.light) {
        push(
            changes,
            format!("{key}.color"),
            a.color.clone(),
            b.color.clone(),
        );
        push(
            changes,
            format!("{key}.target"),
            vec(a.target),
            vec(b.target),
        );
    }
    if let (Some(a), Some(b)) = (&old.camera, &new.camera) {
        push(
            changes,
            "camera.target".into(),
            vec(a.target),
            vec(b.target),
        );
        push(
            changes,
            "camera.projection".into(),
            a.projection
                .map(|p| serde_json::to_value(p).unwrap_or_default().to_string()),
            b.projection
                .map(|p| serde_json::to_value(p).unwrap_or_default().to_string()),
        );
        push(
            changes,
            "camera.orthoHeight".into(),
            a.ortho_height.map(|v| format::num(v, 0)),
            b.ortho_height.map(|v| format::num(v, 0)),
        );
    }
}

fn keys(track: &Track) -> String {
    track
        .keys
        .iter()
        .map(|k| format!("{}:{}", format::num(k.frame, 0), format::num(k.value, 0)))
        .collect::<Vec<_>>()
        .join(" ")
}

fn structural(out: &mut SceneDiff, before: &SceneStore, after: &SceneStore) {
    let mut changes = Vec::new();
    for material in after.materials() {
        if before.material(&material.id).is_none() {
            push(
                &mut changes,
                format!("material.{}", material.id),
                None,
                Some(material.base_color.clone()),
            );
            push(
                &mut changes,
                format!("{}.textures", material.id),
                None,
                textures(material.textures.as_ref()),
            );
        }
    }
    for material in before.materials() {
        if after.material(&material.id).is_none() {
            push(
                &mut changes,
                format!("material.{}", material.id),
                Some(material.base_color.clone()),
                None,
            );
        }
    }
    emit(out, changes);

    let mut changes = Vec::new();
    for object in after.objects() {
        if before.object(&object.id).is_none() {
            push(
                &mut changes,
                object.name.clone(),
                None,
                Some(object_kind(object)),
            );
        }
    }
    for object in before.objects() {
        if after.object(&object.id).is_none() {
            push(
                &mut changes,
                object.name.clone(),
                Some(object_kind(object)),
                None,
            );
        }
    }
    emit(out, changes);

    let (a, b) = (&before.settings, &after.settings);
    let mut changes = Vec::new();
    let (x, y) = (
        a.environment.clone().unwrap_or_default(),
        b.environment.clone().unwrap_or_default(),
    );
    push(&mut changes, "env.sky".into(), x.sky_asset, y.sky_asset);
    push(
        &mut changes,
        "env.intensity".into(),
        Some(format::num(x.intensity, 0)),
        Some(format::num(y.intensity, 0)),
    );
    push(
        &mut changes,
        "env.rotation".into(),
        Some(format::num(x.rotation, 0)),
        Some(format::num(y.rotation, 0)),
    );
    push(
        &mut changes,
        "env.cyclorama".into(),
        x.cyclorama_color,
        y.cyclorama_color,
    );
    push(
        &mut changes,
        "env.reflections".into(),
        x.reflections.map(|r| format!("{r:?}").to_lowercase()),
        y.reflections.map(|r| format!("{r:?}").to_lowercase()),
    );
    let sky = |s: Option<SkyColors>| s.map(|s| format!("{} {} {}", s.zenith, s.horizon, s.ground));
    push(&mut changes, "env.gradient".into(), sky(x.sky), sky(y.sky));
    let haze = |h: Option<Haze>| h.map(|h| format!("{} {}", h.color, format::num(h.density, 0)));
    push(&mut changes, "env.haze".into(), haze(x.haze), haze(y.haze));
    let cues = |c: &[SkyCue]| (!c.is_empty()).then(|| c.len().to_string());
    push(
        &mut changes,
        "env.cues".into(),
        cues(&x.cues),
        cues(&y.cues),
    );
    push(
        &mut changes,
        "camera.active".into(),
        a.active_camera.clone(),
        b.active_camera.clone(),
    );
    if a.shots != b.shots {
        push(
            &mut changes,
            "shots".into(),
            (!a.shots.is_empty()).then(|| a.shots.len().to_string()),
            (!b.shots.is_empty()).then(|| b.shots.len().to_string()),
        );
    }
    emit(out, changes);

    let (a, b) = (&before.settings.timeline, &after.settings.timeline);
    let mut changes = Vec::new();
    push(
        &mut changes,
        "timeline.fps".into(),
        Some(a.fps.to_string()),
        Some(b.fps.to_string()),
    );
    push(
        &mut changes,
        "timeline.frames".into(),
        Some(a.frames.to_string()),
        Some(b.frames.to_string()),
    );
    push(
        &mut changes,
        "timeline.loop".into(),
        Some(a.looped.unwrap_or(true).to_string()),
        Some(b.looped.unwrap_or(true).to_string()),
    );
    for track in &b.tracks {
        let old = a.tracks.iter().find(|t| t.id == track.id);
        push(
            &mut changes,
            format!("{}.keys", track.label),
            old.map(keys),
            Some(keys(track)),
        );
    }
    for track in &a.tracks {
        if !b.tracks.iter().any(|t| t.id == track.id) {
            push(
                &mut changes,
                format!("{}.keys", track.label),
                Some(keys(track)),
                None,
            );
        }
    }
    emit(out, changes);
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
            material_extras(&mut changes, prefix, old, material);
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
        if let (Some(a), Some(b)) = (&old.light, &object.light) {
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
        object_extras(&mut changes, &key, old, object);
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
    structural(&mut out, before, after);
    out
}
