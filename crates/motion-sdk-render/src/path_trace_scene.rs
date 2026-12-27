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

#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub use film::*;

#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
mod film {
    use glam::{Mat3, Mat4, Vec3};
    use motion_sdk_core::{CameraState, Evaluator, FrameState};
    use motion_sdk_spec::{Background, Geometry, Light, MaterialPreset, Scene};

    use crate::geometry;

    /// A world-space triangle carrying interpolated vertex normals and UVs
    /// for the film path tracer.
    #[derive(Debug, Clone, Copy)]
    pub struct FilmTriangle {
        pub v0: Vec3,
        pub v1: Vec3,
        pub v2: Vec3,
        pub n0: Vec3,
        pub n1: Vec3,
        pub n2: Vec3,
        pub uv0: [f32; 2],
        pub uv1: [f32; 2],
        pub uv2: [f32; 2],
        pub material_index: u32,
    }

    /// World-space procedural microstructure mode for the film path tracer.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
    #[repr(u32)]
    pub enum FilmSurfaceKind {
        #[default]
        Standard = 0,
        Rock = 1,
        Sand = 2,
        WetBeach = 3,
        Metal = 4,
        Ceramic = 5,
        Panel = 6,
        Coral = 7,
        Kelp = 8,
        Water = 9,
    }

    /// Rich PBR material descriptor in linear light space.
    #[derive(Debug, Clone, Copy)]
    pub struct FilmMaterial {
        pub base_color: [f32; 3],
        pub metallic: f32,
        pub roughness: f32,
        pub transmission: f32,
        pub ior: f32,
        pub clearcoat: f32,
        pub clearcoat_roughness: f32,
        pub sheen: f32,
        pub specular: f32,
        pub emissive: [f32; 3],
        /// Procedural brushed-metal grain intensity (`0..1`).
        pub brushed: f32,
        /// Procedural surface weathering/patina variation (`0..1`).
        pub weathering: f32,
        /// Glass/water Beer-Lambert absorption tint in linear RGB.
        pub absorption: [f32; 3],
        /// World-space procedural surface microstructure mode.
        pub surface_kind: FilmSurfaceKind,
        /// Spatial frequency multiplier for procedural microstructure.
        pub pattern_scale: f32,
        /// Normal-perturbation bump strength for procedural microstructure.
        pub bump_strength: f32,
        /// Waterline elevation (world Y) used by `WetBeach` wetness/foam.
        pub waterline_y: f32,
        /// Optional image texture slot indices (`u32::MAX` = none).
        pub albedo_tex: u32,
        pub normal_tex: u32,
        pub roughness_tex: u32,
    }

    impl Default for FilmMaterial {
        fn default() -> Self {
            Self {
                base_color: [0.75, 0.75, 0.75],
                metallic: 0.0,
                roughness: 0.5,
                transmission: 0.0,
                ior: 1.5,
                clearcoat: 0.0,
                clearcoat_roughness: 0.05,
                sheen: 0.0,
                specular: 0.5,
                emissive: [0.0; 3],
                brushed: 0.0,
                weathering: 0.0,
                absorption: [0.0; 3],
                surface_kind: FilmSurfaceKind::Standard,
                pattern_scale: 1.0,
                bump_strength: 0.0,
                waterline_y: 0.0,
                albedo_tex: u32::MAX,
                normal_tex: u32::MAX,
                roughness_tex: u32::MAX,
            }
        }
    }

    /// Analytic light source for next-event estimation (NEE).
    #[derive(Debug, Clone, Copy)]
    pub struct FilmLight {
        /// 0 = directional, 1 = point/sphere, 2 = spot.
        pub kind: u32,
        /// World position (point/spot) or normalized direction TO the light (directional).
        pub pos_or_dir: [f32; 3],
        /// Sphere radius for soft area shadows (point/spot) or angular sin radius (directional).
        pub radius: f32,
        /// Linear radiance/intensity RGB.
        pub color: [f32; 3],
        /// Maximum influence range (0 = infinite).
        pub range: f32,
        /// Normalized forward direction for spot lights.
        pub spot_dir: [f32; 3],
        /// Cosine of the spot outer half-angle.
        pub spot_cos: f32,
        /// Spot penumbra softness (0..1).
        pub penumbra: f32,
    }

