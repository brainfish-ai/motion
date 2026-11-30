//! glTF 2.0 import: every triangle primitive with its node transforms
//! applied, kept per (node, mesh) so a scene node can pick parts by name.
//! Reads `.glb` and `.gltf` (buffers embedded as data URIs, or files that
//! `resolve` loads). Materials, textures, skins and morph targets are
//! ignored: the scene node's material shades the model.

use glam::{Mat3, Mat4, Quat, Vec3};
use serde_json::Value;

use crate::geometry::{MeshData, Vertex};

/// A parsed model.
#[derive(Debug, Clone, Default)]
pub struct Model {
    parts: Vec<Part>,
}

#[derive(Debug, Clone)]
struct Part {
    node: String,
    mesh: String,
    vertices: Vec<Vertex>,
    indices: Vec<u32>,
}

type Resolve<'a> = &'a mut dyn FnMut(&str) -> Result<Vec<u8>, String>;

impl Model {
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
            buffers.push(match b["uri"].as_str() {
                Some(uri) => match uri.strip_prefix("data:") {
                    Some(rest) => rest
                        .split_once(";base64,")
                        .and_then(|(_, d)| crate::texture::base64(d))
                        .ok_or("buffer data URI is not base64")?,
                    None => resolve(uri)?,
                },
                None if i == 0 => bin.ok_or("no BIN chunk for buffer 0")?.to_vec(),
                None => return Err(format!("buffer {i} has no uri")),
            });
        }
        let gl = Gltf { doc: &doc, buffers };
        let mut model = Model::default();
        let nodes = arr(&doc, "nodes");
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
                gl.mesh(&mut model, node, mi, m)?;
            }
            for c in arr(node, "children").iter().filter_map(index) {
                stack.push((c, m, depth + 1));
            }
        }
        Ok(model)
    }

    /// The parts named `name` (a glTF mesh or node name; all when `None`)
    /// merged into one mesh, scaled to `fit` if given.
    pub fn select(&self, name: Option<&str>, fit: Option<f32>) -> MeshData {
        let mut out = MeshData::default();
        for p in &self.parts {
            if name.is_none_or(|n| n == p.node || n == p.mesh) {
                let base = out.vertices.len() as u32;
                out.vertices.extend_from_slice(&p.vertices);
                out.indices.extend(p.indices.iter().map(|i| i + base));
            }
        }
        if let (Some(fit), false) = (fit, out.vertices.is_empty()) {
            let (mut lo, mut hi) = (Vec3::INFINITY, Vec3::NEG_INFINITY);
            for v in &out.vertices {
                lo = lo.min(v.position.into());
                hi = hi.max(v.position.into());
            }
            let s = fit / (hi - lo).max_element().max(1e-6);
            let c = Vec3::new((lo.x + hi.x) * 0.5, lo.y, (lo.z + hi.z) * 0.5);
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

struct Gltf<'a> {
    doc: &'a Value,
    buffers: Vec<Vec<u8>>,
}

/// An accessor's elements as `f32` (normalized integers scaled to 0..1 or
/// -1..1), `n` components each.
struct Accessor {
    values: Vec<f32>,
    n: usize,
}

impl Gltf<'_> {
    fn accessor(&self, i: usize) -> Result<Accessor, String> {
        let a = self.doc["accessors"]
            .get(i)
            .ok_or("accessor index out of range")?;
        let n = match a["type"].as_str() {
            Some("SCALAR") => 1,
            Some("VEC2") => 2,
            Some("VEC3") => 3,
            Some("VEC4") => 4,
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
        let buf = index(&v["buffer"])
            .and_then(|b| self.buffers.get(b))
            .ok_or("buffer index out of range")?;
        let start = v["byteOffset"].as_u64().unwrap_or(0) as usize
            + a["byteOffset"].as_u64().unwrap_or(0) as usize;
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
        if a["componentType"].as_u64() == Some(5125) && index(&a["bufferView"]).is_some() {
            // Exact for any index (f32 is only exact below 2^24).
            let v = &self.doc["bufferViews"][index(&a["bufferView"]).unwrap_or(0)];
            let buf = index(&v["buffer"])
                .and_then(|b| self.buffers.get(b))
                .ok_or("buffer index out of range")?;
            let start = v["byteOffset"].as_u64().unwrap_or(0) as usize
                + a["byteOffset"].as_u64().unwrap_or(0) as usize;
            let count = a["count"].as_u64().unwrap_or(0) as usize;
            let bytes = buf
                .get(start..start + count * 4)
                .ok_or("indices read past their buffer")?;
            return Ok(bytes
                .chunks_exact(4)
                .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
                .collect());
        }
        Ok(self.accessor(i)?.values.iter().map(|&x| x as u32).collect())
    }

    fn mesh(&self, model: &mut Model, node: &Value, mi: usize, m: Mat4) -> Result<(), String> {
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
            let uvs = index(&at["TEXCOORD_0"])
                .map(|i| self.accessor(i))
                .transpose()?;
            let get = |a: &Option<Accessor>, e: usize, c: usize| {
                a.as_ref()
                    .and_then(|a| a.values.get(e * a.n + c))
                    .copied()
                    .unwrap_or(0.0)
            };
            let mut vertices: Vec<Vertex> = (0..count)
                .map(|e| {
                    let p = Vec3::from_slice(&pos.values[e * pos.n..e * pos.n + 3]);
                    let n = Vec3::new(
                        get(&normals, e, 0),
                        get(&normals, e, 1),
                        get(&normals, e, 2),
                    );
                    Vertex {
                        position: m.transform_point3(p).into(),
                        normal: (nm * n).normalize_or_zero().into(),
                        uv: [get(&uvs, e, 0), get(&uvs, e, 1)],
                    }
                })
                .collect();
            let mut indices = match index(&p["indices"]) {
                Some(i) => self.indices(i)?,
                None => (0..count as u32).collect(),
            };
            indices.truncate(indices.len() / 3 * 3);
            if indices.iter().any(|&i| i as usize >= count) {
                return Err("index out of range of its vertices".into());
            }
            if flip {
                for t in indices.chunks_exact_mut(3) {
                    t.swap(1, 2);
                }
            }
            if normals.is_none() {
                smooth_normals(&mut vertices, &indices);
            }
            model.parts.push(Part {
                node: node["name"].as_str().unwrap_or("").into(),
                mesh: mesh["name"].as_str().unwrap_or("").into(),
                vertices,
                indices,
            });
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
