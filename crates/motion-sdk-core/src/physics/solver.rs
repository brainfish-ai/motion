//! Persistent warm-started contact cache, Union-Find island decomposition,
//! per-island sleeping/waking, and precomputed-Jacobian split-impulse PGS solver
//! with optional deterministic native multithreading (`std::thread::scope`,
//! zero external dependencies, 100% safe Rust).

use glam::{Mat3, Quat, Vec3};
use motion_sdk_spec::{BodyType, Physics};

use super::{Contact, Rb, ITERATIONS};

/// Fractions of cached previous-step normal and tangent impulse applied for warm starting.
const WARM_START_N: f32 = 0.98;
const WARM_START_T: f32 = 0.9;

// ============================================================ Persistent Contact Cache

#[derive(Debug, Clone, Copy, Default)]
struct CacheEntry {
    key: u64,
    gen: u32,
    jn: f32,
    jt1: f32,
    jt2: f32,
    normal: Vec3,
    t1: Vec3,
}

/// Generation-counted flat open-addressing hash table for O(1) warm-start
/// impulse lookup and O(1) per-step reset without zeroing memory.
pub(crate) struct ContactCache {
    prev: Vec<CacheEntry>,
    prev_gen: u32,
    next: Vec<CacheEntry>,
    next_gen: u32,
    next_count: usize,
}

impl Default for ContactCache {
    fn default() -> Self {
        Self::with_capacity(256)
    }
}

impl ContactCache {
    pub(crate) fn with_capacity(cap: usize) -> Self {
        let size = cap.next_power_of_two().max(64);
        Self {
            prev: vec![CacheEntry::default(); size],
            prev_gen: 1,
            next: vec![CacheEntry::default(); size],
            next_gen: 1,
            next_count: 0,
        }
    }

    pub(crate) fn begin_step(&mut self, expected_contacts: usize) {
        std::mem::swap(&mut self.prev, &mut self.next);
        std::mem::swap(&mut self.prev_gen, &mut self.next_gen);
        self.next_gen = self.next_gen.wrapping_add(1).max(1);
        self.next_count = 0;

        let want = (expected_contacts * 2 + 64).next_power_of_two();
        if self.next.len() < want {
            self.next.resize(want, CacheEntry::default());
            self.next_gen = 1;
        }
    }

    #[inline]
    fn get(&self, key: u64) -> Option<CacheEntry> {
        let mask = self.prev.len() - 1;
        let mut idx = hash_u64(key) & mask;
        for _ in 0..8 {
            let e = self.prev[idx];
            if e.gen != self.prev_gen {
                return None;
            }
            if e.key == key {
                return Some(e);
            }
            idx = (idx + 1) & mask;
        }
        None
    }

    #[inline]
    fn insert(&mut self, key: u64, jn: f32, jt1: f32, jt2: f32, normal: Vec3, t1: Vec3) {
        if jn <= 0.0 && jt1 == 0.0 && jt2 == 0.0 {
            return;
        }
        if self.next_count * 2 >= self.next.len() {
            return;
        }
        let mask = self.next.len() - 1;
        let mut idx = hash_u64(key) & mask;
        for _ in 0..8 {
            let e = &mut self.next[idx];
            if e.gen != self.next_gen || e.key == key {
                if e.gen != self.next_gen {
                    self.next_count += 1;
                }
                *e = CacheEntry {
                    key,
                    gen: self.next_gen,
                    jn,
                    jt1,
                    jt2,
                    normal,
                    t1,
                };
                return;
            }
            idx = (idx + 1) & mask;
        }
    }
}

#[inline]
fn contact_key(a: usize, b: Option<usize>, feature: u32) -> u64 {
    let ba = (a as u64) & 0xF_FFFF;
    let bb = b.map_or(0xF_FFFF, |x| (x as u64) & 0xF_FFFF);
    let ff = (feature as u64) & 0xFF_FFFF;
    (ba << 44) | (bb << 24) | ff
}

#[inline]
fn hash_u64(k: u64) -> usize {
    let mut x = k.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    (x ^ (x >> 27)) as usize
}

#[inline]
fn tangent_basis(n: Vec3) -> (Vec3, Vec3) {
    let t1 = if n.x.abs() < 0.8 {
        n.cross(Vec3::X).normalize_or(Vec3::Z)
    } else {
        n.cross(Vec3::Y).normalize_or(Vec3::Z)
    };
    let t2 = n.cross(t1);
    (t1, t2)
}

// ============================================================ Packed SoA Solver Data & Islands

/// Hot 24-byte body velocity state touched inside Gauss-Seidel passes.
#[derive(Debug, Clone, Copy, Default)]
struct SolverVel {
    vel: Vec3,
    ang: Vec3,
}

