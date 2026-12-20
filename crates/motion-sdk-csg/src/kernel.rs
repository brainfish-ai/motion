//! The boolean of two closed meshes.
//!
//! 1. Broad phase: only triangles inside the overlap of the two bounds are
//!    considered; `B`'s are put in a Morton BVH and `A`'s query it.
//! 2. Narrow phase: for each candidate pair the exact predicates find the
//!    crossings of each triangle's edges with the other triangle. Under the
//!    symbolic perturbation every intersecting pair has exactly two, which
//!    are the ends of its intersection segment, oriented along
//!    `n_A x n_B`.
//! 3. Crossings are shared by key (edge, triangle), so the two triangles on
//!    an edge and the crossed triangle all use the same vertex; the
//!    crossings on an edge are ordered with an exact predicate.
//! 4. Each triangle that has segments is cut into faces by tracing the
//!    planar map of its boundary and segments (every vertex has degree two
//!    or three, so the trace is combinatorial); closed loops are nested by
//!    winding number. Each face is labelled by the side of the segments it
//!    borders and ear-clipped.
//! 5. Labels flood through shared vertices to untouched triangles; parts
//!    with no segment at all are labelled by an exact ray parity test.
//!
//! Untouched triangles are never split: they are copied to the output by
//! index.

use crate::bvh::{Aabb, Bvh};
use crate::predicates::{self, EdgeOf};
use crate::triangulate::{self, P2};
use crate::{par, Mesh, Op, Stats, P3};
use std::cmp::Ordering;

/// Crossing key: `(kind, edge, triangle)`. Kind 0: an `A` edge through a
/// `B` triangle; kind 1: a `B` edge through an `A` triangle.
type Key = (u8, u64, u32);

#[inline]
fn edge_key(a: u32, b: u32) -> u64 {
    let (lo, hi) = if a < b { (a, b) } else { (b, a) };
    ((lo as u64) << 32) | hi as u64
}

#[inline]
fn edge_ends(k: u64) -> (u32, u32) {
    ((k >> 32) as u32, k as u32)
}

struct Side<'a> {
    mesh: &'a Mesh,
    boxes: Vec<Aabb>,
}

impl<'a> Side<'a> {
    fn new(par: bool, mesh: &'a Mesh) -> Self {
        let boxes = par::map(par, mesh.triangles.len(), 4096, |t| {
            Aabb::of(&tri_points(mesh, t as u32))
        });
        Self { mesh, boxes }
    }

    #[inline]
    fn tri(&self, t: u32) -> [P3; 3] {
        tri_points(self.mesh, t)
    }

    #[inline]
    fn pos(&self, v: u32) -> P3 {
        self.mesh.positions[v as usize]
    }
}

#[inline]
fn tri_points(m: &Mesh, t: u32) -> [P3; 3] {
    m.triangles[t as usize].map(|v| m.positions[v as usize])
}

/// One intersecting pair and its oriented segment.
#[derive(Clone, Copy)]
struct Seg {
    t: u32,
    u: u32,
    start: Key,
    end: Key,
}

/// A cut face of a split triangle.
struct Face {
    /// Inside the other solid.
    inside: bool,
    conflict: bool,
    /// Original corners of the split triangle in this face, in `Split::corners`.
    corners: (usize, usize),
    /// Range in `Split::tris`.
    tris: (usize, usize),
}

/// The faces of one split triangle, sharing two buffers.
struct Split {
    faces: Vec<Face>,
    corners: Vec<u32>,
    tris: Vec<[u32; 3]>,
}

impl Split {
    fn corners(&self, f: &Face) -> &[u32] {
        &self.corners[f.corners.0..f.corners.1]
    }

    fn tris(&self, f: &Face) -> &[[u32; 3]] {
        &self.tris[f.tris.0..f.tris.1]
    }
}

pub(crate) struct Context<'a> {
    a: Side<'a>,
    b: Side<'a>,
    /// Centre of the perturbation (scaling about it grows `B`).
    c: P3,
    box_a: Aabb,
    box_b: Aabb,
    par: bool,
}

