//! glTF 2.0 import: every triangle primitive with its node transforms
//! applied, kept per (node, mesh) so a scene node can pick parts by name.
//! Reads `.glb` and `.gltf` (buffers embedded as data URIs, or files that
//! `resolve` loads). Skins and animation clips are kept so a node can play
//! a clip ([`Model::posed`]). Morph targets are kept
//! too: their position and normal offsets blend by the mesh's default
//! weights, a clip's `weights` channels and per-name overrides. With the
//! `model-materials` feature the file's materials and images are read too
//! (see [`material`]): a node that sets no `material` is shaded with them.

use glam::{Mat3, Mat4, Quat, Vec3};
use serde_json::Value;

use crate::geometry::{MeshData, Vertex};

#[cfg(feature = "meshopt")]
mod meshopt;

#[cfg(feature = "model-materials")]
mod material;
#[cfg(feature = "model-materials")]
pub use material::{is_own_texture, material_name};

/// A parsed model.
#[derive(Debug, Clone, Default)]
pub struct Model {
    parts: Vec<Part>,
    pub(crate) nodes: Vec<Joint>,
    pub(crate) skins: Vec<Skin>,
    pub(crate) clips: Vec<Clip>,
    #[cfg(feature = "model-materials")]
    own: material::Materials,
}

#[derive(Debug, Clone)]
struct Part {
    node: String,
    mesh: String,
    /// The glTF node that places it, and its skin if it has one.
    at: usize,
    skin: Option<usize>,
    /// World-space vertices in the rest pose.
    vertices: Vec<Vertex>,
    /// Mesh-space vertices (what poses transform) and, when skinned, each
    /// vertex's four joints (indices into the skin) and weights.
    local: Vec<Vertex>,
    weights: Vec<([u16; 4], [f32; 4])>,
    indices: Vec<u32>,
    /// Morph targets: per-vertex position and normal offsets (mesh space;
    /// `normal` empty when the file has none), their names (glTF
    /// `extras.targetNames`) and the weights the file sets (node `weights`,
    /// else mesh `weights`).
    targets: Vec<Target>,
    names: Vec<String>,
    defaults: Vec<f32>,
    /// The primitive's glTF material.
    #[cfg(feature = "model-materials")]
    material: Option<usize>,
}

#[derive(Debug, Clone)]
struct Target {
    position: Vec<[f32; 3]>,
    normal: Vec<[f32; 3]>,
}

/// A clip mixed over the main one (see [`Playback`]).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Layer {
    /// Clip index (past the last clip: ignored).
    pub clip: usize,
    /// Clip time in seconds, before looping or clamping.
    pub time: f32,
    pub looped: bool,
    /// 0..1: how far a blend moves toward this clip's pose, or how much of
    /// an additive clip's motion is added.
    pub weight: f32,
    /// Add the motion relative to the clip's first key instead of blending.
    pub additive: bool,
}

/// What a model plays this frame: a main clip (an index past the last clip
/// is the rest pose) at `time`, then `layers` mixed over it in order. Only
/// the nodes a layer's clip animates are affected; morph weights come from
/// the main clip.
#[derive(Debug, Clone, Copy)]
pub struct Playback<'a> {
    pub clip: usize,
    pub time: f32,
    pub looped: bool,
    pub layers: &'a [Layer],
    /// `(glTF node, delta)`: applied after the clip and layers, each
    /// multiplies that node's local transform (`model.bones` layered on the
    /// clip pose); child nodes follow.
    pub bones: &'a [(usize, Mat4)],
}

impl From<(usize, f32, bool)> for Playback<'static> {
    fn from((clip, time, looped): (usize, f32, bool)) -> Self {
        Self {
            clip,
            time,
            looped,
            layers: &[],
            bones: &[],
        }
    }
}

/// What [`Model::posed_changed`] remembers between calls: the last node
/// matrices and morph weights, so only parts that moved are rewritten.
#[derive(Debug, Clone, Default)]
pub struct PoseCache {
    mats: Vec<Mat4>,
    weights: Vec<f32>,
}

/// Morph weight overrides: `(target name, target index) -> weight`, or
/// `None` to keep the file's (or the clip's) weight.
pub type MorphFn<'a> = &'a dyn Fn(&str, usize) -> Option<f32>;

/// No morph overrides.
pub fn no_morph(_: &str, _: usize) -> Option<f32> {
    None
}

/// A glTF node's name, parent and rest transform (what clips animate).
#[derive(Debug, Clone)]
pub(crate) struct Joint {
    pub(crate) name: String,
    pub(crate) parent: Option<usize>,
    pub(crate) t: Vec3,
    pub(crate) r: Quat,
    pub(crate) s: Vec3,
}

/// A node's local translation, rotation and scale while it is posed.
#[derive(Debug, Clone, Copy)]
struct Trs {
    t: Vec3,
    r: Quat,
    s: Vec3,
}

impl Trs {
    fn of(j: &Joint) -> Self {
        Self {
            t: j.t,
            r: j.r,
            s: j.s,
        }
    }
}

/// Buffers reused to pose a model every frame without allocating.
#[derive(Debug, Clone, Default)]
pub struct PoseScratch {
    trs: Vec<Trs>,
    world: Vec<Mat4>,
    placed: Vec<bool>,
    #[cfg(feature = "gpu-skin")]
    w: Vec<f32>,
}

#[cfg(feature = "controlnet")]
impl PoseScratch {
    pub(crate) fn world(&self) -> &[Mat4] {
        &self.world
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Skin {
    pub(crate) joints: Vec<usize>,
    inverse_bind: Vec<Mat4>,
}

/// An animation clip: channels that key one node's translation, rotation or
/// scale.
#[derive(Debug, Clone)]
pub(crate) struct Clip {
    pub(crate) name: String,
    pub(crate) duration: f32,
    pub(crate) channels: Vec<Channel>,
    /// Ground travel over one play of the clip (model space), taken out of
    /// its hips by retargeting; root motion moves the node by it.
    pub(crate) travel: Vec3,
}

#[derive(Debug, Clone)]
pub(crate) struct Channel {
    pub(crate) node: usize,
    /// 0 translation, 1 rotation, 2 scale, 3 morph weights.
    pub(crate) path: u8,
    /// Values per key for `weights` (the mesh's target count), else 0.
    pub(crate) width: usize,
    /// 0 linear, 1 step, 2 cubic Hermite (three values per key).
    pub(crate) interp: u8,
    pub(crate) times: Vec<f32>,
    pub(crate) values: Vec<f32>,
}

pub(crate) type Resolve<'a> = &'a mut dyn FnMut(&str) -> Result<Vec<u8>, String>;

impl Model {
    /// Read and parse model `src`: a base64 data URI, or a path relative to
    /// `base` (external buffers and images relative to the file).
    #[cfg(not(target_arch = "wasm32"))]
    pub fn read(src: &str, base: &std::path::Path) -> Result<Self, String> {
        let path = base.join(src.trim());
        let bytes = match src.trim().strip_prefix("data:") {
            Some(rest) => rest
                .split_once(";base64,")
                .and_then(|(_, d)| crate::texture::base64(d))
                .ok_or_else(|| "data URI is not base64".to_string()),
            None if src.starts_with("http://") || src.starts_with("https://") => {
                Err("URLs load in the browser only; download the model and use a path".into())
            }
            None => std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display())),
        };
        let dir = path.parent().unwrap_or(base).to_path_buf();
        let mut files = |uri: &str| {
            std::fs::read(dir.join(uri)).map_err(|e| format!("{}: {e}", dir.join(uri).display()))
        };
        bytes.and_then(|b| Self::parse(&b, &mut files))
    }

