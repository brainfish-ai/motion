//! The live world: bodies, fixed-step integration, contacts, raycasts and
//! flight prediction.
//!
//! Dynamic bodies are spheres and boxes. Planes, capsules and nets are
//! colliders: static, or kinematic (moved by the host, pushing dynamic bodies
//! with their velocity), and so are boxes that are not dynamic. Flat planes and
//! nets are swept, so a fast ball cannot pass through them between steps.
//! Dynamic boxes are solved after the spheres (see [`crate::rigid`]); a world
//! without one runs the sphere path alone.

use crate::aero::{self, Drag, Lift};
use crate::impact::{self, Material};
use crate::math::{within, Quat, V3};
use crate::rigid::{self, is_box, Cached, Rest};

/// Stable handle to a body.
pub type BodyId = u32;

/// A collider or ball shape.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Shape {
    Sphere {
        radius: f64,
    },
    /// Points with `dot(normal, p) < offset` are inside.
    Plane {
        normal: V3,
        offset: f64,
    },
    /// Half extents, oriented by the body's rotation.
    Box {
        half: V3,
    },
    /// A segment along the body's +Y with a radius.
    Capsule {
        radius: f64,
        half_height: f64,
    },
    /// A tennis net across the body's local X at local z = 0, its top sagging
    /// from `post_height` at `half_width` to `center_height` in the middle.
    Net {
        half_width: f64,
        center_height: f64,
        post_height: f64,
    },
}

/// How a body moves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Static,
    /// Moved by the host; collides with dynamic bodies using its velocity.
    Kinematic,
    Dynamic,
}

/// Everything that describes a body.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Body {
    pub shape: Shape,
    pub kind: Kind,
    pub position: V3,
    pub rotation: Quat,
    pub velocity: V3,
    pub spin: V3,
    pub mass: f64,
    /// Moment of inertia as a multiple of `mass * radius^2`.
    pub inertia_factor: f64,
    pub material: Material,
    pub drag: Drag,
    pub lift: Lift,
    /// Fraction of spin lost per second to the air.
    pub spin_decay: f64,
    /// Disabled bodies neither move nor collide.
    pub enabled: bool,
}

impl Default for Body {
    fn default() -> Self {
        Body {
            shape: Shape::Sphere { radius: 0.5 },
            kind: Kind::Static,
            position: V3::ZERO,
            rotation: Quat::IDENTITY,
            velocity: V3::ZERO,
            spin: V3::ZERO,
            mass: 1.0,
            inertia_factor: 0.4,
            material: Material::default(),
            drag: Drag::None,
            lift: Lift::None,
            spin_decay: 0.0,
            enabled: true,
        }
    }
}

impl Body {
    fn radius(&self) -> f64 {
        match self.shape {
            Shape::Sphere { radius } | Shape::Capsule { radius, .. } => radius,
            _ => 0.0,
        }
    }
}

/// What a dynamic body hit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Surface {
    Plane = 0,
    Box = 1,
    Capsule = 2,
    Sphere = 3,
    Net = 4,
    NetCord = 5,
}

/// One impact, reported by [`World::take_contacts`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Contact {
    /// Seconds of simulated time.
    pub time: f64,
    pub body: BodyId,
    pub other: BodyId,
    pub surface: Surface,
    pub point: V3,
    pub normal: V3,
    /// Approach speed, m/s.
    pub speed: f64,
    /// Velocity and spin after the impact.
    pub velocity: V3,
    pub spin: V3,
}

/// The nearest thing a ray hits.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RayHit {
    pub body: BodyId,
    pub distance: f64,
    pub point: V3,
    pub normal: V3,
}

/// A body's predicted path.
#[derive(Debug, Clone, Default)]
pub struct Prediction {
    /// `(time, position, velocity, spin)` from the start, in order.
    pub samples: Vec<(f64, V3, V3, V3)>,
    pub contacts: Vec<Contact>,
}

