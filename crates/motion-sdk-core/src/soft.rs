//! PhysHand-style layered skin–flesh–bone XPBD soft tissue solver.
//!
//! Each `Node.soft` wraps a rigid or kinematic phalanx/pad with a closed
//! parametric surface mesh (`(rings + 1) × (sectors + 1)`). During compile-time
//! baking, surface vertices are tethered to the moving bone pose via compliant
//! flesh constraints, coupled laterally by skin-layer XPBD distance constraints,
//! and deflected by external rigid bodies and the ground with volume-preserving
//! lateral bulging. Playback interpolates baked node-local frames with zero
//! per-frame allocations.

use glam::{Mat4, Quat, Vec3};
use motion_sdk_spec::{Geometry, Scene, SoftTissue};

use crate::eval::SoftFrame;
use crate::flood::Solid;
use crate::graph::{NodeIndex, SceneGraph};

/// Record every 2 physics ticks (60 Hz at 120 Hz simulation rate).
pub(crate) const RECORD_EVERY: usize = 2;

/// Small skin contact offset to avoid z-fighting against rigid colliders.
const SKIN_EPS: f32 = 0.002;

#[derive(Debug, Clone, Copy)]
struct SkinEdge {
    a: usize,
    b: usize,
    rest: f32,
}

/// Baked soft tissue vertex frames in node-local space.
#[derive(Debug, Clone)]
pub(crate) struct BakedSoft {
    node: NodeIndex,
    rings: u32,
    sectors: u32,
    /// Per-recorded-frame vertex positions in node-local space.
    frames: Vec<Vec<[f32; 3]>>,
}

impl BakedSoft {
    /// Sample the deformed soft tissue at timeline time `t`, reusing `out`
    /// without allocating once warmed up.
    pub(crate) fn sample(&self, t: f64, rate: f64, out: &mut SoftFrame) {
        out.node = self.node;
        out.rings = self.rings;
        out.sectors = self.sectors;
        if self.frames.is_empty() {
            out.positions.clear();
            return;
        }
        let f = (t.max(0.0)) * rate / RECORD_EVERY as f64;
        let i = (f.floor() as usize).min(self.frames.len() - 1);
        let j = (i + 1).min(self.frames.len() - 1);
        let u = (f - i as f64).clamp(0.0, 1.0) as f32;
        let a = &self.frames[i];
        let b = &self.frames[j];
        out.positions.resize(a.len(), [0.0; 3]);
        for k in 0..a.len() {
            out.positions[k] = [
                a[k][0] + (b[k][0] - a[k][0]) * u,
                a[k][1] + (b[k][1] - a[k][1]) * u,
                a[k][2] + (b[k][2] - a[k][2]) * u,
            ];
        }
    }
}

/// Live XPBD simulation state for one `Node.soft` pad during baking.
pub(crate) struct SoftSim {
    node: NodeIndex,
    rings: usize,
    sectors: usize,
    compliance: f32,
    damping: f32,
    thickness: f32,
    bulge: f32,
    dorsal_stiff: bool,
    substeps: usize,
    ground: Option<f32>,
    /// Local-space rest positions (unscaled node-local coordinates).
    rest_local: Vec<Vec3>,
    /// Local-space outward unit normals.
    rest_normal: Vec<Vec3>,
    /// Per-vertex compliance multiplier (dorsal/nail side is stiff when enabled).
    vert_compliance: Vec<f32>,
    /// Skin-layer structural edges connecting neighboring vertices.
    edges: Vec<SkinEdge>,
    /// Current world-space vertex positions.
    pos: Vec<Vec3>,
    /// Current world-space vertex velocities.
    vel: Vec<Vec3>,
    /// Scratch buffer for world-space bone anchors.
    anchors: Vec<Vec3>,
    /// Scratch buffer for world-space outward normals.
    world_normals: Vec<Vec3>,
    /// Scratch buffer tracking whether vertex `i` was in contact this substep.
    in_contact: Vec<bool>,
    /// Scratch buffer for previous substep positions.
    prev: Vec<Vec3>,
    /// Recorded node-local frames.
    frames: Vec<Vec<[f32; 3]>>,
}

