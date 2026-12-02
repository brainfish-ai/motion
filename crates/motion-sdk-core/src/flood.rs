//! Simulated water (the `physics` feature): a shallow-water heightfield
//! (depths in cells, currents on the faces between them), stepped with the rigid bodies when
//! the scene compiles and baked into depths the evaluator plays back.
//!
//! Water flows downhill, piles against static bodies and terrain, sloshes
//! and settles; dynamic bodies float in it and drift with the current.

use glam::{Mat4, Quat, Vec3};
use motion_sdk_spec::{Flood, FloodEdges, Geometry, Scene};

use crate::eval::FloodFrame;
use crate::graph::{NodeIndex, SceneGraph};

/// Depths are recorded every this many simulation steps (30 per second).
pub(crate) const RECORD_EVERY: usize = 4;
/// Water drag rate per second (applied as `exp(-DRAG * dt)` so damping does
/// not depend on the CFL substep count).
const DRAG: f32 = 0.25;
/// Thinner than this counts as dry.
const DRY: f32 = 0.004;

/// Something water cannot enter: a static body.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Solid {
    Box {
        pos: Vec3,
        rot: Quat,
        half: Vec3,
    },
    Sphere {
        pos: Vec3,
        radius: f32,
    },
    Capsule {
        pos: Vec3,
        rot: Quat,
        radius: f32,
        half_len: f32,
    },
}

impl Solid {
    /// Height of the top of the solid above `(x, z)`, if it covers it.
    fn top(&self, x: f32, z: f32) -> Option<f32> {
        match *self {
            Solid::Sphere { pos, radius } => {
                let d2 = (x - pos.x).powi(2) + (z - pos.z).powi(2);
                (d2 < radius * radius).then(|| pos.y + (radius * radius - d2).sqrt())
            }
            Solid::Box { pos, rot, half } => {
                // A ray straight down, against the box's slabs.
                const UP: f32 = 1.0e5;
                let inv = rot.inverse();
                let o = inv * (Vec3::new(x, UP, z) - pos);
                let d = inv * Vec3::NEG_Y;
                let (mut t0, mut t1) = (f32::NEG_INFINITY, f32::INFINITY);
                for k in 0..3 {
                    if d[k].abs() < 1e-8 {
                        if o[k].abs() > half[k] {
                            return None;
                        }
                        continue;
                    }
                    let a = (-half[k] - o[k]) / d[k];
                    let b = (half[k] - o[k]) / d[k];
                    t0 = t0.max(a.min(b));
                    t1 = t1.min(a.max(b));
                }
                (t0 <= t1 && t1 > 0.0).then_some(UP - t0)
            }
            Solid::Capsule {
                pos,
                rot,
                radius,
                half_len,
            } => {
                // Conservative bounding-box ray top for water displacement around capsules.
                let half = Vec3::new(radius, half_len + radius, radius);
                Solid::Box { pos, rot, half }.top(x, z)
            }
        }
    }
}

/// One flood area being simulated.
pub(crate) struct Sim {
    node: NodeIndex,
    origin: Vec3,
    nx: usize,
    nz: usize,
    dx: f32,
    /// Floor height per cell (world y), including any currently closed gates.
    bed: Vec<f32>,
    /// Static floor height per cell (terrain + static bodies, without gates).
    base_bed: Vec<f32>,
    /// Delayed-release obstacles (e.g. a shattering dam) that block water until
    /// their release time: `(release_time, opened, solid)`.
    gates: Vec<(f64, bool, Solid)>,
    /// Water depth per cell.
    depth: Vec<f32>,
    /// Velocity on the faces between cells along x ((nx + 1) x nz) and
    /// along z (nx x (nz + 1)), with scratch copies.
    u: Vec<f32>,
    w: Vec<f32>,
    u2: Vec<f32>,
    w2: Vec<f32>,
    /// Per-cell outflow scale (keeps depths from going negative).
    limit: Vec<f32>,
    /// Cells, added height per second, start, end.
    sources: Vec<(Vec<u32>, f32, f64, f64)>,
    open: bool,
    g: f32,
    frames: Vec<u16>,
}

