//! Commands that build and animate a scene. Mirrors src/engine/scene.ts.

use crate::apply::{Applied, check_transform, editable, range, unit};
use crate::command::{Command, CommandError, MaterialFields, RemovedObject, RemovedTrack};
use crate::format;
use studio_db::{
    CameraProps, Environment, Geometry, Keyframe, LightKind, LightProps, Material, ObjectKind,
    SceneObject, SceneStore, TextureSet, Track, Transform,
};

const MAX_OBJECTS: usize = 500;
const MAX_MATERIALS: usize = 200;
const MAX_TRACKS: usize = 200;
const MAX_KEYS: usize = 500;
pub(crate) const MAX_FRAMES: f64 = 3600.0;
const MAX_LATHE_POINTS: usize = 128;
const MAX_EXTENT: f64 = 100.0;
const ROOT_ID: &str = "scene_root";

fn invalid(message: impl Into<String>) -> CommandError {
    CommandError::Invalid(message.into())
}

fn valid_id(id: &str) -> Result<(), CommandError> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if ok {
        Ok(())
    } else {
        Err(invalid(format!(
            "`{id}` is not a valid id: use letters, digits, `_` and `-`"
        )))
    }
}

fn valid_label(label: &str) -> Result<(), CommandError> {
    let ok = !label.trim().is_empty()
        && label.chars().count() <= 64
        && !label
            .chars()
            .any(|c| c.is_control() || c == '"' || c == '\\');
    if ok {
        Ok(())
    } else {
        Err(invalid(
            "a name is 1 to 64 characters without quotes or backslashes",
        ))
    }
}

pub(crate) fn color(name: &str, value: &str) -> Result<String, CommandError> {
    let ok = value.len() == 7
        && value.starts_with('#')
        && value[1..].chars().all(|c| c.is_ascii_hexdigit());
    if ok {
        Ok(value.to_ascii_lowercase())
    } else {
        Err(invalid(format!("{name} expects #rrggbb")))
    }
}

/// An image inside the project's `assets/` folder, and nowhere else.
pub fn asset_path(path: &str) -> Result<(), CommandError> {
    let segment = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "._- ".contains(c))
    };
    let lower = path.to_ascii_lowercase();
    let ok = path.len() <= 200
        && path
            .strip_prefix("assets/")
            .is_some_and(|rest| rest.split('/').all(segment))
        && [".png", ".jpg", ".jpeg", ".webp"]
            .iter()
            .any(|ext| lower.ends_with(ext));
    if ok {
        Ok(())
    } else {
        Err(invalid(format!(
            "`{path}` is not an image under the project's assets/ folder"
        )))
    }
}

fn point(name: &str, v: [f64; 3]) -> Result<(), CommandError> {
    for c in v {
        range(name, c, -MAX_EXTENT, MAX_EXTENT)?;
    }
    Ok(())
}

pub(crate) fn geometry(g: &Geometry) -> Result<(), CommandError> {
    let size = |name: &str, v: f64| range(name, v, 0.001, MAX_EXTENT).map(|_| ());
    match g {
        Geometry::Box {
            size: s,
            bevel,
            irregularity,
            seed: _,
        } => {
            s.iter().try_for_each(|v| size("box size", *v))?;
            if let Some(v) = bevel {
                range("bevel", *v, 0.0, MAX_EXTENT)?;
            }
            if let Some(v) = irregularity {
                range("irregularity", *v, 0.0, 1.0)?;
            }
            Ok(())
        }
        Geometry::Sphere { radius } => size("radius", *radius),
        Geometry::Cylinder { radius, height } | Geometry::Cone { radius, height } => {
            size("radius", *radius)?;
            size("height", *height)
        }
        Geometry::Torus { radius, tube } => {
            size("radius", *radius)?;
            size("tube", *tube)
        }
        Geometry::Plane { size: s } => s.iter().try_for_each(|v| size("plane size", *v)),
        Geometry::Capsule { radius, length } => {
            size("radius", *radius)?;
            size("length", *length)
        }
        Geometry::Lathe { points, segments } => {
            if points.len() < 2 || points.len() > MAX_LATHE_POINTS {
                return Err(invalid(format!(
                    "a lathe profile needs 2 to {MAX_LATHE_POINTS} points"
                )));
            }
            range("segments", f64::from(*segments), 3.0, 256.0)?;
            for [radius, height] in points {
                range("lathe radius", *radius, 0.0, MAX_EXTENT)?;
                range("lathe height", *height, -MAX_EXTENT, MAX_EXTENT)?;
            }
            if points.iter().all(|p| p[0] == 0.0) {
                return Err(invalid("a lathe profile needs a radius above zero"));
            }
            Ok(())
        }
        Geometry::Cyclorama {
            width,
            depth,
            height,
            radius,
        } => {
            size("width", *width)?;
            size("depth", *depth)?;
            size("height", *height)?;
            size("radius", *radius)
        }
    }
}

