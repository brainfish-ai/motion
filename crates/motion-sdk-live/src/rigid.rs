//! Dynamic boxes: contacts between oriented boxes (separating axes with face
//! clipping), a sequential impulse solver and island sleeping.
//!
//! - E. Catto, "Iterative dynamics with temporal coherence", Game Developers
//!   Conference (2005): accumulated impulses, clamping and warm starting.
//! - S. Gottschalk, M. Lin and D. Manocha, "OBBTree", SIGGRAPH (1996): the
//!   fifteen separating axes of two boxes.
//!
//! Penetration is removed by a second set of velocities that moves positions
//! and is then thrown away, so correction never adds energy.

use crate::math::{within, Quat, V3};
use crate::world::{push_contact, ray_shape, Body, BodyId, Contact, Kind, Shape, Surface, World};

const ITERATIONS: usize = 8;
/// Contacts are made this far apart, so resting pairs keep them.
const MARGIN: f64 = 0.005;
/// Overlap left uncorrected, so resting contacts do not chatter.
const SLOP: f64 = 0.002;
/// Approach speeds below this do not bounce.
const BOUNCE: f64 = 1.0;
/// New contacts faster than this are reported, and faster than `SLAP` when the
/// pair is already touching, so a box rocking on its corners stays quiet.
const IMPACT: f64 = 0.4;
const SLAP: f64 = 1.0;
/// A box sleeps after its island has been slower than this for `SLEEP` seconds.
const STILL: f64 = 0.05;
const STILL_SPIN: f64 = 0.1;
const SLEEP: f64 = 0.5;
/// A dynamic body faster than this wakes the sleeping boxes it touches.
const WAKE: f64 = 0.1;

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Rest {
    pub asleep: bool,
    /// Seconds spent nearly still.
    pub still: f64,
    /// Boxes that fell asleep touching share this and wake together.
    pub island: u32,
}

/// A contact point's normal impulse, kept to start the next tick's solve.
/// Friction starts from zero: carried over, it made tall stacks sway.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Cached {
    /// The two body ids, lower first.
    key: u64,
    /// The point in the first box's frame.
    local: V3,
    normal: f64,
}

impl Cached {
    pub fn involves(&self, id: BodyId) -> bool {
        (self.key >> 32) as BodyId == id || self.key as BodyId == id
    }
}

#[derive(Clone, Copy)]
struct Obb {
    c: V3,
    ax: [V3; 3],
    h: [f64; 3],
}

struct Hit {
    p: V3,
    /// From the second body toward the first.
    n: V3,
    sep: f64,
}

#[derive(Clone, Copy, Default)]
struct Mover {
    /// `[real, position correction]`.
    v: [V3; 2],
    w: [V3; 2],
    inv_mass: f64,
    /// Columns `s` with inverse inertia = sum of `s s^T`.
    inv_inertia: [V3; 3],
    /// Half size of the world-aligned bounds; infinite for a plane.
    ext: V3,
    /// How far any point of it can move this tick.
    travel: f64,
}

#[derive(Clone, Copy)]
struct Row {
    d: V3,
    ta: V3,
    tb: V3,
    ia: V3,
    ib: V3,
    mass: f64,
}

struct Joint {
    a: usize,
    b: usize,
    slot: usize,
    point: V3,
    /// Normal and two friction directions.
    rows: [Row; 3],
    impulse: [f64; 3],
    target: f64,
    push: f64,
    pushed: f64,
    friction: f64,
    /// Approach speed if this is an impact worth reporting, else zero.
    fresh: f64,
    /// Report `b` as the body that hit.
    flip: bool,
}

pub(crate) fn is_box(b: &Body) -> bool {
    b.enabled && b.kind == Kind::Dynamic && matches!(b.shape, Shape::Box { .. })
}

/// Whether the solver takes this pair with `a` first. Besides dynamic boxes it
/// needs what holds a ball up, or a box resting on the ball would sink it.
fn leads(a: &Body, b: &Body) -> bool {
    let ball = |s: &Body| s.kind == Kind::Dynamic && matches!(s.shape, Shape::Sphere { .. });
    is_box(a)
        || matches!(a.shape, Shape::Box { .. }) && a.kind != Kind::Dynamic && ball(b)
        || ball(a) && matches!(b.shape, Shape::Plane { .. })
}