/// World-wide settings.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Config {
    pub gravity: V3,
    /// kg/m^3; 1.204 for air at 20 degrees C at sea level.
    pub air_density: f64,
    pub wind: V3,
    /// Fixed tick length in seconds.
    pub step: f64,
    /// Most ticks one `step` call will run, so a stalled frame cannot spiral.
    pub max_substeps: u32,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            gravity: V3::new(0.0, -9.81, 0.0),
            air_density: 1.204,
            wind: V3::ZERO,
            step: 1.0 / 240.0,
            max_substeps: 60,
        }
    }
}

const MAX_CONTACTS: usize = 256;
/// Restitution and friction of the net's band and mesh.
const NET_BODY: Material = Material {
    restitution: 0.08,
    restitution_falloff: 0.0,
    friction: 0.9,
    tangential_restitution: 0.0,
};
/// The cord is a taut wire: a ball clipping it is deflected and keeps going.
const NET_CORD: Material = Material {
    restitution: 0.25,
    restitution_falloff: 0.0,
    friction: 0.25,
    tangential_restitution: 0.0,
};

/// A deterministic physics world.
#[derive(Debug, Clone, Default)]
pub struct World {
    pub config: Config,
    pub(crate) bodies: Vec<Option<Body>>,
    pub(crate) previous: Vec<V3>,
    pub(crate) contacts: Vec<Contact>,
    pub(crate) rest: Vec<Rest>,
    pub(crate) cache: Vec<Cached>,
    accumulator: f64,
    ticks: u64,
}

impl World {
    pub fn new(config: Config) -> Self {
        World {
            config,
            ..World::default()
        }
    }

    /// Simulated seconds.
    pub fn time(&self) -> f64 {
        self.ticks as f64 * self.config.step
    }

    pub fn ticks(&self) -> u64 {
        self.ticks
    }

    /// Add a body. Only spheres and boxes can be dynamic; other dynamic
    /// shapes become kinematic.
    pub fn add(&mut self, mut body: Body) -> BodyId {
        if body.kind == Kind::Dynamic
            && !matches!(body.shape, Shape::Sphere { .. } | Shape::Box { .. })
        {
            body.kind = Kind::Kinematic;
        }
        let id = self.bodies.len() as BodyId;
        self.previous.push(body.position);
        self.bodies.push(Some(body));
        self.rest.push(Rest {
            island: id,
            ..Rest::default()
        });
        self.wake_touching(id);
        id
    }

    pub fn remove(&mut self, id: BodyId) {
        self.wake_touching(id);
        if let Some(slot) = self.bodies.get_mut(id as usize) {
            *slot = None;
        }
    }

    pub fn body(&self, id: BodyId) -> Option<&Body> {
        self.bodies.get(id as usize).and_then(Option::as_ref)
    }

    /// Change a body. Its interpolation starts again from the new position.
    pub fn update(&mut self, id: BodyId, change: impl FnOnce(&mut Body)) {
        // Wake what it touched before the change and what it touches after.
        self.wake_touching(id);
        if let Some(Some(body)) = self.bodies.get_mut(id as usize) {
            change(body);
            self.previous[id as usize] = body.position;
            if body.kind == Kind::Dynamic {
                // Impulses from where it was would be wrong where it is now.
                self.cache.retain(|c| !c.involves(id));
            }
        }
        self.wake_touching(id);
    }

    /// Position blended between the last two ticks by the leftover frame time.
    pub fn interpolated(&self, id: BodyId) -> V3 {
        match self.body(id) {
            Some(body) => self.previous[id as usize].lerp(body.position, self.alpha()),
            None => V3::ZERO,
        }
    }

    /// How far the accumulator is into the next tick, 0 to 1.
    pub fn alpha(&self) -> f64 {
        (self.accumulator / self.config.step).clamp(0.0, 1.0)
    }