fn object_kind(g: Option<&Geometry>) -> ObjectKind {
    match g {
        Some(Geometry::Cyclorama { .. }) => ObjectKind::Floor,
        Some(_) => ObjectKind::Mesh,
        None => ObjectKind::Group,
    }
}

fn free_object(store: &SceneStore, id: &str) -> Result<(), CommandError> {
    valid_id(id)?;
    if store.object(id).is_some() {
        return Err(invalid(format!("an object `{id}` already exists")));
    }
    if store.objects().count() >= MAX_OBJECTS {
        return Err(invalid(format!(
            "a scene holds at most {MAX_OBJECTS} objects"
        )));
    }
    Ok(())
}

fn default_parent(store: &SceneStore) -> Option<String> {
    store.object(ROOT_ID).map(|o| o.id.clone())
}

fn blank(id: &str, label: Option<&str>, kind: ObjectKind) -> Result<SceneObject, CommandError> {
    let name = label.unwrap_or(id);
    valid_label(name)?;
    Ok(SceneObject {
        id: id.to_string(),
        name: name.to_string(),
        kind,
        parent: None,
        visible: true,
        locked: false,
        transform: Transform {
            position: [0.0; 3],
            rotation: [0.0; 3],
            scale: [1.0; 3],
        },
        material: None,
        modifiers: Vec::new(),
        light: None,
        camera: None,
        anchor: None,
        size_mm: None,
        diff_key: None,
        geometry: None,
        baked: false,
    })
}

/// Checks an object handed back by a restore, which arrives as data.
fn check_object(object: &SceneObject) -> Result<(), CommandError> {
    valid_id(&object.id)?;
    let t = object.transform;
    check_transform(Some(t.position), Some(t.rotation), Some(t.scale))?;
    if let Some(g) = &object.geometry {
        geometry(g)?;
    }
    Ok(())
}

fn add(store: &mut SceneStore, object: SceneObject) {
    let index = store.objects().count();
    store.insert_object(index, object);
}

/// The object and everything parented to it, in outliner order.
fn subtree(store: &SceneStore, id: &str) -> Vec<String> {
    let mut ids = vec![id.to_string()];
    loop {
        let next: Vec<String> = store
            .objects()
            .filter(|o| !ids.contains(&o.id) && o.parent.as_ref().is_some_and(|p| ids.contains(p)))
            .map(|o| o.id.clone())
            .collect();
        if next.is_empty() {
            break;
        }
        ids.extend(next);
    }
    store
        .objects()
        .filter(|o| ids.contains(&o.id))
        .map(|o| o.id.clone())
        .collect()
}

fn delete(store: &mut SceneStore, id: &str, force: bool) -> Result<Applied, CommandError> {
    let target = store
        .object(id)
        .ok_or_else(|| CommandError::UnknownObject(id.to_string()))?;
    if target.kind == ObjectKind::Root {
        return Err(invalid("the scene root cannot be deleted"));
    }
    let name = target.name.clone();
    let ids = subtree(store, id);
    if !force
        && let Some(locked) = ids
            .iter()
            .filter_map(|i| store.object(i))
            .find(|o| o.locked)
    {
        return Err(CommandError::Locked(locked.name.clone()));
    }
    let objects: Vec<RemovedObject> = ids
        .iter()
        .filter_map(|i| {
            Some(RemovedObject {
                index: store.object_index(i)?,
                object: store.object(i)?.clone(),
            })
        })
        .collect();
    for i in &ids {
        store.remove_object(i);
    }
    let timeline = &mut store.settings.timeline;
    let tracks: Vec<RemovedTrack> = timeline
        .tracks
        .iter()
        .enumerate()
        .filter(|(_, t)| ids.contains(&t.object))
        .map(|(index, track)| RemovedTrack {
            index,
            track: track.clone(),
        })
        .collect();
    timeline.tracks.retain(|t| !ids.contains(&t.object));
    let active = store.settings.active_camera.clone();
    if active.as_ref().is_some_and(|a| ids.contains(a)) {
        store.settings.active_camera = None;
    }
    Ok(Applied {
        label: format!("Delete {name}"),
        inverse: Command::RestoreObjects {
            objects,
            tracks,
            active_camera: active,
        },
    })
}