impl SoftSim {
    pub(crate) fn new(
        scene: &Scene,
        graph: &SceneGraph,
        node: NodeIndex,
        soft: &SoftTissue,
        world0: &[Mat4],
    ) -> Self {
        let rings = soft.segments.clamp(8, 32) as usize;
        let sectors = rings;
        let params = soft.resolved_params();
        let id = &graph.ids[node as usize];
        let geom = scene
            .nodes
            .get(id)
            .and_then(|n| n.mesh.as_ref())
            .map(|m| &m.geometry);

        let nx = sectors + 1;
        let ny = rings + 1;
        let n = nx * ny;
        let mut rest_local = Vec::with_capacity(n);
        let mut rest_normal = Vec::with_capacity(n);
        let mut vert_compliance = Vec::with_capacity(n);

        for r in 0..ny {
            let v = r as f32 / rings as f32;
            let theta = v * std::f32::consts::PI;
            let sin_t = theta.sin();
            let cos_t = theta.cos();
            for c in 0..nx {
                let u = c as f32 / sectors as f32;
                let phi = u * std::f32::consts::TAU;
                let dir = Vec3::new(sin_t * phi.cos(), cos_t, sin_t * phi.sin());
                let (lp, ln) = sample_surface(geom, dir);
                // Dorsal backing (+Z) stays stiff like a fingernail when `dorsal_stiff` is on.
                let mult = if params.dorsal_stiff && ln.z > 0.15 {
                    0.04
                } else {
                    1.0
                };
                rest_local.push(lp);
                rest_normal.push(ln);
                vert_compliance.push(params.compliance * mult);
            }
        }

        let m0 = world0[node as usize];
        let (_, r0, _) = m0.to_scale_rotation_translation();
        let pos: Vec<Vec3> = rest_local.iter().map(|&p| m0.transform_point3(p)).collect();
        let world_normals: Vec<Vec3> = rest_normal
            .iter()
            .map(|&n| (r0 * n).normalize_or(Vec3::Y))
            .collect();

        // Build skin-layer structural edges in world-scale rest lengths.
        let mut edges = Vec::with_capacity(rings * sectors * 2);
        for r in 0..ny {
            for c in 0..sectors {
                let a = r * nx + c;
                let b = a + 1;
                let rest = (pos[b] - pos[a]).length();
                if rest > 1e-5 {
                    edges.push(SkinEdge { a, b, rest });
                }
            }
        }
        for r in 0..rings {
            for c in 0..sectors {
                let a = r * nx + c;
                let b = (r + 1) * nx + c;
                let rest = (pos[b] - pos[a]).length();
                if rest > 1e-5 {
                    edges.push(SkinEdge { a, b, rest });
                }
            }
        }

        Self {
            node,
            rings,
            sectors,
            compliance: params.compliance,
            damping: params.damping,
            thickness: params.thickness,
            bulge: params.bulge,
            dorsal_stiff: params.dorsal_stiff,
            substeps: soft.substeps.clamp(1, 16) as usize,
            ground: scene.physics.ground,
            rest_local,
            rest_normal,
            vert_compliance,
            edges,
            anchors: pos.clone(),
            prev: pos.clone(),
            pos,
            vel: vec![Vec3::ZERO; n],
            world_normals,
            in_contact: vec![false; n],
            frames: Vec::new(),
        }
    }

    pub(crate) fn node(&self) -> NodeIndex {
        self.node
    }

    /// Record the current deformed mesh in node-local space.
    pub(crate) fn record(&mut self, world_mat: Mat4) {
        let inv = world_mat.inverse();
        let mut frame = Vec::with_capacity(self.pos.len());
        for &p in &self.pos {
            let lp = inv.transform_point3(p);
            frame.push([lp.x, lp.y, lp.z]);
        }
        self.frames.push(frame);
    }