/// Cold per-body setup state (never touched inside inner PGS passes).
#[derive(Debug, Clone, Copy, Default)]
struct BodySetup {
    rb_idx: u32,
    pos: Vec3,
    inv_mass: f32,
    inv_i_world: Mat3,
}

/// Precomputed-Jacobian normal & split-impulse position constraint.
/// All `ra × n` and `I⁻¹(ra × n)` products are evaluated once per step so the
/// inner Gauss-Seidel pass runs with zero cross products and zero Mat3 multiplies.
#[derive(Debug, Clone, Copy, Default)]
struct NormalConstraint {
    la: u32,
    lb: u32,
    normal: Vec3,
    ra_x_n: Vec3,
    i_ra_n: Vec3,
    rb_x_n: Vec3,
    i_rb_n: Vec3,
    inv_ma: f32,
    inv_mb: f32,
    eff_n: f32,
    static_vn: f32,
    bias: f32,
    pos_bias: f32,
    jn: f32,
    jn_pos: f32,
}

/// Precomputed-Jacobian Coulomb friction cone constraint.
#[derive(Debug, Clone, Copy, Default)]
struct FrictionConstraint {
    la: u32,
    lb: u32,
    t1: Vec3,
    ra_x_t1: Vec3,
    i_ra_t1: Vec3,
    rb_x_t1: Vec3,
    i_rb_t1: Vec3,
    t2: Vec3,
    ra_x_t2: Vec3,
    i_ra_t2: Vec3,
    rb_x_t2: Vec3,
    i_rb_t2: Vec3,
    inv_ma: f32,
    inv_mb: f32,
    eff_t1: f32,
    eff_t2: f32,
    static_vt1: f32,
    static_vt2: f32,
    mu: f32,
    jt1: f32,
    jt2: f32,
}

/// Reusable workspace for O(awake + contacts) Union-Find islands and
/// warm-started precomputed-Jacobian split-impulse PGS solving.
pub(crate) struct SolverWorkspace {
    pub cache: ContactCache,
    /// Bodies woken during the most recent `solve()` call (disjoint from `bp.awake`).
    pub woken: Vec<u32>,
    uf_gen: u32,
    uf_seen: Vec<u32>,
    active_uf: Vec<u32>,
    parent: Vec<u32>,
    island_awake: Vec<bool>,
    island_all_still: Vec<bool>,
    root_to_island: Vec<u32>,
    body_island: Vec<u32>,
    body_local: Vec<u32>,
    island_body_counts: Vec<u32>,
    island_body_offsets: Vec<u32>,
    island_contact_counts: Vec<u32>,
    island_contact_offsets: Vec<u32>,
    body_setup: Vec<BodySetup>,
    solver_vels: Vec<SolverVel>,
    solver_pos: Vec<SolverVel>,
    normal_cs: Vec<NormalConstraint>,
    friction_cs: Vec<FrictionConstraint>,
    contact_keys: Vec<u64>,
    contact_island: Vec<u32>,
}

impl SolverWorkspace {
    pub(crate) fn new(n: usize) -> Self {
        Self {
            cache: ContactCache::with_capacity(n * 4),
            woken: Vec::new(),
            uf_gen: 1,
            uf_seen: vec![0; n],
            active_uf: Vec::with_capacity(n.min(4096)),
            parent: vec![0; n],
            island_awake: vec![false; n],
            island_all_still: vec![true; n],
            root_to_island: vec![u32::MAX; n],
            body_island: vec![u32::MAX; n],
            body_local: vec![0; n],
            island_body_counts: Vec::new(),
            island_body_offsets: Vec::new(),
            island_contact_counts: Vec::new(),
            island_contact_offsets: Vec::new(),
            body_setup: Vec::with_capacity(n.min(4096)),
            solver_vels: Vec::with_capacity(n.min(4096)),
            solver_pos: Vec::with_capacity(n.min(4096)),
            normal_cs: Vec::new(),
            friction_cs: Vec::new(),
            contact_keys: Vec::new(),
            contact_island: Vec::new(),
        }
    }

    #[inline]
    fn next_uf_gen(&mut self) {
        self.uf_gen = self.uf_gen.wrapping_add(1);
        if self.uf_gen == 0 {
            self.uf_seen.fill(0);
            self.uf_gen = 1;
        }
        self.active_uf.clear();
    }

    #[inline]
    fn uf_touch(&mut self, i: u32) {
        let idx = i as usize;
        if self.uf_seen[idx] != self.uf_gen {
            self.uf_seen[idx] = self.uf_gen;
            self.parent[idx] = i;
            self.island_awake[idx] = false;
            self.island_all_still[idx] = true;
            self.root_to_island[idx] = u32::MAX;
            self.body_island[idx] = u32::MAX;
            self.active_uf.push(i);
        }
    }

