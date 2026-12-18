//! Sprite pass: text glyph quads and particle billboards, batched into a
//! single instanced draw.

use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};
use motion_sdk_core::{FrameState, SceneGraph};
use motion_sdk_spec::{
    LoopMode, Material, MaterialPreset, Scene, TextAnimation, TextAnimationPreset,
    PRESET_REF_PREFIX,
};

use crate::particles::System;
use crate::text::{Atlas, GlyphQuad, ATLAS_SIZE};
use crate::{working, DEPTH_FORMAT, HDR_FORMAT};

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct SpriteRaw {
    m: [[f32; 4]; 4],
    rect: [f32; 4],
    uv: [f32; 4],
    color: [f32; 4],
    style: [f32; 4],
    /// 2D clip region (see clip.rs).
    clip: [[f32; 4]; 2],
}

impl SpriteRaw {
    const ATTRS: [wgpu::VertexAttribute; 10] = wgpu::vertex_attr_array![
        0 => Float32x4, 1 => Float32x4, 2 => Float32x4, 3 => Float32x4,
        4 => Float32x4, 5 => Float32x4, 6 => Float32x4, 7 => Float32x4,
        8 => Float32x4, 9 => Float32x4
    ];
}

struct TextItem {
    node: u32,
    quads: Vec<GlyphQuad>,
    color: [f32; 3],
    size: f32,
    anim: Option<TextAnimation>,
    clip: crate::clip::ClipSpec,
    #[cfg(feature = "motion-graphics")]
    dynamic: Option<Box<DynamicText>>,
    /// Outline colour (working space) and width in world units.
    #[cfg(feature = "motion-graphics")]
    outline: Option<([f32; 3], f32)>,
    /// Drawn after the stylise pass (node `overlay`, or an ancestor's).
    #[cfg(feature = "stylise")]
    overlay: bool,
}

/// Directions a text outline is stamped in, behind the letters.
#[cfg(feature = "motion-graphics")]
const OUTLINE_TAPS: usize = 16;

/// Content that changes over time, re-laid out when the string changes.
#[cfg(feature = "motion-graphics")]
struct DynamicText {
    spec: motion_sdk_spec::TextDynamic,
    /// The node's own `content`.
    base: String,
    /// The text as currently laid out (content = what is shown).
    text: motion_sdk_spec::Text,
    scratch: String,
    /// When the shown string appeared, if the entrance replays from there.
    since: Option<f64>,
}

struct ParticleItem {
    node: u32,
    system: System,
    /// Trails: the node's world matrix `j / TRAIL_SAMPLES` of the trail span ago.
    history: Vec<Mat4>,
}

/// Past transforms sampled per frame for trail particles.
pub(crate) const TRAIL_SAMPLES: usize = 24;

pub(crate) struct SpritePass {
    module: wgpu::ShaderModule,
    layout: wgpu::PipelineLayout,
    pipeline: wgpu::RenderPipeline,
    samples: u32,
    frame_group: wgpu::BindGroup,
    atlas_group: wgpu::BindGroup,
    #[cfg(all(feature = "print", feature = "lit-particles"))]
    atlas_layout: wgpu::BindGroupLayout,
    #[cfg(all(feature = "print", feature = "lit-particles"))]
    sampler: wgpu::Sampler,
    atlas_tex: wgpu::Texture,
    atlas: Atlas,
    texts: Vec<TextItem>,
    particles: Vec<ParticleItem>,
    instances: Vec<SpriteRaw>,
    buffer: wgpu::Buffer,
    capacity: usize,
    count: u32,
    /// Instances from here to `overlay_start` are lit particles (drawn after
    /// transparent meshes so sky domes and water sit behind dust plumes).
    #[cfg(feature = "lit-particles")]
    lit_start: u32,
    /// Instances from here on are overlay text.
    overlay_start: u32,
    /// Legacy color management: colors are used as-is.
    legacy: bool,
}

