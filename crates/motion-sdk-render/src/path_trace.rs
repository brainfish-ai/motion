#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Progressive path tracer for offline high-quality rendering.
//!
//! A compute-based unidirectional path tracer with importance sampling, MIS,
//! and the PBR material model. Accumulates samples progressively into a buffer,
//! then tone maps the result to match the raster renderer's look.

use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};
use wgpu::util::DeviceExt;

use crate::bvh::{self, Triangle};
use crate::gpu::Gpu;

/// Path tracer state for one frame or still.
pub struct PathTracer {
    pipeline: wgpu::ComputePipeline,
    bind_group: wgpu::BindGroup,
    _bind_group_layout: wgpu::BindGroupLayout,

    _accumulation_buffer: wgpu::Texture,
    output_texture: wgpu::Texture,
    hit_mask_texture: wgpu::Texture,

    _bvh_buffer: wgpu::Buffer,
    _triangle_buffer: wgpu::Buffer,
    _material_buffer: wgpu::Buffer,
    uniform_buffer: wgpu::Buffer,

    width: u32,
    height: u32,
    sample_count: u32,
    max_bounces: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct PathTraceUniforms {
    view_proj_inv: [[f32; 4]; 4], // 64 bytes
    camera_pos: [f32; 4],         // 16 bytes (xyz = pos, w unused)
    params0: [u32; 4],            // 16 bytes (width, height, samples_per_pixel, max_bounces)
    params1: [u32; 4],            // 16 bytes (num_triangles, num_lights, unused, unused)
    ambient: [f32; 4],            // 16 bytes (rgb + intensity)
    env_params: [f32; 4],         // 16 bytes (env_intensity, unused, unused, unused)
}

const _: () = assert!(std::mem::size_of::<PathTraceUniforms>() == 144);

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct MaterialGpu {
    base: [f32; 4],
    pbr: [f32; 4],
    extra: [f32; 4],
    emissive: [f32; 4],
    _padding: [[f32; 4]; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct TriangleGpu {
    v0: [f32; 4],
    v1: [f32; 4],
    v2: [f32; 4],
    n0: [f32; 4],
    n1: [f32; 4],
    n2: [f32; 4],
    uv0: [f32; 2],
    uv1: [f32; 2],
    uv2: [f32; 2],
    material_idx: u32,
    _padding: u32,
}

impl PathTracer {
    pub fn new(
        gpu: &Gpu,
        width: u32,
        height: u32,
        max_bounces: u32,
        triangles: Vec<Triangle>,
        materials: &[crate::path_trace_scene::PathTraceMaterial],
    ) -> Self {
        let device = &gpu.device;

        let (bvh_nodes, reordered_tris) = bvh::build_bvh(triangles);

        let bvh_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("path trace bvh"),
            contents: bytemuck::cast_slice(&bvh_nodes),
            usage: wgpu::BufferUsages::STORAGE,
        });

        let triangle_gpu: Vec<TriangleGpu> = reordered_tris
            .iter()
            .map(|t| {
                let n = (t.v1 - t.v0).cross(t.v2 - t.v0).normalize();
                TriangleGpu {
                    v0: [t.v0.x, t.v0.y, t.v0.z, 1.0],
                    v1: [t.v1.x, t.v1.y, t.v1.z, 1.0],
                    v2: [t.v2.x, t.v2.y, t.v2.z, 1.0],
                    n0: [n.x, n.y, n.z, 0.0],
                    n1: [n.x, n.y, n.z, 0.0],
                    n2: [n.x, n.y, n.z, 0.0],
                    uv0: [0.0, 0.0],
                    uv1: [1.0, 0.0],
                    uv2: [0.5, 1.0],
                    material_idx: t.material_index,
                    _padding: 0,
                }
            })
            .collect();

        let triangle_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("path trace triangles"),
            contents: bytemuck::cast_slice(&triangle_gpu),
            usage: wgpu::BufferUsages::STORAGE,
        });

        let materials_gpu: Vec<MaterialGpu> = materials
            .iter()
            .map(|m| MaterialGpu {
                base: [m.base_color[0], m.base_color[1], m.base_color[2], 1.0],
                pbr: [m.metallic, m.roughness, m.transmission, m.ior],
                extra: [0.0; 4],
                emissive: [m.emissive[0], m.emissive[1], m.emissive[2], 1.0],
                _padding: [[0.0; 4]; 4],
            })
            .collect();