const AXES: [V3; 3] = [V3::new(1.0, 0.0, 0.0), V3::Y, V3::new(0.0, 0.0, 1.0)];

impl Obb {
    fn new(b: &Body, half: V3) -> Obb {
        Obb {
            c: b.position,
            ax: AXES.map(|a| b.rotation.rotate(a)),
            h: half.array(),
        }
    }

    /// Half the width of the box along unit `n`.
    fn reach(&self, n: V3) -> f64 {
        self.h[0] * self.ax[0].dot(n).abs()
            + self.h[1] * self.ax[1].dot(n).abs()
            + self.h[2] * self.ax[2].dot(n).abs()
    }

    /// The corner, edge midpoint or face centre farthest toward `n`, ignoring
    /// axis `skip`.
    fn support(&self, n: V3, skip: usize) -> V3 {
        let mut p = self.c;
        for k in 0..3 {
            if k != skip {
                let h = self.h[k];
                p += self.ax[k] * if self.ax[k].dot(n) > 0.0 { h } else { -h };
            }
        }
        p
    }

    fn sphere(&self, center: V3, radius: f64, margin: f64, out: &mut Vec<Hit>) {
        let d = center - self.c;
        let mut away = V3::ZERO;
        let mut inside = (f64::INFINITY, V3::ZERO);
        for k in 0..3 {
            let x = d.dot(self.ax[k]);
            let h = self.h[k];
            away += self.ax[k] * (x - within(x, h));
            if h - x.abs() < inside.0 {
                inside = (h - x.abs(), self.ax[k] * if x < 0.0 { -1.0 } else { 1.0 });
            }
        }
        let dist = away.length();
        let (n, sep) = if dist > 1e-9 {
            (away * (1.0 / dist), dist - radius)
        } else {
            (inside.1, -inside.0 - radius)
        };
        if sep <= margin {
            out.push(Hit {
                p: center - n * radius,
                n: -n,
                sep,
            });
        }
    }

    fn boxes(&self, o: &Obb, margin: f64, out: &mut Vec<Hit>) {
        let d = self.c - o.c;
        let (mut best, mut axis, mut n) = (f64::NEG_INFINITY, 0, V3::ZERO);
        for k in 0..15 {
            let l = match k {
                0..3 => self.ax[k],
                3..6 => o.ax[k - 3],
                _ => self.ax[(k - 6) / 3].cross(o.ax[k % 3]),
            };
            let len = l.length();
            if len < 1e-6 {
                continue;
            }
            let l = l * (if d.dot(l) < 0.0 { -1.0 } else { 1.0 } / len);
            let sep = d.dot(l) - self.reach(l) - o.reach(l);
            if sep > margin {
                return;
            }
            // Faces beat edges, and this box's beat the other's, so manifolds
            // do not flicker between equal axes.
            let bias = if k < 3 {
                0.0
            } else if k < 6 {
                5e-4
            } else {
                3e-3
            };
            if sep > best + bias {
                (best, axis, n) = (sep, k, l);
            }
        }
        if axis >= 6 {
            let (i, j) = ((axis - 6) / 3, axis % 3);
            let (p, q) = (self.support(-n, i), o.support(n, j));
            let (u, v) = (self.ax[i], o.ax[j]);
            let (k, c, f) = (u.dot(v), u.dot(p - q), v.dot(p - q));
            let s = within((k * f - c) / (1.0 - k * k), self.h[i]);
            let t = within(f + k * s, o.h[j]);
            out.push(Hit {
                p: (p + u * s + q + v * t) * 0.5,
                n,
                sep: best,
            });
            return;
        }
        // Clip the other box's most opposed face to the reference face.
        let (r, i, front) = if axis < 3 {
            (self, o, -n)
        } else {
            (o, self, n)
        };
        let face = axis % 3;
        let mut f = 0;
        for k in 1..3 {
            if i.ax[k].dot(front).abs() > i.ax[f].dot(front).abs() {
                f = k;
            }
        }
        let s = if i.ax[f].dot(front) > 0.0 { -1.0 } else { 1.0 };
        let c = i.c + i.ax[f] * (s * i.h[f]);
        let u = i.ax[(f + 1) % 3] * i.h[(f + 1) % 3];
        let v = i.ax[(f + 2) % 3] * i.h[(f + 2) % 3];
        let mut poly = [V3::ZERO; 16];
        poly[..4].copy_from_slice(&[c + u + v, c - u + v, c - u - v, c + u - v]);
        let mut count = 4;
        for side in 0..4 {
            let t = (face + 1 + side / 2) % 3;
            let out_dir = r.ax[t] * if side % 2 == 0 { 1.0 } else { -1.0 };
            let limit = out_dir.dot(r.c) + r.h[t];
            let mut next = [V3::ZERO; 16];
            let mut m = 0;
            for k in 0..count {
                let (p, q) = (poly[k], poly[(k + 1) % count]);
                let (dp, dq) = (out_dir.dot(p) - limit, out_dir.dot(q) - limit);
                if dp <= 0.0 {
                    next[m] = p;
                    m += 1;
                }
                if dp * dq < 0.0 {
                    next[m] = p.lerp(q, dp / (dp - dq));
                    m += 1;
                }
            }
            (poly, count) = (next, m.min(8));
        }
        for &p in &poly[..count] {
            let sep = (p - r.c).dot(front) - r.h[face];
            if sep <= margin {
                out.push(Hit {
                    p: p - front * (sep * 0.5),
                    n,
                    sep,
                });
            }
        }
    }
}