    /// Physical Rayleigh + Mie atmospheric sky dome with energy-conserving sun
    /// disc and optional procedural layered clouds.
    #[derive(Debug, Clone, Copy)]
    pub struct FilmSky {
        pub zenith: [f32; 3],
        pub horizon: [f32; 3],
        pub ground: [f32; 3],
        pub sun_dir: [f32; 3],
        /// Integrated sun irradiance tint in linear RGB (divided by disc solid
        /// angle when evaluating the visible disc so energy is conserved).
        pub sun_color: [f32; 3],
        /// Sun half-angle in radians.
        pub sun_size: f32,
        pub haze: f32,
        pub haze_g: f32,
        /// `false` = solid/flat background radiance, `true` = atmospheric sky.
        pub is_sky: bool,
        pub env_intensity: f32,
        /// `true` when `sun_dir`/`sun_color` came from a scene directional light
        /// fallback so NEE avoids double-counting the light's direct energy.
        pub sun_from_light: bool,
        /// Procedural cloud coverage (`0..1`, `0` disables clouds).
        pub cloud_coverage: f32,
        /// Cloud dome coordinate frequency scale.
        pub cloud_scale: f32,
        /// Lit cloud top tint in linear RGB.
        pub cloud_color: [f32; 3],
        /// Shadowed cloud underside tint in linear RGB.
        pub cloud_shade: [f32; 3],
    }

    impl Default for FilmSky {
        fn default() -> Self {
            Self {
                zenith: [0.12, 0.22, 0.42],
                horizon: [0.6, 0.6, 0.6],
                ground: [0.1, 0.09, 0.08],
                sun_dir: Vec3::new(0.4, 0.6, 0.5).normalize().into(),
                sun_color: [0.0; 3],
                sun_size: 0.015,
                haze: 0.0,
                haze_g: 0.82,
                is_sky: false,
                env_intensity: 1.0,
                sun_from_light: false,
                cloud_coverage: 0.0,
                cloud_scale: 1.0,
                cloud_color: [0.95, 0.9, 0.84],
                cloud_shade: [0.28, 0.32, 0.42],
            }
        }
    }

    /// Participating height-fog medium for volumetric scattering / god rays.
    #[derive(Debug, Clone, Copy)]
    pub struct FilmFog {
        pub enabled: bool,
        pub color: [f32; 3],
        pub density: f32,
        pub base_y: f32,
        pub height_falloff: f32,
        pub anisotropy: f32,
        pub ambient: [f32; 3],
        pub max_dist: f32,
        pub steps: u32,
        /// 3D noise density modulation strength (`0..1`).
        pub noise: f32,
        /// 3D noise spatial frequency multiplier.
        pub noise_scale: f32,
    }

    impl Default for FilmFog {
        fn default() -> Self {
            Self {
                enabled: false,
                color: [0.75, 0.72, 0.68],
                density: 0.0,
                base_y: 0.0,
                height_falloff: 6.0,
                anisotropy: 0.68,
                ambient: [0.18, 0.2, 0.24],
                max_dist: 120.0,
                steps: 24,
                noise: 0.45,
                noise_scale: 0.16,
            }
        }
    }

    /// Volumetric ellipsoid puff (`dust` kick-up, mist bank, thruster `plume`)
    /// rendered with Henyey-Greenstein scattering and chord self-shadowing.
    #[derive(Debug, Clone, Copy)]
    pub struct FilmPuff {
        pub center: [f32; 3],
        pub radii: [f32; 3],
        pub color: [f32; 3],
        pub density: f32,
        pub anisotropy: f32,
        pub emission: [f32; 3],
        pub noise: f32,
        pub noise_scale: f32,
        pub falloff: f32,
    }

    impl Default for FilmPuff {
        fn default() -> Self {
            Self {
                center: [0.0; 3],
                radii: [1.0; 3],
                color: [0.85, 0.76, 0.62],
                density: 0.6,
                anisotropy: 0.62,
                emission: [0.0; 3],
                noise: 0.75,
                noise_scale: 1.4,
                falloff: 1.8,
            }
        }
    }

