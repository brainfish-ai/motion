//! Signed distances of the analytic primitives, for clearance checks:
//! whether two parts' surfaces cross (a visible seam) or one only sits
//! inside or beside the other.

use glam::{Mat4, Vec2, Vec3};
use motion_sdk_spec::Geometry;

/// Signed distance to a primitive in its local space (negative inside), or
/// `None` for shapes without one here (meshes, text, terrain, ...).
pub fn distance(g: &Geometry) -> Option<Box<dyn Fn(Vec3) -> f32 + '_>> {
    fn cube(p: Vec3, h: Vec3) -> f32 {
        let q = p.abs() - h;
        q.max(Vec3::ZERO).length() + q.max_element().min(0.0)
    }
    Some(match g {
        Geometry::Sphere { radius, .. } => Box::new(move |p: Vec3| p.length() - radius),
        Geometry::Box { size } => Box::new(move |p| cube(p, Vec3::from(*size) * 0.5)),
        Geometry::RoundedBox { size, radius, .. } => {
            let h = Vec3::from(*size) * 0.5;
            let r = radius.clamp(0.0, h.min_element());
            Box::new(move |p| cube(p, h - Vec3::splat(r)) - r)
        }
        Geometry::Capsule { radius, length } => Box::new(move |p: Vec3| {
            let y = p.y.clamp(-length / 2.0, length / 2.0);
            (p - Vec3::new(0.0, y, 0.0)).length() - radius
        }),
        Geometry::Cylinder { radius, height, .. } => Box::new(move |p: Vec3| {
            let d = Vec2::new(
                Vec2::new(p.x, p.z).length() - radius,
                p.y.abs() - height / 2.0,
            );
            d.max(Vec2::ZERO).length() + d.max_element().min(0.0)
        }),
        _ => return None,
    })
}

/// Whether the surface of `a` (local box `bounds`) passes through `b`: part
/// of it inside `b` and part outside. `a_to_b` takes `a`'s local space to
/// `b`'s. A part wholly inside another, or apart from it, does not cross.
pub fn crosses(
    a: &dyn Fn(Vec3) -> f32,
    bounds: [Vec3; 2],
    b: &dyn Fn(Vec3) -> f32,
    a_to_b: Mat4,
) -> bool {
    const N: usize = 16;
    let [lo, hi] = bounds;
    let cell = (hi - lo) / (N - 1) as f32;
    let shell = cell.max_element() * 0.6;
    let (mut inside, mut outside) = (0, 0);
    for i in 0..N * N * N {
        let g = Vec3::new((i % N) as f32, (i / N % N) as f32, (i / (N * N)) as f32);
        let p = lo + cell * g;
        if a(p).abs() > shell {
            continue;
        }
        let q = a_to_b.transform_point3(p);
        let d = b(q);
        // Distances in `b`'s space, so only the sign is trusted under a
        // non-uniform scale; the margin keeps grazing contact out.
        if d < -0.5 * shell {
            inside += 1;
        } else if d > 0.5 * shell {
            outside += 1;
        }
    }
    inside >= 3 && outside >= 3
}

#[cfg(test)]
mod tests {
    use super::*;

    fn geo(v: serde_json::Value) -> Geometry {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn overlapping_spheres_cross_nested_and_apart_ones_do_not() {
        let s = geo(serde_json::json!({"sphere": {"radius": 0.1}}));
        let big = geo(serde_json::json!({"sphere": {"radius": 0.5}}));
        let (a, b) = (distance(&s).unwrap(), distance(&big).unwrap());
        let bounds = [Vec3::splat(-0.1), Vec3::splat(0.1)];
        let at = |x: f32| Mat4::from_translation(Vec3::new(x, 0.0, 0.0));
        assert!(crosses(&a, bounds, &b, at(0.5)), "half in");
        assert!(!crosses(&a, bounds, &b, at(0.1)), "wholly inside");
        assert!(!crosses(&a, bounds, &b, at(0.9)), "apart");
    }
}