    /// Advance the layered skin–flesh–bone XPBD solver by `dt` given the
    /// carrier bone's current world matrix and all active rigid-body colliders
    /// (`(node_index, solid)`).
    pub(crate) fn step(&mut self, dt: f32, bone_world: Mat4, solids: &[(NodeIndex, Solid)]) {
        let (_, bone_rot, _) = bone_world.to_scale_rotation_translation();
        let n = self.pos.len();
        for i in 0..n {
            self.anchors[i] = bone_world.transform_point3(self.rest_local[i]);
            self.world_normals[i] = (bone_rot * self.rest_normal[i]).normalize_or(Vec3::Y);
        }

        let h = dt / self.substeps as f32;
        let h2 = h * h;
        let damp = (1.0 - self.damping).clamp(0.0, 1.0);
        let skin_alpha = (self.compliance * 0.45) / h2;
        let nx = self.sectors + 1;

        for _ in 0..self.substeps {
            for i in 0..n {
                self.prev[i] = self.pos[i];
                self.pos[i] += self.vel[i] * h;
                self.in_contact[i] = false;
            }

            // 1. Flesh layer: compliant XPBD anchor tether to moving bone pose.
            for i in 0..n {
                let alpha = self.vert_compliance[i] / h2;
                let w = 1.0 / (1.0 + alpha);
                let delta = (self.anchors[i] - self.pos[i]) * w;
                self.pos[i] += delta;
            }

            // 2. Skin layer: lateral surface tension spreads indentation smoothly.
            for edge in &self.edges {
                let d = self.pos[edge.b] - self.pos[edge.a];
                let len = d.length();
                if len < 1e-6 {
                    continue;
                }
                let err = len - edge.rest;
                let corr = (d / len) * (err / (2.0 + skin_alpha));
                self.pos[edge.a] += corr;
                self.pos[edge.b] -= corr;
            }

            // 3. External rigid-body and ground contact projection.
            let mut total_compression = 0.0f32;
            let mut contact_count = 0usize;
            for i in 0..n {
                let mut p = self.pos[i];
                let mut hit = false;

                if let Some(gy) = self.ground {
                    if p.y < gy + SKIN_EPS {
                        p.y = gy + SKIN_EPS;
                        hit = true;
                    }
                }

                for &(s_node, solid) in solids {
                    if s_node == self.node {
                        continue;
                    }
                    if let Some(pushed) = project_out_of_solid(p, solid) {
                        p = pushed;
                        hit = true;
                    }
                }

                if hit {
                    // Clamp maximum flesh compression to `thickness` so skin never
                    // collapses inside the rigid bone core.
                    let disp = p - self.anchors[i];
                    let inward = -disp.dot(self.world_normals[i]);
                    if inward > self.thickness {
                        p += self.world_normals[i] * (inward - self.thickness);
                    }
                    total_compression += inward.clamp(0.0, self.thickness);
                    contact_count += 1;
                    self.in_contact[i] = true;
                    self.pos[i] = p;
                }
            }

            // 4. Volume-preserving lateral bulge: gently bias non-contacting
            // compliant skin toward a bounded outward target (never injecting
            // unbounded velocity across substeps).
            if self.bulge > 0.0 && contact_count > 0 {
                let mean_comp = (total_compression / contact_count as f32).min(self.thickness);
                let max_bulge = (mean_comp * self.bulge * 0.45).min(self.thickness * 0.6);
                for i in 0..n {
                    if self.in_contact[i] {
                        continue;
                    }
                    if self.dorsal_stiff && self.rest_normal[i].z > 0.15 {
                        continue;
                    }
                    let target = self.anchors[i] + self.world_normals[i] * max_bulge;
                    let pull = (target - self.pos[i]) * 0.25;
                    self.pos[i] += pull;
                }
            }

            // Hard safety clamp: keep every skin vertex within 1.25 * thickness of its bone anchor.
            let max_disp = self.thickness * 1.25;
            let max_disp2 = max_disp * max_disp;
            for i in 0..n {
                let d = self.pos[i] - self.anchors[i];
                let d2 = d.length_squared();
                if d2 > max_disp2 && d2 > 1e-12 {
                    self.pos[i] = self.anchors[i] + d * (max_disp / d2.sqrt());
                }
            }

            // Keep UV seam column (c == sectors) welded to c == 0.
            for r in 0..=self.rings {
                let first = r * nx;
                let last = first + self.sectors;
                self.pos[last] = self.pos[first];
            }

            // Update velocities with viscous flesh damping.
            for i in 0..n {
                let mut v = (self.pos[i] - self.prev[i]) / h;
                if self.in_contact[i] {
                    v *= 0.65;
                }
                self.vel[i] = v * damp;
            }
        }
    }

    pub(crate) fn finish(self) -> BakedSoft {
        BakedSoft {
            node: self.node,
            rings: self.rings as u32,
            sectors: self.sectors as u32,
            frames: self.frames,
        }
    }
}