fn locked_holder(store: &SceneStore, material: &str) -> Option<String> {
    store
        .objects()
        .find(|o| o.locked && o.material.as_deref() == Some(material))
        .map(|o| o.name.clone())
}

fn check_locked_material(store: &SceneStore, id: &str) -> Result<(), CommandError> {
    if let (Some(object), Some(material)) = (locked_holder(store, id), store.material(id)) {
        return Err(CommandError::LockedMaterial {
            object,
            material: material.name.clone(),
        });
    }
    Ok(())
}

fn set_fields(material: &mut Material, fields: &MaterialFields) -> Result<(), CommandError> {
    let amount = |name: &str, v: Option<f64>| v.map(|v| unit(name, v)).transpose();
    if let Some(c) = &fields.base_color {
        material.base_color = color("base_color", c)?;
    }
    if let Some(v) = amount("metallic", fields.metallic)? {
        material.metallic = v;
    }
    if let Some(v) = amount("roughness", fields.roughness)? {
        material.roughness = v;
    }
    if let Some(v) = amount("clearcoat", fields.clearcoat)? {
        material.clearcoat = Some(v);
    }
    if let Some(v) = amount("clearcoat_roughness", fields.clearcoat_roughness)? {
        material.clearcoat_roughness = Some(v);
    }
    if let Some(v) = amount("transmission", fields.transmission)? {
        material.transmission = Some(v);
    }
    if let Some(v) = fields.ior {
        material.ior = Some(range("ior", v, 1.0, 3.0)?);
    }
    if let Some(v) = amount("opacity", fields.opacity)? {
        material.opacity = Some(v);
    }
    if let Some(v) = fields.normal_scale {
        material.normal_scale = Some(range("normal_scale", v, 0.0, 10.0)?);
    }
    if let Some(c) = &fields.emissive {
        material.emissive = Some(color("emissive", c)?);
    }
    if let Some(v) = fields.emissive_intensity {
        material.emissive_intensity = Some(range("emissive_intensity", v, 0.0, 100.0)?);
    }
    if let Some(textures) = &fields.textures {
        let mut set = material.textures.clone().unwrap_or_default();
        for (slot, path) in textures {
            let target = set.slot_mut(slot).ok_or_else(|| {
                invalid(format!(
                    "unknown texture slot `{slot}`; use {}",
                    TextureSet::SLOTS.join(", ")
                ))
            })?;
            *target = match path.as_deref() {
                None | Some("") => None,
                Some(path) => {
                    asset_path(path)?;
                    Some(path.to_string())
                }
            };
        }
        material.textures = (!set.is_empty()).then_some(set);
    }
    if let Some(rect) = fields.decal_rect {
        let [u0, v0, u1, v1] = rect;
        for v in rect {
            unit("decal_rect", v)?;
        }
        if u1 <= u0 || v1 <= v0 {
            return Err(invalid(
                "decal_rect is [u0, v0, u1, v1] with u1 > u0 and v1 > v0",
            ));
        }
        material.decal_rect = Some(rect);
    }
    Ok(())
}

fn new_material(id: &str, label: Option<&str>) -> Result<Material, CommandError> {
    let name = label.unwrap_or(id);
    valid_label(name)?;
    Ok(Material {
        id: id.to_string(),
        name: name.to_string(),
        kind: "physical".to_string(),
        base_color: "#b4b6ba".to_string(),
        metallic: 0.0,
        roughness: 0.5,
        anisotropy: 0.0,
        bump: None,
        diff_key: None,
        clearcoat: None,
        clearcoat_roughness: None,
        transmission: None,
        ior: None,
        opacity: None,
        normal_scale: None,
        emissive: None,
        emissive_intensity: None,
        textures: None,
        decal_rect: None,
    })
}