pub(crate) fn boolean(
    a: &Mesh,
    b: &Mesh,
    op: Op,
    par: bool,
    stats: &mut Stats,
) -> (Mesh, Vec<u32>) {
    let (Some(ba), Some(bb)) = (a.bounds(), b.bounds()) else {
        return (trivial(a, b, op), Vec::new());
    };
    let box_a = Aabb { lo: ba.0, hi: ba.1 };
    let box_b = Aabb { lo: bb.0, hi: bb.1 };
    if !box_a.overlaps(&box_b) {
        return (trivial(a, b, op), Vec::new());
    }
    let tris = a.triangles.len() + b.triangles.len();
    let (sa, sb) = par::join(par, tris, 4096, || Side::new(par, a), || Side::new(par, b));
    let ctx = Context {
        a: sa,
        b: sb,
        c: [0, 1, 2].map(|k| 0.5 * (bb.0[k] + bb.1[k])),
        box_a,
        box_b,
        par,
    };
    let overlap = Aabb {
        lo: [0, 1, 2].map(|k| ba.0[k].max(bb.0[k])),
        hi: [0, 1, 2].map(|k| ba.1[k].min(bb.1[k])),
    };

    // 1. Broad phase, localized to the overlap box.
    let cand = |s: &Side| -> Vec<u32> {
        (0..s.boxes.len() as u32)
            .filter(|&t| s.boxes[t as usize].overlaps(&overlap))
            .collect()
    };
    let (cand_a, cand_b) = par::join(par, tris, 4096, || cand(&ctx.a), || cand(&ctx.b));
    stats.localized_a = cand_a.len();
    stats.localized_b = cand_b.len();
    let bvh = Bvh::build(par, &ctx.b.boxes, cand_b);
    let pairs: Vec<(u32, u32)> = par::flat_map(par, cand_a.len(), 128, |i, out| {
        let t = cand_a[i];
        bvh.query(&ctx.b.boxes, &ctx.a.boxes[t as usize], |u| out.push((t, u)));
    });
    stats.candidate_pairs = pairs.len();

    // 2. Narrow phase.
    let deg_a = degenerate_flags(par, &ctx.a, pairs.iter().map(|p| p.0));
    let deg_b = degenerate_flags(par, &ctx.b, pairs.iter().map(|p| p.1));
    let results: Vec<Result<Option<Seg>, ()>> = par::map(par, pairs.len(), 512, |i| {
        let (t, u) = pairs[i];
        narrow(&ctx, t, u, deg_a[t as usize], deg_b[u as usize])
    });
    let mut segs = Vec::new();
    for r in results {
        match r {
            Ok(Some(s)) => segs.push(s),
            Ok(None) => {}
            Err(()) => stats.inconsistencies += 1,
        }
    }
    stats.intersecting_pairs = segs.len();

    // 3. Crossings.
    let mut keys: Vec<Key> = segs.iter().flat_map(|s| [s.start, s.end]).collect();
    par::sort(par, &mut keys);
    keys.dedup();
    stats.crossings = keys.len();
    let crossing_pos: Vec<P3> = par::map(par, keys.len(), 1024, |i| crossing_point(&ctx, keys[i]));
    let id_of = |k: &Key| keys.binary_search(k).expect("crossing key") as u32;
    let base = (a.positions.len() + b.positions.len()) as u32;
    let edges = order_edges(&ctx, &keys);

    // 4. Split.
    let mut by_t: Vec<(u32, u32, u32, u32)> = segs
        .iter()
        .map(|s| (s.t, s.u, id_of(&s.start), id_of(&s.end)))
        .collect();
    let mut by_u: Vec<(u32, u32, u32, u32)> =
        by_t.iter().map(|&(t, u, s, e)| (u, t, s, e)).collect();
    par::join(
        par,
        2 * by_t.len(),
        4096,
        || par::sort(par, &mut by_t),
        || par::sort(par, &mut by_u),
    );
    let groups_a = groups(&by_t);
    let groups_b = groups(&by_u);
    let geo = Geometry {
        ctx: &ctx,
        crossing_pos: &crossing_pos,
        edges: &edges,
        base,
    };
    let (faces_a, faces_b) = par::join(
        par,
        groups_a.len() + groups_b.len(),
        64,
        || {
            par::map_init(par, groups_a.len(), 8, SplitScratch::default, |s, g| {
                let (t, r) = groups_a[g];
                geo.split(s, false, t, &by_t[r.0..r.1])
            })
        },
        || {
            par::map_init(par, groups_b.len(), 8, SplitScratch::default, |s, g| {
                let (u, r) = groups_b[g];
                geo.split(s, true, u, &by_u[r.0..r.1])
            })
        },
    );
    stats.split_a = groups_a.len();
    stats.split_b = groups_b.len();

    // 5. Classify.
    let ((keep_a, extra_a), (keep_b, extra_b)) = par::join(
        par,
        tris,
        2048,
        || classify(&ctx, false, &groups_a, &faces_a),
        || classify(&ctx, true, &groups_b, &faces_b),
    );
    for e in [&extra_a, &extra_b] {
        stats.ray_tests += e.ray_tests;
        stats.inconsistencies += e.conflicts;
    }

    // Assemble.
    let (want_a, want_b, flip_b) = match op {
        Op::Union => (false, false, false),
        Op::Intersection => (true, true, false),
        Op::Difference => (false, true, true),
    };
    let off_b = a.positions.len() as u32;
    let mut tris: Vec<[u32; 3]> = Vec::new();
    let split_mark_a = mark(a.triangles.len(), &groups_a);
    let split_mark_b = mark(b.triangles.len(), &groups_b);
    let kept_a = par::flat_map(par, a.triangles.len(), 8192, |t, out| {
        if !split_mark_a[t] && keep_a[t] == Some(want_a) {
            out.push(a.triangles[t]);
        }
    });
    tris.extend(kept_a);
    for s in &faces_a {
        for f in s.faces.iter().filter(|f| f.inside == want_a) {
            tris.extend_from_slice(s.tris(f));
        }
    }
    let orient_b = |t: [u32; 3]| if flip_b { [t[0], t[2], t[1]] } else { t };
    let kept_b = par::flat_map(par, b.triangles.len(), 8192, |t, out| {
        if !split_mark_b[t] && keep_b[t] == Some(want_b) {
            out.push(orient_b(b.triangles[t].map(|v| v + off_b)));
        }
    });
    tris.extend(kept_b);
    for s in &faces_b {
        for f in s.faces.iter().filter(|f| f.inside == want_b) {
            tris.extend(s.tris(f).iter().map(|&t| orient_b(t)));
        }
    }

    let mut positions = Vec::with_capacity(base as usize + crossing_pos.len());
    positions.extend_from_slice(&a.positions);
    positions.extend_from_slice(&b.positions);
    positions.extend_from_slice(&crossing_pos);
    // Vertices near the cut, where coplanar contact can make positions coincide.
    let mut touched: Vec<u32> = (base..base + crossing_pos.len() as u32).collect();
    for &(t, _) in &groups_a {
        touched.extend(a.triangles[t as usize]);
    }
    for &(u, _) in &groups_b {
        touched.extend(b.triangles[u as usize].map(|v| v + off_b));
    }
    (Mesh::new(positions, tris), touched)
}

