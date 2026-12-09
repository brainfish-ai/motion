//! Collision tests for `overlap` / `contact` state-machine triggers (the
//! `contact` feature).
//!
//! Nothing is simulated: each evaluated frame, the colliders of the two
//! trigger nodes are placed at that frame's world poses (keyframes, state
//! sets, path copies, baked physics) and tested against each other. Same
//! scene and frame times, same result.

use glam::{Mat4, Vec3};
use motion_sdk_spec::{BodyShape, Geometry, Instances, Scene};

use crate::eval::FrameState;
use crate::graph::{NodeIndex, SceneGraph};

/// One collider of a trigger side: a node's shape, or the shape every copy
/// of a path-instanced node carries.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Source {
    node: NodeIndex,
    shape: BodyShape,
    copies: bool,
}

/// A compiled `overlap` / `contact` test between two nodes and their
/// descendants.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Probe {
    a: Vec<Source>,
    b: Vec<Source>,
    /// Largest gap that still fires: 0 for `overlap` (strictly
    /// intersecting), the `distance` for `contact`.
    gap: f32,
    touching: bool,
}

/// The local collision shape of a node: `body.shape`, else its mesh's shape.
/// Path copies use `instances.path.collider`; other instance layouts and
/// geometry without a simple bound (models, terrain, text) have none.
fn sources(scene: &Scene, graph: &SceneGraph, root: NodeIndex, out: &mut Vec<Source>) {
    for i in 0..graph.len() as NodeIndex {
        let mut cur = Some(i);
        while let Some(c) = cur {
            if c == root {
                break;
            }
            cur = graph.parents[c as usize];
        }
        if cur.is_none() {
            continue;
        }
        let Some(node) = graph.node(scene, i) else {
            continue;
        };
        let mesh = node.mesh.as_ref();
        let (shape, copies) = match mesh.and_then(|m| m.instances.as_ref()) {
            Some(Instances::Path(p)) => (p.collider, true),
            Some(_) => (None, false),
            None => (
                node.body
                    .as_ref()
                    .and_then(|b| b.shape)
                    .or_else(|| mesh.and_then(|m| mesh_shape(&m.geometry))),
                false,
            ),
        };
        if let Some(shape) = shape {
            out.push(Source {
                node: i,
                shape,
                copies,
            });
        }
    }
}

fn mesh_shape(g: &Geometry) -> Option<BodyShape> {
    Some(match *g {
        Geometry::Sphere { radius, .. } | Geometry::Icosahedron { radius, .. } => {
            BodyShape::Sphere { radius }
        }
        Geometry::Box { size } | Geometry::RoundedBox { size, .. } => BodyShape::Box { size },
        Geometry::Capsule { radius, length } => BodyShape::Capsule { radius, length },
        Geometry::Cylinder { radius, height, .. } | Geometry::Cone { radius, height, .. } => {
            BodyShape::Box {
                size: [2.0 * radius, height, 2.0 * radius],
            }
        }
        Geometry::Plane { size } => BodyShape::Box {
            size: [size[0], size[1], 0.0],
        },
        Geometry::Torus { radius, tube } => {
            let d = 2.0 * (radius + tube);
            BodyShape::Box {
                size: [d, 2.0 * tube, d],
            }
        }
        _ => return None,
    })
}

impl Probe {
    /// Compile a trigger between `a` and `b`; `None` when either node is missing.
    pub(crate) fn new(
        scene: &Scene,
        graph: &SceneGraph,
        a: &str,
        b: &str,
        gap: f32,
        touching: bool,
    ) -> Option<Self> {
        let (ia, ib) = (graph.index_of(a)?, graph.index_of(b)?);
        let mut p = Probe {
            a: Vec::new(),
            b: Vec::new(),
            gap,
            touching,
        };
        sources(scene, graph, ia, &mut p.a);
        sources(scene, graph, ib, &mut p.b);
        Some(p)
    }

    /// Whether any visible collider of `a` meets any of `b` in `frame`.
    pub(crate) fn hit(&self, frame: &FrameState) -> bool {
        let mut hit = false;
        each(&self.a, frame, &mut |sa| {
            each(&self.b, frame, &mut |sb| {
                let g = gap(&sa, &sb);
                if g < self.gap || (self.touching && g <= self.gap) {
                    hit = true;
                }
                hit
            });
            hit
        });
        hit
    }
}

/// Call `f` with every placed collider of `srcs` until it returns true.
fn each(srcs: &[Source], frame: &FrameState, f: &mut dyn FnMut(Solid) -> bool) {
    for s in srcs {
        let n = s.node as usize;
        if !frame.world_visible.get(n).copied().unwrap_or(false) {
            continue;
        }
        let world = frame.world[n];
        if s.copies {
            for local in frame.path_instances(s.node).unwrap_or(&[]) {
                if f(Solid::place(&s.shape, world * *local)) {
                    return;
                }
            }
        } else if f(Solid::place(&s.shape, world)) {
            return;
        }
    }
}