struct Aim {
    pos: Option<[f64; 3]>,
    target: Option<[f64; 3]>,
    focal_mm: Option<f64>,
    aperture: Option<f64>,
}

fn apply_aim(camera: &mut SceneObject, aim: Aim) -> Result<(), CommandError> {
    let props = camera
        .camera
        .as_mut()
        .ok_or_else(|| invalid(format!("`{}` is not a camera", camera.id)))?;
    if let Some(p) = aim.pos {
        point("camera position", p)?;
        camera.transform.position = p;
    }
    if let Some(t) = aim.target {
        point("camera target", t)?;
        props.target = Some(t);
    }
    if let Some(v) = aim.focal_mm {
        props.focal_mm = range("focal_mm", v, 10.0, 200.0)?;
    }
    if let Some(v) = aim.aperture {
        props.aperture = range("aperture", v, 1.0, 32.0)?;
    }
    Ok(())
}

/// The range a keyed value may take, or `None` when the object has no such property.
fn property_range(object: &SceneObject, property: &str) -> Option<(f64, f64)> {
    let camera = object.camera.is_some();
    let light = object.light.is_some();
    let material = object.material.is_some();
    let position = (-MAX_EXTENT, MAX_EXTENT);
    let rotation = (-1.0e6, 1.0e6);
    Some(match property {
        "pos.x" | "pos.y" | "pos.z" => position,
        "rot.x" | "rot.y" | "rot.z" | "rotation.z" => rotation,
        "scale" | "scale.x" | "scale.y" | "scale.z" => (0.01, 20.0),
        "cam.pos.x" | "cam.pos.y" | "cam.pos.z" | "cam.target.x" | "cam.target.y"
        | "cam.target.z"
            if camera =>
        {
            position
        }
        "cam.focal_mm" if camera => (10.0, 200.0),
        "cam.aperture" if camera => (1.0, 32.0),
        "dolly" if camera => (-1.0, 4.0),
        "light.intensity" | "intensity" if light => (0.0, 10.0),
        "light.kelvin" if light => (1000.0, 12000.0),
        "material.roughness"
        | "material.metallic"
        | "material.opacity"
        | "material.clearcoat"
        | "material.transmission"
            if material =>
        {
            (0.0, 1.0)
        }
        "material.emissive_intensity" if material => (0.0, 100.0),
        _ => return None,
    })
}

fn set_keyframe(
    store: &mut SceneStore,
    track_id: Option<&str>,
    object_id: &str,
    property: &str,
    key: Keyframe,
) -> Result<Applied, CommandError> {
    let object = store
        .object(object_id)
        .ok_or_else(|| CommandError::UnknownObject(object_id.to_string()))?;
    let (min, max) = property_range(object, property)
        .ok_or_else(|| invalid(format!("`{}` has no property `{property}`", object.name)))?;
    range(property, key.value, min, max)?;
    range("frame", key.frame, 0.0, MAX_FRAMES)?;
    let name = object.name.clone();
    let tracks = &store.settings.timeline.tracks;
    let index = match track_id {
        Some(id) => tracks.iter().position(|t| t.id == id),
        None => tracks
            .iter()
            .position(|t| t.object == object_id && t.property == property),
    };
    let id = match (index, track_id) {
        (Some(i), _) => tracks[i].id.clone(),
        (None, Some(id)) => id.to_string(),
        (None, None) => format!("{object_id}:{property}"),
    };
    if let Some(i) = index
        && (tracks[i].object != object_id || tracks[i].property != property)
    {
        return Err(invalid(format!("track `{id}` animates something else")));
    }
    if index.is_none() {
        if id.is_empty() || id.len() > 128 || id.chars().any(char::is_control) {
            return Err(invalid("a track id is 1 to 128 characters"));
        }
        if tracks.len() >= MAX_TRACKS {
            return Err(invalid(format!(
                "a timeline holds at most {MAX_TRACKS} tracks"
            )));
        }
    }
    let previous = index.map(|i| tracks[i].clone());
    let at = index.unwrap_or(tracks.len());
    let tracks = &mut store.settings.timeline.tracks;
    if index.is_none() {
        tracks.push(Track {
            id: id.clone(),
            object: object_id.to_string(),
            property: property.to_string(),
            label: format!("{name}.{property}"),
            keys: Vec::new(),
        });
    }
    let keys = &mut tracks[at].keys;
    match keys
        .iter()
        .position(|k| (k.frame - key.frame).abs() < 1.0e-3)
    {
        Some(existing) => {
            let easing = key.easing.or(keys[existing].easing);
            keys[existing] = Keyframe { easing, ..key };
        }
        None => {
            if keys.len() >= MAX_KEYS {
                return Err(invalid(format!("a track holds at most {MAX_KEYS} keys")));
            }
            let insert = keys
                .iter()
                .position(|k| k.frame > key.frame)
                .unwrap_or(keys.len());
            keys.insert(insert, key);
        }
    }
    Ok(Applied {
        label: format!(
            "Key {name} {property} at frame {}",
            format::num(key.frame, 0)
        ),
        inverse: Command::RestoreTrack {
            track_id: id,
            index: at,
            previous,
        },
    })
}