fn trivial(a: &Mesh, b: &Mesh, op: Op) -> Mesh {
    match op {
        Op::Union => Mesh::merge([a, b]),
        Op::Difference => a.clone(),
        Op::Intersection => Mesh::default(),
    }
}

fn mark(n: usize, groups: &[(u32, (usize, usize))]) -> Vec<bool> {
    let mut m = vec![false; n];
    for &(t, _) in groups {
        m[t as usize] = true;
    }
    m
}

fn groups(sorted: &[(u32, u32, u32, u32)]) -> Vec<(u32, (usize, usize))> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < sorted.len() {
        let mut j = i;
        while j < sorted.len() && sorted[j].0 == sorted[i].0 {
            j += 1;
        }
        out.push((sorted[i].0, (i, j)));
        i = j;
    }
    out
}

fn degenerate_flags(par: bool, s: &Side, used: impl Iterator<Item = u32>) -> Vec<bool> {
    let n = s.mesh.triangles.len();
    let mut seen = vec![false; n];
    for t in used {
        seen[t as usize] = true;
    }
    par::map(par, n, 4096, |t| {
        seen[t] && predicates::is_degenerate(&s.tri(t as u32))
    })
}

/// Exact crossings of `T` (in `A`) and `U` (in `B`).
fn narrow(ctx: &Context, t: u32, u: u32, deg_t: bool, deg_u: bool) -> Result<Option<Seg>, ()> {
    let tv = ctx.a.mesh.triangles[t as usize];
    let uv = ctx.b.mesh.triangles[u as usize];
    let tp = ctx.a.tri(t);
    let up = ctx.b.tri(u);
    let c = ctx.c;
    let mut su = [0i8; 3];
    if !deg_u {
        let plane = predicates::Plane::new(&up);
        let mut tie = 0;
        for k in 0..3 {
            su[k] = match plane.side(tp[k]) {
                Some(0) => {
                    if tie == 0 {
                        tie = -predicates::tie_of_a(&up, c);
                    }
                    tie
                }
                Some(s) => s,
                None => predicates::side_of_b(&up, tp[k], c),
            };
        }
        if su[0] == su[1] && su[1] == su[2] {
            return Ok(None);
        }
    }
    let mut st = [0i8; 3];
    if !deg_t {
        let plane = predicates::Plane::new(&tp);
        let mut tie = 0;
        for k in 0..3 {
            st[k] = match plane.side(up[k]) {
                Some(0) => {
                    if tie == 0 {
                        tie = predicates::tie_of_a(&tp, c);
                    }
                    tie
                }
                Some(s) => s,
                None => predicates::side_of_a(&tp, up[k], c),
            };
        }
        if st[0] == st[1] && st[1] == st[2] {
            return Ok(None);
        }
    }
    let mut events: [Option<(Key, bool)>; 2] = [None, None];
    let mut n = 0;
    let mut push = |k: Key, start: bool| -> Result<(), ()> {
        if n == 2 {
            return Err(());
        }
        events[n] = Some((k, start));
        n += 1;
        Ok(())
    };
    if !deg_u {
        for k in 0..3 {
            let j = (k + 1) % 3;
            if su[k] == su[j] {
                continue;
            }
            // Canonical direction, so both triangles on the edge agree.
            let (p, q) = if tv[k] < tv[j] {
                (tp[k], tp[j])
            } else {
                (tp[j], tp[k])
            };
            if line_through(p, q, &up, c, EdgeOf::A) {
                push((0, edge_key(tv[k], tv[j]), u), su[k] < 0)?;
            }
        }
    }
    if !deg_t {
        for k in 0..3 {
            let j = (k + 1) % 3;
            if st[k] == st[j] {
                continue;
            }
            let (p, q) = if uv[k] < uv[j] {
                (up[k], up[j])
            } else {
                (up[j], up[k])
            };
            if line_through(p, q, &tp, c, EdgeOf::B) {
                push((1, edge_key(uv[k], uv[j]), t), st[k] > 0)?;
            }
        }
    }
    match events {
        [None, None] => Ok(None),
        [Some((k0, s0)), Some((k1, s1))] if s0 != s1 => {
            let (start, end) = if s0 { (k0, k1) } else { (k1, k0) };
            Ok(Some(Seg { t, u, start, end }))
        }
        _ => Err(()),
    }
}

