//! Strand grooms (`geometry.hair`) as ribbon meshes the vertex shader turns
//! toward the camera, and the groom's transmittance toward any light.
//!
//! Each point of a smoothed strand becomes two vertices (one per side of
//! the ribbon) at the same position: `tangent` holds the curve direction
//! and side * (2 + c0) (|w| >= 2 marks the vertex as a strand), `normal`
//! c1, so that T(d) = c0 + c1.d fits the light reaching the point from
//! direction d through the rest of the groom; `uv` the strand random (or
//! 2 + its melanin override) and the root-to-tip parameter; `uv1` the
//! radius and the groom's extinction there (per metre), which the shader
//! turns into a deep shadow with the shadow map's depths. Both come from a
//! density grid baked once.

use glam::Vec3;
use motion_sdk_spec::hair::Strand;
use motion_sdk_spec::HairGeometry;

use crate::geometry::{MeshData, Vertex};

/// Cells along the groom's longest side for the transmittance grid.
const GRID: usize = 32;

/// Directions the transmittance is measured in: the axes and the cube
/// diagonals, near uniform over the sphere.
const DIRS: [[f32; 3]; 14] = {
    const D: f32 = 0.577_350_3;
    [
        [1.0, 0.0, 0.0],
        [-1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.0, -1.0, 0.0],
        [0.0, 0.0, 1.0],
        [0.0, 0.0, -1.0],
        [D, D, D],
        [D, D, -D],
        [D, -D, D],
        [D, -D, -D],
        [-D, D, D],
        [-D, D, -D],
        [-D, -D, D],
        [-D, -D, -D],
    ]
};

/// Weights of the axis and diagonal directions so each covers its share of
/// the sphere (solid angles of the cube's face and corner regions).
const W_AXIS: f32 = 0.0802;
const W_DIAG: f32 = 0.0648;

/// The ribbon mesh of a groom (empty when it has no usable strand).
pub fn build(g: &HairGeometry, m: &mut MeshData) {
    let Ok(strands) = g.resolve() else {
        return;
    };
    let smooth = g.smooth.min(8) as usize;
    let curves: Vec<(Vec<Vec3>, Vec<f32>, Option<f32>)> = strands
        .iter()
        .filter(|s| s.points.len() >= 2)
        .map(|s| {
            let (p, r) = smooth_strand(s, smooth);
            (p, r, s.melanin)
        })
        .collect();
    if curves.is_empty() {
        return;
    }
    let grid = Density::new(&curves);
    let mut seed = g.seed as u64 ^ 0x9e37_79b9_7f4a_7c15;
    for (points, radii, melanin) in &curves {
        seed = mix64(seed);
        let rnd = (seed >> 40) as f32 / (1u64 << 24) as f32;
        let tag = melanin.map_or(rnd, |m| 2.0 + m.clamp(0.0, 1.0));
        let n = points.len();
        let base = m.vertices.len() as u32;
        let mut length = vec![0.0f32; n];
        for i in 1..n {
            length[i] = length[i - 1] + (points[i] - points[i - 1]).length();
        }
        let total = length[n - 1].max(1e-9);
        for i in 0..n {
            let t = (points[(i + 1).min(n - 1)] - points[i.saturating_sub(1)]).normalize_or_zero();
            let t = if t == Vec3::ZERO { Vec3::Y } else { t };
            let (c0, c1) = grid.fit(points[i]);
            let sigma = grid.sigma_near(points[i]);
            for side in [1.0, -1.0] {
                m.vertices.push(Vertex {
                    position: points[i].into(),
                    normal: c1.into(),
                    uv: [tag, length[i] / total],
                    uv1: [radii[i], sigma],
                    tangent: [t.x, t.y, t.z, side * (2.0 + c0.clamp(0.0, 1.0))],
                });
            }
        }
        // Wound so the ribbon faces the eye it is turned to (the vertex
        // shader puts +side at cross(tangent, toward the eye)).
        for i in 0..n as u32 - 1 {
            let a = base + 2 * i;
            m.indices
                .extend_from_slice(&[a, a + 2, a + 1, a + 1, a + 2, a + 3]);
        }
    }
}

