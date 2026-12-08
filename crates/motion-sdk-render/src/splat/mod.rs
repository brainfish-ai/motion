//! Gaussian splats (`splats` on nodes), an opt-in feature.
//!
//! Each splat is an instanced camera-facing quad. The vertex shader
//! projects the splat's 3D covariance to a 2D ellipse (EWA splatting) and
//! the fragment shader evaluates the Gaussian. Soft splats are blended
//! back to front (sorted on the CPU every frame the view changes); solid
//! ones (`falloff` 0) are opaque discs that write depth, with no sorting.
//!
//! Credits: the splat projection follows the 3D Gaussian Splatting paper
//! and `sparkjsdev/spark` (MIT); procedural splats from signed-distance
//! shapes follow `cobanov/pixelart-gaussiansplat` (MIT). See
//! `THIRD_PARTY.md`.

mod bake;
pub mod load;

use std::collections::HashMap;
use std::sync::Arc;

use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};
use motion_sdk_core::{FrameState, SceneGraph};
use motion_sdk_spec::Scene;

use crate::{working, DEPTH_FORMAT, HDR_FORMAT};

/// One splat on the GPU: centre, the six unique entries of the 3D
/// covariance (xx xy xz, yy yz zz) and linear colour with opacity.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Pod, Zeroable)]
pub struct RawSplat {
    pub center: [f32; 3],
    pub cov_a: [f32; 3],
    pub cov_b: [f32; 3],
    pub color: [f32; 4],
}

impl RawSplat {
    const ATTRS: [wgpu::VertexAttribute; 4] = wgpu::vertex_attr_array![
        0 => Float32x3, 1 => Float32x3, 2 => Float32x3, 3 => Float32x4
    ];

