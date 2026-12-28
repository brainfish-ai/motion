//! Turns a compiled Motion Studio scene into the tracer's triangles, materials and lights.
//!
//! The SDK's own extraction leaves out `model` geometry (lathed bodies, backdrops and planes),
//! ignores opacity and node colour, and scales lights differently from the raster renderer, so
//! those parts are done here.

use std::collections::HashMap;
use std::path::Path;

use glam::{Mat3, Mat4, Vec3};
use motion_sdk_render::core::Evaluator;
use motion_sdk_render::geometry::{self, MeshData};
use motion_sdk_render::linear;
use motion_sdk_render::model::Model;
use motion_sdk_render::path_trace_scene::{
    FilmLight, FilmMaterial, FilmPuff, FilmScene, FilmSurfaceKind, FilmTriangle, FilmUnderwater,
    extract_film_scene,
};
use motion_sdk_spec::{Color, Geometry, Light, Node, Scene};
use serde::Deserialize;

/// Anything more transparent than this is left out, as the tracer has no alpha blending.
const OPAQUE_ENOUGH: f32 = 0.5;

pub struct Lens {
    pub aperture: f32,
    pub focus_distance: Option<f32>,
    pub fog_density: Option<f32>,
    pub time: f32,
}

#[derive(Debug, Default, Deserialize)]
struct FilmMaterialExtra {
    surface_kind: Option<String>,
    pattern_scale: Option<f32>,
    bump_strength: Option<f32>,
    waterline_y: Option<f32>,
    brushed: Option<f32>,
    weathering: Option<f32>,
    absorption: Option<[f32; 3]>,
}

#[derive(Debug, Default, Deserialize)]
struct FilmPuffExtra {
    center: [f32; 3],
    radii: [f32; 3],
    color: [f32; 3],
    density: f32,
    #[serde(default = "default_anisotropy")]
    anisotropy: f32,
    #[serde(default)]
    emission: [f32; 3],
    #[serde(default = "default_noise")]
    noise: f32,
    #[serde(default = "default_noise_scale")]
    noise_scale: f32,
    #[serde(default = "default_falloff")]
    falloff: f32,
}

fn default_anisotropy() -> f32 {
    0.62
}
fn default_noise() -> f32 {
    0.75
}
fn default_noise_scale() -> f32 {
    1.4
}
fn default_falloff() -> f32 {
    1.8
}

#[derive(Debug, Default, Deserialize)]
struct FilmUnderwaterExtra {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    water_y: f32,
    water_abs: Option<[f32; 3]>,
    scatter_color: Option<[f32; 3]>,
    scatter_density: Option<f32>,
    caustic_strength: Option<f32>,
    caustic_scale: Option<f32>,
    ior: Option<f32>,
}

struct FilmExtras {
    materials: HashMap<String, FilmMaterialExtra>,
    puffs: Vec<FilmPuffExtra>,
    underwater: Option<FilmUnderwaterExtra>,
}

fn parse_surface_kind(name: &str) -> Option<FilmSurfaceKind> {
    match name {
        "standard" => Some(FilmSurfaceKind::Standard),
        "rock" | "gravel" | "stucco" => Some(FilmSurfaceKind::Rock),
        "sand" => Some(FilmSurfaceKind::Sand),
        "wet_beach" => Some(FilmSurfaceKind::WetBeach),
        "metal" | "brushed_metal" | "gold" | "chrome" => Some(FilmSurfaceKind::Metal),
        "ceramic" => Some(FilmSurfaceKind::Ceramic),
        "panel" | "weathered_paint" => Some(FilmSurfaceKind::Panel),
        "coral" => Some(FilmSurfaceKind::Coral),
        "kelp" => Some(FilmSurfaceKind::Kelp),
        "water" => Some(FilmSurfaceKind::Water),
        _ => None,
    }
}

