//! PBR mesh pass: GPU meshes, the material table, lights, and per-frame
//! instance batching with frustum culling.
//!
//! Every node with the same geometry is drawn by **one instanced draw call**
//! (materials are indexed per instance from a uniform table), so draw calls
//! scale with unique geometries, not with nodes or instances. Transparent
//! instances are sorted back-to-front and drawn after opaque ones.

use std::collections::BTreeMap;

use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3, Vec4};
use motion_sdk_core::{FrameState, SceneGraph};
use motion_sdk_spec::{
    EnvironmentMap, Geometry, Instance, Light, Material, MaterialPreset, Scene, PRESET_REF_PREFIX,
};
use wgpu::util::DeviceExt;

use crate::geometry::{self, Vertex};
use crate::{linear, DEPTH_FORMAT, HDR_FORMAT};

pub const MAX_LIGHTS: usize = 8;
pub const MAX_MATERIALS: usize = 128;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub(crate) struct LightRaw {
    pos_type: [f32; 4],
    dir_range: [f32; 4],
    color: [f32; 4],
    cone: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub(crate) struct FrameRaw {
    pub view_proj: [[f32; 4]; 4],
    pub cam_pos: [f32; 4],
    pub ambient: [f32; 4],
    pub env: [f32; 4],
    pub fog_color: [f32; 4],
    pub lights: [LightRaw; MAX_LIGHTS],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct MaterialRaw {
    base: [f32; 4],
    pbr: [f32; 4],
    extra: [f32; 4],
    emissive: [f32; 4],
}

/// Per-instance vertex data (96 bytes).
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub(crate) struct InstanceRaw {
    model: [[f32; 4]; 4],
    tint: [f32; 4],
    params: [f32; 4],
}

impl InstanceRaw {
    const ATTRS: [wgpu::VertexAttribute; 6] = wgpu::vertex_attr_array![
        3 => Float32x4, 4 => Float32x4, 5 => Float32x4, 6 => Float32x4, 7 => Float32x4, 8 => Float32x4
    ];
}

struct GpuMesh {
    geometry: Geometry,
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    index_count: u32,
    radius: f32,
}

#[derive(Debug, Clone, Copy)]
struct ResolvedMat {
    index: u32,
    transparent: bool,
}

/// One mesh node, resolved at sync time.
struct Item {
    node: u32,
    mesh: u32,
    material: u32,
    transparent: bool,
    /// Local instance transforms and color multipliers (one identity entry
    /// for a plain mesh).
    instances: Vec<(Mat4, [f32; 3])>,
}

#[derive(Debug, Clone, Copy)]
struct Draw {
    mesh: u32,
    first: u32,
    count: u32,
}

/// Frustum planes (xyz normal, w distance), extracted from view-projection.
#[derive(Debug, Clone, Copy)]
pub struct Frustum([Vec4; 6]);

impl Frustum {
    /// For right-handed projections with a 0..1 depth range.
    pub fn from_view_proj(m: Mat4) -> Self {
        let r0 = m.row(0);
        let r1 = m.row(1);
        let r2 = m.row(2);
        let r3 = m.row(3);
        let planes = [r3 + r0, r3 - r0, r3 + r1, r3 - r1, r2, r3 - r2]
            .map(|p| p / p.truncate().length().max(1e-12));
        Self(planes)
    }

    pub fn sphere_visible(&self, center: Vec3, radius: f32) -> bool {
        self.0
            .iter()
            .all(|p| p.truncate().dot(center) + p.w >= -radius)
    }
}

pub(crate) struct MeshPass {
    module: wgpu::ShaderModule,
    layout: wgpu::PipelineLayout,
    samples: u32,
    opaque_pipeline: wgpu::RenderPipeline,
    blend_pipeline: wgpu::RenderPipeline,
    pub frame_buf: wgpu::Buffer,
    material_buf: wgpu::Buffer,
    pub bind_group: wgpu::BindGroup,
    meshes: Vec<GpuMesh>,
    items: Vec<Item>,
    materials: Vec<MaterialRaw>,
    // Per-frame scratch, reused (allocation-free once warmed up).
    instance_data: Vec<InstanceRaw>,
    blend_scratch: Vec<(f32, u32, InstanceRaw)>,
    draws: Vec<Draw>,
    opaque_draws: usize,
    instance_buf: wgpu::Buffer,
    instance_capacity: usize,
    expand_scratch: Vec<Instance>,
    pub frame: FrameRaw,
}

fn instance_buffer(device: &wgpu::Device, capacity: usize) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("instances"),
        size: (capacity * std::mem::size_of::<InstanceRaw>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

impl MeshPass {
    pub fn new(device: &wgpu::Device, samples: u32) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("mesh"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shaders/mesh.wgsl").into()),
        });
        let uniform_entry = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("mesh"),
            entries: &[uniform_entry(0), uniform_entry(1)],
        });
        let frame_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("frame"),
            size: std::mem::size_of::<FrameRaw>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let material_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("materials"),
            size: (MAX_MATERIALS * std::mem::size_of::<MaterialRaw>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("mesh"),
            layout: &layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: frame_buf.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: material_buf.as_entire_binding(),
                },
            ],
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("mesh"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let (opaque_pipeline, blend_pipeline) = build_pipelines(device, &module, &pl, samples);
        Self {
            module,
            layout: pl,
            samples,
            opaque_pipeline,
            blend_pipeline,
            frame_buf,
            material_buf,
            bind_group,
            meshes: Vec::new(),
            items: Vec::new(),
            materials: Vec::new(),
            instance_data: Vec::new(),
            blend_scratch: Vec::new(),
            draws: Vec::new(),
            opaque_draws: 0,
            instance_buf: instance_buffer(device, 64),
            instance_capacity: 64,
            expand_scratch: Vec::new(),
            frame: FrameRaw::zeroed(),
        }
    }

    /// Recreate pipelines when the MSAA sample count changes.
    pub fn ensure_samples(&mut self, device: &wgpu::Device, samples: u32) {
        if samples != self.samples {
            (self.opaque_pipeline, self.blend_pipeline) =
                build_pipelines(device, &self.module, &self.layout, samples);
            self.samples = samples;
        }
    }

    /// Rebuild the material table (on material changes).
    fn rebuild_materials(
        &mut self,
        queue: &wgpu::Queue,
        scene: &Scene,
    ) -> BTreeMap<String, ResolvedMat> {
        let mut map = BTreeMap::new();
        self.materials.clear();
        let mut push = |name: String, m: &Material, materials: &mut Vec<MaterialRaw>| {
            if materials.len() >= MAX_MATERIALS {
                return;
            }
            let r = m.resolve();
            let base = linear(r.color);
            let em = linear(r.emissive);
            map.insert(
                name,
                ResolvedMat {
                    index: materials.len() as u32,
                    transparent: r.opacity < 1.0 || r.transmission > 0.0,
                },
            );
            materials.push(MaterialRaw {
                base: [base[0], base[1], base[2], r.opacity],
                pbr: [r.metalness, r.roughness, r.transmission, r.ior],
                extra: [
                    r.clearcoat,
                    r.iridescence,
                    if r.unlit { 1.0 } else { 0.0 },
                    0.0,
                ],
                emissive: [em[0], em[1], em[2], r.emissive_intensity],
            });
        };
        push(String::new(), &Material::default(), &mut self.materials);
        for p in MaterialPreset::ALL {
            let m = Material {
                preset: Some(p),
                ..Default::default()
            };
            push(
                format!("{PRESET_REF_PREFIX}{}", p.name()),
                &m,
                &mut self.materials,
            );
        }
        for (id, m) in &scene.materials {
            push(id.clone(), m, &mut self.materials);
        }
        queue.write_buffer(&self.material_buf, 0, bytemuck::cast_slice(&self.materials));
        map
    }

    fn mesh_index(&mut self, device: &wgpu::Device, g: &Geometry) -> u32 {
        if let Some(i) = self.meshes.iter().position(|m| &m.geometry == g) {
            return i as u32;
        }
        let data = geometry::build(g);
        let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("vertices"),
            contents: bytemuck::cast_slice(&data.vertices),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let indices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("indices"),
            contents: bytemuck::cast_slice(&data.indices),
            usage: wgpu::BufferUsages::INDEX,
        });
        self.meshes.push(GpuMesh {
            geometry: g.clone(),
            vertices,
            indices,
            index_count: data.indices.len() as u32,
            radius: data.radius,
        });
        (self.meshes.len() - 1) as u32
    }

    /// Rebuild draw items from the scene (on structure/geometry/material
    /// changes). Geometry buffers are cached by value and reused.
    pub fn rebuild(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
    ) {
        let mats = self.rebuild_materials(queue, scene);
        self.items.clear();
        let mut used = vec![false; self.meshes.len()];
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(mesh) = scene.nodes.get(id).and_then(|n| n.mesh.as_ref()) else {
                continue;
            };
            let mesh_idx = self.mesh_index(device, &mesh.geometry);
            if mesh_idx as usize >= used.len() {
                used.resize(mesh_idx as usize + 1, false);
            }
            used[mesh_idx as usize] = true;
            let mat = mesh
                .material
                .as_deref()
                .and_then(|m| mats.get(m))
                .or_else(|| mats.get(""))
                .copied();
            let mat = mat.unwrap_or(ResolvedMat {
                index: 0,
                transparent: false,
            });
            let mut instances = Vec::new();
            match &mesh.instances {
                Some(inst) => {
                    inst.expand_into(scene.seed, &mut self.expand_scratch);
                    instances.extend(self.expand_scratch.iter().map(|it| {
                        let tint = it.color.map(linear).unwrap_or([1.0; 4]);
                        (
                            motion_sdk_core::graph::trs(
                                it.position.into(),
                                it.rotation.into(),
                                it.scale.into(),
                            ),
                            [tint[0], tint[1], tint[2]],
                        )
                    }));
                }
                None => instances.push((Mat4::IDENTITY, [1.0; 3])),
            }
            self.items.push(Item {
                node: i as u32,
                mesh: mesh_idx,
                material: mat.index,
                transparent: mat.transparent,
                instances,
            });
        }
        // Drop geometry no longer referenced, remapping indices.
        let mut remap = vec![u32::MAX; self.meshes.len()];
        let mut kept = 0u32;
        let mut k = 0usize;
        self.meshes.retain(|_| {
            let keep = used.get(k).copied().unwrap_or(false);
            if keep {
                remap[k] = kept;
                kept += 1;
            }
            k += 1;
            keep
        });
        for it in &mut self.items {
            it.mesh = remap[it.mesh as usize];
        }
        // State sorting: opaque first, grouped by mesh (one draw per mesh).
        self.items
            .sort_by_key(|it| (it.transparent, it.mesh, it.material, it.node));
        let total: usize = self.items.iter().map(|it| it.instances.len()).sum();
        self.instance_data
            .reserve(total.saturating_sub(self.instance_data.len()));
        self.blend_scratch
            .reserve(total.saturating_sub(self.blend_scratch.len()));
        self.draws
            .reserve((self.meshes.len() * 2).saturating_sub(self.draws.len()));
        if total > self.instance_capacity {
            self.instance_capacity = total.next_power_of_two();
            self.instance_buf = instance_buffer(device, self.instance_capacity);
        }
    }

    /// Fill the light rig part of the frame uniform (on lighting changes).
    pub fn set_lighting(&mut self, scene: &Scene) {
        let mut ambient = Vec3::ZERO;
        let mut n = 0;
        for l in scene.lighting.all_lights() {
            match l {
                Light::Ambient { color, intensity } => {
                    ambient += Vec3::from_slice(&linear(color)[..3]) * intensity
                }
                _ if n >= MAX_LIGHTS => {}
                Light::Directional {
                    color,
                    intensity,
                    direction,
                    ..
                } => {
                    self.frame.lights[n] = light_raw(
                        1.0,
                        Vec3::ZERO,
                        direction.into(),
                        0.0,
                        color,
                        intensity,
                        [0.0; 2],
                    );
                    n += 1;
                }
                Light::Point {
                    color,
                    intensity,
                    position,
                    range,
                } => {
                    self.frame.lights[n] = light_raw(
                        2.0,
                        position.into(),
                        Vec3::NEG_Y,
                        range,
                        color,
                        intensity,
                        [0.0; 2],
                    );
                    n += 1;
                }
                Light::Spot {
                    color,
                    intensity,
                    position,
                    target,
                    angle,
                    penumbra,
                    ..
                } => {
                    let p = Vec3::from(position);
                    let outer = angle.clamp(1.0, 89.0).to_radians();
                    let inner = outer * (1.0 - penumbra.clamp(0.0, 1.0));
                    let cone = [outer.cos(), inner.cos().max(outer.cos() + 1e-4)];
                    self.frame.lights[n] =
                        light_raw(3.0, p, Vec3::from(target) - p, 0.0, color, intensity, cone);
                    n += 1;
                }
            }
        }
        let env = &scene.environment;
        let kind = match env.reflections {
            EnvironmentMap::None => 0.0,
            EnvironmentMap::Studio => 1.0,
            EnvironmentMap::Sunset => 2.0,
            EnvironmentMap::City => 3.0,
            EnvironmentMap::Night => 4.0,
        };
        let ambient = ambient * AMBIENT_SCALE;
        self.frame.ambient = [ambient.x, ambient.y, ambient.z, kind];
        let (fog_density, fog_color) = match &env.fog {
            Some(f) => (f.density, linear(f.color)),
            None => (0.0, [0.0; 4]),
        };
        self.frame.env = [1.0, n as f32, fog_density, LIGHT_SCALE];
        self.frame.fog_color = fog_color;
    }

    /// Per-frame CPU work: cull, batch, and upload instances.
    /// Returns (draw calls, visible instances, culled instances).
    pub fn prepare(
        &mut self,
        queue: &wgpu::Queue,
        frame: &FrameState,
        view_proj: Mat4,
        cam_pos: Vec3,
        time: f32,
    ) -> (u32, u32, u32) {
        self.frame.view_proj = view_proj.to_cols_array_2d();
        self.frame.cam_pos = [cam_pos.x, cam_pos.y, cam_pos.z, time];
        queue.write_buffer(&self.frame_buf, 0, bytemuck::bytes_of(&self.frame));

        let frustum = Frustum::from_view_proj(view_proj);
        self.instance_data.clear();
        self.blend_scratch.clear();
        self.draws.clear();
        let mut culled = 0u32;
        for item in &self.items {
            let n = item.node as usize;
            if !frame.world_visible[n] || frame.world_opacity[n] <= 0.0 {
                continue;
            }
            let anim = &frame.local[n];
            let world = frame.world[n];
            let opacity = frame.world_opacity[n];
            let radius = self.meshes[item.mesh as usize].radius;
            let replace = anim.color.is_some();
            let override_color = anim.color.map(linear).unwrap_or([1.0; 4]);
            let emissive = anim.emissive_intensity.unwrap_or(-1.0);
            let transparent = item.transparent || opacity < 1.0;
            for (local, tint) in &item.instances {
                let model = world * *local;
                let center = model.w_axis.truncate();
                let scale = model
                    .x_axis
                    .truncate()
                    .length()
                    .max(model.y_axis.truncate().length())
                    .max(model.z_axis.truncate().length());
                if !frustum.sphere_visible(center, radius * scale) {
                    culled += 1;
                    continue;
                }
                let raw = InstanceRaw {
                    model: model.to_cols_array_2d(),
                    tint: [
                        override_color[0] * tint[0],
                        override_color[1] * tint[1],
                        override_color[2] * tint[2],
                        opacity,
                    ],
                    params: [
                        item.material as f32,
                        emissive,
                        if replace { 1.0 } else { 0.0 },
                        0.0,
                    ],
                };
                if transparent {
                    self.blend_scratch
                        .push((center.distance_squared(cam_pos), item.mesh, raw));
                } else {
                    push_draw(&mut self.draws, item.mesh, self.instance_data.len() as u32);
                    self.instance_data.push(raw);
                }
            }
        }
        self.opaque_draws = self.draws.len();
        self.blend_scratch
            .sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
        for (_, mesh, raw) in &self.blend_scratch {
            if self.draws.len() == self.opaque_draws {
                self.draws.push(Draw {
                    mesh: *mesh,
                    first: self.instance_data.len() as u32,
                    count: 1,
                });
            } else {
                push_draw(&mut self.draws, *mesh, self.instance_data.len() as u32);
            }
            self.instance_data.push(*raw);
        }
        if !self.instance_data.is_empty() {
            queue.write_buffer(
                &self.instance_buf,
                0,
                bytemuck::cast_slice(&self.instance_data),
            );
        }
        (
            self.draws.len() as u32,
            self.instance_data.len() as u32,
            culled,
        )
    }

    pub fn draw_opaque<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(pass, &self.opaque_pipeline, 0..self.opaque_draws);
    }

    pub fn draw_transparent<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(
            pass,
            &self.blend_pipeline,
            self.opaque_draws..self.draws.len(),
        );
    }

    fn draw_range<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        pipeline: &'a wgpu::RenderPipeline,
        range: std::ops::Range<usize>,
    ) {
        if range.is_empty() {
            return;
        }
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, &self.bind_group, &[]);
        pass.set_vertex_buffer(1, self.instance_buf.slice(..));
        let mut bound = u32::MAX;
        for d in &self.draws[range] {
            let m = &self.meshes[d.mesh as usize];
            if bound != d.mesh {
                pass.set_vertex_buffer(0, m.vertices.slice(..));
                pass.set_index_buffer(m.indices.slice(..), wgpu::IndexFormat::Uint32);
                bound = d.mesh;
            }
            pass.draw_indexed(0..m.index_count, 0, d.first..d.first + d.count);
        }
    }
}