    #[inline]
    fn find(&mut self, mut x: u32) -> u32 {
        while self.parent[x as usize] != x {
            let p = self.parent[x as usize];
            self.parent[x as usize] = self.parent[p as usize];
            x = p;
        }
        x
    }

    #[inline]
    fn union(&mut self, a: u32, b: u32) {
        let ra = self.find(a);
        let rb = self.find(b);
        if ra != rb {
            // Canonical smallest-index root keeps island order deterministic.
            if ra < rb {
                self.parent[rb as usize] = ra;
            } else {
                self.parent[ra as usize] = rb;
            }
        }
    }

    /// Build contact islands in O(active bodies + contacts), propagate waking,
    /// warm-start and solve all active islands (optionally in parallel across
    /// native threads), and store converged impulses for the next step.
    pub(crate) fn solve(
        &mut self,
        rbs: &mut [Rb],
        phys: &Physics,
        contacts: &[Contact],
        dt: f32,
        threads: usize,
    ) {
        let n = rbs.len();
        if self.parent.len() < n {
            *self = Self::new(n);
        }
        self.woken.clear();
        self.cache.begin_step(contacts.len());
        if contacts.is_empty() {
            return;
        }

        // 1. Touch only dynamic bodies referenced by contacts (O(C) instead of O(N)).
        self.next_uf_gen();
        for c in contacts {
            let a = &rbs[c.a];
            let a_dyn = a.kind == BodyType::Dynamic && a.released;
            if a_dyn {
                self.uf_touch(c.a as u32);
            }
            if let Some(bi) = c.b {
                let b = &rbs[bi];
                let b_dyn = b.kind == BodyType::Dynamic && b.released;
                if b_dyn {
                    self.uf_touch(bi as u32);
                }
                if a_dyn && b_dyn {
                    self.union(c.a as u32, bi as u32);
                }
            }
        }
        if self.active_uf.is_empty() {
            return;
        }

        // 2. Mark islands that contain an energetic pair or moving kinematic hit.
        for c in contacts {
            let a = &rbs[c.a];
            let a_dyn = a.kind == BodyType::Dynamic && a.released;
            if let Some(bi) = c.b {
                let b = &rbs[bi];
                let b_dyn = b.kind == BodyType::Dynamic && b.released;
                if a_dyn && b_dyn {
                    if !a.asleep || !b.asleep {
                        let rel = a.vel_at(c.point) - b.vel_at(c.point);
                        if rel.length_squared() > 0.04 {
                            let root = self.find(c.a as u32) as usize;
                            self.island_awake[root] = true;
                        }
                    }
                } else if a_dyn && b.kind == BodyType::Kinematic {
                    let vb = b.vel_at(c.point);
                    if vb.length_squared() > 1e-6 {
                        let root = self.find(c.a as u32) as usize;
                        self.island_awake[root] = true;
                    }
                } else if b_dyn && a.kind == BodyType::Kinematic {
                    let va = a.vel_at(c.point);
                    if va.length_squared() > 1e-6 {
                        let root = self.find(bi as u32) as usize;
                        self.island_awake[root] = true;
                    }
                }
            }
        }

        // Sort touched bodies so local body indices within every island are
        // strictly deterministic in ascending body-index order.
        self.active_uf.sort_unstable();

        // Wake every sleeping body in an energetic island.
        for k in 0..self.active_uf.len() {
            let bi = self.active_uf[k];
            let i = bi as usize;
            if rbs[i].asleep {
                let root = self.find(bi) as usize;
                if self.island_awake[root] {
                    rbs[i].asleep = false;
                    rbs[i].still = 0.0;
                    self.woken.push(bi);
                }
            }
        }

        // 3. Assign compact island ids to every island with at least one active contact.
        self.island_body_counts.clear();
        self.island_contact_counts.clear();
        self.contact_island.clear();
        self.contact_island.resize(contacts.len(), u32::MAX);

        for (ci, c) in contacts.iter().enumerate() {
            let a_mov = rbs[c.a].moving();
            let b_mov = c.b.is_some_and(|bi| rbs[bi].moving());
            if !a_mov && !b_mov {
                continue;
            }
            let rep = if a_mov { c.a } else { c.b.unwrap() };
            let root = self.find(rep as u32) as usize;
            let isl = if self.root_to_island[root] == u32::MAX {
                let id = self.island_contact_counts.len() as u32;
                self.root_to_island[root] = id;
                self.island_body_counts.push(0);
                self.island_contact_counts.push(0);
                id
            } else {
                self.root_to_island[root]
            };
            self.contact_island[ci] = isl;
            self.island_contact_counts[isl as usize] += 1;
        }

        let num_islands = self.island_contact_counts.len();
        if num_islands == 0 {
            return;
        }

        // Count awake bodies per active island (already in ascending body-index order).
        for k in 0..self.active_uf.len() {
            let bi = self.active_uf[k];
            let i = bi as usize;
            if !rbs[i].moving() {
                continue;
            }
            let root = self.find(bi) as usize;
            let isl = self.root_to_island[root];
            if isl != u32::MAX {
                self.body_island[i] = isl;
                self.island_body_counts[isl as usize] += 1;
            }
        }

        // Prefix sums for contiguous per-island body and contact slices.
        self.island_body_offsets.clear();
        self.island_body_offsets.resize(num_islands + 1, 0);
        self.island_contact_offsets.clear();
        self.island_contact_offsets.resize(num_islands + 1, 0);
        let mut b_sum = 0u32;
        let mut c_sum = 0u32;
        for isl in 0..num_islands {
            self.island_body_offsets[isl] = b_sum;
            b_sum += self.island_body_counts[isl];
            self.island_body_counts[isl] = 0;

            self.island_contact_offsets[isl] = c_sum;
            c_sum += self.island_contact_counts[isl];
            self.island_contact_counts[isl] = 0;
        }
        self.island_body_offsets[num_islands] = b_sum;
        self.island_contact_offsets[num_islands] = c_sum;

        // Pack SoA body velocity + cold setup buffers.
        let b_total = b_sum as usize;
        self.body_setup.resize(b_total, BodySetup::default());
        self.solver_vels.resize(b_total, SolverVel::default());
        self.solver_pos.clear();
        self.solver_pos.resize(b_total, SolverVel::default());

        for k in 0..self.active_uf.len() {
            let bi = self.active_uf[k];
            let i = bi as usize;
            let isl = self.body_island[i];
            if isl == u32::MAX {
                continue;
            }
            let local = self.island_body_counts[isl as usize];
            self.island_body_counts[isl as usize] = local + 1;
            self.body_local[i] = local;
            let dst = (self.island_body_offsets[isl as usize] + local) as usize;
            let rb = &rbs[i];
            self.body_setup[dst] = BodySetup {
                rb_idx: bi,
                pos: rb.pos,
                inv_mass: rb.inv_mass,
                inv_i_world: rb.inv_i_world(),
            };
            self.solver_vels[dst] = SolverVel {
                vel: rb.vel,
                ang: rb.ang,
            };
        }

        // Pack precomputed-Jacobian normal & friction constraints with warm start.
        let floor = (
            phys.ground_bounce.clamp(0.0, 1.0),
            phys.ground_friction.max(0.0),
        );
        let c_total = c_sum as usize;
        self.normal_cs.resize(c_total, NormalConstraint::default());
        self.friction_cs
            .resize(c_total, FrictionConstraint::default());
        self.contact_keys.resize(c_total, 0);

        for (ci, c) in contacts.iter().enumerate() {
            let isl = self.contact_island[ci];
            if isl == u32::MAX {
                continue;
            }
            let b_off = self.island_body_offsets[isl as usize] as usize;
            let a_mov = rbs[c.a].moving();
            let b_mov = c.b.is_some_and(|bi| rbs[bi].moving());

            // Ensure `la` is always an awake SolverBody; flip normal if needed.
            let (ia, ib_opt, normal) = if a_mov {
                (c.a, c.b, c.normal)
            } else {
                (c.b.unwrap(), Some(c.a), -c.normal)
            };
            let la = self.body_local[ia];
            let sa = self.body_setup[b_off + la as usize];
            let va_state = self.solver_vels[b_off + la as usize];
            let ra = c.point - sa.pos;

            let (lb, rb_vec, inv_mb, ib_w, static_vb, vb, e, mu) = match ib_opt {
                Some(bi) if (a_mov && b_mov) => {
                    let lb = self.body_local[bi];
                    let sb = self.body_setup[b_off + lb as usize];
                    let vb_state = self.solver_vels[b_off + lb as usize];
                    let rb_v = c.point - sb.pos;
                    (
                        lb,
                        rb_v,
                        sb.inv_mass,
                        sb.inv_i_world,
                        Vec3::ZERO,
                        vb_state.vel + vb_state.ang.cross(rb_v),
                        rbs[ia].bounce.max(rbs[bi].bounce),
                        (rbs[ia].friction * rbs[bi].friction).sqrt(),
                    )
                }
                Some(bi) => {
                    let b = &rbs[bi];
                    let vb = b.vel_at(c.point);
                    (
                        u32::MAX,
                        Vec3::ZERO,
                        0.0,
                        Mat3::ZERO,
                        vb,
                        vb,
                        rbs[ia].bounce.max(b.bounce),
                        (rbs[ia].friction * b.friction).sqrt(),
                    )
                }
                None => (
                    u32::MAX,
                    Vec3::ZERO,
                    0.0,
                    Mat3::ZERO,
                    Vec3::ZERO,
                    Vec3::ZERO,
                    rbs[ia].bounce.max(floor.0),
                    (rbs[ia].friction * floor.1).sqrt(),
                ),
            };

            let (t1, t2) = tangent_basis(normal);
            let inv_m_sum = sa.inv_mass + inv_mb;

            let ra_x_n = ra.cross(normal);
            let i_ra_n = sa.inv_i_world * ra_x_n;
            let ra_x_t1 = ra.cross(t1);
            let i_ra_t1 = sa.inv_i_world * ra_x_t1;
            let ra_x_t2 = ra.cross(t2);
            let i_ra_t2 = sa.inv_i_world * ra_x_t2;

            let (rb_x_n, i_rb_n, rb_x_t1, i_rb_t1, rb_x_t2, i_rb_t2, eff_n, eff_t1, eff_t2) =
                if lb != u32::MAX {
                    let rxn = rb_vec.cross(normal);
                    let irxn = ib_w * rxn;
                    let rxt1 = rb_vec.cross(t1);
                    let irxt1 = ib_w * rxt1;
                    let rxt2 = rb_vec.cross(t2);
                    let irxt2 = ib_w * rxt2;
                    (
                        rxn,
                        irxn,
                        rxt1,
                        irxt1,
                        rxt2,
                        irxt2,
                        1.0 / (inv_m_sum + ra_x_n.dot(i_ra_n) + rxn.dot(irxn)).max(1e-9),
                        1.0 / (inv_m_sum + ra_x_t1.dot(i_ra_t1) + rxt1.dot(irxt1)).max(1e-9),
                        1.0 / (inv_m_sum + ra_x_t2.dot(i_ra_t2) + rxt2.dot(irxt2)).max(1e-9),
                    )
                } else {
                    (
                        Vec3::ZERO,
                        Vec3::ZERO,
                        Vec3::ZERO,
                        Vec3::ZERO,
                        Vec3::ZERO,
                        Vec3::ZERO,
                        1.0 / (inv_m_sum + ra_x_n.dot(i_ra_n)).max(1e-9),
                        1.0 / (inv_m_sum + ra_x_t1.dot(i_ra_t1)).max(1e-9),
                        1.0 / (inv_m_sum + ra_x_t2.dot(i_ra_t2)).max(1e-9),
                    )
                };

            let va = va_state.vel + va_state.ang.cross(ra);
            let vn = (va - vb).dot(normal);
            let bias = if vn < -1.0 { -e * vn } else { 0.0 };
            let pos_bias = (0.2 / dt * (c.depth - 0.005).max(0.0)).min(2.0);

            let key = contact_key(ia, ib_opt, c.feature);
            let (jn, jt1, jt2) = if let Some(prev) = self.cache.get(key) {
                if prev.normal.dot(normal) > 0.9 {
                    let prev_t2 = prev.normal.cross(prev.t1);
                    let prev_jt = (prev.t1 * prev.jt1 + prev_t2 * prev.jt2) * WARM_START_T;
                    (prev.jn * WARM_START_N, prev_jt.dot(t1), prev_jt.dot(t2))
                } else {
                    (0.0, 0.0, 0.0)
                }
            } else {
                (0.0, 0.0, 0.0)
            };

            let slot = self.island_contact_counts[isl as usize];
            self.island_contact_counts[isl as usize] = slot + 1;
            let dst = (self.island_contact_offsets[isl as usize] + slot) as usize;
            self.contact_keys[dst] = key;
            self.normal_cs[dst] = NormalConstraint {
                la,
                lb,
                normal,
                ra_x_n,
                i_ra_n,
                rb_x_n,
                i_rb_n,
                inv_ma: sa.inv_mass,
                inv_mb,
                eff_n,
                static_vn: static_vb.dot(normal),
                bias,
                pos_bias,
                jn,
                jn_pos: 0.0,
            };
            self.friction_cs[dst] = FrictionConstraint {
                la,
                lb,
                t1,
                ra_x_t1,
                i_ra_t1,
                rb_x_t1,
                i_rb_t1,
                t2,
                ra_x_t2,
                i_ra_t2,
                rb_x_t2,
                i_rb_t2,
                inv_ma: sa.inv_mass,
                inv_mb,
                eff_t1,
                eff_t2,
                static_vt1: static_vb.dot(t1),
                static_vt2: static_vb.dot(t2),
                mu,
                jt1,
                jt2,
            };
        }

        // 4. Solve islands (parallelized across disjoint island slices on native
        //    when beneficial; strictly deterministic because islands share zero
        //    bodies or contacts).
        #[cfg(not(target_arch = "wasm32"))]
        let use_parallel = threads > 1 && num_islands >= 2 && c_total >= 256;
        #[cfg(target_arch = "wasm32")]
        let use_parallel = false;
        let _ = threads;

        if use_parallel {
            #[cfg(not(target_arch = "wasm32"))]
            solve_islands_parallel(
                &mut self.solver_vels,
                &mut self.solver_pos,
                &mut self.normal_cs,
                &mut self.friction_cs,
                &self.island_body_offsets[..=num_islands],
                &self.island_contact_offsets[..=num_islands],
                threads,
            );
        } else {
            for isl in 0..num_islands {
                let bs = self.island_body_offsets[isl] as usize;
                let be = self.island_body_offsets[isl + 1] as usize;
                let cs = self.island_contact_offsets[isl] as usize;
                let ce = self.island_contact_offsets[isl + 1] as usize;
                solve_one_island(
                    &mut self.solver_vels[bs..be],
                    &mut self.solver_pos[bs..be],
                    &mut self.normal_cs[cs..ce],
                    &mut self.friction_cs[cs..ce],
                );
            }
        }

        // 5. Scatter solved velocities + split-impulse positional corrections
        //    back to `rbs` and update warm-start cache.
        let half_dt = 0.5 * dt;
        for k in 0..b_total {
            let rb = &mut rbs[self.body_setup[k].rb_idx as usize];
            let sv = self.solver_vels[k];
            rb.vel = sv.vel;
            rb.ang = sv.ang;
            let sp = self.solver_pos[k];
            if sp.vel != Vec3::ZERO || sp.ang != Vec3::ZERO {
                rb.pos += sp.vel * dt;
                let w4 = Quat::from_xyzw(sp.ang.x, sp.ang.y, sp.ang.z, 0.0);
                rb.rot = (rb.rot + w4 * rb.rot * half_dt).normalize();
            }
        }
        for k in 0..c_total {
            let nc = &self.normal_cs[k];
            let fc = &self.friction_cs[k];
            self.cache.insert(
                self.contact_keys[k],
                nc.jn,
                fc.jt1,
                fc.jt2,
                nc.normal,
                fc.t1,
            );
        }
    }