impl Sim {
    /// Set up the flood on node `node` (world matrix `world`) over the
    /// scene's floor, terrain and `solids`.
    pub(crate) fn new(
        scene: &Scene,
        graph: &SceneGraph,
        node: NodeIndex,
        f: &Flood,
        worlds: &[Mat4],
        solids: &[Solid],
        gates: &[(f64, Solid)],
    ) -> Self {
        let origin = worlds
            .get(node as usize)
            .map_or(Vec3::ZERO, |m| m.w_axis.truncate());
        let (nx, nz, dx) = f.grid();
        let floor = scene.physics.ground.unwrap_or(origin.y);
        let terrains: Vec<(Mat4, Mat4, &motion_sdk_spec::Terrain)> = graph
            .ids
            .iter()
            .enumerate()
            .filter_map(
                |(i, id)| match &scene.nodes.get(id)?.mesh.as_ref()?.geometry {
                    Geometry::Terrain(t) => {
                        let m = worlds.get(i).copied()?;
                        Some((m, m.inverse(), t))
                    }
                    _ => None,
                },
            )
            .collect();
        let mut sim = Sim {
            node,
            origin,
            nx,
            nz,
            dx,
            bed: Vec::with_capacity(nx * nz),
            base_bed: Vec::with_capacity(nx * nz),
            gates: gates.iter().map(|&(t, s)| (t, false, s)).collect(),
            depth: vec![0.0; nx * nz],
            u: vec![0.0; (nx + 1) * nz],
            w: vec![0.0; nx * (nz + 1)],
            u2: Vec::new(),
            w2: Vec::new(),
            limit: vec![1.0; nx * nz],
            sources: Vec::new(),
            open: f.edges == FloodEdges::Open,
            g: (-scene.physics.gravity[1]).max(0.0),
            frames: Vec::new(),
        };
        for j in 0..nz {
            for i in 0..nx {
                let (x, z) = sim.center(i, j);
                let mut b = floor;
                for (m, inv, t) in &terrains {
                    let l = inv.transform_point3(Vec3::new(x, m.w_axis.y, z));
                    if l.x.abs() <= t.size[0] * 0.5 && l.z.abs() <= t.size[1] * 0.5 {
                        let h = t.height_at(l.x, l.z);
                        b = b.max(m.transform_point3(Vec3::new(l.x, h, l.z)).y);
                    }
                }
                for s in solids {
                    if let Some(top) = s.top(x, z) {
                        b = b.max(top);
                    }
                }
                sim.base_bed.push(b);
                let mut active = b;
                for &(_, _, s) in &sim.gates {
                    if let Some(top) = s.top(x, z) {
                        active = active.max(top);
                    }
                }
                sim.bed.push(active);
            }
        }
        // Standing water: the still level, then the fill blocks.
        let level = f.level.map(|l| origin.y + l);
        for j in 0..nz {
            for i in 0..nx {
                let c = j * nx + i;
                let (x, z) = sim.center(i, j);
                let (lx, lz) = (x - origin.x, z - origin.z);
                let mut top = level.unwrap_or(f32::NEG_INFINITY);
                for b in &f.fill {
                    if (b.from[0]..=b.to[0]).contains(&lx) && (b.from[1]..=b.to[1]).contains(&lz) {
                        top = top.max(origin.y + b.height);
                    }
                }
                sim.depth[c] = (top - sim.bed[c]).max(0.0);
            }
        }
        for s in &f.sources {
            let mut hit = Vec::new();
            let mut nearest = (f32::INFINITY, 0u32);
            for j in 0..nz {
                for i in 0..nx {
                    let (x, z) = sim.center(i, j);
                    let d = (x - origin.x - s.position[0]).hypot(z - origin.z - s.position[1]);
                    if d <= s.radius {
                        hit.push((j * nx + i) as u32);
                    }
                    if d < nearest.0 {
                        nearest = (d, (j * nx + i) as u32);
                    }
                }
            }
            if hit.is_empty() {
                hit.push(nearest.1);
            }
            let per = s.rate.max(0.0) / (hit.len() as f32 * dx * dx);
            let end = s.duration.map_or(f64::INFINITY, |d| s.start + d.max(0.0));
            sim.sources.push((hit, per, s.start.max(0.0), end));
        }
        sim
    }

