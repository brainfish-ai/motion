//! Skinning and morph targets on the GPU: a compute pre-pass writes each
//! posed glTF model's vertex buffer, so every pipeline that draws it
//! (opaque, shadow, cut-out, reflection) reads posed vertices unchanged.
//! The CPU only builds a small matrix table and morph weights per frame.
//! Used where the device runs compute shaders with storage buffers;
//! elsewhere (WebGL2, GL) the CPU path in model.rs poses the vertices.

use bytemuck::{Pod, Zeroable};
use glam::Mat4;

use crate::geometry::Vertex;
use crate::model::{Model, MorphFn, Playback, PoseScratch, SkinData};

const WORKGROUP: u32 = 64;
/// Storage buffers `skin.wgsl` binds.
const BUFFERS: u32 = 5;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct SkinRaw {
    joints: [u32; 4],
    weights: [f32; 4],
    morph: [u32; 2],
    _pad: [u32; 2],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct DeltaRaw {
    p: [f32; 3],
    k: u32,
    n: [f32; 3],
    _pad: u32,
}

/// Whether the device can skin on the GPU. GL is left out: WebGL2 has no
/// compute, and the CPU path is the tested one there.
pub(crate) fn supported(adapter: &wgpu::Adapter, device: &wgpu::Device) -> bool {
    let l = device.limits();
    adapter.get_info().backend != wgpu::Backend::Gl
        && adapter
            .get_downlevel_capabilities()
            .flags
            .contains(wgpu::DownlevelFlags::COMPUTE_SHADERS)
        && l.max_storage_buffers_per_shader_stage >= BUFFERS
        && l.max_compute_workgroup_size_x >= WORKGROUP
        && l.max_compute_invocations_per_workgroup >= WORKGROUP
        && l.max_compute_workgroups_per_dimension > 0
}

pub(crate) struct SkinPipeline {
    pipeline: wgpu::ComputePipeline,
    layout: wgpu::BindGroupLayout,
    max_binding: u64,
    max_groups: u32,
}

impl SkinPipeline {
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let entry = |binding: u32, read_only: bool| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("skin"),
            entries: &[
                entry(0, true),
                entry(1, true),
                entry(2, true),
                entry(3, true),
                entry(4, false),
            ],
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("skin"),
            source: wgpu::ShaderSource::Wgsl(crate::shader!("skin.wgsl").into()),
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("skin"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("skin"),
            layout: Some(&pipeline_layout),
            module: &module,
            entry_point: Some("cs_skin"),
            compilation_options: Default::default(),
            cache: None,
        });
        let l = device.limits();
        Self {
            pipeline,
            layout,
            max_binding: l.max_storage_buffer_binding_size,
            max_groups: l.max_compute_workgroups_per_dimension,
        }
    }

    /// GPU buffers to pose `model`'s parts `name` (fitted by `fit`) into
    /// `vertices`, a buffer made with `STORAGE` usage holding them in
    /// [`Model::select`] order. `None` when they don't fit the device's
    /// storage bindings (the CPU path poses them then).
    pub(crate) fn deform(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        (model, name, fit): (&Model, Option<&str>, Mat4),
        vertices: &wgpu::Buffer,
    ) -> Option<SkinDeform> {
        let data = model.skin_data(name);
        let n = data.vertices.len();
        let floats = 16 * data.mats + data.weights.div_ceil(4) * 4;
        let sizes = [
            n * 64,
            n * std::mem::size_of::<SkinRaw>(),
            data.deltas.len() * std::mem::size_of::<DeltaRaw>(),
            floats * 4,
            n * std::mem::size_of::<Vertex>(),
        ];
        if n == 0
            || vertices.size() < sizes[4] as u64
            || sizes.iter().any(|&s| s as u64 > self.max_binding)
        {
            return None;
        }
        let groups = (n as u32).div_ceil(WORKGROUP);
        let groups = if groups <= self.max_groups {
            [groups, 1]
        } else {
            [self.max_groups, groups.div_ceil(self.max_groups)]
        };
        if groups[1] > self.max_groups {
            return None;
        }
        let SkinData {
            vertices: rest,
            joints,
            deltas,
            mats,
            weights,
        } = data;
        let rest: Vec<[f32; 16]> = rest
            .iter()
            .map(|v| {
                let (p, nm, t) = (v.position, v.normal, v.tangent);
                [
                    p[0], p[1], p[2], nm[0], nm[1], nm[2], v.uv[0], v.uv[1], v.uv1[0], v.uv1[1],
                    t[0], t[1], t[2], t[3], 0.0, 0.0,
                ]
            })
            .collect();
        let skin: Vec<SkinRaw> = joints
            .iter()
            .map(|&(joints, weights, morph)| SkinRaw {
                joints,
                weights,
                morph,
                _pad: [0; 2],
            })
            .collect();
        // Weight slots become scalar indices into the pose buffer.
        let at = 16 * mats as u32;
        let mut deltas: Vec<DeltaRaw> = deltas
            .iter()
            .map(|&(k, p, n)| DeltaRaw {
                p,
                k: at + k,
                n,
                _pad: 0,
            })
            .collect();
        if deltas.is_empty() {
            deltas.push(DeltaRaw::zeroed());
        }
        let buffer = |label: &str, bytes: &[u8]| {
            let b = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size: bytes.len() as u64,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            queue.write_buffer(&b, 0, bytes);
            b
        };
        let rest = buffer("skin rest", bytemuck::cast_slice(&rest));
        let skin = buffer("skin joints", bytemuck::cast_slice(&skin));
        let deltas = buffer("skin morphs", bytemuck::cast_slice(&deltas));
        let pose = buffer("skin pose", &vec![0u8; floats * 4]);
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("skin"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: rest.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: skin.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: deltas.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: pose.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                        buffer: vertices,
                        offset: 0,
                        size: wgpu::BufferSize::new(sizes[4] as u64),
                    }),
                },
            ],
        });
        Some(SkinDeform {
            group,
            pose,
            groups,
            fit,
            mats: Vec::with_capacity(mats),
            weights: Vec::with_capacity(weights),
            data: Vec::with_capacity(floats),
            scratch: PoseScratch::default(),
        })
    }

    /// One compute pass posing every model in `deforms`.
    pub(crate) fn encode<'a>(
        &self,
        enc: &mut wgpu::CommandEncoder,
        deforms: impl Iterator<Item = &'a SkinDeform>,
    ) {
        let mut deforms = deforms.peekable();
        if deforms.peek().is_none() {
            return;
        }
        let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor {
            label: Some("skin"),
            timestamp_writes: None,
        });
        pass.set_pipeline(&self.pipeline);
        for d in deforms {
            pass.set_bind_group(0, &d.group, &[]);
            pass.dispatch_workgroups(d.groups[0], d.groups[1], 1);
        }
    }
}

