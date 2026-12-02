//! Simulated cloth (the `physics` feature): a deterministic substepped XPBD
//! solver stepped alongside rigid bodies when the scene compiles and baked
//! into vertex frames the evaluator plays back with zero per-frame allocations.
//!
//! Reference: Macklin et al. (2016) *XPBD*, Macklin et al. (2019) *Small Steps
//! in Physics Simulation*, and Ten Minute Physics spatial-hash self-collision.

use glam::{Mat4, Quat, Vec3};
use motion_sdk_spec::{Cloth, ClothParams, ClothPinEdge, ClothWind, Geometry, Scene, Terrain};

use crate::eval::ClothFrame;
use crate::flood::Solid;
use crate::graph::{NodeIndex, SceneGraph};

/// Vertex positions are recorded every this many physics ticks (30 Hz at 120 Hz).
pub(crate) const RECORD_EVERY: usize = 4;

/// Maximum particle speed (m/s) to guard against numerical blow-up.
const MAX_SPEED: f32 = 40.0;

/// Contact Coulomb friction coefficient applied to tangential slip on collision.
const CONTACT_FRICTION: f32 = 0.45;

/// A single XPBD distance constraint between two particles.
#[derive(Debug, Clone, Copy)]
struct DistConstraint {
    a: u32,
    b: u32,
    rest: f32,
    compliance: f32,
}

/// Long-Range Attachment (LRA) tether clamping a free particle's distance to
/// its nearest pin to prevent rubber-band gravity sag on tall hanging sheets.
#[derive(Debug, Clone, Copy)]
struct Tether {
    particle: u32,
    pin: u32,
    max_dist: f32,
}

/// A pinned vertex, either anchored to the cloth node itself or to another node.
#[derive(Debug, Clone, Copy)]
struct PinBinding {
    particle: u32,
    /// Node index whose world transform drives this pin.
    carrier: NodeIndex,
    /// Particle position in the carrier's local space at `t = 0`.
    local_offset: Vec3,
}

/// Precomputed terrain collider entry for cloth-terrain contact.
struct TerrainCollider<'a> {
    world: Mat4,
    inv_world: Mat4,
    terrain: &'a Terrain,
}

/// Deterministic spatial hash grid for opt-in self-collision (no `HashMap`).
struct SpatialHash {
    cell_size: f32,
    table_size: usize,
    cell_count: Vec<u32>,
    cell_start: Vec<u32>,
    entries: Vec<u32>,
}

impl SpatialHash {
    fn new(particle_count: usize, cell_size: f32) -> Self {
        let table_size = (particle_count * 2).next_power_of_two().max(64);
        Self {
            cell_size: cell_size.max(0.01),
            table_size,
            cell_count: vec![0; table_size + 1],
            cell_start: vec![0; table_size + 1],
            entries: vec![0; particle_count],
        }
    }

    #[inline]
    fn hash_coords(&self, ix: i32, iy: i32, iz: i32) -> usize {
        let h = (ix.wrapping_mul(92_837_111))
            ^ (iy.wrapping_mul(689_287_499))
            ^ (iz.wrapping_mul(283_923_481));
        (h as usize) & (self.table_size - 1)
    }

    #[inline]
    fn cell_coord(&self, v: f32) -> i32 {
        (v / self.cell_size).floor() as i32
    }

    fn rebuild(&mut self, pos: &[Vec3]) {
        self.cell_count.fill(0);
        for p in pos {
            let h = self.hash_coords(
                self.cell_coord(p.x),
                self.cell_coord(p.y),
                self.cell_coord(p.z),
            );
            self.cell_count[h] += 1;
        }
        let mut sum = 0u32;
        for i in 0..self.table_size {
            sum += self.cell_count[i];
            self.cell_start[i] = sum;
        }
        self.cell_start[self.table_size] = sum;
        for (idx, p) in pos.iter().enumerate() {
            let h = self.hash_coords(
                self.cell_coord(p.x),
                self.cell_coord(p.y),
                self.cell_coord(p.z),
            );
            self.cell_start[h] -= 1;
            self.entries[self.cell_start[h] as usize] = idx as u32;
        }
    }
}