fn delete_keyframe(
    store: &mut SceneStore,
    track_id: &str,
    frame: f64,
) -> Result<Applied, CommandError> {
    let tracks = &mut store.settings.timeline.tracks;
    let index = tracks
        .iter()
        .position(|t| t.id == track_id)
        .ok_or_else(|| invalid(format!("unknown track `{track_id}`")))?;
    let previous = tracks[index].clone();
    let key = tracks[index]
        .keys
        .iter()
        .position(|k| (k.frame - frame).abs() < 1.0e-3)
        .ok_or_else(|| {
            invalid(format!(
                "track `{track_id}` has no key at frame {}",
                format::num(frame, 0)
            ))
        })?;
    tracks[index].keys.remove(key);
    if tracks[index].keys.is_empty() {
        tracks.remove(index);
    }
    Ok(Applied {
        label: format!(
            "Delete {} key at frame {}",
            previous.label,
            format::num(frame, 0)
        ),
        inverse: Command::RestoreTrack {
            track_id: track_id.to_string(),
            index,
            previous: Some(previous),
        },
    })
}

pub(crate) fn apply(store: &mut SceneStore, command: &Command) -> Result<Applied, CommandError> {
    Ok(match command {
        Command::AddObject {
            id,
            label,
            parent,
            geometry: shape,
            transform,
            material_id,
            visible,
            locked,
        } => {
            free_object(store, id)?;
            if let Some(shape) = shape {
                geometry(shape)?;
            }
            let mut object = blank(id, label.as_deref(), object_kind(shape.as_ref()))?;
            object.parent = match parent {
                Some(parent) => {
                    if store.object(parent).is_none() {
                        return Err(CommandError::UnknownObject(parent.clone()));
                    }
                    Some(parent.clone())
                }
                None => default_parent(store),
            };
            if let Some(patch) = transform {
                check_transform(patch.position, patch.rotation, patch.scale)?;
                let t = &mut object.transform;
                t.position = patch.position.unwrap_or(t.position);
                t.rotation = patch.rotation.unwrap_or(t.rotation);
                t.scale = patch.scale.unwrap_or(t.scale);
            }
            if let Some(material) = material_id {
                if store.material(material).is_none() {
                    return Err(CommandError::UnknownMaterial(material.clone()));
                }
                object.material = Some(material.clone());
            }
            object.geometry = shape.clone();
            object.visible = visible.unwrap_or(true);
            object.locked = locked.unwrap_or(false);
            let name = object.name.clone();
            add(store, object);
            Applied {
                label: format!("Add {name}"),
                inverse: Command::UndoAdd { id: id.clone() },
            }
        }
        Command::DeleteObject { id } => delete(store, id, false)?,
        Command::UndoAdd { id } if store.object(id).is_none() => Applied {
            label: format!("Remove {id}"),
            inverse: Command::UndoAdd { id: id.clone() },
        },
        Command::UndoAdd { id } => delete(store, id, true)?,
        Command::UndoAddMaterial { id } if store.material(id).is_none() => Applied {
            label: format!("Remove material {id}"),
            inverse: Command::UndoAddMaterial { id: id.clone() },
        },
        Command::RestoreObjects {
            objects,
            tracks,
            active_camera,
        } => {
            let mut names = Vec::new();
            for removed in objects {
                check_object(&removed.object)?;
                free_object(store, &removed.object.id)?;
                store.insert_object(removed.index, removed.object.clone());
                names.push(removed.object.name.clone());
            }
            let list = &mut store.settings.timeline.tracks;
            for removed in tracks {
                let at = removed.index.min(list.len());
                list.insert(at, removed.track.clone());
            }
            store.settings.active_camera.clone_from(active_camera);
            let root = objects
                .iter()
                .find(|o| {
                    !objects
                        .iter()
                        .any(|p| Some(&p.object.id) == o.object.parent.as_ref())
                })
                .map(|o| o.object.id.clone())
                .ok_or_else(|| invalid("nothing to restore"))?;
            Applied {
                label: format!("Restore {}", names.join(", ")),
                inverse: Command::UndoAdd { id: root },
            }
        }
        Command::SetGeometry {
            id,
            geometry: shape,
        } => {
            if let Some(shape) = shape {
                geometry(shape)?;
            }
            let target = editable(store, id)?;
            if target.light.is_some() || target.camera.is_some() || target.kind == ObjectKind::Root
            {
                return Err(invalid(format!("`{}` cannot have geometry", target.name)));
            }
            let previous = std::mem::replace(&mut target.geometry, shape.clone());
            if shape.is_some() {
                target.kind = object_kind(shape.as_ref());
            }
            Applied {
                label: format!("Set {} geometry", target.name),
                inverse: Command::SetGeometry {
                    id: id.clone(),
                    geometry: previous,
                },
            }
        }
        Command::AddMaterial { id, label, fields } => {
            valid_id(id)?;
            if store.material(id).is_some() {
                return Err(invalid(format!("a material `{id}` already exists")));
            }
            let count = store.materials().count();
            if count >= MAX_MATERIALS {
                return Err(invalid(format!(
                    "a scene holds at most {MAX_MATERIALS} materials"
                )));
            }
            let mut material = new_material(id, label.as_deref())?;
            set_fields(&mut material, fields)?;
            let name = material.name.clone();
            store.insert_material(count, material);
            Applied {
                label: format!("Add material {name}"),
                inverse: Command::UndoAddMaterial { id: id.clone() },
            }
        }
        Command::UpdateMaterial { id, label, fields } => {
            check_locked_material(store, id)?;
            let index = store
                .material_index(id)
                .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?;
            let target = store
                .material_mut(id)
                .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?;
            let previous = target.clone();
            if let Some(label) = label {
                valid_label(label)?;
                target.name.clone_from(label);
            }
            set_fields(target, fields)?;
            Applied {
                label: format!("Update material {}", target.name),
                inverse: Command::RestoreMaterial {
                    material: previous,
                    index,
                },
            }
        }
        Command::DeleteMaterial { id } | Command::UndoAddMaterial { id } => {
            if let Some(user) = store
                .objects()
                .find(|o| o.material.as_deref() == Some(id.as_str()))
            {
                return Err(invalid(format!("`{}` still uses `{id}`", user.name)));
            }
            let (index, material) = store
                .remove_material(id)
                .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?;
            Applied {
                label: format!("Delete material {}", material.name),
                inverse: Command::RestoreMaterial { material, index },
            }
        }
        Command::RestoreMaterial { material, index } => {
            valid_id(&material.id)?;
            let name = material.name.clone();
            let inverse = match store.material_mut(&material.id) {
                Some(current) => {
                    let previous = std::mem::replace(current, material.clone());
                    Command::RestoreMaterial {
                        material: previous,
                        index: *index,
                    }
                }
                None => {
                    store.insert_material(*index, material.clone());
                    Command::UndoAddMaterial {
                        id: material.id.clone(),
                    }
                }
            };
            Applied {
                label: format!("Restore material {name}"),
                inverse,
            }
        }
        Command::AssignMaterial {
            object_id,
            material_id,
        } => {
            let material = match material_id {
                Some(id) => Some(
                    store
                        .material(id)
                        .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?
                        .name
                        .clone(),
                ),
                None => None,
            };
            let target = editable(store, object_id)?;
            if target.light.is_some() || target.camera.is_some() {
                return Err(invalid(format!("`{}` takes no material", target.name)));
            }
            let previous = std::mem::replace(&mut target.material, material_id.clone());
            let label = match material {
                Some(material) => format!("Assign {material} to {}", target.name),
                None => format!("Clear the material of {}", target.name),
            };
            Applied {
                label,
                inverse: Command::AssignMaterial {
                    object_id: object_id.clone(),
                    material_id: previous,
                },
            }
        }
        Command::AddLight {
            id,
            label,
            kind,
            pos,
            target,
            kelvin,
            color: tint,
            intensity,
            angle,
        } => {
            free_object(store, id)?;
            point("light position", *pos)?;
            if let Some(t) = target {
                point("light target", *t)?;
            }
            let mut object = blank(id, label.as_deref(), ObjectKind::Light)?;
            object.parent = default_parent(store);
            object.transform.position = *pos;
            object.light = Some(LightProps {
                intensity: range("intensity", intensity.unwrap_or(1.0), 0.0, 10.0)?,
                kelvin: range("kelvin", kelvin.unwrap_or(5500.0), 1000.0, 12000.0)?,
                kind: Some(kind.unwrap_or(LightKind::Area)),
                color: tint.as_deref().map(|c| color("color", c)).transpose()?,
                target: Some(target.unwrap_or([0.0; 3])),
                angle: angle.map(|a| range("angle", a, 1.0, 89.0)).transpose()?,
            });
            let name = object.name.clone();
            add(store, object);
            Applied {
                label: format!("Add light {name}"),
                inverse: Command::UndoAdd { id: id.clone() },
            }
        }
        Command::RemoveLight { id } => {
            let target = store
                .object(id)
                .ok_or_else(|| CommandError::UnknownObject(id.clone()))?;
            if target.light.is_none() {
                return Err(invalid(format!("`{id}` is not a light")));
            }
            delete(store, id, false)?
        }
        Command::AddCamera {
            id,
            label,
            pos,
            target,
            focal_mm,
            aperture,
        } => {
            free_object(store, id)?;
            let mut object = blank(id, label.as_deref(), ObjectKind::Camera)?;
            object.parent = default_parent(store);
            object.camera = Some(CameraProps {
                focal_mm: 50.0,
                aperture: 4.0,
                iso: 100.0,
                target: Some([0.0; 3]),
                near: None,
                far: None,
            });
            apply_aim(
                &mut object,
                Aim {
                    pos: Some(*pos),
                    target: *target,
                    focal_mm: *focal_mm,
                    aperture: *aperture,
                },
            )?;
            let name = object.name.clone();
            add(store, object);
            Applied {
                label: format!("Add camera {name}"),
                inverse: Command::UndoAdd { id: id.clone() },
            }
        }
        Command::SetActiveCamera {
            id,
            label,
            pos,
            target,
            focal_mm,
            aperture,
        } => {
            let previous_active = store.settings.active_camera.clone();
            let camera = editable(store, id)?;
            let previous = camera.clone();
            if camera.camera.is_none() {
                return Err(invalid(format!("`{id}` is not a camera")));
            }
            if let Some(label) = label {
                valid_label(label)?;
                camera.name.clone_from(label);
            }
            apply_aim(
                camera,
                Aim {
                    pos: *pos,
                    target: *target,
                    focal_mm: *focal_mm,
                    aperture: *aperture,
                },
            )?;
            let name = camera.name.clone();
            store.settings.active_camera = Some(id.clone());
            Applied {
                label: format!("Look through {name}"),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: previous_active,
                },
            }
        }
        Command::RestoreObject {
            object,
            active_camera,
        } => {
            check_object(object)?;
            let previous_active =
                std::mem::replace(&mut store.settings.active_camera, active_camera.clone());
            let target = store
                .object_mut(&object.id)
                .ok_or_else(|| CommandError::UnknownObject(object.id.clone()))?;
            let previous = std::mem::replace(target, object.clone());
            Applied {
                label: format!("Restore {}", object.name),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: previous_active,
                },
            }
        }
        Command::SetLight {
            id,
            kind,
            target,
            color: tint,
            angle,
        } => {
            if let Some(t) = target {
                point("light target", *t)?;
            }
            let active = store.settings.active_camera.clone();
            let object = editable(store, id)?;
            let previous = object.clone();
            let props = object
                .light
                .as_mut()
                .ok_or_else(|| invalid(format!("`{id}` is not a light")))?;
            if let Some(kind) = kind {
                props.kind = Some(*kind);
            }
            if let Some(t) = target {
                props.target = Some(*t);
            }
            if let Some(c) = tint {
                props.color = if c.is_empty() {
                    None
                } else {
                    Some(color("color", c)?)
                };
            }
            if let Some(a) = angle {
                props.angle = Some(range("angle", *a, 1.0, 89.0)?);
            }
            Applied {
                label: format!("Set {}", object.name),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: active,
                },
            }
        }
        Command::SetEnvironment {
            sky_asset,
            intensity,
            rotation,
            cyclorama_color,
        } => {
            let previous = store.settings.environment.clone();
            let mut next: Environment = previous.clone().unwrap_or_default();
            if let Some(sky) = sky_asset {
                next.sky_asset = if sky.is_empty() {
                    None
                } else {
                    asset_path(sky)?;
                    Some(sky.clone())
                };
            }
            if let Some(v) = intensity {
                next.intensity = range("environment intensity", *v, 0.0, 8.0)?;
            }
            if let Some(v) = rotation {
                next.rotation = range("environment rotation", *v, -3600.0, 3600.0)?;
            }
            if let Some(c) = cyclorama_color {
                next.cyclorama_color = Some(color("cyclorama_color", c)?);
            }
            store.settings.environment = Some(next);
            Applied {
                label: "Set environment".to_string(),
                inverse: Command::RestoreEnvironment {
                    environment: previous,
                },
            }
        }
        Command::RestoreEnvironment { environment } => {
            let previous = std::mem::replace(&mut store.settings.environment, environment.clone());
            Applied {
                label: "Restore environment".to_string(),
                inverse: Command::RestoreEnvironment {
                    environment: previous,
                },
            }
        }
        Command::SetTimeline {
            fps,
            frames,
            looped,
            markers,
        } => {
            let timeline = &mut store.settings.timeline;
            let inverse = Command::RestoreTimeline {
                fps: timeline.fps,
                frames: timeline.frames,
                looped: timeline.looped,
                markers: timeline.markers.clone(),
            };
            if let Some(fps) = fps {
                range("fps", f64::from(*fps), 1.0, 120.0)?;
                timeline.fps = *fps;
            }
            if let Some(frames) = frames {
                range("frames", f64::from(*frames), 1.0, MAX_FRAMES)?;
                timeline.frames = *frames;
            }
            if let Some(looped) = looped {
                timeline.looped = Some(*looped);
            }
            if let Some(markers) = markers {
                if markers.len() > 64 {
                    return Err(invalid("at most 64 markers"));
                }
                for m in markers {
                    range("marker", *m, 0.0, MAX_FRAMES)?;
                }
                timeline.markers.clone_from(markers);
            }
            Applied {
                label: format!(
                    "Set timeline to {} frames at {} fps",
                    timeline.frames, timeline.fps
                ),
                inverse,
            }
        }
        Command::RestoreTimeline {
            fps,
            frames,
            looped,
            markers,
        } => {
            let timeline = &mut store.settings.timeline;
            let inverse = Command::RestoreTimeline {
                fps: timeline.fps,
                frames: timeline.frames,
                looped: timeline.looped,
                markers: timeline.markers.clone(),
            };
            timeline.fps = *fps;
            timeline.frames = *frames;
            timeline.looped = *looped;
            timeline.markers.clone_from(markers);
            Applied {
                label: "Restore timeline".to_string(),
                inverse,
            }
        }
        Command::SetKeyframe {
            track_id,
            object_id,
            property,
            frame,
            value,
            easing,
        } => set_keyframe(
            store,
            track_id.as_deref(),
            object_id,
            property,
            Keyframe {
                frame: *frame,
                value: *value,
                easing: *easing,
            },
        )?,
        Command::DeleteKeyframe { track_id, frame } => delete_keyframe(store, track_id, *frame)?,
        Command::RestoreTrack {
            track_id,
            index,
            previous,
        } => {
            let tracks = &mut store.settings.timeline.tracks;
            let current = tracks.iter().position(|t| t.id == *track_id);
            let replaced = current.map(|i| tracks.remove(i));
            if let Some(track) = previous {
                let at = current.unwrap_or(*index).min(tracks.len());
                tracks.insert(at, track.clone());
            }
            Applied {
                label: "Restore keyframes".to_string(),
                inverse: Command::RestoreTrack {
                    track_id: track_id.clone(),
                    index: current.unwrap_or(*index),
                    previous: replaced,
                },
            }
        }
        _ => return Err(invalid("not a scene command")),
    })
}
