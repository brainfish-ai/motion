//! Rigging (the `rig` feature): `ik` chains and `constrain` lists, solved
//! every frame on the composed world matrices.
//!
//! Each solve turns a node about its own origin, and everything under it
//! with it, exactly as a keyed rotation would, so skinned shapes, layers
//! and children follow. Operations run parents first, and after whatever
//! moves the nodes they read (an `attach` to a hand runs after the arm's
//! IK). Without a `pole`, chains and aims turn in the screen plane (about
//! world Z), which is what 2D rigs need.

use glam::{Mat4, Quat, Vec2, Vec3};
use motion_sdk_spec::{AimAxis, Bend, Constraint, Dirty, Keep, Scene};

use crate::eval::NodeAnim;
use crate::graph::{trs, NodeIndex, SceneGraph};

/// What a change must touch for the rig to compile again. Faces (lipsync
/// tracks live in the timeline) compile with it.
#[cfg(not(feature = "face"))]
pub(crate) const DIRTY: Dirty = Dirty(Dirty::STRUCTURE.0 | Dirty::TRANSFORM.0 | Dirty::GEOMETRY.0);
#[cfg(feature = "face")]
pub(crate) const DIRTY: Dirty =
    Dirty(Dirty::STRUCTURE.0 | Dirty::TRANSFORM.0 | Dirty::GEOMETRY.0 | Dirty::TIMELINE.0);

/// Compiled rig operations in solve order.
#[derive(Debug, Clone, Default)]
pub struct Rig {
    ops: Vec<Op>,
    /// Lipsync mouths and `face` life (empty without them).
    #[cfg(feature = "face")]
    pub(crate) faces: crate::face::Faces,
}

#[derive(Debug, Clone)]
struct Op {
    kind: Kind,
    /// Nodes moved by each turned bone: `subs[k]` is bone k and everything
    /// under it (one entry for constraints).
    subs: Vec<Vec<u32>>,
}

#[derive(Debug, Clone)]
enum Kind {
    Ik {
        end: u32,
        /// Turned bones, root first.
        chain: Vec<u32>,
        target: u32,
        pole: Option<u32>,
        bend: Option<f32>,
        mix: f32,
        soft: f32,
        iterations: u32,
    },
    Attach {
        owner: u32,
        to: u32,
        /// Inverse of `to`'s rest-pose world matrix.
        unbind: Mat4,
        snap: bool,
        influence: f32,
    },
    Aim {
        owner: u32,
        at: u32,
        axis: Vec3,
        offset: f32,
        influence: f32,
    },
    Limit {
        owner: u32,
        range: [f32; 2],
        influence: f32,
    },
    LookAt {
        owner: u32,
        at: u32,
        axis: Vec3,
        up: Vec3,
        influence: f32,
    },
}

impl Op {
    /// The node this op turns (the top of everything it moves).
    fn moves(&self) -> u32 {
        match &self.kind {
            Kind::Ik { chain, .. } => chain[0],
            Kind::Attach { owner, .. }
            | Kind::Aim { owner, .. }
            | Kind::Limit { owner, .. }
            | Kind::LookAt { owner, .. } => *owner,
        }
    }

    /// Nodes outside the op that it reads.
    fn reads(&self) -> Vec<u32> {
        match &self.kind {
            Kind::Ik { target, pole, .. } => std::iter::once(*target).chain(*pole).collect(),
            Kind::Attach { to, .. } => vec![*to],
            Kind::Aim { at, .. } | Kind::LookAt { at, .. } => vec![*at],
            Kind::Limit { .. } => Vec::new(),
        }
    }
}

/// Longest `ik.chain` (the spec's limit).
const MAX_CHAIN: usize = 16;

fn pos(w: &[Mat4], i: u32) -> Vec3 {
    w[i as usize].w_axis.truncate()
}

/// Signed angle (radians, counter-clockwise positive) from `a` to `b`.
fn angle(a: Vec2, b: Vec2) -> f32 {
    a.perp_dot(b).atan2(a.dot(b))
}

/// Turn `nodes` by `q` about the world point `p`.
fn turn(w: &mut [Mat4], nodes: &[u32], p: Vec3, q: Quat) {
    if q.is_near_identity() {
        return;
    }
    let d = Mat4::from_translation(p) * Mat4::from_quat(q) * Mat4::from_translation(-p);
    for &j in nodes {
        w[j as usize] = d * w[j as usize];
    }
}

/// Ease a reach `d` into the chain length `len` over the last `s` units.
fn soften(d: f32, len: f32, s: f32) -> f32 {
    if s > 1e-6 && d > len - s {
        len - s * (-(d - (len - s)) / s).exp()
    } else {
        d
    }
}

/// Bend sign of a 2D chain: +1 counter-clockwise.
fn sign_of(bend: Option<f32>, pts: &[Vec2]) -> f32 {
    bend.unwrap_or_else(|| {
        let c: f32 = pts
            .windows(3)
            .map(|w| (w[1] - w[0]).perp_dot(w[2] - w[1]))
            .sum();
        if c < 0.0 {
            -1.0
        } else {
            1.0
        }
    })
}