/// One cloth sheet being simulated during scene physics bake.
pub(crate) struct Sim<'a> {
    node: NodeIndex,
    cols: usize,
    rows: usize,
    params: ClothParams,
    wind: Option<ClothWind>,
    self_collide: bool,
    thickness: f32,
    substeps: usize,
    start: f64,
    seed: f32,
    g: Vec3,
    ground: Option<f32>,
    /// World-space particle positions.
    pos: Vec<Vec3>,
    prev: Vec<Vec3>,
    vel: Vec<Vec3>,
    inv_mass: Vec<f32>,
    constraints: Vec<DistConstraint>,
    tethers: Vec<Tether>,
    pins: Vec<PinBinding>,
    /// Unique carrier node indices referenced by pins (for world-matrix tracking).
    carriers: Vec<NodeIndex>,
    prev_carrier_worlds: Vec<Mat4>,
    curr_carrier_worlds: Vec<Mat4>,
    /// Triangle index triples `(i0, i1, i2)` for aerodynamic wind drag.
    tris: Vec<[u32; 3]>,
    terrains: Vec<TerrainCollider<'a>>,
    hash: Option<SpatialHash>,
    /// Baked vertex positions in the cloth node's local space, frame by frame.
    frames: Vec<[f32; 3]>,
}

impl<'a> Sim<'a> {
    pub(crate) fn new(
        scene: &'a Scene,
        graph: &SceneGraph,
        node: NodeIndex,
        cloth: &Cloth,
        worlds: &[Mat4],
    ) -> Self {
        let (cols, rows) = cloth.grid();
        let nx = cols + 1;
        let ny = rows + 1;
        let n = nx * ny;
        let params = cloth.resolved_params();
        let thickness = cloth.thickness.clamp(0.001, 1.0);
        let substeps = cloth.substeps.clamp(1, 20) as usize;
        let world0 = worlds.get(node as usize).copied().unwrap_or(Mat4::IDENTITY);

        let w = cloth.size[0].max(0.05);
        let h = cloth.size[1].max(0.05);

        let mut pos = Vec::with_capacity(n);
        for r in 0..ny {
            let v = r as f32 / rows as f32;
            let ly = (0.5 - v) * h;
            for c in 0..nx {
                let u = c as f32 / cols as f32;
                let lx = (u - 0.5) * w;
                pos.push(world0.transform_point3(Vec3::new(lx, ly, 0.0)));
            }
        }
        let prev = pos.clone();
        let vel = vec![Vec3::ZERO; n];
        let p_inv_mass = n as f32 / params.mass.max(1e-4);
        let mut inv_mass = vec![p_inv_mass; n];

        // Resolve pins and carrier bindings.
        let mut pinned_mask = vec![false; n];
        let mut pins = Vec::new();
        let mut carriers = Vec::new();

        let add_pin = |p_idx: usize,
                       carrier: NodeIndex,
                       pinned_mask: &mut [bool],
                       inv_mass: &mut [f32],
                       pins: &mut Vec<PinBinding>,
                       carriers: &mut Vec<NodeIndex>| {
            if pinned_mask[p_idx] {
                return;
            }
            pinned_mask[p_idx] = true;
            inv_mass[p_idx] = 0.0;
            let cw = worlds
                .get(carrier as usize)
                .copied()
                .unwrap_or(Mat4::IDENTITY);
            let inv_cw = if cw.determinant().abs() > 1e-8 {
                cw.inverse()
            } else {
                Mat4::IDENTITY
            };
            let local_offset = inv_cw.transform_point3(pos[p_idx]);
            pins.push(PinBinding {
                particle: p_idx as u32,
                carrier,
                local_offset,
            });
            if !carriers.contains(&carrier) {
                carriers.push(carrier);
            }
        };

        for pin in &cloth.pins {
            let carrier = pin
                .node
                .as_deref()
                .and_then(|id| graph.index_of(id))
                .unwrap_or(node);
            if let Some(edge) = pin.edge {
                match edge {
                    ClothPinEdge::TopEdge => {
                        for c in 0..nx {
                            add_pin(
                                c,
                                carrier,
                                &mut pinned_mask,
                                &mut inv_mass,
                                &mut pins,
                                &mut carriers,
                            );
                        }
                    }
                    ClothPinEdge::BottomEdge => {
                        for c in 0..nx {
                            add_pin(
                                rows * nx + c,
                                carrier,
                                &mut pinned_mask,
                                &mut inv_mass,
                                &mut pins,
                                &mut carriers,
                            );
                        }
                    }
                    ClothPinEdge::LeftEdge => {
                        for r in 0..ny {
                            add_pin(
                                r * nx,
                                carrier,
                                &mut pinned_mask,
                                &mut inv_mass,
                                &mut pins,
                                &mut carriers,
                            );
                        }
                    }
                    ClothPinEdge::RightEdge => {
                        for r in 0..ny {
                            add_pin(
                                r * nx + cols,
                                carrier,
                                &mut pinned_mask,
                                &mut inv_mass,
                                &mut pins,
                                &mut carriers,
                            );
                        }
                    }
                    ClothPinEdge::TopCorners => {
                        add_pin(
                            0,
                            carrier,
                            &mut pinned_mask,
                            &mut inv_mass,
                            &mut pins,
                            &mut carriers,
                        );
                        add_pin(
                            cols,
                            carrier,
                            &mut pinned_mask,
                            &mut inv_mass,
                            &mut pins,
                            &mut carriers,
                        );
                    }
                    ClothPinEdge::AllCorners => {
                        add_pin(
                            0,
                            carrier,
                            &mut pinned_mask,
                            &mut inv_mass,
                            &mut pins,
                            &mut carriers,
                        );
                        add_pin(
                            cols,
                            carrier,
                            &mut pinned_mask,
                            &mut inv_mass,
                            &mut pins,
                            &mut carriers,
                        );
                        add_pin(
                            rows * nx,
                            carrier,
                            &mut pinned_mask,
                            &mut inv_mass,
                            &mut pins,
                            &mut carriers,
                        );
                        add_pin(
                            rows * nx + cols,
                            carrier,
                            &mut pinned_mask,
                            &mut inv_mass,
                            &mut pins,
                            &mut carriers,
                        );
                    }
                }
            }
            if let Some([u, v]) = pin.uv {
                let c = (u.clamp(0.0, 1.0) * cols as f32).round() as usize;
                let r = (v.clamp(0.0, 1.0) * rows as f32).round() as usize;
                add_pin(
                    r * nx + c,
                    carrier,
                    &mut pinned_mask,
                    &mut inv_mass,
                    &mut pins,
                    &mut carriers,
                );
            }
        }

        let prev_carrier_worlds: Vec<Mat4> = carriers
            .iter()
            .map(|&ci| worlds.get(ci as usize).copied().unwrap_or(Mat4::IDENTITY))
            .collect();
        let curr_carrier_worlds = prev_carrier_worlds.clone();

        // Build deterministic constraint list: structural (warp + weft), shear, and 2-hop bending.
        let mut constraints = Vec::with_capacity(n * 6);
        let mut push_dist = |a: usize, b: usize, compliance: f32| {
            let rest = (pos[a] - pos[b]).length();
            if rest > 1e-6 {
                constraints.push(DistConstraint {
                    a: a as u32,
                    b: b as u32,
                    rest,
                    compliance,
                });
            }
        };

        // Structural weft (horizontal) and warp (vertical).
        for r in 0..ny {
            for c in 0..nx {
                let i = r * nx + c;
                if c + 1 < nx {
                    push_dist(i, i + 1, params.weft_stretch);
                }
                if r + 1 < ny {
                    push_dist(i, i + nx, params.stretch);
                }
            }
        }
        // Diagonal shear.
        let shear_c = 0.5 * (params.stretch + params.weft_stretch);
        for r in 0..rows {
            for c in 0..cols {
                let i = r * nx + c;
                push_dist(i, i + nx + 1, shear_c);
                push_dist(i + 1, i + nx, shear_c);
            }
        }
        // 2-hop bending (horizontal and vertical).
        for r in 0..ny {
            for c in 0..nx {
                let i = r * nx + c;
                if c + 2 < nx {
                    push_dist(i, i + 2, params.bend);
                }
                if r + 2 < ny {
                    push_dist(i, i + 2 * nx, params.bend);
                }
            }
        }

        // Triangles for aerodynamic wind drag.
        let mut tris = Vec::with_capacity(cols * rows * 2);
        for r in 0..rows {
            for c in 0..cols {
                let a = (r * nx + c) as u32;
                let b = a + 1;
                let d = a + nx as u32;
                let e = d + 1;
                tris.push([a, d, b]);
                tris.push([b, d, e]);
            }
        }

        // Collect static terrains in the scene.
        let terrains: Vec<TerrainCollider<'a>> = graph
            .ids
            .iter()
            .enumerate()
            .filter_map(
                |(i, id)| match &scene.nodes.get(id)?.mesh.as_ref()?.geometry {
                    Geometry::Terrain(t) => {
                        let m = worlds.get(i).copied()?;
                        let inv = if m.determinant().abs() > 1e-8 {
                            m.inverse()
                        } else {
                            Mat4::IDENTITY
                        };
                        Some(TerrainCollider {
                            world: m,
                            inv_world: inv,
                            terrain: t,
                        })
                    }
                    _ => None,
                },
            )
            .collect();

        let hash = cloth
            .self_collide
            .then(|| SpatialHash::new(n, 2.0 * thickness));

        // Build Long-Range Attachment (LRA) tethers from each free particle to
        // its nearest pinned particle (allowing 2% weave stretch) to eliminate
        // gravity sag across arbitrary grid resolutions.
        let mut tethers = Vec::new();
        if !pins.is_empty() {
            tethers.reserve(n.saturating_sub(pins.len()));
            for (i, &p) in pos.iter().enumerate() {
                if inv_mass[i] <= 0.0 {
                    continue;
                }
                let mut best_pin = pins[0].particle;
                let mut best_d2 = f32::INFINITY;
                for pin in &pins {
                    let d2 = p.distance_squared(pos[pin.particle as usize]);
                    if d2 < best_d2 {
                        best_d2 = d2;
                        best_pin = pin.particle;
                    }
                }
                if best_d2.is_finite() && best_d2 > 1e-8 {
                    tethers.push(Tether {
                        particle: i as u32,
                        pin: best_pin,
                        max_dist: best_d2.sqrt() * 1.02,
                    });
                }
            }
        }

        let seed = ((scene.seed ^ (node as u64).wrapping_mul(0x9E37_79B9)) & 0xFFFF) as f32 * 0.01;

        Self {
            node,
            cols,
            rows,
            params,
            wind: cloth.wind.clone(),
            self_collide: cloth.self_collide,
            thickness,
            substeps,
            start: cloth.start.max(0.0),
            seed,
            g: Vec3::from(scene.physics.gravity),
            ground: scene.physics.ground,
            pos,
            prev,
            vel,
            inv_mass,
            constraints,
            tethers,
            pins,
            carriers,
            prev_carrier_worlds,
            curr_carrier_worlds,
            tris,
            terrains,
            hash,
            frames: Vec::new(),
        }
    }