    /// Put entire settled islands to sleep together once every dynamic body in
    /// the island has remained below the sleep threshold for `> 0.5s`, touching
    /// only awake bodies in O(awake + contacts).
    pub(crate) fn update_island_sleep(
        &mut self,
        rbs: &mut [Rb],
        awake: &[u32],
        contacts: &[Contact],
        dt: f32,
    ) {
        self.next_uf_gen();
        for &bi in awake {
            let i = bi as usize;
            let rb = &mut rbs[i];
            if rb.moving() {
                self.uf_touch(bi);
                if rb.vel.length_squared() < 0.0025 && rb.ang.length_squared() < 0.0025 {
                    rb.still += dt;
                } else {
                    rb.still = 0.0;
                }
            }
        }
        for k in 0..self.woken.len() {
            let bi = self.woken[k];
            let i = bi as usize;
            let rb = &mut rbs[i];
            if rb.moving() {
                self.uf_touch(bi);
                if rb.vel.length_squared() < 0.0025 && rb.ang.length_squared() < 0.0025 {
                    rb.still += dt;
                } else {
                    rb.still = 0.0;
                }
            }
        }
        if self.active_uf.is_empty() {
            return;
        }
        for c in contacts {
            if let Some(bi) = c.b {
                if self.uf_seen[c.a] == self.uf_gen && self.uf_seen[bi] == self.uf_gen {
                    self.union(c.a as u32, bi as u32);
                }
            }
        }
        for k in 0..self.active_uf.len() {
            let bi = self.active_uf[k];
            let root = self.find(bi) as usize;
            if rbs[bi as usize].still <= 0.5 {
                self.island_all_still[root] = false;
            }
        }
        for k in 0..self.active_uf.len() {
            let bi = self.active_uf[k];
            let root = self.find(bi) as usize;
            if self.island_all_still[root] {
                let rb = &mut rbs[bi as usize];
                rb.asleep = true;
                rb.vel = Vec3::ZERO;
                rb.ang = Vec3::ZERO;
            }
        }
    }
}