    /// Optional underwater optical model: RGB Beer-Lambert depth absorption,
    /// Snell's window refraction + TIR, and projected animated wave caustics.
    #[derive(Debug, Clone, Copy)]
    pub struct FilmUnderwater {
        pub enabled: bool,
        pub water_y: f32,
        pub water_abs: [f32; 3],
        pub scatter_color: [f32; 3],
        pub scatter_density: f32,
        pub caustic_strength: f32,
        pub caustic_scale: f32,
        pub ior: f32,
    }

    impl Default for FilmUnderwater {
        fn default() -> Self {
            Self {
                enabled: false,
                water_y: 0.0,
                water_abs: [0.42, 0.11, 0.05],
                scatter_color: [0.03, 0.14, 0.22],
                scatter_density: 0.06,
                caustic_strength: 1.1,
                caustic_scale: 0.9,
                ior: 1.33,
            }
        }
    }

    /// Physical thin-lens camera basis.
    #[derive(Debug, Clone, Copy)]
    pub struct FilmCamera {
        pub position: Vec3,
        pub right: Vec3,
        pub up: Vec3,
        pub forward: Vec3,
        pub tan_half_x: f32,
        pub tan_half_y: f32,
        pub aperture: f32,
        pub focus_distance: f32,
    }

    impl FilmCamera {
        pub fn from_state(
            cam: &CameraState,
            width: u32,
            height: u32,
            aperture: f32,
            focus_override: Option<f32>,
        ) -> Self {
            let forward = (cam.target - cam.position).normalize_or(Vec3::NEG_Z);
            let world_up = if forward.y.abs() > 0.99 {
                Vec3::Z
            } else {
                Vec3::Y
            };
            let right = forward.cross(world_up).normalize_or(Vec3::X);
            let up = right.cross(forward).normalize_or(Vec3::Y);
            let aspect = width.max(1) as f32 / height.max(1) as f32;
            let tan_half_y = (cam.fov.clamp(1.0, 179.0).to_radians() * 0.5).tan();
            let focus_distance = focus_override
                .unwrap_or_else(|| (cam.target - cam.position).length())
                .max(0.05);
            Self {
                position: cam.position,
                right,
                up,
                forward,
                tan_half_x: tan_half_y * aspect,
                tan_half_y,
                aperture: aperture.max(0.0),
                focus_distance,
            }
        }
    }

    /// Fully extracted scene ready for GPU or CPU film path tracing.
    pub struct FilmScene {
        pub triangles: Vec<FilmTriangle>,
        pub materials: Vec<FilmMaterial>,
        pub lights: Vec<FilmLight>,
        pub sky: FilmSky,
        pub fog: FilmFog,
        pub puffs: Vec<FilmPuff>,
        pub underwater: FilmUnderwater,
        pub camera: FilmCamera,
        /// Scene time in seconds for animated water waves and caustics.
        pub time: f32,
    }

    /// Extract a complete [`FilmScene`] from an evaluated frame.
    #[allow(clippy::too_many_arguments)]
    pub fn extract_film_scene(
        eval: &Evaluator,
        state: &FrameState,
        scene: &Scene,
        width: u32,
        height: u32,
        aperture: f32,
        focus_distance: Option<f32>,
        volumetrics: bool,
        fog_density_override: Option<f32>,
    ) -> FilmScene {
        let (materials, names) = extract_film_materials(&scene.materials);
        let triangles = extract_film_triangles(eval, state, scene, &names);
        let lights = extract_film_lights(eval, state, scene);
        let sky = extract_film_sky(&scene.environment, &lights);
        let fog = extract_film_fog(scene, &sky, volumetrics, fog_density_override);

        let cam_state = state
            .camera
            .unwrap_or_else(|| CameraState::from_spec(&scene.camera));
        let camera = FilmCamera::from_state(&cam_state, width, height, aperture, focus_distance);

        FilmScene {
            triangles,
            materials,
            lights,
            sky,
            fog,
            puffs: Vec::new(),
            underwater: FilmUnderwater::default(),
            camera,
            time: 0.0,
        }
    }

