#![cfg(feature = "path-trace-cpu")]

//! Scene data extraction for path tracing.
//!
//! Converts the evaluated scene graph into triangle soup with materials
//! for the path tracers (the compute pass and [`crate::path_trace_cpu`]).

use glam::{Mat4, Vec3};
use motion_sdk_core::{Evaluator, FrameState};
use motion_sdk_spec::{Geometry, Scene};

use crate::bvh::Triangle;
use crate::geometry;

/// Extract triangle primitives from the evaluated scene for path tracing.
pub fn extract_triangles(
    eval: &Evaluator,
    state: &FrameState,
    scene: &Scene,
    material_names: &[String],
) -> Vec<Triangle> {
    let mut triangles = Vec::new();
    let mut copies = Vec::new();
    let graph = eval.graph();

    for (node, id) in graph.ids.iter().enumerate() {
        let Some(node_spec) = scene.nodes.get(id) else {
            continue;
        };

        let Some(mesh_spec) = &node_spec.mesh else {
            continue;
        };
        if !state.world_visible.get(node).copied().unwrap_or(true) {
            continue;
        }

        // Use node index for world matrix
        let world = state.world[node];

        // Map material name to index
        let mat_idx = if let Some(mat_name) = &mesh_spec.material {
            material_names
                .iter()
                .position(|n| n == mat_name)
                .map(|i| i as u32)
                .unwrap_or_else(|| {
                    eprintln!(
                        "Warning: node '{}' references unknown material '{}', using default",
                        id, mat_name
                    );
                    0
                })
        } else {
            0
        };

        let mesh_data = geometry::build(&mesh_spec.geometry);
        let Some(inst) = &mesh_spec.instances else {
            extract_geometry_triangles(&mesh_data, world, mat_idx, &mut triangles);
            continue;
        };
        let terrain = |id: &str| match scene.nodes.get(id)?.mesh.as_ref()?.geometry {
            Geometry::Terrain(ref t) => Some(t),
            _ => None,
        };
        inst.expand_with(scene.seed, terrain, &mut copies);
        let moving = state.path_instances(node as u32);
        for (k, it) in copies.iter().enumerate() {
            let local = moving.and_then(|m| m.get(k)).copied().unwrap_or_else(|| {
                motion_sdk_core::graph::trs(it.position.into(), it.rotation.into(), it.scale.into())
            });
            extract_geometry_triangles(&mesh_data, world * local, mat_idx, &mut triangles);
        }
    }
    triangles
}

fn extract_geometry_triangles(
    mesh_data: &geometry::MeshData,
    world: Mat4,
    material_idx: u32,
    out: &mut Vec<Triangle>,
) {
    let prim_base = out.len() as u32;

    for tri_idx in mesh_data.indices.chunks(3) {
        if tri_idx.len() < 3 {
            continue;
        }

        let v0_local = Vec3::from(mesh_data.vertices[tri_idx[0] as usize].position);
        let v1_local = Vec3::from(mesh_data.vertices[tri_idx[1] as usize].position);
        let v2_local = Vec3::from(mesh_data.vertices[tri_idx[2] as usize].position);

        let v0 = world.transform_point3(v0_local);
        let v1 = world.transform_point3(v1_local);
        let v2 = world.transform_point3(v2_local);

        out.push(Triangle {
            v0,
            v1,
            v2,
            material_index: material_idx,
            prim_index: prim_base + ((out.len() - prim_base as usize) as u32),
        });
    }
}

/// Material parameters for the path tracer.
#[derive(Debug, Clone, Copy)]
pub struct PathTraceMaterial {
    pub base_color: [f32; 3],
    pub metallic: f32,
    pub roughness: f32,
    pub emissive: [f32; 3],
    pub transmission: f32,
    pub ior: f32,
}

impl Default for PathTraceMaterial {
    fn default() -> Self {
        Self {
            base_color: [0.8, 0.8, 0.8],
            metallic: 0.0,
            roughness: 0.5,
            emissive: [0.0, 0.0, 0.0],
            transmission: 0.0,
            ior: 1.5,
        }
    }
}

/// Extract material parameters from material map.
/// Returns (materials, material_names) where names[i] is the name of materials[i].
pub fn extract_materials(
    materials_map: &std::collections::BTreeMap<String, motion_sdk_spec::Material>,
) -> (Vec<PathTraceMaterial>, Vec<String>) {
    let mut materials = Vec::new();
    let mut names = Vec::new();

    for (name, mat_spec) in materials_map {
        let mut mat = PathTraceMaterial::default();

        if let Some(preset) = mat_spec.preset {
            apply_preset(&mut mat, preset);
        }

        if let Some(c) = mat_spec.color {
            mat.base_color = [c.r, c.g, c.b];
        }

        if let Some(m) = mat_spec.metalness {
            mat.metallic = m;
        }

        if let Some(r) = mat_spec.roughness {
            mat.roughness = r;
        }

        if let Some(e) = mat_spec.emissive {
            let intensity = mat_spec.emissive_intensity.unwrap_or(1.0);
            mat.emissive = [e.r * intensity, e.g * intensity, e.b * intensity];
        }

        if let Some(t) = mat_spec.transmission {
            mat.transmission = t;
        }

        if let Some(ior) = mat_spec.ior {
            mat.ior = ior;
        }

        materials.push(mat);
        names.push(name.clone());
    }

    if materials.is_empty() {
        materials.push(PathTraceMaterial::default());
        names.push("default".to_string());
    }

    (materials, names)
}

fn apply_preset(mat: &mut PathTraceMaterial, preset: motion_sdk_spec::MaterialPreset) {
    use motion_sdk_spec::MaterialPreset::*;
    match preset {
        MatteClay => {
            mat.roughness = 1.0;
            mat.metallic = 0.0;
        }
        GlossyPlastic => {
            mat.roughness = 0.2;
            mat.metallic = 0.0;
        }
        Chrome => {
            mat.roughness = 0.05;
            mat.metallic = 1.0;
            mat.base_color = [0.9, 0.9, 0.9];
        }
        BrushedMetal => {
            mat.roughness = 0.3;
            mat.metallic = 1.0;
            mat.base_color = [0.85, 0.85, 0.85];
        }
        Gold => {
            mat.roughness = 0.15;
            mat.metallic = 1.0;
            mat.base_color = [1.0, 0.766, 0.336];
        }
        Glass => {
            mat.roughness = 0.0;
            mat.metallic = 0.0;
            mat.transmission = 1.0;
            mat.ior = 1.5;
        }
        FrostedGlass => {
            mat.roughness = 0.3;
            mat.metallic = 0.0;
            mat.transmission = 0.9;
            mat.ior = 1.5;
        }
        Ceramic => {
            mat.roughness = 0.4;
            mat.metallic = 0.0;
        }
        Velvet => {
            mat.roughness = 0.95;
            mat.metallic = 0.0;
        }
        Neon => {
            mat.emissive = [5.0, 5.0, 5.0];
            mat.roughness = 0.3;
        }
        _ => {}
    }
}
