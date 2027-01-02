//! Pure application of one command to a store. Returns the label and inverse.

use crate::command::{
    CameraParam, Command, CommandError, LightParam, MaterialParam, PostParam, RenderParam,
};
use crate::format;
use crate::scene;
use serde_json::{Value, json};
use studio_db::{Modifier, SceneObject, SceneStore, Shading};

pub struct Applied {
    pub label: String,
    pub inverse: Command,
}

/// Metres from the origin, per axis.
const POSITION_LIMIT: f64 = 100.0;
const SCALE_MIN: f64 = 0.01;
const SCALE_MAX: f64 = 20.0;

pub(crate) const NOT_DRAGGABLE: &str = "can’t be dragged on the sample image";

/// A part baked into a pre-rendered sample picture cannot be transformed while the picture is
/// shown, or the data would drift from what is seen. Once the scene holds real geometry, SVG or
/// text the viewport draws it, and everything can move.
pub(crate) fn fixed_on_sample(store: &SceneStore, object: &SceneObject) -> bool {
    object.baked
        && store.settings.render_asset.is_some()
        && store
            .objects()
            .all(|o| o.geometry.is_none() && o.svg.is_none() && o.text.is_none())
}

pub(crate) fn unit(name: &str, v: f64) -> Result<f64, CommandError> {
    range(name, v, 0.0, 1.0)
}

pub(crate) fn range(name: &str, v: f64, min: f64, max: f64) -> Result<f64, CommandError> {
    if v.is_finite() && v >= min && v <= max {
        Ok(v)
    } else {
        Err(CommandError::Invalid(format!(
            "{name} must be between {} and {}",
            format::num(min, 0),
            format::num(max, 0)
        )))
    }
}

fn number(name: &str, v: &Value) -> Result<f64, CommandError> {
    v.as_f64()
        .ok_or_else(|| CommandError::Invalid(format!("{name} expects a number")))
}

fn boolean(name: &str, v: &Value) -> Result<bool, CommandError> {
    v.as_bool()
        .ok_or_else(|| CommandError::Invalid(format!("{name} expects true or false")))
}

pub(crate) fn editable<'a>(
    store: &'a mut SceneStore,
    id: &str,
) -> Result<&'a mut SceneObject, CommandError> {
    let object = store
        .object_mut(id)
        .ok_or_else(|| CommandError::UnknownObject(id.to_string()))?;
    if object.locked {
        return Err(CommandError::Locked(object.name.clone()));
    }
    Ok(object)
}

fn modifier<'a>(object: &'a mut SceneObject, id: &str) -> Result<&'a mut Modifier, CommandError> {
    object
        .modifiers
        .iter_mut()
        .find(|m| m.id == id)
        .ok_or_else(|| CommandError::UnknownModifier(id.to_string()))
}

pub(crate) fn modifier_param(param: &str, value: f64) -> Result<f64, CommandError> {
    match param {
        "pitch_mm" => range(param, value, 0.0, 3.0),
        "depth_mm" => range(param, value, 0.0, 5.0),
        "teeth" => range(param, value.round(), 3.0, 200.0),
        "segments" => range(param, value.round(), 1.0, 12.0),
        "width_mm" => range(param, value, 0.0, 10.0),
        "levels" => range(param, value.round(), 0.0, 5.0),
        "axis" => range(param, value.round(), 0.0, 2.0),
        "count" => range(param, value.round(), 1.0, 400.0),
        "offset_mm" => range(param, value, 0.0, 500.0),
        _ => Err(CommandError::Invalid(format!(
            "unknown modifier parameter `{param}`"
        ))),
    }
}

fn param_name<T: serde::Serialize>(param: T) -> String {
    match serde_json::to_value(param) {
        Ok(Value::String(s)) => s,
        _ => String::new(),
    }
}

pub(crate) fn check_transform(
    position: Option<[f64; 3]>,
    rotation: Option<[f64; 3]>,
    scale: Option<[f64; 3]>,
) -> Result<(), CommandError> {
    for v in position.iter().flatten() {
        range("position", *v, -POSITION_LIMIT, POSITION_LIMIT)?;
    }
    if rotation
        .iter()
        .flatten()
        .any(|v| !v.is_finite() || v.abs() > 1.0e6)
    {
        return Err(CommandError::Invalid("rotation is out of range".into()));
    }
    for v in scale.iter().flatten() {
        range("scale", *v, SCALE_MIN, SCALE_MAX)?;
    }
    Ok(())
}

