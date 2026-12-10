//! A small, deterministic `.glb` writer: one node and mesh per material
//! slot (named after the slot, so a scene picks parts with `model.mesh`),
//! positions and normals quantized (`KHR_mesh_quantization`: int16
//! positions under a uniform node scale, int8 normals), 16-bit indices when
//! they fit. Skinned characters keep float positions and add a skeleton,
//! joint weights and animation clips.

use serde_json::{json, Value};

use crate::math::*;
use crate::mesh::{Mesh, Part};

/// A skeleton joint: name, parent and rest translation from the parent
/// (rest rotations are identity, so bind matrices are translations).
#[derive(Debug, Clone)]
pub struct Joint {
    pub name: String,
    pub parent: Option<usize>,
    pub offset: V3,
}

/// One animated property of one joint.
#[derive(Debug, Clone)]
pub enum Track {
    /// Local rotation quaternions `[x, y, z, w]`, one per key.
    Rotation(usize, Vec<[f64; 4]>),
    /// Local translations, one per key.
    Translation(usize, Vec<V3>),
}

/// A looping clip sampled at `times`.
#[derive(Debug, Clone)]
pub struct Clip {
    pub name: String,
    pub times: Vec<f64>,
    pub tracks: Vec<Track>,
}

#[derive(Debug, Clone, Default)]
pub struct Rig {
    pub joints: Vec<Joint>,
    pub clips: Vec<Clip>,
}

impl Rig {
    /// Rest world position of joint `j`.
    pub fn world(&self, j: usize) -> V3 {
        let mut p = self.joints[j].offset;
        let mut at = self.joints[j].parent;
        while let Some(k) = at {
            p = add(p, self.joints[k].offset);
            at = self.joints[k].parent;
        }
        p
    }
}

struct Bin {
    data: Vec<u8>,
    views: Vec<Value>,
    accessors: Vec<Value>,
}

impl Bin {
    fn align(&mut self) {
        while self.data.len() % 4 != 0 {
            self.data.push(0);
        }
    }

    fn view(&mut self, bytes: &[u8], stride: Option<usize>, target: Option<u32>) -> usize {
        self.align();
        let mut v =
            json!({ "buffer": 0, "byteOffset": self.data.len(), "byteLength": bytes.len() });
        if let Some(s) = stride {
            v["byteStride"] = json!(s);
        }
        if let Some(t) = target {
            v["target"] = json!(t);
        }
        self.data.extend_from_slice(bytes);
        self.views.push(v);
        self.views.len() - 1
    }

    fn accessor(&mut self, a: Value) -> usize {
        self.accessors.push(a);
        self.accessors.len() - 1
    }
}

fn round6(x: f64) -> f64 {
    (x * 1e6).round() / 1e6
}

fn quantize_unit(x: f64, max: f64) -> i64 {
    (x.clamp(-1.0, 1.0) * max).round() as i64
}

