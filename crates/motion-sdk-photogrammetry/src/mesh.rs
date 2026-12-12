//! The base head mesh: positions, normals and UVs from a glTF file (through
//! the renderer's own glTF reader, so the pack bakes onto exactly what the
//! renderer draws), ARKit-named morph targets, landmarks and ray casts.

use std::collections::BTreeMap;
use std::path::Path;

use glam::DVec3;
use motion_sdk_render::model::Model;

use crate::recipe::LandmarkRef;
use crate::regions::{OPTIONAL_LANDMARKS, REQUIRED_LANDMARKS};
use crate::{io_err, Error};

/// A triangle mesh in model space with one UV set.
#[derive(Debug, Clone, PartialEq)]
pub struct HeadMesh {
    pub positions: Vec<DVec3>,
    pub normals: Vec<DVec3>,
    pub uvs: Vec<[f64; 2]>,
    pub tris: Vec<[u32; 3]>,
}

impl HeadMesh {
    /// Area-weighted vertex normals from the triangles.
    pub fn recompute_normals(&mut self) {
        let mut n = vec![DVec3::ZERO; self.positions.len()];
        for t in &self.tris {
            let [a, b, c] = t.map(|i| self.positions[i as usize]);
            let f = (b - a).cross(c - a);
            for i in t {
                n[*i as usize] += f;
            }
        }
        self.normals = n
            .into_iter()
            .map(|v| v.try_normalize().unwrap_or(DVec3::Y))
            .collect();
    }

    pub fn bounds(&self) -> (DVec3, DVec3) {
        self.positions.iter().fold(
            (DVec3::splat(f64::INFINITY), DVec3::splat(f64::NEG_INFINITY)),
            |(lo, hi), p| (lo.min(*p), hi.max(*p)),
        )
    }

    /// Position and unit normal at barycentric `b` of triangle `t`.
    pub fn surface(&self, t: usize, b: [f64; 3]) -> (DVec3, DVec3) {
        let [i, j, k] = self.tris[t].map(|v| v as usize);
        let p = self.positions[i] * b[0] + self.positions[j] * b[1] + self.positions[k] * b[2];
        let n = self.normals[i] * b[0] + self.normals[j] * b[1] + self.normals[k] * b[2];
        (p, n.try_normalize().unwrap_or(DVec3::Z))
    }
}

/// A loaded glTF head: the parsed model (for morphs) and its neutral mesh.
pub struct LoadedHead {
    model: Model,
    name: Option<String>,
    pub neutral: HeadMesh,
    /// Morph target names, in file order (first part with targets).
    pub morph_names: Vec<String>,
}

impl LoadedHead {
    /// Parse `.glb`/`.gltf` bytes; `dir` resolves external buffers.
    pub fn parse(bytes: &[u8], dir: &Path, name: Option<&str>) -> Result<Self, Error> {
        let mut resolve = |uri: &str| -> Result<Vec<u8>, String> {
            let p = dir.join(uri);
            std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()))
        };
        let model = Model::parse(bytes, &mut resolve).map_err(Error::Input)?;
        if let Some(n) = name {
            if model.select(Some(n), None).vertices.is_empty() {
                return Err(Error::Input(format!(
                    "no mesh or node named {n:?} in the head model (it has: {})",
                    model.names().join(", ")
                )));
            }
        }
        let neutral = to_head(&model.select(name, None))?;
        let morph_names = model
            .morph_targets(name)
            .first()
            .map(|n| n.to_vec())
            .unwrap_or_default();
        Ok(Self {
            model,
            name: name.map(str::to_string),
            neutral,
            morph_names,
        })
    }

    /// Read and parse a head file.
    pub fn load(path: &Path, name: Option<&str>) -> Result<Self, Error> {
        let bytes = std::fs::read(path).map_err(|e| io_err(path, e))?;
        Self::parse(&bytes, path.parent().unwrap_or(Path::new(".")), name)
    }

    /// The mesh with morph targets set to `weights` (by name; others 0).
    /// Names the model doesn't have are ignored.
    pub fn morphed(&self, weights: &BTreeMap<String, f32>) -> Result<HeadMesh, Error> {
        if !weights.keys().any(|k| self.morph_names.contains(k)) {
            return Ok(self.neutral.clone());
        }
        let f = |n: &str, _: usize| Some(weights.get(n).copied().unwrap_or(0.0));
        let m = self.model.select_morphed(self.name.as_deref(), None, &f);
        let mut out = to_head(&m)?;
        // Keep the neutral topology's UVs (morphs never move them).
        out.uvs.clone_from(&self.neutral.uvs);
        Ok(out)
    }
}