#[inline]
fn solve_normal(vels: &mut [SolverVel], c: &mut NormalConstraint) {
    let a = vels[c.la as usize];
    let mut vn = a.vel.dot(c.normal) + a.ang.dot(c.ra_x_n) - c.static_vn;
    if c.lb != u32::MAX {
        let b = vels[c.lb as usize];
        vn -= b.vel.dot(c.normal) + b.ang.dot(c.rb_x_n);
    }
    let old_jn = c.jn;
    c.jn = (old_jn + (-vn + c.bias) * c.eff_n).max(0.0);
    let djn = c.jn - old_jn;
    if djn == 0.0 {
        return;
    }
    let a_mut = &mut vels[c.la as usize];
    a_mut.vel += c.normal * (djn * c.inv_ma);
    a_mut.ang += c.i_ra_n * djn;
    if c.lb != u32::MAX {
        let b_mut = &mut vels[c.lb as usize];
        b_mut.vel -= c.normal * (djn * c.inv_mb);
        b_mut.ang -= c.i_rb_n * djn;
    }
}

#[inline]
fn solve_friction(vels: &mut [SolverVel], c: &mut FrictionConstraint, jn: f32) {
    let max_f = c.mu * jn;
    let old_jt1 = c.jt1;
    let old_jt2 = c.jt2;
    let (new_jt1, new_jt2) = if max_f > 0.0 {
        let a = vels[c.la as usize];
        let mut vt1 = a.vel.dot(c.t1) + a.ang.dot(c.ra_x_t1) - c.static_vt1;
        let mut vt2 = a.vel.dot(c.t2) + a.ang.dot(c.ra_x_t2) - c.static_vt2;
        if c.lb != u32::MAX {
            let b = vels[c.lb as usize];
            vt1 -= b.vel.dot(c.t1) + b.ang.dot(c.rb_x_t1);
            vt2 -= b.vel.dot(c.t2) + b.ang.dot(c.rb_x_t2);
        }
        let mut jt1 = old_jt1 - vt1 * c.eff_t1;
        let mut jt2 = old_jt2 - vt2 * c.eff_t2;
        let f2 = jt1 * jt1 + jt2 * jt2;
        if f2 > max_f * max_f {
            let s = max_f / f2.sqrt();
            jt1 *= s;
            jt2 *= s;
        }
        (jt1, jt2)
    } else {
        (0.0, 0.0)
    };
    c.jt1 = new_jt1;
    c.jt2 = new_jt2;
    let djt1 = new_jt1 - old_jt1;
    let djt2 = new_jt2 - old_jt2;
    if djt1 == 0.0 && djt2 == 0.0 {
        return;
    }
    let lin = c.t1 * djt1 + c.t2 * djt2;
    let a_mut = &mut vels[c.la as usize];
    a_mut.vel += lin * c.inv_ma;
    a_mut.ang += c.i_ra_t1 * djt1 + c.i_ra_t2 * djt2;
    if c.lb != u32::MAX {
        let b_mut = &mut vels[c.lb as usize];
        b_mut.vel -= lin * c.inv_mb;
        b_mut.ang -= c.i_rb_t1 * djt1 + c.i_rb_t2 * djt2;
    }
}