    /// Parse `.glb` or `.gltf` bytes. `resolve` loads buffers stored in
    /// other files (by their relative URI).
    pub fn parse(bytes: &[u8], resolve: Resolve<'_>) -> Result<Self, String> {
        let (json, bin) = if bytes.starts_with(b"glTF") {
            glb(bytes)?
        } else {
            (bytes, None)
        };
        // From text, not bytes: the player already links the `&str` parser.
        let json = std::str::from_utf8(json).map_err(|_| "glTF JSON is not UTF-8")?;
        let doc: Value = serde_json::from_str(json).map_err(|e| format!("glTF JSON: {e}"))?;
        let mut buffers = Vec::new();
        for (i, b) in arr(&doc, "buffers").iter().enumerate() {
            let fallback = b["extensions"]["EXT_meshopt_compression"]["fallback"]
                .as_bool()
                .unwrap_or(false);
            buffers.push(match b["uri"].as_str() {
                Some(uri) => match uri.strip_prefix("data:") {
                    Some(rest) => rest
                        .split_once(";base64,")
                        .and_then(|(_, d)| crate::texture::base64(d))
                        .ok_or("buffer data URI is not base64")?,
                    None => resolve(uri)?,
                },
                None if i == 0 && !fallback => bin.ok_or("no BIN chunk for buffer 0")?.to_vec(),
                None if fallback => Vec::new(),
                None => return Err(format!("buffer {i} has no uri")),
            });
        }
        let decoded_views = decode_meshopt_views(&doc, &buffers)?;
        let gl = Gltf {
            doc: &doc,
            buffers,
            decoded_views,
        };
        let mut model = Model {
            #[cfg(feature = "model-materials")]
            own: material::read(&doc, &gl.buffers, resolve),
            ..Default::default()
        };
        let nodes = arr(&doc, "nodes");
        for n in nodes {
            let (s, r, t) = local(n).to_scale_rotation_translation();
            model.nodes.push(Joint {
                name: n["name"].as_str().unwrap_or_default().to_string(),
                parent: None,
                t,
                r,
                s,
            });
        }
        for (i, n) in nodes.iter().enumerate() {
            for c in arr(n, "children").iter().filter_map(index) {
                if let Some(j) = model.nodes.get_mut(c) {
                    j.parent = Some(i);
                }
            }
        }
        for s in arr(&doc, "skins") {
            let joints: Vec<usize> = arr(s, "joints").iter().filter_map(index).collect();
            if joints.iter().any(|&j| j >= nodes.len()) {
                return Err("skin joint out of range".into());
            }
            let inverse_bind = match index(&s["inverseBindMatrices"]) {
                Some(a) => gl
                    .accessor(a)?
                    .values
                    .chunks_exact(16)
                    .map(Mat4::from_cols_slice)
                    .collect(),
                None => vec![Mat4::IDENTITY; joints.len()],
            };
            if inverse_bind.len() < joints.len() {
                return Err("skin has fewer inverse bind matrices than joints".into());
            }
            model.skins.push(Skin {
                joints,
                inverse_bind,
            });
        }
        for (k, a) in arr(&doc, "animations").iter().enumerate() {
            let mut clip = Clip {
                name: a["name"]
                    .as_str()
                    .map_or_else(|| format!("{k}"), Into::into),
                duration: 0.0,
                channels: Vec::new(),
                travel: Vec3::ZERO,
            };
            let samplers = arr(a, "samplers");
            for c in arr(a, "channels") {
                let target = &c["target"];
                let path = match target["path"].as_str() {
                    Some("translation") => 0,
                    Some("rotation") => 1,
                    Some("scale") => 2,
                    Some("weights") => 3,
                    _ => continue,
                };
                let (Some(node), Some(sm)) = (
                    index(&target["node"]).filter(|&n| n < nodes.len()),
                    index(&c["sampler"]).and_then(|i| samplers.get(i)),
                ) else {
                    continue;
                };
                let (Some(input), Some(output)) = (index(&sm["input"]), index(&sm["output"]))
                else {
                    continue;
                };
                let times = gl.accessor(input)?.values;
                let interp = match sm["interpolation"].as_str() {
                    Some("STEP") => 1,
                    Some("CUBICSPLINE") => 2,
                    _ => 0,
                };
                let values = gl.accessor(output)?.values;
                let width = if path == 3 {
                    let targets =
                        |mi: usize| arr(&doc["meshes"][mi]["primitives"][0], "targets").len();
                    index(&nodes[node]["mesh"]).map_or(0, targets)
                } else {
                    0
                };
                if path == 3 && width == 0 {
                    continue;
                }
                let n = match path {
                    1 => 4,
                    3 => width,
                    _ => 3,
                } * if interp == 2 { 3 } else { 1 };
                if times.is_empty() || values.len() < times.len() * n {
                    return Err(format!("animation `{}` has a short channel", clip.name));
                }
                clip.duration = clip.duration.max(times[times.len() - 1]);
                clip.channels.push(Channel {
                    node,
                    path,
                    width,
                    interp,
                    times,
                    values,
                });
            }
            model.clips.push(clip);
        }
        let roots: Vec<usize> = match doc["scenes"].get(doc["scene"].as_u64().unwrap_or(0) as usize)
        {
            Some(s) => arr(s, "nodes").iter().filter_map(index).collect(),
            None => (0..nodes.len())
                .filter(|i| {
                    !nodes
                        .iter()
                        .any(|n| arr(n, "children").iter().any(|c| index(c) == Some(*i)))
                })
                .collect(),
        };
        let mut stack: Vec<(usize, Mat4, u32)> =
            roots.into_iter().map(|i| (i, Mat4::IDENTITY, 0)).collect();
        while let Some((i, parent, depth)) = stack.pop() {
            let node = nodes.get(i).ok_or("node index out of range")?;
            if depth > 64 {
                return Err("node hierarchy is deeper than 64 (a cycle?)".into());
            }
            let m = parent * local(node);
            if let Some(mi) = index(&node["mesh"]) {
                let skin = index(&node["skin"]).filter(|&s| s < model.skins.len());
                gl.mesh(&mut model, (i, node, skin), mi, m)?;
            }
            for c in arr(node, "children").iter().filter_map(index) {
                stack.push((c, m, depth + 1));
            }
        }
        // Skinned parts rest in their bind pose (the mesh node's own
        // transform doesn't apply to them).
        let mut rest = Vec::new();
        for k in 0..model.parts.len() {
            if model.parts[k].skin.is_some() {
                let one = Model {
                    parts: vec![model.parts[k].clone()],
                    nodes: model.nodes.clone(),
                    skins: model.skins.clone(),
                    ..Default::default()
                };
                one.posed(None, None, 0, 0.0, false, &mut rest);
                model.parts[k].vertices.clone_from(&rest);
            }
        }
        Ok(model)
    }

    /// The parts named `name` (a glTF mesh or node name; all when `None`)
    /// merged into one mesh, scaled to `fit` if given.
    pub fn select(&self, name: Option<&str>, fit: Option<f32>) -> MeshData {
        let mut out = MeshData::default();
        for p in self.picked(name) {
            let base = out.vertices.len() as u32;
            out.vertices.extend_from_slice(&p.vertices);
            out.indices.extend(p.indices.iter().map(|i| i + base));
        }
        if let Some((c, s)) = self.fitting(name, fit) {
            for v in &mut out.vertices {
                v.position = ((Vec3::from(v.position) - c) * s).into();
            }
        }
        out.radius = out
            .vertices
            .iter()
            .map(|v| Vec3::from(v.position).length())
            .fold(0.0, f32::max);
        out
    }

    /// Recompute every part's rest-pose tangents with `f(vertices, indices)`.
    /// For comparing tangent generators (see `tests/tangent_compare.rs`).
    #[doc(hidden)]
    pub fn retangent(&mut self, f: &dyn Fn(&mut [Vertex], &[u32])) {
        for p in &mut self.parts {
            f(&mut p.vertices, &p.indices);
        }
    }

    /// [`Model::select`] with morph target weights overridden by `morph`
    /// (by target name or index).
    pub fn select_morphed(
        &self,
        name: Option<&str>,
        fit: Option<f32>,
        morph: MorphFn<'_>,
    ) -> MeshData {
        let mut out = self.select(name, fit);
        if self.has_morph(name) {
            let mut posed = Vec::with_capacity(out.vertices.len());
            self.posed_changed(
                name,
                fit,
                (usize::MAX, 0.0, false).into(),
                morph,
                &mut PoseCache::default(),
                &mut posed,
                None,
            );
            if posed.len() == out.vertices.len() {
                out.vertices = posed;
            }
        }
        out
    }