pub fn apply(store: &mut SceneStore, command: &Command) -> Result<Applied, CommandError> {
    Ok(match command {
        Command::SetMaterialParam {
            material,
            param,
            value,
        } => {
            let holder = store
                .objects()
                .find(|o| o.locked && o.material.as_deref() == Some(material.as_str()))
                .map(|o| o.name.clone());
            if let (Some(object), Some(found)) = (holder, store.material(material)) {
                return Err(CommandError::LockedMaterial {
                    object,
                    material: found.name.clone(),
                });
            }
            let target = store
                .material_mut(material)
                .ok_or_else(|| CommandError::UnknownMaterial(material.clone()))?;
            let name = param_name(*param);
            let previous = match param {
                MaterialParam::Roughness => {
                    let old = json!(target.roughness);
                    target.roughness = unit(&name, number(&name, value)?)?;
                    old
                }
                MaterialParam::Metallic => {
                    let old = json!(target.metallic);
                    target.metallic = unit(&name, number(&name, value)?)?;
                    old
                }
                MaterialParam::Anisotropy => {
                    let old = json!(target.anisotropy);
                    target.anisotropy = unit(&name, number(&name, value)?)?;
                    old
                }
                MaterialParam::Bump => {
                    let old = json!(target.bump);
                    target.bump = match value {
                        Value::Null => None,
                        v => Some(unit(&name, number(&name, v)?)?),
                    };
                    old
                }
                MaterialParam::BaseColor => {
                    let color = value
                        .as_str()
                        .filter(|c| {
                            c.len() == 7
                                && c.starts_with('#')
                                && c[1..].chars().all(|ch| ch.is_ascii_hexdigit())
                        })
                        .ok_or_else(|| {
                            CommandError::Invalid("base_color expects #rrggbb".to_string())
                        })?;
                    let old = json!(target.base_color);
                    target.base_color = color.to_ascii_lowercase();
                    old
                }
            };
            Applied {
                label: format!("Set {} {} → {}", target.name, name, format::value(value)),
                inverse: Command::SetMaterialParam {
                    material: material.clone(),
                    param: *param,
                    value: previous,
                },
            }
        }
        Command::SetTransform {
            object,
            position,
            rotation,
            scale,
        } => {
            let target = editable(store, object)?;
            let old = target.transform;
            check_transform(*position, *rotation, *scale)?;
            if let Some(s) = scale {
                target.transform.scale = *s;
            }
            if let Some(p) = position {
                target.transform.position = *p;
            }
            if let Some(r) = rotation {
                target.transform.rotation = *r;
            }
            Applied {
                label: format!("Transform {}", target.name),
                inverse: Command::SetTransform {
                    object: object.clone(),
                    position: position.map(|_| old.position),
                    rotation: rotation.map(|_| old.rotation),
                    scale: scale.map(|_| old.scale),
                },
            }
        }
        Command::MoveLight { light, position } => {
            let target = editable(store, light)?;
            if target.light.is_none() {
                return Err(CommandError::Invalid(format!("`{light}` is not a light")));
            }
            for v in position {
                range("light position", *v, -100.0, 100.0)?;
            }
            let old = target.transform.position;
            target.transform.position = *position;
            Applied {
                label: format!("Move {} → {}", target.name, format::vec3(*position, 0)),
                inverse: Command::MoveLight {
                    light: light.clone(),
                    position: old,
                },
            }
        }
        Command::SetLightParam {
            light,
            param,
            value,
        } => {
            let target = editable(store, light)?;
            let name = target.name.clone();
            let props = target
                .light
                .as_mut()
                .ok_or_else(|| CommandError::Invalid(format!("`{light}` is not a light")))?;
            let old = match param {
                LightParam::Intensity => {
                    let old = props.intensity;
                    props.intensity = range("intensity", *value, 0.0, 10.0)?;
                    old
                }
                LightParam::Kelvin => {
                    let old = props.kelvin;
                    props.kelvin = range("kelvin", *value, 1000.0, 12000.0)?;
                    old
                }
            };
            Applied {
                label: format!(
                    "Set {name} {} → {}",
                    param_name(*param),
                    format::num(*value, 0)
                ),
                inverse: Command::SetLightParam {
                    light: light.clone(),
                    param: *param,
                    value: old,
                },
            }
        }
        Command::SetCameraParam {
            camera,
            param,
            value,
        } => {
            let target = editable(store, camera)?;
            let name = target.name.clone();
            let props = target
                .camera
                .as_mut()
                .ok_or_else(|| CommandError::Invalid(format!("`{camera}` is not a camera")))?;
            let old = match param {
                CameraParam::FocalMm => {
                    let old = props.focal_mm;
                    props.focal_mm = range("focal_mm", *value, 10.0, 200.0)?;
                    old
                }
                CameraParam::Aperture => {
                    let old = props.aperture;
                    props.aperture = range("aperture", *value, 1.0, 32.0)?;
                    old
                }
                CameraParam::Iso => {
                    let old = props.iso;
                    props.iso = range("iso", *value, 50.0, 12800.0)?;
                    old
                }
                CameraParam::OrthoHeight => {
                    let old = props.ortho_height.unwrap_or(4.0);
                    props.ortho_height = Some(range("ortho_height", *value, 0.001, 200.0)?);
                    old
                }
            };
            Applied {
                label: format!(
                    "Set {name} {} → {}",
                    param_name(*param),
                    format::num(*value, 0)
                ),
                inverse: Command::SetCameraParam {
                    camera: camera.clone(),
                    param: *param,
                    value: old,
                },
            }
        }
        Command::AddModifier { object, kind } => {
            let target = editable(store, object)?;
            if target.modifiers.iter().any(|m| m.id == kind.id()) {
                return Err(CommandError::Invalid(format!(
                    "{} already has a {} modifier",
                    target.name,
                    kind.label()
                )));
            }
            target.modifiers.push(Modifier {
                id: kind.id().to_string(),
                kind: *kind,
                label: kind.label().to_string(),
                enabled: true,
                params: kind.default_params(),
            });
            Applied {
                label: format!("Add {} to {}", kind.label(), target.name),
                inverse: Command::RemoveModifier {
                    object: object.clone(),
                    modifier: kind.id().to_string(),
                },
            }
        }
        Command::RemoveModifier {
            object,
            modifier: id,
        } => {
            let target = editable(store, object)?;
            let index = target
                .modifiers
                .iter()
                .position(|m| m.id == *id)
                .ok_or_else(|| CommandError::UnknownModifier(id.clone()))?;
            let removed = target.modifiers.remove(index);
            Applied {
                label: format!("Remove {} from {}", removed.label, target.name),
                inverse: Command::RestoreModifier {
                    object: object.clone(),
                    modifier: removed,
                    index,
                },
            }
        }
        Command::RestoreModifier {
            object,
            modifier: restored,
            index,
        } => {
            let target = editable(store, object)?;
            if target.modifiers.iter().any(|m| m.id == restored.id) {
                return Err(CommandError::Invalid("modifier already exists".to_string()));
            }
            for (param, value) in &restored.params {
                modifier_param(param, *value)?;
            }
            let index = (*index).min(target.modifiers.len());
            target.modifiers.insert(index, restored.clone());
            Applied {
                label: format!("Restore {} on {}", restored.label, target.name),
                inverse: Command::RemoveModifier {
                    object: object.clone(),
                    modifier: restored.id.clone(),
                },
            }
        }
        Command::SetModifierParam {
            object,
            modifier: id,
            param,
            value,
        } => {
            let checked = modifier_param(param, *value)?;
            let target = modifier(editable(store, object)?, id)?;
            let slot = target.params.get_mut(param).ok_or_else(|| {
                CommandError::Invalid(format!("{} has no parameter `{param}`", target.label))
            })?;
            let old = *slot;
            *slot = checked;
            Applied {
                label: format!("Set {} {param} → {}", target.label, format::num(checked, 0)),
                inverse: Command::SetModifierParam {
                    object: object.clone(),
                    modifier: id.clone(),
                    param: param.clone(),
                    value: old,
                },
            }
        }
        Command::SetModifierEnabled {
            object,
            modifier: id,
            enabled,
        } => {
            let target = editable(store, object)?;
            let name = target.name.clone();
            let found = modifier(target, id)?;
            let old = found.enabled;
            found.enabled = *enabled;
            let verb = if *enabled { "Enable" } else { "Disable" };
            Applied {
                label: format!("{verb} {} on {name}", found.label),
                inverse: Command::SetModifierEnabled {
                    object: object.clone(),
                    modifier: id.clone(),
                    enabled: old,
                },
            }
        }
        Command::SetVisibility { object, visible } => {
            let target = store
                .object_mut(object)
                .ok_or_else(|| CommandError::UnknownObject(object.clone()))?;
            let old = target.visible;
            target.visible = *visible;
            let verb = if *visible { "Show" } else { "Hide" };
            Applied {
                label: format!("{verb} {}", target.name),
                inverse: Command::SetVisibility {
                    object: object.clone(),
                    visible: old,
                },
            }
        }
        Command::SetLocked { object, locked } => {
            let target = store
                .object_mut(object)
                .ok_or_else(|| CommandError::UnknownObject(object.clone()))?;
            let old = target.locked;
            target.locked = *locked;
            let verb = if *locked { "Lock" } else { "Unlock" };
            Applied {
                label: format!("{verb} {}", target.name),
                inverse: Command::SetLocked {
                    object: object.clone(),
                    locked: old,
                },
            }
        }
        Command::SetPostParam { param, value } => {
            let post = &mut store.settings.post;
            let name = param_name(*param);
            let old = match param {
                PostParam::Ao => {
                    let old = json!(post.ao);
                    post.ao = match value {
                        Value::Null => None,
                        v => Some(unit(&name, number(&name, v)?)?),
                    };
                    old
                }
                PostParam::AoEnabled => {
                    let old = json!(post.ao_enabled);
                    post.ao_enabled = boolean(&name, value)?;
                    old
                }
                PostParam::ExposureEv => {
                    let old = json!(post.exposure_ev);
                    post.exposure_ev = range(&name, number(&name, value)?, -4.0, 4.0)?;
                    old
                }
            };
            Applied {
                label: format!("Set post {name} → {}", format::value(value)),
                inverse: Command::SetPostParam {
                    param: *param,
                    value: old,
                },
            }
        }
        Command::SetRenderParam { param, value } => {
            let render = &mut store.settings.render;
            let name = param_name(*param);
            let old = match param {
                RenderParam::Shading => {
                    let old = json!(render.shading);
                    render.shading =
                        serde_json::from_value::<Shading>(value.clone()).map_err(|_| {
                            CommandError::Invalid("shading is solid, lit or path_trace".into())
                        })?;
                    old
                }
                RenderParam::PathTracer => {
                    let old = json!(render.path_tracer);
                    render.path_tracer = boolean(&name, value)?;
                    old
                }
                RenderParam::Bounces => {
                    let old = json!(render.bounces);
                    render.bounces = range(&name, number(&name, value)?, 1.0, 16.0)? as u32;
                    old
                }
                RenderParam::MaxSpp => {
                    let old = json!(render.max_spp);
                    render.max_spp = range(&name, number(&name, value)?, 16.0, 4096.0)? as u32;
                    old
                }
            };
            let shown = match param {
                RenderParam::Shading => format::shading(render.shading).to_string(),
                _ => format::value(value),
            };
            Applied {
                label: format!("Set render {name} → {shown}"),
                inverse: Command::SetRenderParam {
                    param: *param,
                    value: old,
                },
            }
        }
        Command::AddObject { .. }
        | Command::DeleteObject { .. }
        | Command::UndoAdd { .. }
        | Command::UndoAddMaterial { .. }
        | Command::RestoreObjects { .. }
        | Command::SetGeometry { .. }
        | Command::SetSvg { .. }
        | Command::SetText { .. }
        | Command::SetNode2d { .. }
        | Command::SetShots { .. }
        | Command::SetComponents { .. }
        | Command::AddMaterial { .. }
        | Command::UpdateMaterial { .. }
        | Command::DeleteMaterial { .. }
        | Command::RestoreMaterial { .. }
        | Command::AssignMaterial { .. }
        | Command::AddLight { .. }
        | Command::RemoveLight { .. }
        | Command::AddCamera { .. }
        | Command::SetActiveCamera { .. }
        | Command::RestoreObject { .. }
        | Command::SetLight { .. }
        | Command::SetEnvironment { .. }
        | Command::RestoreEnvironment { .. }
        | Command::SetTimeline { .. }
        | Command::RestoreTimeline { .. }
        | Command::SetKeyframe { .. }
        | Command::DeleteKeyframe { .. }
        | Command::RestoreTrack { .. } => scene::apply(store, command)?,
        Command::SelectNode { .. }
        | Command::UpdateSceneScript { .. }
        | Command::RevertTurn { .. }
        | Command::CreateBranch { .. }
        | Command::SwitchBranch { .. } => {
            return Err(CommandError::Invalid(
                "command is handled by the engine".to_string(),
            ));
        }
    })
}