/// Contacts of box `a` with `b`, or of ball `a` with plane `b`.
fn narrow(a: &Body, b: &Body, margin: f64, out: &mut Vec<Hit>) {
    if let (Shape::Sphere { radius }, Shape::Plane { normal, offset }) = (a.shape, b.shape) {
        let n = normal.unit();
        let sep = n.dot(a.position) - offset - radius;
        if sep <= margin {
            out.push(Hit {
                p: a.position - n * radius,
                n,
                sep,
            });
        }
    }
    let Shape::Box { half } = a.shape else { return };
    let a = Obb::new(a, half);
    match b.shape {
        Shape::Box { half } => a.boxes(&Obb::new(b, half), margin, out),
        Shape::Plane { normal, offset } => {
            let n = normal.unit();
            for k in 0..8 {
                let mut p = a.c;
                for (i, (axis, h)) in a.ax.iter().zip(a.h).enumerate() {
                    p += *axis * if k >> i & 1 == 0 { -h } else { h };
                }
                let sep = n.dot(p) - offset;
                if sep <= margin {
                    out.push(Hit {
                        p: p - n * (sep * 0.5),
                        n,
                        sep,
                    });
                }
            }
        }
        Shape::Sphere { radius } => a.sphere(b.position, radius, margin, out),
        Shape::Capsule {
            radius,
            half_height,
        } => {
            let axis = b.rotation.rotate(V3::Y);
            let near = within((a.c - b.position).dot(axis), half_height);
            for s in [-half_height, near, half_height] {
                a.sphere(b.position + axis * s, radius, margin, out);
            }
        }
        Shape::Net { .. } => {}
    }
}

impl Mover {
    fn new(b: &Body, asleep: bool) -> Mover {
        let dynamic = b.kind == Kind::Dynamic && !asleep;
        let mut m = Mover {
            v: [b.velocity, V3::ZERO],
            w: [b.spin, V3::ZERO],
            ..Mover::default()
        };
        if asleep {
            (m.v[0], m.w[0]) = (V3::ZERO, V3::ZERO);
        }
        let (axes, inertia) = match b.shape {
            Shape::Box { half } => {
                let o = Obb::new(b, half);
                let [x, y, z] = AXES.map(|a| o.reach(a));
                m.ext = V3::new(x, y, z);
                let k = b.mass / 3.0;
                let [x, y, z] = o.h.map(|h| h * h);
                (o.ax, [k * (y + z), k * (z + x), k * (x + y)])
            }
            Shape::Sphere { radius } => {
                m.ext = V3::new(radius, radius, radius);
                let i = b.inertia_factor * b.mass * radius * radius;
                (AXES, [i; 3])
            }
            Shape::Capsule {
                radius,
                half_height,
            } => {
                let r = radius + half_height;
                m.ext = V3::new(r, r, r);
                (AXES, [0.0; 3])
            }
            Shape::Plane { .. } => {
                m.ext = V3::new(f64::INFINITY, f64::INFINITY, f64::INFINITY);
                (AXES, [0.0; 3])
            }
            Shape::Net { .. } => (AXES, [0.0; 3]),
        };
        if dynamic {
            m.inv_mass = 1.0 / b.mass;
            for k in 0..3 {
                if inertia[k] > 0.0 {
                    m.inv_inertia[k] = axes[k] * (1.0 / inertia[k]).sqrt();
                }
            }
        }
        m
    }