        let material_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("path trace materials"),
            contents: bytemuck::cast_slice(&materials_gpu),
            usage: wgpu::BufferUsages::STORAGE,
        });

        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("path trace uniforms"),
            size: std::mem::size_of::<PathTraceUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let accumulation_buffer = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("path trace accumulation"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba32Uint, // Use uint for read-write storage, convert in shader
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });

        let output_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("path trace output"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm, // Storage textures can't be sRGB
            usage: wgpu::TextureUsages::STORAGE_BINDING
                | wgpu::TextureUsages::COPY_SRC
                | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });

        let hit_mask_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("path trace hit mask"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R32Uint,
            usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });

        let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("path trace bind group layout"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: true },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: true },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: true },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                // Accumulation buffer removed - render all samples in one pass
                wgpu::BindGroupLayoutEntry {
                    binding: 4, // Renumbered from 5
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: wgpu::TextureFormat::Rgba8Unorm, // Storage textures can't be sRGB
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::StorageTexture {
                        access: wgpu::StorageTextureAccess::WriteOnly,
                        format: wgpu::TextureFormat::R32Uint,
                        view_dimension: wgpu::TextureViewDimension::D2,
                    },
                    count: None,
                },
            ],
        });

        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("path trace bind group"),
            layout: &bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: bvh_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: triangle_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: material_buffer.as_entire_binding(),
                },
                // Accumulation buffer removed - rendering all samples in one pass
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(
                        &output_texture.create_view(&wgpu::TextureViewDescriptor::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::TextureView(
                        &hit_mask_texture.create_view(&wgpu::TextureViewDescriptor::default()),
                    ),
                },
            ],
        });

        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("path trace shader"),
            source: wgpu::ShaderSource::Wgsl(crate::shader!("path_trace.wgsl").into()),
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("path trace pipeline layout"),
            bind_group_layouts: &[Some(&bind_group_layout)],
            immediate_size: 0,
        });

        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("path trace pipeline"),
            layout: Some(&pipeline_layout),
            module: &shader,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });

        Self {
            pipeline,
            bind_group,
            _bind_group_layout: bind_group_layout,
            _accumulation_buffer: accumulation_buffer,
            output_texture,
            hit_mask_texture,
            _bvh_buffer: bvh_buffer,
            _triangle_buffer: triangle_buffer,
            _material_buffer: material_buffer,
            uniform_buffer,
            width,
            height,
            sample_count: 0,
            max_bounces,
        }
    }

    pub fn trace_samples(
        &mut self,
        gpu: &Gpu,
        view_proj_inv: Mat4,
        camera_pos: Vec3,
        samples: u32,
        bg_color: [f32; 3],
    ) {
        let device = &gpu.device;
        let queue = &gpu.queue;

        for _ in 0..samples {
            let uniforms = PathTraceUniforms {
                view_proj_inv: view_proj_inv.to_cols_array_2d(),
                camera_pos: [camera_pos.x, camera_pos.y, camera_pos.z, 1.0],
                params0: [self.width, self.height, samples, self.max_bounces],
                params1: [0, 0, 0, 0], // num_triangles, num_lights set during scene extract
                ambient: [bg_color[0], bg_color[1], bg_color[2], 1.0],
                env_params: [1.92, 0.0, 0.0, 0.0], // boosted to match raster luminance
            };

            queue.write_buffer(&self.uniform_buffer, 0, bytemuck::bytes_of(&uniforms));

            let mut encoder =
                device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });

            {
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some("path trace pass"),
                    timestamp_writes: None,
                });
                pass.set_pipeline(&self.pipeline);
                pass.set_bind_group(0, &self.bind_group, &[]);
                pass.dispatch_workgroups(self.width.div_ceil(8), self.height.div_ceil(8), 1);
            }

            queue.submit(Some(encoder.finish()));
            self.sample_count += 1;
        }
    }

    pub fn get_output(&self) -> &wgpu::Texture {
        &self.output_texture
    }

    pub fn get_hit_mask(&self) -> &wgpu::Texture {
        &self.hit_mask_texture
    }
}