/// A collider in world space.
#[derive(Debug, Clone, Copy)]
enum Solid {
    Sphere(Vec3, f32),
    /// Centre, unit axes, half extents along them.
    Box(Vec3, [Vec3; 3], Vec3),
    /// Segment ends and radius.
    Capsule(Vec3, Vec3, f32),
}

impl Solid {
    fn place(shape: &BodyShape, m: Mat4) -> Self {
        let c = m.w_axis.truncate();
        let axes = [
            m.x_axis.truncate(),
            m.y_axis.truncate(),
            m.z_axis.truncate(),
        ];
        let s = Vec3::new(axes[0].length(), axes[1].length(), axes[2].length());
        match *shape {
            BodyShape::Sphere { radius } => Solid::Sphere(c, radius * s.max_element()),
            BodyShape::Box { size } => Solid::Box(
                c,
                axes.map(|a| a.normalize_or_zero()),
                Vec3::from(size) * 0.5 * s,
            ),
            BodyShape::Capsule { radius, length } => {
                let h = axes[1] * (length * 0.5);
                Solid::Capsule(c - h, c + h, radius * s.x.max(s.z))
            }
        }
    }
}

/// Signed gap between two colliders: positive apart, negative intersecting.
/// Exact for sphere and capsule pairs and sphere/box; box/box uses the
/// separating-axis distance, a lower bound when apart (corners and edges
/// count as a little closer than they are); capsule/box samples the segment.
fn gap(a: &Solid, b: &Solid) -> f32 {
    use Solid::*;
    match (*a, *b) {
        (Sphere(p, r), Sphere(q, s)) => p.distance(q) - r - s,
        (Sphere(p, r), Box(c, ax, h)) | (Box(c, ax, h), Sphere(p, r)) => {
            box_point(c, &ax, h, p) - r
        }
        (Capsule(p0, p1, r), Sphere(q, s)) | (Sphere(q, s), Capsule(p0, p1, r)) => {
            closest_on_segment(p0, p1, q).distance(q) - r - s
        }
        (Capsule(p0, p1, r), Capsule(q0, q1, s)) => segment_distance(p0, p1, q0, q1) - r - s,
        (Capsule(p0, p1, r), Box(c, ax, h)) | (Box(c, ax, h), Capsule(p0, p1, r)) => {
            (0..=8)
                .map(|k| box_point(c, &ax, h, p0.lerp(p1, k as f32 / 8.0)))
                .fold(f32::INFINITY, f32::min)
                - r
        }
        (Box(c1, a1, h1), Box(c2, a2, h2)) => box_box(c1, &a1, h1, c2, &a2, h2),
    }
}

/// Signed distance from a point to a box (negative inside).
fn box_point(c: Vec3, ax: &[Vec3; 3], h: Vec3, p: Vec3) -> f32 {
    let d = p - c;
    let local = Vec3::new(d.dot(ax[0]), d.dot(ax[1]), d.dot(ax[2]));
    let q = local.abs() - h;
    q.max(Vec3::ZERO).length() + q.max_element().min(0.0)
}

fn closest_on_segment(a: Vec3, b: Vec3, p: Vec3) -> Vec3 {
    let ab = b - a;
    let l = ab.length_squared();
    if l <= f32::EPSILON {
        return a;
    }
    a + ab * ((p - a).dot(ab) / l).clamp(0.0, 1.0)
}