fn static_primitive(bin: &mut Bin, part: &Part) -> (Value, V3, f64) {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in &part.pos {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let center = [0, 1, 2].map(|k| round6((lo[k] + hi[k]) * 0.5));
    let half = (0..3)
        .map(|k| (hi[k] - lo[k]) * 0.5)
        .fold(0.0f64, f64::max)
        .max(1e-4);
    let scale = round6(half * 1.000_01);
    let mut qmin = [i64::MAX; 3];
    let mut qmax = [i64::MIN; 3];
    let mut pos = Vec::with_capacity(part.pos.len() * 8);
    for p in &part.pos {
        for k in 0..3 {
            let q = quantize_unit((p[k] - center[k]) / scale, 32767.0);
            qmin[k] = qmin[k].min(q);
            qmax[k] = qmax[k].max(q);
            pos.extend_from_slice(&(q as i16).to_le_bytes());
        }
        pos.extend_from_slice(&[0, 0]);
    }
    let mut nrm = Vec::with_capacity(part.nrm.len() * 4);
    for n in &part.nrm {
        for v in n {
            nrm.push(quantize_unit(*v, 127.0) as i8 as u8);
        }
        nrm.push(0);
    }
    let count = part.pos.len();
    let pv = bin.view(&pos, Some(8), Some(34962));
    let pa = bin.accessor(json!({
        "bufferView": pv, "componentType": 5122, "normalized": true, "count": count, "type": "VEC3",
        "min": qmin.map(|q| q as f64 / 32767.0), "max": qmax.map(|q| q as f64 / 32767.0),
    }));
    let nv = bin.view(&nrm, Some(4), Some(34962));
    let na = bin.accessor(json!({
        "bufferView": nv, "componentType": 5120, "normalized": true, "count": count, "type": "VEC3",
    }));
    let ta = texcoords(bin, part);
    let ia = indices(bin, part);
    let prim = json!({
        "attributes": { "POSITION": pa, "NORMAL": na, "TEXCOORD_0": ta }, "indices": ia, "mode": 4,
    });
    (prim, center, scale)
}

fn texcoords(bin: &mut Bin, part: &Part) -> usize {
    let uv = (0..part.pos.len()).flat_map(|i| {
        let t = part.uv.get(i).copied().unwrap_or([0.0, 0.0]);
        [t[0], t[1]].map(|x| if x.is_finite() { x } else { 0.0 })
    });
    let v = bin.view(&f32s(uv), None, Some(34962));
    bin.accessor(json!({
        "bufferView": v, "componentType": 5126, "count": part.pos.len(), "type": "VEC2",
    }))
}

fn indices(bin: &mut Bin, part: &Part) -> usize {
    let small = part.pos.len() <= u16::MAX as usize;
    let mut bytes = Vec::new();
    for &i in &part.idx {
        if small {
            bytes.extend_from_slice(&(i as u16).to_le_bytes());
        } else {
            bytes.extend_from_slice(&i.to_le_bytes());
        }
    }
    let v = bin.view(&bytes, None, Some(34963));
    bin.accessor(json!({
        "bufferView": v, "componentType": if small { 5123 } else { 5125 },
        "count": part.idx.len(), "type": "SCALAR",
    }))
}

fn f32s(values: impl IntoIterator<Item = f64>) -> Vec<u8> {
    values
        .into_iter()
        .flat_map(|v| (v as f32).to_le_bytes())
        .collect()
}

fn skinned_primitive(bin: &mut Bin, part: &Part) -> Value {
    let count = part.pos.len();
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in &part.pos {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k] as f32 as f64);
            hi[k] = hi[k].max(p[k] as f32 as f64);
        }
    }
    let pv = bin.view(&f32s(part.pos.iter().flatten().copied()), None, Some(34962));
    let pa = bin.accessor(json!({
        "bufferView": pv, "componentType": 5126, "count": count, "type": "VEC3", "min": lo, "max": hi,
    }));
    let mut nrm = Vec::new();
    for n in &part.nrm {
        for v in n {
            nrm.push(quantize_unit(*v, 127.0) as i8 as u8);
        }
        nrm.push(0);
    }
    let nv = bin.view(&nrm, Some(4), Some(34962));
    let na = bin.accessor(json!({
        "bufferView": nv, "componentType": 5120, "normalized": true, "count": count, "type": "VEC3",
    }));
    let mut joints = Vec::new();
    let mut weights = Vec::new();
    for (j, w) in &part.skin {
        joints.extend(j.iter().map(|&x| x as u8));
        let sum: f32 = w.iter().sum();
        let mut q: Vec<u8> = w
            .iter()
            .map(|&x| ((x / sum.max(1e-6)) * 255.0).round() as u8)
            .collect();
        let total: i32 = q.iter().map(|&x| x as i32).sum();
        q[0] = (q[0] as i32 + 255 - total).clamp(0, 255) as u8;
        weights.extend(q);
    }
    let jv = bin.view(&joints, Some(4), Some(34962));
    let ja = bin.accessor(json!({
        "bufferView": jv, "componentType": 5121, "count": count, "type": "VEC4",
    }));
    let wv = bin.view(&weights, Some(4), Some(34962));
    let wa = bin.accessor(json!({
        "bufferView": wv, "componentType": 5121, "normalized": true, "count": count, "type": "VEC4",
    }));
    let ta = texcoords(bin, part);
    let ia = indices(bin, part);
    json!({
        "attributes": {
            "POSITION": pa, "NORMAL": na, "TEXCOORD_0": ta, "JOINTS_0": ja, "WEIGHTS_0": wa,
        },
        "indices": ia, "mode": 4,
    })
}

