//! Scalable O(N) two-level flat CSR spatial-hash broadphase with:
//! - SoA AABB buffers (`aabb_min`, `aabb_max`) updated only for moving bodies
//! - Separate static grid built once at bake start
//! - Zero-duplicate pair emission via the intersection-min-corner cell rule
//! - Deterministic per-body neighbor ordering (independent of hash collisions
//!   and thread scheduling)

use glam::{Mat3, Vec3};
use motion_sdk_spec::BodyType;

use super::gjk::ColliderStore;
use super::{Rb, Shape};

const MAX_CELLS_PER_BODY: i64 = 27;

#[derive(Debug, Clone, Copy, Default)]
struct GridEntry {
    /// Packed `(cx, cy, cz)` signed 21-bit cell key so hash collisions are
    /// filtered without storing 3 × i32 separately.
    cell_key: u64,
    body: u32,
}

#[derive(Default)]
struct CsrGrid {
    inv_cell: f32,
    mask: usize,
    counts: Vec<u32>,
    offsets: Vec<u32>,
    entries: Vec<GridEntry>,
    /// Reusable per-body cell ranges during build.
    ranges: Vec<(u32, [i32; 3], [i32; 3])>,
}

/// Non-generic neighbor predicate so `query_body` is compiled once instead of
/// monomorphizing per caller closure.
#[derive(Clone, Copy)]
enum QueryFilter<'a> {
    All,
    AwakeOrGreater { i: usize, is_awake: &'a [bool] },
    NotAwake(&'a [bool]),
    SleepingDynamic(&'a [Rb]),
}

impl QueryFilter<'_> {
    #[inline]
    fn accept(self, j: usize) -> bool {
        match self {
            Self::All => true,
            Self::AwakeOrGreater { i, is_awake } => !is_awake[j] || i < j,
            Self::NotAwake(is_awake) => !is_awake[j],
            Self::SleepingDynamic(rbs) => {
                let b = &rbs[j];
                b.kind == BodyType::Dynamic && b.released && b.asleep
            }
        }
    }
}

impl CsrGrid {
    fn clear(&mut self) {
        self.entries.clear();
        self.ranges.clear();
        self.mask = 0;
    }

    fn build(
        &mut self,
        bodies: &[u32],
        aabb_min: &[Vec3],
        aabb_max: &[Vec3],
        cell_size: f32,
        overflow: &mut Vec<u32>,
    ) {
        self.inv_cell = 1.0 / cell_size.max(1e-3);
        self.ranges.clear();
        let mut total_entries = 0usize;

        for &bi in bodies {
            let lo = aabb_min[bi as usize];
            let hi = aabb_max[bi as usize];
            let cmin = cell_coords(lo, self.inv_cell);
            let cmax = cell_coords(hi, self.inv_cell);
            let dx = (cmax[0] as i64 - cmin[0] as i64 + 1).max(1);
            let dy = (cmax[1] as i64 - cmin[1] as i64 + 1).max(1);
            let dz = (cmax[2] as i64 - cmin[2] as i64 + 1).max(1);
            if dx * dy * dz > MAX_CELLS_PER_BODY
                || cmin[0].abs() > 1_000_000
                || cmin[1].abs() > 1_000_000
                || cmin[2].abs() > 1_000_000
                || cmax[0].abs() > 1_000_000
                || cmax[1].abs() > 1_000_000
                || cmax[2].abs() > 1_000_000
            {
                overflow.push(bi);
                continue;
            }
            total_entries += (dx * dy * dz) as usize;
            self.ranges.push((bi, cmin, cmax));
        }

        if total_entries == 0 {
            self.entries.clear();
            self.mask = 0;
            return;
        }

        let buckets = (total_entries * 2).next_power_of_two().max(64);
        self.mask = buckets - 1;
        self.counts.clear();
        self.counts.resize(buckets, 0);

        for &(_, cmin, cmax) in &self.ranges {
            for cx in cmin[0]..=cmax[0] {
                for cy in cmin[1]..=cmax[1] {
                    for cz in cmin[2]..=cmax[2] {
                        let key = pack_cell(cx, cy, cz);
                        let b = hash_cell(key) & self.mask;
                        self.counts[b] += 1;
                    }
                }
            }
        }

        self.offsets.clear();
        self.offsets.resize(buckets + 1, 0);
        let mut sum = 0u32;
        for b in 0..buckets {
            self.offsets[b] = sum;
            sum += self.counts[b];
            // Reuse `counts` as write cursor for the scatter pass.
            self.counts[b] = self.offsets[b];
        }
        self.offsets[buckets] = sum;

        self.entries.resize(total_entries, GridEntry::default());
        for &(bi, cmin, cmax) in &self.ranges {
            for cx in cmin[0]..=cmax[0] {
                for cy in cmin[1]..=cmax[1] {
                    for cz in cmin[2]..=cmax[2] {
                        let key = pack_cell(cx, cy, cz);
                        let b = hash_cell(key) & self.mask;
                        let pos = self.counts[b] as usize;
                        self.counts[b] += 1;
                        self.entries[pos] = GridEntry {
                            cell_key: key,
                            body: bi,
                        };
                    }
                }
            }
        }
    }

    /// Query every body `j` in this grid overlapping `i`'s AABB, deduplicated
    /// without a HashSet by checking that `cell(max(min_i, min_j)) == cell`.
    #[allow(clippy::too_many_arguments)]
    fn query_body(
        &self,
        i: usize,
        lo_i: Vec3,
        hi_i: Vec3,
        aabb_min: &[Vec3],
        aabb_max: &[Vec3],
        filter: QueryFilter<'_>,
        out_neighbors: &mut Vec<u32>,
    ) {
        if self.entries.is_empty() {
            return;
        }
        let cmin = cell_coords(lo_i, self.inv_cell);
        let cmax = cell_coords(hi_i, self.inv_cell);
        let dx = (cmax[0] as i64 - cmin[0] as i64 + 1).max(1);
        let dy = (cmax[1] as i64 - cmin[1] as i64 + 1).max(1);
        let dz = (cmax[2] as i64 - cmin[2] as i64 + 1).max(1);
        if dx * dy * dz > MAX_CELLS_PER_BODY * 4 {
            // Very large awake body querying a fine grid: linear scan entries is
            // still safe, though large bodies normally live in `large_bodies`.
            let before = out_neighbors.len();
            for entry in &self.entries {
                let j = entry.body as usize;
                if j == i || !filter.accept(j) {
                    continue;
                }
                if overlaps(lo_i, hi_i, aabb_min[j], aabb_max[j]) {
                    out_neighbors.push(entry.body);
                }
            }
            out_neighbors[before..].sort_unstable();
            out_neighbors.dedup();
            return;
        }
        for cx in cmin[0]..=cmax[0] {
            for cy in cmin[1]..=cmax[1] {
                for cz in cmin[2]..=cmax[2] {
                    let key = pack_cell(cx, cy, cz);
                    let b = hash_cell(key) & self.mask;
                    let start = self.offsets[b] as usize;
                    let end = self.offsets[b + 1] as usize;
                    for entry in &self.entries[start..end] {
                        if entry.cell_key != key {
                            continue;
                        }
                        let j = entry.body as usize;
                        if j == i || !filter.accept(j) {
                            continue;
                        }
                        let lo_j = aabb_min[j];
                        let hi_j = aabb_max[j];
                        if !overlaps(lo_i, hi_i, lo_j, hi_j) {
                            continue;
                        }
                        // Emit only in the unique cell holding the min corner
                        // of the intersection AABB.
                        let inter_min = lo_i.max(lo_j);
                        let ic = cell_coords(inter_min, self.inv_cell);
                        if ic[0] == cx && ic[1] == cy && ic[2] == cz {
                            out_neighbors.push(entry.body);
                        }
                    }
                }
            }
        }
    }
}

/// Persistent broadphase workspace reused across every step of a bake.
pub(crate) struct Broadphase {
    pub aabb_min: Vec<Vec3>,
    pub aabb_max: Vec<Vec3>,
    cell_fine: f32,
    cell_coarse: f32,

    static_fine: CsrGrid,
    static_coarse: CsrGrid,
    static_large: Vec<u32>,

    dyn_indices: Vec<u32>,
    active_dyn_indices: Vec<u32>,
    dyn_fine: CsrGrid,
    dyn_coarse: CsrGrid,
    dyn_large: Vec<u32>,

    sleep_indices: Vec<u32>,
    sleep_fine: CsrGrid,
    sleep_coarse: CsrGrid,
    sleep_large: Vec<u32>,
    sleep_dirty: bool,

    scratch_overflow: Vec<u32>,

    /// Released awake dynamic bodies this step (queriers).
    pub awake: Vec<u32>,
    /// Moving kinematic bodies this step (query sleeping dynamic bodies).
    pub moving_kinematics: Vec<u32>,
    /// Quick bitflag: `is_awake[i] == true` for released awake dynamic bodies.
    pub is_awake: Vec<bool>,
}

impl Broadphase {
    pub(crate) fn new(rbs: &[Rb], store: &ColliderStore) -> Self {
        let n = rbs.len();
        let mut aabb_min = vec![Vec3::ZERO; n];
        let mut aabb_max = vec![Vec3::ZERO; n];
        let mut extents = Vec::with_capacity(n);
        let mut static_indices = Vec::new();
        let mut dyn_indices = Vec::new();

        for (i, rb) in rbs.iter().enumerate() {
            let (lo, hi) = body_aabb(rb, store);
            aabb_min[i] = lo;
            aabb_max[i] = hi;
            if rb.kind == BodyType::Static {
                static_indices.push(i as u32);
            } else {
                dyn_indices.push(i as u32);
                extents.push((hi - lo).max_element());
            }
        }

        // Median dynamic body extent gives an automatic cell size that fits
        // dominoes, rocks, and box towers without manual tuning.
        let cell_fine = if extents.is_empty() {
            1.0
        } else {
            extents.sort_unstable_by(|a, b| a.total_cmp(b));
            let med = extents[extents.len() / 2];
            (med * 1.5).clamp(0.05, 50.0)
        };
        let cell_coarse = cell_fine * 4.0;

        let mut static_fine = CsrGrid::default();
        let mut static_coarse = CsrGrid::default();
        let mut static_mid = Vec::new();
        let mut static_large = Vec::new();
        static_fine.build(
            &static_indices,
            &aabb_min,
            &aabb_max,
            cell_fine,
            &mut static_mid,
        );
        static_coarse.build(
            &static_mid,
            &aabb_min,
            &aabb_max,
            cell_coarse,
            &mut static_large,
        );

        Self {
            aabb_min,
            aabb_max,
            cell_fine,
            cell_coarse,
            static_fine,
            static_coarse,
            static_large,
            dyn_indices,
            active_dyn_indices: Vec::with_capacity(n),
            dyn_fine: CsrGrid::default(),
            dyn_coarse: CsrGrid::default(),
            dyn_large: Vec::new(),
            sleep_indices: Vec::new(),
            sleep_fine: CsrGrid::default(),
            sleep_coarse: CsrGrid::default(),
            sleep_large: Vec::new(),
            sleep_dirty: false,
            scratch_overflow: Vec::new(),
            awake: Vec::with_capacity(n),
            moving_kinematics: Vec::new(),
            is_awake: vec![false; n],
        }
    }

    #[inline]
    pub(crate) fn mark_sleep_dirty(&mut self) {
        self.sleep_dirty = true;
    }

    /// Update AABBs for active dynamic + kinematic bodies and rebuild only the
    /// active spatial hash grids. Sleeping dynamic bodies stay in a persistent
    /// sleep grid that only rebuilds when newly settled bodies enter sleep.
    pub(crate) fn update(&mut self, rbs: &[Rb], store: &ColliderStore, force_all_released: bool) {
        self.awake.clear();
        self.moving_kinematics.clear();
        self.active_dyn_indices.clear();
        let rebuild_sleep = self.sleep_dirty && !force_all_released;
        if rebuild_sleep {
            self.sleep_indices.clear();
        }
        for &bi in &self.dyn_indices {
            let i = bi as usize;
            let rb = &rbs[i];
            let active_dyn =
                rb.kind == BodyType::Dynamic && rb.released && (force_all_released || !rb.asleep);
            self.is_awake[i] = active_dyn;
            if active_dyn {
                self.awake.push(bi);
                self.active_dyn_indices.push(bi);
                let (lo, hi) = body_aabb(rb, store);
                self.aabb_min[i] = lo;
                self.aabb_max[i] = hi;
            } else if !rb.released {
                // Kinematic or pre-release keyed body.
                self.active_dyn_indices.push(bi);
                let (lo, hi) = body_aabb(rb, store);
                self.aabb_min[i] = lo;
                self.aabb_max[i] = hi;
                if !force_all_released
                    && rb.kind == BodyType::Kinematic
                    && (rb.vel.length_squared() > 1e-10 || rb.ang.length_squared() > 1e-10)
                {
                    self.moving_kinematics.push(bi);
                }
            } else if rebuild_sleep {
                // Released sleeping dynamic body: refresh AABB once when entering sleep grid.
                let (lo, hi) = body_aabb(rb, store);
                self.aabb_min[i] = lo;
                self.aabb_max[i] = hi;
                self.sleep_indices.push(bi);
            }
        }

        if rebuild_sleep {
            self.sleep_dirty = false;
            self.scratch_overflow.clear();
            self.sleep_large.clear();
            self.sleep_fine.build(
                &self.sleep_indices,
                &self.aabb_min,
                &self.aabb_max,
                self.cell_fine,
                &mut self.scratch_overflow,
            );
            self.sleep_coarse.build(
                &self.scratch_overflow,
                &self.aabb_min,
                &self.aabb_max,
                self.cell_coarse,
                &mut self.sleep_large,
            );
        }

        if self.awake.is_empty() && self.moving_kinematics.is_empty() {
            self.dyn_fine.clear();
            self.dyn_coarse.clear();
            self.dyn_large.clear();
            return;
        }

        self.scratch_overflow.clear();
        self.dyn_large.clear();
        self.dyn_fine.build(
            &self.active_dyn_indices,
            &self.aabb_min,
            &self.aabb_max,
            self.cell_fine,
            &mut self.scratch_overflow,
        );
        self.dyn_coarse.build(
            &self.scratch_overflow,
            &self.aabb_min,
            &self.aabb_max,
            self.cell_coarse,
            &mut self.dyn_large,
        );
    }

    /// Collect sleeping dynamic bodies overlapping moving kinematic body `k`.
    pub(crate) fn query_sleeping_for_kinematic(&self, k: usize, rbs: &[Rb], out: &mut Vec<u32>) {
        out.clear();
        let lo_k = self.aabb_min[k];
        let hi_k = self.aabb_max[k];
        let sleep_dyn = QueryFilter::SleepingDynamic(rbs);
        self.sleep_fine.query_body(
            k,
            lo_k,
            hi_k,
            &self.aabb_min,
            &self.aabb_max,
            sleep_dyn,
            out,
        );
        self.sleep_coarse.query_body(
            k,
            lo_k,
            hi_k,
            &self.aabb_min,
            &self.aabb_max,
            sleep_dyn,
            out,
        );
        for &bj in &self.sleep_large {
            let j = bj as usize;
            if j != k
                && sleep_dyn.accept(j)
                && overlaps(lo_k, hi_k, self.aabb_min[j], self.aabb_max[j])
            {
                out.push(bj);
            }
        }
        if out.len() > 1 {
            out.sort_unstable();
            out.dedup();
        }
    }

    /// Collect all deterministic candidate partner indices `j` overlapping
    /// awake dynamic body `i`. Each awake-awake pair is emitted once (when
    /// `i < j`); awake-sleeping and awake-static/kinematic pairs are always
    /// emitted by the awake body `i`.
    pub(crate) fn query_neighbors(&self, i: usize, out: &mut Vec<u32>) {
        out.clear();
        let lo_i = self.aabb_min[i];
        let hi_i = self.aabb_max[i];

        // Active dynamic/kinematic partners: avoid duplicate awake-awake pairs.
        let dyn_ok = QueryFilter::AwakeOrGreater {
            i,
            is_awake: &self.is_awake,
        };

        self.dyn_fine
            .query_body(i, lo_i, hi_i, &self.aabb_min, &self.aabb_max, dyn_ok, out);
        self.dyn_coarse
            .query_body(i, lo_i, hi_i, &self.aabb_min, &self.aabb_max, dyn_ok, out);
        for &bj in &self.dyn_large {
            let j = bj as usize;
            if j != i
                && dyn_ok.accept(j)
                && overlaps(lo_i, hi_i, self.aabb_min[j], self.aabb_max[j])
            {
                out.push(bj);
            }
        }

        // Sleeping dynamic partners (stale entries for woken bodies are skipped via NotAwake).
        let sleep_ok = QueryFilter::NotAwake(&self.is_awake);
        self.sleep_fine
            .query_body(i, lo_i, hi_i, &self.aabb_min, &self.aabb_max, sleep_ok, out);
        self.sleep_coarse
            .query_body(i, lo_i, hi_i, &self.aabb_min, &self.aabb_max, sleep_ok, out);
        for &bj in &self.sleep_large {
            let j = bj as usize;
            if j != i
                && sleep_ok.accept(j)
                && overlaps(lo_i, hi_i, self.aabb_min[j], self.aabb_max[j])
            {
                out.push(bj);
            }
        }

        // Static partners.
        self.static_fine.query_body(
            i,
            lo_i,
            hi_i,
            &self.aabb_min,
            &self.aabb_max,
            QueryFilter::All,
            out,
        );
        self.static_coarse.query_body(
            i,
            lo_i,
            hi_i,
            &self.aabb_min,
            &self.aabb_max,
            QueryFilter::All,
            out,
        );
        for &bj in &self.static_large {
            let j = bj as usize;
            if overlaps(lo_i, hi_i, self.aabb_min[j], self.aabb_max[j]) {
                out.push(bj);
            }
        }

        // Sort + dedup (only a handful of neighbors per body) so narrowphase
        // order is 100% deterministic regardless of grid level or hash layout.
        if out.len() > 1 {
            out.sort_unstable();
            out.dedup();
        }
    }
}

#[inline]
pub(crate) fn body_aabb(rb: &Rb, store: &ColliderStore) -> (Vec3, Vec3) {
    match rb.shape {
        Shape::Sphere(r) => (rb.pos - Vec3::splat(r), rb.pos + Vec3::splat(r)),
        Shape::Box(h) => {
            let m = Mat3::from_quat(rb.rot);
            let e = Vec3::new(
                m.row(0).abs().dot(h),
                m.row(1).abs().dot(h),
                m.row(2).abs().dot(h),
            );
            (rb.pos - e, rb.pos + e)
        }
        Shape::Capsule { radius, half_len } => {
            let axis = (rb.rot * Vec3::Y).abs() * half_len;
            let e = axis + Vec3::splat(radius);
            (rb.pos - e, rb.pos + e)
        }
        Shape::Hull { id, scale } => store.hulls[id as usize].world_aabb(rb.pos, rb.rot, scale),
        Shape::Mesh(mi) => store.meshes[mi as usize].world_aabb(rb.pos, rb.rot),
    }
}

#[inline]
fn overlaps(la: Vec3, ha: Vec3, lb: Vec3, hb: Vec3) -> bool {
    !(la.cmpgt(hb).any() || lb.cmpgt(ha).any())
}

#[inline]
fn cell_coords(p: Vec3, inv_cell: f32) -> [i32; 3] {
    [
        (p.x * inv_cell).floor() as i32,
        (p.y * inv_cell).floor() as i32,
        (p.z * inv_cell).floor() as i32,
    ]
}

#[inline]
fn pack_cell(cx: i32, cy: i32, cz: i32) -> u64 {
    const BIAS: i32 = 1 << 20;
    const MASK: u64 = (1 << 21) - 1;
    let x = ((cx + BIAS) as u64) & MASK;
    let y = ((cy + BIAS) as u64) & MASK;
    let z = ((cz + BIAS) as u64) & MASK;
    (x << 42) | (y << 21) | z
}

#[inline]
fn hash_cell(key: u64) -> usize {
    // SplitMix64 avalanche.
    let mut x = key.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    (x ^ (x >> 31)) as usize
}
