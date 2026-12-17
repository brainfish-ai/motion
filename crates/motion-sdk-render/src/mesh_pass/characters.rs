//! Character drawing for imported models: their own materials, GPU
//! skinning and the humanoid clip library.

use super::*;

/// The clip `animation.clip` names in `model`: the file's own, a `bvh:` /
/// `bvh-mirror:` mocap clip, or the `library:` clip baked for this node's
/// options (see `MeshPass::bake_library` / `MeshPass::bake_bvh`).
pub(super) fn clip_index(
    model: &crate::model::Model,
    m: &motion_sdk_spec::Model,
    a: &motion_sdk_spec::ModelAnimation,
) -> Option<usize> {
    #[cfg(feature = "controlnet")]
    if let Some(c) = a.clip.as_deref().filter(|c| bvh_clip(c).is_some()) {
        return model.clip(Some(&bvh_key(m, c, a.plant_feet)));
    }
    #[cfg(feature = "humanoid")]
    if let Some(c) = a
        .clip
        .as_deref()
        .filter(|c| motion_sdk_spec::humanoid::library_clip(c).is_some())
    {
        return model.clip(Some(&library_key(m, c, a.plant_feet)));
    }
    let _ = m;
    model.clip(a.clip.as_deref())
}

/// `clip_index` for a layer's clip (layers never plant feet).
pub(super) fn layer_index(
    model: &crate::model::Model,
    m: &motion_sdk_spec::Model,
    clip: &str,
) -> Option<usize> {
    #[cfg(feature = "controlnet")]
    if bvh_clip(clip).is_some() {
        return model.clip(Some(&bvh_key(m, clip, false)));
    }
    #[cfg(feature = "humanoid")]
    if motion_sdk_spec::humanoid::library_clip(clip).is_some() {
        return model.clip(Some(&library_key(m, clip, false)));
    }
    let _ = m;
    model.clip(Some(clip))
}

#[cfg(feature = "controlnet")]
pub(super) fn bvh_clip(clip: &str) -> Option<(&str, bool)> {
    if let Some(path) = clip.strip_prefix("bvh-mirror:") {
        let p = path.trim();
        return (!p.is_empty()).then_some((p, true));
    }
    if let Some(path) = clip.strip_prefix("bvh:") {
        let p = path.trim();
        return (!p.is_empty()).then_some((p, false));
    }
    None
}

#[cfg(feature = "controlnet")]
pub(super) fn bvh_key(m: &motion_sdk_spec::Model, clip: &str, plant_feet: bool) -> String {
    let mut key = clip.to_string();
    if plant_feet {
        key.push_str("|plant_feet");
    }
    for (bone, node) in &m.humanoid {
        key.push('|');
        key.push_str(bone);
        key.push('=');
        key.push_str(node);
    }
    key
}

#[cfg(feature = "humanoid")]
pub(super) fn library_key(m: &motion_sdk_spec::Model, clip: &str, plant_feet: bool) -> String {
    let mut key = clip.to_string();
    if plant_feet {
        key.push_str("|plant_feet");
    }
    for (bone, node) in &m.humanoid {
        key.push('|');
        key.push_str(bone);
        key.push('=');
        key.push_str(node);
    }
    key
}

/// `src`s of the models that some node draws with the file's own materials
/// (it sets no `material`).
#[cfg(feature = "model-materials")]
pub(super) fn own_shaded(scene: &Scene) -> Vec<&str> {
    let mut out: Vec<&str> = Vec::new();
    for mesh in scene.nodes.values().filter_map(|n| n.mesh.as_ref()) {
        if let (None, Geometry::Model(m)) = (&mesh.material, &mesh.geometry) {
            if !out.contains(&m.src.as_str()) {
                out.push(&m.src);
            }
        }
    }
    out
}