fn sprite_buffer(device: &wgpu::Device, capacity: usize) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("sprites"),
        size: (capacity.max(1) * std::mem::size_of::<SpriteRaw>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

fn build_pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    layout: &wgpu::PipelineLayout,
    samples: u32,
) -> wgpu::RenderPipeline {
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("sprites"),
        layout: Some(layout),
        vertex: wgpu::VertexState {
            module,
            entry_point: Some("vs_sprite"),
            compilation_options: Default::default(),
            buffers: &[Some(wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<SpriteRaw>() as u64,
                step_mode: wgpu::VertexStepMode::Instance,
                attributes: &SpriteRaw::ATTRS,
            })],
        },
        primitive: Default::default(),
        depth_stencil: Some(wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(false),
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
            entry_point: Some("fs_sprite"),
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

fn ease_out_cubic(x: f32) -> f32 {
    1.0 - (1.0 - x).powi(3)
}

/// Height above rest, in cap heights, of a `drop_in` letter `local` seconds
/// into its entrance: falls from 1.5 and bounces to rest over 0.7 s.
#[cfg(feature = "text3d")]
pub(crate) fn drop_height(local: f64) -> f32 {
    let p = (local / 0.7).clamp(0.0, 1.0) as f32;
    // Ease-out bounce.
    let (n, d) = (7.5625, 2.75);
    let b = if p < 1.0 / d {
        n * p * p
    } else if p < 2.0 / d {
        let q = p - 1.5 / d;
        n * q * q + 0.75
    } else if p < 2.5 / d {
        let q = p - 2.25 / d;
        n * q * q + 0.9375
    } else {
        let q = p - 2.625 / d;
        n * q * q + 0.984375
    };
    1.5 * (1.0 - b)
}

pub(crate) fn back_out(x: f32) -> f32 {
    let c1 = 1.70158;
    let c3 = c1 + 1.0;
    1.0 + c3 * (x - 1.0).powi(3) + c1 * (x - 1.0).powi(2)
}

/// Per-glyph entrance state: (alpha, scale, flip, y offset in sizes).
pub fn glyph_anim(anim: Option<&TextAnimation>, index: u32, t: f64) -> (f32, f32, f32, f32) {
    let Some(a) = anim else {
        return (1.0, 1.0, 1.0, 0.0);
    };
    let local = t - a.start - index as f64 * a.stagger;
    let p = (local / 0.45).clamp(0.0, 1.0) as f32;
    let e = ease_out_cubic(p);
    match a.preset {
        TextAnimationPreset::Typewriter => (if local >= 0.0 { 1.0 } else { 0.0 }, 1.0, 1.0, 0.0),
        TextAnimationPreset::FadeUp => (e, 1.0, 1.0, -(1.0 - e) * 0.35),
        TextAnimationPreset::PopIn => ((p * 3.0).min(1.0), back_out(p).max(0.0), 1.0, 0.0),
        TextAnimationPreset::BlurIn => (e * e, 1.0 + (1.0 - e) * 0.3, 1.0, 0.0),
        TextAnimationPreset::SplitFlip => ((p * 4.0).min(1.0), 1.0, e, 0.0),
        // The 3D entrances, drawn flat: a squash for the turns, a fall for
        // the drop.
        #[cfg(feature = "text3d")]
        TextAnimationPreset::FlipIn | TextAnimationPreset::SpinIn => {
            ((p * 3.0).min(1.0), 1.0, back_out(p).max(0.0), 0.0)
        }
        #[cfg(feature = "text3d")]
        TextAnimationPreset::DropIn => ((p * 4.0).min(1.0), 1.0, 1.0, drop_height(local)),
        #[allow(unreachable_patterns)]
        _ => ((p * 3.0).min(1.0), back_out(p).max(0.0), 1.0, 0.0),
    }
}

impl SpritePass {
    pub fn new(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        frame_buf: &wgpu::Buffer,
        shadow_view: &wgpu::TextureView,
        shadow_sampler: &wgpu::Sampler,
        #[cfg(all(feature = "print", feature = "lit-particles"))] depth_view: &wgpu::TextureView,
        samples: u32,
    ) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("sprite"),
            #[cfg(feature = "motion-graphics")]
            source: wgpu::ShaderSource::Wgsl(
                crate::clip::splice(crate::shader!("sprite.wgsl")).into(),
            ),
            #[cfg(not(feature = "motion-graphics"))]
            source: wgpu::ShaderSource::Wgsl(crate::shader!("sprite.wgsl").into()),
        });
        let frame_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("sprite-frame"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    #[cfg(feature = "lit-particles")]
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    #[cfg(not(feature = "lit-particles"))]
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                #[cfg(feature = "lit-particles")]
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                #[cfg(feature = "lit-particles")]
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
            ],
        });
        let atlas_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("sprite-atlas"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                #[cfg(all(feature = "print", feature = "lit-particles"))]
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("sprite"),
            bind_group_layouts: &[Some(&frame_layout), Some(&atlas_layout)],
            immediate_size: 0,
        });
        #[cfg(not(feature = "lit-particles"))]
        let _ = (shadow_view, shadow_sampler);
        let frame_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sprite-frame"),
            layout: &frame_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: frame_buf.as_entire_binding(),
                },
                #[cfg(feature = "lit-particles")]
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(shadow_view),
                },
                #[cfg(feature = "lit-particles")]
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(shadow_sampler),
                },
            ],
        });
        let atlas_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("glyph-atlas"),
            size: wgpu::Extent3d {
                width: ATLAS_SIZE,
                height: ATLAS_SIZE,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("atlas"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let atlas_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sprite-atlas"),
            layout: &atlas_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &atlas_tex.create_view(&Default::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&sampler),
                },
                #[cfg(all(feature = "print", feature = "lit-particles"))]
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(depth_view),
                },
            ],
        });
        let pipeline = build_pipeline(device, &module, &layout, samples);
        let mut pass = Self {
            module,
            layout,
            pipeline,
            samples,
            frame_group,
            atlas_group,
            #[cfg(all(feature = "print", feature = "lit-particles"))]
            atlas_layout,
            #[cfg(all(feature = "print", feature = "lit-particles"))]
            sampler,
            atlas_tex,
            atlas: Atlas::new(),
            texts: Vec::new(),
            particles: Vec::new(),
            instances: Vec::new(),
            buffer: sprite_buffer(device, 256),
            capacity: 256,
            count: 0,
            #[cfg(feature = "lit-particles")]
            lit_start: 0,
            overlay_start: 0,
            legacy: false,
        };
        pass.upload_atlas(queue);
        pass
    }

    pub fn ensure_samples(&mut self, device: &wgpu::Device, samples: u32) {
        if samples != self.samples {
            self.pipeline = build_pipeline(device, &self.module, &self.layout, samples);
            self.samples = samples;
        }
    }

    fn upload_atlas(&mut self, queue: &wgpu::Queue) {
        if !self.atlas.dirty {
            return;
        }
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.atlas_tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &self.atlas.data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(ATLAS_SIZE),
                rows_per_image: Some(ATLAS_SIZE),
            },
            wgpu::Extent3d {
                width: ATLAS_SIZE,
                height: ATLAS_SIZE,
                depth_or_array_layers: 1,
            },
        );
        self.atlas.dirty = false;
    }

    pub fn atlas_mut(&mut self) -> &mut Atlas {
        &mut self.atlas
    }

    pub fn missing_fonts(&self) -> u32 {
        self.atlas.missing
    }

    /// Rebuild text layouts and particle systems (on structure/content changes).
    pub fn rebuild(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
    ) {
        self.texts.clear();
        self.particles.clear();
        self.legacy = scene.post.color_management == motion_sdk_spec::ColorManagement::Legacy;
        self.atlas.missing = 0;
        let mut total = 0usize;
        let period =
            (scene.timeline.loop_mode == LoopMode::Loop).then_some(scene.timeline.duration);
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(node) = scene.nodes.get(id) else {
                continue;
            };
            // Extruded text is drawn by the mesh pass; its font still has
            // to be asked for.
            #[cfg(feature = "text3d")]
            let text = match &node.text {
                Some(t) if crate::text3d::extruded(t) => {
                    if !self.atlas.fonts().contains(t.font) {
                        self.atlas.missing |= 1 << crate::text::font_index(t.font);
                    }
                    None
                }
                t => t.as_ref(),
            };
            #[cfg(not(feature = "text3d"))]
            let text = node.text.as_ref();
            if let Some(text) = text {
                let mut quads = Vec::new();
                self.atlas.layout(text, &mut quads);
                total += quads.len();
                // Rasterise every glyph a dynamic text can show now, and make
                // room for its longest string.
                #[cfg(feature = "motion-graphics")]
                let dynamic = text.dynamic.as_ref().map(|d| {
                    let mut probe = text.clone();
                    let mut scratch = Vec::new();
                    let mut most = quads.len();
                    for c in d.candidates(&text.content) {
                        probe.content = c;
                        scratch.clear();
                        self.atlas.layout(&probe, &mut scratch);
                        most = most.max(scratch.len());
                    }
                    total += most - quads.len();
                    #[cfg(feature = "motion-graphics")]
                    if text.stroke.is_some() {
                        total += (most - quads.len()) * OUTLINE_TAPS;
                    }
                    probe.content = text.content.clone();
                    Box::new(DynamicText {
                        spec: d.clone(),
                        base: text.content.clone(),
                        text: probe,
                        scratch: String::new(),
                        since: None,
                    })
                });
                #[cfg(feature = "motion-graphics")]
                let outline = text.stroke.as_ref().map(|o| {
                    total += quads.len() * OUTLINE_TAPS;
                    let c = working(o.color, self.legacy);
                    ([c[0], c[1], c[2]], o.width)
                });
                self.texts.push(TextItem {
                    node: i as u32,
                    quads,
                    color: text_color(scene, text.material.as_deref(), self.legacy),
                    size: text.size,
                    anim: text.animate_in.clone(),
                    clip: crate::clip::find(scene, graph, i),
                    #[cfg(feature = "motion-graphics")]
                    dynamic,
                    #[cfg(feature = "motion-graphics")]
                    outline,
                    #[cfg(feature = "stylise")]
                    overlay: crate::mesh_pass::overlay_of(scene, graph, i),
                });
            }
            if let Some(p) = &node.particles {
                let system = System::new(p, scene.seed, i as u32)
                    .with_period(period)
                    .with_legacy_colors(self.legacy);
                total += system.count() as usize;
                self.particles.push(ParticleItem {
                    node: i as u32,
                    history: Vec::new(),
                    system,
                });
            }
        }
        #[cfg(feature = "lit-particles")]
        {
            // Stable partition: unlit particle systems before lit ones without
            // instantiating `slice::sort` for `ParticleItem`.
            let mut next = 0;
            for i in 0..self.particles.len() {
                if !self.particles[i].system.look.lit {
                    self.particles[next..=i].rotate_right(1);
                    next += 1;
                }
            }
        }
        self.upload_atlas(queue);
        self.instances
            .reserve(total.saturating_sub(self.instances.len()));
        if total > self.capacity {
            self.capacity = total.next_power_of_two();
            self.buffer = sprite_buffer(device, self.capacity);
        }
    }

    /// How far back trail particles reach (their longest lifetime), if any.
    pub fn trail_span(&self) -> Option<f64> {
        self.particles
            .iter()
            .filter(|p| p.system.spec.trail)
            .map(|p| p.system.spec.lifetime)
            .reduce(f64::max)
    }

    /// Store sample `j` (0 = now) of every trail node's world matrix.
    pub fn record_trail(&mut self, j: usize, frame: &FrameState) {
        for p in self.particles.iter_mut().filter(|p| p.system.spec.trail) {
            p.history.resize(TRAIL_SAMPLES + 1, Mat4::IDENTITY);
            p.history[j] = frame.world[p.node as usize];
        }
    }

    /// Per-frame CPU work: animate glyphs and evaluate particles.
    /// Returns (text nodes drawn, particles drawn).
    pub fn build(&mut self, frame: &FrameState, t: f64, cam_pos: Vec3) -> (u32, u32) {
        self.instances.clear();
        #[cfg_attr(not(feature = "stylise"), allow(unused_mut))]
        let mut texts = push_texts(
            &mut self.texts,
            &mut self.atlas,
            &mut self.instances,
            self.legacy,
            frame,
            t,
            false,
        );
        let mut particles = 0;
        let span = self.trail_span().unwrap_or(1.0) as f32;
        #[cfg(feature = "lit-particles")]
        let mut lit_started = false;
        for item in &self.particles {
            let look = item.system.look;
            #[cfg(feature = "lit-particles")]
            if look.lit && !lit_started {
                self.lit_start = self.instances.len().min(self.capacity) as u32;
                lit_started = true;
            }
            let n = item.node as usize;
            if !frame.world_visible[n] || frame.world_opacity[n] <= 0.0 {
                continue;
            }
            let world: Mat4 = frame.world[n];
            let opacity = frame.world_opacity[n];
            let trail = item.history.len() == TRAIL_SAMPLES + 1;
            for i in 0..item.system.count() {
                let Some(p) = item.system.eval(i, t) else {
                    continue;
                };
                let (c, vel): (Vec3, Vec3) = if trail {
                    // Where the emitter was when this particle was born.
                    let x = (p.age / span.max(1e-3)).clamp(0.0, 1.0) * TRAIL_SAMPLES as f32;
                    let j = (x as usize).min(TRAIL_SAMPLES - 1);
                    let (a, b) = (item.history[j], item.history[j + 1]);
                    let born = a + (b - a) * (x - j as f32);
                    let g = Vec3::from(item.system.spec.gravity) * p.age;
                    (
                        born.transform_point3(p.position - p.fall) + p.fall,
                        born.transform_vector3(p.velocity - g) + g,
                    )
                } else {
                    (
                        world.transform_point3(p.position),
                        world.transform_vector3(p.velocity),
                    )
                };
                particles += 1;
                self.instances.push(SpriteRaw {
                    m: [
                        [vel.x, vel.y, vel.z, 0.0],
                        [(c - cam_pos).length_squared(), 0.0, 0.0, 0.0],
                        [0.0; 4],
                        [c.x, c.y, c.z, 1.0],
                    ],
                    rect: [p.size, p.rotation, p.phase, p.life_k],
                    uv: [0.0; 4],
                    color: [p.color[0], p.color[1], p.color[2], p.color[3] * opacity],
                    style: [
                        look.kind,
                        if look.additive { 1.0 } else { 0.0 },
                        if look.lit { 1.0 } else { 0.0 },
                        look.stretch,
                    ],
                    clip: [[0.0; 4]; 2],
                });
            }
        }
        #[cfg(feature = "lit-particles")]
        if !lit_started {
            self.lit_start = self.instances.len().min(self.capacity) as u32;
        }
        #[cfg(feature = "lit-particles")]
        {
            let start = self.lit_start as usize;
            if start < self.instances.len() {
                let lit = &mut self.instances[start..];
                for i in 1..lit.len() {
                    let mut j = i;
                    while j > 0 && lit[j - 1].m[1][0] < lit[j].m[1][0] {
                        lit.swap(j - 1, j);
                        j -= 1;
                    }
                }
            }
        }
        self.overlay_start = self.instances.len().min(self.capacity) as u32;
        #[cfg(feature = "stylise")]
        {
            texts += push_texts(
                &mut self.texts,
                &mut self.atlas,
                &mut self.instances,
                self.legacy,
                frame,
                t,
                true,
            );
        }
        self.count = self.instances.len().min(self.capacity) as u32;
        (texts, particles)
    }

    pub fn upload(&self, queue: &wgpu::Queue) {
        if self.count > 0 {
            queue.write_buffer(
                &self.buffer,
                0,
                bytemuck::cast_slice(&self.instances[..self.count as usize]),
            );
        }
    }

    fn draw_range<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, start: u32, end: u32) {
        if end <= start {
            return;
        }
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.frame_group, &[]);
        pass.set_bind_group(1, &self.atlas_group, &[]);
        pass.set_vertex_buffer(0, self.buffer.slice(..));
        pass.draw(0..6, start..end);
    }

    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        #[cfg(feature = "lit-particles")]
        let end = self.lit_start;
        #[cfg(not(feature = "lit-particles"))]
        let end = self.overlay_start;
        self.draw_range(pass, 0, end);
    }

    /// Lit particles, drawn after transparent meshes so sky domes and water
    /// stay behind volumetric dust plumes.
    #[cfg(feature = "lit-particles")]
    pub fn draw_lit<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(pass, self.lit_start, self.overlay_start);
    }

    /// Overlay text (`overlay` nodes), drawn into the overlay target.
    #[cfg(feature = "stylise")]
    pub fn draw_overlay<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(pass, self.overlay_start, self.count);
    }

    /// Whether any particle system uses lit volumetric shading.
    #[cfg(all(feature = "print", feature = "lit-particles"))]
    pub fn has_lit(&self) -> bool {
        self.particles.iter().any(|p| p.system.look.lit)
    }

    /// Rebind the opaque G-buffer depth texture used for soft particle depth fade.
    #[cfg(all(feature = "print", feature = "lit-particles"))]
    pub fn set_depth_view(&mut self, device: &wgpu::Device, depth_view: &wgpu::TextureView) {
        self.atlas_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sprite-atlas"),
            layout: &self.atlas_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &self.atlas_tex.create_view(&Default::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(depth_view),
                },
            ],
        });
    }

    /// Whether any text node is an overlay.
    #[cfg(feature = "stylise")]
    pub fn has_overlay(&self) -> bool {
        self.texts.iter().any(|t| t.overlay)
    }

    pub fn draw_calls(&self) -> u32 {
        u32::from(self.count > 0)
    }
}