    /// The change in spin from an angular impulse.
    fn turn(&self, t: V3) -> V3 {
        let [a, b, c] = self.inv_inertia;
        a * a.dot(t) + b * b.dot(t) + c * c.dot(t)
    }

    /// Neither moves nor can be moved.
    fn idle(&self) -> bool {
        self.inv_mass == 0.0 && self.v[0] == V3::ZERO && self.w[0] == V3::ZERO
    }

    fn moving(&self, body: &Body) -> bool {
        if body.kind == Kind::Dynamic {
            self.v[0].dot(self.v[0]) > WAKE * WAKE || self.w[0].dot(self.w[0]) > WAKE * WAKE
        } else {
            self.v[0] != V3::ZERO || self.w[0] != V3::ZERO
        }
    }
}

impl Row {
    fn new(a: &Mover, b: &Mover, d: V3, ra: V3, rb: V3) -> Row {
        let (ta, tb) = (ra.cross(d), rb.cross(d));
        let (ia, ib) = (a.turn(ta), b.turn(tb));
        let k = a.inv_mass + b.inv_mass + ta.dot(ia) + tb.dot(ib);
        Row {
            d,
            ta,
            tb,
            ia,
            ib,
            mass: if k > 0.0 { 1.0 / k } else { 0.0 },
        }
    }

    /// Separating speed along the row, from `[va, wa, vb, wb]`.
    fn speed(&self, s: &[V3; 4]) -> f64 {
        self.d.dot(s[0] - s[2]) + self.ta.dot(s[1]) - self.tb.dot(s[3])
    }

    fn apply(&self, s: &mut [V3; 4], inv_mass: [f64; 2], impulse: f64) {
        s[0] += self.d * (impulse * inv_mass[0]);
        s[1] += self.ia * impulse;
        s[2] -= self.d * (impulse * inv_mass[1]);
        s[3] -= self.ib * impulse;
    }
}

/// The contact margin of two bodies, if their bounds come within it.
fn close(a: &Body, ma: &Mover, b: &Body, mb: &Mover) -> Option<f64> {
    let margin = MARGIN + ma.travel + mb.travel;
    let d = a.position - b.position;
    let r = ma.ext + mb.ext + V3::new(margin, margin, margin);
    (d.x.abs() <= r.x && d.y.abs() <= r.y && d.z.abs() <= r.z).then_some(margin)
}

fn load(m: &[Mover], c: &Joint, set: usize) -> [V3; 4] {
    let (a, b) = (&m[c.a], &m[c.b]);
    [a.v[set], a.w[set], b.v[set], b.w[set]]
}

fn store(m: &mut [Mover], c: &Joint, set: usize, s: [V3; 4]) {
    (m[c.a].v[set], m[c.a].w[set]) = (s[0], s[1]);
    (m[c.b].v[set], m[c.b].w[set]) = (s[2], s[3]);
}