    /// World x, z of cell `(i, j)`'s centre.
    fn center(&self, i: usize, j: usize) -> (f32, f32) {
        (
            self.origin.x + (i as f32 + 0.5 - self.nx as f32 * 0.5) * self.dx,
            self.origin.z + (j as f32 + 0.5 - self.nz as f32 * 0.5) * self.dx,
        )
    }

    /// Advance by `dt` seconds starting at time `t`.
    pub(crate) fn step(&mut self, t: f64, dt: f32) {
        let mut opened_any = false;
        for (release, opened, _) in &mut self.gates {
            if !*opened && t + 1e-9 >= *release {
                *opened = true;
                opened_any = true;
            }
        }
        if opened_any {
            self.bed.copy_from_slice(&self.base_bed);
            for j in 0..self.nz {
                for i in 0..self.nx {
                    let c = j * self.nx + i;
                    let (x, z) = self.center(i, j);
                    for &(_, opened, s) in &self.gates {
                        if !opened {
                            if let Some(top) = s.top(x, z) {
                                self.bed[c] = self.bed[c].max(top);
                            }
                        }
                    }
                }
            }
        }
        for (cells, per, start, end) in &self.sources {
            if t >= *start && t < *end {
                for &c in cells {
                    self.depth[c as usize] += per * dt;
                }
            }
        }
        // Substep so waves and currents cross under a third of a cell.
        let deepest = self.depth.iter().copied().fold(0.0f32, f32::max);
        let fastest = self
            .u
            .iter()
            .chain(&self.w)
            .fold(0.0f32, |m, v| m.max(v.abs()));
        let speed = (self.g * deepest).sqrt() + fastest;
        let n = ((dt * speed / (0.3 * self.dx)).ceil() as usize).clamp(1, 24);
        let h = dt / n as f32;
        for _ in 0..n {
            self.substep(h);
        }
    }

    /// Velocity on x-face `(i, j)` (between cells `i - 1` and `i`).
    fn u_at(&self, i: usize, j: usize) -> f32 {
        self.u[j * (self.nx + 1) + i]
    }

    /// Velocity on z-face `(i, j)` (between cells `j - 1` and `j`).
    fn w_at(&self, i: usize, j: usize) -> f32 {
        self.w[j * self.nx + i]
    }

    /// Bilinear sample of a face grid of `cols` x `rows` at `(x, y)`.
    fn sample(field: &[f32], cols: usize, rows: usize, x: f32, y: f32) -> f32 {
        let x = x.clamp(0.0, (cols - 1) as f32);
        let y = y.clamp(0.0, (rows - 1) as f32);
        let (i0, j0) = (x.floor() as usize, y.floor() as usize);
        let (i1, j1) = ((i0 + 1).min(cols - 1), (j0 + 1).min(rows - 1));
        let (a, b) = (x - i0 as f32, y - j0 as f32);
        let at = |i: usize, j: usize| field[j * cols + i];
        (at(i0, j0) * (1.0 - a) + at(i1, j0) * a) * (1.0 - b)
            + (at(i0, j1) * (1.0 - a) + at(i1, j1) * a) * b
    }

