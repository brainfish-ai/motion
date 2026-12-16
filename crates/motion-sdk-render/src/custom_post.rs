//! Full-screen `post.passes` — opt-in WGSL bodies spliced into
//! `custom_post.wgsl`.
//!
//! Passes default to `stage: "hdr"` (run on the HDR buffer after bloom, before
//! composite). With the `print` feature, passes can also target `stage: "post"`
//! (run after composite on the display-referred frame), receive `post_u`
//! (`size`, `time`, `frame`, `seed`, `p0`, `p1`), read `gbuf_norm`/`gbuf_local`
//! (world normal, object ID, local position, linear depth), and sample an
//! optional `extra_tex` from `scene.textures`.

use crate::HDR_FORMAT;
use motion_sdk_spec::custom_shader::CustomPostPass;
#[cfg(feature = "print")]
use motion_sdk_spec::CustomPostStage;
use std::collections::hash_map::DefaultHasher;
#[cfg(feature = "print")]
use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};

#[cfg(feature = "print")]
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct PostPassUniform {
    pub size: [f32; 4],
    pub meta: [f32; 4],
    pub p0: [f32; 4],
    pub p1: [f32; 4],
}

struct CompiledPass {
    hash: u64,
    pipeline: wgpu::RenderPipeline,
    #[cfg(feature = "print")]
    stage: CustomPostStage,
    #[cfg(feature = "print")]
    params: [f32; 8],
    #[cfg(feature = "print")]
    texture: Option<String>,
    #[cfg(feature = "print")]
    needs_gbuf: bool,
    #[cfg(feature = "print")]
    uniform: wgpu::Buffer,
}

pub(crate) struct CustomPostPassGpu {
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    pipeline_layout: wgpu::PipelineLayout,
    #[cfg(feature = "print")]
    post_format: wgpu::TextureFormat,
    #[cfg(feature = "print")]
    dummy_tex: wgpu::TextureView,
    #[cfg(feature = "print")]
    extra_textures: BTreeMap<String, wgpu::TextureView>,
    passes: Vec<CompiledPass>,
}

pub(crate) struct CustomPostTargets {
    /// Bind groups + pass index + target for each HDR-stage pass.
    hdr_steps: Vec<(usize, wgpu::BindGroup, wgpu::TextureView)>,
    /// View the composite should sample (result of the last HDR pass, if any).
    pub hdr_out: Option<wgpu::TextureView>,
    /// Bind groups + pass index + optional intermediate target for each Post-stage pass.
    /// The last step has `target == None` and renders directly into the final output view.
    #[cfg(feature = "print")]
    post_steps: Vec<(usize, wgpu::BindGroup, Option<wgpu::TextureView>)>,
}