impl MeshPass {
    /// Upload the images of models drawn with their own materials (once
    /// each: names come from the pixels).
    #[cfg(feature = "model-materials")]
    pub(super) fn upload_model_images(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
    ) {
        let mut grown = false;
        for src in own_shaded(scene) {
            let Some((_, model)) = self.models.iter().find(|(s, _)| s == src) else {
                continue;
            };
            for (name, image) in model.images() {
                if self.textures.get(name, name).is_none() {
                    // Never fails: the reader builds well-formed images.
                    grown |= self
                        .textures
                        .insert(device, queue, name, name, image, false)
                        .unwrap_or(false);
                }
            }
        }
        if grown {
            self.regroup(device);
        }
    }

    /// For a model node that sets no `material`: a mesh per glTF material
    /// with that material, all sharing `base`'s vertex buffer (so a posed
    /// model still uploads its vertices once). Empty to draw `base` with
    /// the node's material (a file without materials).
    #[cfg(feature = "model-materials")]
    pub(super) fn own_groups(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        base: u32,
        g: &Geometry,
        mats: &BTreeMap<String, ResolvedMat>,
    ) -> Vec<(u32, ResolvedMat)> {
        let Geometry::Model(m) = g else {
            return Vec::new();
        };
        let Some((src, model)) = self.models.iter().find(|(s, _)| *s == m.src) else {
            return Vec::new();
        };
        if model.materials().is_empty() {
            return Vec::new();
        }
        // A material the table had no room for falls back to the default.
        let mat = |k: Option<usize>| {
            k.and_then(|k| mats.get(&crate::model::material_name(src, k)))
                .or_else(|| mats.get(""))
                .copied()
                .unwrap_or(ResolvedMat {
                    index: 0,
                    transparent: false,
                    variant: Variant::Pbr,
                    water: false,
                })
        };
        let groups = model.material_groups(m.mesh.as_deref());
        if let [(k, _)] = groups.as_slice() {
            return vec![(base, mat(*k))];
        }
        let Some(b) = self.meshes.get(base as usize) else {
            return Vec::new();
        };
        let (vertices, radius) = (b.vertices.clone(), b.radius);
        let mut out = Vec::with_capacity(groups.len());
        for (k, tris) in &groups {
            let indices = upload_buffer(
                device,
                queue,
                "indices",
                bytemuck::cast_slice(tris),
                wgpu::BufferUsages::INDEX,
            );
            self.meshes.push(GpuMesh {
                geometry: g.clone(),
                vertices: vertices.clone(),
                indices,
                index_count: tris.len() as u32,
                #[cfg(feature = "wireframe")]
                edges: None,
                radius,
                owned: true,
                cpu: None,
            });
            out.push(((self.meshes.len() - 1) as u32, mat(*k)));
        }
        out
    }

