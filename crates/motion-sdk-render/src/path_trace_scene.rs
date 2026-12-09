//! Scene data extraction for path tracing.
//!
//! Converts the evaluated scene graph into triangle soup with materials
//! for the path tracer.

use glam::{Mat4, Vec3};
use motion_sdk_core::{Evaluator, FrameState, SceneGraph};
use motion_sdk_spec::{Geometry, Material, MaterialPreset, Scene};

use crate::bvh::Triangle;
use crate::geometry;

/// Extract triangle primitives from the evaluated scene for path tracing.
pub fn extract_triangles(
    eval: &Evaluator,
    state: &FrameState,
    scene: &Scene,
) -> Vec<Triangle> {
    let mut triangles = Vec::new();
    let graph = eval.graph();

    for (node_idx, node_id) in graph.node_indices() {
        let Some(node_spec) = scene.nodes.get(node_id) else {
            continue;
        };

        let Some(mesh_spec) = &node_spec.mesh else {
            continue;
        };

        let world = state.world_matrix(node_idx);
        let mat_idx = 0; // TODO: map material names to indices

        extract_geometry_triangles(
            &mesh_spec.geometry,
            world,
            mat_idx,
            &mut triangles,
        );
    }

    triangles
}

fn extract_geometry_triangles(
    geom: &Geometry,
    world: Mat4,
    material_idx: u32,
    out: &mut Vec<Triangle>,
) {
    let local_vertices = match geom {
        Geometry::Plane { size } => geometry::plane(*size),
        Geometry::Box { size } => geometry::box_mesh(*size),
        Geometry::Sphere { radius, segments } => {
            let segs = segments.unwrap_or(32).max(8);
            geometry::sphere(*radius, segs)
        }
        Geometry::Cylinder {
            radius,
            height,
            segments,
        } => {
            let segs = segments.unwrap_or(32).max(8);
            geometry::cylinder(*radius, *height, segs)
        }
        Geometry::Torus { radius, tube } => geometry::torus(*radius, *tube, 48, 24),
        Geometry::RoundedBox { size, radius } => geometry::rounded_box(*size, *radius, 8),
        _ => return, // Skip complex geometries for now
    };

    let prim_base = out.len() as u32;

    for i in (0..local_vertices.len()).step_by(3) {
        if i + 2 >= local_vertices.len() {
            break;
        }

        let v0_local = Vec3::new(
            local_vertices[i].position[0],
            local_vertices[i].position[1],
            local_vertices[i].position[2],
        );
        let v1_local = Vec3::new(
            local_vertices[i + 1].position[0],
            local_vertices[i + 1].position[1],
            local_vertices[i + 1].position[2],
        );
        let v2_local = Vec3::new(
            local_vertices[i + 2].position[0],
            local_vertices[i + 2].position[1],
            local_vertices[i + 2].position[2],
        );

        let v0 = world.transform_point3(v0_local);
        let v1 = world.transform_point3(v1_local);
        let v2 = world.transform_point3(v2_local);

        out.push(Triangle {
            v0,
            v1,
            v2,
            material_index: material_idx,
            prim_index: prim_base + (i as u32 / 3),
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

/// Extract material parameters from scene materials.
pub fn extract_materials(scene: &Scene) -> Vec<PathTraceMaterial> {
    let mut materials = Vec::new();

    for (_name, mat_spec) in &scene.materials {
        let mut mat = PathTraceMaterial::default();

        if let Some(preset) = &mat_spec.preset {
            apply_preset(&mut mat, preset);
        }

        if let Some(c) = mat_spec.color {
            mat.base_color = [c.r, c.g, c.b];
        }

        if let Some(m) = mat_spec.metallic {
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
    }

    if materials.is_empty() {
        materials.push(PathTraceMaterial::default());
    }

    materials
}

fn apply_preset(mat: &mut PathTraceMaterial, preset: &str) {
    match preset {
        "matte_clay" => {
            mat.roughness = 1.0;
            mat.metallic = 0.0;
        }
        "glossy_plastic" => {
            mat.roughness = 0.2;
            mat.metallic = 0.0;
        }
        "chrome" => {
            mat.roughness = 0.05;
            mat.metallic = 1.0;
            mat.base_color = [0.9, 0.9, 0.9];
        }
        "brushed_metal" => {
            mat.roughness = 0.3;
            mat.metallic = 1.0;
            mat.base_color = [0.85, 0.85, 0.85];
        }
        "gold" => {
            mat.roughness = 0.15;
            mat.metallic = 1.0;
            mat.base_color = [1.0, 0.766, 0.336];
        }
        "glass" => {
            mat.roughness = 0.0;
            mat.metallic = 0.0;
            mat.transmission = 1.0;
            mat.ior = 1.5;
        }
        "frosted_glass" => {
            mat.roughness = 0.3;
            mat.metallic = 0.0;
            mat.transmission = 0.9;
            mat.ior = 1.5;
        }
        "ceramic" => {
            mat.roughness = 0.4;
            mat.metallic = 0.0;
        }
        "velvet" => {
            mat.roughness = 0.95;
            mat.metallic = 0.0;
        }
        "neon" => {
            mat.emissive = [5.0, 5.0, 5.0];
            mat.roughness = 0.3;
        }
        _ => {}
    }
}