fn mix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    x ^ (x >> 31)
}

/// The strand through its points as a uniform Catmull-Rom
/// curve with `k` extra points per segment, radii interpolated linearly.
fn smooth_strand(s: &Strand, k: usize) -> (Vec<Vec3>, Vec<f32>) {
    let p: Vec<Vec3> = s.points.iter().map(|&q| Vec3::from(q)).collect();
    let n = p.len();
    if k == 0 || n < 3 {
        return (p, s.radii.clone());
    }
    let at = |i: isize| -> Vec3 {
        if i < 0 {
            p[0] * 2.0 - p[1]
        } else if i as usize >= n {
            p[n - 1] * 2.0 - p[n - 2]
        } else {
            p[i as usize]
        }
    };
    let mut points = Vec::with_capacity((n - 1) * (k + 1) + 1);
    let mut radii = Vec::with_capacity(points.capacity());
    for i in 0..n - 1 {
        let (p0, p1, p2, p3) = (
            at(i as isize - 1),
            at(i as isize),
            at(i as isize + 1),
            at(i as isize + 2),
        );
        for j in 0..=k {
            let t = j as f32 / (k + 1) as f32;
            let (t2, t3) = (t * t, t * t * t);
            points.push(
                0.5 * (2.0 * p1
                    + (p2 - p0) * t
                    + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                    + (3.0 * p1 - p0 - 3.0 * p2 + p3) * t3),
            );
            radii.push(s.radii[i] + (s.radii[i + 1] - s.radii[i]) * t);
        }
    }
    points.push(p[n - 1]);
    radii.push(s.radii[n - 1]);
    (points, radii)
}

/// The groom's extinction (per metre) on a grid over its bounds, and the
/// transmittance fits measured from it, made on demand per cell.
struct Density {
    min: Vec3,
    cell: f32,
    dims: [usize; 3],
    sigma: Vec<f32>,
    fits: std::cell::RefCell<Vec<Option<(f32, Vec3)>>>,
}

