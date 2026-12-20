#![forbid(unsafe_code)]
//! Localized, exact-filtered mesh booleans.
//!
//! `union`, `difference` and `intersection` of closed, outward-wound
//! triangle meshes, and N-ary batches of them (`union_all`,
//! `difference_all`, `intersection_all`).
//!
//! - **Localized**: only triangles inside the overlap of the two bounds
//!   reach the Morton BVH broad phase, and only triangles that actually
//!   cross are split. Everything else is copied by index.
//! - **Exact**: every topological decision is the sign of a determinant of
//!   input coordinates, answered by adaptive exact predicates. Ties
//!   (coplanar faces, vertices on faces, edges through edges) are broken by
//!   symbolic perturbation, so the output is closed and two-manifold for
//!   any valid input, including coplanar and grazing contact. Constructed
//!   vertices are rounded to `f64`, but no decision is ever taken on them
//!   except loop nesting inside one triangle.
//! - **Adaptive parallelism**: below [`PARALLEL_THRESHOLD`] triangles a
//!   boolean runs on the calling thread; above it the broad phase,
//!   narrow phase, splitting and N-ary subtrees run on the rayon pool.
//!   Output is identical either way. wasm32 builds are sequential and pull
//!   no thread pool in.
//!
//! The perturbation grows the second operand infinitesimally, so a cutter
//! flush with a face cuts through it and solids that touch merge.

mod bvh;
mod cleanup;
mod exact;
mod kernel;
mod mesh;
mod par;
mod predicates;
mod triangulate;

pub mod bsp;
pub mod shapes;

pub use mesh::{Mesh, Topology};
pub use par::threads as worker_threads;

pub(crate) type P3 = [f64; 3];

/// Boolean operation.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Op {
    Union,
    /// `a - b`.
    Difference,
    Intersection,
}

/// Where a boolean runs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Parallelism {
    /// Parallel when the inputs have at least `parallel_threshold`
    /// triangles and more than one worker thread exists.
    #[default]
    Auto,
    Sequential,
    Parallel,
}

/// Triangle count from which `Parallelism::Auto` goes parallel. Smaller
/// booleans finish faster than the pool can wake.
pub const PARALLEL_THRESHOLD: usize = 512;

#[derive(Clone, Copy, Debug)]
pub struct Options {
    pub parallelism: Parallelism,
    pub parallel_threshold: usize,
    /// Near the cut, merge vertices that coplanar contact left a rounding
    /// error apart, drop the faces that collapses, and flip the long edge
    /// of the remaining rounding-thin slivers, whenever the result stays
    /// two-manifold. Chained booleans need it: a later boolean reads such
    /// slivers as tiny self-overlaps.
    pub cleanup: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            parallelism: Parallelism::Auto,
            parallel_threshold: PARALLEL_THRESHOLD,
            cleanup: true,
        }
    }
}

impl Options {
    pub fn sequential() -> Self {
        Self {
            parallelism: Parallelism::Sequential,
            ..Self::default()
        }
    }

    pub fn parallel() -> Self {
        Self {
            parallelism: Parallelism::Parallel,
            ..Self::default()
        }
    }

    fn par_for(&self, triangles: usize) -> bool {
        match self.parallelism {
            Parallelism::Sequential => false,
            Parallelism::Parallel => par::threads() > 1,
            Parallelism::Auto => triangles >= self.parallel_threshold && par::threads() > 1,
        }
    }
}

/// What a boolean did.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Stats {
    /// Triangles of `a` / `b` inside the overlap of the bounds.
    pub localized_a: usize,
    pub localized_b: usize,
    /// Broad-phase pairs and pairs that really cross.
    pub candidate_pairs: usize,
    pub intersecting_pairs: usize,
    /// Constructed vertices.
    pub crossings: usize,
    /// Triangles that were cut.
    pub split_a: usize,
    pub split_b: usize,
    /// Exact ray-parity tests for parts no intersection reaches.
    pub ray_tests: usize,
    /// Vertices merged by the cleanup.
    pub welded_vertices: usize,
    /// Internal consistency failures (zero for valid inputs).
    pub inconsistencies: usize,
    pub parallel: bool,
}

/// `a op b` with default options.
pub fn boolean(a: &Mesh, b: &Mesh, op: Op) -> Mesh {
    boolean_with(a, b, op, &Options::default()).0
}

pub fn boolean_with(a: &Mesh, b: &Mesh, op: Op, opts: &Options) -> (Mesh, Stats) {
    let par = opts.par_for(a.triangles.len() + b.triangles.len());
    let mut stats = Stats {
        parallel: par,
        ..Stats::default()
    };
    let (mesh, touched) = kernel::boolean(a, b, op, par, &mut stats);
    let mesh = if opts.cleanup && !touched.is_empty() {
        let (m, welded) = cleanup::weld(mesh, touched);
        stats.welded_vertices = welded;
        m
    } else {
        mesh
    };
    (mesh.compacted(), stats)
}