    fn picked<'a>(&'a self, name: Option<&'a str>) -> impl Iterator<Item = &'a Part> + 'a {
        self.parts
            .iter()
            .filter(move |p| name.is_none_or(|n| n == p.node || n == p.mesh))
    }

    /// The offset and scale that `fit` applies, from the rest pose (so a
    /// playing clip doesn't rescale the model every frame).
    fn fitting(&self, name: Option<&str>, fit: Option<f32>) -> Option<(Vec3, f32)> {
        let fit = fit?;
        let (mut lo, mut hi) = (Vec3::INFINITY, Vec3::NEG_INFINITY);
        for v in self.picked(name).flat_map(|p| &p.vertices) {
            lo = lo.min(v.position.into());
            hi = hi.max(v.position.into());
        }
        (lo.x <= hi.x).then(|| {
            let s = fit / (hi - lo).max_element().max(1e-6);
            (Vec3::new((lo.x + hi.x) * 0.5, lo.y, (lo.z + hi.z) * 0.5), s)
        })
    }

    /// Whether it has a clip named `clip` (the first clip when `None`).
    pub fn clip(&self, clip: Option<&str>) -> Option<usize> {
        match clip {
            None => (!self.clips.is_empty()).then_some(0),
            Some(c) => self.clips.iter().position(|k| k.name == c),
        }
    }

    /// Names of its animation clips (for error messages).
    pub fn clip_names(&self) -> Vec<&str> {
        self.clips.iter().map(|c| c.name.as_str()).collect()
    }

    /// Length of clip `clip` in seconds.
    pub fn clip_duration(&self, clip: usize) -> f32 {
        self.clips.get(clip).map_or(0.0, |c| c.duration)
    }

    /// Ground travel over one play of clip `clip` (model space, before
    /// `fit`): zero unless retargeting took root motion out of it.
    pub fn clip_travel(&self, clip: usize) -> Vec3 {
        self.clips.get(clip).map_or(Vec3::ZERO, |c| c.travel)
    }

    /// For every glTF node, the rest-pose centroid of the vertices it moves
    /// most (their largest skin weight is its, above one half): a bone's
    /// direction when it has no child joint to point at.
    #[cfg(any(feature = "humanoid", feature = "controlnet"))]
    pub(crate) fn joint_centroids(&self) -> Vec<Option<Vec3>> {
        let mut sum = vec![(Vec3::ZERO, 0u32); self.nodes.len()];
        self.joint_vertices(|n, p| {
            if let Some(s) = sum.get_mut(n) {
                s.0 += p;
                s.1 += 1;
            }
        });
        sum.into_iter()
            .map(|(p, n)| (n > 0).then(|| p / n as f32))
            .collect()
    }

    /// Calls `f(node, rest position)` (model space) for every skinned
    /// vertex whose largest weight, above one half, is node `node`'s.
    #[cfg(any(feature = "humanoid", feature = "controlnet"))]
    pub(crate) fn joint_vertices(&self, mut f: impl FnMut(usize, Vec3)) {
        let world = world_from(&self.nodes);
        for p in &self.parts {
            let Some(skin) = p.skin.and_then(|k| self.skins.get(k)) else {
                continue;
            };
            for (v, (j, w)) in p.local.iter().zip(&p.weights) {
                let k = (0..4).fold(0, |b, k| if w[k] > w[b] { k } else { b });
                let Some(&n) = skin.joints.get(j[k] as usize) else {
                    continue;
                };
                if w[k] > 0.5 && n < world.len() {
                    let ib = skin
                        .inverse_bind
                        .get(j[k] as usize)
                        .copied()
                        .unwrap_or(Mat4::IDENTITY);
                    f(n, (world[n] * ib).transform_point3(v.position.into()));
                }
            }
        }
    }

    /// The lowest rest-pose vertex along `dir` (model space), if the model
    /// has any.
    #[cfg(any(feature = "humanoid", feature = "controlnet"))]
    pub(crate) fn rest_lowest(&self, dir: Vec3) -> Option<f32> {
        self.parts
            .iter()
            .flat_map(|p| &p.vertices)
            .map(|v| Vec3::from(v.position).dot(dir))
            .reduce(f32::min)
    }

    /// Every node's local transform with clip `clip` sampled at clip time
    /// `t` (no looping) over the rest pose, into `out`.
    #[cfg(feature = "humanoid")]
    pub(crate) fn local_pose(&self, clip: usize, t: f32, out: &mut Vec<Joint>) {
        out.clone_from(&self.nodes);
        let Some(c) = self.clips.get(clip) else {
            return;
        };
        for ch in c.channels.iter().filter(|ch| ch.path != 3) {
            let v = ch.sample(t);
            let j = &mut out[ch.node];
            match ch.path {
                0 => j.t = Vec3::new(v[0], v[1], v[2]),
                1 => j.r = Quat::from_array(v).normalize(),
                _ => j.s = Vec3::new(v[0], v[1], v[2]),
            }
        }
    }

    /// Write the vertices of [`Model::select`] posed by clip `clip` at
    /// `time` seconds (looped when `looped`, else held at the ends) into
    /// `out`. Skinned parts follow their joints; others follow their node.
    pub fn posed(
        &self,
        name: Option<&str>,
        fit: Option<f32>,
        clip: usize,
        time: f32,
        looped: bool,
        out: &mut Vec<Vertex>,
    ) {
        out.clear();
        self.posed_changed(
            name,
            fit,
            (clip, time, looped).into(),
            &no_morph,
            &mut PoseCache::default(),
            out,
            None,
        );
    }

    /// [`Model::posed`] for a buffer re-posed every frame: `cache` holds the
    /// node matrices and morph weights of the last call, and only parts
    /// whose node (or, when skinned, joints) moved or whose weights changed
    /// since are rewritten in `out`. Their vertex ranges (start, end) go to
    /// `ranges`, so a mostly static model (a diorama with a train and a few
    /// fans on its clip) uploads only what moved. The first call (empty
    /// `out`) writes everything. `morph` overrides target weights by name
    /// or index (it wins over the clip and the file). A `clip` index past
    /// the last clip is the rest pose.
    #[allow(clippy::too_many_arguments)]
    pub fn posed_changed(
        &self,
        name: Option<&str>,
        fit: Option<f32>,
        play: Playback<'_>,
        morph: MorphFn<'_>,
        cache: &mut PoseCache,
        out: &mut Vec<Vertex>,
        mut ranges: Option<&mut Vec<(usize, usize)>>,
    ) {
        let (world, t) = self.pose(&play);
        let clip = self.clips.get(play.clip);
        let (c, s) = self.fitting(name, fit).unwrap_or((Vec3::ZERO, 1.0));
        let fresh = out.is_empty() || cache.mats.len() != world.len();
        if fresh {
            out.clear();
            cache.weights.clear();
        }
        let prev = &cache.mats;
        let moved = |i: usize| fresh || prev[i] != world[i];
        let mut at = 0;
        let mut wat = 0;
        let mut mats: Vec<Mat4> = Vec::new();
        let mut w: Vec<f32> = Vec::new();
        for p in self.picked(name) {
            let n = p.local.len();
            let skin = p.skin.and_then(|k| self.skins.get(k));
            let mut changed = match skin {
                Some(skin) => skin.joints.iter().any(|&j| moved(j)),
                None => moved(p.at),
            };
            p.weights_at(clip, t, morph, &mut w);
            let nt = w.len();
            if cache.weights.len() < wat + nt {
                cache.weights.resize(wat + nt, f32::NAN);
            }
            if cache.weights[wat..wat + nt] != w[..] {
                cache.weights[wat..wat + nt].copy_from_slice(&w);
                changed = true;
            }
            wat += nt;
            if !changed && !fresh {
                at += n;
                continue;
            }
            mats.clear();
            match skin {
                Some(skin) => mats.extend(
                    skin.joints
                        .iter()
                        .zip(&skin.inverse_bind)
                        .map(|(&j, ib)| world[j] * *ib),
                ),
                None => mats.push(world[p.at]),
            }
            for e in 0..n {
                let mut vertex = p.skinned(e, &mats, &w);
                vertex.position = ((Vec3::from(vertex.position) - c) * s).into();
                match out.get_mut(at + e) {
                    Some(slot) if !fresh => *slot = vertex,
                    _ => out.push(vertex),
                }
            }
            if let Some(r) = ranges.as_deref_mut() {
                r.push((at, at + n));
            }
            at += n;
        }
        cache.mats = world;
    }

    /// Name of glTF node `i` (empty when out of range or unnamed).
    pub fn node_name(&self, i: usize) -> &str {
        self.nodes.get(i).map_or("", |n| n.name.as_str())
    }

    /// Index of the first glTF node with the given name.
    pub fn node_index(&self, name: &str) -> Option<usize> {
        self.nodes.iter().position(|n| n.name == name)
    }

    /// Rest-pose world matrices of every glTF node.
    pub fn rest_world(&self) -> Vec<Mat4> {
        world_from(&self.nodes)
    }

    /// Fit transform `p -> (p - c) * s` as a `Mat4`.
    pub fn fit_matrix(&self, name: Option<&str>, fit: Option<f32>) -> Mat4 {
        let (c, s) = self.fitting(name, fit).unwrap_or((Vec3::ZERO, 1.0));
        Mat4::from_scale(Vec3::splat(s)) * Mat4::from_translation(-c)
    }

    /// Write the vertices of [`Model::select`] skinned with pre-fitted glTF
    /// node matrices (`fit_matrix * joint_world`) into `out`, with morph
    /// targets at the file's weights unless `morph` overrides them.
    /// Allocation-free when `out`, `mats` and `w` already have capacity.
    pub fn posed_with_fitted_world(
        &self,
        name: Option<&str>,
        fitted_world: &[Mat4],
        morph: MorphFn<'_>,
        (mats, w): (&mut Vec<Mat4>, &mut Vec<f32>),
        out: &mut Vec<Vertex>,
    ) {
        out.clear();
        for p in self.picked(name) {
            mats.clear();
            match p.skin.and_then(|k| self.skins.get(k)) {
                Some(skin) => {
                    mats.extend(skin.joints.iter().zip(&skin.inverse_bind).map(|(&j, ib)| {
                        fitted_world.get(j).copied().unwrap_or(Mat4::IDENTITY) * *ib
                    }))
                }
                None => mats.push(fitted_world.get(p.at).copied().unwrap_or(Mat4::IDENTITY)),
            }
            p.weights_at(None, 0.0, morph, w);
            for e in 0..p.local.len() {
                out.push(p.skinned(e, mats, w));
            }
        }
    }

    /// Morph target names of the parts named `name` (all when `None`), in
    /// target order, one list per part that has targets.
    pub fn morph_targets<'a>(&'a self, name: Option<&'a str>) -> Vec<&'a [String]> {
        self.picked(name)
            .filter(|p| !p.targets.is_empty())
            .map(|p| p.names.as_slice())
            .collect()
    }

    /// Whether any part named `name` (all when `None`) has morph targets.
    pub fn has_morph(&self, name: Option<&str>) -> bool {
        self.picked(name).any(|p| !p.targets.is_empty())
    }

    /// World matrices of every glTF node posed by `play` (its main clip,
    /// then its layers), and the main clip time it sampled.
    fn pose(&self, play: &Playback<'_>) -> (Vec<Mat4>, f32) {
        let mut s = PoseScratch::default();
        let t = self.pose_into(play, &mut s);
        (s.world, t)
    }

    /// [`Model::pose`] into `s.world`, allocation-free once `s` has grown.
    pub(crate) fn pose_into(&self, play: &Playback<'_>, s: &mut PoseScratch) -> f32 {
        let nodes = &mut s.trs;
        nodes.clear();
        nodes.extend(self.nodes.iter().map(Trs::of));
        let mut t = 0.0;
        if let Some(c) = self.clips.get(play.clip) {
            t = c.wrap(play.time, play.looped);
            for ch in c.channels.iter().filter(|ch| ch.path != 3) {
                let v = ch.sample(t);
                let j = &mut nodes[ch.node];
                match ch.path {
                    0 => j.t = Vec3::new(v[0], v[1], v[2]),
                    1 => j.r = Quat::from_array(v).normalize(),
                    _ => j.s = Vec3::new(v[0], v[1], v[2]),
                }
            }
        }
        for l in play.layers {
            let w = l.weight.clamp(0.0, 1.0);
            let Some(c) = self.clips.get(l.clip).filter(|_| w > 0.0) else {
                continue;
            };
            let lt = c.wrap(l.time, l.looped);
            for ch in c.channels.iter().filter(|ch| ch.path != 3) {
                let v = ch.sample(lt);
                let j = &mut nodes[ch.node];
                if l.additive {
                    // Motion relative to the clip's first key.
                    let v0 = ch.sample(ch.times.first().copied().unwrap_or(0.0));
                    match ch.path {
                        0 => {
                            j.t +=
                                (Vec3::new(v[0], v[1], v[2]) - Vec3::new(v0[0], v0[1], v0[2])) * w
                        }
                        1 => {
                            let d = Quat::from_array(v0).normalize().inverse()
                                * Quat::from_array(v).normalize();
                            j.r = (j.r * Quat::IDENTITY.slerp(d, w)).normalize();
                        }
                        _ => {
                            let ratio = Vec3::new(v[0], v[1], v[2])
                                / Vec3::new(v0[0], v0[1], v0[2]).max(Vec3::splat(1e-6));
                            j.s *= Vec3::ONE.lerp(ratio, w);
                        }
                    }
                } else {
                    match ch.path {
                        0 => j.t = j.t.lerp(Vec3::new(v[0], v[1], v[2]), w),
                        1 => j.r = j.r.slerp(Quat::from_array(v).normalize(), w).normalize(),
                        _ => j.s = j.s.lerp(Vec3::new(v[0], v[1], v[2]), w),
                    }
                }
            }
        }
        for &(k, d) in play.bones {
            if let Some(j) = nodes.get_mut(k) {
                let (s, r, t) = (Mat4::from_scale_rotation_translation(j.s, j.r, j.t) * d)
                    .to_scale_rotation_translation();
                (j.s, j.r, j.t) = (s, r.normalize(), t);
            }
        }
        world_into(&self.nodes, &s.trs, &mut s.world, &mut s.placed);
        t
    }

    /// Names of the meshes and nodes it has (for error messages).
    pub fn names(&self) -> Vec<&str> {
        let mut n: Vec<&str> = self
            .parts
            .iter()
            .flat_map(|p| [p.node.as_str(), p.mesh.as_str()])
            .filter(|s| !s.is_empty())
            .collect();
        n.sort_unstable();
        n.dedup();
        n
    }

    pub fn triangle_count(&self) -> usize {
        self.parts.iter().map(|p| p.indices.len() / 3).sum()
    }

    /// The file's materials as spec materials, by glTF material index.
    /// Their maps name [`Model::images`].
    #[cfg(feature = "model-materials")]
    pub fn materials(&self) -> &[motion_sdk_spec::Material] {
        &self.own.materials
    }

    /// The decoded images the materials map, by texture name (PNG and
    /// JPEG; other formats are left out and their maps dropped).
    #[cfg(feature = "model-materials")]
    pub fn images(&self) -> &[(String, crate::Image)] {
        &self.own.images
    }

    /// The triangles of [`Model::select`] grouped by glTF material (in
    /// order of first use; `None` for primitives without one), indexing
    /// its vertices and those of every pose.
    #[cfg(feature = "model-materials")]
    pub fn material_groups(&self, name: Option<&str>) -> Vec<(Option<usize>, Vec<u32>)> {
        let mut out: Vec<(Option<usize>, Vec<u32>)> = Vec::new();
        let mut base = 0;
        for p in self.picked(name) {
            let k = match out.iter().position(|(m, _)| *m == p.material) {
                Some(k) => k,
                None => {
                    out.push((p.material, Vec::new()));
                    out.len() - 1
                }
            };
            out[k].1.extend(p.indices.iter().map(|i| i + base));
            base += p.vertices.len() as u32;
        }
        out
    }
}