fn solve(m: &mut [Mover], joints: &mut [Joint]) {
    for c in joints.iter() {
        let inv = [m[c.a].inv_mass, m[c.b].inv_mass];
        let mut s = load(m, c, 0);
        c.rows[0].apply(&mut s, inv, c.impulse[0]);
        store(m, c, 0, s);
    }
    for _ in 0..ITERATIONS {
        for c in joints.iter_mut() {
            let inv = [m[c.a].inv_mass, m[c.b].inv_mass];
            let mut s = load(m, c, 0);
            let max = c.friction * c.impulse[0];
            // Most contacts that are only near have nothing to rub.
            if max > 0.0 || c.impulse[1] != 0.0 || c.impulse[2] != 0.0 {
                let want = |k: usize| c.impulse[k] - c.rows[k].speed(&s) * c.rows[k].mass;
                let (x, y) = (want(1), want(2));
                let len = (x * x + y * y).sqrt();
                let scale = if len > max { max / len } else { 1.0 };
                for (k, new) in [(1, x * scale), (2, y * scale)] {
                    c.rows[k].apply(&mut s, inv, new - c.impulse[k]);
                    c.impulse[k] = new;
                }
            }
            let n = &c.rows[0];
            let new = (c.impulse[0] + (c.target - n.speed(&s)) * n.mass).max(0.0);
            n.apply(&mut s, inv, new - c.impulse[0]);
            c.impulse[0] = new;
            store(m, c, 0, s);
            if c.push > 0.0 {
                let mut s = load(m, c, 1);
                let n = &c.rows[0];
                let new = (c.pushed + (c.push - n.speed(&s)) * n.mass).max(0.0);
                n.apply(&mut s, inv, new - c.pushed);
                c.pushed = new;
                store(m, c, 1, s);
            }
        }
    }
}

/// Change a box's spin by an impulse applied at `arm` from its centre.
pub(crate) fn twist(body: &mut Body, arm: V3, impulse: V3) {
    body.spin += Mover::new(body, false).turn(arm.cross(impulse));
}

/// Wake a box and everything that fell asleep with it.
pub(crate) fn wake(rest: &mut [Rest], id: usize) {
    let Some(&Rest { asleep, island, .. }) = rest.get(id) else {
        return;
    };
    if asleep {
        for r in rest.iter_mut().filter(|r| r.island == island) {
            r.asleep = false;
            r.still = 0.0;
        }
    }
    rest[id].still = 0.0;
}

fn find(parent: &mut [u32], mut i: u32) -> u32 {
    while parent[i as usize] != i {
        parent[i as usize] = parent[parent[i as usize] as usize];
        i = parent[i as usize];
    }
    i
}

impl World {
    /// Whether a dynamic box is asleep.
    pub fn asleep(&self, id: BodyId) -> bool {
        self.rest.get(id as usize).is_some_and(|r| r.asleep)
    }

    /// Wake body `id` and the sleeping boxes touching it.
    pub(crate) fn wake_touching(&mut self, id: BodyId) {
        let Some(&b) = self.body(id) else { return };
        wake(&mut self.rest, id as usize);
        let mut hits = Vec::new();
        for i in 0..self.bodies.len() {
            if let (true, Some(a)) = (b.enabled && self.rest[i].asleep, self.bodies[i]) {
                hits.clear();
                narrow(&a, &b, MARGIN, &mut hits);
                if !hits.is_empty() {
                    wake(&mut self.rest, i);
                }
            }
        }
    }

    /// Stop a fast sphere at the surface of a box it would jump past.
    fn sweep_spheres(&mut self) {
        for i in 0..self.bodies.len() {
            let Some(mut s) = self.bodies[i] else {
                continue;
            };
            let Shape::Sphere { radius } = s.shape else {
                continue;
            };
            let start = self.previous[i];
            let moved = s.position - start;
            let mut len = moved.length();
            if !(s.enabled && s.kind == Kind::Dynamic && len > radius) {
                continue;
            }
            let dir = moved * (1.0 / len);
            for b in self.bodies.iter().flatten() {
                let Shape::Box { half } = b.shape else {
                    continue;
                };
                if !is_box(b) {
                    continue;
                }
                let mut fat = *b;
                fat.shape = Shape::Box {
                    half: half + V3::new(radius, radius, radius),
                };
                if let Some((t, _)) = ray_shape(&fat, start, dir) {
                    if t < len {
                        len = t;
                        s.position = start + dir * t;
                    }
                }
            }
            self.bodies[i] = Some(s);
        }
    }