    /// True if any pin is attached to a carrier node (so the bake loop should
    /// evaluate world transforms each step).
    pub(crate) fn has_carriers(&self) -> bool {
        !self.carriers.is_empty()
    }

    /// Update carrier world matrices from the scene's evaluated transforms.
    pub(crate) fn sync_carriers(&mut self, worlds: &[Mat4]) {
        self.prev_carrier_worlds
            .copy_from_slice(&self.curr_carrier_worlds);
        for (slot, &ci) in self.carriers.iter().enumerate() {
            if let Some(&m) = worlds.get(ci as usize) {
                self.curr_carrier_worlds[slot] = m;
            }
        }
    }

    /// Record the current vertex positions into the baked frame buffer,
    /// transformed into the cloth node's local space.
    pub(crate) fn record(&mut self, worlds: &[Mat4]) {
        let node_w = worlds
            .get(self.node as usize)
            .copied()
            .unwrap_or(Mat4::IDENTITY);
        let inv = if node_w.determinant().abs() > 1e-8 {
            node_w.inverse()
        } else {
            Mat4::IDENTITY
        };
        for &p in &self.pos {
            let lp = inv.transform_point3(p);
            self.frames.push([lp.x, lp.y, lp.z]);
        }
    }

    /// Advance the cloth by one physics tick `dt` using `self.substeps` XPBD substeps.
    pub(crate) fn step(&mut self, t: f64, dt: f32, solids: &[Solid]) {
        if t + 1e-9 < self.start {
            // Keep pinned particles synced to carriers even before release.
            self.apply_pins(1.0);
            return;
        }
        let sub_dt = dt / self.substeps as f32;
        let sub_dt2 = sub_dt * sub_dt;
        let damp = (1.0 - self.params.damping).powf(sub_dt * 60.0);

        for s in 0..self.substeps {
            let alpha = (s + 1) as f32 / self.substeps as f32;
            let sub_t = (t + (s as f64 + 0.5) * sub_dt as f64) as f32;

            // 1. External forces: gravity + aerodynamic wind drag.
            for i in 0..self.pos.len() {
                if self.inv_mass[i] > 0.0 {
                    self.vel[i] += self.g * sub_dt;
                }
            }
            self.apply_wind(sub_t, sub_dt);

            // 2. Predict positions.
            for i in 0..self.pos.len() {
                self.prev[i] = self.pos[i];
                if self.inv_mass[i] > 0.0 {
                    self.vel[i] *= damp;
                    self.pos[i] += self.vel[i] * sub_dt;
                }
            }

            // 3. Enforce pin positions (interpolating carrier transforms across substeps).
            self.apply_pins(alpha);

            // 4. Solve XPBD distance constraints (1 Gauss-Seidel pass per substep).
            for c in &self.constraints {
                let a = c.a as usize;
                let b = c.b as usize;
                let wa = self.inv_mass[a];
                let wb = self.inv_mass[b];
                let w_sum = wa + wb;
                if w_sum <= 0.0 {
                    continue;
                }
                let d = self.pos[a] - self.pos[b];
                let len = d.length();
                if len < 1e-7 {
                    continue;
                }
                let alpha_tilde = c.compliance / sub_dt2;
                let dl = -(len - c.rest) / (w_sum + alpha_tilde);
                let corr = d * (dl / len);
                self.pos[a] += corr * wa;
                self.pos[b] -= corr * wb;
            }

            // 4b. Long-Range Attachments (LRA): clamp free particles to their
            // geodesic tether radius around the nearest pin to stop gravity sag.
            for t in &self.tethers {
                let pi = t.particle as usize;
                let anchor = self.pos[t.pin as usize];
                let d = self.pos[pi] - anchor;
                let len2 = d.length_squared();
                if len2 > t.max_dist * t.max_dist {
                    self.pos[pi] = anchor + d * (t.max_dist / len2.sqrt());
                }
            }

            // 5. Collisions: ground, terrain, rigid bodies, and opt-in self-collision.
            self.collide_environment(solids);
            if self.self_collide {
                self.collide_self();
            }

            // Re-lock pins after collision projection so anchors never drift.
            self.apply_pins(alpha);

            // 6. Derive velocities from position deltas.
            let inv_dt = 1.0 / sub_dt;
            for i in 0..self.pos.len() {
                if self.inv_mass[i] > 0.0 {
                    let mut v = (self.pos[i] - self.prev[i]) * inv_dt;
                    let spd2 = v.length_squared();
                    if spd2 > MAX_SPEED * MAX_SPEED {
                        v *= MAX_SPEED / spd2.sqrt();
                    }
                    self.vel[i] = v;
                } else {
                    self.vel[i] = Vec3::ZERO;
                }
            }
        }
    }