/// What the GPU needs to pose the parts named `name` (see `skin_gpu.rs`),
/// in [`Model::select`] vertex order. Every vertex blends four slots of a
/// matrix table: slot 0 is the identity, then each part's joints in skin
/// order (or its node alone when it has no skin).
#[cfg(feature = "gpu-skin")]
#[derive(Debug, Clone, Default)]
pub(crate) struct SkinData {
    /// Mesh-space rest vertices.
    pub vertices: Vec<Vertex>,
    /// Per vertex: four table slots, their weights, and the range of its
    /// entries in `deltas` (start, count).
    pub joints: Vec<([u32; 4], [f32; 4], [u32; 2])>,
    /// Non-zero morph offsets: (morph weight slot, position, normal).
    pub deltas: Vec<(u32, [f32; 3], [f32; 3])>,
    /// Matrix table and morph weight lengths.
    pub mats: usize,
    pub weights: usize,
}

#[cfg(feature = "gpu-skin")]
impl Model {
    pub(crate) fn skin_data(&self, name: Option<&str>) -> SkinData {
        let mut d = SkinData {
            mats: 1,
            ..Default::default()
        };
        for p in self.picked(name) {
            let base = d.mats as u32;
            let joints = p
                .skin
                .and_then(|k| self.skins.get(k))
                .map(|s| s.joints.len());
            d.mats += joints.unwrap_or(1);
            let wbase = d.weights as u32;
            d.weights += p.targets.len();
            for (e, v) in p.local.iter().enumerate() {
                d.vertices.push(*v);
                // Out-of-range joints read the identity, as on the CPU.
                let slot = |j: u16, n: usize| if (j as usize) < n { base + j as u32 } else { 0 };
                let (j, w) = match (joints, p.weights.get(e)) {
                    (Some(n), Some((j, w))) => (j.map(|j| slot(j, n)), *w),
                    _ => ([base, 0, 0, 0], [1.0, 0.0, 0.0, 0.0]),
                };
                let start = d.deltas.len() as u32;
                for (k, t) in p.targets.iter().enumerate() {
                    let dp = t.position[e];
                    let dn = t.normal.get(e).copied().unwrap_or_default();
                    if dp != [0.0; 3] || dn != [0.0; 3] {
                        d.deltas.push((wbase + k as u32, dp, dn));
                    }
                }
                d.joints
                    .push((j, w, [start, d.deltas.len() as u32 - start]));
            }
        }
        d
    }