/// Map a unit sphere direction `dir` to a local surface point and outward
/// normal matching the node's geometry.
fn sample_surface(geom: Option<&Geometry>, dir: Vec3) -> (Vec3, Vec3) {
    match geom {
        Some(Geometry::Capsule { radius, length }) => {
            let r = radius.max(1e-3);
            let hl = (*length * 0.5).max(0.0);
            let y_off = if dir.y >= 0.0 { hl } else { -hl };
            let p = Vec3::new(dir.x * r, y_off + dir.y * r, dir.z * r);
            (p, dir.normalize_or(Vec3::Y))
        }
        Some(Geometry::Sphere { radius, .. }) | Some(Geometry::Icosahedron { radius, .. }) => {
            let r = radius.max(1e-3);
            (dir * r, dir.normalize_or(Vec3::Y))
        }
        Some(Geometry::Box { size }) | Some(Geometry::RoundedBox { size, .. }) => {
            let h = Vec3::from(*size) * 0.5;
            // Superellipsoid-like smooth rounded box surface.
            let p = Vec3::new(dir.x * h.x, dir.y * h.y, dir.z * h.z);
            let n = Vec3::new(
                dir.x / h.x.max(1e-3),
                dir.y / h.y.max(1e-3),
                dir.z / h.z.max(1e-3),
            )
            .normalize_or(Vec3::Y);
            (p, n)
        }
        _ => {
            // Default fingertip capsule proportions.
            let r = 0.085;
            let hl = 0.14;
            let y_off = if dir.y >= 0.0 { hl } else { -hl };
            (
                Vec3::new(dir.x * r, y_off + dir.y * r, dir.z * r),
                dir.normalize_or(Vec3::Y),
            )
        }
    }
}

/// Push `p` out to the surface of `solid` (plus `SKIN_EPS`) if penetrating.
fn project_out_of_solid(p: Vec3, solid: Solid) -> Option<Vec3> {
    match solid {
        Solid::Sphere { pos: sc, radius } => {
            let d = p - sc;
            let r = radius + SKIN_EPS;
            let d2 = d.length_squared();
            if d2 < r * r {
                let dist = d2.sqrt();
                let n = if dist > 1e-6 { d / dist } else { Vec3::Y };
                return Some(sc + n * r);
            }
            None
        }
        Solid::Box { pos: bc, rot, half } => {
            let lp = rot.inverse() * (p - bc);
            let ext = half + Vec3::splat(SKIN_EPS);
            if lp.x.abs() < ext.x && lp.y.abs() < ext.y && lp.z.abs() < ext.z {
                let dx = ext.x - lp.x.abs();
                let dy = ext.y - lp.y.abs();
                let dz = ext.z - lp.z.abs();
                let mut pushed = lp;
                if dx <= dy && dx <= dz {
                    pushed.x = ext.x * if lp.x >= 0.0 { 1.0 } else { -1.0 };
                } else if dy <= dz {
                    pushed.y = ext.y * if lp.y >= 0.0 { 1.0 } else { -1.0 };
                } else {
                    pushed.z = ext.z * if lp.z >= 0.0 { 1.0 } else { -1.0 };
                }
                return Some(bc + rot * pushed);
            }
            None
        }
        Solid::Capsule {
            pos: cc,
            rot,
            radius,
            half_len,
        } => {
            let axis = rot * Vec3::Y;
            let a = cc - axis * half_len;
            let b = cc + axis * half_len;
            let ab = b - a;
            let ab2 = ab.length_squared();
            let s = if ab2 > 1e-8 {
                (p - a).dot(ab).clamp(0.0, ab2) / ab2
            } else {
                0.0
            };
            let closest = a + ab * s;
            let d = p - closest;
            let r = radius + SKIN_EPS;
            let d2 = d.length_squared();
            if d2 < r * r {
                let dist = d2.sqrt();
                let n = if dist > 1e-6 { d / dist } else { Vec3::Y };
                return Some(closest + n * r);
            }
            None
        }
    }
}

/// Build the world transform of a rigid body or fallback node matrix.
#[inline]
pub(crate) fn body_world_mat(pos: Vec3, rot: Quat, scale: Vec3) -> Mat4 {
    Mat4::from_scale_rotation_translation(scale, rot, pos)
}