    /// A surface disc: standard deviation `tangent` across the surface
    /// and `normal` along it.
    pub(crate) fn new(center: Vec3, n: Vec3, tangent: f32, normal: f32, color: [f32; 4]) -> Self {
        let (t2, n2) = (tangent * tangent, normal * normal);
        let k = n2 - t2;
        Self {
            center: center.to_array(),
            cov_a: [t2 + k * n.x * n.x, k * n.x * n.y, k * n.x * n.z],
            cov_b: [t2 + k * n.y * n.y, k * n.y * n.z, t2 + k * n.z * n.z],
            color,
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct SplatUniform {
    view: [[f32; 4]; 4],
    proj: [[f32; 4]; 4],
    model: [[f32; 4]; 4],
    /// Viewport width and height in pixels, falloff, opacity.
    params: [f32; 4],
    /// Size multiplier, fog start distance, then padding.
    extra: [f32; 4],
    /// Tint times 2^exposure (rgb), saturation.
    look: [f32; 4],
    /// Fog colour (rgb, working space) and density (0: no fog).
    fog: [f32; 4],
}

/// A cloud sampled from models that play a clip: where each bound splat
/// sits on its model, re-placed whenever scene time moves.
struct Skin {
    binds: Arc<Vec<bake::Bind>>,
    /// Per mesh input (as baked); `None` for inputs that don't play.
    inputs: Vec<Option<SkinInput>>,
    posed: Vec<Vec<crate::geometry::Vertex>>,
    /// Scene time the splats were last placed for.
    at: Option<f32>,
}

struct SkinInput {
    model: Arc<crate::model::Model>,
    name: Option<String>,
    fit: Option<f32>,
    clip: usize,
    anim: motion_sdk_spec::ModelAnimation,
    position: Vec3,
    rot: glam::Mat3,
    scale: f32,
}

impl Skin {
    /// Move the bound splats in `base` to their surface at scene `time`.
    /// Returns whether anything moved.
    fn place(&mut self, time: f32, base: &mut [RawSplat]) -> bool {
        if self.at == Some(time) {
            return false;
        }
        self.at = Some(time);
        for (k, inp) in self.inputs.iter().enumerate() {
            if let Some(i) = inp {
                let a = &i.anim;
                i.model.posed(
                    i.name.as_deref(),
                    i.fit,
                    i.clip,
                    a.offset + time * a.speed,
                    a.looped,
                    &mut self.posed[k],
                );
            }
        }
        for b in self.binds.iter() {
            let (Some(Some(i)), Some(v)) = (
                self.inputs.get(b.input as usize),
                self.posed.get(b.input as usize),
            ) else {
                continue;
            };
            let Some(s) = base.get_mut(b.slot as usize) else {
                continue;
            };
            let [Some(v0), Some(v1), Some(v2)] = b.tri.map(|t| v.get(t as usize)) else {
                continue;
            };
            let mix = |f: fn(&crate::geometry::Vertex) -> [f32; 3]| {
                Vec3::from(f(v0)) * (1.0 - b.u - b.w)
                    + Vec3::from(f(v1)) * b.u
                    + Vec3::from(f(v2)) * b.w
            };
            let p = i.position + i.rot * (mix(|v| v.position) * i.scale);
            let n = (i.rot * mix(|v| v.normal))
                .try_normalize()
                .unwrap_or(Vec3::Y);
            *s = RawSplat::new(p, n, b.size[0], b.size[1], s.color);
        }
        true
    }
}

/// A baked cloud and the bindings of its splats on playing models.
type Baked = (Arc<Vec<RawSplat>>, Arc<Vec<bake::Bind>>);

struct Item {
    node: u32,
    skin: Option<Skin>,
    base: Arc<Vec<RawSplat>>,
    falloff: f32,
    scale: f32,
    opacity: f32,
    look: [f32; 4],
    fog: bool,
    buffer: wgpu::Buffer,
    uniform: wgpu::Buffer,
    group: wgpu::BindGroup,
    /// Soft splats, back to front.
    sorted: Vec<RawSplat>,
    keys: Vec<u16>,
    order: Vec<u32>,
    scratch: Vec<u32>,
    /// The model-view the order was computed for.
    last: Option<Mat4>,
    /// Middle of the cloud, in node space, to order clouds by depth.
    middle: Vec3,
    /// View depth of the middle this frame (more negative is farther).
    depth: f32,
    live: bool,
    dirty: std::cell::Cell<bool>,
    uni: SplatUniform,
}

impl Item {
    fn hard(&self) -> bool {
        self.falloff <= 0.0
    }
}

pub(crate) struct SplatPass {
    module: wgpu::ShaderModule,
    layout: wgpu::PipelineLayout,
    bgl: wgpu::BindGroupLayout,
    hard: wgpu::RenderPipeline,
    soft: wgpu::RenderPipeline,
    samples: u32,
    items: Vec<Item>,
    /// Items far to near, for this frame.
    order: Vec<usize>,
    /// Procedural splats already baked, by node and spec, with the
    /// bindings of splats on models that play a clip.
    baked: HashMap<String, Baked>,
    /// Loaded files by `src` (colours converted to the working space).
    files: HashMap<String, Arc<Vec<RawSplat>>>,
    /// Loaded glTF models by `src`, for `meshes`.
    models: HashMap<String, Arc<crate::model::Model>>,
    wanted: Vec<String>,
    legacy: bool,
}

fn pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    layout: &wgpu::PipelineLayout,
    samples: u32,
    hard: bool,
) -> wgpu::RenderPipeline {
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(if hard { "splats-hard" } else { "splats-soft" }),
        layout: Some(layout),
        vertex: wgpu::VertexState {
            module,
            entry_point: Some("vs_splat"),
            compilation_options: Default::default(),
            buffers: &[Some(wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<RawSplat>() as u64,
                step_mode: wgpu::VertexStepMode::Instance,
                attributes: &RawSplat::ATTRS,
            })],
        },
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::TriangleStrip,
            ..Default::default()
        },
        depth_stencil: Some(wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(hard),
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
            entry_point: Some(if hard { "fs_hard" } else { "fs_splat" }),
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
}

impl SplatPass {
    pub fn new(device: &wgpu::Device, samples: u32) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("splats"),
            source: wgpu::ShaderSource::Wgsl(crate::shader!("splat.wgsl").into()),
        });
        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("splats"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("splats"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });
        Self {
            hard: pipeline(device, &module, &layout, samples, true),
            soft: pipeline(device, &module, &layout, samples, false),
            module,
            layout,
            bgl,
            samples,
            items: Vec::new(),
            order: Vec::new(),
            baked: HashMap::new(),
            files: HashMap::new(),
            models: HashMap::new(),
            wanted: Vec::new(),
            legacy: false,
        }
    }

    pub fn ensure_samples(&mut self, device: &wgpu::Device, samples: u32) {
        if samples != self.samples {
            self.hard = pipeline(device, &self.module, &self.layout, samples, true);
            self.soft = pipeline(device, &self.module, &self.layout, samples, false);
            self.samples = samples;
        }
    }

    /// Files the scene's splats name that are not loaded yet.
    pub fn missing(&self) -> &[String] {
        &self.wanted
    }

    /// Decode a `.ply`, `.splat` or glTF/GLB (for `meshes`) file for `src`.
    pub fn insert_file(&mut self, src: &str, bytes: &[u8]) -> Result<usize, String> {
        let head = bytes.iter().find(|b| !b.is_ascii_whitespace());
        if bytes.starts_with(b"glTF") || head == Some(&b'{') {
            let mut none =
                |u: &str| Err(format!("`{u}`: use a .glb or embed buffers as data URIs"));
            let model = crate::model::Model::parse(bytes, &mut none)?;
            let n = model.triangle_count();
            self.models.insert(src.to_string(), Arc::new(model));
            return Ok(n);
        }
        let mut splats = load::read(src, bytes)?;
        if !self.legacy {
            for s in &mut splats {
                for c in &mut s.color[..3] {
                    *c = crate::srgb_to_linear(*c);
                }
            }
        }
        let n = splats.len();
        self.files.insert(src.to_string(), Arc::new(splats));
        Ok(n)
    }

    pub fn rebuild(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
    ) {
        self.legacy = scene.post.color_management == motion_sdk_spec::ColorManagement::Legacy;
        self.items.clear();
        self.wanted.clear();
        let mut keep = Vec::new();
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(sp) = scene.nodes.get(id).and_then(|n| n.splats.as_ref()) else {
                continue;
            };
            let mut all: Vec<RawSplat> = Vec::new();
            let mut base: Option<Arc<Vec<RawSplat>>> = None;
            let mut skin: Option<Skin> = None;
            let mut inputs: Vec<bake::MeshInput> = Vec::new();
            let mut skins: Vec<Option<SkinInput>> = Vec::new();
            for m in &sp.meshes {
                let Some(model) = self.models.get(&m.src) else {
                    if !self.wanted.contains(&m.src) {
                        self.wanted.push(m.src.clone());
                    }
                    continue;
                };
                let names: Vec<Option<&String>> = if m.parts.is_empty() {
                    vec![None]
                } else {
                    m.parts.keys().map(Some).collect()
                };
                for name in names {
                    inputs.push(bake::MeshInput {
                        data: model.select(name.map(String::as_str), m.fit),
                        spec: m,
                        part: name.map(|n| m.parts[n].clone()).unwrap_or_default(),
                    });
                    skins.push(m.animation.as_ref().and_then(|a| {
                        Some(SkinInput {
                            clip: model.clip(a.clip.as_deref())?,
                            model: model.clone(),
                            name: name.cloned(),
                            fit: m.fit,
                            anim: a.clone(),
                            position: Vec3::from(m.position),
                            rot: bake::euler(m.rotation),
                            scale: m.scale,
                        })
                    }));
                }
            }
            if !sp.shapes.is_empty() || !inputs.is_empty() {
                let key = format!(
                    "{id}\u{0}{:?}\u{0}{}\u{0}{}",
                    sp.shapes, sp.spacing, sp.falloff
                ) + &format!(
                    "{:?}{}{:?}{}",
                    sp.light,
                    self.legacy,
                    sp.meshes,
                    inputs.len()
                );
                let legacy = self.legacy;
                let (cloud, binds) = self
                    .baked
                    .entry(key.clone())
                    .or_insert_with(|| {
                        let mut out = Vec::new();
                        let mut binds = Vec::new();
                        bake::sample(
                            &sp.shapes,
                            sp.spacing,
                            sp.falloff,
                            sp.light.as_ref(),
                            &|c| working(c, legacy),
                            &mut out,
                        );
                        bake::sample_meshes(
                            &inputs,
                            &sp.shapes,
                            sp.spacing,
                            sp.falloff,
                            sp.light.as_ref(),
                            &|c| working(c, legacy),
                            &mut out,
                            &mut binds,
                        );
                        (Arc::new(out), Arc::new(binds))
                    })
                    .clone();
                keep.push(key);
                base = Some(cloud);
                if !binds.is_empty() {
                    skin = Some(Skin {
                        binds,
                        posed: skins.iter().map(|_| Vec::new()).collect(),
                        inputs: skins,
                        at: None,
                    });
                }
            }
            let file = sp.src.as_ref().and_then(|s| {
                let f = self.files.get(s).cloned();
                if f.is_none() && !self.wanted.contains(s) {
                    self.wanted.push(s.clone());
                }
                f
            });
            let cloud = match (base, file) {
                (Some(a), Some(b)) => {
                    all.extend(a.iter());
                    all.extend(b.iter());
                    Arc::new(all)
                }
                (Some(a), None) | (None, Some(a)) => a,
                (None, None) => continue,
            };
            if cloud.is_empty() {
                continue;
            }
            let mut item = Self::item(device, queue, &self.bgl, i as u32, cloud, sp, self.legacy);
            item.skin = skin;
            self.items.push(item);
        }
        self.baked.retain(|k, _| keep.contains(k));
    }

    fn item(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        bgl: &wgpu::BindGroupLayout,
        node: u32,
        base: Arc<Vec<RawSplat>>,
        sp: &motion_sdk_spec::Splats,
        legacy: bool,
    ) -> Item {
        let gain = sp.exposure.clamp(-4.0, 4.0).exp2();
        let tint = working(sp.tint, legacy);
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("splats"),
            size: (base.len() * std::mem::size_of::<RawSplat>()) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("splat-uniform"),
            size: std::mem::size_of::<SplatUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("splats"),
            layout: bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform.as_entire_binding(),
            }],
        });
        let hard = sp.falloff <= 0.0;
        if hard {
            queue.write_buffer(&buffer, 0, bytemuck::cast_slice(&base));
        }
        let n = base.len();
        let middle = middle(&base);
        Item {
            node,
            skin: None,
            falloff: sp.falloff,
            scale: sp.scale,
            opacity: sp.opacity,
            look: [
                tint[0] * gain,
                tint[1] * gain,
                tint[2] * gain,
                sp.saturation.clamp(0.0, 2.0),
            ],
            fog: sp.fog,
            buffer,
            uniform,
            group,
            sorted: if hard {
                Vec::new()
            } else {
                Vec::with_capacity(n)
            },
            keys: Vec::new(),
            order: Vec::new(),
            scratch: Vec::new(),
            base,
            last: None,
            middle,
            depth: 0.0,
            live: false,
            dirty: std::cell::Cell::new(true),
            uni: Zeroable::zeroed(),
        }
    }

    /// Place and sort for this frame. `viewport` is the render target size.
    pub fn build(&mut self, frame: &FrameState, view: Mat4, proj: Mat4, viewport: [u32; 2]) {
        for it in &mut self.items {
            let i = it.node as usize;
            let opacity = frame.world_opacity.get(i).copied().unwrap_or(1.0) * it.opacity;
            it.live = frame.world_visible.get(i).copied().unwrap_or(true) && opacity > 0.0;
            if !it.live {
                continue;
            }
            let model = frame.world.get(i).copied().unwrap_or(Mat4::IDENTITY);
            it.uni = SplatUniform {
                view: view.to_cols_array_2d(),
                proj: proj.to_cols_array_2d(),
                model: model.to_cols_array_2d(),
                params: [viewport[0] as f32, viewport[1] as f32, it.falloff, opacity],
                extra: [it.scale, 0.0, 0.0, 0.0],
                look: it.look,
                fog: [0.0; 4],
            };
            if let Some(sk) = &mut it.skin {
                if sk.place(
                    frame.time as f32,
                    Arc::make_mut(&mut it.base).as_mut_slice(),
                ) {
                    it.middle = middle(&it.base);
                    it.last = None;
                    it.dirty.set(true);
                }
            }
            if it.hard() {
                continue;
            }
            let mv = view * model;
            it.depth = mv.transform_point3(it.middle).z;
            if it.last == Some(mv) {
                continue;
            }
            it.last = Some(mv);
            sort_back_to_front(it, mv);
            it.dirty.set(true);
        }
        // Soft clouds blend over each other, so draw them far to near.
        self.order.clear();
        self.order
            .extend((0..self.items.len()).filter(|&i| self.items[i].live && !self.items[i].hard()));
        let items = &self.items;
        self.order
            .sort_by(|&a, &b| items[a].depth.total_cmp(&items[b].depth));
    }

    /// `fog` is the scene fog's colour and density, `fog_start` the
    /// distance it starts at (the meshes' fog, so both fade alike).
    pub fn upload(&self, queue: &wgpu::Queue, fog: [f32; 4], fog_start: f32) {
        for it in &self.items {
            if !it.live {
                continue;
            }
            let mut uni = it.uni;
            if it.fog {
                uni.fog = fog;
                uni.extra[1] = fog_start;
            }
            queue.write_buffer(&it.uniform, 0, bytemuck::bytes_of(&uni));
            if it.dirty.get() {
                let data = if it.hard() {
                    &it.base[..]
                } else {
                    &it.sorted[..]
                };
                queue.write_buffer(&it.buffer, 0, bytemuck::cast_slice(data));
                it.dirty.set(false);
            }
        }
    }

    pub fn draw_calls(&self) -> u32 {
        self.items.iter().filter(|i| i.live).count() as u32
    }

    /// Solid splats, with the opaque meshes.
    pub fn draw_hard<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw(pass, true);
    }

    /// Soft splats, with the transparent things.
    pub fn draw_soft<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw(pass, false);
    }

    fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, hard: bool) {
        pass.set_pipeline(if hard { &self.hard } else { &self.soft });
        let one = |it: &'a Item, pass: &mut wgpu::RenderPass<'a>| {
            pass.set_bind_group(0, &it.group, &[]);
            pass.set_vertex_buffer(0, it.buffer.slice(..));
            pass.draw(0..4, 0..it.base.len() as u32);
        };
        if hard {
            for it in self.items.iter().filter(|i| i.live && i.hard()) {
                one(it, pass);
            }
        } else {
            for &i in &self.order {
                one(&self.items[i], pass);
            }
        }
    }
}