    fn apply_pins(&mut self, alpha: f32) {
        if self.pins.is_empty() {
            return;
        }
        for pin in &self.pins {
            let Some(slot) = self.carriers.iter().position(|&c| c == pin.carrier) else {
                continue;
            };
            let m0 = self.prev_carrier_worlds[slot];
            let m1 = self.curr_carrier_worlds[slot];
            let p0 = m0.transform_point3(pin.local_offset);
            let p1 = m1.transform_point3(pin.local_offset);
            self.pos[pin.particle as usize] = p0.lerp(p1, alpha);
        }
    }

    fn apply_wind(&mut self, t: f32, sub_dt: f32) {
        let drag = self.params.drag;
        if drag <= 0.0 {
            return;
        }
        let (base_dir, strength, turb) = match &self.wind {
            Some(w) if w.strength > 0.0 => (
                Vec3::from(w.direction).normalize_or_zero(),
                w.strength,
                w.turbulence,
            ),
            _ => (Vec3::ZERO, 0.0, 0.0),
        };
        if strength <= 0.0 && drag <= 0.0 {
            return;
        }
        for &[i0, i1, i2] in &self.tris {
            let (a, b, c) = (i0 as usize, i1 as usize, i2 as usize);
            let pa = self.pos[a];
            let pb = self.pos[b];
            let pc = self.pos[c];
            let cross = (pb - pa).cross(pc - pa);
            let dbl_area = cross.length();
            if dbl_area < 1e-7 {
                continue;
            }
            let area = 0.5 * dbl_area;
            let n = cross / dbl_area;
            let v_tri = (self.vel[a] + self.vel[b] + self.vel[c]) * (1.0 / 3.0);

            let v_wind = if strength > 0.0 {
                let center = (pa + pb + pc) * (1.0 / 3.0);
                let gust = if turb > 0.0 {
                    let s1 = (center.x * 1.3 + t * 3.1 + self.seed).sin();
                    let s2 = (center.y * 1.7 - t * 2.3 + self.seed * 1.7).cos();
                    let s3 = (center.z * 1.1 + t * 4.2 - self.seed * 0.9).sin();
                    let gust_vec = Vec3::new(s1 * 0.5 + s2 * 0.5, s3 * 0.35, s2 * 0.5 - s1 * 0.35);
                    base_dir * (1.0 + 0.35 * turb * s1) + gust_vec * (turb * 0.5)
                } else {
                    base_dir
                };
                gust * strength
            } else {
                Vec3::ZERO
            };

            let v_rel = v_wind - v_tri;
            let vn = v_rel.dot(n);
            // Linear + quadratic aerodynamic pressure (still-air parachuting & wind gusts).
            let f_normal = n * (vn * (0.25 + 0.5 * vn.abs()) * area * drag);
            let f_tangent = (v_rel - n * vn) * (area * drag * 0.08);
            let impulse = (f_normal + f_tangent) * (sub_dt / 3.0);
            let max_dv = v_rel.length() * 0.8;

            for k in [a, b, c] {
                let wm = self.inv_mass[k];
                if wm > 0.0 {
                    let mut dv = impulse * wm;
                    let dv_len = dv.length();
                    if dv_len > max_dv && dv_len > 1e-6 {
                        dv *= max_dv / dv_len;
                    }
                    self.vel[k] += dv;
                }
            }
        }
    }