    fn substep(&mut self, dt: f32) {
        let (nx, nz) = (self.nx, self.nz);
        let r = dt / self.dx;
        let wet = |s: &Self, c: usize| s.depth[c] > DRY;
        // 1. Carry the currents along with themselves (semi-Lagrangian).
        self.u2.clone_from(&self.u);
        self.w2.clone_from(&self.w);
        for j in 0..nz {
            for i in 1..nx {
                let c = j * nx + i;
                if !wet(self, c) && !wet(self, c - 1) {
                    self.u2[j * (nx + 1) + i] = 0.0;
                    continue;
                }
                // Face (i, j + 0.5) in cell units; w there from its four faces.
                let vw = 0.25
                    * (self.w_at(i - 1, j)
                        + self.w_at(i, j)
                        + self.w_at(i - 1, j + 1)
                        + self.w_at(i, j + 1));
                let x = i as f32 - self.u_at(i, j) * r;
                let z = j as f32 - vw * r;
                let mut v = Self::sample(&self.u, nx + 1, nz, x, z);
                // At the front, the current behind carries on into the dry
                // cell ahead (else a resting face never starts moving).
                if !wet(self, c) && i >= 2 {
                    v = v.max(self.u_at(i - 1, j));
                } else if !wet(self, c - 1) && i + 1 < nx {
                    v = v.min(self.u_at(i + 1, j));
                }
                self.u2[j * (nx + 1) + i] = v;
            }
        }
        for j in 1..nz {
            for i in 0..nx {
                let c = j * nx + i;
                if !wet(self, c) && !wet(self, c - nx) {
                    self.w2[j * nx + i] = 0.0;
                    continue;
                }
                let vu = 0.25
                    * (self.u_at(i, j - 1)
                        + self.u_at(i + 1, j - 1)
                        + self.u_at(i, j)
                        + self.u_at(i + 1, j));
                let x = i as f32 - vu * r;
                let z = j as f32 - self.w_at(i, j) * r;
                let mut v = Self::sample(&self.w, nx, nz + 1, x, z);
                if !wet(self, c) && j >= 2 {
                    v = v.max(self.w_at(i, j - 1));
                } else if !wet(self, c - nx) && j + 1 < nz {
                    v = v.min(self.w_at(i, j + 1));
                }
                self.w2[j * nx + i] = v;
            }
        }
        std::mem::swap(&mut self.u, &mut self.u2);
        std::mem::swap(&mut self.w, &mut self.w2);
        // 2. Pressure: hydrostatic reconstruction (Audusse / Kurganov-Noelle)
        // at each face guarantees exact lake-at-rest balance and zero climbing
        // onto dry walls taller than the water surface.
        let eta = |s: &Self, c: usize| s.bed[c] + s.depth[c];
        let gr = self.g * r;
        let damp = (-DRAG * dt).exp();
        for j in 0..nz {
            for i in 0..=nx {
                let f = j * (nx + 1) + i;
                let (l, rr) = (
                    i.checked_sub(1).map(|i| j * nx + i),
                    (i < nx).then(|| j * nx + i),
                );
                self.u[f] = match (l, rr) {
                    (Some(a), Some(b)) => {
                        let b_face = self.bed[a].max(self.bed[b]);
                        let ha = (eta(self, a) - b_face).max(0.0);
                        let hb = (eta(self, b) - b_face).max(0.0);
                        if ha <= 0.0 && hb <= 0.0 {
                            0.0
                        } else {
                            let v = (self.u[f] + gr * (ha - hb)) * damp;
                            let (h_up, h_dn, up, down) = if v > 0.0 {
                                (ha, hb, a, b)
                            } else {
                                (hb, ha, b, a)
                            };
                            if wet(self, up)
                                && h_up > 0.0
                                && (wet(self, down) || h_dn > 0.0 || eta(self, up) > self.bed[down])
                            {
                                v
                            } else {
                                0.0
                            }
                        }
                    }
                    // Open border: water at the edge runs out, never in.
                    (Some(a), None) if self.open && wet(self, a) => {
                        (self.u[f] + gr * self.depth[a]).max(0.0) * damp
                    }
                    (None, Some(b)) if self.open && wet(self, b) => {
                        (self.u[f] - gr * self.depth[b]).min(0.0) * damp
                    }
                    _ => 0.0,
                };
            }
        }
        for j in 0..=nz {
            for i in 0..nx {
                let f = j * nx + i;
                let (a, b) = (
                    j.checked_sub(1).map(|j| j * nx + i),
                    (j < nz).then(|| j * nx + i),
                );
                self.w[f] = match (a, b) {
                    (Some(a), Some(b)) => {
                        let b_face = self.bed[a].max(self.bed[b]);
                        let ha = (eta(self, a) - b_face).max(0.0);
                        let hb = (eta(self, b) - b_face).max(0.0);
                        if ha <= 0.0 && hb <= 0.0 {
                            0.0
                        } else {
                            let v = (self.w[f] + gr * (ha - hb)) * damp;
                            let (h_up, h_dn, up, down) = if v > 0.0 {
                                (ha, hb, a, b)
                            } else {
                                (hb, ha, b, a)
                            };
                            if wet(self, up)
                                && h_up > 0.0
                                && (wet(self, down) || h_dn > 0.0 || eta(self, up) > self.bed[down])
                            {
                                v
                            } else {
                                0.0
                            }
                        }
                    }
                    (Some(a), None) if self.open && wet(self, a) => {
                        (self.w[f] + gr * self.depth[a]).max(0.0) * damp
                    }
                    (None, Some(b)) if self.open && wet(self, b) => {
                        (self.w[f] - gr * self.depth[b]).min(0.0) * damp
                    }
                    _ => 0.0,
                };
            }
        }
        // 3. Move water through the faces, upwind, never emptying a cell
        // below zero: scale each cell's outflow to what it holds.
        for c in 0..nx * nz {
            let (i, j) = (c % nx, c / nx);
            let out = (-self.u_at(i, j)).max(0.0)
                + self.u_at(i + 1, j).max(0.0)
                + (-self.w_at(i, j)).max(0.0)
                + self.w_at(i, j + 1).max(0.0);
            let want = out * self.depth[c] * r;
            self.limit[c] = if want > self.depth[c] && want > 0.0 {
                self.depth[c] / want
            } else {
                1.0
            };
        }
        // Flux through a face: velocity times the upwind depth and limit.
        let flux = |s: &Self, v: f32, a: Option<usize>, b: Option<usize>| -> f32 {
            let up = if v > 0.0 { a } else { b };
            up.map_or(0.0, |c| v * s.depth[c] * s.limit[c])
        };
        self.u2.clear();
        self.w2.clear();
        for j in 0..nz {
            for i in 0..=nx {
                let a = i.checked_sub(1).map(|i| j * nx + i);
                let b = (i < nx).then(|| j * nx + i);
                self.u2.push(flux(self, self.u_at(i, j), a, b));
            }
        }
        for j in 0..=nz {
            for i in 0..nx {
                let a = j.checked_sub(1).map(|j| j * nx + i);
                let b = (j < nz).then(|| j * nx + i);
                self.w2.push(flux(self, self.w_at(i, j), a, b));
            }
        }
        for c in 0..nx * nz {
            let (i, j) = (c % nx, c / nx);
            let net = self.u2[j * (nx + 1) + i] - self.u2[j * (nx + 1) + i + 1]
                + self.w2[j * nx + i]
                - self.w2[(j + 1) * nx + i];
            self.depth[c] = (self.depth[c] + net * r).max(0.0);
        }
    }