fn to_head(m: &motion_sdk_render::geometry::MeshData) -> Result<HeadMesh, Error> {
    if m.vertices.is_empty() || m.indices.len() < 3 {
        return Err(Error::Input("the head model has no triangles".into()));
    }
    let positions: Vec<DVec3> = m
        .vertices
        .iter()
        .map(|v| DVec3::from_array(v.position.map(f64::from)))
        .collect();
    let normals: Vec<DVec3> = m
        .vertices
        .iter()
        .map(|v| DVec3::from_array(v.normal.map(f64::from)))
        .collect();
    let uvs: Vec<[f64; 2]> = m.vertices.iter().map(|v| v.uv.map(f64::from)).collect();
    let (lo, hi) = uvs
        .iter()
        .fold(([f64::MAX; 2], [f64::MIN; 2]), |(lo, hi), u| {
            (
                [lo[0].min(u[0]), lo[1].min(u[1])],
                [hi[0].max(u[0]), hi[1].max(u[1])],
            )
        });
    if hi[0] - lo[0] < 1e-6 || hi[1] - lo[1] < 1e-6 {
        return Err(Error::Input(
            "the head model has no UVs (TEXCOORD_0): unwrap it before baking".into(),
        ));
    }
    let tris = m
        .indices
        .chunks_exact(3)
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    let mut mesh = HeadMesh {
        positions,
        normals,
        uvs,
        tris,
    };
    if mesh.normals.iter().any(|n| n.length_squared() < 0.25) {
        mesh.recompute_normals();
    }
    Ok(mesh)
}

/// Where a resolved landmark came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LandmarkSource {
    Recipe,
    Estimated,
}

/// Resolve the recipe's landmarks to model-space points, estimating any
/// missing ones from the mesh (assumed to face +Z with +Y up).
pub fn resolve_landmarks(
    mesh: &HeadMesh,
    given: &BTreeMap<String, LandmarkRef>,
) -> Result<BTreeMap<String, ([f64; 3], LandmarkSource)>, Error> {
    let mut out = BTreeMap::new();
    for (k, r) in given {
        let p = match r {
            LandmarkRef::Point(p) => *p,
            LandmarkRef::Vertex(i) => mesh
                .positions
                .get(*i as usize)
                .ok_or_else(|| {
                    Error::Input(format!(
                        "landmark {k:?} names vertex {i}, but the mesh has {} vertices",
                        mesh.positions.len()
                    ))
                })?
                .to_array(),
        };
        out.insert(k.clone(), (p, LandmarkSource::Recipe));
    }
    let est = estimate_landmarks(mesh);
    for k in REQUIRED_LANDMARKS.iter().chain(OPTIONAL_LANDMARKS.iter()) {
        if !out.contains_key(*k) {
            if let Some(p) = est.get(*k) {
                out.insert((*k).to_string(), (p.to_array(), LandmarkSource::Estimated));
            }
        }
    }
    Ok(out)
}

/// Landmarks from average head proportions within the mesh bounds,
/// snapped to the frontmost surface nearby. Good for a head-only mesh
/// facing +Z; give real landmarks for anything else.
pub fn estimate_landmarks(mesh: &HeadMesh) -> BTreeMap<&'static str, DVec3> {
    let (lo, hi) = mesh.bounds();
    let size = hi - lo;
    let cx = (lo.x + hi.x) * 0.5;
    let at_h = |f: f64| lo.y + size.y * f;
    // The frontmost vertex within `r` of (x, y) in the XY plane.
    let front = |x: f64, y: f64, r: f64| {
        let mut best: Option<DVec3> = None;
        for p in &mesh.positions {
            let (dx, dy) = (p.x - x, p.y - y);
            if dx * dx + dy * dy <= r * r && best.is_none_or(|b| p.z > b.z) {
                best = Some(*p);
            }
        }
        best.unwrap_or(DVec3::new(x, y, hi.z))
    };
    let side = |sx: f64, y: f64| {
        let mut best: Option<DVec3> = None;
        for p in &mesh.positions {
            if (p.y - y).abs() <= size.y * 0.06 && best.is_none_or(|b| p.x * sx > b.x * sx) {
                best = Some(*p);
            }
        }
        best.unwrap_or(DVec3::new(cx + sx * size.x * 0.5, y, (lo.z + hi.z) * 0.5))
    };
    let r = size.x * 0.06;
    let eye_y = at_h(0.5);
    let mut m = BTreeMap::new();
    m.insert("eye_left", front(cx + size.x * 0.21, eye_y, r));
    m.insert("eye_right", front(cx - size.x * 0.21, eye_y, r));
    m.insert("nose_tip", front(cx, at_h(0.34), size.x * 0.1));
    m.insert("mouth_left", front(cx + size.x * 0.16, at_h(0.21), r));
    m.insert("mouth_right", front(cx - size.x * 0.16, at_h(0.21), r));
    m.insert("chin", front(cx, at_h(0.04), r));
    m.insert("ear_left", side(1.0, at_h(0.44)));
    m.insert("ear_right", side(-1.0, at_h(0.44)));
    m
}