    /// The matrix table and morph weights of [`Model::skin_data`] for
    /// `play`, with `fit` (a [`Model::fit_matrix`]) folded into every
    /// matrix. Allocation-free once `s`, `mats` and `weights` have grown.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn skin_pose(
        &self,
        name: Option<&str>,
        fit: Mat4,
        play: Playback<'_>,
        morph: MorphFn<'_>,
        s: &mut PoseScratch,
        mats: &mut Vec<Mat4>,
        weights: &mut Vec<f32>,
    ) {
        let t = self.pose_into(&play, s);
        let clip = self.clips.get(play.clip).map(|c| (c, t));
        self.skin_table(
            name,
            (&s.world, fit),
            clip,
            morph,
            &mut s.w,
            (mats, weights),
        );
    }

    /// [`Model::skin_pose`] from pre-fitted glTF node matrices, as
    /// [`Model::posed_with_fitted_world`] takes them.
    pub(crate) fn skin_pose_fitted(
        &self,
        name: Option<&str>,
        fitted_world: &[Mat4],
        morph: MorphFn<'_>,
        s: &mut PoseScratch,
        out: (&mut Vec<Mat4>, &mut Vec<f32>),
    ) {
        self.skin_table(
            name,
            (fitted_world, Mat4::IDENTITY),
            None,
            morph,
            &mut s.w,
            out,
        );
    }

    fn skin_table(
        &self,
        name: Option<&str>,
        (world, fit): (&[Mat4], Mat4),
        clip: Option<(&Clip, f32)>,
        morph: MorphFn<'_>,
        w: &mut Vec<f32>,
        (mats, weights): (&mut Vec<Mat4>, &mut Vec<f32>),
    ) {
        mats.clear();
        weights.clear();
        mats.push(Mat4::IDENTITY);
        let at = |j: usize| world.get(j).copied().unwrap_or(Mat4::IDENTITY);
        for p in self.picked(name) {
            match p.skin.and_then(|k| self.skins.get(k)) {
                Some(skin) => mats.extend(
                    skin.joints
                        .iter()
                        .zip(&skin.inverse_bind)
                        .map(|(&j, ib)| fit * at(j) * *ib),
                ),
                None => mats.push(fit * at(p.at)),
            }
            let (c, t) = clip.map_or((None, 0.0), |(c, t)| (Some(c), t));
            p.weights_at(c, t, morph, w);
            weights.extend_from_slice(w);
        }
    }
}

impl Clip {
    /// Clip time for `time`: looped, or held at the ends.
    fn wrap(&self, time: f32, looped: bool) -> f32 {
        if looped && self.duration > 0.0 {
            time.rem_euclid(self.duration)
        } else {
            time.clamp(0.0, self.duration)
        }
    }
}

impl Part {
    /// This frame's morph weights into `w`: the file's, then the clip's
    /// `weights` channel for this part's node, then `morph` overrides.
    fn weights_at(&self, clip: Option<&Clip>, t: f32, morph: MorphFn<'_>, w: &mut Vec<f32>) {
        w.clear();
        w.extend_from_slice(&self.defaults);
        if w.is_empty() {
            return;
        }
        if let Some(c) = clip {
            for ch in c
                .channels
                .iter()
                .filter(|ch| ch.path == 3 && ch.node == self.at)
            {
                ch.sample_weights(t, w);
            }
        }
        for (k, wk) in w.iter_mut().enumerate() {
            let name = self.names.get(k).map_or("", String::as_str);
            if let Some(o) = morph(name, k) {
                *wk = o;
            }
        }
    }

    /// Vertex `e` with morph weights `w` blended in, then moved by `mats`
    /// (its skin's joint matrices, or its node's alone).
    fn skinned(&self, e: usize, mats: &[Mat4], w: &[f32]) -> Vertex {
        let v = &self.local[e];
        let mut p = Vec3::from(v.position);
        let mut nrm = Vec3::from(v.normal);
        for (t, &k) in self.targets.iter().zip(w) {
            if k != 0.0 {
                p += Vec3::from(t.position[e]) * k;
                if let Some(d) = t.normal.get(e) {
                    nrm += Vec3::from(*d) * k;
                }
            }
        }
        let m = match self.weights.get(e) {
            Some((j, wt)) => {
                let mut m = Mat4::ZERO;
                for k in 0..4 {
                    if wt[k] != 0.0 {
                        m += *mats.get(j[k] as usize).unwrap_or(&Mat4::IDENTITY) * wt[k];
                    }
                }
                m
            }
            None => mats.first().copied().unwrap_or(Mat4::IDENTITY),
        };
        let n = Mat3::from_mat4(m).inverse().transpose() * nrm;
        Vertex {
            position: m.transform_point3(p).into(),
            normal: n.normalize_or_zero().into(),
            uv: v.uv,
            uv1: v.uv1,
            tangent: Vertex::tangent_by(Mat3::from_mat4(m), v.tangent),
        }
    }
}

pub(crate) fn world_from(nodes: &[Joint]) -> Vec<Mat4> {
    let trs: Vec<Trs> = nodes.iter().map(Trs::of).collect();
    let mut world = Vec::new();
    world_into(nodes, &trs, &mut world, &mut Vec::new());
    world
}