    /// Build the skinning pre-pass, for a device that can run it
    /// ([`crate::skin_gpu::supported`]). Before the first rebuild.
    /// Replaces the item just pushed for a model drawn with its own
    /// materials (no `material`) by one item per material group.
    /// `own_cache` keeps the groups of static models by the whole model's
    /// mesh, shared by every node drawing one so they still instance.
    #[cfg(feature = "model-materials")]
    pub(super) fn split_own_draws(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        mesh: &motion_sdk_spec::Mesh,
        mats: &BTreeMap<String, ResolvedMat>,
        own_cache: &mut Vec<(u32, Vec<(u32, ResolvedMat)>)>,
        used: &mut Vec<bool>,
    ) {
        let Some(mesh_idx) = self.items.last().map(|it| it.mesh) else {
            return;
        };
        if mesh.material.is_some() {
            return;
        }
        let shared = own_cache.iter().find(|(b, _)| *b == mesh_idx);
        let groups = match shared {
            Some((_, g)) => g.clone(),
            None => self.own_groups(device, queue, mesh_idx, &mesh.geometry, mats),
        };
        if groups.is_empty() {
            return;
        }
        if self.meshes[mesh_idx as usize].owned {
            // A posed model: the deform uploads into the shared vertex
            // buffer through its first group.
            if groups[0].0 != mesh_idx {
                for d in &mut self.deforms {
                    if d.mesh == mesh_idx {
                        d.mesh = groups[0].0;
                    }
                }
                used[mesh_idx as usize] = false;
            }
        } else if shared.is_none() {
            own_cache.push((mesh_idx, groups.clone()));
        }
        used.resize(self.meshes.len(), false);
        for &(m, _) in &groups {
            used[m as usize] = true;
        }
        let Some(base) = self.items.pop() else {
            return;
        };
        let cast = |transparent: bool| f32::from(u8::from(mesh.cast_shadows && !transparent));
        let flags = base.shadow_flags - cast(base.transparent);
        let mut instances = base.instances;
        let last = groups.len() - 1;
        for (k, (m, mat)) in groups.into_iter().enumerate() {
            let instances = if k == last {
                std::mem::take(&mut instances)
            } else {
                instances.clone()
            };
            self.items.push(Item {
                node: base.node,
                mesh: m,
                material: mat.index,
                transparent: mat.transparent,
                variant: mat.variant,
                shadow_flags: flags + cast(mat.transparent),
                interactive: base.interactive,
                water: mat.water,
                clip: base.clip,
                #[cfg(feature = "stylise")]
                overlay: base.overlay,
                instances,
                #[cfg(feature = "text3d")]
                glyphs: None,
                batch: base.batch,
            });
        }
    }

    #[cfg(feature = "gpu-skin")]
    pub fn enable_gpu_skin(&mut self, device: &wgpu::Device) {
        self.skin = Some(crate::skin_gpu::SkinPipeline::new(device));
    }

    /// Pose glTF models on the GPU where it can (the default), or always
    /// on the CPU. Takes effect from the next frame.
    #[cfg(feature = "gpu-skin")]
    pub fn set_gpu_skin(&mut self, on: bool) {
        self.skin_on = on;
    }

    #[cfg(feature = "gpu-skin")]
    pub fn gpu_skin(&self) -> bool {
        self.skin_on && self.skin.is_some()
    }

    /// A posed model's vertex buffer usage: the skinning pre-pass also
    /// writes it as storage.
    pub(super) fn posed_usage(&self) -> wgpu::BufferUsages {
        #[cfg(feature = "gpu-skin")]
        if self.skin.is_some() {
            return wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::STORAGE;
        }
        wgpu::BufferUsages::VERTEX
    }

    /// The pre-pass buffers posing `m`'s model into `vertices`.
    #[cfg(feature = "gpu-skin")]
    pub(super) fn skin_deform(
        &self,
        (device, queue): (&wgpu::Device, &wgpu::Queue),
        model: &crate::model::Model,
        m: &motion_sdk_spec::Model,
        vertices: &wgpu::Buffer,
    ) -> Option<Box<crate::skin_gpu::SkinDeform>> {
        let fit = model.fit_matrix(m.mesh.as_deref(), m.fit);
        let d = self.skin.as_ref()?;
        d.deform(device, queue, (model, m.mesh.as_deref(), fit), vertices)
            .map(Box::new)
    }