    /// Record this step's depths.
    pub(crate) fn record(&mut self) {
        self.frames.extend(
            self.depth
                .iter()
                .map(|d| (d * 1000.0).round().min(65535.0) as u16),
        );
    }

    /// The water surface height and flow velocity at world `(x, z)`, if
    /// there is water there.
    pub(crate) fn water_at(&self, x: f32, z: f32) -> Option<(f32, Vec3)> {
        let fx = (x - self.origin.x) / self.dx + self.nx as f32 * 0.5 - 0.5;
        let fz = (z - self.origin.z) / self.dx + self.nz as f32 * 0.5 - 0.5;
        if fx < -0.5 || fz < -0.5 || fx > self.nx as f32 - 0.5 || fz > self.nz as f32 - 0.5 {
            return None;
        }
        let (i0, j0) = (fx.floor().max(0.0) as usize, fz.floor().max(0.0) as usize);
        let (i1, j1) = ((i0 + 1).min(self.nx - 1), (j0 + 1).min(self.nz - 1));
        let (u, v) = (
            (fx - i0 as f32).clamp(0.0, 1.0),
            (fz - j0 as f32).clamp(0.0, 1.0),
        );
        let (mut sum, mut wsum, mut vel) = (0.0, 0.0, Vec3::ZERO);
        for (i, j, w) in [
            (i0, j0, (1.0 - u) * (1.0 - v)),
            (i1, j0, u * (1.0 - v)),
            (i0, j1, (1.0 - u) * v),
            (i1, j1, u * v),
        ] {
            let c = j * self.nx + i;
            if self.depth[c] > DRY && w > 0.0 {
                sum += w * (self.bed[c] + self.depth[c]);
                vel += w * self.velocity(i, j);
                wsum += w;
            }
        }
        (wsum > 1e-4).then(|| (sum / wsum, vel / wsum))
    }