/// World matrices from local transforms `trs` and the parents in `nodes`.
fn world_into(nodes: &[Joint], trs: &[Trs], world: &mut Vec<Mat4>, placed: &mut Vec<bool>) {
    world.clear();
    world.resize(nodes.len(), Mat4::IDENTITY);
    placed.clear();
    placed.resize(nodes.len(), false);
    let mut chain = [0usize; 66];
    for i in 0..nodes.len() {
        // Walk up to the first placed ancestor, then back down.
        chain[0] = i;
        let mut n = 1;
        while let Some(p) = nodes[chain[n - 1]].parent {
            if placed[p] || n > 64 {
                break;
            }
            chain[n] = p;
            n += 1;
        }
        for &k in chain[..n].iter().rev() {
            let j = &trs[k];
            let m = Mat4::from_scale_rotation_translation(j.s, j.r, j.t);
            world[k] = match nodes[k].parent.filter(|&p| placed[p]) {
                Some(p) => world[p] * m,
                None => m,
            };
            placed[k] = true;
        }
    }
}

fn glb(b: &[u8]) -> Result<(&[u8], Option<&[u8]>), String> {
    let u32_at = |o: usize| {
        b.get(o..o + 4)
            .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize)
            .ok_or("truncated .glb")
    };
    let (mut json, mut bin, mut o) = (None, None, 12);
    while o + 8 <= b.len() {
        let (len, kind) = (u32_at(o)?, u32_at(o + 4)?);
        let chunk = b.get(o + 8..o + 8 + len).ok_or("truncated .glb chunk")?;
        match kind {
            0x4E4F_534A => json = json.or(Some(chunk)),
            0x004E_4942 => bin = bin.or(Some(chunk)),
            _ => {}
        }
        o += 8 + len;
    }
    Ok((json.ok_or(".glb has no JSON chunk")?, bin))
}

fn arr<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v[key].as_array().map_or(&[], Vec::as_slice)
}

fn index(v: &Value) -> Option<usize> {
    v.as_u64().map(|i| i as usize)
}

fn floats<const N: usize>(v: &Value) -> Option<[f32; N]> {
    let a = v.as_array().filter(|a| a.len() == N)?;
    let mut out = [0.0; N];
    for (o, x) in out.iter_mut().zip(a) {
        *o = x.as_f64()? as f32;
    }
    Some(out)
}

fn local(n: &Value) -> Mat4 {
    if let Some(m) = floats::<16>(&n["matrix"]) {
        return Mat4::from_cols_array(&m);
    }
    let t = floats::<3>(&n["translation"]).unwrap_or([0.0; 3]);
    let r = floats::<4>(&n["rotation"]).unwrap_or([0.0, 0.0, 0.0, 1.0]);
    let s = floats::<3>(&n["scale"]).unwrap_or([1.0; 3]);
    Mat4::from_scale_rotation_translation(s.into(), Quat::from_array(r).normalize(), t.into())
}

#[cfg(feature = "meshopt")]
fn decode_meshopt_views(doc: &Value, buffers: &[Vec<u8>]) -> Result<Vec<Option<Vec<u8>>>, String> {
    let views = arr(doc, "bufferViews");
    let mut out = Vec::with_capacity(views.len());
    for v in views {
        let ext = &v["extensions"]["EXT_meshopt_compression"];
        if ext.is_object() {
            let bi = index(&ext["buffer"]).ok_or("EXT_meshopt_compression: missing buffer")?;
            let buf = buffers
                .get(bi)
                .ok_or("EXT_meshopt_compression: buffer index out of range")?;
            let byte_offset = ext["byteOffset"].as_u64().unwrap_or(0) as usize;
            let byte_length = ext["byteLength"]
                .as_u64()
                .ok_or("EXT_meshopt_compression: missing byteLength")?
                as usize;
            let byte_stride = ext["byteStride"]
                .as_u64()
                .ok_or("EXT_meshopt_compression: missing byteStride")?
                as usize;
            let count = ext["count"]
                .as_u64()
                .ok_or("EXT_meshopt_compression: missing count")? as usize;
            let mode = meshopt::Mode::parse(
                ext["mode"]
                    .as_str()
                    .ok_or("EXT_meshopt_compression: missing mode")?,
            )?;
            let filter = meshopt::Filter::parse(ext["filter"].as_str())?;
            let end = byte_offset
                .checked_add(byte_length)
                .ok_or("EXT_meshopt_compression: byteOffset overflow")?;
            let src = buf
                .get(byte_offset..end)
                .ok_or("EXT_meshopt_compression: compressed slice out of bounds")?;
            out.push(Some(meshopt::decode_gltf_buffer(
                count,
                byte_stride,
                src,
                mode,
                filter,
            )?));
        } else {
            out.push(None);
        }
    }
    Ok(out)
}

#[cfg(not(feature = "meshopt"))]
fn decode_meshopt_views(doc: &Value, _buffers: &[Vec<u8>]) -> Result<Vec<Option<Vec<u8>>>, String> {
    let views = arr(doc, "bufferViews");
    for v in views {
        if v["extensions"]["EXT_meshopt_compression"].is_object() {
            return Err(
                "glTF uses EXT_meshopt_compression; enable the `meshopt` feature to load it".into(),
            );
        }
    }
    Ok(Vec::new())
}

struct Gltf<'a> {
    doc: &'a Value,
    buffers: Vec<Vec<u8>>,
    decoded_views: Vec<Option<Vec<u8>>>,
}

/// An accessor's elements as `f32` (normalized integers scaled to 0..1 or
/// -1..1), `n` components each.
struct Accessor {
    values: Vec<f32>,
    n: usize,
}

