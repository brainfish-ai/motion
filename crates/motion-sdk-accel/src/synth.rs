//! Deterministic triangle scenes and ray sets for tests and benchmarks:
//! a rolling terrain with scattered spheres, hashed from a seed, no clock.

use glam::Vec3;

use crate::Ray;

/// A small counter-based generator (PCG output hash): same seed, same
/// numbers on every target.
pub struct Rng(u32);

impl Rng {
    pub fn new(seed: u32) -> Self {
        Self(seed.wrapping_mul(0x9E37_79B9) ^ 0x85EB_CA6B)
    }

    pub fn next_u32(&mut self) -> u32 {
        let state = self.0;
        self.0 = state.wrapping_mul(747_796_405).wrapping_add(2_891_336_453);
        let word = ((state >> ((state >> 28) + 4)) ^ state).wrapping_mul(277_803_737);
        (word >> 22) ^ word
    }

    /// Uniform in `[0, 1)`.
    pub fn f32(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 * (1.0 / (1u32 << 24) as f32)
    }

    pub fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.f32()
    }

    /// Uniform on the unit sphere.
    pub fn dir(&mut self) -> Vec3 {
        let z = self.range(-1.0, 1.0);
        let a = self.range(0.0, std::f32::consts::TAU);
        let r = (1.0 - z * z).max(0.0).sqrt();
        Vec3::new(r * a.cos(), z, r * a.sin())
    }
}

fn height(x: f32, z: f32) -> f32 {
    (x * 0.11).sin() * 2.5 + (z * 0.07).cos() * 3.0 + (x * 0.37 + z * 0.23).sin() * 0.6
}

/// Exactly `count` triangles: about 60% a terrain heightfield over
/// `[-50, 50]` in x and z, the rest UV spheres resting on it.
pub fn scene(count: usize, seed: u32) -> Vec<[Vec3; 3]> {
    let mut rng = Rng::new(seed);
    let mut out = Vec::with_capacity(count + 1024);

    let cells = ((count as f32 * 0.3).sqrt() as usize).max(1);
    let step = 100.0 / cells as f32;
    let p = |i: usize, j: usize| {
        let (x, z) = (-50.0 + i as f32 * step, -50.0 + j as f32 * step);
        Vec3::new(x, height(x, z), z)
    };
    'terrain: for j in 0..cells {
        for i in 0..cells {
            for t in [
                [p(i, j), p(i, j + 1), p(i + 1, j)],
                [p(i + 1, j), p(i, j + 1), p(i + 1, j + 1)],
            ] {
                if out.len() == count {
                    break 'terrain;
                }
                out.push(t);
            }
        }
    }

    let remaining = count - out.len();
    let spheres = (remaining / 2000).clamp(1, 96);
    let per = remaining.div_ceil(spheres);
    let seg = ((per as f32 / 2.0).sqrt() as usize).max(3);
    let (stacks, slices) = (seg, seg);
    'spheres: loop {
        let r = rng.range(0.5, 4.0);
        let (x, z) = (rng.range(-45.0, 45.0), rng.range(-45.0, 45.0));
        let c = Vec3::new(x, height(x, z) + r * 0.8, z);
        let v = |s: usize, k: usize| {
            let theta = std::f32::consts::PI * s as f32 / stacks as f32;
            let phi = std::f32::consts::TAU * k as f32 / slices as f32;
            c + r * Vec3::new(
                theta.sin() * phi.cos(),
                theta.cos(),
                theta.sin() * phi.sin(),
            )
        };
        for s in 0..stacks {
            for k in 0..slices {
                for t in [
                    [v(s, k), v(s + 1, k), v(s, k + 1)],
                    [v(s, k + 1), v(s + 1, k), v(s + 1, k + 1)],
                ] {
                    if out.len() == count {
                        break 'spheres;
                    }
                    out.push(t);
                }
            }
        }
    }
    out
}

/// Bounds of all corners.
pub fn bounds(tris: &[[Vec3; 3]]) -> (Vec3, Vec3) {
    tris.iter().flatten().fold(
        (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY)),
        |(lo, hi), &v| (lo.min(v), hi.max(v)),
    )
}

/// Coherent primary rays: a `w` x `h` pinhole camera above one corner of
/// the scene looking at its centre.
pub fn camera_rays(tris: &[[Vec3; 3]], w: u32, h: u32) -> Vec<Ray> {
    let (lo, hi) = bounds(tris);
    let center = (lo + hi) * 0.5;
    let size = (hi - lo).length().max(1e-3);
    let eye = center + Vec3::new(-0.45, 0.35, 0.55) * size;
    let fwd = (center - eye).normalize();
    let right = fwd.cross(Vec3::Y).normalize();
    let up = right.cross(fwd);
    let tan = (50f32.to_radians() * 0.5).tan();
    let aspect = w as f32 / h as f32;
    let mut rays = Vec::with_capacity((w * h) as usize);
    for y in 0..h {
        for x in 0..w {
            let sx = ((x as f32 + 0.5) / w as f32 * 2.0 - 1.0) * tan * aspect;
            let sy = (1.0 - (y as f32 + 0.5) / h as f32 * 2.0) * tan;
            rays.push(Ray::new(eye, (fwd + right * sx + up * sy).normalize()));
        }
    }
    rays
}

/// Incoherent rays: origins anywhere in the (slightly grown) bounds,
/// directions uniform on the sphere.
pub fn random_rays(tris: &[[Vec3; 3]], count: usize, seed: u32) -> Vec<Ray> {
    let (lo, hi) = bounds(tris);
    let pad = (hi - lo) * 0.05;
    let (lo, hi) = (lo - pad, hi + pad);
    let mut rng = Rng::new(seed ^ 0x5EED);
    (0..count)
        .map(|_| {
            let o = Vec3::new(
                rng.range(lo.x, hi.x),
                rng.range(lo.y, hi.y),
                rng.range(lo.z, hi.z),
            );
            Ray::new(o, rng.dir())
        })
        .collect()
}

/// Shadow rays towards a low sun from the points where `primary` hit:
/// occlusion queries, bounded segments starting just off the surface.
pub fn shadow_rays(primary: &[Ray], hits: &[crate::Hit]) -> Vec<Ray> {
    let sun = Vec3::new(0.4, 0.5, 0.3).normalize();
    primary
        .iter()
        .zip(hits)
        .filter(|(_, h)| h.is_hit())
        .map(|(r, h)| Ray::segment(r.at(h.t * 0.9999), sun, 1e-3, 1e4))
        .collect()
}

/// Points above the scene to drop support rays from, and the drop length
/// that reaches below its floor.
pub fn support_points(tris: &[[Vec3; 3]], count: usize, seed: u32) -> (Vec<Vec3>, f32) {
    let (lo, hi) = bounds(tris);
    let mut rng = Rng::new(seed ^ 0xD0_0D);
    let top = hi.y + 1.0;
    let points = (0..count)
        .map(|_| Vec3::new(rng.range(lo.x, hi.x), top, rng.range(lo.z, hi.z)))
        .collect();
    (points, top - lo.y + 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scenes_have_the_exact_count_and_are_deterministic() {
        for n in [1, 7, 1000, 12_345] {
            assert_eq!(scene(n, 3).len(), n);
        }
        assert_eq!(scene(5000, 9), scene(5000, 9));
        assert_ne!(scene(5000, 9), scene(5000, 10));
    }
}