    fn collide_environment(&mut self, solids: &[Solid]) {
        let thick = self.thickness;
        for i in 0..self.pos.len() {
            if self.inv_mass[i] <= 0.0 {
                continue;
            }
            let mut p = self.pos[i];
            let mut contact_normal = Vec3::ZERO;
            let mut total_pen = 0.0f32;

            // Ground plane.
            if let Some(gy) = self.ground {
                let min_y = gy + thick;
                if p.y < min_y {
                    total_pen += min_y - p.y;
                    p.y = min_y;
                    contact_normal += Vec3::Y;
                }
            }

            // Terrains.
            for tc in &self.terrains {
                let lp = tc.inv_world.transform_point3(p);
                if lp.x.abs() <= tc.terrain.size[0] * 0.5 && lp.z.abs() <= tc.terrain.size[1] * 0.5
                {
                    let h = tc.terrain.height_at(lp.x, lp.z);
                    let world_y = tc.world.transform_point3(Vec3::new(lp.x, h, lp.z)).y;
                    let min_y = world_y + thick;
                    if p.y < min_y {
                        total_pen += min_y - p.y;
                        p.y = min_y;
                        contact_normal += Vec3::Y;
                    }
                }
            }

            // Rigid-body solids (static, kinematic, and dynamic).
            for solid in solids {
                match *solid {
                    Solid::Sphere { pos: sc, radius } => {
                        let d = p - sc;
                        let r = radius + thick;
                        let d2 = d.length_squared();
                        if d2 < r * r {
                            let dist = d2.sqrt();
                            let n = if dist > 1e-6 { d / dist } else { Vec3::Y };
                            total_pen += r - dist;
                            p = sc + n * r;
                            contact_normal += n;
                        }
                    }
                    Solid::Box { pos: bc, rot, half } => {
                        let inv_rot = rot.inverse();
                        let lp = inv_rot * (p - bc);
                        let ext = half + Vec3::splat(thick);
                        if lp.x.abs() < ext.x && lp.y.abs() < ext.y && lp.z.abs() < ext.z {
                            let dx = ext.x - lp.x.abs();
                            let dy = ext.y - lp.y.abs();
                            let dz = ext.z - lp.z.abs();
                            let mut pushed = lp;
                            let local_n;
                            let pen;
                            if dx <= dy && dx <= dz {
                                let s = if lp.x >= 0.0 { 1.0 } else { -1.0 };
                                pushed.x = ext.x * s;
                                local_n = Vec3::X * s;
                                pen = dx;
                            } else if dy <= dz {
                                let s = if lp.y >= 0.0 { 1.0 } else { -1.0 };
                                pushed.y = ext.y * s;
                                local_n = Vec3::Y * s;
                                pen = dy;
                            } else {
                                let s = if lp.z >= 0.0 { 1.0 } else { -1.0 };
                                pushed.z = ext.z * s;
                                local_n = Vec3::Z * s;
                                pen = dz;
                            }
                            total_pen += pen;
                            p = bc + rot * pushed;
                            contact_normal += rot * local_n;
                        }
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
                        let r = radius + thick;
                        let d2 = d.length_squared();
                        if d2 < r * r {
                            let dist = d2.sqrt();
                            let n = if dist > 1e-6 { d / dist } else { Vec3::Y };
                            total_pen += r - dist;
                            p = closest + n * r;
                            contact_normal += n;
                        }
                    }
                }
            }

            if total_pen > 0.0 {
                // Planar-DAT / Coulomb tangential friction: leave normal motion
                // clean and clamp tangential slip proportionally to normal push.
                let n = contact_normal.normalize_or_zero();
                let disp = p - self.prev[i];
                let disp_t = disp - n * disp.dot(n);
                let dt_len = disp_t.length();
                if dt_len > 1e-6 {
                    let max_fric = CONTACT_FRICTION * total_pen;
                    let scale = (max_fric / dt_len).min(1.0);
                    self.prev[i] += disp_t * scale;
                }
                self.pos[i] = p;
            }
        }
    }

