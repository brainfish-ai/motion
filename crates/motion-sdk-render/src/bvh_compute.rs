#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Batch ray queries on the GPU: closest hit and occlusion over a
//! [`FlatBvh`] in a WGSL compute pass with stackless traversal.

use bytemuck::{Pod, Zeroable};
use wgpu::util::DeviceExt;

use crate::bvh::{BvhNode, FlatBvh, FlatTri, Hit, Ray};
use crate::gpu::Gpu;

const WORKGROUP: u32 = 64;
const MAX_GROUPS_X: u32 = 65_535;

/// What a dispatch computes per ray.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Query {
    /// The closest hit.
    Closest,
    /// Any hit within the segment (shadow and visibility rays).
    Occluded,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct Params {
    count: u32,
    stride: u32,
    pad: [u32; 2],
}

/// A BVH uploaded for compute raycasting.
pub struct GpuRaycaster {
    closest: wgpu::ComputePipeline,
    occluded: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    nodes: wgpu::Buffer,
    tris: wgpu::Buffer,
}

/// Rays uploaded with room for their results, reusable across dispatches.
pub struct RayBatch {
    hits: wgpu::Buffer,
    readback: wgpu::Buffer,
    bind: wgpu::BindGroup,
    count: u32,
    groups: (u32, u32),
    _rays: wgpu::Buffer,
    _params: wgpu::Buffer,
}

impl RayBatch {
    pub fn len(&self) -> usize {
        self.count as usize
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }
}

impl GpuRaycaster {
    pub fn new(gpu: &Gpu, bvh: &FlatBvh) -> Self {
        let empty = [BvhNode {
            min: [1.0; 3],
            link: 1,
            max: [-1.0; 3],
            count: 0,
        }];
        let nodes = if bvh.nodes.is_empty() {
            &empty[..]
        } else {
            &bvh.nodes
        };
        Self::from_parts(
            gpu,
            bytemuck::cast_slice(nodes),
            &bvh.tris,
            crate::shader!("bvh_raycast.wgsl"),
        )
    }

    /// Any node layout with a shader that reads it through the same
    /// bindings and entry points (`closest`, `occluded`); benchmarks use it
    /// to run the previous stack traversal side by side.
    #[doc(hidden)]
    pub fn from_parts(gpu: &Gpu, nodes: &[u8], tris: &[FlatTri], wgsl: &str) -> Self {
        let device = &gpu.device;
        let storage = |label, contents: &[u8]| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some(label),
                contents,
                usage: wgpu::BufferUsages::STORAGE,
            })
        };
        let pad = [FlatTri::default()];
        let tris = if tris.is_empty() { &pad[..] } else { tris };
        let nodes = storage("bvh nodes", nodes);
        let tris = storage("bvh triangles", bytemuck::cast_slice(tris));

        let entry = |binding, ty| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty,
            count: None,
        };
        let buffer = |ty| wgpu::BindingType::Buffer {
            ty,
            has_dynamic_offset: false,
            min_binding_size: None,
        };
        let read = wgpu::BufferBindingType::Storage { read_only: true };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("bvh raycast"),
            entries: &[
                entry(0, buffer(read)),
                entry(1, buffer(read)),
                entry(2, buffer(read)),
                entry(
                    3,
                    buffer(wgpu::BufferBindingType::Storage { read_only: false }),
                ),
                entry(4, buffer(wgpu::BufferBindingType::Uniform)),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("bvh raycast"),
            source: wgpu::ShaderSource::Wgsl(wgsl.into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("bvh raycast"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = |entry| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        Self {
            closest: pipeline("closest"),
            occluded: pipeline("occluded"),
            layout,
            nodes,
            tris,
        }
    }

    /// Upload `rays` and allocate their results.
    pub fn batch(&self, gpu: &Gpu, rays: &[Ray]) -> RayBatch {
        let device = &gpu.device;
        let count = rays.len() as u32;
        let groups = count.div_ceil(WORKGROUP).max(1);
        let groups = (groups.min(MAX_GROUPS_X), groups.div_ceil(MAX_GROUPS_X));
        let pad = [Ray::new(glam::Vec3::ZERO, glam::Vec3::X)];
        let rays_buf = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("bvh rays"),
            contents: bytemuck::cast_slice(if rays.is_empty() { &pad[..] } else { rays }),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let size = (count.max(1) as u64) * std::mem::size_of::<Hit>() as u64;
        let hits = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("bvh hits"),
            size,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let readback = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("bvh hits readback"),
            size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let params = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("bvh raycast params"),
            contents: bytemuck::bytes_of(&Params {
                count,
                stride: groups.0 * WORKGROUP,
                pad: [0; 2],
            }),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("bvh raycast"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.nodes.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: self.tris.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: rays_buf.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: hits.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: params.as_entire_binding(),
                },
            ],
        });
        RayBatch {
            hits,
            readback,
            bind,
            count,
            groups,
            _rays: rays_buf,
            _params: params,
        }
    }

    /// Run `query` over `batch` and wait for the GPU to finish.
    pub fn dispatch(&self, gpu: &Gpu, batch: &RayBatch, query: Query) {
        if batch.is_empty() {
            return;
        }
        let mut encoder = gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("bvh raycast"),
            });
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("bvh raycast"),
                timestamp_writes: None,
            });
            pass.set_pipeline(match query {
                Query::Closest => &self.closest,
                Query::Occluded => &self.occluded,
            });
            pass.set_bind_group(0, &batch.bind, &[]);
            pass.dispatch_workgroups(batch.groups.0, batch.groups.1, 1);
        }
        gpu.queue.submit(Some(encoder.finish()));
        wait(gpu);
    }

    /// Copy the last dispatch's results back. Misses are [`Hit::MISS`].
    pub fn read(&self, gpu: &Gpu, batch: &RayBatch) -> Vec<Hit> {
        if batch.is_empty() {
            return Vec::new();
        }
        let mut encoder = gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("bvh hits readback"),
            });
        encoder.copy_buffer_to_buffer(&batch.hits, 0, &batch.readback, 0, batch.hits.size());
        gpu.queue.submit(Some(encoder.finish()));
        let slice = batch.readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        wait(gpu);
        rx.recv().expect("map callback").expect("map hits");
        let hits = {
            let data = slice.get_mapped_range().expect("mapped range");
            bytemuck::cast_slice::<u8, Hit>(&data)[..batch.len()]
                .iter()
                .map(|h| if h.is_hit() { *h } else { Hit::MISS })
                .collect()
        };
        batch.readback.unmap();
        hits
    }

    /// Closest hit of every ray.
    pub fn closest(&self, gpu: &Gpu, rays: &[Ray]) -> Vec<Hit> {
        let batch = self.batch(gpu, rays);
        self.dispatch(gpu, &batch, Query::Closest);
        self.read(gpu, &batch)
    }

    /// Whether each ray is blocked within its segment.
    pub fn occluded(&self, gpu: &Gpu, rays: &[Ray]) -> Vec<bool> {
        let batch = self.batch(gpu, rays);
        self.dispatch(gpu, &batch, Query::Occluded);
        self.read(gpu, &batch).iter().map(Hit::is_hit).collect()
    }
}

fn wait(gpu: &Gpu) {
    gpu.device
        .poll(wgpu::PollType::Wait {
            submission_index: None,
            timeout: None,
        })
        .expect("poll");
}