#[inline]
fn solve_position(pos_vels: &mut [SolverVel], c: &mut NormalConstraint) {
    if c.pos_bias <= 0.0 && c.jn_pos == 0.0 {
        return;
    }
    let a = pos_vels[c.la as usize];
    let mut vn = a.vel.dot(c.normal) + a.ang.dot(c.ra_x_n);
    if c.lb != u32::MAX {
        let b = pos_vels[c.lb as usize];
        vn -= b.vel.dot(c.normal) + b.ang.dot(c.rb_x_n);
    }
    let old_jn = c.jn_pos;
    c.jn_pos = (old_jn + (-vn + c.pos_bias) * c.eff_n).max(0.0);
    let djn = c.jn_pos - old_jn;
    if djn == 0.0 {
        return;
    }
    let a_mut = &mut pos_vels[c.la as usize];
    a_mut.vel += c.normal * (djn * c.inv_ma);
    a_mut.ang += c.i_ra_n * djn;
    if c.lb != u32::MAX {
        let b_mut = &mut pos_vels[c.lb as usize];
        b_mut.vel -= c.normal * (djn * c.inv_mb);
        b_mut.ang -= c.i_rb_n * djn;
    }
}

fn solve_one_island(
    vels: &mut [SolverVel],
    pos_vels: &mut [SolverVel],
    normal_cs: &mut [NormalConstraint],
    friction_cs: &mut [FrictionConstraint],
) {
    let n = normal_cs.len();
    let mut any_pos = false;
    // Apply warm-started impulses before Gauss-Seidel iterations.
    for k in 0..n {
        let nc = &normal_cs[k];
        let fc = &friction_cs[k];
        if nc.pos_bias > 0.0 {
            any_pos = true;
        }
        if nc.jn == 0.0 && fc.jt1 == 0.0 && fc.jt2 == 0.0 {
            continue;
        }
        let lin = nc.normal * nc.jn + fc.t1 * fc.jt1 + fc.t2 * fc.jt2;
        let a = &mut vels[nc.la as usize];
        a.vel += lin * nc.inv_ma;
        a.ang += nc.i_ra_n * nc.jn + fc.i_ra_t1 * fc.jt1 + fc.i_ra_t2 * fc.jt2;
        if nc.lb != u32::MAX {
            let b = &mut vels[nc.lb as usize];
            b.vel -= lin * nc.inv_mb;
            b.ang -= nc.i_rb_n * nc.jn + fc.i_rb_t1 * fc.jt1 + fc.i_rb_t2 * fc.jt2;
        }
    }

    // Solve friction, velocity normal, and split-impulse position constraints
    // in separate passes with symmetric alternating sweeps so manifold corners
    // balance torques cleanly without injecting kinetic energy.
    for iter in 0..ITERATIONS {
        let rev = (iter & 1) != 0;
        for k in 0..n {
            let idx = if rev { n - 1 - k } else { k };
            solve_normal(vels, &mut normal_cs[idx]);
        }
        for k in 0..n {
            let idx = if rev { n - 1 - k } else { k };
            let jn = normal_cs[idx].jn;
            solve_friction(vels, &mut friction_cs[idx], jn);
        }
        if any_pos && iter < 4 {
            for k in 0..n {
                let idx = if rev { n - 1 - k } else { k };
                solve_position(pos_vels, &mut normal_cs[idx]);
            }
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn solve_islands_parallel(
    vels: &mut [SolverVel],
    pos_vels: &mut [SolverVel],
    normal_cs: &mut [NormalConstraint],
    friction_cs: &mut [FrictionConstraint],
    body_offsets: &[u32],
    contact_offsets: &[u32],
    threads: usize,
) {
    let num_islands = body_offsets.len() - 1;
    let total_contacts = contact_offsets[num_islands] as usize;
    let target = (total_contacts / threads).max(64);

    // Partition islands into `<= threads` disjoint contiguous ranges.
    let mut ranges: Vec<(usize, usize)> = Vec::with_capacity(threads);
    let mut start = 0usize;
    while start < num_islands {
        let mut end = start + 1;
        let base_c = contact_offsets[start] as usize;
        while end < num_islands && ranges.len() + 1 < threads {
            if contact_offsets[end] as usize - base_c >= target {
                break;
            }
            end += 1;
        }
        if ranges.len() + 1 == threads {
            end = num_islands;
        }
        ranges.push((start, end));
        start = end;
    }

    std::thread::scope(|scope| {
        let mut rem_vels = vels;
        let mut rem_pos = pos_vels;
        let mut rem_nc = normal_cs;
        let mut rem_fc = friction_cs;
        let mut b_base = 0usize;
        let mut c_base = 0usize;
        for (i_start, i_end) in ranges {
            let b_end = body_offsets[i_end] as usize;
            let c_end = contact_offsets[i_end] as usize;
            let (v_slice, v_rest) = rem_vels.split_at_mut(b_end - b_base);
            let (p_slice, p_rest) = rem_pos.split_at_mut(b_end - b_base);
            let (nc_slice, nc_rest) = rem_nc.split_at_mut(c_end - c_base);
            let (fc_slice, fc_rest) = rem_fc.split_at_mut(c_end - c_base);
            rem_vels = v_rest;
            rem_pos = p_rest;
            rem_nc = nc_rest;
            rem_fc = fc_rest;
            let bo = &body_offsets[i_start..=i_end];
            let co = &contact_offsets[i_start..=i_end];
            let local_b0 = b_base;
            let local_c0 = c_base;
            b_base = b_end;
            c_base = c_end;

            scope.spawn(move || {
                for k in 0..(bo.len() - 1) {
                    let bs = bo[k] as usize - local_b0;
                    let be = bo[k + 1] as usize - local_b0;
                    let cs = co[k] as usize - local_c0;
                    let ce = co[k + 1] as usize - local_c0;
                    solve_one_island(
                        &mut v_slice[bs..be],
                        &mut p_slice[bs..be],
                        &mut nc_slice[cs..ce],
                        &mut fc_slice[cs..ce],
                    );
                }
            });
        }
    });
}
