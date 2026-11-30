//! Rigid bodies (the `physics` feature): simulated once, when the scene
//! compiles, at a fixed step from timeline time 0, and baked into poses the
//! evaluator plays back. Same scene, same motion, at any scrub position.
//!
//! Impulse-based: spheres and boxes, contacts against the floor and each
//! other (box contacts from corners and edge midpoints), friction, bounce,
//! and sleeping so resting piles stay still.

use glam::{Mat3, Mat4, Quat, Vec3};
use motion_sdk_spec::{BodyShape, BodyType, Geometry, Physics, Scene};

use crate::flood::{BakedFlood, Sim, Solid};
use crate::graph::{NodeIndex, SceneGraph};

/// Simulation steps per second, and how often poses are recorded.
const RATE: f64 = 120.0;
const RECORD_EVERY: usize = 2;
/// The longest stretch simulated (later times hold the last pose).
const MAX_SECONDS: f64 = 120.0;
const ITERATIONS: usize = 10;

/// Baked motion of every dynamic body.
#[derive(Debug, Clone, Default)]
pub struct Baked {
    /// Index into `bodies` per graph node.
    by_node: Vec<Option<u32>>,
    bodies: Vec<BakedBody>,
    floods: Vec<BakedFlood>,
}

#[derive(Debug, Clone)]
struct BakedBody {
    release: f64,
    scale: Vec3,
    /// Pose at each recorded step from release on.
    poses: Vec<(Vec3, Quat)>,
}

impl Baked {
    /// The body's world matrix at timeline time `t`, once released.
    pub fn pose(&self, node: NodeIndex, t: f64) -> Option<Mat4> {
        let b = &self.bodies[(*self.by_node.get(node as usize)?)? as usize];
        if t < b.release || b.poses.is_empty() {
            return None;
        }
        let f = (t - b.release) * RATE / RECORD_EVERY as f64;
        let i = (f.floor() as usize).min(b.poses.len() - 1);
        let j = (i + 1).min(b.poses.len() - 1);
        let u = (f - i as f64).clamp(0.0, 1.0) as f32;
        let (p0, q0) = b.poses[i];
        let (p1, q1) = b.poses[j];
        Some(Mat4::from_scale_rotation_translation(
            b.scale,
            q0.slerp(q1, u),
            p0.lerp(p1, u),
        ))
    }

    pub fn is_empty(&self) -> bool {
        self.bodies.is_empty() && self.floods.is_empty()
    }

