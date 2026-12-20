use bytemuck::{Pod, Zeroable};
use glam::{Vec3, Vec3A};

/// A ray segment: hits count for `tmin < t < tmax`. `dir` need not be unit
/// length; `t` is in units of `dir`. Same layout as the WGSL `Ray` (32 bytes).
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub struct Ray {
    pub origin: Vec3,
    pub tmin: f32,
    pub dir: Vec3,
    pub tmax: f32,
}

impl Ray {
    /// An unbounded ray starting at `origin`.
    pub fn new(origin: Vec3, dir: Vec3) -> Self {
        Self::segment(origin, dir, 0.0, f32::INFINITY)
    }

    pub fn segment(origin: Vec3, dir: Vec3, tmin: f32, tmax: f32) -> Self {
        Self {
            origin,
            tmin,
            dir,
            tmax,
        }
    }

    /// Straight down (-Y) from `point`, at most `max_drop` far.
    pub fn down(point: Vec3, max_drop: f32) -> Self {
        Self::segment(point, Vec3::NEG_Y, 0.0, max_drop)
    }

    pub fn at(&self, t: f32) -> Vec3 {
        self.origin + self.dir * t
    }
}

/// The closest hit of a ray: distance `t`, the input triangle index `prim`
/// and barycentrics `u`, `v` (of `v1` and `v2`). Same layout as the WGSL
/// `Hit` (16 bytes).
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub struct Hit {
    pub t: f32,
    pub prim: u32,
    pub u: f32,
    pub v: f32,
}

impl Hit {
    pub const MISS: Hit = Hit {
        t: f32::INFINITY,
        prim: u32::MAX,
        u: 0.0,
        v: 0.0,
    };

    pub fn is_hit(&self) -> bool {
        self.prim != u32::MAX
    }
}

impl Default for Hit {
    fn default() -> Self {
        Self::MISS
    }
}

/// Reciprocal direction that stays finite: axis-parallel rays get a huge
/// but finite slope so slab tests never produce `0 * inf = NaN`. The WGSL
/// traversal computes the same.
#[inline(always)]
pub(crate) fn safe_inv(d: Vec3A) -> Vec3A {
    const EPS: f32 = 1e-9;
    let f = |x: f32| {
        if x.abs() < EPS {
            1.0 / if x < 0.0 { -EPS } else { EPS }
        } else {
            1.0 / x
        }
    };
    Vec3A::new(f(d.x), f(d.y), f(d.z))
}

/// Slab test of a ray against a box, clipped to `[tmin, tmax]`.
#[inline(always)]
pub(crate) fn hits_box(min: Vec3A, max: Vec3A, o: Vec3A, inv: Vec3A, tmin: f32, tmax: f32) -> bool {
    let t0 = (min - o) * inv;
    let t1 = (max - o) * inv;
    let near = t0.min(t1).max_element().max(tmin);
    let far = t0.max(t1).min_element().min(tmax);
    near <= far
}

/// Möller-Trumbore against a triangle stored as `v0` and edges `e1 = v1 - v0`,
/// `e2 = v2 - v0`. Returns `(t, u, v)` for `tmin < t < tmax`.
#[inline(always)]
pub(crate) fn hit_triangle(
    o: Vec3A,
    d: Vec3A,
    v0: Vec3A,
    e1: Vec3A,
    e2: Vec3A,
    tmin: f32,
    tmax: f32,
) -> Option<(f32, f32, f32)> {
    let h = d.cross(e2);
    let a = e1.dot(h);
    if a == 0.0 {
        return None;
    }
    let f = 1.0 / a;
    let s = o - v0;
    let u = f * s.dot(h);
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let q = s.cross(e1);
    let v = f * d.dot(q);
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    let t = f * e2.dot(q);
    (t > tmin && t < tmax).then_some((t, u, v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn triangle_hit_and_barycentrics() {
        let v0 = Vec3A::ZERO;
        let e1 = Vec3A::X;
        let e2 = Vec3A::Y;
        let o = Vec3A::new(0.25, 0.5, 2.0);
        let (t, u, v) = hit_triangle(o, Vec3A::NEG_Z, v0, e1, e2, 0.0, 10.0).unwrap();
        assert!((t - 2.0).abs() < 1e-6);
        assert!((u - 0.25).abs() < 1e-6 && (v - 0.5).abs() < 1e-6);
        assert!(hit_triangle(o, Vec3A::NEG_Z, v0, e1, e2, 0.0, 1.5).is_none());
        assert!(hit_triangle(o, Vec3A::Z, v0, e1, e2, 0.0, 10.0).is_none());
    }

    #[test]
    fn axis_parallel_rays_do_not_poison_slab_tests() {
        let inv = safe_inv(Vec3A::new(0.0, -1.0, 0.0));
        assert!(inv.is_finite());
        let o = Vec3A::new(0.0, 5.0, 0.0);
        assert!(hits_box(Vec3A::splat(-1.0), Vec3A::ONE, o, inv, 0.0, 10.0));
        assert!(!hits_box(Vec3A::splat(-1.0), Vec3A::ONE, o, inv, 0.0, 3.0));
        let side = Vec3A::new(2.0, 5.0, 0.0);
        assert!(!hits_box(
            Vec3A::splat(-1.0),
            Vec3A::ONE,
            side,
            inv,
            0.0,
            10.0
        ));
    }
}