fn strip_film_extras(json: &str) -> Result<(String, FilmExtras), String> {
    let mut root: serde_json::Value =
        serde_json::from_str(json).map_err(|error| error.to_string())?;
    let mut materials = HashMap::new();
    let mut puffs = Vec::new();
    let mut underwater = None;

    if let Some(mats) = root.get_mut("materials").and_then(|v| v.as_object_mut()) {
        for (name, mat) in mats.iter_mut() {
            let Some(obj) = mat.as_object_mut() else {
                continue;
            };
            let mut extra = FilmMaterialExtra::default();
            let mut found = false;
            if let Some(film_val) = obj.remove("film") {
                if let Ok(parsed) = serde_json::from_value::<FilmMaterialExtra>(film_val) {
                    extra = parsed;
                    found = true;
                }
            }
            if let Some(preset_str) = obj
                .get("preset")
                .and_then(|v| v.as_str())
                .map(str::to_string)
            {
                if extra.surface_kind.is_none() && parse_surface_kind(&preset_str).is_some() {
                    extra.surface_kind = Some(preset_str.clone());
                    found = true;
                }
                // Remove presets not yet present in motion-sdk-spec so Scene::from_json succeeds.
                if !matches!(
                    preset_str.as_str(),
                    "matte_clay"
                        | "glossy_plastic"
                        | "chrome"
                        | "brushed_metal"
                        | "gold"
                        | "glass"
                        | "frosted_glass"
                        | "ceramic"
                        | "velvet"
                        | "neon"
                        | "weathered_paint"
                        | "rock"
                        | "gravel"
                        | "stucco"
                ) {
                    obj.remove("preset");
                }
            }
            if found {
                materials.insert(name.clone(), extra);
            }
        }
    }

    if let Some(env) = root.get_mut("environment").and_then(|v| v.as_object_mut()) {
        if let Some(puffs_val) = env.remove("puffs") {
            puffs = serde_json::from_value::<Vec<FilmPuffExtra>>(puffs_val)
                .map_err(|error| format!("invalid environment.puffs: {error}"))?;
        }
        if let Some(uw_val) = env.remove("underwater") {
            underwater = Some(
                serde_json::from_value::<FilmUnderwaterExtra>(uw_val)
                    .map_err(|error| format!("invalid environment.underwater: {error}"))?,
            );
        }
    }

    let cleaned = serde_json::to_string(&root).map_err(|error| error.to_string())?;
    Ok((
        cleaned,
        FilmExtras {
            materials,
            puffs,
            underwater,
        },
    ))
}

fn apply_material_extra(mat: &mut FilmMaterial, extra: &FilmMaterialExtra) {
    if let Some(kind_name) = extra.surface_kind.as_deref() {
        if let Some(kind) = parse_surface_kind(kind_name) {
            mat.surface_kind = kind;
            // Sensible defaults when a caller assigns a surface kind without explicit bump/scale.
            if mat.bump_strength == 0.0 {
                mat.bump_strength = match kind {
                    FilmSurfaceKind::Rock => 0.78,
                    FilmSurfaceKind::Sand => 0.42,
                    FilmSurfaceKind::WetBeach => 0.36,
                    FilmSurfaceKind::Metal => 0.28,
                    FilmSurfaceKind::Ceramic => 0.18,
                    FilmSurfaceKind::Panel => 0.32,
                    FilmSurfaceKind::Coral => 0.65,
                    FilmSurfaceKind::Kelp => 0.28,
                    FilmSurfaceKind::Water => 0.22,
                    FilmSurfaceKind::Standard => 0.0,
                };
            }
            if kind == FilmSurfaceKind::Metal && mat.brushed == 0.0 {
                mat.brushed = 0.65;
            }
            if kind == FilmSurfaceKind::WetBeach || kind == FilmSurfaceKind::Rock {
                mat.weathering = mat.weathering.max(0.5);
            }
        }
    }
    if let Some(s) = extra.pattern_scale {
        mat.pattern_scale = s.max(0.05);
    }
    if let Some(b) = extra.bump_strength {
        mat.bump_strength = b.clamp(0.0, 4.0);
    }
    if let Some(wy) = extra.waterline_y {
        mat.waterline_y = wy;
    }
    if let Some(br) = extra.brushed {
        mat.brushed = br.clamp(0.0, 1.0);
    }
    if let Some(w) = extra.weathering {
        mat.weathering = w.clamp(0.0, 1.0);
    }
    if let Some(abs) = extra.absorption {
        mat.absorption = abs;
    }
}