    /// Every flood's surface at timeline time `t`, reusing `out`.
    pub fn floods_at(&self, t: f64, out: &mut Vec<crate::eval::FloodFrame>) {
        out.resize_with(self.floods.len(), Default::default);
        for (f, o) in self.floods.iter().zip(out.iter_mut()) {
            f.surface(t, RATE, o);
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum Shape {
    Sphere(f32),
    Box(Vec3),
}

#[derive(Debug, Clone)]
struct Rb {
    node: NodeIndex,
    kind: BodyType,
    shape: Shape,
    inv_mass: f32,
    inv_inertia: Vec3,
    bounce: f32,
    friction: f32,
    pos: Vec3,
    rot: Quat,
    vel: Vec3,
    ang: Vec3,
    released: bool,
    release: f64,
    launch: (Vec3, Vec3),
    scale: Vec3,
    still: f32,
    asleep: bool,
    buoyancy: f32,
    /// Water surface under it when last awake (NaN: none).
    water: f32,
    poses: Vec<(Vec3, Quat)>,
}

impl Rb {
    fn moving(&self) -> bool {
        self.kind == BodyType::Dynamic && self.released && !self.asleep
    }
    /// Takes impulses (an awake, released dynamic body).
    fn inv_m(&self) -> f32 {
        if self.moving() {
            self.inv_mass
        } else {
            0.0
        }
    }
    fn inv_i_world(&self) -> Mat3 {
        if !self.moving() {
            return Mat3::ZERO;
        }
        let r = Mat3::from_quat(self.rot);
        r * Mat3::from_diagonal(self.inv_inertia) * r.transpose()
    }
    fn vel_at(&self, p: Vec3) -> Vec3 {
        self.vel + self.ang.cross(p - self.pos)
    }
    /// Contact points to test against other shapes: a box's corners, edge
    /// midpoints and face centres.
    fn points(&self, out: &mut Vec<Vec3>) {
        out.clear();
        if let Shape::Box(h) = self.shape {
            for x in [-1.0f32, 0.0, 1.0] {
                for y in [-1.0f32, 0.0, 1.0] {
                    for z in [-1.0f32, 0.0, 1.0] {
                        let zeros = [x, y, z].iter().filter(|c| **c == 0.0).count();
                        if zeros <= 2 {
                            out.push(self.pos + self.rot * (h * Vec3::new(x, y, z)));
                        }
                    }
                }
            }
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct Contact {
    a: usize,
    /// `None` for the floor.
    b: Option<usize>,
    point: Vec3,
    /// From b toward a.
    normal: Vec3,
    depth: f32,
    bias: f32,
    jn: f32,
    jt: f32,
}

/// The collision shape and extent of a node's mesh, before scale.
fn auto_shape(scene: &Scene, id: &str) -> Shape {
    let Some(node) = scene.nodes.get(id) else {
        return Shape::Box(Vec3::splat(0.5));
    };
    if let Some(s) = node.body.as_ref().and_then(|b| b.shape) {
        return match s {
            BodyShape::Sphere { radius } => Shape::Sphere(radius.max(1e-3)),
            BodyShape::Box { size } => Shape::Box((Vec3::from(size) * 0.5).max(Vec3::splat(1e-3))),
        };
    }
    let half = |v: Vec3| Shape::Box((v * 0.5).max(Vec3::splat(1e-3)));
    match node.mesh.as_ref().map(|m| &m.geometry) {
        Some(Geometry::Sphere { radius, .. }) | Some(Geometry::Icosahedron { radius, .. }) => {
            Shape::Sphere(radius.max(1e-3))
        }
        Some(Geometry::Box { size }) | Some(Geometry::RoundedBox { size, .. }) => {
            half((*size).into())
        }
        Some(Geometry::Cylinder { radius, height, .. })
        | Some(Geometry::Cone { radius, height, .. }) => {
            half(Vec3::new(2.0 * radius, *height, 2.0 * radius))
        }
        Some(Geometry::Capsule { radius, length }) => {
            half(Vec3::new(2.0 * radius, length + 2.0 * radius, 2.0 * radius))
        }
        Some(Geometry::Plane { size }) => half(Vec3::new(size[0], size[1], 0.02)),
        Some(Geometry::Torus { radius, tube }) => half(Vec3::new(
            2.0 * (radius + tube),
            2.0 * tube,
            2.0 * (radius + tube),
        )),
        _ => half(Vec3::ONE),
    }
}

/// Simulate every body in `scene`. `world_at(t)` gives every node's world
/// matrix at timeline time `t` from its keyframes alone.
pub fn bake(
    scene: &Scene,
    graph: &SceneGraph,
    duration: f64,
    world_at: &mut dyn FnMut(f64) -> Vec<Mat4>,
) -> Baked {
    let phys: &Physics = &scene.physics;
    let mut rbs: Vec<Rb> = Vec::new();
    for (i, id) in graph.ids.iter().enumerate() {
        let Some(body) = scene.nodes.get(id).and_then(|n| n.body.as_ref()) else {
            continue;
        };
        rbs.push(Rb {
            node: i as NodeIndex,
            kind: body.body_type,
            shape: auto_shape(scene, id),
            inv_mass: 1.0 / body.mass.max(1e-4),
            inv_inertia: Vec3::ZERO,
            bounce: body.bounce.clamp(0.0, 1.0),
            friction: body.friction.max(0.0),
            pos: Vec3::ZERO,
            rot: Quat::IDENTITY,
            vel: Vec3::ZERO,
            ang: Vec3::ZERO,
            released: false,
            release: if body.body_type == BodyType::Dynamic {
                body.start.max(0.0)
            } else {
                f64::INFINITY
            },
            launch: (
                body.velocity.into(),
                Vec3::from(body.spin) * std::f32::consts::PI / 180.0,
            ),
            scale: Vec3::ONE,
            still: 0.0,
            asleep: false,
            buoyancy: body.buoyancy.max(0.0),
            water: f32::NAN,
            poses: Vec::new(),
        });
    }
    let mut baked = Baked {
        by_node: vec![None; graph.len()],
        bodies: Vec::new(),
        floods: Vec::new(),
    };
    let flooded = graph
        .ids
        .iter()
        .any(|id| scene.nodes.get(id).is_some_and(|n| n.flood.is_some()));
    if !flooded && !rbs.iter().any(|b| b.kind == BodyType::Dynamic) {
        return baked;
    }
    let dt = 1.0 / RATE;
    let steps = (duration.clamp(0.0, MAX_SECONDS) * RATE).ceil() as usize;
    let g = Vec3::from(phys.gravity);
    // Keyed poses are needed every step while anything follows keys
    // (kinematic bodies, or dynamic ones not yet released).
    let place = |rb: &mut Rb, w: &[Mat4]| {
        let m = w.get(rb.node as usize).copied().unwrap_or_default();
        let (s, r, t) = m.to_scale_rotation_translation();
        let (prev_p, prev_r) = (rb.pos, rb.rot);
        rb.scale = s;
        rb.pos = t;
        rb.rot = r;
        (prev_p, prev_r)
    };
    let mut w = world_at(0.0);
    for rb in &mut rbs {
        place(rb, &w);
        let (s, shape) = (rb.scale.abs(), rb.shape);
        rb.shape = match shape {
            Shape::Sphere(r) => Shape::Sphere(r * s.max_element()),
            Shape::Box(h) => Shape::Box(h * s),
        };
        let m = 1.0 / rb.inv_mass;
        let i = match rb.shape {
            Shape::Sphere(r) => Vec3::splat(0.4 * m * r * r),
            Shape::Box(h) => {
                let d = h * 2.0;
                Vec3::new(
                    d.y * d.y + d.z * d.z,
                    d.x * d.x + d.z * d.z,
                    d.x * d.x + d.y * d.y,
                ) * (m / 12.0)
            }
        };
        rb.inv_inertia = Vec3::ONE / i.max(Vec3::splat(1e-6));
    }
    // Static bodies hold water back.
    let solids: Vec<Solid> = rbs
        .iter()
        .filter(|b| b.kind == BodyType::Static)
        .map(|b| match b.shape {
            Shape::Sphere(radius) => Solid::Sphere { pos: b.pos, radius },
            Shape::Box(half) => Solid::Box {
                pos: b.pos,
                rot: b.rot,
                half,
            },
        })
        .collect();
    let mut sims: Vec<Sim> = graph
        .ids
        .iter()
        .enumerate()
        .filter_map(|(i, id)| {
            let f = scene.nodes.get(id)?.flood.as_ref()?;
            Some(Sim::new(scene, graph, i as NodeIndex, f, &w, &solids))
        })
        .collect();
    let mut contacts: Vec<Contact> = Vec::new();
    let mut pts: Vec<Vec3> = Vec::new();
    for step in 0..=steps {
        let t = step as f64 * dt;
        let keyed = rbs
            .iter()
            .any(|b| !b.released && (b.kind == BodyType::Kinematic || b.release < f64::INFINITY));
        if keyed && step > 0 {
            w = world_at(t);
        }
        for rb in &mut rbs {
            if rb.released || rb.kind == BodyType::Static {
                continue;
            }
            let (pp, pr) = place(rb, &w);
            if step > 0 {
                rb.vel = (rb.pos - pp) / dt as f32;
                let dq = rb.rot * pr.inverse();
                let (axis, angle) = dq.to_axis_angle();
                let angle = if angle > std::f32::consts::PI {
                    angle - std::f32::consts::TAU
                } else {
                    angle
                };
                rb.ang = axis * angle / dt as f32;
            }
            if rb.kind == BodyType::Dynamic && t + 1e-9 >= rb.release {
                rb.released = true;
                rb.vel += rb.launch.0;
                rb.ang += rb.launch.1;
            }
        }
        if step % RECORD_EVERY == 0 {
            for rb in rbs.iter_mut().filter(|b| b.released) {
                rb.poses.push((rb.pos, rb.rot));
            }
        }
        if step % crate::flood::RECORD_EVERY == 0 {
            for sim in &mut sims {
                sim.record();
            }
        }
        if step == steps {
            break;
        }
        // Gravity, then contacts.
        for rb in rbs.iter_mut().filter(|b| b.moving()) {
            rb.vel += g * dt as f32;
        }
        if !sims.is_empty() {
            float(&mut rbs, &sims, g, dt as f32);
        }
        contacts.clear();
        collide(&rbs, phys, &mut contacts, &mut pts);
        solve(&mut rbs, phys, &mut contacts, dt as f32);
        for rb in rbs.iter_mut().filter(|b| b.moving()) {
            rb.vel *= 0.999;
            rb.ang *= 0.995;
            rb.pos += rb.vel * dt as f32;
            let w4 = Quat::from_xyzw(rb.ang.x, rb.ang.y, rb.ang.z, 0.0);
            rb.rot = (rb.rot + w4 * rb.rot * (0.5 * dt as f32)).normalize();
            // Sleep after half a second nearly still.
            if rb.vel.length_squared() < 0.0025 && rb.ang.length_squared() < 0.0025 {
                rb.still += dt as f32;
                if rb.still > 0.5 {
                    rb.asleep = true;
                    rb.vel = Vec3::ZERO;
                    rb.ang = Vec3::ZERO;
                }
            } else {
                rb.still = 0.0;
            }
        }
        for sim in &mut sims {
            sim.step(t, dt as f32);
        }
    }
    baked.floods = sims.into_iter().map(Sim::finish).collect();
    for rb in rbs {
        if rb.kind == BodyType::Dynamic && rb.release < f64::INFINITY {
            baked.by_node[rb.node as usize] = Some(baked.bodies.len() as u32);
            // Poses are recorded on even steps from the release step on.
            let first = (rb.release * RATE).ceil() as usize;
            let skip = first % RECORD_EVERY;
            let release = (first + (RECORD_EVERY - skip) % RECORD_EVERY) as f64 / RATE;
            baked.bodies.push(BakedBody {
                release,
                scale: rb.scale,
                poses: rb.poses,
            });
        }
    }
    baked
}

/// Water drag on a submerged body, per second.
const DRAG: f32 = 2.5;

/// Buoyancy and drag from the floods on released dynamic bodies. Each box
/// floats as eight sub-boxes so it rights itself and tilts with the waves.
fn float(rbs: &mut [Rb], sims: &[Sim], g: Vec3, dt: f32) {
    let weight = g.length();
    let up = if weight > 0.0 { -g / weight } else { Vec3::Y };
    let water_at = |x: f32, z: f32| sims.iter().find_map(|s| s.water_at(x, z));
    for rb in rbs.iter_mut() {
        if rb.kind != BodyType::Dynamic || !rb.released {
            continue;
        }
        let here = water_at(rb.pos.x, rb.pos.z);
        if rb.asleep {
            // Wake when the water under it rises, falls or flows.
            let wake = match (here, rb.water.is_nan()) {
                (Some((h, v)), false) => (h - rb.water).abs() > 0.02 || v.length() > 0.15,
                (Some((h, v)), true) => {
                    let (lo, _) = aabb(rb);
                    h > lo.y || v.length() > 0.15
                }
                (None, false) => true,
                (None, true) => false,
            };
            if !wake {
                continue;
            }
            rb.asleep = false;
            rb.still = 0.0;
        }
        rb.water = here.map_or(f32::NAN, |(h, _)| h);
        let m = 1.0 / rb.inv_mass;
        let rm = Mat3::from_quat(rb.rot);
        let mut parts = [(Vec3::ZERO, 0.0f32); 8];
        let count = match rb.shape {
            Shape::Sphere(r) => {
                parts[0] = (rb.pos, r);
                1
            }
            Shape::Box(h) => {
                let q = h * 0.5;
                let e = Vec3::new(
                    rm.row(0).abs().dot(q),
                    rm.row(1).abs().dot(q),
                    rm.row(2).abs().dot(q),
                );
                for (k, p) in parts.iter_mut().enumerate() {
                    let s = Vec3::new(
                        if k & 1 == 0 { -1.0 } else { 1.0 },
                        if k & 2 == 0 { -1.0 } else { 1.0 },
                        if k & 4 == 0 { -1.0 } else { 1.0 },
                    );
                    *p = (rb.pos + rm * (q * s), e.dot(up.abs()));
                }
                8
            }
        };
        let share = 1.0 / count as f32;
        let inv_i = rb.inv_i_world();
        let mut wet = 0.0;
        for &(c, e) in &parts[..count] {
            let Some((h, flow)) = water_at(c.x, c.z) else {
                continue;
            };
            let under = ((h - (c.dot(up) - e)) / (2.0 * e.max(1e-3))).clamp(0.0, 1.0);
            if under <= 0.0 {
                continue;
            }
            wet += under * share;
            let lift = up * (rb.buoyancy * 2.0 * m * weight * share * under);
            let drag = (flow - rb.vel_at(c)) * (DRAG * m * share * under);
            let j = (lift + drag) * dt;
            rb.vel += j * rb.inv_mass;
            rb.ang += inv_i * (c - rb.pos).cross(j);
        }
        rb.ang *= 1.0 - (2.0 * wet * dt).min(0.5);
    }
}

fn aabb(rb: &Rb) -> (Vec3, Vec3) {
    let e = match rb.shape {
        Shape::Sphere(r) => Vec3::splat(r),
        Shape::Box(h) => {
            let m = Mat3::from_quat(rb.rot);
            Vec3::new(
                m.row(0).abs().dot(h),
                m.row(1).abs().dot(h),
                m.row(2).abs().dot(h),
            )
        }
    };
    (rb.pos - e, rb.pos + e)
}

/// Point `p` inside box `b`: the depth and outward normal of the nearest face.
fn inside_box(b: &Rb, h: Vec3, p: Vec3) -> Option<(f32, Vec3)> {
    let q = b.rot.inverse() * (p - b.pos);
    let d = h - q.abs();
    if d.min_element() <= 0.0 {
        return None;
    }
    let (axis, depth) = if d.x <= d.y && d.x <= d.z {
        (Vec3::X * q.x.signum(), d.x)
    } else if d.y <= d.z {
        (Vec3::Y * q.y.signum(), d.y)
    } else {
        (Vec3::Z * q.z.signum(), d.z)
    };
    Some((depth, b.rot * axis))
}

fn collide(rbs: &[Rb], phys: &Physics, out: &mut Vec<Contact>, pts: &mut Vec<Vec3>) {
    let mut push = |a: usize, b: Option<usize>, point: Vec3, normal: Vec3, depth: f32| {
        out.push(Contact {
            a,
            b,
            point,
            normal,
            depth,
            bias: 0.0,
            jn: 0.0,
            jt: 0.0,
        });
    };
    let boxes: Vec<(Vec3, Vec3)> = rbs.iter().map(aabb).collect();
    for (i, a) in rbs.iter().enumerate() {
        if a.kind != BodyType::Dynamic || !a.released {
            continue;
        }
        if let Some(y) = phys.ground {
            match a.shape {
                Shape::Sphere(r) => {
                    let d = y - (a.pos.y - r);
                    if d > 0.0 {
                        push(i, None, a.pos - Vec3::Y * r, Vec3::Y, d);
                    }
                }
                Shape::Box(_) if boxes[i].0.y < y => {
                    a.points(pts);
                    for p in pts.iter().filter(|p| p.y < y) {
                        push(i, None, *p, Vec3::Y, y - p.y);
                    }
                }
                Shape::Box(_) => {}
            }
        }
        for (j, b) in rbs.iter().enumerate() {
            // Each pair once: dynamic pairs from the lower index.
            if j == i || (b.kind == BodyType::Dynamic && b.released && j < i) {
                continue;
            }
            let (la, ha) = boxes[i];
            let (lb, hb) = boxes[j];
            if la.cmpgt(hb).any() || lb.cmpgt(ha).any() {
                continue;
            }
            match (a.shape, b.shape) {
                (Shape::Sphere(ra), Shape::Sphere(rb_)) => {
                    let d = a.pos - b.pos;
                    let l = d.length();
                    if l < ra + rb_ && l > 1e-6 {
                        let n = d / l;
                        push(i, Some(j), a.pos - n * ra, n, ra + rb_ - l);
                    }
                }
                (Shape::Sphere(r), Shape::Box(h)) | (Shape::Box(h), Shape::Sphere(r)) => {
                    let (s, bx, si, bi) = if matches!(a.shape, Shape::Sphere(_)) {
                        (a, b, i, j)
                    } else {
                        (b, a, j, i)
                    };
                    let q = bx.rot.inverse() * (s.pos - bx.pos);
                    let c = q.clamp(-h, h);
                    let (n, depth, point) = if q == c {
                        // Centre inside the box: out through the nearest face.
                        match inside_box(bx, h, s.pos) {
                            Some((d, n)) => (n, d + r, s.pos - n * r),
                            None => continue,
                        }
                    } else {
                        let d = q - c;
                        let l = d.length();
                        if l >= r {
                            continue;
                        }
                        let n = bx.rot * (d / l);
                        (n, r - l, bx.pos + bx.rot * c)
                    };
                    // Normal points from the box to the sphere; flip if the
                    // box is `a`.
                    if si == i {
                        push(si, Some(bi), point, n, depth);
                    } else {
                        push(i, Some(j), point, -n, depth);
                    }
                }
                (Shape::Box(ha), Shape::Box(hb)) => {
                    // Separating axes: the six face normals. Contact along the
                    // one with the least overlap (pointing from b to a).
                    let (ra, rbm) = (Mat3::from_quat(a.rot), Mat3::from_quat(b.rot));
                    let d = a.pos - b.pos;
                    let reach = |m: &Mat3, h: Vec3, n: Vec3| {
                        m.x_axis.dot(n).abs() * h.x
                            + m.y_axis.dot(n).abs() * h.y
                            + m.z_axis.dot(n).abs() * h.z
                    };
                    let mut best: Option<(f32, Vec3)> = None;
                    for n in [
                        ra.x_axis, ra.y_axis, ra.z_axis, rbm.x_axis, rbm.y_axis, rbm.z_axis,
                    ] {
                        let overlap = reach(&ra, ha, n) + reach(&rbm, hb, n) - d.dot(n).abs();
                        if overlap <= 0.0 {
                            best = None;
                            break;
                        }
                        if best.is_none_or(|(o, _)| overlap < o) {
                            best = Some((overlap, if d.dot(n) < 0.0 { -n } else { n }));
                        }
                    }
                    let Some((_, n)) = best else {
                        continue;
                    };
                    // a's points past b's face, inside b's footprint; and b's
                    // points past a's face, inside a's footprint.
                    for (from, onto, h_onto, dir) in [(a, b, hb, n), (b, a, ha, -n)] {
                        from.points(pts);
                        let face =
                            onto.pos.dot(dir) + reach(&Mat3::from_quat(onto.rot), h_onto, dir);
                        let inv = onto.rot.inverse();
                        let local_n = (inv * dir).abs();
                        for p in pts.iter() {
                            let depth = face - p.dot(dir);
                            if depth <= 0.0 {
                                continue;
                            }
                            let q = (inv * (*p - onto.pos)).abs();
                            let within =
                                (0..3).all(|k| local_n[k] > 0.7 || q[k] <= h_onto[k] * 1.02 + 1e-3);
                            if within {
                                push(i, Some(j), *p, n, depth);
                            }
                        }
                    }
                }
            }
        }
    }
}

fn solve(rbs: &mut [Rb], phys: &Physics, cs: &mut [Contact], dt: f32) {
    let floor = (
        phys.ground_bounce.clamp(0.0, 1.0),
        phys.ground_friction.max(0.0),
    );
    // Wake sleepers hit by something moving, then everything resting on
    // them in turn (a whole pile wakes together, or the woken body would be
    // wedged between immovable sleepers).
    let mut woke: Vec<bool> = vec![false; rbs.len()];
    loop {
        let mut changed = false;
        for c in cs.iter() {
            let Some(b) = c.b else { continue };
            for (x, y) in [(c.a, b), (b, c.a)] {
                let (wx, wy) = (&rbs[x], &rbs[y]);
                let active = wx.moving() && (woke[x] || wx.vel.length_squared() > 0.04);
                if active && wy.asleep {
                    let rel = wx.vel_at(c.point) - wy.vel_at(c.point);
                    if woke[x] || rel.length_squared() > 0.04 {
                        rbs[y].asleep = false;
                        rbs[y].still = 0.0;
                        woke[y] = true;
                        changed = true;
                    }
                }
            }
        }
        if !changed {
            break;
        }
    }
    for c in cs.iter_mut() {
        let a = &rbs[c.a];
        let (vb, e) = match c.b {
            // The bouncier surface wins (a rubber ball bounces on stone).
            Some(b) => (rbs[b].vel_at(c.point), a.bounce.max(rbs[b].bounce)),
            None => (Vec3::ZERO, a.bounce.max(floor.0)),
        };
        let vn = (a.vel_at(c.point) - vb).dot(c.normal);
        let restitution = if vn < -1.0 { -e * vn } else { 0.0 };
        c.bias = restitution.max(0.2 / dt * (c.depth - 0.005).max(0.0));
    }
    for _ in 0..ITERATIONS {
        for c in cs.iter_mut() {
            let (ia, ib) = (c.a, c.b);
            let a = &rbs[ia];
            let ra = c.point - a.pos;
            let (mb, ib_w, rb_, vb, fr) = match ib {
                Some(b) => {
                    let b = &rbs[b];
                    (
                        b.inv_m(),
                        b.inv_i_world(),
                        c.point - b.pos,
                        b.vel_at(c.point),
                        (a.friction * b.friction).sqrt(),
                    )
                }
                None => (
                    0.0,
                    Mat3::ZERO,
                    Vec3::ZERO,
                    Vec3::ZERO,
                    (a.friction * floor.1).sqrt(),
                ),
            };
            let (ma, ia_w) = (a.inv_m(), a.inv_i_world());
            if ma + mb == 0.0 {
                continue;
            }
            let k = |n: Vec3| {
                ma + mb
                    + n.dot((ia_w * ra.cross(n)).cross(ra))
                    + n.dot((ib_w * rb_.cross(n)).cross(rb_))
            };
            let rel = a.vel_at(c.point) - vb;
            let vn = rel.dot(c.normal);
            let j = (-(vn) + c.bias) / k(c.normal).max(1e-9);
            let old = c.jn;
            c.jn = (old + j).max(0.0);
            let jn = c.jn - old;
            // Friction along the sliding direction, within the cone.
            let vt = rel - c.normal * vn;
            let (tangent, jt) = if vt.length_squared() > 1e-10 {
                let t = vt.normalize();
                let jt = -vt.length() / k(t).max(1e-9);
                let old = c.jt;
                c.jt = (old + jt).clamp(-fr * c.jn, fr * c.jn);
                (t, c.jt - old)
            } else {
                (Vec3::ZERO, 0.0)
            };
            let imp = c.normal * jn + tangent * jt;
            let a = &mut rbs[ia];
            a.vel += imp * ma;
            a.ang += ia_w * ra.cross(imp);
            if let Some(b) = ib {
                let b = &mut rbs[b];
                b.vel -= imp * mb;
                b.ang -= ib_w * rb_.cross(imp);
            }
        }
    }
}