/// Does the line `p q` pass through the triangle `tri` of the other mesh?
#[inline]
fn line_through(p: P3, q: P3, tri: &[P3; 3], c: P3, edge: EdgeOf) -> bool {
    let d = predicates::diff(q, p);
    let w = tri.map(|x| predicates::diff(x, p));
    let o = |i: usize| {
        let j = (i + 1) % 3;
        let (x, y) = (tri[i], tri[j]);
        match (predicates::det_sign(d, w[i], w[j]), edge) {
            (Some(0), EdgeOf::A) => predicates::edge_edge_tie(p, q, x, y, c),
            (Some(0), EdgeOf::B) => predicates::edge_edge_tie(x, y, p, q, c),
            (Some(s), _) => s,
            (None, EdgeOf::A) => predicates::edge_edge(p, q, x, y, c),
            (None, EdgeOf::B) => predicates::edge_edge(x, y, p, q, c),
        }
    };
    let o0 = o(0);
    o0 == o(1) && o0 == o(2)
}

fn crossing_point(ctx: &Context, k: Key) -> P3 {
    let (va, vb) = edge_ends(k.1);
    let (p, q, tri) = if k.0 == 0 {
        (ctx.a.pos(va), ctx.a.pos(vb), ctx.b.tri(k.2))
    } else {
        (ctx.b.pos(va), ctx.b.pos(vb), ctx.a.tri(k.2))
    };
    let dp = predicates::orient_accurate(&tri, p);
    let dq = predicates::orient_accurate(&tri, q);
    let den = dp - dq;
    let s = if den != 0.0 {
        (dp / den).clamp(0.0, 1.0)
    } else {
        0.5
    };
    if s <= 0.5 {
        [0, 1, 2].map(|i| p[i] + s * (q[i] - p[i]))
    } else {
        [0, 1, 2].map(|i| q[i] + (1.0 - s) * (p[i] - q[i]))
    }
}

/// Crossings on each cut edge, ordered from the lower to the higher vertex
/// id. Keys are sorted, so each edge's crossings are contiguous.
struct EdgeLists {
    /// `(kind, edge, first, count)`, sorted.
    index: Vec<(u8, u64, u32, u32)>,
    ids: Vec<u32>,
}

impl EdgeLists {
    fn get(&self, kind: u8, edge: u64) -> &[u32] {
        match self
            .index
            .binary_search_by(|e| (e.0, e.1).cmp(&(kind, edge)))
        {
            Ok(i) => {
                let (_, _, s, n) = self.index[i];
                &self.ids[s as usize..(s + n) as usize]
            }
            Err(_) => &[],
        }
    }
}

