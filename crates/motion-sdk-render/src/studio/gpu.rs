//! The studio sheet on the GPU.

use bytemuck::{Pod, Zeroable};
use glam::Mat3;
use wgpu::util::DeviceExt;

use super::{
    display_color, label, Rect, SceneMeshes, StudioOptions, StudioView, BACKDROP_BOTTOM,
    BACKDROP_TOP, GUTTER,
};
use crate::{Gpu, Image, RenderError};

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;
/// Per-view uniforms sit at this stride (the WebGL2/WebGPU minimum
/// dynamic-offset alignment).
const VIEW_STRIDE: u64 = 256;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct ViewUniform {
    view_proj: [[f32; 4]; 4],
    forward: [f32; 4],
    key: [f32; 4],
    fill: [f32; 4],
    top: [f32; 4],
    bottom: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct Instance {
    model: [[f32; 4]; 4],
    normal: [[f32; 4]; 3],
    color: [f32; 4],
}

const STREAM_ATTRS: [[wgpu::VertexAttribute; 1]; 2] = [
    wgpu::vertex_attr_array![0 => Float32x3],
    wgpu::vertex_attr_array![1 => Float32x3],
];
const INSTANCE_ATTRS: [wgpu::VertexAttribute; 8] = wgpu::vertex_attr_array![
    2 => Float32x4, 3 => Float32x4, 4 => Float32x4, 5 => Float32x4,
    6 => Float32x4, 7 => Float32x4, 8 => Float32x4, 9 => Float32x4,
];

/// How the four views reach the sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Strategy {
    /// One render pass into one texture, a viewport and scissor rect per
    /// quadrant, one copy and one readback.
    #[default]
    SinglePass,
    /// The usual way to get four views: four render passes into four
    /// quadrant-sized textures, four copies, stitched on the CPU. Kept as
    /// the baseline the single pass is measured against.
    SeparatePasses,
}

/// A view index and, in a shared target, the quadrant it draws into.
type ViewSlot = (usize, Option<Rect>);

struct GpuMesh {
    positions: wgpu::Buffer,
    normals: wgpu::Buffer,
    indices: wgpu::Buffer,
    index_count: u32,
    instances: std::ops::Range<u32>,
}

struct Target {
    width: u32,
    height: u32,
    resolved: wgpu::Texture,
    view: wgpu::TextureView,
    msaa: Option<wgpu::TextureView>,
    depth: wgpu::TextureView,
    /// Byte offset and padded row length in the readback buffer.
    offset: u64,
    padded_row: u32,
}

struct Targets {
    key: (StudioOptions, Strategy),
    targets: Vec<Target>,
    readback: wgpu::Buffer,
}

/// Draws [`SceneMeshes`] as a 2x2 studio sheet. Upload once with
/// [`StudioRenderer::upload`], then [`StudioRenderer::render`] any number
/// of times (targets are kept while the size stays the same).
pub struct StudioRenderer {
    gpu: Gpu,
    samples: u32,
    mesh_pipe: wgpu::RenderPipeline,
    backdrop_pipe: wgpu::RenderPipeline,
    uniform: wgpu::Buffer,
    bind_group: wgpu::BindGroup,
    meshes: Vec<GpuMesh>,
    instances: Option<wgpu::Buffer>,
    targets: Option<Targets>,
}