/// A bounding volume hierarchy over the mesh's triangles for ray casts.
pub struct Bvh<'a> {
    mesh: &'a HeadMesh,
    nodes: Vec<BvhNode>,
    order: Vec<u32>,
}

#[derive(Clone, Copy)]
struct BvhNode {
    lo: DVec3,
    hi: DVec3,
    /// Leaf: first triangle in `order` and count; inner: left child index
    /// (right is `left + 1`) and count 0.
    start: u32,
    count: u32,
}

impl<'a> Bvh<'a> {
    pub fn new(mesh: &'a HeadMesh) -> Self {
        let mut bvh = Bvh {
            mesh,
            nodes: Vec::with_capacity(mesh.tris.len() / 2 + 1),
            order: (0..mesh.tris.len() as u32).collect(),
        };
        let centroids: Vec<DVec3> = mesh
            .tris
            .iter()
            .map(|t| t.iter().map(|i| mesh.positions[*i as usize]).sum::<DVec3>() / 3.0)
            .collect();
        bvh.nodes.push(BvhNode {
            lo: DVec3::ZERO,
            hi: DVec3::ZERO,
            start: 0,
            count: mesh.tris.len() as u32,
        });
        bvh.build(0, &centroids);
        bvh
    }

    fn build(&mut self, at: usize, centroids: &[DVec3]) {
        let BvhNode { start, count, .. } = self.nodes[at];
        let (s, c) = (start as usize, count as usize);
        let (mut lo, mut hi) = (DVec3::splat(f64::INFINITY), DVec3::splat(f64::NEG_INFINITY));
        let (mut clo, mut chi) = (lo, hi);
        for &t in &self.order[s..s + c] {
            for i in self.mesh.tris[t as usize] {
                let p = self.mesh.positions[i as usize];
                lo = lo.min(p);
                hi = hi.max(p);
            }
            clo = clo.min(centroids[t as usize]);
            chi = chi.max(centroids[t as usize]);
        }
        self.nodes[at].lo = lo;
        self.nodes[at].hi = hi;
        if c <= 4 {
            return;
        }
        let ext = chi - clo;
        let axis = if ext.x >= ext.y && ext.x >= ext.z {
            0
        } else if ext.y >= ext.z {
            1
        } else {
            2
        };
        // Median split; ties broken by triangle index for a stable order.
        self.order[s..s + c].sort_by(|a, b| {
            let (ca, cb) = (centroids[*a as usize][axis], centroids[*b as usize][axis]);
            ca.total_cmp(&cb).then(a.cmp(b))
        });
        let half = (c / 2) as u32;
        let left = self.nodes.len();
        self.nodes.push(BvhNode {
            lo,
            hi,
            start,
            count: half,
        });
        self.nodes.push(BvhNode {
            lo,
            hi,
            start: start + half,
            count: count - half,
        });
        self.nodes[at].start = left as u32;
        self.nodes[at].count = 0;
        self.build(left, centroids);
        self.build(left + 1, centroids);
    }

    /// Distance to the nearest hit along `dir` (unit) beyond `t_min`.
    pub fn cast(&self, origin: DVec3, dir: DVec3, t_min: f64, t_max: f64) -> Option<f64> {
        let inv = DVec3::ONE / dir;
        let mut best = t_max;
        let mut hit = false;
        let mut stack = vec![0usize];
        while let Some(i) = stack.pop() {
            let n = self.nodes[i];
            if !slab(origin, inv, n.lo, n.hi, best) {
                continue;
            }
            if n.count == 0 {
                stack.push(n.start as usize);
                stack.push(n.start as usize + 1);
                continue;
            }
            for &t in &self.order[n.start as usize..(n.start + n.count) as usize] {
                let [a, b, c] = self.mesh.tris[t as usize].map(|v| self.mesh.positions[v as usize]);
                if let Some(d) = ray_tri(origin, dir, a, b, c) {
                    if d > t_min && d < best {
                        best = d;
                        hit = true;
                    }
                }
            }
        }
        hit.then_some(best)
    }
}