fn order_edges(ctx: &Context, keys: &[Key]) -> EdgeLists {
    let mut runs = Vec::new();
    let mut i = 0;
    while i < keys.len() {
        let mut j = i;
        while j < keys.len() && keys[j].0 == keys[i].0 && keys[j].1 == keys[i].1 {
            j += 1;
        }
        runs.push((i, j));
        i = j;
    }
    let sorted: Vec<Vec<u32>> = par::map(ctx.par, runs.len(), 64, |r| {
        let (i, j) = runs[r];
        let mut ids: Vec<u32> = (i as u32..j as u32).collect();
        if ids.len() > 1 {
            let (kind, edge, _) = keys[i];
            let (va, vb) = edge_ends(edge);
            let (side, other, which) = if kind == 0 {
                (&ctx.a, &ctx.b, EdgeOf::A)
            } else {
                (&ctx.b, &ctx.a, EdgeOf::B)
            };
            let (p, q) = (side.pos(va), side.pos(vb));
            merge_sort(&mut ids, &|&x, &y| {
                let (tx, ty) = (keys[x as usize].2, keys[y as usize].2);
                match predicates::crossing_before(
                    which,
                    p,
                    q,
                    &other.tri(tx),
                    &other.tri(ty),
                    ctx.c,
                ) {
                    Some(true) => Ordering::Less,
                    Some(false) => Ordering::Greater,
                    None => tx.cmp(&ty),
                }
            });
        }
        ids
    });
    let mut index = Vec::with_capacity(runs.len());
    let mut ids = Vec::with_capacity(keys.len());
    for (r, list) in runs.iter().zip(sorted) {
        let k = keys[r.0];
        index.push((k.0, k.1, ids.len() as u32, list.len() as u32));
        ids.extend(list);
    }
    EdgeLists { index, ids }
}

/// Stable merge sort that tolerates a comparator which is not a total
/// order (symbolic ties), where the standard sorts may panic.
fn merge_sort<T: Copy>(v: &mut [T], less: &impl Fn(&T, &T) -> Ordering) {
    if v.len() <= 8 {
        for i in 1..v.len() {
            let mut j = i;
            while j > 0 && less(&v[j], &v[j - 1]) == Ordering::Less {
                v.swap(j, j - 1);
                j -= 1;
            }
        }
        return;
    }
    let mid = v.len() / 2;
    merge_sort(&mut v[..mid], less);
    merge_sort(&mut v[mid..], less);
    let mut out = Vec::with_capacity(v.len());
    let (mut i, mut j) = (0, mid);
    while i < mid && j < v.len() {
        if less(&v[j], &v[i]) == Ordering::Less {
            out.push(v[j]);
            j += 1;
        } else {
            out.push(v[i]);
            i += 1;
        }
    }
    out.extend_from_slice(&v[i..mid]);
    out.extend_from_slice(&v[j..]);
    v.copy_from_slice(&out);
}

struct Geometry<'a> {
    ctx: &'a Context<'a>,
    crossing_pos: &'a [P3],
    edges: &'a EdgeLists,
    base: u32,
}

/// Local vertex of a split triangle.
#[derive(Clone, Copy, Default)]
struct Local {
    /// Global vertex reference (mesh vertex, or `base + crossing`).
    g: u32,
    boundary: Option<u32>,
    seg_out: Option<u32>,
    seg_in: Option<u32>,
}