    /// Apply an impulse (newton seconds), at a world point for spin as well.
    pub fn apply_impulse(&mut self, id: BodyId, impulse: V3, at: Option<V3>) {
        if !impulse.is_finite() {
            return;
        }
        if let Some(Some(b)) = self.bodies.get_mut(id as usize) {
            if b.kind != Kind::Dynamic {
                return;
            }
            b.velocity += impulse * (1.0 / b.mass);
            if is_box(b) {
                if let Some(p) = at {
                    let arm = p - b.position;
                    rigid::twist(b, arm, impulse);
                }
                rigid::wake(&mut self.rest, id as usize);
            } else if let Some(p) = at {
                let r = b.radius();
                let inertia = b.inertia_factor * b.mass * r * r;
                if inertia > 0.0 {
                    b.spin += (p - b.position).cross(impulse) * (1.0 / inertia);
                }
            }
        }
    }

    /// Strike a ball with a surface of unit normal `normal` moving at
    /// `surface_velocity`, such as a racket or a bat. Returns the impulse.
    /// Only spheres can be struck.
    pub fn strike(
        &mut self,
        id: BodyId,
        normal: V3,
        surface_velocity: V3,
        material: Material,
    ) -> impact::Impulse {
        let Some(Some(b)) = self.bodies.get_mut(id as usize) else {
            return impact::Impulse::default();
        };
        if b.kind != Kind::Dynamic || !matches!(b.shape, Shape::Sphere { .. }) {
            return impact::Impulse::default();
        }
        let hit = impact::impulse(
            b.mass,
            b.radius(),
            b.inertia_factor,
            b.velocity,
            b.spin,
            normal.unit(),
            surface_velocity,
            &material,
        );
        b.velocity += hit.linear * (1.0 / b.mass);
        b.spin += hit.spin;
        hit
    }

    /// Advance by `dt` seconds of frame time in fixed ticks. Returns the ticks run.
    pub fn step(&mut self, dt: f64) -> u32 {
        if !(dt.is_finite() && dt > 0.0) {
            return 0;
        }
        let h = self.config.step;
        let limit = h * f64::from(self.config.max_substeps);
        self.accumulator = (self.accumulator + dt).min(limit);
        let mut n = 0;
        // A small tolerance keeps frame times that are exact multiples of the
        // tick from losing one to rounding.
        while self.accumulator >= h * (1.0 - 1e-9) {
            self.tick();
            self.accumulator = (self.accumulator - h).max(0.0);
            n += 1;
        }
        n
    }

    /// Run exactly one fixed tick.
    pub fn tick(&mut self) {
        let h = self.config.step;
        self.ticks += 1;
        let time = self.ticks as f64 * h;
        for i in 0..self.bodies.len() {
            let Some(mut b) = self.bodies[i] else {
                continue;
            };
            self.previous[i] = b.position;
            if !b.enabled || b.kind == Kind::Static {
                continue;
            }
            if b.kind == Kind::Kinematic {
                b.position += b.velocity * h;
                b.rotation = b.rotation.integrate(b.spin, h);
                self.bodies[i] = Some(b);
                continue;
            }
            if matches!(b.shape, Shape::Box { .. }) {
                continue;
            }
            let start = b.position;
            self.integrate(&mut b, h);
            let id = i as BodyId;
            for j in 0..self.bodies.len() {
                if i == j {
                    continue;
                }
                let Some(other) = self.bodies[j] else {
                    continue;
                };
                if !other.enabled || other.kind == Kind::Dynamic {
                    continue;
                }
                if let Some(c) = collide(&mut b, start, h, &other, id, j as BodyId, time) {
                    push_contact(&mut self.contacts, c);
                }
            }
            b.rotation = b.rotation.integrate(b.spin, h);
            self.bodies[i] = Some(b);
        }
        self.collide_dynamic_pairs(time);
        if self.bodies.iter().flatten().any(is_box) {
            self.solve_boxes(time);
        }
    }

