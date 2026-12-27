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
    FilmLight, FilmMaterial, FilmScene, FilmTriangle, extract_film_scene,
};
use motion_sdk_spec::{Color, EnvironmentMap, Geometry, Light, Node, Scene};

/// Anything more transparent than this is left out, as the tracer has no alpha blending.
const OPAQUE_ENOUGH: f32 = 0.5;
/// The raster renderer's weight on ambient lights and on environment irradiance.
const AMBIENT_SCALE: f32 = 0.5;
const ENVIRONMENT_SCALE: f32 = 0.6;

pub struct Lens {
    pub aperture: f32,
    pub focus_distance: Option<f32>,
    pub fog_density: Option<f32>,
}

/// The diffuse fill the raster renderer adds from ambient lights and the environment map.
/// The tracer has neither, so shadows would fall to black without it.
pub struct Fill {
    ambient: Vec3,
    low: Vec3,
    high: Vec3,
    edges: (f32, f32),
}

impl Fill {
    pub fn at(&self, normal: Vec3) -> Vec3 {
        let (from, to) = self.edges;
        let t = ((normal.y - from) / (to - from)).clamp(0.0, 1.0);
        let t = t * t * (3.0 - 2.0 * t);
        self.ambient + self.low.lerp(self.high, t) * ENVIRONMENT_SCALE
    }

    fn of(scene: &Scene) -> Self {
        let ambient = scene
            .lighting
            .all_lights()
            .into_iter()
            .filter_map(|light| match light {
                Light::Ambient { color, intensity } => Some(rgb(color) * intensity),
                _ => None,
            })
            .sum::<Vec3>()
            * AMBIENT_SCALE;
        // The diffuse gradients of the raster renderer's environment maps.
        let (low, high, edges) = match scene.environment.reflections {
            EnvironmentMap::Studio => ([0.10, 0.10, 0.11], [0.55, 0.57, 0.62], (-0.4, 0.8)),
            EnvironmentMap::Sunset => ([0.08, 0.05, 0.06], [0.50, 0.25, 0.30], (-0.15, 0.7)),
            EnvironmentMap::City => ([0.12, 0.12, 0.14], [0.45, 0.52, 0.62], (-0.2, 0.6)),
            EnvironmentMap::Night => ([0.01, 0.01, 0.02], [0.03, 0.035, 0.08], (-0.3, 0.8)),
            EnvironmentMap::None | EnvironmentMap::Sky => ([0.0; 3], [0.0; 3], (0.0, 1.0)),
        };
        Self {
            ambient,
            low: low.into(),
            high: high.into(),
            edges,
        }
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
) -> Result<(FilmScene, Fill), String> {
    let scene = Scene::from_json(json)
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

    let names: Vec<&String> = scene.materials.keys().collect();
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
    Ok((film, Fill::of(&scene)))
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
    };

    fn fixture(edit: impl FnOnce(&mut serde_json::Value)) -> (FilmScene, Fill) {
        let mut json = serde_json::from_str(FIXTURE).unwrap();
        edit(&mut json);
        build(&json.to_string(), 0.0, 64, 36, &SHARP).unwrap()
    }

    fn remove_node(json: &mut serde_json::Value, id: &str) {
        json["nodes"].as_object_mut().unwrap().remove(id).unwrap();
    }

    #[test]
    fn lathed_and_backdrop_models_become_triangles() {
        let (all, _) = fixture(|_| {});
        let (without_bottle, _) = fixture(|json| remove_node(json, "bottle"));
        let (without_backdrop, _) = fixture(|json| remove_node(json, "cyclorama_floor"));
        assert!(without_bottle.triangles.len() < all.triangles.len());
        assert!(without_backdrop.triangles.len() < all.triangles.len());
    }

    #[test]
    fn see_through_objects_are_left_out() {
        let (all, _) = fixture(|_| {});
        let (without_bubble, _) = fixture(|json| remove_node(json, "bubble"));
        assert_eq!(all.triangles.len(), without_bubble.triangles.len());
    }

    #[test]
    fn node_colour_and_unlit_materials_are_honoured() {
        let (film, _) = fixture(|json| {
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
        let (film, _) = fixture(|json| {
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
    fn ambient_and_environment_fill_the_shadows() {
        let (_, fill) = fixture(|_| {});
        let up = fill.at(Vec3::Y);
        assert!(up.x > fill.at(-Vec3::Y).x);
        assert!(fill.at(-Vec3::Y).x > 0.0);
    }

    #[test]
    fn a_model_may_not_name_a_file() {
        let mut json: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
        json["nodes"]["bottle"]["mesh"]["geometry"]["model"]["src"] = "/etc/passwd".into();
        let error = build(&json.to_string(), 0.0, 64, 36, &SHARP).err().unwrap();
        assert!(error.contains("not embedded"), "{error}");
    }
}