pub fn union(a: &Mesh, b: &Mesh) -> Mesh {
    boolean(a, b, Op::Union)
}

pub fn difference(a: &Mesh, b: &Mesh) -> Mesh {
    boolean(a, b, Op::Difference)
}

pub fn intersection(a: &Mesh, b: &Mesh) -> Mesh {
    boolean(a, b, Op::Intersection)
}

/// Union of many solids. Solids are grouped by overlapping bounds; groups
/// are concatenated and each group is reduced as a balanced tree whose
/// subtrees run in parallel.
pub fn union_all(meshes: &[Mesh]) -> Mesh {
    union_all_with(meshes, &Options::default())
}

pub fn union_all_with(meshes: &[Mesh], opts: &Options) -> Mesh {
    let refs: Vec<&Mesh> = meshes.iter().filter(|m| !m.is_empty()).collect();
    let clusters = clusters(&refs);
    let total: usize = refs.iter().map(|m| m.triangles.len()).sum();
    let par = opts.par_for(total);
    let parts = par::map(par, clusters.len(), 1, |c| {
        let group: Vec<&Mesh> = clusters[c].iter().map(|&i| refs[i]).collect();
        reduce(&group, Op::Union, opts)
    });
    Mesh::merge(&parts)
}

/// `base` minus every cutter, as one boolean against their union.
pub fn difference_all(base: &Mesh, cutters: &[Mesh]) -> Mesh {
    difference_all_with(base, cutters, &Options::default())
}

pub fn difference_all_with(base: &Mesh, cutters: &[Mesh], opts: &Options) -> Mesh {
    let Some((lo, hi)) = base.bounds() else {
        return Mesh::default();
    };
    let reach: Vec<Mesh> = cutters
        .iter()
        .filter(|m| {
            m.bounds()
                .is_some_and(|(l, h)| (0..3).all(|k| l[k] <= hi[k] && lo[k] <= h[k]))
        })
        .cloned()
        .collect();
    if reach.is_empty() {
        return base.clone();
    }
    let tool = union_all_with(&reach, opts);
    boolean_with(base, &tool, Op::Difference, opts).0
}

/// Intersection of many solids, reduced as a balanced tree.
pub fn intersection_all(meshes: &[Mesh]) -> Mesh {
    intersection_all_with(meshes, &Options::default())
}

pub fn intersection_all_with(meshes: &[Mesh], opts: &Options) -> Mesh {
    let refs: Vec<&Mesh> = meshes.iter().collect();
    if refs.is_empty() {
        return Mesh::default();
    }
    reduce(&refs, Op::Intersection, opts)
}

fn reduce(meshes: &[&Mesh], op: Op, opts: &Options) -> Mesh {
    match meshes {
        [] => Mesh::default(),
        [m] => (*m).clone(),
        _ => {
            let mid = meshes.len() / 2;
            let total: usize = meshes.iter().map(|m| m.triangles.len()).sum();
            let (l, r) = par::join(
                opts.par_for(total),
                meshes.len(),
                1,
                || reduce(&meshes[..mid], op, opts),
                || reduce(&meshes[mid..], op, opts),
            );
            boolean_with(&l, &r, op, opts).0
        }
    }
}

/// Groups of meshes connected by overlapping (or touching) bounds, in
/// input order.
fn clusters(meshes: &[&Mesh]) -> Vec<Vec<usize>> {
    let boxes: Vec<(P3, P3)> = meshes
        .iter()
        .map(|m| m.bounds().unwrap_or_default())
        .collect();
    let mut parent: Vec<usize> = (0..meshes.len()).collect();
    fn find(p: &mut [usize], mut x: usize) -> usize {
        while p[x] != x {
            p[x] = p[p[x]];
            x = p[x];
        }
        x
    }
    let mut order: Vec<usize> = (0..meshes.len()).collect();
    order.sort_by(|&a, &b| boxes[a].0[0].total_cmp(&boxes[b].0[0]).then(a.cmp(&b)));
    for (i, &a) in order.iter().enumerate() {
        for &b in &order[i + 1..] {
            if boxes[b].0[0] > boxes[a].1[0] {
                break;
            }
            let touch =
                (0..3).all(|k| boxes[a].0[k] <= boxes[b].1[k] && boxes[b].0[k] <= boxes[a].1[k]);
            if touch {
                let (ra, rb) = (find(&mut parent, a), find(&mut parent, b));
                parent[ra.max(rb)] = ra.min(rb);
            }
        }
    }
    let mut out: Vec<Vec<usize>> = Vec::new();
    let mut slot = vec![usize::MAX; meshes.len()];
    for i in 0..meshes.len() {
        let r = find(&mut parent, i);
        if slot[r] == usize::MAX {
            slot[r] = out.len();
            out.push(Vec::new());
        }
        out[slot[r]].push(i);
    }
    out
}