/// Write `mesh` (and `rig`, for a skinned character) as `.glb` bytes.
pub fn write(mesh: &Mesh, rig: Option<&Rig>) -> Vec<u8> {
    let mut bin = Bin {
        data: Vec::new(),
        views: Vec::new(),
        accessors: Vec::new(),
    };
    let mut nodes = Vec::new();
    let mut meshes = Vec::new();
    let mut roots = Vec::new();
    let skinned = rig.is_some_and(|r| !r.joints.is_empty());
    for part in mesh.parts.iter().filter(|p| !p.idx.is_empty()) {
        if skinned {
            let prim = skinned_primitive(&mut bin, part);
            meshes.push(json!({ "name": part.slot, "primitives": [prim] }));
            nodes.push(json!({ "name": part.slot, "mesh": meshes.len() - 1, "skin": 0 }));
        } else {
            let (prim, center, scale) = static_primitive(&mut bin, part);
            meshes.push(json!({ "name": part.slot, "primitives": [prim] }));
            nodes.push(json!({
                "name": part.slot, "mesh": meshes.len() - 1,
                "translation": center, "scale": [scale, scale, scale],
            }));
        }
        roots.push(nodes.len() - 1);
    }
    let mut doc = json!({
        "asset": { "version": "2.0", "generator": "Motion SDK asset library" },
        "extensionsUsed": ["KHR_mesh_quantization"],
        "extensionsRequired": ["KHR_mesh_quantization"],
    });
    if let Some(rig) = rig.filter(|_| skinned) {
        let first = nodes.len();
        for (i, j) in rig.joints.iter().enumerate() {
            let children: Vec<usize> = rig
                .joints
                .iter()
                .enumerate()
                .filter(|(_, c)| c.parent == Some(i))
                .map(|(k, _)| first + k)
                .collect();
            let mut n = json!({ "name": j.name, "translation": j.offset.map(round6) });
            if !children.is_empty() {
                n["children"] = json!(children);
            }
            nodes.push(n);
        }
        let ibm = f32s(rig.joints.iter().enumerate().flat_map(|(i, _)| {
            let w = rig.world(i).map(round6);
            [
                1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -w[0], -w[1], -w[2],
                1.0,
            ]
        }));
        let iv = bin.view(&ibm, None, None);
        let ia = bin.accessor(json!({
            "bufferView": iv, "componentType": 5126, "count": rig.joints.len(), "type": "MAT4",
        }));
        let root = rig
            .joints
            .iter()
            .position(|j| j.parent.is_none())
            .unwrap_or(0);
        doc["skins"] = json!([{
            "inverseBindMatrices": ia,
            "joints": (0..rig.joints.len()).map(|k| first + k).collect::<Vec<_>>(),
            "skeleton": first + root,
        }]);
        roots.push(first + root);
        let mut anims = Vec::new();
        for clip in &rig.clips {
            let tv = bin.view(&f32s(clip.times.iter().copied()), None, None);
            let (t0, t1) = (
                clip.times.first().copied().unwrap_or(0.0),
                clip.times.last().copied().unwrap_or(0.0),
            );
            let ta = bin.accessor(json!({
                "bufferView": tv, "componentType": 5126, "count": clip.times.len(), "type": "SCALAR",
                "min": [t0 as f32 as f64], "max": [t1 as f32 as f64],
            }));
            let mut samplers = Vec::new();
            let mut channels = Vec::new();
            for track in &clip.tracks {
                let (joint, path, bytes, ty, n) = match track {
                    Track::Rotation(j, q) => (
                        *j,
                        "rotation",
                        f32s(q.iter().flatten().copied()),
                        "VEC4",
                        q.len(),
                    ),
                    Track::Translation(j, t) => (
                        *j,
                        "translation",
                        f32s(t.iter().flatten().copied()),
                        "VEC3",
                        t.len(),
                    ),
                };
                let ov = bin.view(&bytes, None, None);
                let oa = bin.accessor(json!({
                    "bufferView": ov, "componentType": 5126, "count": n, "type": ty,
                }));
                samplers.push(json!({ "input": ta, "output": oa, "interpolation": "LINEAR" }));
                channels.push(json!({
                    "sampler": samplers.len() - 1,
                    "target": { "node": first + joint, "path": path },
                }));
            }
            anims.push(json!({ "name": clip.name, "samplers": samplers, "channels": channels }));
        }
        if !anims.is_empty() {
            doc["animations"] = json!(anims);
        }
    }
    bin.align();
    doc["scene"] = json!(0);
    doc["scenes"] = json!([{ "nodes": roots }]);
    doc["nodes"] = json!(nodes);
    doc["meshes"] = json!(meshes);
    doc["accessors"] = json!(bin.accessors);
    doc["bufferViews"] = json!(bin.views);
    doc["buffers"] = json!([{ "byteLength": bin.data.len() }]);
    let mut text = serde_json::to_vec(&doc).unwrap_or_default();
    while text.len() % 4 != 0 {
        text.push(b' ');
    }
    let total = 12 + 8 + text.len() + 8 + bin.data.len();
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(b"glTF");
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total as u32).to_le_bytes());
    out.extend_from_slice(&(text.len() as u32).to_le_bytes());
    out.extend_from_slice(&0x4E4F_534Au32.to_le_bytes());
    out.extend_from_slice(&text);
    out.extend_from_slice(&(bin.data.len() as u32).to_le_bytes());
    out.extend_from_slice(&0x004E_4942u32.to_le_bytes());
    out.extend_from_slice(&bin.data);
    out
}

/// `data:` URI for `.glb` bytes.
pub fn data_uri(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(bytes.len() * 4 / 3 + 40);
    s.push_str("data:model/gltf-binary;base64,");
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        s.push(A[(n >> 18) as usize & 63] as char);
        s.push(A[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 {
            A[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        s.push(if c.len() > 2 {
            A[n as usize & 63] as char
        } else {
            '='
        });
    }
    s
}