    /// Flow velocity in cell `(i, j)`: the mean of its faces'.
    fn velocity(&self, i: usize, j: usize) -> Vec3 {
        Vec3::new(
            0.5 * (self.u_at(i, j) + self.u_at(i + 1, j)),
            0.0,
            0.5 * (self.w_at(i, j) + self.w_at(i, j + 1)),
        )
    }

    /// Two-way fluid–rigid coupling: a submerged rigid-body part transfers
    /// horizontal momentum (wake / bow wave) and downward plunge velocity
    /// (radial splash ring) into the water faces around `(x, z)`. Modifying
    /// face velocities preserves total water volume exactly.
    pub(crate) fn interact(&mut self, x: f32, z: f32, body_vel: Vec3, part_mass: f32, dt: f32) {
        if part_mass <= 0.0 {
            return;
        }
        let fx = (x - self.origin.x) / self.dx + self.nx as f32 * 0.5;
        let fz = (z - self.origin.z) / self.dx + self.nz as f32 * 0.5;
        if fx < 0.0 || fz < 0.0 || fx >= self.nx as f32 || fz >= self.nz as f32 {
            return;
        }
        let (i, j) = (fx as usize, fz as usize);
        let c = j * self.nx + i;
        let d = self.depth[c];
        if d <= DRY {
            return;
        }
        // Water mass in this cell (density normalized to 1.0 in engine units,
        // matching rigid-body unit mass scaling).
        let water_mass = (d * self.dx * self.dx).max(0.05);
        let ratio = part_mass / (part_mass + water_mass);
        let alpha = (ratio * 6.0 * dt).min(0.45);
        let eta_c = self.bed[c] + d;
        // Downward plunge displaces water radially outward across open faces,
        // scaled by dt so the impulse is timestep-independent.
        let splash = if body_vel.y < -0.4 {
            (-body_vel.y * ratio * 18.0 * dt).min(1.5)
        } else {
            0.0
        };
        let clamp_v = |v: f32| v.clamp(-18.0, 18.0);
        let can_push = |nb: usize| self.depth[nb] > DRY || eta_c > self.bed[nb];

        if i > 0 && can_push(c - 1) {
            let f = j * (self.nx + 1) + i;
            self.u[f] = clamp_v(self.u[f] + (body_vel.x - self.u[f]) * alpha - splash);
        }
        if i + 1 < self.nx && can_push(c + 1) {
            let f = j * (self.nx + 1) + i + 1;
            self.u[f] = clamp_v(self.u[f] + (body_vel.x - self.u[f]) * alpha + splash);
        }
        if j > 0 && can_push(c - self.nx) {
            let f = j * self.nx + i;
            self.w[f] = clamp_v(self.w[f] + (body_vel.z - self.w[f]) * alpha - splash);
        }
        if j + 1 < self.nz && can_push(c + self.nx) {
            let f = (j + 1) * self.nx + i;
            self.w[f] = clamp_v(self.w[f] + (body_vel.z - self.w[f]) * alpha + splash);
        }
    }