fn rgb(color: Color) -> Vec3 {
    let [r, g, b, _] = linear(color);
    Vec3::new(r, g, b)
}

pub fn build(
    json: &str,
    time: f64,
    width: u32,
    height: u32,
    lens: &Lens,
) -> Result<FilmScene, String> {
    let (cleaned, extras) = strip_film_extras(json)?;
    let scene = Scene::from_json(&cleaned)
        .map_err(|error| error.to_string())?
        .expanded()
        .into_owned();
    let mut eval = Evaluator::new(&scene);
    let state = eval.evaluate(time);

    // Instanced meshes stay with the SDK; every other mesh is built below.
    let mut rest = scene.clone();
    for node in rest.nodes.values_mut() {
        node.mesh.take_if(|mesh| mesh.instances.is_none());
    }
    let mut film = extract_film_scene(
        &eval,
        &state,
        &rest,
        width,
        height,
        lens.aperture,
        lens.focus_distance,
        true,
        lens.fog_density,
    );
    film.time = lens.time;

    let names: Vec<&String> = scene.materials.keys().collect();
    for (idx, name) in names.iter().enumerate() {
        if let (Some(mat), Some(extra)) = (film.materials.get_mut(idx), extras.materials.get(*name))
        {
            apply_material_extra(mat, extra);
        }
    }

    film.puffs = extras
        .puffs
        .into_iter()
        .map(|p| FilmPuff {
            center: p.center,
            radii: p.radii,
            color: p.color,
            density: p.density.max(0.0),
            anisotropy: p.anisotropy.clamp(-0.9, 0.95),
            emission: p.emission,
            noise: p.noise.clamp(0.0, 2.0),
            noise_scale: p.noise_scale.max(0.05),
            falloff: p.falloff.max(0.25),
        })
        .collect();

    if let Some(uw) = extras.underwater {
        let def = FilmUnderwater::default();
        film.underwater = FilmUnderwater {
            enabled: uw.enabled,
            water_y: uw.water_y,
            water_abs: uw.water_abs.unwrap_or(def.water_abs),
            scatter_color: uw.scatter_color.unwrap_or(def.scatter_color),
            scatter_density: uw.scatter_density.unwrap_or(def.scatter_density).max(0.0),
            caustic_strength: uw.caustic_strength.unwrap_or(def.caustic_strength).max(0.0),
            caustic_scale: uw.caustic_scale.unwrap_or(def.caustic_scale).max(0.05),
            ior: uw.ior.unwrap_or(def.ior).clamp(1.0, 2.0),
        };
    }

    if film.fog.density > 0.0 {
        film.fog.enabled = true;
    }

    let mut models = HashMap::new();
    let mut variants = HashMap::new();
    for (index, id) in eval.graph().ids.iter().enumerate() {
        let Some(node) = scene.nodes.get(id) else {
            continue;
        };
        let Some(mesh) = node.mesh.as_ref().filter(|m| m.instances.is_none()) else {
            continue;
        };
        let spec = mesh.material.as_ref().and_then(|n| scene.materials.get(n));
        if !state.world_visible[index]
            || state.world_opacity[index] < OPAQUE_ENOUGH
            || spec.and_then(|m| m.opacity).unwrap_or(1.0) < OPAQUE_ENOUGH
        {
            continue;
        }

        let named = mesh
            .material
            .as_ref()
            .and_then(|n| names.iter().position(|m| *m == n));
        let material = match named {
            Some(at) if node.color.is_none() && spec.and_then(|m| m.unlit) != Some(true) => at,
            _ => *variants
                .entry((named, color_key(node), mesh.material.clone()))
                .or_insert_with(|| {
                    let mut material = named.map(|at| film.materials[at]).unwrap_or_default();
                    if let Some(color) = node.color {
                        material.base_color = rgb(color).into();
                    }
                    if spec.and_then(|m| m.unlit) == Some(true) {
                        material = unlit(material);
                    }
                    film.materials.push(material);
                    film.materials.len() - 1
                }),
        };

        let data = match &mesh.geometry {
            Geometry::Model(model) => {
                if !models.contains_key(&model.src) {
                    // The scene comes from the web view, so it may not name files to read.
                    if !model.src.starts_with("data:") {
                        return Err(format!("model '{id}' is not embedded in the scene"));
                    }
                    models.insert(model.src.clone(), Model::read(&model.src, Path::new("."))?);
                }
                models[&model.src].select(model.mesh.as_deref(), model.fit)
            }
            shape => geometry::build(shape),
        };
        push_triangles(
            &data,
            state.world[index],
            material as u32,
            &mut film.triangles,
        );
    }

    match_raster_light(&mut film.lights, &scene);
    Ok(film)
}