/// Closest distance between segments `p0p1` and `q0q1`.
fn segment_distance(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3) -> f32 {
    let (d1, d2, r) = (p1 - p0, q1 - q0, p0 - q0);
    let (a, e, f) = (d1.length_squared(), d2.length_squared(), d2.dot(r));
    let (s, t) = if a <= f32::EPSILON && e <= f32::EPSILON {
        (0.0, 0.0)
    } else if a <= f32::EPSILON {
        (0.0, (f / e).clamp(0.0, 1.0))
    } else {
        let c = d1.dot(r);
        if e <= f32::EPSILON {
            ((-c / a).clamp(0.0, 1.0), 0.0)
        } else {
            let b = d1.dot(d2);
            let den = a * e - b * b;
            let mut s = if den > f32::EPSILON {
                ((b * f - c * e) / den).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let mut t = (b * s + f) / e;
            if t < 0.0 {
                t = 0.0;
                s = (-c / a).clamp(0.0, 1.0);
            } else if t > 1.0 {
                t = 1.0;
                s = ((b - c) / a).clamp(0.0, 1.0);
            }
            (s, t)
        }
    };
    (p0 + d1 * s).distance(q0 + d2 * t)
}

/// Separating-axis gap between two boxes: the largest separation over the
/// 15 axes (negative: the smallest penetration when they intersect).
fn box_box(c1: Vec3, a1: &[Vec3; 3], h1: Vec3, c2: Vec3, a2: &[Vec3; 3], h2: Vec3) -> f32 {
    let d = c2 - c1;
    let mut best = f32::NEG_INFINITY;
    let mut test = |l: Vec3| {
        let len = l.length();
        if len < 1e-6 {
            return;
        }
        let l = l / len;
        let r1 = h1.x * a1[0].dot(l).abs() + h1.y * a1[1].dot(l).abs() + h1.z * a1[2].dot(l).abs();
        let r2 = h2.x * a2[0].dot(l).abs() + h2.y * a2[1].dot(l).abs() + h2.z * a2[2].dot(l).abs();
        best = best.max(d.dot(l).abs() - r1 - r2);
    };
    for (x, y) in a1.iter().zip(a2.iter()) {
        test(*x);
        test(*y);
    }
    for x in a1 {
        for y in a2 {
            test(x.cross(*y));
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unit() -> [Vec3; 3] {
        [Vec3::X, Vec3::Y, Vec3::Z]
    }

    #[test]
    fn sphere_pairs() {
        let a = Solid::Sphere(Vec3::ZERO, 1.0);
        assert!((gap(&a, &Solid::Sphere(Vec3::new(3.0, 0.0, 0.0), 1.0)) - 1.0).abs() < 1e-6);
        assert!(gap(&a, &Solid::Sphere(Vec3::new(1.5, 0.0, 0.0), 1.0)) < 0.0);
    }

    #[test]
    fn sphere_and_box() {
        let b = Solid::Box(Vec3::ZERO, unit(), Vec3::splat(1.0));
        let near = Solid::Sphere(Vec3::new(2.5, 0.0, 0.0), 1.0);
        assert!((gap(&near, &b) - 0.5).abs() < 1e-6);
        // Off the corner: the true distance, not the axis one.
        let corner = Solid::Sphere(Vec3::new(2.0, 2.0, 0.0), 1.0);
        assert!((gap(&b, &corner) - (2f32.sqrt() - 1.0)).abs() < 1e-5);
        assert!(gap(&Solid::Sphere(Vec3::ZERO, 0.1), &b) < -1.0);
    }

    #[test]
    fn rotated_boxes() {
        let a = Solid::Box(Vec3::ZERO, unit(), Vec3::splat(0.5));
        let rot = glam::Quat::from_rotation_y(std::f32::consts::FRAC_PI_4);
        let ax = [rot * Vec3::X, rot * Vec3::Y, rot * Vec3::Z];
        // A cube turned 45 degrees reaches 0.707 along x: centres 1.3 apart overlap, 1.3 + 0.2 do not.
        assert!(
            gap(
                &a,
                &Solid::Box(Vec3::new(1.15, 0.0, 0.0), ax, Vec3::splat(0.5))
            ) < 0.0
        );
        let g = gap(
            &a,
            &Solid::Box(Vec3::new(1.4, 0.0, 0.0), ax, Vec3::splat(0.5)),
        );
        assert!((g - (1.4 - 0.5 - 0.5f32 * 2f32.sqrt())).abs() < 1e-5, "{g}");
    }

    #[test]
    fn capsules() {
        let c = Solid::Capsule(Vec3::new(0.0, -1.0, 0.0), Vec3::new(0.0, 1.0, 0.0), 0.5);
        let d = Solid::Capsule(Vec3::new(2.0, -1.0, 0.0), Vec3::new(2.0, 1.0, 0.0), 0.5);
        assert!((gap(&c, &d) - 1.0).abs() < 1e-6);
        let crossing = Solid::Capsule(Vec3::new(-1.0, 0.0, 0.6), Vec3::new(1.0, 0.0, 0.6), 0.25);
        assert!(gap(&c, &crossing) < 0.0);
        let b = Solid::Box(Vec3::new(0.0, 2.0, 0.0), unit(), Vec3::splat(0.4));
        assert!((gap(&c, &b) - 0.1).abs() < 1e-5);
    }

    #[test]
    fn placed_with_scale_and_rotation() {
        let m = Mat4::from_scale_rotation_translation(
            Vec3::splat(2.0),
            glam::Quat::from_rotation_z(std::f32::consts::FRAC_PI_2),
            Vec3::new(5.0, 0.0, 0.0),
        );
        match Solid::place(
            &BodyShape::Capsule {
                radius: 0.5,
                length: 2.0,
            },
            m,
        ) {
            Solid::Capsule(p, q, r) => {
                // Local Y turned onto -X, doubled.
                assert!((p.distance(q) - 4.0).abs() < 1e-5 && (p.y - q.y).abs() < 1e-5);
                assert!((r - 1.0).abs() < 1e-6);
            }
            s => panic!("{s:?}"),
        }
        match Solid::place(&BodyShape::Sphere { radius: 1.0 }, m) {
            Solid::Sphere(c, r) => {
                assert!(c.distance(Vec3::new(5.0, 0.0, 0.0)) < 1e-6 && (r - 2.0).abs() < 1e-6)
            }
            s => panic!("{s:?}"),
        }
    }
}