fn build_pipelines(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> (wgpu::RenderPipeline, wgpu::RenderPipeline) {
    let vertex_attrs = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2];
    let pipeline = |blend: bool| {
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(if blend { "mesh-blend" } else { "mesh-opaque" }),
            layout: Some(pl),
            vertex: wgpu::VertexState {
                module,
                entry_point: Some("vs_mesh"),
                compilation_options: Default::default(),
                buffers: &[
                    Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<Vertex>() as u64,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &vertex_attrs,
                    }),
                    Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<InstanceRaw>() as u64,
                        step_mode: wgpu::VertexStepMode::Instance,
                        attributes: &InstanceRaw::ATTRS,
                    }),
                ],
            },
            primitive: wgpu::PrimitiveState {
                cull_mode: if blend { None } else { Some(wgpu::Face::Back) },
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(!blend),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: wgpu::MultisampleState {
                count: samples,
                ..Default::default()
            },
            fragment: Some(wgpu::FragmentState {
                module,
                entry_point: Some("fs_mesh"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: HDR_FORMAT,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        })
    };
    (pipeline(false), pipeline(true))
}

/// Scale from spec light intensities to shader radiance (Three.js-like:
/// a white directional light of intensity 1 gives `base / PI` at normal incidence).
const LIGHT_SCALE: f32 = 1.0;
/// Ambient lights fill gently; the environment carries most indirect light.
const AMBIENT_SCALE: f32 = 0.5;