fn color_key(node: &Node) -> Option<[u32; 3]> {
    node.color.map(|c| rgb(c).to_array().map(f32::to_bits))
}

/// An unlit surface shows its colour as it is, so here it only emits.
fn unlit(material: FilmMaterial) -> FilmMaterial {
    FilmMaterial {
        emissive: material.base_color,
        base_color: [0.0; 3],
        specular: 0.0,
        roughness: 1.0,
        metallic: 0.0,
        ..material
    }
}

/// Rescales the tracer's lights so they land like the raster renderer's: intensity 1 for a
/// sun, and `1 / (1 + 0.08 d²)` falloff for lamps, matched at the subject's distance.
fn match_raster_light(lights: &mut [FilmLight], scene: &Scene) {
    let subject = Vec3::from(scene.camera.target);
    let authored = scene
        .lighting
        .all_lights()
        .into_iter()
        .filter(|l| !matches!(l, Light::Ambient { .. } | Light::Hemisphere { .. }));
    for (light, source) in lights.iter_mut().zip(authored) {
        let at = |distance: f32, sdk_scale: f32| {
            let d2 = distance.max(0.25).powi(2);
            d2 / (1.0 + 0.08 * d2) / sdk_scale
        };
        let scale = match source {
            Light::Directional { .. } => 1.0 / 2.4,
            Light::Point { .. } => at(Vec3::from(light.pos_or_dir).distance(subject), 6.0),
            Light::Spot {
                position, target, ..
            } => at(Vec3::from(position).distance(Vec3::from(target)), 8.0),
            Light::Ambient { .. } | Light::Hemisphere { .. } => 1.0,
        };
        light.color = light.color.map(|c| c * scale);
    }
}