/// One posed model's GPU buffers and per-frame matrix table.
pub(crate) struct SkinDeform {
    group: wgpu::BindGroup,
    pose: wgpu::Buffer,
    groups: [u32; 2],
    /// The model's `fit`, from its rest pose.
    fit: Mat4,
    mats: Vec<Mat4>,
    weights: Vec<f32>,
    /// What goes into `pose` this frame.
    data: Vec<f32>,
    scratch: PoseScratch,
}

impl SkinDeform {
    /// This frame's table for a model playing `play`.
    pub(crate) fn pose(
        &mut self,
        model: &Model,
        name: Option<&str>,
        play: Playback<'_>,
        morph: MorphFn<'_>,
    ) {
        model.skin_pose(
            name,
            self.fit,
            play,
            morph,
            &mut self.scratch,
            &mut self.mats,
            &mut self.weights,
        );
        self.pack();
    }

    /// This frame's table from pre-fitted glTF node matrices.
    pub(crate) fn pose_fitted(
        &mut self,
        model: &Model,
        name: Option<&str>,
        fitted_world: &[Mat4],
        morph: MorphFn<'_>,
    ) {
        model.skin_pose_fitted(
            name,
            fitted_world,
            morph,
            &mut self.scratch,
            (&mut self.mats, &mut self.weights),
        );
        self.pack();
    }

    fn pack(&mut self) {
        self.data.clear();
        // Never past the buffer made for the model's table.
        if self.mats.len() * 16 + self.weights.len() > self.data.capacity() {
            return;
        }
        for m in &self.mats {
            self.data.extend_from_slice(&m.to_cols_array());
        }
        self.data.extend_from_slice(&self.weights);
    }

    pub(crate) fn upload(&self, queue: &wgpu::Queue) {
        if !self.data.is_empty() {
            queue.write_buffer(&self.pose, 0, bytemuck::cast_slice(&self.data));
        }
    }
}