    fn integrate(&self, b: &mut Body, h: f64) {
        let r = b.radius();
        let force = aero::force(
            b.drag,
            b.lift,
            r,
            self.config.air_density,
            b.velocity - self.config.wind,
            b.spin,
        );
        b.velocity += (self.config.gravity + force * (1.0 / b.mass)) * h;
        b.position += b.velocity * h;
        if b.spin_decay > 0.0 {
            b.spin = b.spin * (1.0 - (b.spin_decay * h).min(1.0));
        }
    }

    fn collide_dynamic_pairs(&mut self, time: f64) {
        for i in 0..self.bodies.len() {
            for j in (i + 1)..self.bodies.len() {
                let (Some(mut a), Some(mut b)) = (self.bodies[i], self.bodies[j]) else {
                    continue;
                };
                if !(a.enabled && b.enabled && a.kind == Kind::Dynamic && b.kind == Kind::Dynamic)
                    || is_box(&a)
                    || is_box(&b)
                {
                    continue;
                }
                let d = a.position - b.position;
                let dist = d.length();
                let min = a.radius() + b.radius();
                if dist >= min || dist < 1e-9 {
                    continue;
                }
                let n = d * (1.0 / dist);
                let total = a.mass + b.mass;
                let push = min - dist;
                a.position += n * (push * b.mass / total);
                b.position -= n * (push * a.mass / total);
                let vn = (a.velocity - b.velocity).dot(n);
                if vn < 0.0 {
                    let e = 0.5 * (a.material.restitution + b.material.restitution);
                    let jn = -(1.0 + e) * vn / (1.0 / a.mass + 1.0 / b.mass);
                    a.velocity += n * (jn / a.mass);
                    b.velocity -= n * (jn / b.mass);
                    push_contact(
                        &mut self.contacts,
                        Contact {
                            time,
                            body: i as BodyId,
                            other: j as BodyId,
                            surface: Surface::Sphere,
                            point: b.position + n * b.radius(),
                            normal: n,
                            speed: -vn,
                            velocity: a.velocity,
                            spin: a.spin,
                        },
                    );
                }
                self.bodies[i] = Some(a);
                self.bodies[j] = Some(b);
            }
        }
    }

    /// The contacts since the last call.
    pub fn take_contacts(&mut self) -> Vec<Contact> {
        std::mem::take(&mut self.contacts)
    }

    /// The nearest enabled body hit by a ray of at most `max` metres.
    pub fn raycast(
        &self,
        origin: V3,
        direction: V3,
        max: f64,
        ignore: Option<BodyId>,
    ) -> Option<RayHit> {
        let dir = direction.unit();
        if dir == V3::ZERO {
            return None;
        }
        let mut best: Option<RayHit> = None;
        for (i, b) in self.bodies.iter().enumerate() {
            let Some(b) = b else { continue };
            if !b.enabled || ignore == Some(i as BodyId) {
                continue;
            }
            if let Some((t, n)) = ray_shape(b, origin, dir) {
                if t <= max && best.is_none_or(|h| t < h.distance) {
                    best = Some(RayHit {
                        body: i as BodyId,
                        distance: t,
                        point: origin + dir * t,
                        normal: n,
                    });
                }
            }
        }
        best
    }

