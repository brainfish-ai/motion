//! Tier 1: the topology of one mesh in its own space. Vertices are welded
//! by position first, because generated meshes split vertices along UV
//! seams and hard edges; a cube with 24 vertices is still closed.

use std::collections::HashMap;

use glam::{DVec3, Vec3};

use super::bvh::{ray_triangle, Aabb, Bvh};
use super::TriangleMesh;

/// Everything the self-check needs about one unique geometry.
#[derive(Debug, Clone)]
pub struct Topology {
    /// Welded positions.
    pub positions: Vec<Vec3>,
    /// Kept (finite, non-degenerate) triangles over `positions`.
    pub triangles: Vec<[u32; 3]>,
    pub bvh: Bvh,
    pub bounds: Aabb,
    pub boundary_edges: u32,
    pub non_manifold_edges: u32,
    /// Edges shared by two triangles that run the same way along it: one
    /// of the two faces is flipped.
    pub inconsistent_edges: u32,
    pub degenerate_triangles: u32,
    pub non_finite_vertices: u32,
    pub components: u32,
    /// Euler characteristic `V - E + F` of the welded surface.
    pub euler: i64,
    /// Signed volume (positive when faces wind counter-clockwise seen
    /// from outside); meaningful for closed meshes.
    pub volume: f64,
    pub area: f64,
    /// Midpoint of the first boundary edge, in triangle order.
    pub open_at: Option<Vec3>,
}

impl Topology {
    pub fn watertight(&self) -> bool {
        !self.triangles.is_empty()
            && self.boundary_edges == 0
            && self.non_manifold_edges == 0
            && self.inconsistent_edges == 0
    }

    /// Genus of a closed, orientable surface: `(2 * components - euler) / 2`.
    pub fn genus(&self) -> Option<i64> {
        self.watertight()
            .then_some((2 * self.components as i64 - self.euler) / 2)
    }

    pub fn triangle(&self, i: u32) -> [Vec3; 3] {
        self.triangles[i as usize].map(|v| self.positions[v as usize])
    }

    /// Whether `p` (in mesh space) is inside the closed mesh: the parity of
    /// crossings along a fixed, slightly skewed direction (so it does not
    /// run exactly along the edges of axis-aligned faces).
    pub fn contains(&self, p: Vec3) -> bool {
        if !self.bounds.contains(p) {
            return false;
        }
        let d = Vec3::new(0.5773503, 0.5773001, 0.5774005).normalize();
        let mut crossings = 0u32;
        self.bvh.ray_all(p, d, |t| {
            if ray_triangle(p, d, self.triangle(t)).is_some_and(|(t, _, _)| t > 0.0) {
                crossings += 1;
            }
        });
        crossings % 2 == 1
    }

    /// Closest hit of the ray `o + t d` with this mesh.
    pub fn ray(&self, o: Vec3, d: Vec3, tmax: f32) -> Option<f32> {
        self.bvh
            .ray(o, d, tmax, |t, _| {
                ray_triangle(o, d, self.triangle(t)).map(|(t, _, _)| t)
            })
            .map(|(_, t)| t)
    }
}

#[derive(Default, Clone, Copy)]
struct EdgeUse {
    count: u32,
    /// +1 for each use running from the lower welded index to the higher,
    /// -1 the other way: two consistent faces cancel to 0.
    forward: i32,
}