    /// Retargets the `library:` clips `m` plays (main clip and layers) onto
    /// its model, once per clip and option set.
    #[cfg(feature = "humanoid")]
    pub(super) fn bake_library(&mut self, m: &motion_sdk_spec::Model) {
        use motion_sdk_spec::humanoid::library_clip;
        let Some(a) = &m.animation else {
            return;
        };
        let mut wanted: Vec<(String, &str, bool)> = Vec::new();
        if let Some(c) = a.clip.as_deref() {
            if let Some(name) = library_clip(c) {
                wanted.push((library_key(m, c, a.plant_feet), name, a.plant_feet));
            }
        }
        for l in &a.layers {
            if let Some(name) = library_clip(&l.clip) {
                wanted.push((library_key(m, &l.clip, false), name, false));
            }
        }
        let Some((_, model)) = self.models.iter_mut().find(|(s, _)| *s == m.src) else {
            return;
        };
        if wanted.iter().all(|w| model.clip(Some(&w.0)).is_some()) {
            return;
        }
        let library = self.library.get_or_insert_with(|| {
            let lib =
                crate::model::Model::parse(crate::humanoid::LIBRARY, &mut |_| Err(String::new()))
                    .ok()?;
            let map = crate::humanoid::BoneMap::detect(&lib);
            Some((lib, map))
        });
        let Some((lib, lib_map)) = library.as_ref() else {
            return;
        };
        let map = crate::humanoid::BoneMap::with_overrides(
            model,
            m.humanoid.iter().map(|(b, n)| (b.as_str(), n.as_str())),
        );
        for (key, name, plant_feet) in wanted {
            if model.clip(Some(&key)).is_none() {
                if let Some(c) = lib.clip(Some(name)) {
                    let opts = crate::humanoid::Options {
                        plant_feet,
                        neutral: lib.clip(Some("idle")),
                    };
                    model.add_retargeted(&map, lib, lib_map, c, &key, opts);
                }
            }
        }
    }

    /// Record any `bvh:` / `bvh-mirror:` clips named on `m` that are not yet
    /// loaded, and retarget loaded ones onto `m`'s glTF model once per option set.
    #[cfg(feature = "controlnet")]
    pub(super) fn bake_bvh(&mut self, m: &motion_sdk_spec::Model) {
        let Some(a) = &m.animation else {
            return;
        };
        let mut wanted: Vec<(String, String, bool, bool)> = Vec::new();
        if let Some(c) = a.clip.as_deref() {
            if let Some((src, mirror)) = bvh_clip(c) {
                wanted.push((
                    bvh_key(m, c, a.plant_feet),
                    src.to_string(),
                    mirror,
                    a.plant_feet,
                ));
            }
        }
        for l in &a.layers {
            if let Some((src, mirror)) = bvh_clip(&l.clip) {
                wanted.push((bvh_key(m, &l.clip, false), src.to_string(), mirror, false));
            }
        }
        if wanted.is_empty() {
            return;
        }

        // Record missing BVH files immediately so hosts can fetch them even while
        // the target glTF model is still loading.
        for (_, src, _, _) in &wanted {
            if !self.bvhs.iter().any(|(s, _)| s == src) && !self.wanted_bvhs.contains(src) {
                self.wanted_bvhs.push(src.clone());
            }
        }

        let Some(model_idx) = self.models.iter().position(|(s, _)| *s == m.src) else {
            return;
        };
        let overrides: Vec<(&str, &str)> = m
            .humanoid
            .iter()
            .map(|(b, n)| (b.as_str(), n.as_str()))
            .collect();

        for (key, src, mirror, plant_feet) in wanted {
            if self.models[model_idx].1.clip(Some(&key)).is_some() {
                continue;
            }
            let Some((_, bvh)) = self.bvhs.iter().find(|(s, _)| *s == src) else {
                continue;
            };
            if mirror {
                let mir = bvh.mirrored();
                mir.retarget_onto(&mut self.models[model_idx].1, &key, &overrides, plant_feet);
            } else {
                bvh.retarget_onto(&mut self.models[model_idx].1, &key, &overrides, plant_feet);
            }
        }
    }

    /// This frame's root-motion offset of scene node `node`'s clip, if any:
    /// by node, so every material group of a split model moves with it.
    #[cfg(feature = "humanoid")]
    pub(super) fn root_offset(&self, node: u32) -> Option<Vec3> {
        self.deforms.iter().find_map(|d| match &d.kind {
            DeformKind::Clip { node: n, root, .. } if *n == node && *root != Vec3::ZERO => {
                Some(*root)
            }
            _ => None,
        })
    }
}