impl Rig {
    /// Compile the rig of an expanded scene. `base` holds every node's
    /// keyed-free local pose (the rest pose `attach` offsets come from).
    pub fn compile(scene: &Scene, graph: &SceneGraph, base: &[NodeAnim]) -> Self {
        let n = graph.len();
        let up = |i: u32| graph.parents[i as usize];
        let under = |j: u32, r: u32| {
            let mut c = Some(j);
            while let Some(k) = c {
                if k == r {
                    return true;
                }
                c = up(k);
            }
            false
        };
        let subtree = |r: u32| -> Vec<u32> { (r..n as u32).filter(|&j| under(j, r)).collect() };
        // Rest pose, for attach offsets.
        let mut rest = vec![Mat4::IDENTITY; n];
        for i in 0..n {
            let a = &base[i];
            #[cfg_attr(not(feature = "layers"), allow(unused_mut))]
            let mut local = trs(a.position, a.rotation, a.scale);
            #[cfg(feature = "layers")]
            {
                local.w_axis.z += a.layer;
            }
            rest[i] = match graph.parents[i] {
                Some(p) => rest[p as usize] * local,
                None => local,
            };
        }
        let mut ops = Vec::new();
        for (i, id) in graph.ids.iter().enumerate() {
            let i = i as u32;
            let Some(node) = scene.nodes.get(id) else {
                continue;
            };
            if let Some(ik) = &node.ik {
                let want = (ik.chain.max(1) as usize).min(MAX_CHAIN);
                let mut chain = Vec::new();
                let mut c = up(i);
                while let Some(p) = c.filter(|_| chain.len() < want) {
                    chain.push(p);
                    c = up(p);
                }
                chain.reverse();
                let target = graph.index_of(&ik.target);
                let pole = ik.pole.as_deref().map(|p| graph.index_of(p));
                if let (Some(target), Some(pole)) = (target, pole.unwrap_or(Some(u32::MAX))) {
                    if chain.len() == want && !under(target, chain[0]) {
                        ops.push(Op {
                            subs: chain.iter().map(|&b| subtree(b)).collect(),
                            kind: Kind::Ik {
                                end: i,
                                chain,
                                target,
                                pole: (pole != u32::MAX).then_some(pole),
                                bend: ik.bend.map(|b| if b == Bend::Ccw { 1.0 } else { -1.0 }),
                                mix: ik.mix.clamp(0.0, 1.0),
                                soft: ik.soft.clamp(0.0, 0.5),
                                iterations: ik.iterations.clamp(1, 64),
                            },
                        });
                    }
                }
            }
            for c in &node.constrain {
                let other = match c {
                    Constraint::Attach(a) => graph.index_of(&a.to),
                    Constraint::Aim(a) => graph.index_of(&a.at),
                    Constraint::LookAt(a) => graph.index_of(&a.at),
                    Constraint::Limit(_) => Some(i),
                };
                let Some(o) = other.filter(|&o| o == i || !under(o, i)) else {
                    continue;
                };
                let kind = match c {
                    Constraint::Attach(a) if o != i => Kind::Attach {
                        owner: i,
                        to: o,
                        unbind: if rest[o as usize].determinant().abs() > 1e-12 {
                            rest[o as usize].inverse()
                        } else {
                            Mat4::IDENTITY
                        },
                        snap: a.keep == Keep::Snap,
                        influence: a.influence.clamp(0.0, 1.0),
                    },
                    Constraint::Aim(a) if o != i => Kind::Aim {
                        owner: i,
                        at: o,
                        axis: if a.axis == AimAxis::Y {
                            Vec3::Y
                        } else {
                            Vec3::X
                        },
                        offset: a.offset.to_radians(),
                        influence: a.influence.clamp(0.0, 1.0),
                    },
                    Constraint::LookAt(a) if o != i => Kind::LookAt {
                        owner: i,
                        at: o,
                        axis: Vec3::from(a.axis.vector()),
                        up: Vec3::from(a.up).try_normalize().unwrap_or(Vec3::Y),
                        influence: a.influence.clamp(0.0, 1.0),
                    },
                    Constraint::Limit(l) => Kind::Limit {
                        owner: i,
                        range: [l.rotation[0].to_radians(), l.rotation[1].to_radians()],
                        influence: l.influence.clamp(0.0, 1.0),
                    },
                    _ => continue,
                };
                ops.push(Op {
                    kind,
                    subs: vec![subtree(i)],
                });
            }
        }
        // Order: an op runs after ops on its ancestors and after ops that
        // move what it reads; loops fall back to node order.
        let deps: Vec<Vec<usize>> = ops
            .iter()
            .map(|a| {
                let m = a.moves();
                let reads = a.reads();
                ops.iter()
                    .enumerate()
                    .filter(|(_, b)| {
                        let r = b.moves();
                        (m != r && under(m, r)) || reads.iter().any(|&x| under(x, r))
                    })
                    .map(|(k, _)| k)
                    .collect()
            })
            .collect();
        let mut done = vec![false; ops.len()];
        let mut order = Vec::with_capacity(ops.len());
        while order.len() < ops.len() {
            let next = (0..ops.len())
                .find(|&k| !done[k] && deps[k].iter().all(|&d| done[d] || d == k))
                .or_else(|| (0..ops.len()).find(|&k| !done[k]));
            let Some(k) = next else { break };
            done[k] = true;
            order.push(k);
        }
        let mut slots: Vec<Option<Op>> = ops.into_iter().map(Some).collect();
        Self {
            ops: order.into_iter().filter_map(|k| slots[k].take()).collect(),
            #[cfg(feature = "face")]
            faces: crate::face::Faces::compile(scene, graph),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.ops.is_empty()
    }

    /// Solve every op on this frame's world matrices (`local` carries
    /// animated `ik_mix` values).
    pub fn apply(&self, w: &mut [Mat4], local: &[NodeAnim], parents: &[Option<NodeIndex>]) {
        for op in &self.ops {
            match &op.kind {
                Kind::Ik {
                    end,
                    chain,
                    target,
                    pole,
                    bend,
                    mix,
                    soft,
                    iterations,
                } => {
                    let mix = local[*end as usize].ik_mix.unwrap_or(*mix);
                    if mix <= 0.0 {
                        continue;
                    }
                    let t = pos(w, *target);
                    let pole = pole.map(|p| pos(w, p));
                    let ik = Chain {
                        bones: chain,
                        subs: &op.subs,
                        end: *end,
                        mix,
                        soft: *soft,
                        bend: *bend,
                    };
                    match (chain.len(), pole) {
                        (1, _) => ik.aim(w, t, pole.is_some()),
                        (2, None) => ik.two_bone_2d(w, t),
                        (2, Some(p)) => ik.two_bone_3d(w, t, p),
                        _ => ik.fabrik(w, t, pole, *iterations),
                    }
                }
                Kind::Attach {
                    owner,
                    to,
                    unbind,
                    snap,
                    influence,
                } => {
                    // As if parented to `to` in the rest pose: the owner's
                    // own motion still plays on top.
                    let cur = w[*owner as usize];
                    let mut offset = *unbind * cur;
                    if *snap {
                        offset.w_axis = Vec3::ZERO.extend(1.0);
                    }
                    let mut want = w[*to as usize] * offset;
                    if *influence < 1.0 {
                        let (s0, r0, t0) = cur.to_scale_rotation_translation();
                        let (s1, r1, t1) = want.to_scale_rotation_translation();
                        let k = *influence;
                        want = Mat4::from_scale_rotation_translation(
                            s0.lerp(s1, k),
                            r0.slerp(r1, k),
                            t0.lerp(t1, k),
                        );
                    }
                    if cur.determinant().abs() > 1e-12 {
                        let d = want * cur.inverse();
                        for &j in &op.subs[0] {
                            w[j as usize] = d * w[j as usize];
                        }
                    }
                }
                Kind::Aim {
                    owner,
                    at,
                    axis,
                    offset,
                    influence,
                } => {
                    let p = pos(w, *owner);
                    let have = w[*owner as usize].transform_vector3(*axis).truncate();
                    let want = Vec2::from_angle(*offset).rotate((pos(w, *at) - p).truncate());
                    if have.length_squared() > 1e-12 && want.length_squared() > 1e-12 {
                        let a = angle(have, want) * influence;
                        turn(w, &op.subs[0], p, Quat::from_rotation_z(a));
                    }
                }
                Kind::LookAt {
                    owner,
                    at,
                    axis,
                    up,
                    influence,
                } => {
                    let p = pos(w, *owner);
                    if let Some(q) = look_turn(&w[*owner as usize], *axis, pos(w, *at) - p, *up) {
                        turn(w, &op.subs[0], p, Quat::IDENTITY.slerp(q, *influence));
                    }
                }
                Kind::Limit {
                    owner,
                    range,
                    influence,
                } => {
                    let pw = parents[*owner as usize].map_or(Mat4::IDENTITY, |p| w[p as usize]);
                    if pw.determinant().abs() < 1e-12 {
                        continue;
                    }
                    let l = pw.inverse() * w[*owner as usize];
                    let a = l.x_axis.y.atan2(l.x_axis.x);
                    let d = (a.clamp(range[0], range[1]) - a) * influence;
                    let flip = pw.x_axis.x * pw.y_axis.y - pw.x_axis.y * pw.y_axis.x;
                    let d = if flip < 0.0 { -d } else { d };
                    turn(w, &op.subs[0], pos(w, *owner), Quat::from_rotation_z(d));
                }
            }
        }
    }
}

/// The world turn that points `m`'s local `axis` along `dir`, rolled so
/// its up axis (local +Y, or +Z when `axis` is along Y) is as close to
/// `up` as it can be. `None` when the target sits on the node.
fn look_turn(m: &Mat4, axis: Vec3, dir: Vec3, up: Vec3) -> Option<Quat> {
    let f = dir.try_normalize()?;
    let (_, have, _) = m.to_scale_rotation_translation();
    let local_up = if axis.y.abs() > 0.5 { Vec3::Z } else { Vec3::Y };
    // Up across the look direction; when looking straight along `up`,
    // keep the node's current up instead.
    let s = (up - f * up.dot(f))
        .try_normalize()
        .or_else(|| {
            let cur = have * local_up;
            (cur - f * cur.dot(f)).try_normalize()
        })
        .or_else(|| f.any_orthonormal_vector().try_normalize())?;
    let from = glam::Mat3::from_cols(axis, local_up, axis.cross(local_up));
    let to = glam::Mat3::from_cols(f, s, f.cross(s));
    let want = Quat::from_mat3(&(to * from.transpose())).normalize();
    Some((want * have.inverse()).normalize())
}

/// One IK chain being solved.
struct Chain<'a> {
    bones: &'a [u32],
    subs: &'a [Vec<u32>],
    end: u32,
    mix: f32,
    soft: f32,
    bend: Option<f32>,
}

