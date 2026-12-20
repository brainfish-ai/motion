use crate::P3;

/// An indexed triangle mesh. Boolean inputs must be closed, consistently
/// wound (counter-clockwise seen from outside) and free of
/// self-intersections; outputs then are too.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Mesh {
    pub positions: Vec<[f64; 3]>,
    pub triangles: Vec<[u32; 3]>,
}

/// Topological health of a mesh, counted over its index buffer.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Topology {
    /// Undirected edges used by exactly one triangle (holes, cracks).
    pub boundary_edges: usize,
    /// Undirected edges used by more than two triangles.
    pub non_manifold_edges: usize,
    /// Edges used twice in the same direction (flipped neighbours).
    pub misoriented_edges: usize,
    /// Triangles that repeat a vertex index.
    pub collapsed_triangles: usize,
}

impl Topology {
    /// Closed, two-manifold and consistently oriented.
    pub fn is_watertight(&self) -> bool {
        self.boundary_edges == 0
            && self.non_manifold_edges == 0
            && self.misoriented_edges == 0
            && self.collapsed_triangles == 0
    }
}

impl Mesh {
    pub fn new(positions: Vec<[f64; 3]>, triangles: Vec<[u32; 3]>) -> Self {
        Self {
            positions,
            triangles,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.triangles.is_empty()
    }

    /// Axis-aligned bounds of the referenced vertices.
    pub fn bounds(&self) -> Option<(P3, P3)> {
        let mut it = self.triangles.iter().flatten();
        let first = self.positions[*it.next()? as usize];
        let (mut lo, mut hi) = (first, first);
        for &i in it {
            let p = self.positions[i as usize];
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        Some((lo, hi))
    }

    /// Signed enclosed volume (positive for outward winding).
    pub fn volume(&self) -> f64 {
        let Some((lo, hi)) = self.bounds() else {
            return 0.0;
        };
        // Relative to the centre, so far-from-origin parts keep their digits.
        let o = [
            0.5 * (lo[0] + hi[0]),
            0.5 * (lo[1] + hi[1]),
            0.5 * (lo[2] + hi[2]),
        ];
        let mut v = 0.0;
        for t in &self.triangles {
            let [a, b, c] = t.map(|i| {
                let p = self.positions[i as usize];
                [p[0] - o[0], p[1] - o[1], p[2] - o[2]]
            });
            v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
                + a[2] * (b[0] * c[1] - b[1] * c[0]);
        }
        v / 6.0
    }

    /// Total surface area.
    pub fn area(&self) -> f64 {
        self.triangles
            .iter()
            .map(|t| {
                let [a, b, c] = t.map(|i| self.positions[i as usize]);
                let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
                let n = [
                    u[1] * v[2] - u[2] * v[1],
                    u[2] * v[0] - u[0] * v[2],
                    u[0] * v[1] - u[1] * v[0],
                ];
                0.5 * (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt()
            })
            .sum()
    }

    /// Edge-use counts over the index buffer.
    pub fn topology(&self) -> Topology {
        let mut top = Topology::default();
        let mut edges: Vec<(u64, bool)> = Vec::with_capacity(self.triangles.len() * 3);
        for t in &self.triangles {
            if t[0] == t[1] || t[1] == t[2] || t[2] == t[0] {
                top.collapsed_triangles += 1;
            }
            for k in 0..3 {
                let (a, b) = (t[k], t[(k + 1) % 3]);
                let (lo, hi, fwd) = if a < b { (a, b, true) } else { (b, a, false) };
                edges.push((((lo as u64) << 32) | hi as u64, fwd));
            }
        }
        edges.sort_unstable();
        let mut i = 0;
        while i < edges.len() {
            let mut j = i;
            while j < edges.len() && edges[j].0 == edges[i].0 {
                j += 1;
            }
            match j - i {
                1 => top.boundary_edges += 1,
                2 => {
                    if edges[i].1 == edges[i + 1].1 {
                        top.misoriented_edges += 1;
                    }
                }
                _ => top.non_manifold_edges += 1,
            }
            i = j;
        }
        top
    }

    /// Triangles with exactly zero area.
    pub fn degenerate_triangles(&self) -> usize {
        self.triangles
            .iter()
            .filter(|t| crate::predicates::is_degenerate(&t.map(|i| self.positions[i as usize])))
            .count()
    }

    /// Concatenate meshes without welding.
    pub fn merge<'a>(meshes: impl IntoIterator<Item = &'a Mesh>) -> Mesh {
        let mut out = Mesh::default();
        for m in meshes {
            let base = out.positions.len() as u32;
            out.positions.extend_from_slice(&m.positions);
            out.triangles
                .extend(m.triangles.iter().map(|t| t.map(|i| i + base)));
        }
        out
    }

    /// The same solid turned inside out.
    pub fn flipped(&self) -> Mesh {
        Mesh {
            positions: self.positions.clone(),
            triangles: self.triangles.iter().map(|t| [t[0], t[2], t[1]]).collect(),
        }
    }

    pub fn translated(mut self, d: P3) -> Mesh {
        for p in &mut self.positions {
            for k in 0..3 {
                p[k] += d[k];
            }
        }
        self
    }

    pub fn scaled(mut self, s: P3) -> Mesh {
        for p in &mut self.positions {
            for k in 0..3 {
                p[k] *= s[k];
            }
        }
        if s[0] * s[1] * s[2] < 0.0 {
            return self.flipped();
        }
        self
    }

    /// Rotate by `angle` radians about the coordinate axis `axis` (0, 1, 2).
    pub fn rotated(mut self, axis: usize, angle: f64) -> Mesh {
        let (s, c) = angle.sin_cos();
        let (i, j) = ((axis + 1) % 3, (axis + 2) % 3);
        for p in &mut self.positions {
            let (x, y) = (p[i], p[j]);
            p[i] = c * x - s * y;
            p[j] = s * x + c * y;
        }
        self
    }

    /// Drop unreferenced vertices.
    pub fn compacted(&self) -> Mesh {
        let mut map = vec![u32::MAX; self.positions.len()];
        let mut positions = Vec::new();
        let triangles = self
            .triangles
            .iter()
            .map(|t| {
                t.map(|i| {
                    let m = &mut map[i as usize];
                    if *m == u32::MAX {
                        *m = positions.len() as u32;
                        positions.push(self.positions[i as usize]);
                    }
                    *m
                })
            })
            .collect();
        Mesh {
            positions,
            triangles,
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::shapes;

    #[test]
    fn unit_cube_is_watertight_with_unit_volume() {
        let m = shapes::cuboid([0.0; 3], [1.0; 3]);
        assert!(m.topology().is_watertight());
        assert!((m.volume() - 1.0).abs() < 1e-12);
        assert!((m.area() - 6.0).abs() < 1e-12);
    }

    #[test]
    fn open_mesh_reports_boundary() {
        let mut m = shapes::cuboid([0.0; 3], [1.0; 3]);
        m.triangles.pop();
        assert_eq!(m.topology().boundary_edges, 3);
    }
}