impl Gltf<'_> {
    fn view_bytes(&self, vi: usize) -> Result<(&[u8], usize), String> {
        if let Some(Some(decoded)) = self.decoded_views.get(vi) {
            return Ok((decoded.as_slice(), 0));
        }
        let v = self.doc["bufferViews"]
            .get(vi)
            .ok_or("bufferView index out of range")?;
        let buf = index(&v["buffer"])
            .and_then(|b| self.buffers.get(b))
            .ok_or("buffer index out of range")?;
        let offset = v["byteOffset"].as_u64().unwrap_or(0) as usize;
        Ok((buf.as_slice(), offset))
    }

    fn accessor(&self, i: usize) -> Result<Accessor, String> {
        let a = self.doc["accessors"]
            .get(i)
            .ok_or("accessor index out of range")?;
        let n = match a["type"].as_str() {
            Some("SCALAR") => 1,
            Some("VEC2") => 2,
            Some("VEC3") => 3,
            Some("VEC4") => 4,
            Some("MAT4") => 16,
            t => return Err(format!("unsupported accessor type {t:?}")),
        };
        let ctype = a["componentType"].as_u64().unwrap_or(0);
        let size = match ctype {
            5120 | 5121 => 1,
            5122 | 5123 => 2,
            5125 | 5126 => 4,
            c => return Err(format!("unsupported component type {c}")),
        };
        let count = a["count"].as_u64().unwrap_or(0) as usize;
        let norm = a["normalized"].as_bool().unwrap_or(false);
        let mut values = vec![0.0; count * n];
        let Some(vi) = index(&a["bufferView"]) else {
            return Ok(Accessor { values, n });
        };
        let v = self.doc["bufferViews"]
            .get(vi)
            .ok_or("bufferView index out of range")?;
        let (buf, view_offset) = self.view_bytes(vi)?;
        let start = view_offset + a["byteOffset"].as_u64().unwrap_or(0) as usize;
        let stride = v["byteStride"].as_u64().map_or(size * n, |s| s as usize);
        for e in 0..count {
            for c in 0..n {
                let o = start + e * stride + c * size;
                let b = buf
                    .get(o..o + size)
                    .ok_or("accessor reads past its buffer")?;
                let x = match ctype {
                    5120 => (b[0] as i8 as f32, 127.0),
                    5121 => (b[0] as f32, 255.0),
                    5122 => (i16::from_le_bytes([b[0], b[1]]) as f32, 32767.0),
                    5123 => (u16::from_le_bytes([b[0], b[1]]) as f32, 65535.0),
                    5125 => (u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32, 1.0),
                    _ => (f32::from_le_bytes([b[0], b[1], b[2], b[3]]), 1.0),
                };
                values[e * n + c] = if norm { (x.0 / x.1).max(-1.0) } else { x.0 };
            }
        }
        Ok(Accessor { values, n })
    }

    fn indices(&self, i: usize) -> Result<Vec<u32>, String> {
        let a = &self.doc["accessors"][i];
        if a["componentType"].as_u64() == Some(5125) {
            if let Some(vi) = index(&a["bufferView"]) {
                // Exact for any index (f32 is only exact below 2^24).
                let (buf, view_offset) = self.view_bytes(vi)?;
                let start = view_offset + a["byteOffset"].as_u64().unwrap_or(0) as usize;
                let count = a["count"].as_u64().unwrap_or(0) as usize;
                let bytes = buf
                    .get(start..start + count * 4)
                    .ok_or("indices read past their buffer")?;
                return Ok(bytes
                    .chunks_exact(4)
                    .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                    .collect());
            }
        }
        Ok(self.accessor(i)?.values.iter().map(|&x| x as u32).collect())
    }

    fn mesh(
        &self,
        model: &mut Model,
        (gnode, node, skin): (usize, &Value, Option<usize>),
        mi: usize,
        m: Mat4,
    ) -> Result<(), String> {
        let mesh = self.doc["meshes"]
            .get(mi)
            .ok_or("mesh index out of range")?;
        let nm = Mat3::from_mat4(m).inverse().transpose();
        let flip = m.determinant() < 0.0;
        for p in arr(mesh, "primitives") {
            if p["mode"].as_u64().unwrap_or(4) != 4 {
                continue; // points and lines
            }
            let at = &p["attributes"];
            let Some(pos) = index(&at["POSITION"]) else {
                continue;
            };
            let pos = self.accessor(pos)?;
            let count = pos.values.len() / pos.n.max(1);
            let normals = index(&at["NORMAL"]).map(|i| self.accessor(i)).transpose()?;
            let joints = index(&at["JOINTS_0"])
                .map(|i| self.accessor(i))
                .transpose()?;
            let wts = index(&at["WEIGHTS_0"])
                .map(|i| self.accessor(i))
                .transpose()?;
            let uvs = index(&at["TEXCOORD_0"])
                .map(|i| self.accessor(i))
                .transpose()?;
            // Baked lightmaps and AO usually live in a second UV set.
            let uvs1 = index(&at["TEXCOORD_1"])
                .map(|i| self.accessor(i))
                .transpose()?;
            let tangents = index(&at["TANGENT"])
                .map(|i| self.accessor(i))
                .transpose()?
                .filter(|a| a.n == 4 && a.values.len() == count * 4);
            let get = |a: &Option<Accessor>, e: usize, c: usize| {
                a.as_ref()
                    .and_then(|a| a.values.get(e * a.n + c))
                    .copied()
                    .unwrap_or(0.0)
            };
            let mut local: Vec<Vertex> = (0..count)
                .map(|e| Vertex {
                    position: [0, 1, 2].map(|c| pos.values[e * pos.n + c]),
                    normal: [0, 1, 2].map(|c| get(&normals, e, c)),
                    uv: [get(&uvs, e, 0), get(&uvs, e, 1)],
                    uv1: if uvs1.is_some() {
                        [get(&uvs1, e, 0), get(&uvs1, e, 1)]
                    } else {
                        [get(&uvs, e, 0), get(&uvs, e, 1)]
                    },
                    tangent: match &tangents {
                        Some(_) => [0, 1, 2, 3].map(|c| get(&tangents, e, c)),
                        None => [0.0; 4],
                    },
                })
                .collect();
            let weights: Vec<([u16; 4], [f32; 4])> = match (skin, &joints, &wts) {
                (Some(_), Some(_), Some(_)) => (0..count)
                    .map(|e| {
                        let w = [0, 1, 2, 3].map(|c| get(&wts, e, c));
                        let sum = w.iter().sum::<f32>();
                        let w = if sum > 0.0 {
                            w.map(|x| x / sum)
                        } else {
                            [1.0, 0.0, 0.0, 0.0]
                        };
                        ([0, 1, 2, 3].map(|c| get(&joints, e, c) as u16), w)
                    })
                    .collect(),
                _ => Vec::new(),
            };
            let mut indices = match index(&p["indices"]) {
                Some(i) => self.indices(i)?,
                None => (0..count as u32).collect(),
            };
            indices.truncate(indices.len() / 3 * 3);
            if indices.iter().any(|&i| i as usize >= count) {
                return Err("index out of range of its vertices".into());
            }
            if normals.is_none() {
                smooth_normals(&mut local, &indices);
            }
            if flip && weights.is_empty() {
                for t in indices.chunks_exact_mut(3) {
                    t.swap(1, 2);
                }
            }
            let mut targets = Vec::new();
            for t in arr(p, "targets") {
                let delta = |key: &str| -> Result<Vec<[f32; 3]>, String> {
                    let Some(a) = index(&t[key]) else {
                        return Ok(Vec::new());
                    };
                    let a = self.accessor(a)?;
                    if a.n != 3 || a.values.len() != count * 3 {
                        return Err(format!("morph target {key} does not match its vertices"));
                    }
                    Ok(a.values
                        .chunks_exact(3)
                        .map(|c| [c[0], c[1], c[2]])
                        .collect())
                };
                // TANGENT offsets are skipped: morph targets keep the base tangents.
                let mut position = delta("POSITION")?;
                if position.is_empty() {
                    position = vec![[0.0; 3]; count];
                }
                targets.push(Target {
                    position,
                    normal: delta("NORMAL")?,
                });
            }
            let file_weights = |v: &Value| -> Vec<f32> {
                arr(v, "weights")
                    .iter()
                    .map(|x| x.as_f64().unwrap_or(0.0) as f32)
                    .collect()
            };
            let mut defaults = file_weights(node);
            if defaults.len() != targets.len() {
                defaults = file_weights(mesh);
            }
            defaults.resize(targets.len(), 0.0);
            let names: Vec<String> = arr(&mesh["extras"], "targetNames")
                .iter()
                .take(targets.len())
                .map(|n| n.as_str().unwrap_or_default().to_string())
                .collect();
            let mut part = Part {
                node: node["name"].as_str().unwrap_or("").into(),
                mesh: mesh["name"].as_str().unwrap_or("").into(),
                at: gnode,
                skin: if weights.is_empty() { None } else { skin },
                vertices: Vec::new(),
                local,
                weights,
                indices,
                targets,
                names,
                defaults,
                #[cfg(feature = "model-materials")]
                material: index(&p["material"]),
            };
            let mut w = Vec::new();
            part.weights_at(None, 0.0, &no_morph, &mut w);
            part.vertices = (0..part.local.len())
                .map(|e| {
                    let v = part.skinned(e, &[Mat4::IDENTITY], &w);
                    Vertex {
                        position: m.transform_point3(v.position.into()).into(),
                        normal: (nm * Vec3::from(v.normal)).normalize_or_zero().into(),
                        uv: v.uv,
                        uv1: v.uv1,
                        tangent: Vertex::tangent_by(Mat3::from_mat4(m), v.tangent),
                    }
                })
                .collect();
            model.parts.push(part);
        }
        Ok(())
    }
}

/// Area-weighted vertex normals, for primitives that ship without them.
fn smooth_normals(v: &mut [Vertex], indices: &[u32]) {
    let mut acc = vec![Vec3::ZERO; v.len()];
    for t in indices.chunks_exact(3) {
        let [a, b, c] = [t[0], t[1], t[2]].map(|i| Vec3::from(v[i as usize].position));
        let n = (b - a).cross(c - a);
        for &i in t {
            acc[i as usize] += n;
        }
    }
    for (v, n) in v.iter_mut().zip(acc) {
        v.normal = n.normalize_or_zero().into();
    }
}

