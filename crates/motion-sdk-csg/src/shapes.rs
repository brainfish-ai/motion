//! Closed, outward-wound procedural solids for tests, benchmarks and quick
//! modelling. None of them has a zero-area triangle.

use crate::{Mesh, P3};
use std::collections::HashMap;
use std::f64::consts::TAU;

/// Axis-aligned box, 12 triangles.
pub fn cuboid(lo: P3, hi: P3) -> Mesh {
    grid_box(lo, hi, 1)
}

/// Axis-aligned box with every face split into `n x n` quads
/// (`12 n²` triangles), all seams shared.
pub fn grid_box(lo: P3, hi: P3, n: u32) -> Mesh {
    let n = n.max(1);
    let mut ids: HashMap<[u32; 3], u32> = HashMap::new();
    let mut positions = Vec::new();
    let mut vid = |l: [u32; 3], positions: &mut Vec<P3>| -> u32 {
        *ids.entry(l).or_insert_with(|| {
            let p = [0, 1, 2].map(|k| {
                if l[k] == n {
                    hi[k]
                } else {
                    lo[k] + (hi[k] - lo[k]) * l[k] as f64 / n as f64
                }
            });
            positions.push(p);
            positions.len() as u32 - 1
        })
    };
    let mut triangles = Vec::with_capacity(12 * (n * n) as usize);
    for axis in 0..3 {
        let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
        for side in [0, n] {
            for i in 0..n {
                for j in 0..n {
                    let corner = |di: u32, dj: u32| {
                        let mut l = [0; 3];
                        l[axis] = side;
                        l[u] = i + di;
                        l[v] = j + dj;
                        l
                    };
                    let q = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]
                        .map(|l| vid(l, &mut positions));
                    // u x v points along +axis, so the far side keeps this order.
                    if side == n {
                        triangles.push([q[0], q[1], q[2]]);
                        triangles.push([q[0], q[2], q[3]]);
                    } else {
                        triangles.push([q[0], q[2], q[1]]);
                        triangles.push([q[0], q[3], q[2]]);
                    }
                }
            }
        }
    }
    Mesh::new(positions, triangles)
}

/// Frustum along +z from `z0` (radius `r0`) to `z1` (radius `r1`) about
/// `(cx, cy)`, with `segments` sides and fan caps.
pub fn frustum(c: [f64; 2], z0: f64, z1: f64, r0: f64, r1: f64, segments: u32) -> Mesh {
    let n = segments.max(3);
    let mut positions = Vec::with_capacity(2 * n as usize + 2);
    for (z, r) in [(z0, r0), (z1, r1)] {
        for i in 0..n {
            let a = TAU * i as f64 / n as f64;
            positions.push([c[0] + r * a.cos(), c[1] + r * a.sin(), z]);
        }
    }
    let bottom = positions.len() as u32;
    positions.push([c[0], c[1], z0]);
    positions.push([c[0], c[1], z1]);
    let top = bottom + 1;
    let mut triangles = Vec::with_capacity(4 * n as usize);
    for i in 0..n {
        let j = (i + 1) % n;
        triangles.push([i, j, n + j]);
        triangles.push([i, n + j, n + i]);
        triangles.push([bottom, j, i]);
        triangles.push([top, n + i, n + j]);
    }
    Mesh::new(positions, triangles)
}

/// Cylinder along +z.
pub fn cylinder(c: [f64; 2], z0: f64, z1: f64, r: f64, segments: u32) -> Mesh {
    frustum(c, z0, z1, r, r, segments)
}

/// Latitude-longitude sphere with `rings` bands and `segments` sides
/// (`2 segments (rings - 1)` triangles).
pub fn uv_sphere(c: P3, r: f64, rings: u32, segments: u32) -> Mesh {
    let (rings, n) = (rings.max(2), segments.max(3));
    let mut positions = vec![[c[0], c[1], c[2] - r]];
    for k in 1..rings {
        let phi = std::f64::consts::PI * k as f64 / rings as f64;
        let (s, z) = (phi.sin(), -phi.cos());
        for i in 0..n {
            let a = TAU * i as f64 / n as f64;
            positions.push([c[0] + r * s * a.cos(), c[1] + r * s * a.sin(), c[2] + r * z]);
        }
    }
    positions.push([c[0], c[1], c[2] + r]);
    let north = positions.len() as u32 - 1;
    let ring = |k: u32, i: u32| 1 + (k - 1) * n + (i % n);
    let mut triangles = Vec::new();
    for i in 0..n {
        triangles.push([0, ring(1, i + 1), ring(1, i)]);
        triangles.push([north, ring(rings - 1, i), ring(rings - 1, i + 1)]);
    }
    for k in 1..rings - 1 {
        for i in 0..n {
            let (a, b, c2, d) = (
                ring(k, i),
                ring(k, i + 1),
                ring(k + 1, i + 1),
                ring(k + 1, i),
            );
            triangles.push([a, b, c2]);
            triangles.push([a, c2, d]);
        }
    }
    Mesh::new(positions, triangles)
}

/// Torus about +z: ring radius `big`, tube radius `small`.
pub fn torus(c: P3, big: f64, small: f64, rings: u32, sides: u32) -> Mesh {
    let (m, n) = (rings.max(3), sides.max(3));
    let mut positions = Vec::with_capacity((m * n) as usize);
    for i in 0..m {
        let a = TAU * i as f64 / m as f64;
        for j in 0..n {
            let b = TAU * j as f64 / n as f64;
            let rr = big + small * b.cos();
            positions.push([
                c[0] + rr * a.cos(),
                c[1] + rr * a.sin(),
                c[2] + small * b.sin(),
            ]);
        }
    }
    let id = |i: u32, j: u32| (i % m) * n + (j % n);
    let mut triangles = Vec::with_capacity(2 * (m * n) as usize);
    for i in 0..m {
        for j in 0..n {
            let (a, b, c2, d) = (id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1));
            triangles.push([a, b, c2]);
            triangles.push([a, c2, d]);
        }
    }
    Mesh::new(positions, triangles)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_shape_is_closed_with_positive_volume() {
        let shapes = [
            cuboid([0.0; 3], [1.0, 2.0, 3.0]),
            grid_box([0.0; 3], [1.0; 3], 7),
            cylinder([0.0, 0.0], 0.0, 1.0, 0.5, 24),
            frustum([1.0, 1.0], -1.0, 1.0, 0.5, 0.2, 9),
            uv_sphere([0.0; 3], 1.0, 12, 16),
            torus([0.0; 3], 2.0, 0.5, 16, 8),
        ];
        for m in &shapes {
            assert!(m.topology().is_watertight(), "{:?}", m.topology());
            assert!(m.volume() > 0.0);
            assert_eq!(m.degenerate_triangles(), 0);
        }
        let g = grid_box([0.0; 3], [2.0; 3], 5);
        assert!((g.volume() - 8.0).abs() < 1e-9);
        assert_eq!(g.triangles.len(), 12 * 25);
    }
}