/// Analyse `mesh`. Linear in its size (one hash map of welded vertices and
/// one of edges); no step depends on hash order, so it is deterministic.
pub fn analyze(mesh: &TriangleMesh) -> Topology {
    let mut non_finite_vertices = 0u32;
    let finite: Vec<Option<Vec3>> = mesh
        .positions
        .iter()
        .map(|p| {
            let v = Vec3::from(*p);
            if v.is_finite() {
                Some(v)
            } else {
                non_finite_vertices += 1;
                None
            }
        })
        .collect();
    let raw_bounds = Aabb::of(finite.iter().flatten().copied());
    let diag = raw_bounds.size().length().max(1e-6);

    // Weld by position on a grid far finer than any modelling detail. Two
    // copies of a vertex computed different ways (a cap ring and a side
    // ring) can land either side of a cell face, so a vertex near a face
    // also looks in the cell across it.
    let cell = (diag as f64 * 1e-5).max(1e-9);
    let near = 0.1;
    let mut welded: HashMap<[i64; 3], u32> = HashMap::with_capacity(mesh.positions.len());
    let mut positions: Vec<Vec3> = Vec::new();
    let remap: Vec<Option<u32>> = finite
        .iter()
        .map(|p| {
            let p = (*p)?;
            let f = [p.x, p.y, p.z].map(|c| c as f64 / cell);
            let key = f.map(|c| c.floor() as i64);
            if let Some(&v) = welded.get(&key) {
                return Some(v);
            }
            let side = |k: usize| {
                let frac = f[k] - key[k] as f64;
                if frac < near {
                    -1
                } else if frac > 1.0 - near {
                    1
                } else {
                    0
                }
            };
            let sides = [side(0), side(1), side(2)];
            for n in 1..8usize {
                let step = [0, 1, 2].map(|k| if n >> k & 1 == 1 { sides[k] } else { 0 });
                if (0..3).any(|k| n >> k & 1 == 1 && step[k] == 0) {
                    continue;
                }
                let other = [key[0] + step[0], key[1] + step[1], key[2] + step[2]];
                if let Some(&v) = welded.get(&other) {
                    let q = positions[v as usize];
                    if ((q - p).abs().max_element() as f64) <= near * cell {
                        return Some(v);
                    }
                }
            }
            positions.push(p);
            let v = positions.len() as u32 - 1;
            welded.insert(key, v);
            Some(v)
        })
        .collect();

    let min_area2 = (diag * 1e-7) * (diag * 1e-7);
    let mut triangles: Vec<[u32; 3]> = Vec::with_capacity(mesh.indices.len() / 3);
    let mut degenerate_triangles = 0u32;
    for t in mesh.indices.chunks_exact(3) {
        let ids = [t[0], t[1], t[2]].map(|i| remap.get(i as usize).copied().flatten());
        let [Some(a), Some(b), Some(c)] = ids else {
            degenerate_triangles += 1;
            continue;
        };
        let (pa, pb, pc) = (
            positions[a as usize],
            positions[b as usize],
            positions[c as usize],
        );
        if a == b || b == c || a == c || (pb - pa).cross(pc - pa).length_squared() <= min_area2 {
            degenerate_triangles += 1;
            continue;
        }
        triangles.push([a, b, c]);
    }

    let mut edges: HashMap<(u32, u32), EdgeUse> = HashMap::with_capacity(triangles.len() * 2);
    for t in &triangles {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let e = edges.entry((a.min(b), a.max(b))).or_default();
            e.count += 1;
            e.forward += if a < b { 1 } else { -1 };
        }
    }
    let (mut boundary_edges, mut non_manifold_edges, mut inconsistent_edges) = (0, 0, 0);
    for e in edges.values() {
        match e.count {
            1 => boundary_edges += 1,
            2 if e.forward != 0 => inconsistent_edges += 1,
            2 => {}
            _ => non_manifold_edges += 1,
        }
    }
    let open_at = if boundary_edges == 0 {
        None
    } else {
        triangles.iter().find_map(|t| {
            (0..3).find_map(|k| {
                let (a, b) = (t[k], t[(k + 1) % 3]);
                (edges[&(a.min(b), a.max(b))].count == 1)
                    .then(|| (positions[a as usize] + positions[b as usize]) * 0.5)
            })
        })
    };

    // Connected components over welded vertices that triangles use.
    let mut parent: Vec<u32> = (0..positions.len() as u32).collect();
    fn find(parent: &mut [u32], mut i: u32) -> u32 {
        while parent[i as usize] != i {
            parent[i as usize] = parent[parent[i as usize] as usize];
            i = parent[i as usize];
        }
        i
    }
    let mut used = vec![false; positions.len()];
    for t in &triangles {
        for &v in t {
            used[v as usize] = true;
        }
        let r0 = find(&mut parent, t[0]);
        for &v in &t[1..] {
            let r = find(&mut parent, v);
            if r != r0 {
                let (lo, hi) = (r.min(r0), r.max(r0));
                parent[hi as usize] = lo;
            }
        }
    }
    let mut components = 0u32;
    let mut vertices_used = 0i64;
    for v in 0..positions.len() as u32 {
        if used[v as usize] {
            vertices_used += 1;
            if find(&mut parent, v) == v {
                components += 1;
            }
        }
    }

    // Signed tetrahedra to the bounds' centre: exact for a closed mesh, and
    // the rounding stays small far from the origin.
    let centre = raw_bounds.center().as_dvec3();
    let (mut volume, mut area) = (0.0f64, 0.0f64);
    for t in &triangles {
        let [a, b, c]: [DVec3; 3] = t.map(|v| positions[v as usize].as_dvec3() - centre);
        volume += a.dot(b.cross(c)) / 6.0;
        area += (b - a).cross(c - a).length() * 0.5;
    }

    let boxes: Vec<Aabb> = triangles
        .iter()
        .map(|t| Aabb::of(t.map(|v| positions[v as usize])))
        .collect();
    let bvh = Bvh::build(&boxes);
    let bounds = if triangles.is_empty() {
        Aabb::EMPTY
    } else {
        bvh.bounds()
    };
    Topology {
        euler: vertices_used - edges.len() as i64 + triangles.len() as i64,
        positions,
        triangles,
        bvh,
        bounds,
        boundary_edges,
        non_manifold_edges,
        inconsistent_edges,
        degenerate_triangles,
        non_finite_vertices,
        components,
        volume,
        area,
        open_at,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A unit cube with split corners per face (like generated meshes), or
    /// with its top face left out.
    pub(crate) fn cube(open_top: bool) -> TriangleMesh {
        let mut m = TriangleMesh::default();
        let faces: [(Vec3, Vec3, Vec3); 6] = [
            (Vec3::X, Vec3::Y, Vec3::Z),
            (Vec3::NEG_X, Vec3::Y, Vec3::NEG_Z),
            (Vec3::Y, Vec3::Z, Vec3::X),
            (Vec3::NEG_Y, Vec3::Z, Vec3::NEG_X),
            (Vec3::Z, Vec3::Y, Vec3::NEG_X),
            (Vec3::NEG_Z, Vec3::Y, Vec3::X),
        ];
        for (n, up, _) in faces {
            if open_top && n == Vec3::Y {
                continue;
            }
            let right = up.cross(n);
            let base = m.positions.len() as u32;
            for (u, v) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
                let p = (n + right * u + up * v) * 0.5;
                m.positions.push(p.to_array());
            }
            m.indices
                .extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
        }
        m
    }

    #[test]
    fn closed_cube() {
        let t = analyze(&cube(false));
        assert_eq!(t.positions.len(), 8);
        assert_eq!(t.triangles.len(), 12);
        assert!(t.watertight());
        assert_eq!(t.components, 1);
        assert_eq!(t.genus(), Some(0));
        assert!((t.volume - 1.0).abs() < 1e-6, "{}", t.volume);
        assert!((t.area - 6.0).abs() < 1e-6);
        assert!(t.open_at.is_none());
        assert!(t.contains(Vec3::splat(0.1)));
        assert!(!t.contains(Vec3::splat(0.6)));
        assert_eq!(
            t.ray(Vec3::new(0.0, 3.0, 0.0), Vec3::NEG_Y, 10.0),
            Some(2.5)
        );
    }

    #[test]
    fn open_cube() {
        let t = analyze(&cube(true));
        assert!(!t.watertight());
        assert_eq!(t.boundary_edges, 4);
        assert_eq!(t.genus(), None);
        let at = t.open_at.unwrap();
        assert!((at.y - 0.5).abs() < 1e-6, "{at}");
    }

    #[test]
    fn flipped_face_and_degenerates() {
        let mut m = cube(false);
        m.indices.swap(0, 1);
        m.indices.extend_from_slice(&[0, 0, 1]);
        m.positions.push([f32::NAN, 0.0, 0.0]);
        let n = m.positions.len() as u32 - 1;
        m.indices.extend_from_slice(&[n, 1, 2]);
        let t = analyze(&m);
        assert!(t.inconsistent_edges > 0);
        assert!(!t.watertight());
        assert_eq!(t.degenerate_triangles, 2);
        assert_eq!(t.non_finite_vertices, 1);
    }

    #[test]
    fn inside_out_volume_is_negative() {
        let mut m = cube(false);
        for t in m.indices.chunks_exact_mut(3) {
            t.swap(1, 2);
        }
        let t = analyze(&m);
        assert!(t.watertight());
        assert!(t.volume < 0.0);
    }

    #[test]
    fn two_cubes_are_two_components() {
        let mut m = cube(false);
        let other = cube(false);
        let base = m.positions.len() as u32;
        m.positions
            .extend(other.positions.iter().map(|p| [p[0] + 3.0, p[1], p[2]]));
        m.indices.extend(other.indices.iter().map(|i| i + base));
        let t = analyze(&m);
        assert_eq!(t.components, 2);
        assert_eq!(t.genus(), Some(0));
    }
}