impl Chain<'_> {
    /// Joint `k` (the end after the last bone).
    fn at(&self, w: &[Mat4], k: usize) -> Vec3 {
        pos(w, self.bones.get(k).copied().unwrap_or(self.end))
    }

    /// Turn bone `k` by `a` radians in the screen plane, scaled by mix.
    fn turn_z(&self, w: &mut [Mat4], k: usize, a: f32) {
        let p = self.at(w, k);
        turn(w, &self.subs[k], p, Quat::from_rotation_z(a * self.mix));
    }

    /// Turn bone `k` so it points from its joint along `dir` (3D).
    fn turn_toward(&self, w: &mut [Mat4], k: usize, have: Vec3, dir: Vec3) {
        let (Some(a), Some(b)) = (have.try_normalize(), dir.try_normalize()) else {
            return;
        };
        let q = Quat::IDENTITY.slerp(Quat::from_rotation_arc(a, b), self.mix);
        let p = self.at(w, k);
        turn(w, &self.subs[k], p, q);
    }

    /// One bone: point the end at the target.
    fn aim(&self, w: &mut [Mat4], t: Vec3, three_d: bool) {
        let (a, c) = (self.at(w, 0), self.at(w, 1));
        if three_d {
            self.turn_toward(w, 0, c - a, t - a);
        } else {
            let (v, u) = ((c - a).truncate(), (t - a).truncate());
            if v.length_squared() > 1e-12 && u.length_squared() > 1e-12 {
                self.turn_z(w, 0, angle(v, u));
            }
        }
    }

    /// Where the middle joint and the end go for a two-bone reach from
    /// `a` toward `t`, bending toward `side` (a unit vector across the
    /// reach): `(mid, end)`.
    fn reach(
        &self,
        a: Vec3,
        t: Vec3,
        l1: f32,
        l2: f32,
        fallback: Vec3,
        side: impl Fn(Vec3) -> Vec3,
    ) -> (Vec3, Vec3) {
        let raw = (t - a).length();
        let u = (t - a).try_normalize().unwrap_or(fallback);
        let len = l1 + l2;
        let d = soften(raw, len, self.soft * len).clamp((l1 - l2).abs() + 1e-6, len);
        let x = (l1 * l1 - l2 * l2 + d * d) / (2.0 * d);
        let h = (l1 * l1 - x * x).max(0.0).sqrt();
        (a + u * x + side(u) * h, a + u * d)
    }

    fn two_bone_2d(&self, w: &mut [Mat4], t: Vec3) {
        let flat = |v: Vec3| v.truncate().extend(0.0);
        let (a, b, c) = (
            flat(self.at(w, 0)),
            flat(self.at(w, 1)),
            flat(self.at(w, 2)),
        );
        let (l1, l2) = ((b - a).length(), (c - b).length());
        if l1 < 1e-6 || l2 < 1e-6 {
            return;
        }
        let s = sign_of(self.bend, &[a.truncate(), b.truncate(), c.truncate()]);
        let fallback = (c - a).try_normalize().unwrap_or(Vec3::X);
        // Counter-clockwise bends put the middle joint on the reach's right.
        let (mid, e) = self.reach(a, flat(t), l1, l2, fallback, |u| {
            Vec3::new(u.y, -u.x, 0.0) * s
        });
        let t1 = angle((b - a).truncate(), (mid - a).truncate());
        let c_full = a + Quat::from_rotation_z(t1) * (c - a);
        let t2 = angle((c_full - mid).truncate(), (e - mid).truncate());
        self.turn_z(w, 0, t1);
        self.turn_z(w, 1, t2);
    }

    fn two_bone_3d(&self, w: &mut [Mat4], t: Vec3, pole: Vec3) {
        let (a, b, c) = (self.at(w, 0), self.at(w, 1), self.at(w, 2));
        let (l1, l2) = ((b - a).length(), (c - b).length());
        if l1 < 1e-6 || l2 < 1e-6 {
            return;
        }
        let fallback = (c - a).try_normalize().unwrap_or(Vec3::X);
        let (mid, e) = self.reach(a, t, l1, l2, fallback, |u| {
            let across = |v: Vec3| (v - u * v.dot(u)).try_normalize();
            across(pole - a)
                .or_else(|| across(b - a))
                .unwrap_or_else(|| u.any_orthonormal_vector())
        });
        let q1 = Quat::from_rotation_arc((b - a).normalize(), (mid - a).normalize());
        let q2 = Quat::from_rotation_arc((q1 * (c - b)).normalize(), (e - mid).normalize());
        self.turn_toward(w, 0, b - a, mid - a);
        let k = Quat::IDENTITY.slerp(q2, self.mix);
        let p = self.at(w, 1);
        turn(w, &self.subs[1], p, k);
    }

    /// FABRIK (Aristidou and Lasenby, 2011) for longer chains.
    fn fabrik(&self, w: &mut [Mat4], t: Vec3, pole: Option<Vec3>, iterations: u32) {
        let n = self.bones.len();
        let flat = |v: Vec3| {
            if pole.is_some() {
                v
            } else {
                v.truncate().extend(0.0)
            }
        };
        // On the stack: the per-frame path doesn't allocate (chains are at
        // most 16 bones).
        if n > MAX_CHAIN {
            return;
        }
        let mut p = [Vec3::ZERO; MAX_CHAIN + 1];
        let mut lens = [0.0f32; MAX_CHAIN];
        for (k, v) in p[..=n].iter_mut().enumerate() {
            *v = flat(self.at(w, k));
        }
        for (l, s) in lens.iter_mut().zip(p[..=n].windows(2)) {
            *l = (s[1] - s[0]).length();
        }
        let total: f32 = lens[..n].iter().sum();
        if lens[..n].iter().any(|l| *l < 1e-6) {
            return;
        }
        let t = flat(t);
        let root = p[0];
        if pole.is_none() {
            // A straight chain can't choose a side: nudge its inner joints
            // the way it should bend.
            let mut pts = [Vec2::ZERO; MAX_CHAIN + 1];
            for (q, v) in pts.iter_mut().zip(&p[..=n]) {
                *q = v.truncate();
            }
            let s = sign_of(self.bend, &pts[..=n]);
            let dir = (p[n] - p[0]).truncate().normalize_or(Vec2::X);
            for k in 1..n {
                let bent = (p[k] - p[k - 1])
                    .truncate()
                    .perp_dot((p[k + 1] - p[k]).truncate());
                if bent.abs() < 1e-3 * lens[k] * lens[k - 1]
                    || self.bend.is_some_and(|b| b * bent < 0.0)
                {
                    p[k] += Vec3::new(dir.y, -dir.x, 0.0) * s * 0.1 * lens[k - 1];
                }
            }
        }
        if (t - root).length() >= total {
            let u = (t - root).normalize_or(Vec3::X);
            for k in 0..n {
                p[k + 1] = p[k] + u * lens[k];
            }
        } else {
            for _ in 0..iterations {
                p[n] = t;
                for k in (0..n).rev() {
                    p[k] = p[k + 1] + (p[k] - p[k + 1]).normalize_or(Vec3::X) * lens[k];
                }
                p[0] = root;
                for k in 0..n {
                    p[k + 1] = p[k] + (p[k + 1] - p[k]).normalize_or(Vec3::X) * lens[k];
                }
                if (p[n] - t).length() < 1e-4 * total {
                    break;
                }
            }
        }
        for k in 0..n {
            let have = flat(self.at(w, k + 1)) - flat(self.at(w, k));
            let want = p[k + 1] - p[k];
            if pole.is_some() {
                self.turn_toward(w, k, have, want);
            } else if have.length_squared() > 1e-12 {
                self.turn_z(w, k, angle(have.truncate(), want.truncate()));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::eval::Evaluator;
    use glam::Vec3;
    use motion_sdk_spec::Scene;

    /// A two-bone leg hanging from the origin (hip, knee at y -1, ankle at
    /// y -2) reaching for `goal`, with `ik` and extra JSON spliced in.
    fn leg(goal: [f32; 3], ik: &str, extra: &str) -> Scene {
        let json = format!(
            r#"{{"nodes": {{
                "thigh": {{}},
                "shin": {{"parent": "thigh", "transform": {{"position": [0, -1, 0]}}}},
                "foot": {{"parent": "shin", "transform": {{"position": [0, -1, 0]}}, "ik": {{"target": "goal"{ik}}}}},
                "goal": {{"transform": {{"position": [{}, {}, {}]}}}}{extra}
            }}}}"#,
            goal[0], goal[1], goal[2]
        );
        serde_json::from_str(&json).unwrap()
    }

    fn at(e: &mut Evaluator, t: f64, id: &str) -> Vec3 {
        let i = e.graph().index_of(id).unwrap() as usize;
        e.evaluate(t).world[i].w_axis.truncate()
    }

    fn near(a: Vec3, b: Vec3, tol: f32) {
        assert!((a - b).length() < tol, "{a} vs {b}");
    }

    #[test]
    fn two_bone_reaches_and_keeps_bone_lengths() {
        let mut e = Evaluator::new(&leg([0.6, -1.5, 0.0], "", ""));
        let (hip, knee, ankle) = (
            at(&mut e, 0.0, "thigh"),
            at(&mut e, 0.0, "shin"),
            at(&mut e, 0.0, "foot"),
        );
        near(ankle, Vec3::new(0.6, -1.5, 0.0), 1e-4);
        assert!(((knee - hip).length() - 1.0).abs() < 1e-4);
        assert!(((ankle - knee).length() - 1.0).abs() < 1e-4);
    }

    #[test]
    fn unreachable_goals_straighten_toward_them() {
        let mut e = Evaluator::new(&leg([3.0, 0.0, 0.0], "", ""));
        near(at(&mut e, 0.0, "shin"), Vec3::new(1.0, 0.0, 0.0), 1e-3);
        near(at(&mut e, 0.0, "foot"), Vec3::new(2.0, 0.0, 0.0), 1e-3);
    }

    #[test]
    fn bend_picks_the_side() {
        // Reaching down: a counter-clockwise knee goes to -x (the leg's
        // right as it points down), a clockwise one to +x.
        let mut ccw = Evaluator::new(&leg([0.0, -1.2, 0.0], r#", "bend": "ccw""#, ""));
        let mut cw = Evaluator::new(&leg([0.0, -1.2, 0.0], r#", "bend": "cw""#, ""));
        assert!(at(&mut ccw, 0.0, "shin").x < -0.5);
        assert!(at(&mut cw, 0.0, "shin").x > 0.5);
        near(at(&mut cw, 0.0, "foot"), Vec3::new(0.0, -1.2, 0.0), 1e-4);
        // Unset: keeps the keyed pose's bend (here keyed clockwise).
        let mut s = leg([0.0, -1.2, 0.0], "", "");
        s.nodes.get_mut("shin").unwrap().transform.rotation = [0.0, 0.0, -20.0];
        let mut e = Evaluator::new(&s);
        assert!(at(&mut e, 0.0, "shin").x > 0.5);
    }

    #[test]
    fn pole_bends_the_knee_toward_it_in_3d() {
        let extra = r#", "knee_hint": {"transform": {"position": [0, -1, 2]}}"#;
        let mut e = Evaluator::new(&leg([0.0, -1.4, 0.3], r#", "pole": "knee_hint""#, extra));
        near(at(&mut e, 0.0, "foot"), Vec3::new(0.0, -1.4, 0.3), 1e-4);
        assert!(at(&mut e, 0.0, "shin").z > 0.5);
    }

    #[test]
    fn soft_stops_short_of_full_reach() {
        let mut hard = Evaluator::new(&leg([1.0, -1.7, 0.0], "", ""));
        let mut soft = Evaluator::new(&leg([1.0, -1.7, 0.0], r#", "soft": 0.2"#, ""));
        let goal = Vec3::new(1.0, -1.7, 0.0);
        near(at(&mut hard, 0.0, "foot"), goal, 1e-4);
        let gap = (at(&mut soft, 0.0, "foot") - goal).length();
        assert!(gap > 0.01 && gap < 0.2, "{gap}");
        // Close goals are untouched by softness.
        let mut close = Evaluator::new(&leg([0.5, -1.0, 0.0], r#", "soft": 0.2"#, ""));
        near(at(&mut close, 0.0, "foot"), Vec3::new(0.5, -1.0, 0.0), 1e-4);
    }

    #[test]
    fn mix_and_ik_mix_tracks_blend_with_the_keyed_pose() {
        let mut off = Evaluator::new(&leg([1.0, -1.0, 0.0], r#", "mix": 0"#, ""));
        near(at(&mut off, 0.0, "foot"), Vec3::new(0.0, -2.0, 0.0), 1e-5);
        let mut s = leg([1.0, -1.0, 0.0], "", "");
        s.timeline = serde_json::from_str(
            r#"{"duration": 2, "loop": "once", "tracks": {"m": {"target": "foot", "property": "ik_mix",
                "keyframes": [{"t": 0, "value": 0, "easing": "linear"}, {"t": 2, "value": 1}]}}}"#,
        )
        .unwrap();
        let mut e = Evaluator::new(&s);
        near(at(&mut e, 0.0, "foot"), Vec3::new(0.0, -2.0, 0.0), 1e-5);
        near(at(&mut e, 2.0, "foot"), Vec3::new(1.0, -1.0, 0.0), 1e-4);
        let mid = at(&mut e, 1.0, "foot");
        assert!(mid.x > 0.2 && mid.x < 0.9, "{mid}");
    }

    #[test]
    fn fabrik_converges_on_long_chains() {
        let mut nodes = String::from(r#""b0": {}"#);
        for k in 1..=5 {
            nodes += &format!(
                r#", "b{k}": {{"parent": "b{}", "transform": {{"position": [0.5, 0, 0]}}}}"#,
                k - 1
            );
        }
        let json = format!(
            r#"{{"nodes": {{{nodes}, "goal": {{"transform": {{"position": [1.2, 1.1, 0]}}}}}}}}"#
        );
        let mut s: Scene = serde_json::from_str(&json).unwrap();
        s.nodes.get_mut("b5").unwrap().ik =
            Some(serde_json::from_str(r#"{"target": "goal", "chain": 5}"#).unwrap());
        let mut e = Evaluator::new(&s);
        near(at(&mut e, 0.0, "b5"), Vec3::new(1.2, 1.1, 0.0), 2.5e-3);
        let f = e.evaluate(0.0);
        for k in 1..=5 {
            let i = |n: &str| e.graph().index_of(n).unwrap() as usize;
            let a = f.world[i(&format!("b{}", k - 1))].w_axis;
            let b = f.world[i(&format!("b{k}"))].w_axis;
            assert!(((b - a).length() - 0.5).abs() < 1e-4);
        }
        // Out of reach: straight toward the goal.
        s.nodes.get_mut("goal").unwrap().transform.position = [0.0, 10.0, 0.0];
        let mut e = Evaluator::new(&s);
        near(at(&mut e, 0.0, "b5"), Vec3::new(0.0, 2.5, 0.0), 1e-3);
    }

    fn rig(nodes: &str) -> Evaluator {
        let s: Scene = serde_json::from_str(&format!(r#"{{"nodes": {{{nodes}}}}}"#)).unwrap();
        Evaluator::new(&s)
    }

    #[test]
    fn attach_follows_with_its_rest_offset_and_influence() {
        let hand = r#""hand": {"transform": {"position": [0, 0, 0]}}, "hold": {}, "#;
        for (influence, want) in [
            (1.0, Vec3::new(3.0, 1.0, 0.0)),
            (0.5, Vec3::new(2.0, 0.5, 0.0)),
        ] {
            let json = format!(
                r#"{{"nodes": {{{hand}"spear": {{"transform": {{"position": [1, 0, 0]}},
                    "constrain": [{{"attach": {{"to": "hand", "influence": {influence}}}}}]}}}},
                    "timeline": {{"duration": 1, "loop": "once", "tracks": {{"h": {{"target": "hand", "property": "position",
                    "keyframes": [{{"t": 0, "value": [0, 0, 0], "easing": "linear"}}, {{"t": 1, "value": [2, 1, 0]}}]}}}}}}}}"#
            );
            let mut e = Evaluator::new(&serde_json::from_str(&json).unwrap());
            near(at(&mut e, 0.0, "spear"), Vec3::new(1.0, 0.0, 0.0), 1e-5);
            near(at(&mut e, 1.0, "spear"), want, 1e-4);
        }
        // Snap: lands on the target.
        let mut e = rig(
            r#""hand": {"transform": {"position": [2, 2, 0], "rotation": [0, 0, 90]}},
               "spear": {"transform": {"position": [1, 0, 0]}, "constrain": [{"attach": {"to": "hand", "keep": "snap"}}]},
               "tip": {"parent": "spear", "transform": {"position": [1, 0, 0]}}"#,
        );
        near(at(&mut e, 0.0, "spear"), Vec3::new(2.0, 2.0, 0.0), 1e-5);
        // Children ride along; snap keeps the rest turn (unturned here).
        near(at(&mut e, 0.0, "tip"), Vec3::new(3.0, 2.0, 0.0), 1e-4);
    }

    #[test]
    fn aim_turns_toward_and_limit_clamps() {
        let mut e = rig(
            r#""eye": {"constrain": [{"aim": {"at": "fly"}}]}, "fly": {"transform": {"position": [0, 3, 0]}},
               "pupil": {"parent": "eye", "transform": {"position": [1, 0, 0]}}"#,
        );
        near(at(&mut e, 0.0, "pupil"), Vec3::new(0.0, 1.0, 0.0), 1e-5);
        let mut half = rig(
            r#""eye": {"constrain": [{"aim": {"at": "fly", "influence": 0.5}}]}, "fly": {"transform": {"position": [0, 3, 0]}},
               "pupil": {"parent": "eye", "transform": {"position": [1, 0, 0]}}"#,
        );
        let h = std::f32::consts::FRAC_1_SQRT_2;
        near(at(&mut half, 0.0, "pupil"), Vec3::new(h, h, 0.0), 1e-5);
        let mut lim = rig(
            r#""arm": {"transform": {"rotation": [0, 0, 80]}, "constrain": [{"limit": {"rotation": [-30, 30]}}]},
               "tip": {"parent": "arm", "transform": {"position": [1, 0, 0]}}"#,
        );
        let a = 30f32.to_radians();
        near(
            at(&mut lim, 0.0, "tip"),
            Vec3::new(a.cos(), a.sin(), 0.0),
            1e-5,
        );
        let mut soft = rig(
            r#""arm": {"transform": {"rotation": [0, 0, 80]}, "constrain": [{"limit": {"rotation": [-30, 30], "influence": 0.5}}]},
               "tip": {"parent": "arm", "transform": {"position": [1, 0, 0]}}"#,
        );
        let a = 55f32.to_radians();
        near(
            at(&mut soft, 0.0, "tip"),
            Vec3::new(a.cos(), a.sin(), 0.0),
            1e-5,
        );
    }

    /// A head at `head` (JSON transform) with a `nose` child one unit along
    /// +Z and a `crown` one unit along +Y, looking at `fly`.
    fn head(look: &str, fly: [f32; 3], head: &str) -> Evaluator {
        rig(&format!(
            r#""head": {{"transform": {head}, "constrain": [{{"look_at": {look}}}]}},
               "fly": {{"transform": {{"position": [{}, {}, {}]}}}},
               "nose": {{"parent": "head", "transform": {{"position": [0, 0, 1]}}}},
               "crown": {{"parent": "head", "transform": {{"position": [0, 1, 0]}}}},
               "chin": {{"parent": "head", "transform": {{"position": [0, 0, -1]}}}}"#,
            fly[0], fly[1], fly[2]
        ))
    }

    #[test]
    fn look_at_points_an_axis_in_3d_and_keeps_up() {
        let h = std::f32::consts::FRAC_1_SQRT_2;
        let look = r#"{"at": "fly"}"#;
        let mut e = head(look, [3.0, 0.0, 0.0], "{}");
        near(at(&mut e, 0.0, "nose"), Vec3::X, 1e-5);
        near(at(&mut e, 0.0, "crown"), Vec3::Y, 1e-5);
        // Up and over: it pitches, and the crown tips back to stay up.
        let mut e = head(look, [0.0, 3.0, 3.0], "{}");
        near(at(&mut e, 0.0, "nose"), Vec3::new(0.0, h, h), 1e-5);
        near(at(&mut e, 0.0, "crown"), Vec3::new(0.0, h, -h), 1e-5);
        // From a rolled, moved start pose: the result is the same turn.
        let mut e = head(
            look,
            [4.0, 1.0, 0.0],
            r#"{"position": [1, 1, 0], "rotation": [30, -70, 45]}"#,
        );
        near(at(&mut e, 0.0, "nose"), Vec3::new(2.0, 1.0, 0.0), 1e-4);
        near(at(&mut e, 0.0, "crown"), Vec3::new(1.0, 2.0, 0.0), 1e-4);
        // Straight up: the nose points up, the crown stays across it.
        let mut e = head(look, [0.0, 5.0, 0.0], "{}");
        near(at(&mut e, 0.0, "nose"), Vec3::Y, 1e-5);
        let c = at(&mut e, 0.0, "crown");
        assert!((c.length() - 1.0).abs() < 1e-4 && c.y.abs() < 1e-4, "{c}");
        // Influence 0.5 turns halfway.
        let mut e = head(r#"{"at": "fly", "influence": 0.5}"#, [3.0, 0.0, 0.0], "{}");
        near(at(&mut e, 0.0, "nose"), Vec3::new(h, 0.0, h), 1e-5);
        // Cameras and lights look down -Z, and `up` picks the roll.
        let mut e = head(
            r#"{"at": "fly", "axis": "neg_z", "up": [1, 0, 0]}"#,
            [0.0, 0.0, -5.0],
            "{}",
        );
        near(at(&mut e, 0.0, "chin"), Vec3::NEG_Z, 1e-5);
        near(at(&mut e, 0.0, "crown"), Vec3::X, 1e-5);
    }

    #[test]
    fn look_at_follows_a_keyed_target_every_frame() {
        let mut s: Scene = serde_json::from_str(
            r#"{"nodes": {"head": {"constrain": [{"look_at": {"at": "fly"}}]},
                "fly": {"transform": {"position": [0, 0, 3]}},
                "nose": {"parent": "head", "transform": {"position": [0, 0, 1]}}}}"#,
        )
        .unwrap();
        s.timeline = serde_json::from_str(
            r#"{"duration": 1, "loop": "once", "tracks": {"f": {"target": "fly", "property": "position",
                "keyframes": [{"t": 0, "value": [0, 0, 3]}, {"t": 1, "value": [-3, 0, 0]}]}}}"#,
        )
        .unwrap();
        let mut e = Evaluator::new(&s);
        near(at(&mut e, 0.0, "nose"), Vec3::Z, 1e-5);
        near(at(&mut e, 1.0, "nose"), Vec3::NEG_X, 1e-5);
        let mid = at(&mut e, 0.5, "nose");
        near(mid, Vec3::new(-1.0, 0.0, 1.0).normalize(), 1e-3);
    }

    #[test]
    fn ops_run_after_what_moves_their_inputs() {
        // The spear attaches to the foot, which IK moves: it must follow
        // the solved foot, not the keyed one.
        // (Named to sort before the leg, so only the ordering gets it right.)
        let s = leg(
            [0.6, -1.5, 0.0],
            "",
            r#", "a_spear": {"transform": {"position": [0, -2, 0]}, "constrain": [{"attach": {"to": "foot"}}]}"#,
        );
        let mut e = Evaluator::new(&s);
        near(at(&mut e, 0.0, "a_spear"), Vec3::new(0.6, -1.5, 0.0), 1e-4);
    }

    #[test]
    fn plant_holds_the_goal_and_the_foot_with_it() {
        let mut s = leg([0.0, -1.5, 0.0], "", "");
        s.nodes.get_mut("goal").unwrap().plant = vec![[0.25, 0.75]];
        s.ground = Some(serde_json::from_str(r#"{"y": -1.6}"#).unwrap());
        s.timeline = serde_json::from_str(
            r#"{"duration": 1, "loop": "once", "tracks": {"g": {"target": "goal", "property": "position", "curve": "smooth",
                "keyframes": [{"t": 0, "value": [-0.5, -1.5, 0]}, {"t": 0.5, "value": [0, -1.8, 0]}, {"t": 1, "value": [0.5, -1.4, 0]}]}}}"#,
        )
        .unwrap();
        let mut e = Evaluator::new(&s);
        let held = at(&mut e, 0.25, "foot");
        for k in 0..=10 {
            let t = 0.25 + 0.05 * k as f64;
            near(at(&mut e, t, "foot"), held, 1e-4);
        }
        // Ground: never below it.
        for k in 0..=20 {
            assert!(at(&mut e, k as f64 * 0.05, "goal").y >= -1.6 - 1e-5);
        }
        // Outside windows the goal moves.
        assert!((at(&mut e, 1.0, "foot") - held).length() > 0.1);
    }
}