    /// Where `ball` (a sphere) would go from its current state (or `from`) against the
    /// static colliders, for up to `max_time` seconds or `max_bounces` plane
    /// contacts, sampling every `every` ticks.
    pub fn predict(
        &self,
        ball: BodyId,
        from: Option<(V3, V3, V3)>,
        max_time: f64,
        max_bounces: u32,
        every: u32,
    ) -> Prediction {
        let mut out = Prediction::default();
        let Some(&start) = self.body(ball) else {
            return out;
        };
        if !matches!(start.shape, Shape::Sphere { .. }) {
            return out;
        }
        let mut b = start;
        if let Some((p, v, w)) = from {
            b.position = p;
            b.velocity = v;
            b.spin = w;
        }
        b.kind = Kind::Dynamic;
        let h = self.config.step;
        let every = every.max(1);
        let ticks = (max_time.clamp(0.0, 12.0) / h).round() as u32;
        let mut bounces = 0;
        out.samples.push((0.0, b.position, b.velocity, b.spin));
        for k in 1..=ticks {
            let prev = b.position;
            self.integrate(&mut b, h);
            let time = f64::from(k) * h;
            let mut hit = false;
            for (j, other) in self.bodies.iter().enumerate() {
                let Some(other) = other else { continue };
                if j as BodyId == ball || !other.enabled || other.kind != Kind::Static {
                    continue;
                }
                if let Some(c) = collide(&mut b, prev, h, other, ball, j as BodyId, time) {
                    if matches!(other.shape, Shape::Plane { .. }) && c.normal.y > 0.7 {
                        bounces += 1;
                    }
                    out.contacts.push(c);
                    hit = true;
                }
            }
            if hit || k % every == 0 || k == ticks {
                out.samples.push((time, b.position, b.velocity, b.spin));
            }
            if bounces >= max_bounces || out.contacts.len() >= MAX_CONTACTS {
                break;
            }
        }
        out
    }

    /// A fingerprint of every body's exact state, for replay checks.
    pub fn hash(&self) -> u64 {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        let mut feed = |v: u64| {
            for byte in v.to_le_bytes() {
                h = (h ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3);
            }
        };
        feed(self.ticks);
        for b in self.bodies.iter().flatten() {
            for v in [b.position, b.velocity, b.spin] {
                feed(v.x.to_bits());
                feed(v.y.to_bits());
                feed(v.z.to_bits());
            }
            for q in [b.rotation.x, b.rotation.y, b.rotation.z, b.rotation.w] {
                feed(q.to_bits());
            }
        }
        h
    }
}

pub(crate) fn push_contact(list: &mut Vec<Contact>, c: Contact) {
    if list.len() < MAX_CONTACTS {
        list.push(c);
    }
}

/// Apply one impact to `ball` and report it.
fn bounce(ball: &mut Body, n: V3, surface_velocity: V3, material: &Material) -> Option<(f64, V3)> {
    let hit = impact::impulse(
        ball.mass,
        ball.radius(),
        ball.inertia_factor,
        ball.velocity,
        ball.spin,
        n,
        surface_velocity,
        material,
    );
    if hit.speed <= 0.0 {
        return None;
    }
    ball.velocity += hit.linear * (1.0 / ball.mass);
    ball.spin += hit.spin;
    Some((hit.speed, ball.velocity))
}