impl Density {
    fn new(curves: &[(Vec<Vec3>, Vec<f32>, Option<f32>)]) -> Self {
        let (mut lo, mut hi) = (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN));
        for (p, _, _) in curves {
            for &q in p {
                lo = lo.min(q);
                hi = hi.max(q);
            }
        }
        let size = (hi - lo).max_element().max(1e-4);
        let cell = size / GRID as f32;
        let lo = lo - Vec3::splat(cell);
        let dims = ((hi - lo) / cell).ceil().as_uvec3() + 1;
        let dims = [
            (dims.x as usize).clamp(1, GRID + 3),
            (dims.y as usize).clamp(1, GRID + 3),
            (dims.z as usize).clamp(1, GRID + 3),
        ];
        let mut d = Density {
            min: lo,
            cell,
            dims,
            sigma: vec![0.0; dims[0] * dims[1] * dims[2]],
            fits: std::cell::RefCell::new(vec![None; dims[0] * dims[1] * dims[2]]),
        };
        // A fibre of radius r over a length L in volume V blocks light like
        // a medium of extinction 2 r L / V (its projected area, averaged
        // over directions, is pi/2 r L; the factor keeps a little of that
        // for light that scatters forward through it).
        let vol = cell * cell * cell;
        // Each segment is laid down in steps of half a cell, each spread
        // over the eight cells round it, so strands spaced finer than a
        // cell don't alias into bands.
        let mut add = Vec::with_capacity(8);
        for (p, r, _) in curves {
            for i in 1..p.len() {
                let len = (p[i] - p[i - 1]).length();
                let steps = ((len / (cell * 0.5)).ceil() as usize).clamp(1, 4 * GRID);
                for j in 0..steps {
                    let t = (j as f32 + 0.5) / steps as f32;
                    let at = p[i - 1].lerp(p[i], t);
                    let radius = r[i - 1] + (r[i] - r[i - 1]) * t;
                    let s = 2.0 * radius * (len / steps as f32) / vol;
                    add.clear();
                    d.corners(at, |k, w| add.push((k, w)));
                    for &(k, w) in &add {
                        d.sigma[k] += s * w;
                    }
                }
            }
        }
        d
    }

    /// The eight cells whose centres surround `p`, with their trilinear
    /// weights.
    fn corners(&self, p: Vec3, mut f: impl FnMut(usize, f32)) {
        let g = (p - self.min) / self.cell - 0.5;
        let base = g.floor();
        let t = g - base;
        for corner in 0..8 {
            let o = [corner & 1, (corner >> 1) & 1, (corner >> 2) & 1];
            let mut w = 1.0;
            let mut c = [0usize; 3];
            for a in 0..3 {
                let fa = t[a];
                w *= if o[a] == 1 { fa } else { 1.0 - fa };
                let ba = base[a] as isize + o[a] as isize;
                c[a] = ba.clamp(0, self.dims[a] as isize - 1) as usize;
            }
            if w > 0.0 {
                f(self.index(c), w);
            }
        }
    }

    fn coord(&self, p: Vec3) -> [usize; 3] {
        let c = ((p - self.min) / self.cell).floor();
        [
            (c.x.max(0.0) as usize).min(self.dims[0] - 1),
            (c.y.max(0.0) as usize).min(self.dims[1] - 1),
            (c.z.max(0.0) as usize).min(self.dims[2] - 1),
        ]
    }

    fn index(&self, c: [usize; 3]) -> usize {
        (c[2] * self.dims[1] + c[1]) * self.dims[0] + c[0]
    }

    fn sigma_at(&self, p: Vec3) -> f32 {
        let c = (p - self.min) / self.cell;
        if c.min_element() < 0.0
            || c.x >= self.dims[0] as f32
            || c.y >= self.dims[1] as f32
            || c.z >= self.dims[2] as f32
        {
            return 0.0;
        }
        self.sigma[self.index(self.coord(p))]
    }

    /// The extinction at `p`, blended like [`Density::fit`].
    fn sigma_near(&self, p: Vec3) -> f32 {
        let mut s = 0.0;
        self.corners(p, |k, w| s += w * self.sigma[k]);
        s
    }

    /// Transmittance fit at the centre of cell `c`.
    fn cell_fit(&self, c: [usize; 3]) -> (f32, Vec3) {
        let k = self.index(c);
        if let Some(f) = self.fits.borrow()[k] {
            return f;
        }
        let centre =
            self.min + (Vec3::new(c[0] as f32, c[1] as f32, c[2] as f32) + 0.5) * self.cell;
        let step = self.cell * 0.5;
        let reach = self.cell * (self.dims[0] + self.dims[1] + self.dims[2]) as f32;
        let (mut c0, mut c1) = (0.0f32, Vec3::ZERO);
        for (i, d) in DIRS.iter().enumerate() {
            let d = Vec3::from(*d);
            // Half the own cell counts: the point sits inside it.
            let mut tau = self.sigma[k] * self.cell * 0.5;
            let mut s = self.cell;
            while s < reach {
                tau += self.sigma_at(centre + d * s) * step;
                s += step;
            }
            let t = (-tau).exp();
            let w = if i < 6 { W_AXIS } else { W_DIAG };
            c0 += w * t;
            c1 += w * 3.0 * t * d;
        }
        let f = (c0, c1);
        self.fits.borrow_mut()[k] = Some(f);
        f
    }

    /// The fit at `p`, blended from the eight nearest cell centres.
    fn fit(&self, p: Vec3) -> (f32, Vec3) {
        let (mut c0, mut c1) = (0.0, Vec3::ZERO);
        self.corners(p, |k, w| {
            let c = [
                k % self.dims[0],
                k / self.dims[0] % self.dims[1],
                k / (self.dims[0] * self.dims[1]),
            ];
            let (a, b) = self.cell_fit(c);
            c0 += w * a;
            c1 += w * b;
        });
        (c0, c1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_spec::HairStrand;

    fn groom(strands: Vec<Vec<[f32; 3]>>) -> HairGeometry {
        HairGeometry {
            strands: strands
                .into_iter()
                .map(|points| HairStrand {
                    points,
                    radius: None,
                    melanin: None,
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn strands_become_ribbons() {
        let g = HairGeometry {
            smooth: 0,
            ..groom(vec![vec![
                [0.0, 0.0, 0.0],
                [0.0, 0.1, 0.0],
                [0.0, 0.2, 0.0],
            ]])
        };
        let mut m = MeshData::default();
        build(&g, &mut m);
        assert_eq!(m.vertices.len(), 6);
        assert_eq!(m.indices.len(), 12);
        for (i, v) in m.vertices.iter().enumerate() {
            assert_eq!(v.tangent[3].signum(), if i % 2 == 0 { 1.0 } else { -1.0 });
            assert!(v.tangent[3].abs() >= 2.0 && v.tangent[3].abs() <= 3.0);
            assert!((v.tangent[1] - 1.0).abs() < 1e-5);
        }
        assert_eq!(m.vertices[0].uv[1], 0.0);
        assert_eq!(m.vertices[5].uv[1], 1.0);
        // The default taper: the tip is a fifth of the root.
        assert!((m.vertices[5].uv1[0] / m.vertices[0].uv1[0] - 0.2).abs() < 1e-5);
    }

    #[test]
    fn smoothing_passes_through_the_points() {
        let pts = vec![
            [0.0, 0.0, 0.0],
            [0.0, 0.1, 0.02],
            [0.0, 0.2, 0.0],
            [0.0, 0.3, 0.05],
        ];
        let g = HairGeometry {
            smooth: 2,
            ..groom(vec![pts.clone()])
        };
        let mut m = MeshData::default();
        build(&g, &mut m);
        // 3 segments of 3 points and the last: 10 points, 20 vertices.
        assert_eq!(m.vertices.len(), 20);
        for (i, p) in pts.iter().enumerate() {
            let v = m.vertices[i * 6].position;
            assert!(Vec3::from(v).distance(Vec3::from(*p)) < 1e-6, "{i}");
        }
    }

    #[test]
    fn dense_grooms_shade_their_inside() {
        // A block of 400 upright strands, 4 cm square and 5 cm tall: light
        // from the side reaches the edge strands more than the middle
        // ones, and the tips from above more than the middle from the side.
        let mut s = Vec::new();
        for i in 0..20 {
            for j in 0..20 {
                let (x, z) = (i as f32 * 0.002, j as f32 * 0.002);
                s.push(vec![[x, 0.0, z], [x, 0.025, z], [x, 0.05, z]]);
            }
        }
        let g = HairGeometry {
            radius: 0.0001,
            tip: 1.0,
            smooth: 0,
            ..groom(s)
        };
        let mut m = MeshData::default();
        build(&g, &mut m);
        let at = |strand: usize, point: usize| &m.vertices[strand * 6 + point * 2];
        let t = |v: &Vertex, d: Vec3| v.tangent[3].abs() - 2.0 + Vec3::from(v.normal).dot(d);
        let (middle, edge, tip) = (at(210, 1), at(10, 1), at(210, 2));
        assert!(t(edge, Vec3::NEG_X) > t(middle, Vec3::NEG_X) + 0.2);
        assert!(t(tip, Vec3::Y) > t(middle, Vec3::X) + 0.2);
        assert!(t(middle, Vec3::X) < 0.6, "{}", t(middle, Vec3::X));
        for v in &m.vertices {
            assert!(v.tangent[3].is_finite() && Vec3::from(v.normal).is_finite());
        }
        // The middle of the block is denser than its rim.
        assert!(
            middle.uv1[1] > edge.uv1[1],
            "{} vs {}",
            middle.uv1[1],
            edge.uv1[1]
        );
    }

    #[test]
    fn melanin_overrides_ride_in_the_uv() {
        let mut g = groom(vec![vec![[0.0, 0.0, 0.0], [0.0, 0.1, 0.0]]]);
        g.strands[0].melanin = Some(0.3);
        let mut m = MeshData::default();
        build(&g, &mut m);
        assert!((m.vertices[0].uv[0] - 2.3).abs() < 1e-6);
    }
}