fn push_draw(draws: &mut Vec<Draw>, mesh: u32, first: u32) {
    match draws.last_mut() {
        Some(d) if d.mesh == mesh && d.first + d.count == first => d.count += 1,
        _ => draws.push(Draw {
            mesh,
            first,
            count: 1,
        }),
    }
}

fn light_raw(
    kind: f32,
    pos: Vec3,
    dir: Vec3,
    range: f32,
    color: motion_sdk_spec::Color,
    intensity: f32,
    cone: [f32; 2],
) -> LightRaw {
    let c = linear(color);
    let d = dir.normalize_or(Vec3::NEG_Y);
    LightRaw {
        pos_type: [pos.x, pos.y, pos.z, kind],
        dir_range: [d.x, d.y, d.z, range],
        color: [c[0] * intensity, c[1] * intensity, c[2] * intensity, 0.0],
        cone: [cone[0], cone[1], 0.0, 0.0],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frustum_culls_spheres_behind_and_beside() {
        let proj =
            glam::camera::rh::proj::directx::perspective(60f32.to_radians(), 1.0, 0.1, 100.0);
        let view =
            glam::camera::rh::view::look_at_mat4(Vec3::new(0.0, 0.0, 5.0), Vec3::ZERO, Vec3::Y);
        let f = Frustum::from_view_proj(proj * view);
        assert!(f.sphere_visible(Vec3::ZERO, 0.5));
        assert!(
            !f.sphere_visible(Vec3::new(0.0, 0.0, 10.0), 0.5),
            "behind camera"
        );
        assert!(
            !f.sphere_visible(Vec3::new(50.0, 0.0, 0.0), 0.5),
            "far right"
        );
        assert!(
            f.sphere_visible(Vec3::new(4.0, 0.0, 0.0), 2.0),
            "straddles edge"
        );
        assert!(
            !f.sphere_visible(Vec3::new(0.0, 0.0, -200.0), 1.0),
            "beyond far"
        );
    }
}