fn slab(o: DVec3, inv: DVec3, lo: DVec3, hi: DVec3, t_max: f64) -> bool {
    let t0 = (lo - o) * inv;
    let t1 = (hi - o) * inv;
    let tmin = t0.min(t1).max_element().max(0.0);
    let tmax = t0.max(t1).min_element().min(t_max);
    tmin <= tmax
}

/// Moller-Trumbore, both faces.
fn ray_tri(o: DVec3, d: DVec3, a: DVec3, b: DVec3, c: DVec3) -> Option<f64> {
    let e1 = b - a;
    let e2 = c - a;
    let p = d.cross(e2);
    let det = e1.dot(p);
    if det.abs() < 1e-14 {
        return None;
    }
    let inv = 1.0 / det;
    let s = o - a;
    let u = s.dot(p) * inv;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let q = s.cross(e1);
    let v = d.dot(q) * inv;
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    Some(e2.dot(q) * inv)
}

/// Per-vertex thickness: the mean distance to the far side of the mesh
/// along the inward normal and six directions around it, capped at
/// `max_depth`, as `1 - mean / max_depth` (0 thick, 1 paper thin). Rays
/// that leave an open mesh (past an ear's rim) don't count; a vertex no
/// ray finds a far side for is thick.
pub fn vertex_thickness(mesh: &HeadMesh, max_depth: f64) -> Vec<f32> {
    let bvh = Bvh::new(mesh);
    let eps = max_depth * 1e-3;
    mesh.positions
        .iter()
        .zip(&mesh.normals)
        .map(|(p, n)| {
            let inward = -*n;
            let t = inward.any_orthonormal_vector();
            let b = inward.cross(t);
            let mut sum = 0.0;
            let mut rays = 0.0;
            for k in 0..7 {
                let dir = if k == 0 {
                    inward
                } else {
                    let a = (k - 1) as f64 * std::f64::consts::TAU / 6.0;
                    // 30 degrees off the inward normal.
                    (inward * 0.866_025_403_784_438_6 + (t * libm::cos(a) + b * libm::sin(a)) * 0.5)
                        .normalize()
                };
                if let Some(d) = bvh.cast(*p + dir * eps, dir, eps, f64::INFINITY) {
                    sum += d.min(max_depth);
                    rays += 1.0;
                }
            }
            if rays == 0.0 {
                return 0.0;
            }
            (1.0 - (sum / rays / max_depth).clamp(0.0, 1.0)) as f32
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quad_box() -> HeadMesh {
        // Two parallel unit squares 0.1 apart (a thin slab, no sides).
        let p = |x: f64, y: f64, z: f64| DVec3::new(x, y, z);
        let positions = vec![
            p(0.0, 0.0, 0.0),
            p(1.0, 0.0, 0.0),
            p(1.0, 1.0, 0.0),
            p(0.0, 1.0, 0.0),
            p(0.0, 0.0, -0.1),
            p(1.0, 0.0, -0.1),
            p(1.0, 1.0, -0.1),
            p(0.0, 1.0, -0.1),
        ];
        let mut m = HeadMesh {
            normals: vec![DVec3::Z; 8],
            uvs: vec![[0.0, 0.0]; 8],
            tris: vec![[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6]],
            positions,
        };
        for n in &mut m.normals[4..] {
            *n = -DVec3::Z;
        }
        m
    }

    #[test]
    fn rays_find_the_far_side() {
        let m = quad_box();
        let bvh = Bvh::new(&m);
        let d = bvh.cast(DVec3::new(0.5, 0.5, 0.0), -DVec3::Z, 1e-6, 1.0);
        assert!((d.unwrap() - 0.1).abs() < 1e-9);
        assert!(bvh
            .cast(DVec3::new(2.0, 0.5, 0.0), -DVec3::Z, 1e-6, 1.0)
            .is_none());
    }

    #[test]
    fn thin_slabs_are_thin() {
        let t = vertex_thickness(&quad_box(), 1.0);
        // Corner vertices: the straight ray hits at 0.1, tilted ones may
        // miss past the edge; still clearly thin.
        assert!(t.iter().all(|v| *v > 0.3), "{t:?}");
    }
}