fn push_triangles(mesh: &MeshData, world: Mat4, material_index: u32, out: &mut Vec<FilmTriangle>) {
    let linear = Mat3::from_mat4(world);
    let normals = if linear.determinant().abs() > 1e-8 {
        linear.inverse().transpose()
    } else {
        Mat3::IDENTITY
    };
    for face in mesh.indices.as_chunks::<3>().0 {
        let [a, b, c] = face.map(|i| mesh.vertices[i as usize]);
        let [v0, v1, v2] = [a, b, c].map(|v| world.transform_point3(v.position.into()));
        let flat = (v1 - v0).cross(v2 - v0).normalize_or_zero();
        if flat == Vec3::ZERO {
            continue;
        }
        let [n0, n1, n2] = [a, b, c].map(|v| {
            (normals * Vec3::from(v.normal))
                .try_normalize()
                .unwrap_or(flat)
        });
        out.push(FilmTriangle {
            v0,
            v1,
            v2,
            n0,
            n1,
            n2,
            uv0: a.uv,
            uv1: b.uv,
            uv2: c.uv,
            material_index,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Written by `src/viewport3d/film.test.ts` from a real compiled scene.
    const FIXTURE: &str = include_str!("../tests/fixtures/scene.json");
    const SHARP: Lens = Lens {
        aperture: 0.0,
        focus_distance: None,
        fog_density: None,
        time: 0.0,
    };

    fn fixture(edit: impl FnOnce(&mut serde_json::Value)) -> FilmScene {
        let mut json = serde_json::from_str(FIXTURE).unwrap();
        edit(&mut json);
        build(&json.to_string(), 0.0, 64, 36, &SHARP).unwrap()
    }

    fn remove_node(json: &mut serde_json::Value, id: &str) {
        json["nodes"].as_object_mut().unwrap().remove(id).unwrap();
    }

    #[test]
    fn lathed_and_backdrop_models_become_triangles() {
        let all = fixture(|_| {});
        let without_bottle = fixture(|json| remove_node(json, "bottle"));
        let without_backdrop = fixture(|json| remove_node(json, "cyclorama_floor"));
        assert!(without_bottle.triangles.len() < all.triangles.len());
        assert!(without_backdrop.triangles.len() < all.triangles.len());
    }

    #[test]
    fn see_through_objects_are_left_out() {
        let all = fixture(|_| {});
        let without_bubble = fixture(|json| remove_node(json, "bubble"));
        assert_eq!(all.triangles.len(), without_bubble.triangles.len());
    }

    #[test]
    fn node_colour_and_unlit_materials_are_honoured() {
        let film = fixture(|json| {
            json["nodes"]["bottle"]["color"] = "#ff0000".into();
            json["materials"]["m_cyclorama__open"]["unlit"] = true.into();
        });
        assert!(
            film.materials
                .iter()
                .any(|m| m.base_color == [1.0, 0.0, 0.0])
        );
        assert!(
            film.materials
                .iter()
                .any(|m| m.base_color == [0.0; 3] && m.emissive != [0.0; 3])
        );
    }

    #[test]
    fn a_sun_keeps_the_raster_intensity() {
        let film = fixture(|json| {
            json["lighting"]["lights"] = serde_json::json!({
                "sun": { "directional": { "color": "#ffffff", "intensity": 2.0, "direction": [0, -1, 0] } }
            });
        });
        // The SDK multiplies suns by 2.4, which the rescale takes back out.
        assert!(
            (film.lights[0].color[0] - 2.0).abs() < 0.01,
            "{:?}",
            film.lights[0]
        );
    }

    #[test]
    fn film_extras_configure_surface_kind_puffs_and_underwater() {
        let film = fixture(|json| {
            json["materials"]["m_brass"]["film"] = serde_json::json!({
                "surface_kind": "wet_beach",
                "pattern_scale": 1.8,
                "bump_strength": 0.4,
                "waterline_y": -0.14
            });
            json["environment"]["puffs"] = serde_json::json!([
                {
                    "center": [0.0, 1.0, 0.0],
                    "radii": [0.5, 0.8, 0.5],
                    "color": [0.9, 0.7, 0.5],
                    "density": 0.8,
                    "emission": [1.5, 0.8, 0.2]
                }
            ]);
            json["environment"]["underwater"] = serde_json::json!({
                "enabled": true,
                "water_y": 2.8,
                "water_abs": [0.42, 0.11, 0.05]
            });
        });
        assert!(film.materials.iter().any(|m| {
            m.surface_kind == FilmSurfaceKind::WetBeach
                && (m.pattern_scale - 1.8).abs() < 1e-4
                && (m.waterline_y - (-0.14)).abs() < 1e-4
        }));
        assert_eq!(film.puffs.len(), 1);
        assert!(film.underwater.enabled);
        assert!((film.underwater.water_y - 2.8).abs() < 1e-4);
    }

    #[test]
    fn a_model_may_not_name_a_file() {
        let mut json: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
        json["nodes"]["bottle"]["mesh"]["geometry"]["model"]["src"] = "/etc/passwd".into();
        let error = build(&json.to_string(), 0.0, 64, 36, &SHARP).err().unwrap();
        assert!(error.contains("not embedded"), "{error}");
    }
}