impl Channel {
    /// A `weights` channel's values at `t` into `w` (its first `width`).
    fn sample_weights(&self, t: f32, w: &mut [f32]) {
        let n = self.width;
        let cubic = self.interp == 2;
        let stride = if cubic { n * 3 } else { n };
        let at = |k: usize, part: usize, c: usize| {
            self.values[k * stride + if cubic { part * n } else { 0 } + c]
        };
        let last = self.times.len() - 1;
        let k = self.times.partition_point(|&x| x <= t);
        let m = n.min(w.len());
        if k == 0 || k > last || self.interp == 1 {
            let key = if k == 0 { 0 } else { (k - 1).min(last) };
            for (c, wc) in w.iter_mut().enumerate().take(m) {
                *wc = at(key, 1, c);
            }
            return;
        }
        let (a, b) = (k - 1, k);
        let dt = (self.times[b] - self.times[a]).max(1e-6);
        let u = ((t - self.times[a]) / dt).clamp(0.0, 1.0);
        for (c, wc) in w.iter_mut().enumerate().take(m) {
            *wc = if cubic {
                let (u2, u3) = (u * u, u * u * u);
                (2.0 * u3 - 3.0 * u2 + 1.0) * at(a, 1, c)
                    + (u3 - 2.0 * u2 + u) * dt * at(a, 2, c)
                    + (-2.0 * u3 + 3.0 * u2) * at(b, 1, c)
                    + (u3 - u2) * dt * at(b, 0, c)
            } else {
                at(a, 1, c) + (at(b, 1, c) - at(a, 1, c)) * u
            };
        }
    }

    /// The keyed value at `t` (components beyond the path's are 0).
    fn sample(&self, t: f32) -> [f32; 4] {
        let n = if self.path == 1 { 4 } else { 3 };
        let stride = if self.interp == 2 { n * 3 } else { n };
        // The value of key `k` (the middle one of a spline's three).
        let at = |k: usize, part: usize| {
            let o = k * stride + if self.interp == 2 { part * n } else { 0 };
            let mut v = [0.0; 4];
            v[..n].copy_from_slice(&self.values[o..o + n]);
            v
        };
        let last = self.times.len() - 1;
        let k = self.times.partition_point(|&x| x <= t);
        if k == 0 {
            return at(0, 1);
        }
        if k > last {
            return at(last, 1);
        }
        let (a, b) = (k - 1, k);
        let dt = (self.times[b] - self.times[a]).max(1e-6);
        let u = ((t - self.times[a]) / dt).clamp(0.0, 1.0);
        let mut out = [0.0; 4];
        match self.interp {
            1 => return at(a, 1),
            2 => {
                let (p0, m0, p1, m1) = (at(a, 1), at(a, 2), at(b, 1), at(b, 0));
                let (u2, u3) = (u * u, u * u * u);
                let h = [
                    2.0 * u3 - 3.0 * u2 + 1.0,
                    (u3 - 2.0 * u2 + u) * dt,
                    -2.0 * u3 + 3.0 * u2,
                    (u3 - u2) * dt,
                ];
                for c in 0..n {
                    out[c] = h[0] * p0[c] + h[1] * m0[c] + h[2] * p1[c] + h[3] * m1[c];
                }
            }
            _ if n == 4 => {
                let qa = Quat::from_array(at(a, 1));
                let qb = Quat::from_array(at(b, 1));
                return qa.slerp(qb, u).to_array();
            }
            _ => {
                let (p0, p1) = (at(a, 1), at(b, 1));
                for c in 0..n {
                    out[c] = p0[c] + (p1[c] - p0[c]) * u;
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod rig_verification {
    use super::*;

    fn hand() -> Model {
        Model::parse(
            include_bytes!("../assets/models/webxr-right-hand.glb"),
            &mut |_| Err("hand fixture must be self-contained".into()),
        )
        .expect("valid WebXR hand")
    }

    // Explicit Three.js r180 Skeleton.update / skinning_vertex.glsl.js equations.
    // The imported mesh uses identity bindMatrix; attached bindMatrixInverse is
    // inverse(meshWorld). Compare world positions, not unlike local spaces.
    // https://github.com/mrdoob/three.js/blob/r180/src/objects/Skeleton.js
    // https://github.com/mrdoob/three.js/blob/r180/src/renderers/shaders/ShaderChunk/skinning_vertex.glsl.js
    fn check_three(model: &Model, fitted: &[Mat4], placement: Mat4) {
        let mut out = Vec::new();
        model.posed_with_fitted_world(
            None,
            fitted,
            &no_morph,
            (&mut Vec::new(), &mut Vec::new()),
            &mut out,
        );
        assert!(!out.is_empty());
        let mut cursor = 0;
        for part in &model.parts {
            let skin = &model.skins[part.skin.expect("skinned hand")];
            for (vertex, (indices, weights)) in part.local.iter().zip(&part.weights) {
                let skin_vertex = Mat4::IDENTITY * Vec3::from(vertex.position).extend(1.0);
                let mut skinned = glam::Vec4::ZERO;
                for k in 0..4 {
                    let j = indices[k] as usize;
                    let bone_world = placement * fitted[skin.joints[j]];
                    let bone_matrix = bone_world * skin.inverse_bind[j];
                    skinned += (bone_matrix * skin_vertex) * weights[k];
                }
                let expected = placement * (placement.inverse() * skinned);
                let actual = placement.transform_point3(out[cursor].position.into());
                assert!(
                    actual.distance(expected.truncate()) < 2e-5,
                    "vertex {cursor}: {actual:?} != {expected:?}"
                );
                let normal = Vec3::from(out[cursor].normal);
                assert!(normal.is_finite() && (normal.length() - 1.0).abs() < 1e-4);
                cursor += 1;
            }
        }
        assert_eq!(cursor, out.len());
    }

    #[test]
    fn rig_hand_rest_pose_matches_imported_vertices_and_three() {
        let model = hand();
        assert_eq!(model.skins.len(), 1);
        assert_eq!(model.skins[0].joints.len(), 25);
        let rest = model.rest_world();
        check_three(&model, &rest, Mat4::IDENTITY);
        let mut out = Vec::new();
        model.posed_with_fitted_world(
            None,
            &rest,
            &no_morph,
            (&mut Vec::new(), &mut Vec::new()),
            &mut out,
        );
        let original: Vec<_> = model.parts.iter().flat_map(|p| &p.vertices).collect();
        assert_eq!(out.len(), original.len());
        for (actual, expected) in out.iter().zip(original) {
            assert!(Vec3::from(actual.position).distance(expected.position.into()) < 2e-5);
        }
    }

    #[test]
    fn rig_hand_posed_vertices_match_three_under_placement_and_fit() {
        let model = hand();
        let rest = model.rest_world();
        let fit = model.fit_matrix(None, Some(0.7));
        let mut posed: Vec<_> = rest.iter().map(|j| fit * *j).collect();
        let joint = model.node_index("index-finger-phalanx-proximal").unwrap();
        let pivot = rest[joint].transform_point3(Vec3::ZERO);
        let turn = Mat4::from_translation(pivot)
            * Mat4::from_rotation_x(std::f32::consts::FRAC_PI_2)
            * Mat4::from_translation(-pivot);
        posed[joint] = fit * turn * rest[joint];
        let placement = Mat4::from_scale_rotation_translation(
            Vec3::splat(8.5),
            Quat::from_rotation_y(-0.6),
            Vec3::new(0.06, 0.92, -0.05),
        );
        check_three(&model, &posed, placement);
    }

    #[test]
    fn rig_demo_coordinates_match_asset_rest_origins() {
        let model = hand();
        let source = include_str!("../../../examples/ts/physics-hand.ts");
        let block = source
            .split("const GLTF_JOINTS = {")
            .nth(1)
            .unwrap()
            .split("} as const")
            .next()
            .unwrap();
        let mut count = 0;
        for line in block.lines().filter(|l| l.contains(':')) {
            let (name, values) = line.split_once(':').unwrap();
            let name = name.trim().trim_matches('"');
            let values = values.trim().trim_end_matches(',');
            let coordinates: [f32; 3] = serde_json::from_str(values).unwrap();
            let joint = model.node_index(name).expect("demo joint exists in asset");
            let origin = model.rest_world()[joint].transform_point3(Vec3::ZERO);
            assert_eq!(coordinates, origin.to_array(), "{name}");
            count += 1;
        }
        assert_eq!(count, 25);
    }
}