    fn collide_self(&mut self) {
        let Some(hash) = self.hash.as_mut() else {
            return;
        };
        hash.rebuild(&self.pos);

        let min_dist = 2.0 * self.thickness;
        let min_dist2 = min_dist * min_dist;
        let nx = self.cols + 1;
        let n = self.pos.len();

        for i in 0..n {
            let pi = self.pos[i];
            let wi = self.inv_mass[i];
            let ci = (i % nx) as i32;
            let ri = (i / nx) as i32;
            let cx = hash.cell_coord(pi.x);
            let cy = hash.cell_coord(pi.y);
            let cz = hash.cell_coord(pi.z);

            for dx in -1..=1 {
                for dy in -1..=1 {
                    for dz in -1..=1 {
                        let h = hash.hash_coords(cx + dx, cy + dy, cz + dz);
                        let start = hash.cell_start[h] as usize;
                        let end = hash.cell_start[h + 1] as usize;
                        for &j_u32 in &hash.entries[start..end] {
                            let j = j_u32 as usize;
                            if j <= i {
                                continue;
                            }
                            // Exclude immediate topological neighbors (within 2 grid hops).
                            let cj = (j % nx) as i32;
                            let rj = (j / nx) as i32;
                            if (ci - cj).abs() <= 2 && (ri - rj).abs() <= 2 {
                                continue;
                            }
                            let wj = self.inv_mass[j];
                            let w_sum = wi + wj;
                            if w_sum <= 0.0 {
                                continue;
                            }
                            let d = self.pos[i] - self.pos[j];
                            let d2 = d.length_squared();
                            if d2 >= min_dist2 || d2 < 1e-10 {
                                continue;
                            }
                            let dist = d2.sqrt();
                            let corr = d * ((min_dist - dist) / (dist * w_sum));
                            self.pos[i] += corr * wi;
                            self.pos[j] -= corr * wj;

                            // Mild relative-velocity damping on self-contact.
                            let di = self.pos[i] - self.prev[i];
                            let dj = self.pos[j] - self.prev[j];
                            let avg = (di + dj) * 0.5;
                            if wi > 0.0 {
                                self.prev[i] += (di - avg) * 0.15;
                            }
                            if wj > 0.0 {
                                self.prev[j] += (dj - avg) * 0.15;
                            }
                        }
                    }
                }
            }
        }
    }