/// Text renders flat: base color plus a share of emission, from its material.
fn text_color(scene: &Scene, material: Option<&str>, legacy: bool) -> [f32; 3] {
    let m = match material {
        Some(name) => match name
            .strip_prefix(PRESET_REF_PREFIX)
            .and_then(MaterialPreset::from_name)
        {
            Some(p) => Material {
                preset: Some(p),
                ..Default::default()
            },
            None => scene.materials.get(name).cloned().unwrap_or_default(),
        },
        None => Material::default(),
    };
    let r = m.resolve();
    let base = working(r.color, legacy);
    let em = working(r.emissive, legacy);
    let k = r.emissive_intensity * 0.22;
    let lit = if r.unlit { 1.0 } else { 0.85 };
    [
        base[0] * lit + em[0] * k,
        base[1] * lit + em[1] * k,
        base[2] * lit + em[2] * k,
    ]
}

/// Glyph quads (and outlines) for the text nodes, `overlay` ones or not.
#[allow(clippy::too_many_arguments)]
fn push_texts(
    texts: &mut [TextItem],
    #[cfg_attr(not(feature = "motion-graphics"), allow(unused_variables))] atlas: &mut Atlas,
    instances: &mut Vec<SpriteRaw>,
    legacy: bool,
    frame: &FrameState,
    t: f64,
    #[cfg_attr(not(feature = "stylise"), allow(unused_variables))] overlay: bool,
) -> u32 {
    let mut drawn = 0;
    for item in texts.iter_mut() {
        #[cfg(feature = "stylise")]
        if item.overlay != overlay {
            continue;
        }
        let n = item.node as usize;
        if !frame.world_visible[n] || frame.world_opacity[n] <= 0.0 {
            continue;
        }
        drawn += 1;
        #[allow(unused_mut)]
        let mut anim_t = t;
        #[cfg(feature = "motion-graphics")]
        if let Some(d) = &mut item.dynamic {
            d.since = d.spec.content(&d.base, t, &mut d.scratch);
            if d.scratch != d.text.content {
                std::mem::swap(&mut d.text.content, &mut d.scratch);
                item.quads.clear();
                atlas.layout(&d.text, &mut item.quads);
            }
            if let (Some(s), Some(a)) = (d.since, &item.anim) {
                anim_t = a.start + (t - s);
            }
        }
        let m = frame.world[n].to_cols_array_2d();
        let opacity = frame.world_opacity[n];
        let color = frame.local[n]
            .color
            .map(|c| {
                let l = working(c, legacy);
                [l[0], l[1], l[2]]
            })
            .unwrap_or(item.color);
        let clip = crate::clip::raw(&item.clip, frame);
        // The outline goes first, so every letter sits on top of it.
        #[cfg(feature = "motion-graphics")]
        if let Some((oc, w)) = item.outline {
            for q in &item.quads {
                let (alpha, scale, flip, dy) = glyph_anim(item.anim.as_ref(), q.index, anim_t);
                if alpha <= 0.0 || scale <= 0.0 {
                    continue;
                }
                let mut mm = m;
                mm[3][3] = flip.max(0.0);
                for k in 0..OUTLINE_TAPS {
                    let a = k as f32 * std::f32::consts::TAU / OUTLINE_TAPS as f32;
                    let (dx, dy2) = (a.cos() * w, a.sin() * w);
                    let r = q.rect;
                    instances.push(SpriteRaw {
                        m: mm,
                        rect: [r[0] + dx, r[1] + dy2, r[2] + dx, r[3] + dy2],
                        uv: q.uv,
                        color: [oc[0], oc[1], oc[2], alpha * opacity],
                        style: [0.0, 0.0, scale, dy * item.size],
                        clip,
                    });
                }
            }
        }
        for q in &item.quads {
            let (alpha, scale, flip, dy) = glyph_anim(item.anim.as_ref(), q.index, anim_t);
            if alpha <= 0.0 || scale <= 0.0 {
                continue;
            }
            let mut mm = m;
            mm[3][3] = flip.max(0.0);
            instances.push(SpriteRaw {
                m: mm,
                rect: q.rect,
                uv: q.uv,
                color: [color[0], color[1], color[2], alpha * opacity],
                style: [0.0, 0.0, scale, dy * item.size],
                clip,
            });
        }
    }
    drawn
}