impl Geometry<'_> {
    /// Cut triangle `t` (of `B` when `is_b`) by its segments
    /// `(t, other, start, end)` into labelled, triangulated faces.
    fn split(
        &self,
        s: &mut SplitScratch,
        is_b: bool,
        t: u32,
        segs: &[(u32, u32, u32, u32)],
    ) -> Split {
        let side = if is_b { &self.ctx.b } else { &self.ctx.a };
        let tv = side.mesh.triangles[t as usize];
        let tp = side.tri(t);
        let off = if is_b {
            self.ctx.a.mesh.positions.len() as u32
        } else {
            0
        };
        let kind = if is_b { 1 } else { 0 };
        let SplitScratch {
            locals,
            boundary,
            edge_mask,
            lookup,
            seg_ends,
            pts,
            seen,
            hes,
            rings,
            cycles,
            host,
            tri,
            tris,
        } = s;

        // Boundary: corners and the crossings on each edge, counter-clockwise.
        locals.clear();
        boundary.clear();
        // Which of the triangle's edges each point lies on: corner k starts
        // edge k and ends edge k - 1.
        edge_mask.clear();
        for k in 0..3 {
            let (a, b) = (tv[k], tv[(k + 1) % 3]);
            edge_mask.push((1 << k) | (1 << ((k + 2) % 3)));
            boundary.push(locals.len() as u32);
            locals.push(Local {
                g: a,
                ..Default::default()
            });
            let list = self.edges.get(kind, edge_key(a, b));
            let mut push = |id: u32| {
                edge_mask.push(1 << k);
                boundary.push(locals.len() as u32);
                locals.push(Local {
                    g: self.base + id,
                    ..Default::default()
                });
            };
            if a < b {
                list.iter().for_each(|&id| push(id));
            } else {
                list.iter().rev().for_each(|&id| push(id));
            }
        }
        for (i, &l) in boundary.iter().enumerate() {
            locals[l as usize].boundary = Some(i as u32);
        }
        // Interior crossings: the other mesh's edges through this triangle.
        lookup.clear();
        lookup.extend(locals.iter().enumerate().map(|(i, l)| (l.g, i as u32)));
        lookup.sort_unstable();
        seg_ends.clear();
        for &(_, _, s, e) in segs {
            let mut local_of = |id: u32| -> u32 {
                let g = self.base + id;
                match lookup.binary_search_by_key(&g, |x| x.0) {
                    Ok(i) => lookup[i].1,
                    Err(i) => {
                        let l = locals.len() as u32;
                        locals.push(Local {
                            g,
                            ..Default::default()
                        });
                        lookup.insert(i, (g, l));
                        l
                    }
                }
            };
            seg_ends.push((local_of(s), local_of(e)));
        }
        edge_mask.resize(locals.len(), 0);
        let mut conflict = false;
        for (s, &(a, b)) in seg_ends.iter().enumerate() {
            let la = &mut locals[a as usize];
            conflict |= la.seg_out.replace(s as u32).is_some();
            let lb = &mut locals[b as usize];
            conflict |= lb.seg_in.replace(s as u32).is_some();
        }

        // 2D frame: drop the dominant normal axis, keep counter-clockwise.
        let n = {
            let u = [0, 1, 2].map(|i| tp[1][i] - tp[0][i]);
            let v = [0, 1, 2].map(|i| tp[2][i] - tp[0][i]);
            [
                u[1] * v[2] - u[2] * v[1],
                u[2] * v[0] - u[0] * v[2],
                u[0] * v[1] - u[1] * v[0],
            ]
        };
        let axis = (0..3)
            .max_by(|&i, &j| n[i].abs().total_cmp(&n[j].abs()))
            .unwrap_or(2);
        let (mut i0, mut i1) = ((axis + 1) % 3, (axis + 2) % 3);
        if n[axis] < 0.0 {
            std::mem::swap(&mut i0, &mut i1);
        }
        pts.clear();
        pts.extend(locals.iter().map(|l| {
            let p = if l.g >= self.base {
                self.crossing_pos[(l.g - self.base) as usize]
            } else {
                side.pos(l.g)
            };
            [p[i0], p[i1]]
        }));

        // Trace the faces. Half-edges: boundary i, then 2s (forward) / 2s+1.
        let nb = boundary.len() as u32;
        let nh = nb + 2 * seg_ends.len() as u32;
        let origin = |h: u32| -> u32 {
            if h < nb {
                boundary[h as usize]
            } else {
                let (s, e) = seg_ends[((h - nb) / 2) as usize];
                if (h - nb) % 2 == 0 {
                    s
                } else {
                    e
                }
            }
        };
        let next = |h: u32| -> Option<u32> {
            let at = if h < nb {
                boundary[((h + 1) % nb) as usize]
            } else {
                let (s, e) = seg_ends[((h - nb) / 2) as usize];
                if (h - nb) % 2 == 0 {
                    e
                } else {
                    s
                }
            };
            let l = &locals[at as usize];
            let forward = h >= nb && (h - nb) % 2 == 0;
            if h < nb {
                Some(match (l.seg_out, l.seg_in) {
                    (Some(s), _) => nb + 2 * s,
                    (None, Some(s)) => nb + 2 * s + 1,
                    (None, None) => (h + 1) % nb,
                })
            } else if let Some(b) = l.boundary {
                Some(b)
            } else if forward {
                l.seg_out.map(|s| nb + 2 * s)
            } else {
                l.seg_in.map(|s| nb + 2 * s + 1)
            }
        };
        seen.clear();
        seen.resize(nh as usize, false);
        hes.clear();
        rings.clear();
        cycles.clear();
        for h0 in 0..nh {
            if seen[h0 as usize] {
                continue;
            }
            let start = hes.len();
            let mut h = h0;
            loop {
                if seen[h as usize] {
                    conflict |= h != h0;
                    break;
                }
                seen[h as usize] = true;
                hes.push(h);
                match next(h) {
                    Some(n) => h = n,
                    None => {
                        conflict = true;
                        break;
                    }
                }
            }
            let ring_start = rings.len();
            rings.extend(hes[start..].iter().map(|&h| origin(h)));
            let ring = &rings[ring_start..];
            cycles.push(Cycle {
                hes: (start, hes.len()),
                ring: (ring_start, rings.len()),
                boundary: hes[start..].iter().any(|&h| h < nb),
                area: if ring.len() >= 3 {
                    triangulate::ring_area(pts, ring)
                } else {
                    0.0
                },
            });
        }
        let ring_of = |c: &Cycle| &rings[c.ring.0..c.ring.1];
        let hes_of = |c: &Cycle| &hes[c.hes.0..c.hes.1];

        // Faces are boundary cycles and counter-clockwise loops; clockwise
        // loops are holes of the smallest face around them.
        let is_face = |c: &Cycle| c.boundary || c.area > 0.0;
        host.clear();
        host.resize(cycles.len(), usize::MAX);
        for (hi, h) in cycles.iter().enumerate() {
            if is_face(h) {
                continue;
            }
            let probe = ring_of(h)[0];
            let p = pts[probe as usize];
            let mut best: Option<(f64, usize)> = None;
            let mut largest: Option<(f64, usize)> = None;
            for (fi, f) in cycles.iter().enumerate() {
                if !is_face(f) {
                    continue;
                }
                if f.boundary && largest.is_none_or(|(a, _)| f.area > a) {
                    largest = Some((f.area, fi));
                }
                if ring_of(f).contains(&probe) {
                    continue;
                }
                if triangulate::winding(pts, ring_of(f), p) != 0
                    && best.is_none_or(|(a, _)| f.area < a)
                {
                    best = Some((f.area, fi));
                }
            }
            if let Some((_, fi)) = best.or(largest) {
                host[hi] = fi;
            } else {
                conflict = true;
            }
        }

        let host: &[usize] = host;
        let mut out = Split {
            faces: Vec::new(),
            corners: Vec::new(),
            tris: Vec::new(),
        };
        for (fi, f) in cycles.iter().enumerate() {
            if !is_face(f) {
                continue;
            }
            let holes = || (0..cycles.len()).filter(move |&k| host[k] == fi);
            // Forward along a segment: the face is on its left, which is
            // inside B for A's faces and outside A for B's faces.
            let mut votes = [0usize; 2];
            for &h in hes_of(f)
                .iter()
                .chain(holes().flat_map(|k| hes_of(&cycles[k]).iter()))
            {
                if h >= nb {
                    let forward = (h - nb) % 2 == 0;
                    votes[(forward != is_b) as usize] += 1;
                }
            }
            let inside = votes[1] > votes[0];
            let hole_rings: Vec<&[u32]> = holes().map(|k| ring_of(&cycles[k])).collect();
            tris.clear();
            triangulate::triangulate(pts, edge_mask, ring_of(f), &hole_rings, tri, tris);
            let map = |l: u32| -> u32 {
                let g = locals[l as usize].g;
                if g >= self.base {
                    g
                } else {
                    g + off
                }
            };
            let (c0, t0) = (out.corners.len(), out.tris.len());
            out.corners.extend(
                ring_of(f)
                    .iter()
                    .filter(|&&l| locals[l as usize].g < self.base)
                    .map(|&l| locals[l as usize].g),
            );
            out.tris.extend(tris.iter().map(|t| t.map(map)));
            out.faces.push(Face {
                inside,
                conflict: conflict || (votes[0] > 0 && votes[1] > 0) || votes == [0, 0],
                corners: (c0, out.corners.len()),
                tris: (t0, out.tris.len()),
            });
        }
        out
    }
}