/// Middle of the splats' bounding box.
fn middle(splats: &[RawSplat]) -> Vec3 {
    let (mut lo, mut hi) = (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN));
    for s in splats {
        let c = Vec3::from(s.center);
        lo = lo.min(c);
        hi = hi.max(c);
    }
    if splats.is_empty() {
        Vec3::ZERO
    } else {
        (lo + hi) * 0.5
    }
}

/// Order the item's splats far to near by view depth (a two-pass counting
/// sort on 16-bit depth; stable, so equal depths keep a fixed order).
fn sort_back_to_front(it: &mut Item, mv: Mat4) {
    let n = it.base.len();
    let row = mv.row(2);
    let depth =
        |s: &RawSplat| row.x * s.center[0] + row.y * s.center[1] + row.z * s.center[2] + row.w;
    let (mut lo, mut hi) = (f32::MAX, f32::MIN);
    for s in it.base.iter() {
        let d = depth(s);
        lo = lo.min(d);
        hi = hi.max(d);
    }
    it.keys.clear();
    let span = (hi - lo).max(1e-9);
    // View-space z is negative in front of the camera: smallest (most
    // negative) is the farthest, which draws first.
    it.keys.extend(
        it.base
            .iter()
            .map(|s| ((depth(s) - lo) / span * 65535.0) as u16),
    );
    it.order.clear();
    it.order.extend(0..n as u32);
    it.scratch.clear();
    it.scratch.resize(n, 0);
    for shift in [0u32, 8] {
        let mut count = [0u32; 257];
        for &i in &it.order {
            count[((it.keys[i as usize] >> shift) & 0xff) as usize + 1] += 1;
        }
        for k in 0..256 {
            count[k + 1] += count[k];
        }
        for &i in &it.order {
            let b = ((it.keys[i as usize] >> shift) & 0xff) as usize;
            it.scratch[count[b] as usize] = i;
            count[b] += 1;
        }
        std::mem::swap(&mut it.order, &mut it.scratch);
    }
    it.sorted.clear();
    it.sorted
        .extend(it.order.iter().map(|&i| it.base[i as usize]));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disc_covariance_is_flat_along_the_normal() {
        let s = RawSplat::new(Vec3::ZERO, Vec3::Y, 0.1, 0.01, [1.0; 4]);
        assert!((s.cov_a[0] - 0.01).abs() < 1e-7); // xx = t^2
        assert!((s.cov_b[0] - 1e-4).abs() < 1e-7); // yy = n^2
        assert_eq!(s.cov_a[1], 0.0);
    }
}