    pub(crate) fn finish(self) -> BakedFlood {
        BakedFlood {
            node: self.node,
            nx: self.nx as u32,
            nz: self.nz as u32,
            cell: self.dx,
            bed: self.base_bed.iter().map(|b| b - self.origin.y).collect(),
            frames: self.frames,
        }
    }
}

/// A flood's recorded depths.
#[derive(Debug, Clone)]
pub struct BakedFlood {
    node: NodeIndex,
    nx: u32,
    nz: u32,
    cell: f32,
    /// Floor per cell, relative to the node.
    bed: Vec<f32>,
    /// Depth in millimetres, one grid per recorded step.
    frames: Vec<u16>,
}

impl BakedFlood {
    /// The surface at timeline time `t` into `out` (sized and tagged here).
    pub(crate) fn surface(&self, t: f64, rate: f64, out: &mut FloodFrame) {
        let n = (self.nx * self.nz) as usize;
        out.node = self.node;
        out.nx = self.nx;
        out.nz = self.nz;
        out.cell = self.cell;
        out.heights.resize(n, 0.0);
        out.wet.resize(n, false);
        let count = self.frames.len() / n.max(1);
        if count == 0 {
            out.heights.copy_from_slice(&self.bed);
            out.wet.fill(false);
            out.level = 0.0;
            return;
        }
        let f = (t.max(0.0) * rate / RECORD_EVERY as f64).max(0.0);
        let i = (f.floor() as usize).min(count - 1);
        let j = (i + 1).min(count - 1);
        let u = (f - i as f64).clamp(0.0, 1.0) as f32;
        let (a, b) = (
            &self.frames[i * n..(i + 1) * n],
            &self.frames[j * n..(j + 1) * n],
        );
        let (mut sum, mut wet) = (0.0, 0u32);
        for c in 0..n {
            let d = (a[c] as f32 + (b[c] as f32 - a[c] as f32) * u) * 0.001;
            let is_wet = d > DRY;
            out.wet[c] = is_wet;
            out.heights[c] = self.bed[c] + d;
            if is_wet {
                sum += out.heights[c];
                wet += 1;
            }
        }
        out.level = if wet > 0 { sum / wet as f32 } else { 0.0 };
        // Dry cells next to water take its level (hidden inside whatever
        // keeps the water out), the rest sink just under the floor.
        // (Wet flags are final before this pass, so order does not matter.)
        let (nx, nz) = (self.nx as usize, self.nz as usize);
        for jj in 0..nz {
            for ii in 0..nx {
                let c = jj * nx + ii;
                if out.wet[c] {
                    continue;
                }
                let (mut s, mut k, mut low) = (0.0, 0u32, self.bed[c]);
                for (ok, nb) in [
                    (ii > 0, c.wrapping_sub(1)),
                    (ii + 1 < nx, c + 1),
                    (jj > 0, c.wrapping_sub(nx)),
                    (jj + 1 < nz, c + nx),
                ] {
                    if !ok {
                        continue;
                    }
                    low = low.min(self.bed[nb]);
                    if out.wet[nb] {
                        s += out.heights[nb];
                        k += 1;
                    }
                }
                // Below the lowest floor around, so the grid never slopes up
                // a wall into view.
                out.heights[c] = if k > 0 {
                    (s / k as f32).min(self.bed[c] - 0.01)
                } else {
                    low - 0.05
                };
            }
        }
    }
}