/// Buffers a worker reuses across the triangles it splits.
#[derive(Default)]
struct SplitScratch {
    locals: Vec<Local>,
    boundary: Vec<u32>,
    edge_mask: Vec<u8>,
    lookup: Vec<(u32, u32)>,
    seg_ends: Vec<(u32, u32)>,
    pts: Vec<P2>,
    seen: Vec<bool>,
    hes: Vec<u32>,
    rings: Vec<u32>,
    cycles: Vec<Cycle>,
    /// The face each hole cycle belongs to.
    host: Vec<usize>,
    tri: triangulate::Scratch,
    tris: Vec<[u32; 3]>,
}

/// A traced cycle of a split triangle: ranges into the scratch half-edge
/// and ring buffers.
struct Cycle {
    hes: (usize, usize),
    ring: (usize, usize),
    boundary: bool,
    area: f64,
}

/// Union-find over mesh vertices.
struct Dsu(Vec<u32>);

impl Dsu {
    fn new(n: usize) -> Self {
        Self((0..n as u32).collect())
    }
    fn find(&mut self, mut x: u32) -> u32 {
        while self.0[x as usize] != x {
            let p = self.0[x as usize];
            self.0[x as usize] = self.0[p as usize];
            x = p;
        }
        x
    }
    fn union(&mut self, a: u32, b: u32) {
        let (ra, rb) = (self.find(a), self.find(b));
        if ra != rb {
            let (lo, hi) = if ra < rb { (ra, rb) } else { (rb, ra) };
            self.0[hi as usize] = lo;
        }
    }
}