    pub(crate) fn finish(self) -> BakedCloth {
        BakedCloth {
            node: self.node,
            cols: self.cols as u32,
            rows: self.rows as u32,
            frames: self.frames,
        }
    }
}

/// Baked cloth vertex snapshots for one `cloth` node, played back on demand.
#[derive(Debug, Clone)]
pub(crate) struct BakedCloth {
    pub(crate) node: NodeIndex,
    pub(crate) cols: u32,
    pub(crate) rows: u32,
    /// Local-space `[x, y, z]` per vertex, concatenated frame by frame.
    frames: Vec<[f32; 3]>,
}

impl BakedCloth {
    /// Interpolate the cloth vertex positions at timeline time `t` into `out`
    /// without allocating after warm-up.
    pub(crate) fn sample(&self, t: f64, rate: f64, out: &mut ClothFrame) {
        let n = ((self.cols + 1) * (self.rows + 1)) as usize;
        out.node = self.node;
        out.cols = self.cols;
        out.rows = self.rows;
        out.positions.resize(n, [0.0; 3]);
        let count = self.frames.len() / n.max(1);
        if count == 0 {
            out.positions.fill([0.0; 3]);
            return;
        }
        let f = (t.max(0.0) * rate / RECORD_EVERY as f64).max(0.0);
        let i = (f.floor() as usize).min(count - 1);
        let j = (i + 1).min(count - 1);
        let u = (f - i as f64).clamp(0.0, 1.0) as f32;
        let a = &self.frames[i * n..(i + 1) * n];
        let b = &self.frames[j * n..(j + 1) * n];
        for k in 0..n {
            out.positions[k] = [
                a[k][0] + (b[k][0] - a[k][0]) * u,
                a[k][1] + (b[k][1] - a[k][1]) * u,
                a[k][2] + (b[k][2] - a[k][2]) * u,
            ];
        }
    }
}

/// Helper to build a `Solid` collider from any rigid body pose.
#[inline]
pub(crate) fn solid_box(pos: Vec3, rot: Quat, half: Vec3) -> Solid {
    Solid::Box { pos, rot, half }
}

#[inline]
pub(crate) fn solid_sphere(pos: Vec3, radius: f32) -> Solid {
    Solid::Sphere { pos, radius }
}

#[inline]
pub(crate) fn solid_capsule(pos: Vec3, rot: Quat, radius: f32, half_len: f32) -> Solid {
    Solid::Capsule {
        pos,
        rot,
        radius,
        half_len,
    }
}