    pub(crate) fn solve_boxes(&mut self, time: f64) {
        let h = self.config.step;
        let n = self.bodies.len();
        self.sweep_spheres();
        let mut movers = Vec::new();
        let mut joints: Vec<Joint> = Vec::new();
        let mut next: Vec<Cached> = Vec::new();
        let mut island: Vec<u32> = Vec::new();
        let mut hits = Vec::new();
        // Waking a box changes what the others collide with, so start again
        // until nothing else wakes.
        let mut woke = true;
        while woke {
            woke = false;
            movers.clear();
            joints.clear();
            next.clear();
            island.clear();
            island.extend(0..n as u32);
            let mut live = Vec::new();
            for (i, b) in self.bodies.iter().enumerate() {
                let mut m = Mover::default();
                if let Some(b) = b.as_ref().filter(|b| b.enabled) {
                    m = Mover::new(b, self.rest[i].asleep);
                    if is_box(b) && !self.rest[i].asleep {
                        m.v[0] += self.config.gravity * h;
                        m.w[0] = m.w[0] * (1.0 - (b.spin_decay * h).clamp(0.0, 1.0));
                    }
                    let reach = match b.shape {
                        Shape::Plane { .. } => 0.0,
                        _ => m.ext.length(),
                    };
                    m.travel = h * (m.v[0].length() + m.w[0].length() * reach);
                    live.push(i);
                }
                movers.push(m);
            }
            for (i, rest) in self.rest.iter().enumerate() {
                if rest.asleep {
                    let r = find(&mut island, rest.island);
                    let k = find(&mut island, i as u32);
                    island[k as usize] = r;
                }
            }
            for (k, &i) in live.iter().enumerate() {
                for &j in &live[k + 1..] {
                    let (Some(x), Some(y)) = (&self.bodies[i], &self.bodies[j]) else {
                        continue;
                    };
                    let (a, b, body, other) = if leads(x, y) {
                        (i, j, x, y)
                    } else if leads(y, x) {
                        (j, i, y, x)
                    } else {
                        continue;
                    };
                    let (ma, mb) = (&movers[a], &movers[b]);
                    let Some(margin) = close(body, ma, other, mb) else {
                        continue;
                    };
                    let key = (i as u64) << 32 | j as u64;
                    let from = self.cache.partition_point(|c| c.key < key);
                    let old = self.cache[from..].iter().take_while(|c| c.key == key);
                    if ma.idle() && mb.idle() {
                        next.extend(old.copied());
                        continue;
                    }
                    hits.clear();
                    narrow(body, other, margin, &mut hits);
                    if hits.is_empty() {
                        continue;
                    }
                    for (s, o, m) in [(a, other, mb), (b, body, ma)] {
                        if self.rest[s].asleep && m.moving(o) {
                            wake(&mut self.rest, s);
                            woke = true;
                        }
                    }
                    if is_box(other) {
                        let (p, q) = (find(&mut island, i as u32), find(&mut island, j as u32));
                        island[p as usize] = q;
                    }
                    let friction = (body.material.friction * other.material.friction)
                        .max(0.0)
                        .sqrt();
                    let bounce = body.material.restitution.min(other.material.restitution);
                    // A pair without a box only holds a ball up under one: the
                    // sphere path does its bounces and reports them.
                    let propping = !is_box(body) && !is_box(other);
                    let ball = if body.kind == Kind::Dynamic { a } else { b };
                    let leaned_on = |&k: &usize| {
                        self.bodies[k].as_ref().is_some_and(|c| {
                            let s = if body.kind == Kind::Dynamic {
                                body
                            } else {
                                other
                            };
                            is_box(c) && close(c, &movers[k], s, &movers[ball]).is_some()
                        })
                    };
                    if propping && !live.iter().any(leaned_on) {
                        continue;
                    }
                    let least = if propping {
                        f64::INFINITY
                    } else if old.clone().any(|c| c.normal > 0.0) {
                        SLAP
                    } else {
                        IMPACT
                    };
                    let flip = is_box(other)
                        && other.velocity.dot(other.velocity) > body.velocity.dot(body.velocity);
                    for hit in &hits {
                        let (ra, rb) = (hit.p - body.position, hit.p - other.position);
                        let n = hit.n;
                        let normal = Row::new(ma, mb, n, ra, rb);
                        let speed = -normal.speed(&[ma.v[0], ma.w[0], mb.v[0], mb.w[0]]);
                        let local = body.rotation.unrotate(ra);
                        let prior = old.clone().find(|c| {
                            let d = c.local - local;
                            d.dot(d) < 4e-4
                        });
                        // Near, but parting or too slow to touch this tick.
                        if propping && (hit.sep > 1e-6 || speed > BOUNCE)
                            || prior.is_none() && hit.sep > speed.max(0.0) * h + 1e-3
                        {
                            continue;
                        }
                        let t = n
                            .cross(if n.x.abs() < 0.6 { AXES[0] } else { V3::Y })
                            .unit();
                        let across = |d| Row::new(ma, mb, d, ra, rb);
                        let rows = [normal, across(t), across(n.cross(t))];
                        let impulse = [prior.map_or(0.0, |p| p.normal), 0.0, 0.0];
                        let closes = hit.sep < speed * h;
                        joints.push(Joint {
                            a,
                            b,
                            slot: next.len(),
                            point: hit.p,
                            rows,
                            impulse,
                            target: if speed > BOUNCE && closes {
                                bounce * speed
                            } else {
                                -hit.sep.max(0.0) / h
                            },
                            push: ((-hit.sep - SLOP) * 0.2 / h).clamp(0.0, 3.0),
                            pushed: 0.0,
                            friction,
                            fresh: if impulse[0] > 0.0 || speed <= least {
                                0.0
                            } else {
                                speed
                            },
                            flip,
                        });
                        next.push(Cached {
                            key,
                            local,
                            normal: 0.0,
                        });
                    }
                }
            }
        }
        solve(&mut movers, &mut joints);
        for c in &joints {
            next[c.slot].normal = c.impulse[0];
        }
        let mut calm = vec![true; n];
        for (i, (slot, m)) in self.bodies.iter_mut().zip(&movers).enumerate() {
            let Some(b) = slot else { continue };
            if m.inv_mass == 0.0 {
                continue;
            }
            let boxed = is_box(b);
            // Spheres have already moved with their old velocity this tick.
            let moved = if boxed { V3::ZERO } else { b.velocity };
            b.position += (m.v[0] - moved + m.v[1]) * h;
            b.velocity = m.v[0];
            b.spin = m.w[0];
            if boxed {
                b.rotation = integrate(b.rotation, m.w[0] + m.w[1], h);
                let rest = &mut self.rest[i];
                let slow = m.v[0].dot(m.v[0]) < STILL * STILL
                    && m.w[0].dot(m.w[0]) < STILL_SPIN * STILL_SPIN;
                rest.still = if slow { rest.still + h } else { 0.0 };
                if rest.still < SLEEP {
                    calm[find(&mut island, i as u32) as usize] = false;
                }
            }
        }
        for (i, slot) in self.bodies.iter_mut().enumerate() {
            let Some(b) = slot else { continue };
            let root = find(&mut island, i as u32);
            if is_box(b) && calm[root as usize] {
                self.rest[i].asleep = true;
                self.rest[i].island = root;
                b.velocity = V3::ZERO;
                b.spin = V3::ZERO;
            }
        }
        let mut last = u64::MAX;
        for c in &joints {
            let key = next[c.slot].key;
            if c.impulse[0] <= 0.0 || c.fresh == 0.0 || key == last {
                continue;
            }
            last = key;
            let (i, o) = if c.flip { (c.b, c.a) } else { (c.a, c.b) };
            let (Some(body), Some(other)) = (&self.bodies[i], &self.bodies[o]) else {
                continue;
            };
            let surface = match other.shape {
                Shape::Plane { .. } => Surface::Plane,
                Shape::Sphere { .. } => Surface::Sphere,
                Shape::Capsule { .. } => Surface::Capsule,
                _ => Surface::Box,
            };
            let n = c.rows[0].d;
            push_contact(
                &mut self.contacts,
                Contact {
                    time,
                    body: i as BodyId,
                    other: o as BodyId,
                    surface,
                    point: c.point,
                    normal: if c.flip { -n } else { n },
                    speed: c.fresh,
                    velocity: body.velocity,
                    spin: body.spin,
                },
            );
        }
        self.cache = next;
    }
}

fn integrate(q: Quat, w: V3, h: f64) -> Quat {
    if w == V3::ZERO {
        q
    } else {
        q.integrate(w, h)
    }
}