#[derive(Default)]
struct ClassifyInfo {
    ray_tests: usize,
    conflicts: usize,
}

/// Inside/outside the other solid for every untouched triangle of one side.
fn classify(
    ctx: &Context,
    is_b: bool,
    groups: &[(u32, (usize, usize))],
    faces: &[Split],
) -> (Vec<Option<bool>>, ClassifyInfo) {
    let side = if is_b { &ctx.b } else { &ctx.a };
    let mesh = side.mesh;
    let split = mark(mesh.triangles.len(), groups);
    let mut info = ClassifyInfo::default();
    let mut dsu = Dsu::new(mesh.positions.len());
    for (t, tri) in mesh.triangles.iter().enumerate() {
        if !split[t] {
            dsu.union(tri[0], tri[1]);
            dsu.union(tri[0], tri[2]);
        }
    }
    let mut label: Vec<i8> = vec![0; mesh.positions.len()];
    for (s, f) in faces
        .iter()
        .flat_map(|s| s.faces.iter().map(move |f| (s, f)))
    {
        if f.conflict {
            info.conflicts += 1;
        }
        let l = if f.inside { 1 } else { -1 };
        for &v in s.corners(f) {
            let r = dsu.find(v) as usize;
            if label[r] == 0 {
                label[r] = l;
            } else if label[r] != l {
                info.conflicts += 1;
            }
        }
    }
    // Parts no segment reaches: exact ray parity from one vertex each.
    let mut roots: Vec<u32> = Vec::new();
    let mut root_of = vec![0u32; mesh.triangles.len()];
    for (t, tri) in mesh.triangles.iter().enumerate() {
        if split[t] {
            continue;
        }
        let r = dsu.find(tri[0]);
        root_of[t] = r;
        if label[r as usize] == 0 {
            roots.push(r);
        }
    }
    roots.sort_unstable();
    roots.dedup();
    info.ray_tests = roots.len();
    let inside = par::map(ctx.par, roots.len(), 1, |i| ray_inside(ctx, is_b, roots[i]));
    for (r, ins) in roots.iter().zip(inside) {
        label[*r as usize] = if ins { 1 } else { -1 };
    }
    let keep = (0..mesh.triangles.len())
        .map(|t| {
            if split[t] {
                None
            } else {
                Some(label[root_of[t] as usize] > 0)
            }
        })
        .collect();
    (keep, info)
}

/// Is vertex `v` of one side inside the other solid? Parity of the exact
/// crossings of a +x segment to beyond the other's bounds.
fn ray_inside(ctx: &Context, is_b: bool, v: u32) -> bool {
    let (side, other) = if is_b {
        (&ctx.b, &ctx.a)
    } else {
        (&ctx.a, &ctx.b)
    };
    let p = side.pos(v);
    let hi = if is_b {
        ctx.box_a.hi[0]
    } else {
        ctx.box_b.hi[0]
    };
    let far = hi.max(p[0]);
    let z = [far + far.abs() + 1.0, p[1], p[2]];
    let mut crossings = 0usize;
    for (t, bx) in other.boxes.iter().enumerate() {
        if bx.hi[0] < p[0]
            || bx.lo[1] > p[1]
            || bx.hi[1] < p[1]
            || bx.lo[2] > p[2]
            || bx.hi[2] < p[2]
        {
            continue;
        }
        let tri = other.tri(t as u32);
        if predicates::is_degenerate(&tri) {
            continue;
        }
        let hit = if is_b {
            let s0 = predicates::side_of_a(&tri, p, ctx.c);
            let s1 = predicates::side_of_a(&tri, z, ctx.c);
            s0 != s1 && line_through(p, z, &tri, ctx.c, EdgeOf::B)
        } else {
            let s0 = predicates::side_of_b(&tri, p, ctx.c);
            let s1 = predicates::side_of_b(&tri, z, ctx.c);
            s0 != s1 && line_through(p, z, &tri, ctx.c, EdgeOf::A)
        };
        crossings += hit as usize;
    }
    crossings % 2 == 1
}
