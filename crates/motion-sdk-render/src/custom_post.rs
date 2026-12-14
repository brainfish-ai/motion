//! Full-screen `post.passes` — opt-in WGSL bodies spliced into
//! `custom_post.wgsl` and run on the HDR buffer after bloom, before composite.
//!
//! Gated by `shader-graph` (authoring / outdoor / WebGL). Pipelines are
//! cached by a hash of the sorted pass WGSL so rebuilds stay cheap.

use crate::HDR_FORMAT;
use motion_sdk_spec::custom_shader::CustomPostPass;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

pub(crate) struct CustomPostPassGpu {
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    pipeline_layout: wgpu::PipelineLayout,
    /// `(hash, pipeline)` in pass order.
    pipelines: Vec<(u64, wgpu::RenderPipeline)>,
}

pub(crate) struct CustomPostTargets {
    /// Bind groups + pipeline index + target for each pass.
    steps: Vec<(usize, wgpu::BindGroup, wgpu::TextureView)>,
    /// View the composite should sample (result of the last pass).
    pub out: wgpu::TextureView,
}

impl CustomPostPassGpu {
    pub fn new(device: &wgpu::Device) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("custom-post"),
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
        Self {
            layout,
            sampler,
            pipeline_layout,
            pipelines: Vec::new(),
        }
    }

    /// Rebuild pipelines when the pass list (order + WGSL) changes.
    pub fn ensure(&mut self, device: &wgpu::Device, passes: &[CustomPostPass]) {
        let hashes: Vec<u64> = passes.iter().map(pass_hash).collect();
        if self.pipelines.len() == hashes.len()
            && self
                .pipelines
                .iter()
                .zip(hashes.iter())
                .all(|((h, _), want)| h == want)
        {
            return;
        }
        self.pipelines.clear();
        for (p, hash) in passes.iter().zip(hashes) {
            let src = splice_post(crate::shader!("custom_post.wgsl"), &p.wgsl);
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(&format!("custom-post-{}", p.name)),
                source: wgpu::ShaderSource::Wgsl(src.into()),
            });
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
                    targets: &[Some(HDR_FORMAT.into())],
                }),
                multiview_mask: None,
                cache: None,
            });
            self.pipelines.push((hash, pipeline));
        }
    }

    pub fn targets(
        &self,
        device: &wgpu::Device,
        hdr: &wgpu::TextureView,
        width: u32,
        height: u32,
    ) -> Option<CustomPostTargets> {
        if self.pipelines.is_empty() {
            return None;
        }
        let make = |label: &str| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: width.max(1),
                        height: height.max(1),
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: HDR_FORMAT,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let buf_a = make("custom-post-a");
        let buf_b = make("custom-post-b");

        let mut steps = Vec::with_capacity(self.pipelines.len());
        let mut src = hdr.clone();
        for i in 0..self.pipelines.len() {
            let dst = if i % 2 == 0 {
                buf_a.clone()
            } else {
                buf_b.clone()
            };
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("custom-post"),
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&src),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                ],
            });
            steps.push((i, group, dst.clone()));
            src = dst;
        }
        let out = if self.pipelines.len() % 2 == 1 {
            buf_a
        } else {
            buf_b
        };
        Some(CustomPostTargets { steps, out })
    }

    pub fn encode(&self, enc: &mut wgpu::CommandEncoder, t: &CustomPostTargets) {
        for (idx, group, target) in &t.steps {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("custom-post"),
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
            pass.set_pipeline(&self.pipelines[*idx].1);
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