/// Resolve a ball that moved from `start` this tick against one collider.
fn collide(
    ball: &mut Body,
    start: V3,
    h: f64,
    other: &Body,
    id: BodyId,
    other_id: BodyId,
    time: f64,
) -> Option<Contact> {
    let r = ball.radius();
    let make = |ball: &Body, surface, point, normal, speed| Contact {
        time,
        body: id,
        other: other_id,
        surface,
        point,
        normal,
        speed,
        velocity: ball.velocity,
        spin: ball.spin,
    };
    match other.shape {
        Shape::Plane { normal, offset } => {
            let n = normal.unit();
            let d1 = n.dot(ball.position) - offset - r;
            if d1 >= 0.0 {
                return None;
            }
            let d0 = n.dot(start) - offset - r;
            let toi = if d0 > 0.0 { d0 / (d0 - d1) } else { 0.0 };
            let at = start.lerp(ball.position, toi);
            let (speed, v) = match bounce(ball, n, other.velocity, &other.material) {
                Some(x) => x,
                None => {
                    ball.position -= n * d1;
                    return None;
                }
            };
            ball.position = at + v * (h * (1.0 - toi));
            let d = n.dot(ball.position) - offset - r;
            if d < 0.0 {
                ball.position -= n * d;
            }
            // Resting contact is not news.
            (speed > 0.5).then(|| make(ball, Surface::Plane, at - n * r, n, speed))
        }
        Shape::Net {
            half_width,
            center_height,
            post_height,
        } => {
            let to_local = |p: V3| other.rotation.unrotate(p - other.position);
            let (a, b) = (to_local(start), to_local(ball.position));
            let side = if a.z >= 0.0 { 1.0 } else { -1.0 };
            // Crossing, measured where the ball's surface meets the net plane.
            let (za, zb) = (a.z * side - r, b.z * side - r);
            if !(za > 0.0 && zb <= 0.0) && !(za <= 0.0 && zb <= 0.0 && a.z * b.z < 0.0) {
                return None;
            }
            let t = if za > 0.0 { za / (za - zb) } else { 0.0 };
            let at = a.lerp(b, t);
            if at.x.abs() > half_width + r {
                return None;
            }
            let s = (at.x / half_width).clamp(-1.0, 1.0);
            let top = center_height + (post_height - center_height) * s * s;
            if at.y - r >= top || at.y < -r {
                return None;
            }
            let world = |p: V3| other.position + other.rotation.rotate(p);
            let (surface, n, material) = if at.y > top - r * 0.6 {
                let cord = V3::new(at.x, top, 0.0);
                let n = other.rotation.rotate((at - cord).unit());
                (Surface::NetCord, n, NET_CORD)
            } else {
                (
                    Surface::Net,
                    other.rotation.rotate(V3::new(0.0, 0.0, side)),
                    NET_BODY,
                )
            };
            let (speed, _) = bounce(ball, n, V3::ZERO, &material)?;
            ball.position = world(V3::new(at.x, at.y, at.z.abs().max(r) * side));
            if surface == Surface::Net {
                ball.spin = ball.spin * 0.25;
            }
            Some(make(ball, surface, world(at), n, speed))
        }
        Shape::Box { half } => {
            let local = other.rotation.unrotate(ball.position - other.position);
            let clamped = V3::new(
                within(local.x, half.x),
                within(local.y, half.y),
                within(local.z, half.z),
            );
            let d = local - clamped;
            let (n_local, depth) = if d.length() > 1e-9 {
                if d.length() >= r {
                    return None;
                }
                (d.unit(), r - d.length())
            } else {
                // Centre inside: leave by the nearest face.
                let gaps = [
                    (half.x - local.x.abs(), V3::new(local.x.signum(), 0.0, 0.0)),
                    (half.y - local.y.abs(), V3::new(0.0, local.y.signum(), 0.0)),
                    (half.z - local.z.abs(), V3::new(0.0, 0.0, local.z.signum())),
                ];
                let mut best = gaps[0];
                for g in &gaps[1..] {
                    if g.0 < best.0 {
                        best = *g;
                    }
                }
                (best.1, best.0 + r)
            };
            let n = other.rotation.rotate(n_local);
            ball.position += n * depth;
            let (speed, _) = bounce(ball, n, other.velocity, &other.material)?;
            Some(make(ball, Surface::Box, ball.position - n * r, n, speed))
        }
        Shape::Capsule {
            radius,
            half_height,
        } => {
            let axis = other.rotation.rotate(V3::Y);
            let along = within((ball.position - other.position).dot(axis), half_height);
            let closest = other.position + axis * along;
            sphere_contact(ball, closest, radius, other)
                .map(|(n, speed)| make(ball, Surface::Capsule, ball.position - n * r, n, speed))
        }
        Shape::Sphere { radius } => sphere_contact(ball, other.position, radius, other)
            .map(|(n, speed)| make(ball, Surface::Sphere, ball.position - n * r, n, speed)),
    }
}

fn sphere_contact(ball: &mut Body, center: V3, radius: f64, other: &Body) -> Option<(V3, f64)> {
    let r = ball.radius();
    let d = ball.position - center;
    let dist = d.length();
    if dist >= r + radius || dist < 1e-9 {
        return None;
    }
    let n = d * (1.0 / dist);
    ball.position = center + n * (r + radius);
    let (speed, _) = bounce(ball, n, other.velocity, &other.material)?;
    Some((n, speed))
}