    fn extract_film_triangles(
        eval: &Evaluator,
        state: &FrameState,
        scene: &Scene,
        material_names: &[String],
    ) -> Vec<FilmTriangle> {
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
            let world = state.world[node];
            let mat_idx = mesh_spec
                .material
                .as_ref()
                .and_then(|n| material_names.iter().position(|m| m == n))
                .map(|i| i as u32)
                .unwrap_or(0);

            let mesh_data = geometry::build(&mesh_spec.geometry);
            let Some(inst) = &mesh_spec.instances else {
                push_mesh_triangles(&mesh_data, world, mat_idx, &mut triangles);
                continue;
            };
            let terrain = |tid: &str| match scene.nodes.get(tid)?.mesh.as_ref()?.geometry {
                Geometry::Terrain(ref t) => Some(t),
                _ => None,
            };
            inst.expand_with(scene.seed, terrain, &mut copies);
            let moving = state.path_instances(node as u32);
            for (k, it) in copies.iter().enumerate() {
                let local = moving.and_then(|m| m.get(k)).copied().unwrap_or_else(|| {
                    motion_sdk_core::graph::trs(
                        it.position.into(),
                        it.rotation.into(),
                        it.scale.into(),
                    )
                });
                push_mesh_triangles(&mesh_data, world * local, mat_idx, &mut triangles);
            }
        }
        triangles
    }

    fn push_mesh_triangles(
        mesh: &geometry::MeshData,
        world: Mat4,
        material_index: u32,
        out: &mut Vec<FilmTriangle>,
    ) {
        let m3 = Mat3::from_mat4(world);
        let det = m3.determinant();
        let normal_mat = if det.abs() > 1e-8 {
            m3.inverse().transpose()
        } else {
            Mat3::IDENTITY
        };

        for tri in mesh.indices.chunks(3) {
            if tri.len() < 3 {
                continue;
            }
            let a = &mesh.vertices[tri[0] as usize];
            let b = &mesh.vertices[tri[1] as usize];
            let c = &mesh.vertices[tri[2] as usize];

            let v0 = world.transform_point3(Vec3::from(a.position));
            let v1 = world.transform_point3(Vec3::from(b.position));
            let v2 = world.transform_point3(Vec3::from(c.position));
            let face_n = (v1 - v0).cross(v2 - v0).normalize_or_zero();
            if face_n.length_squared() < 1e-8 {
                continue;
            }

            let xform_n = |n: [f32; 3]| {
                let v = normal_mat * Vec3::from(n);
                if v.length_squared() > 1e-8 {
                    v.normalize()
                } else {
                    face_n
                }
            };

            out.push(FilmTriangle {
                v0,
                v1,
                v2,
                n0: xform_n(a.normal),
                n1: xform_n(b.normal),
                n2: xform_n(c.normal),
                uv0: a.uv,
                uv1: b.uv,
                uv2: c.uv,
                material_index,
            });
        }
    }

    fn linear_rgb(c: motion_sdk_spec::Color) -> [f32; 3] {
        let l = crate::linear(c);
        [l[0], l[1], l[2]]
    }

    fn extract_film_materials(
        materials_map: &std::collections::BTreeMap<String, motion_sdk_spec::Material>,
    ) -> (Vec<FilmMaterial>, Vec<String>) {
        let mut materials = Vec::new();
        let mut names = Vec::new();

        for (name, spec) in materials_map {
            let mut m = FilmMaterial::default();
            if let Some(preset) = spec.preset {
                apply_film_preset(&mut m, preset);
            }
            if let Some(c) = spec.color {
                let lin = linear_rgb(c);
                if m.transmission > 0.25 {
                    // For refractive glass, `color` tints volume absorption while
                    // keeping the interface clear and reflective.
                    m.base_color = [
                        0.85 + 0.15 * lin[0],
                        0.85 + 0.15 * lin[1],
                        0.85 + 0.15 * lin[2],
                    ];
                    m.absorption = [
                        (1.0 - lin[0]).max(0.0) * 1.4,
                        (1.0 - lin[1]).max(0.0) * 1.4,
                        (1.0 - lin[2]).max(0.0) * 1.4,
                    ];
                } else {
                    m.base_color = lin;
                }
            }
            if let Some(metal) = spec.metalness {
                m.metallic = metal.clamp(0.0, 1.0);
            }
            if let Some(r) = spec.roughness {
                m.roughness = r.clamp(0.02, 1.0);
            }
            if let Some(e) = spec.emissive {
                let lin = linear_rgb(e);
                let intensity = spec.emissive_intensity.unwrap_or(1.0);
                m.emissive = [lin[0] * intensity, lin[1] * intensity, lin[2] * intensity];
            }
            if let Some(t) = spec.transmission {
                m.transmission = t.clamp(0.0, 1.0);
            }
            if let Some(ior) = spec.ior {
                m.ior = ior.clamp(1.0, 3.0);
            }
            if let Some(cc) = spec.clearcoat {
                m.clearcoat = cc.clamp(0.0, 1.0);
            }
            if let Some(ccr) = spec.clearcoat_roughness {
                m.clearcoat_roughness = ccr.clamp(0.02, 1.0);
            }
            if let Some(s) = spec.sheen {
                m.sheen = s.clamp(0.0, 1.0);
            }
            if let Some(sp) = spec.specular {
                m.specular = sp.clamp(0.0, 1.0);
            }
            if let Some(surf) = &spec.surface {
                use motion_sdk_spec::SurfacePattern::*;
                m.surface_kind = match surf.pattern {
                    Rock | Gravel | Stucco => FilmSurfaceKind::Rock,
                    Rust => {
                        if m.metallic > 0.45 {
                            FilmSurfaceKind::Metal
                        } else {
                            FilmSurfaceKind::Panel
                        }
                    }
                    Noise => m.surface_kind,
                };
                if let Some(s) = surf.scale {
                    m.pattern_scale = (1.0 / s.max(0.05)).clamp(0.1, 20.0);
                }
                if m.bump_strength <= 0.0 {
                    m.bump_strength = surf.bump.clamp(0.0, 2.0) * 0.7;
                }
            }
            if spec.water.is_some() {
                m.surface_kind = FilmSurfaceKind::Water;
                m.transmission = m.transmission.max(0.92);
                m.ior = 1.33;
                m.roughness = m.roughness.min(0.06);
                m.bump_strength = m.bump_strength.max(0.45);
                if m.absorption == [0.0; 3] {
                    m.absorption = [0.42, 0.11, 0.05];
                }
            }
            #[cfg(feature = "film")]
            if let Some(finish) = &spec.finish {
                match finish {
                    motion_sdk_spec::Finish::Stone { .. } => {
                        m.surface_kind = FilmSurfaceKind::Rock;
                        m.bump_strength = m.bump_strength.max(0.65);
                    }
                    motion_sdk_spec::Finish::Water { .. } => {
                        m.surface_kind = FilmSurfaceKind::Water;
                        m.transmission = m.transmission.max(0.92);
                        m.ior = 1.33;
                        m.bump_strength = m.bump_strength.max(0.45);
                    }
                    _ => {}
                }
            }
            materials.push(m);
            names.push(name.clone());
        }

        if materials.is_empty() {
            materials.push(FilmMaterial::default());
            names.push("default".into());
        }
        (materials, names)
    }

    fn apply_film_preset(m: &mut FilmMaterial, preset: MaterialPreset) {
        use MaterialPreset::*;
        match preset {
            MatteClay => {
                m.roughness = 0.92;
                m.metallic = 0.0;
                m.specular = 0.25;
                m.weathering = 0.15;
            }
            GlossyPlastic => {
                m.roughness = 0.18;
                m.metallic = 0.0;
                m.clearcoat = 0.35;
                m.clearcoat_roughness = 0.06;
                m.specular = 1.0;
            }
            Chrome => {
                m.base_color = [0.88, 0.88, 0.9];
                m.metallic = 1.0;
                m.roughness = 0.04;
                m.surface_kind = FilmSurfaceKind::Metal;
                m.brushed = 0.08;
                m.bump_strength = 0.06;
            }
            BrushedMetal => {
                m.base_color = [0.76, 0.72, 0.66];
                m.metallic = 1.0;
                m.roughness = 0.26;
                m.brushed = 0.85;
                m.weathering = 0.45;
                m.surface_kind = FilmSurfaceKind::Metal;
                m.bump_strength = 0.35;
            }
            Gold => {
                m.base_color = [1.0, 0.72, 0.28];
                m.metallic = 1.0;
                m.roughness = 0.16;
                m.brushed = 0.35;
                m.weathering = 0.25;
                m.surface_kind = FilmSurfaceKind::Metal;
                m.bump_strength = 0.22;
            }
            Glass => {
                m.base_color = [0.98, 0.99, 1.0];
                m.metallic = 0.0;
                m.roughness = 0.02;
                m.transmission = 1.0;
                m.ior = 1.52;
                m.absorption = [0.06, 0.02, 0.01];
            }
            FrostedGlass => {
                m.base_color = [0.95, 0.97, 0.99];
                m.metallic = 0.0;
                m.roughness = 0.22;
                m.transmission = 0.92;
                m.ior = 1.5;
            }
            Ceramic => {
                m.roughness = 0.28;
                m.metallic = 0.0;
                m.clearcoat = 0.75;
                m.clearcoat_roughness = 0.08;
                m.specular = 1.0;
                m.surface_kind = FilmSurfaceKind::Ceramic;
                m.bump_strength = 0.18;
            }
            Velvet => {
                m.roughness = 0.92;
                m.metallic = 0.0;
                m.sheen = 0.85;
                m.specular = 0.1;
            }
            Neon => {
                m.emissive = [5.0, 5.0, 5.0];
                m.roughness = 0.3;
            }
            WeatheredPaint => {
                m.roughness = 0.58;
                m.metallic = 0.1;
                m.weathering = 0.85;
                m.clearcoat = 0.18;
                m.clearcoat_roughness = 0.35;
                m.surface_kind = FilmSurfaceKind::Panel;
                m.bump_strength = 0.32;
            }
            Rock | Gravel => {
                m.roughness = 0.88;
                m.metallic = 0.0;
                m.weathering = 0.7;
                m.specular = 0.2;
                m.surface_kind = FilmSurfaceKind::Rock;
                m.bump_strength = 0.85;
            }
            Stucco => {
                m.roughness = 0.9;
                m.metallic = 0.0;
                m.weathering = 0.45;
                m.specular = 0.18;
                m.surface_kind = FilmSurfaceKind::Rock;
                m.pattern_scale = 2.4;
                m.bump_strength = 0.38;
            }
            _ => {}
        }
    }

    fn extract_film_lights(eval: &Evaluator, state: &FrameState, scene: &Scene) -> Vec<FilmLight> {
        let mut out = Vec::new();
        let graph = eval.graph();
        let parent_world = |parent: &Option<String>| {
            parent
                .as_deref()
                .and_then(|id| graph.index_of(id))
                .and_then(|i| state.world.get(i as usize).copied())
                .unwrap_or(Mat4::IDENTITY)
        };

        for light in scene.lighting.all_lights() {
            match light {
                Light::Ambient { .. } => {}
                Light::Directional {
                    color,
                    intensity,
                    direction,
                    ..
                } => {
                    let lin = linear_rgb(color);
                    let to_light = (-Vec3::from(direction)).normalize_or(Vec3::Y);
                    out.push(FilmLight {
                        kind: 0,
                        pos_or_dir: to_light.into(),
                        radius: 0.025,
                        color: [
                            lin[0] * intensity * 2.4,
                            lin[1] * intensity * 2.4,
                            lin[2] * intensity * 2.4,
                        ],
                        range: 0.0,
                        spot_dir: [0.0, -1.0, 0.0],
                        spot_cos: -1.0,
                        penumbra: 0.0,
                    });
                }
                Light::Point {
                    color,
                    intensity,
                    position,
                    range,
                    parent,
                } => {
                    let lin = linear_rgb(color);
                    let pos = parent_world(&parent).transform_point3(Vec3::from(position));
                    out.push(FilmLight {
                        kind: 1,
                        pos_or_dir: pos.into(),
                        radius: 0.18,
                        color: [
                            lin[0] * intensity * 6.0,
                            lin[1] * intensity * 6.0,
                            lin[2] * intensity * 6.0,
                        ],
                        range,
                        spot_dir: [0.0, -1.0, 0.0],
                        spot_cos: -1.0,
                        penumbra: 0.0,
                    });
                }
                Light::Spot {
                    color,
                    intensity,
                    position,
                    target,
                    angle,
                    penumbra,
                    parent,
                    ..
                } => {
                    let lin = linear_rgb(color);
                    let m = parent_world(&parent);
                    let pos = m.transform_point3(Vec3::from(position));
                    let tgt = m.transform_point3(Vec3::from(target));
                    let dir = (tgt - pos).normalize_or(Vec3::NEG_Y);
                    out.push(FilmLight {
                        kind: 2,
                        pos_or_dir: pos.into(),
                        radius: 0.12,
                        color: [
                            lin[0] * intensity * 8.0,
                            lin[1] * intensity * 8.0,
                            lin[2] * intensity * 8.0,
                        ],
                        range: 0.0,
                        spot_dir: dir.into(),
                        spot_cos: angle.clamp(1.0, 89.0).to_radians().cos(),
                        penumbra: penumbra.clamp(0.0, 1.0),
                    });
                }
                Light::Hemisphere { .. } => {}
            }
        }
        out
    }

    fn extract_film_sky(env: &motion_sdk_spec::Environment, lights: &[FilmLight]) -> FilmSky {
        let primary_dir = lights.iter().find(|l| l.kind == 0);
        match &env.background {
            Background::Sky(s) => {
                let (sun_dir, sun_color, sun_size, sun_from_light) = if let Some(sun) = &s.sun {
                    let dir = Vec3::from(sun.direction()).normalize_or(Vec3::Y);
                    let col = linear_rgb(sun.color);
                    let boost = sun.intensity.max(0.0) * 1.6;
                    (
                        dir.into(),
                        [col[0] * boost, col[1] * boost, col[2] * boost],
                        (sun.size.clamp(0.2, 20.0) * 0.5).to_radians(),
                        false,
                    )
                } else if let Some(l) = primary_dir {
                    (
                        Vec3::from(l.pos_or_dir).normalize_or(Vec3::Y).into(),
                        l.color,
                        l.radius.clamp(0.004, 0.25).asin(),
                        true,
                    )
                } else {
                    ([0.3, 0.7, 0.5], [0.0; 3], 0.015, false)
                };
                let (cloud_coverage, cloud_scale, cloud_color, cloud_shade) =
                    if let Some(c) = &s.clouds {
                        (
                            c.coverage.clamp(0.0, 1.0),
                            c.scale.clamp(0.1, 10.0),
                            linear_rgb(c.color),
                            linear_rgb(c.shade),
                        )
                    } else {
                        (0.0, 1.0, [0.95, 0.9, 0.84], [0.28, 0.32, 0.42])
                    };
                FilmSky {
                    zenith: linear_rgb(s.zenith),
                    horizon: linear_rgb(s.horizon),
                    ground: linear_rgb(s.ground),
                    sun_dir,
                    sun_color,
                    sun_size,
                    haze: s.haze.clamp(0.0, 1.0) * 0.45 + 0.06,
                    haze_g: 0.82,
                    is_sky: true,
                    env_intensity: 1.0,
                    sun_from_light,
                    cloud_coverage,
                    cloud_scale,
                    cloud_color,
                    cloud_shade,
                }
            }
            Background::LinearGradient { from, to, .. } => {
                let a = linear_rgb(*from);
                let b = linear_rgb(*to);
                FilmSky {
                    zenith: b,
                    horizon: [
                        (a[0] + b[0]) * 0.5,
                        (a[1] + b[1]) * 0.5,
                        (a[2] + b[2]) * 0.5,
                    ],
                    ground: [a[0] * 0.5, a[1] * 0.5, a[2] * 0.5],
                    sun_dir: primary_dir.map(|l| l.pos_or_dir).unwrap_or([0.4, 0.7, 0.5]),
                    sun_color: primary_dir.map(|l| l.color).unwrap_or([0.0; 3]),
                    sun_size: primary_dir
                        .map(|l| l.radius.clamp(0.004, 0.25).asin())
                        .unwrap_or(0.025),
                    haze: if primary_dir.is_some() { 0.12 } else { 0.0 },
                    haze_g: 0.8,
                    is_sky: true,
                    env_intensity: 1.2,
                    sun_from_light: primary_dir.is_some(),
                    ..FilmSky::default()
                }
            }
            Background::RadialGradient { inner, outer } => {
                let a = linear_rgb(*inner);
                let b = linear_rgb(*outer);
                FilmSky {
                    zenith: b,
                    horizon: a,
                    ground: [b[0] * 0.4, b[1] * 0.4, b[2] * 0.4],
                    sun_dir: primary_dir.map(|l| l.pos_or_dir).unwrap_or([0.3, 0.7, 0.6]),
                    sun_color: primary_dir.map(|l| l.color).unwrap_or([0.0; 3]),
                    sun_size: 0.02,
                    haze: 0.04,
                    haze_g: 0.78,
                    is_sky: true,
                    env_intensity: 1.15,
                    sun_from_light: primary_dir.is_some(),
                    ..FilmSky::default()
                }
            }
            Background::Solid(c) => {
                let lin = linear_rgb(*c);
                FilmSky {
                    zenith: lin,
                    horizon: lin,
                    ground: [lin[0] * 0.8, lin[1] * 0.8, lin[2] * 0.8],
                    sun_dir: primary_dir.map(|l| l.pos_or_dir).unwrap_or([0.4, 0.7, 0.5]),
                    sun_color: [0.0; 3],
                    sun_size: 0.02,
                    haze: 0.0,
                    haze_g: 0.8,
                    is_sky: false,
                    env_intensity: 1.15,
                    sun_from_light: false,
                    ..FilmSky::default()
                }
            }
            Background::Transparent => FilmSky {
                zenith: [0.22, 0.30, 0.44],
                horizon: [0.48, 0.52, 0.58],
                ground: [0.12, 0.12, 0.14],
                sun_dir: [0.4, 0.7, 0.5],
                sun_color: [0.0; 3],
                sun_size: 0.02,
                haze: 0.0,
                haze_g: 0.8,
                is_sky: false,
                env_intensity: 1.0,
                sun_from_light: false,
                ..FilmSky::default()
            },
        }
    }

    fn extract_film_fog(
        scene: &Scene,
        sky: &FilmSky,
        volumetrics: bool,
        density_override: Option<f32>,
    ) -> FilmFog {
        let Some(f) = &scene.environment.fog else {
            if let Some(d) = density_override.filter(|&d| d > 0.0) {
                return FilmFog {
                    enabled: volumetrics,
                    color: sky.horizon,
                    density: d,
                    ambient: [
                        sky.horizon[0] * 0.35,
                        sky.horizon[1] * 0.35,
                        sky.horizon[2] * 0.35,
                    ],
                    ..FilmFog::default()
                };
            }
            return FilmFog::default();
        };
        let density = density_override.unwrap_or(f.density).max(0.0);
        let enabled = volumetrics && density > 0.0;
        let color = f.color.map(linear_rgb).unwrap_or(sky.horizon);
        let base_y = f.height.unwrap_or(0.0);
        let height_falloff = if f.height_falloff > 0.0 {
            f.height_falloff
        } else {
            12.0
        };
        let anisotropy = f.anisotropy.clamp(-0.9, 0.95);
        FilmFog {
            enabled,
            color,
            density,
            base_y,
            height_falloff,
            anisotropy,
            ambient: [
                color[0] * 0.32 + sky.zenith[0] * 0.14,
                color[1] * 0.32 + sky.zenith[1] * 0.14,
                color[2] * 0.32 + sky.zenith[2] * 0.14,
            ],
            max_dist: 120.0,
            steps: 24,
            noise: 0.45,
            noise_scale: 0.16,
        }
    }
}