impl StudioRenderer {
    /// Pipelines on `gpu` with up to `msaa` samples per pixel (4 when the
    /// adapter has it, else 1).
    pub fn new(gpu: Gpu, msaa: u32) -> Self {
        let flags = gpu.adapter.get_texture_format_features(FORMAT).flags;
        let samples = if msaa >= 4 && flags.sample_count_supported(4) {
            4
        } else {
            1
        };
        let device = &gpu.device;
        let size = std::mem::size_of::<ViewUniform>() as u64;
        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("studio views"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: true,
                    min_binding_size: wgpu::BufferSize::new(size),
                },
                count: None,
            }],
        });
        let uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("studio views"),
            size: VIEW_STRIDE * 4,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("studio views"),
            layout: &bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                    buffer: &uniform,
                    offset: 0,
                    size: wgpu::BufferSize::new(size),
                }),
            }],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("studio"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("studio.wgsl"),
            source: wgpu::ShaderSource::Wgsl(shader!("studio.wgsl").into()),
        });
        let targets = [Some(wgpu::ColorTargetState {
            format: FORMAT,
            blend: None,
            write_mask: wgpu::ColorWrites::ALL,
        })];
        let multisample = wgpu::MultisampleState {
            count: samples,
            mask: !0,
            alpha_to_coverage_enabled: false,
        };
        let depth = |write: bool, compare| {
            Some(wgpu::DepthStencilState {
                format: crate::DEPTH_FORMAT,
                depth_write_enabled: Some(write),
                depth_compare: Some(compare),
                stencil: Default::default(),
                bias: Default::default(),
            })
        };
        let streams = [
            Some(wgpu::VertexBufferLayout {
                array_stride: 12,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &STREAM_ATTRS[0],
            }),
            Some(wgpu::VertexBufferLayout {
                array_stride: 12,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &STREAM_ATTRS[1],
            }),
            Some(wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<Instance>() as u64,
                step_mode: wgpu::VertexStepMode::Instance,
                attributes: &INSTANCE_ATTRS,
            }),
        ];
        let mesh_pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("studio mesh"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_mesh"),
                compilation_options: Default::default(),
                buffers: &streams,
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_mesh"),
                compilation_options: Default::default(),
                targets: &targets,
            }),
            // Both sides: an inspection view has to show single-sided
            // cards and planes from behind too.
            primitive: wgpu::PrimitiveState {
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: depth(true, wgpu::CompareFunction::Less),
            multisample,
            multiview_mask: None,
            cache: None,
        });
        let backdrop_pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("studio backdrop"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_backdrop"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_backdrop"),
                compilation_options: Default::default(),
                targets: &targets,
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: depth(false, wgpu::CompareFunction::Always),
            multisample,
            multiview_mask: None,
            cache: None,
        });
        Self {
            gpu,
            samples,
            mesh_pipe,
            backdrop_pipe,
            uniform,
            bind_group,
            meshes: Vec::new(),
            instances: None,
            targets: None,
        }
    }

    pub fn gpu(&self) -> &Gpu {
        &self.gpu
    }

    /// Samples per pixel actually used.
    pub fn samples(&self) -> u32 {
        self.samples
    }

    /// Upload every mesh (its position, normal and triangle streams go to
    /// the GPU as they are) and one instance per draw, grouped by mesh.
    pub fn upload(&mut self, scene: &SceneMeshes) {
        let device = &self.gpu.device;
        let mut order: Vec<usize> = (0..scene.draws.len()).collect();
        order.sort_by_key(|&i| scene.draws[i].mesh);
        let mut instances = Vec::with_capacity(order.len());
        let mut ranges = vec![0u32..0u32; scene.meshes.len()];
        for &i in &order {
            let d = &scene.draws[i];
            let n = instances.len() as u32;
            let r = &mut ranges[d.mesh];
            if r.start == r.end {
                *r = n..n;
            }
            r.end = n + 1;
            let m3 = Mat3::from_mat4(d.world);
            let nm = if m3.determinant().abs() > 1e-12 {
                m3.inverse().transpose()
            } else {
                m3
            };
            let c = display_color(scene.materials[d.material].color);
            instances.push(Instance {
                model: d.world.to_cols_array_2d(),
                normal: [nm.x_axis, nm.y_axis, nm.z_axis].map(|v| v.extend(0.0).into()),
                color: [c[0], c[1], c[2], 1.0],
            });
        }
        let buffer = |label: &str, bytes: &[u8], usage| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some(label),
                contents: bytes,
                usage,
            })
        };
        self.instances = (!instances.is_empty()).then(|| {
            buffer(
                "studio instances",
                bytemuck::cast_slice(&instances),
                wgpu::BufferUsages::VERTEX,
            )
        });
        self.meshes = scene
            .meshes
            .iter()
            .zip(ranges)
            .filter(|(m, r)| r.start < r.end && !m.triangles.is_empty())
            .map(|(m, instances)| GpuMesh {
                positions: buffer(
                    "studio positions",
                    bytemuck::cast_slice(&m.positions),
                    wgpu::BufferUsages::VERTEX,
                ),
                normals: buffer(
                    "studio normals",
                    bytemuck::cast_slice(&m.normals),
                    wgpu::BufferUsages::VERTEX,
                ),
                indices: buffer(
                    "studio triangles",
                    bytemuck::cast_slice(&m.triangles),
                    wgpu::BufferUsages::INDEX,
                ),
                index_count: m.triangles.len() as u32 * 3,
                instances,
            })
            .collect();
    }

    /// Render the four `views` (in [`super::ViewKind::ALL`] order) and
    /// read the sheet back.
    pub fn render(
        &mut self,
        views: &[StudioView; 4],
        opts: &StudioOptions,
        strategy: Strategy,
    ) -> Result<Image, RenderError> {
        if !(1..=8192).contains(&opts.width) || !(1..=8192).contains(&opts.height) {
            return Err(RenderError::Device(format!(
                "studio size {}x{} out of range (1..=8192)",
                opts.width, opts.height
            )));
        }
        self.ensure_targets(opts, strategy);
        let mut uniforms = [0u8; (VIEW_STRIDE * 4) as usize];
        for (i, v) in views.iter().enumerate() {
            let u = ViewUniform {
                view_proj: v.view_proj.to_cols_array_2d(),
                forward: v.forward.extend(0.0).into(),
                key: v.key.extend(0.0).into(),
                fill: v.fill.extend(0.0).into(),
                top: [BACKDROP_TOP[0], BACKDROP_TOP[1], BACKDROP_TOP[2], 1.0],
                bottom: [
                    BACKDROP_BOTTOM[0],
                    BACKDROP_BOTTOM[1],
                    BACKDROP_BOTTOM[2],
                    1.0,
                ],
            };
            let at = i * VIEW_STRIDE as usize;
            uniforms[at..at + std::mem::size_of::<ViewUniform>()]
                .copy_from_slice(bytemuck::bytes_of(&u));
        }
        self.gpu.queue.write_buffer(&self.uniform, 0, &uniforms);

        let quads = opts.quadrants();
        let targets = self.targets.as_ref().expect("targets");
        let mut enc = self
            .gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("studio"),
            });
        let clear = wgpu::Color {
            r: f64::from(GUTTER[0]),
            g: f64::from(GUTTER[1]),
            b: f64::from(GUTTER[2]),
            a: 1.0,
        };
        let passes: Vec<(&Target, Vec<ViewSlot>)> = match strategy {
            Strategy::SinglePass => vec![(
                &targets.targets[0],
                quads
                    .iter()
                    .enumerate()
                    .map(|(q, r)| (q, Some(*r)))
                    .collect(),
            )],
            Strategy::SeparatePasses => targets
                .targets
                .iter()
                .enumerate()
                .map(|(q, t)| (t, vec![(q, None)]))
                .collect(),
        };
        for (t, views) in &passes {
            let (view, resolve_target) = match &t.msaa {
                Some(ms) => (ms, Some(&t.view)),
                None => (&t.view, None),
            };
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("studio views"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(clear),
                        store: if t.msaa.is_some() {
                            wgpu::StoreOp::Discard
                        } else {
                            wgpu::StoreOp::Store
                        },
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &t.depth,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Discard,
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            for &(q, rect) in views {
                if let Some(r) = rect {
                    pass.set_viewport(r.x as f32, r.y as f32, r.w as f32, r.h as f32, 0.0, 1.0);
                    pass.set_scissor_rect(r.x, r.y, r.w, r.h);
                }
                self.draw_view(&mut pass, q);
            }
        }
        for t in &targets.targets {
            enc.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo {
                    texture: &t.resolved,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                wgpu::TexelCopyBufferInfo {
                    buffer: &targets.readback,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: t.offset,
                        bytes_per_row: Some(t.padded_row),
                        rows_per_image: Some(t.height),
                    },
                },
                wgpu::Extent3d {
                    width: t.width,
                    height: t.height,
                    depth_or_array_layers: 1,
                },
            );
        }
        self.gpu.queue.submit([enc.finish()]);

        let slice = targets.readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        self.gpu
            .device
            .poll(wgpu::PollType::Wait {
                submission_index: None,
                timeout: None,
            })
            .map_err(|e| RenderError::Readback(e.to_string()))?;
        rx.recv()
            .map_err(|e| RenderError::Readback(e.to_string()))?
            .map_err(|e| RenderError::Readback(e.to_string()))?;
        let mut img = Image {
            width: opts.width,
            height: opts.height,
            data: Vec::new(),
        };
        {
            let mapped = slice
                .get_mapped_range()
                .map_err(|e| RenderError::Readback(format!("{e:?}")))?;
            match strategy {
                Strategy::SinglePass => {
                    let t = &targets.targets[0];
                    img.data.reserve_exact((t.width * t.height * 4) as usize);
                    for row in 0..t.height as usize {
                        let at = row * t.padded_row as usize;
                        img.data
                            .extend_from_slice(&mapped[at..at + t.width as usize * 4]);
                    }
                }
                Strategy::SeparatePasses => {
                    img.data = super::cpu::gutter_sheet(opts.width, opts.height);
                    for (t, r) in targets.targets.iter().zip(quads) {
                        let row_bytes = t.width as usize * 4;
                        for row in 0..t.height as usize {
                            let src = t.offset as usize + row * t.padded_row as usize;
                            let dst =
                                (((r.y as usize + row) * opts.width as usize) + r.x as usize) * 4;
                            img.data[dst..dst + row_bytes]
                                .copy_from_slice(&mapped[src..src + row_bytes]);
                        }
                    }
                }
            }
        }
        targets.readback.unmap();
        if opts.labels {
            for (r, v) in quads.iter().zip(views) {
                label::stamp(&mut img, *r, v.kind.label());
            }
        }
        Ok(img)
    }

    fn draw_view(&self, pass: &mut wgpu::RenderPass<'_>, q: usize) {
        pass.set_pipeline(&self.backdrop_pipe);
        pass.set_bind_group(0, &self.bind_group, &[(q as u64 * VIEW_STRIDE) as u32]);
        pass.draw(0..3, 0..1);
        let Some(instances) = &self.instances else {
            return;
        };
        pass.set_pipeline(&self.mesh_pipe);
        pass.set_vertex_buffer(2, instances.slice(..));
        for m in &self.meshes {
            pass.set_vertex_buffer(0, m.positions.slice(..));
            pass.set_vertex_buffer(1, m.normals.slice(..));
            pass.set_index_buffer(m.indices.slice(..), wgpu::IndexFormat::Uint32);
            pass.draw_indexed(0..m.index_count, 0, m.instances.clone());
        }
    }

    fn ensure_targets(&mut self, opts: &StudioOptions, strategy: Strategy) {
        let key = (*opts, strategy);
        if self.targets.as_ref().is_some_and(|t| t.key == key) {
            return;
        }
        let sizes: Vec<(u32, u32)> = match strategy {
            Strategy::SinglePass => vec![(opts.width, opts.height)],
            Strategy::SeparatePasses => opts.quadrants().iter().map(|r| (r.w, r.h)).collect(),
        };
        let device = &self.gpu.device;
        let texture = |w: u32, h: u32, samples: u32, format, usage| {
            device.create_texture(&wgpu::TextureDescriptor {
                label: Some("studio"),
                size: wgpu::Extent3d {
                    width: w,
                    height: h,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: samples,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage,
                view_formats: &[],
            })
        };
        let mut offset = 0u64;
        let targets: Vec<Target> = sizes
            .into_iter()
            .map(|(w, h)| {
                let resolved = texture(
                    w,
                    h,
                    1,
                    FORMAT,
                    wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                );
                let msaa = (self.samples > 1).then(|| {
                    texture(
                        w,
                        h,
                        self.samples,
                        FORMAT,
                        wgpu::TextureUsages::RENDER_ATTACHMENT,
                    )
                    .create_view(&Default::default())
                });
                let depth = texture(
                    w,
                    h,
                    self.samples,
                    crate::DEPTH_FORMAT,
                    wgpu::TextureUsages::RENDER_ATTACHMENT,
                )
                .create_view(&Default::default());
                let padded_row = (w * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
                    * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
                let t = Target {
                    width: w,
                    height: h,
                    view: resolved.create_view(&Default::default()),
                    resolved,
                    msaa,
                    depth,
                    offset,
                    padded_row,
                };
                offset += u64::from(padded_row) * u64::from(h);
                t
            })
            .collect();
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("studio readback"),
            size: offset,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        self.targets = Some(Targets {
            key,
            targets,
            readback,
        });
    }
}