fn ray_sphere(o: V3, d: V3, c: V3, r: f64) -> Option<(f64, V3)> {
    let m = o - c;
    let b = m.dot(d);
    let disc = b * b - (m.dot(m) - r * r);
    if disc < 0.0 {
        return None;
    }
    let t = -b - disc.sqrt();
    (t >= 0.0).then(|| (t, (o + d * t - c).unit()))
}

pub(crate) fn ray_shape(b: &Body, o: V3, d: V3) -> Option<(f64, V3)> {
    match b.shape {
        Shape::Sphere { radius } => ray_sphere(o, d, b.position, radius),
        Shape::Plane { normal, offset } => {
            let n = normal.unit();
            let denom = n.dot(d);
            if denom.abs() < 1e-12 {
                return None;
            }
            let t = (offset - n.dot(o)) / denom;
            (t >= 0.0).then_some((t, if denom < 0.0 { n } else { -n }))
        }
        Shape::Box { half } => {
            let lo = b.rotation.unrotate(o - b.position);
            let ld = b.rotation.unrotate(d);
            let mut near = 0.0f64;
            let mut far = f64::INFINITY;
            let mut normal = V3::ZERO;
            for (origin, dir, h, axis) in [
                (lo.x, ld.x, half.x, V3::new(1.0, 0.0, 0.0)),
                (lo.y, ld.y, half.y, V3::Y),
                (lo.z, ld.z, half.z, V3::new(0.0, 0.0, 1.0)),
            ] {
                if dir.abs() < 1e-12 {
                    if origin.abs() > h {
                        return None;
                    }
                    continue;
                }
                let (mut t0, mut t1) = ((-h - origin) / dir, (h - origin) / dir);
                let sign = if dir > 0.0 { -1.0 } else { 1.0 };
                if t0 > t1 {
                    std::mem::swap(&mut t0, &mut t1);
                }
                if t0 > near {
                    near = t0;
                    normal = axis * sign;
                }
                far = far.min(t1);
                if near > far {
                    return None;
                }
            }
            (normal != V3::ZERO).then(|| (near, b.rotation.rotate(normal)))
        }
        Shape::Capsule {
            radius,
            half_height,
        } => {
            let axis = b.rotation.rotate(V3::Y);
            let mut best: Option<(f64, V3)> = None;
            for end in [
                b.position + axis * half_height,
                b.position - axis * half_height,
            ] {
                if let Some(hit) = ray_sphere(o, d, end, radius) {
                    if best.is_none_or(|h| hit.0 < h.0) {
                        best = Some(hit);
                    }
                }
            }
            // The side: intersect the infinite cylinder, keep hits within the segment.
            let m = o - b.position;
            let md = m - axis * m.dot(axis);
            let dd = d - axis * d.dot(axis);
            let a = dd.dot(dd);
            if a > 1e-12 {
                let bb = md.dot(dd);
                let disc = bb * bb - a * (md.dot(md) - radius * radius);
                if disc >= 0.0 {
                    let t = (-bb - disc.sqrt()) / a;
                    let along = (o + d * t - b.position).dot(axis);
                    if t >= 0.0 && along.abs() <= half_height && best.is_none_or(|h| t < h.0) {
                        let p = o + d * t;
                        best = Some((t, (p - (b.position + axis * along)).unit()));
                    }
                }
            }
            best
        }
        Shape::Net {
            half_width,
            center_height,
            post_height,
        } => {
            let lo = b.rotation.unrotate(o - b.position);
            let ld = b.rotation.unrotate(d);
            if ld.z.abs() < 1e-12 {
                return None;
            }
            let t = -lo.z / ld.z;
            let p = lo + ld * t;
            let s = (p.x / half_width).clamp(-1.0, 1.0);
            let top = center_height + (post_height - center_height) * s * s;
            (t >= 0.0 && p.x.abs() <= half_width && p.y >= 0.0 && p.y <= top).then(|| {
                let n = V3::new(0.0, 0.0, if ld.z < 0.0 { 1.0 } else { -1.0 });
                (t, b.rotation.rotate(n))
            })
        }
    }
}