impl CustomPostPassGpu {
    pub fn new(device: &wgpu::Device, post_format: wgpu::TextureFormat) -> Self {
        #[cfg(not(feature = "print"))]
        let _ = post_format;
        let tex_entry = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("custom-post"),
            entries: &[
                tex_entry(0),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                #[cfg(feature = "print")]
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                #[cfg(feature = "print")]
                tex_entry(3),
                #[cfg(feature = "print")]
                tex_entry(4),
                #[cfg(feature = "print")]
                tex_entry(5),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("custom-post"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("custom-post"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        #[cfg(feature = "print")]
        let dummy_tex = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("custom-post-dummy"),
                size: wgpu::Extent3d {
                    width: 1,
                    height: 1,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: HDR_FORMAT,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        Self {
            layout,
            sampler,
            pipeline_layout,
            #[cfg(feature = "print")]
            post_format,
            #[cfg(feature = "print")]
            dummy_tex,
            #[cfg(feature = "print")]
            extra_textures: BTreeMap::new(),
            passes: Vec::new(),
        }
    }

    #[cfg(feature = "print")]
    pub fn has_post_stage(&self) -> bool {
        self.passes.iter().any(|p| p.stage == CustomPostStage::Post)
    }

    #[cfg(feature = "print")]
    pub fn needs_gbuf(&self) -> bool {
        self.passes.iter().any(|p| p.needs_gbuf)
    }

    #[cfg(feature = "print")]
    pub fn wants_texture(&self, name: &str) -> bool {
        self.passes
            .iter()
            .any(|p| p.texture.as_deref() == Some(name))
    }

    #[cfg(feature = "print")]
    pub fn set_extra_texture(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        name: &str,
        width: u32,
        height: u32,
        rgba: &[u8],
    ) {
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some(&format!("custom-post-extra-{name}")),
            size: wgpu::Extent3d {
                width: width.max(1),
                height: height.max(1),
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            tex.as_image_copy(),
            rgba,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 4),
                rows_per_image: Some(height),
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        self.extra_textures
            .insert(name.to_string(), tex.create_view(&Default::default()));
    }

    #[cfg(feature = "print")]
    pub fn update_uniforms(
        &self,
        queue: &wgpu::Queue,
        time: f32,
        frame: f32,
        seed: f32,
        hdr_size: (u32, u32),
        out_size: (u32, u32),
    ) {
        for p in &self.passes {
            let (w, h) = match p.stage {
                CustomPostStage::Hdr => hdr_size,
                CustomPostStage::Post => out_size,
            };
            let u = PostPassUniform {
                size: [
                    w.max(1) as f32,
                    h.max(1) as f32,
                    1.0 / w.max(1) as f32,
                    1.0 / h.max(1) as f32,
                ],
                meta: [
                    time,
                    frame,
                    seed,
                    if p.stage == CustomPostStage::Post {
                        1.0
                    } else {
                        0.0
                    },
                ],
                p0: [p.params[0], p.params[1], p.params[2], p.params[3]],
                p1: [p.params[4], p.params[5], p.params[6], p.params[7]],
            };
            queue.write_buffer(&p.uniform, 0, bytemuck::bytes_of(&u));
        }
    }

    /// Rebuild pipelines when the pass list (order + WGSL + stage) changes.
    pub fn ensure(&mut self, device: &wgpu::Device, passes: &[CustomPostPass]) {
        let hashes: Vec<u64> = passes.iter().map(pass_hash).collect();
        if self.passes.len() == hashes.len()
            && self
                .passes
                .iter()
                .zip(hashes.iter())
                .all(|(p, want)| p.hash == *want)
        {
            #[cfg(feature = "print")]
            for (dst, src) in self.passes.iter_mut().zip(passes.iter()) {
                dst.params = src.params;
                dst.texture = src.texture.clone();
                dst.needs_gbuf = src.needs_gbuf;
            }
            return;
        }
        self.passes.clear();
        for (p, hash) in passes.iter().zip(hashes) {
            let src = splice_post(crate::shader!("custom_post.wgsl"), &p.wgsl);
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(&format!("custom-post-{}", p.name)),
                source: wgpu::ShaderSource::Wgsl(src.into()),
            });
            #[cfg(feature = "print")]
            let format = match p.stage {
                CustomPostStage::Hdr => HDR_FORMAT,
                CustomPostStage::Post => self.post_format,
            };
            #[cfg(not(feature = "print"))]
            let format = HDR_FORMAT;
            let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(&format!("custom-post-{}", p.name)),
                layout: Some(&self.pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs_fullscreen"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some("fs_custom"),
                    compilation_options: Default::default(),
                    targets: &[Some(format.into())],
                }),
                multiview_mask: None,
                cache: None,
            });
            #[cfg(feature = "print")]
            let uniform = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("custom-post-u"),
                size: std::mem::size_of::<PostPassUniform>() as u64,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            self.passes.push(CompiledPass {
                hash,
                pipeline,
                #[cfg(feature = "print")]
                stage: p.stage,
                #[cfg(feature = "print")]
                params: p.params,
                #[cfg(feature = "print")]
                texture: p.texture.clone(),
                #[cfg(feature = "print")]
                needs_gbuf: p.needs_gbuf,
                #[cfg(feature = "print")]
                uniform,
            });
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn targets(
        &self,
        device: &wgpu::Device,
        hdr: &wgpu::TextureView,
        hdr_size: (u32, u32),
        #[cfg(feature = "print")] post_stage_in: Option<&wgpu::TextureView>,
        #[cfg(feature = "print")] out_size: (u32, u32),
        #[cfg(feature = "print")] gbuf: Option<(&wgpu::TextureView, &wgpu::TextureView)>,
    ) -> Option<CustomPostTargets> {
        if self.passes.is_empty() {
            return None;
        }
        let make = |label: &str, (w, h): (u32, u32), format: wgpu::TextureFormat| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: w.max(1),
                        height: h.max(1),
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let make_group = |idx: usize, src: &wgpu::TextureView| {
            #[cfg(not(feature = "print"))]
            let _ = idx;
            #[cfg(feature = "print")]
            let (gn, gl) = gbuf.unwrap_or((&self.dummy_tex, &self.dummy_tex));
            #[cfg(feature = "print")]
            let extra = self.passes[idx]
                .texture
                .as_deref()
                .and_then(|n| self.extra_textures.get(n))
                .unwrap_or(&self.dummy_tex);
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("custom-post"),
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(src),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    #[cfg(feature = "print")]
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: self.passes[idx].uniform.as_entire_binding(),
                    },
                    #[cfg(feature = "print")]
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: wgpu::BindingResource::TextureView(gn),
                    },
                    #[cfg(feature = "print")]
                    wgpu::BindGroupEntry {
                        binding: 4,
                        resource: wgpu::BindingResource::TextureView(gl),
                    },
                    #[cfg(feature = "print")]
                    wgpu::BindGroupEntry {
                        binding: 5,
                        resource: wgpu::BindingResource::TextureView(extra),
                    },
                ],
            })
        };

        // HDR-stage passes
        let hdr_indices: Vec<usize> = self
            .passes
            .iter()
            .enumerate()
            .filter(|(_, p)| {
                #[cfg(feature = "print")]
                {
                    p.stage == CustomPostStage::Hdr
                }
                #[cfg(not(feature = "print"))]
                {
                    let _ = p;
                    true
                }
            })
            .map(|(i, _)| i)
            .collect();

        let mut hdr_steps = Vec::with_capacity(hdr_indices.len());
        let hdr_out = if !hdr_indices.is_empty() {
            let buf_a = make("custom-post-a", hdr_size, HDR_FORMAT);
            let buf_b = make("custom-post-b", hdr_size, HDR_FORMAT);
            let mut src = hdr.clone();
            for (step_i, &idx) in hdr_indices.iter().enumerate() {
                let dst = if step_i % 2 == 0 {
                    buf_a.clone()
                } else {
                    buf_b.clone()
                };
                let group = make_group(idx, &src);
                hdr_steps.push((idx, group, dst.clone()));
                src = dst;
            }
            Some(if hdr_indices.len() % 2 == 1 {
                buf_a
            } else {
                buf_b
            })
        } else {
            None
        };

        // Post-stage passes (after composite)
        #[cfg(feature = "print")]
        let post_steps = {
            let post_indices: Vec<usize> = self
                .passes
                .iter()
                .enumerate()
                .filter(|(_, p)| p.stage == CustomPostStage::Post)
                .map(|(i, _)| i)
                .collect();
            let mut steps = Vec::with_capacity(post_indices.len());
            if let (Some(post_in), false) = (post_stage_in, post_indices.is_empty()) {
                let buf_a = (post_indices.len() > 1)
                    .then(|| make("custom-post-stage-a", out_size, self.post_format));
                let buf_b = (post_indices.len() > 2)
                    .then(|| make("custom-post-stage-b", out_size, self.post_format));
                let mut src = post_in.clone();
                let last = post_indices.len() - 1;
                for (step_i, &idx) in post_indices.iter().enumerate() {
                    let group = make_group(idx, &src);
                    if step_i == last {
                        steps.push((idx, group, None));
                    } else {
                        let dst = if step_i % 2 == 0 {
                            buf_a.as_ref().unwrap().clone()
                        } else {
                            buf_b.as_ref().unwrap().clone()
                        };
                        steps.push((idx, group, Some(dst.clone())));
                        src = dst;
                    }
                }
            }
            steps
        };

        Some(CustomPostTargets {
            hdr_steps,
            hdr_out,
            #[cfg(feature = "print")]
            post_steps,
        })
    }

    pub fn encode_hdr(&self, enc: &mut wgpu::CommandEncoder, t: &CustomPostTargets) {
        for (idx, group, target) in &t.hdr_steps {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("custom-post-hdr"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.passes[*idx].pipeline);
            pass.set_bind_group(0, group, &[]);
            pass.draw(0..3, 0..1);
        }
    }

    #[cfg(feature = "print")]
    pub fn encode_post(
        &self,
        enc: &mut wgpu::CommandEncoder,
        t: &CustomPostTargets,
        final_target: &wgpu::TextureView,
    ) {
        for (idx, group, target) in &t.post_steps {
            let view = target.as_ref().unwrap_or(final_target);
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("custom-post-final"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.passes[*idx].pipeline);
            pass.set_bind_group(0, group, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}

fn pass_hash(p: &CustomPostPass) -> u64 {
    let mut h = DefaultHasher::new();
    p.name.hash(&mut h);
    p.order.hash(&mut h);
    p.wgsl.hash(&mut h);
    #[cfg(feature = "print")]
    {
        (p.stage as u8).hash(&mut h);
    }
    h.finish()
}

fn splice_post(src: &str, body: &str) -> String {
    let mut body = body.trim().to_string();
    if !body.is_empty() && !body.ends_with(';') {
        body.push(';');
    }
    if body.is_empty() {
        src.replace("/*CS_POST*/", "")
    } else {
        src.replace("/*CS_POST*/", &body)
    }
}
