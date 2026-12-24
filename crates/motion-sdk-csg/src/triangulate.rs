//! Ear clipping for one face of a split triangle: a counter-clockwise outer
//! ring plus clockwise holes, bridged into one weakly simple ring. The
//! output always has `n - 2 + 2 h` triangles over exactly the ring's edges,
//! whatever the rounding of constructed points, so the mesh topology never
//! depends on it: when no clean ear exists the most convex corner is cut.
//!
//! Points carry a mask of the triangle edges they lie on. A diagonal between
//! two points on the same edge lies along that edge in exact geometry, so it
//! is never cut: rounded crossings can coincide with the corners, and such a
//! chord would reappear in the neighbouring triangle.

pub(crate) type P2 = [f64; 2];

#[inline]
fn orient2(a: P2, b: P2, c: P2) -> f64 {
    robust::orient2d(
        robust::Coord { x: a[0], y: a[1] },
        robust::Coord { x: b[0], y: b[1] },
        robust::Coord { x: c[0], y: c[1] },
    )
}

/// Twice the signed area of a ring (positive counter-clockwise).
pub(crate) fn ring_area(pts: &[P2], ring: &[u32]) -> f64 {
    let o = pts[ring[0] as usize];
    let mut a = 0.0;
    for k in 0..ring.len() {
        let p = pts[ring[k] as usize];
        let q = pts[ring[(k + 1) % ring.len()] as usize];
        a += (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]);
    }
    a
}

/// Winding number of `ring` around `p` (non-zero inside).
pub(crate) fn winding(pts: &[P2], ring: &[u32], p: P2) -> i32 {
    let mut w = 0;
    for k in 0..ring.len() {
        let a = pts[ring[k] as usize];
        let b = pts[ring[(k + 1) % ring.len()] as usize];
        if a[1] <= p[1] {
            if b[1] > p[1] && orient2(a, b, p) > 0.0 {
                w += 1;
            }
        } else if b[1] <= p[1] && orient2(a, b, p) < 0.0 {
            w -= 1;
        }
    }
    w
}

/// Buffers reused across calls.
#[derive(Default)]
pub(crate) struct Scratch {
    ring: Vec<u32>,
    spliced: Vec<u32>,
    order: Vec<(usize, usize)>,
    next: Vec<usize>,
    prev: Vec<usize>,
}

/// Triangulate `outer` (CCW) with `holes` (CW). Triangles are CCW triples
/// of the given vertex ids. `edges[v]` is the edge mask of point `v` (empty
/// for no restriction).
pub(crate) fn triangulate(
    pts: &[P2],
    edges: &[u8],
    outer: &[u32],
    holes: &[&[u32]],
    s: &mut Scratch,
    out: &mut Vec<[u32; 3]>,
) {
    if holes.is_empty() {
        match outer.len() {
            0..=2 => {}
            3 => out.push([outer[0], outer[1], outer[2]]),
            _ => clip(pts, edges, outer, &mut s.next, &mut s.prev, out),
        }
        return;
    }
    s.ring.clear();
    s.ring.extend_from_slice(outer);
    s.order.clear();
    s.order.extend(
        holes
            .iter()
            .enumerate()
            .filter(|(_, h)| !h.is_empty())
            .map(|(i, h)| (i, rightmost(pts, h))),
    );
    // Bridge the rightmost holes first so later bridges see earlier ones.
    s.order.sort_by(|a, b| {
        let pa = pts[holes[a.0][a.1] as usize];
        let pb = pts[holes[b.0][b.1] as usize];
        pb[0]
            .total_cmp(&pa[0])
            .then(pa[1].total_cmp(&pb[1]))
            .then(a.0.cmp(&b.0))
    });
    for &(h, m) in &s.order {
        bridge(pts, &mut s.ring, &mut s.spliced, holes[h], m);
    }
    clip(pts, edges, &s.ring, &mut s.next, &mut s.prev, out);
}

fn rightmost(pts: &[P2], ring: &[u32]) -> usize {
    let mut best = 0;
    for k in 1..ring.len() {
        let (p, b) = (pts[ring[k] as usize], pts[ring[best] as usize]);
        if p[0] > b[0] || (p[0] == b[0] && p[1] < b[1]) {
            best = k;
        }
    }
    best
}

/// Splice `hole` into `ring` through a vertex visible from the hole's
/// rightmost vertex `m`.
fn bridge(pts: &[P2], ring: &mut Vec<u32>, spliced: &mut Vec<u32>, hole: &[u32], m: usize) {
    let mp = pts[hole[m] as usize];
    let n = ring.len();
    // Nearest crossing of the +x ray from mp with the ring.
    let mut best: Option<(f64, usize)> = None;
    for k in 0..n {
        let a = pts[ring[k] as usize];
        let b = pts[ring[(k + 1) % n] as usize];
        if (a[1] > mp[1]) == (b[1] > mp[1]) && !(a[1] == mp[1] || b[1] == mp[1]) {
            continue;
        }
        if a[1] == b[1] {
            continue;
        }
        let t = (mp[1] - a[1]) / (b[1] - a[1]);
        if !(0.0..=1.0).contains(&t) {
            continue;
        }
        let x = a[0] + t * (b[0] - a[0]);
        if x >= mp[0] && best.is_none_or(|(bx, _)| x < bx) {
            best = Some((x, k));
        }
    }
    let pick = match best {
        Some((x, k)) => {
            let (ka, kb) = (k, (k + 1) % n);
            let p = if pts[ring[ka] as usize][0] >= pts[ring[kb] as usize][0] {
                ka
            } else {
                kb
            };
            let hit = [x, mp[1]];
            let pp = pts[ring[p] as usize];
            // A reflex ring vertex inside (mp, hit, pp) blocks the view; take
            // the one closest in angle to the ray instead.
            let mut chosen = p;
            let mut best_tan = f64::INFINITY;
            let (t0, t1, t2) = if orient2(mp, hit, pp) >= 0.0 {
                (mp, hit, pp)
            } else {
                (mp, pp, hit)
            };
            for j in 0..n {
                if j == p {
                    continue;
                }
                let q = pts[ring[j] as usize];
                if q[0] < mp[0] || q == mp {
                    continue;
                }
                let prev = pts[ring[(j + n - 1) % n] as usize];
                let next = pts[ring[(j + 1) % n] as usize];
                if orient2(prev, q, next) > 0.0 {
                    continue;
                }
                if orient2(t0, t1, q) >= 0.0
                    && orient2(t1, t2, q) >= 0.0
                    && orient2(t2, t0, q) >= 0.0
                {
                    let tan = (q[1] - mp[1]).abs() / (q[0] - mp[0]).max(f64::MIN_POSITIVE);
                    if tan < best_tan {
                        best_tan = tan;
                        chosen = j;
                    }
                }
            }
            chosen
        }
        None => nearest(pts, ring, mp),
    };
    let pick = sector(pts, ring, pick, mp);
    spliced.clear();
    spliced.extend_from_slice(&ring[..=pick]);
    spliced.extend_from_slice(&hole[m..]);
    spliced.extend_from_slice(&hole[..=m]);
    spliced.extend_from_slice(&ring[pick..]);
    std::mem::swap(ring, spliced);
}

/// A vertex reached by earlier bridges appears in the ring more than once,
/// each copy owning a different wedge of the polygon; splicing a hole at a
/// copy whose wedge does not hold it folds the ring over itself.
fn sector(pts: &[P2], ring: &[u32], pick: usize, mp: P2) -> usize {
    let n = ring.len();
    let at = pts[ring[pick] as usize];
    let contains = |j: usize| {
        let p = pts[ring[(j + n - 1) % n] as usize];
        let q = pts[ring[j] as usize];
        let x = pts[ring[(j + 1) % n] as usize];
        if orient2(p, q, x) > 0.0 {
            orient2(p, q, mp) > 0.0 && orient2(q, x, mp) > 0.0
        } else {
            orient2(p, q, mp) > 0.0 || orient2(q, x, mp) > 0.0
        }
    };
    if contains(pick) {
        return pick;
    }
    (0..n)
        .filter(|&j| j != pick && pts[ring[j] as usize] == at)
        .find(|&j| contains(j))
        .unwrap_or(pick)
}

fn nearest(pts: &[P2], ring: &[u32], p: P2) -> usize {
    let mut best = (f64::INFINITY, 0);
    for (k, &v) in ring.iter().enumerate() {
        let q = pts[v as usize];
        let d = (q[0] - p[0]).powi(2) + (q[1] - p[1]).powi(2);
        if d < best.0 {
            best = (d, k);
        }
    }
    best.1
}

/// Constructed points are accurate to a few ulps of the face's scale, so
/// orientations within this much of zero are treated as zero.
const TOLERANCE: f64 = 1e-13;

fn clip(
    pts: &[P2],
    edges: &[u8],
    ring: &[u32],
    next: &mut Vec<usize>,
    prev: &mut Vec<usize>,
    out: &mut Vec<[u32; 3]>,
) {
    let n = ring.len();
    if n < 3 {
        return;
    }
    let scale = ring
        .iter()
        .map(|&v| pts[v as usize][0].abs().max(pts[v as usize][1].abs()))
        .fold(f64::MIN_POSITIVE, f64::max);
    let eps = TOLERANCE * scale;
    let p = |k: usize| pts[ring[k] as usize];
    let along_edge = |a: usize, c: usize| -> bool {
        !edges.is_empty() && edges[ring[a] as usize] & edges[ring[c] as usize] != 0
    };
    next.clear();
    next.extend((0..n).map(|k| (k + 1) % n));
    prev.clear();
    prev.extend((0..n).map(|k| (k + n - 1) % n));
    let mut alive = n;
    let mut cur = 0;
    let mut stalled = 0;
    while alive > 3 {
        let (a, b, c) = (prev[cur], cur, next[cur]);
        if !along_edge(a, c) && is_ear(pts, ring, next, a, b, c, eps) {
            out.push([ring[a], ring[b], ring[c]]);
            next[a] = c;
            prev[c] = a;
            alive -= 1;
            stalled = 0;
            cur = a;
            continue;
        }
        cur = c;
        stalled += 1;
        if stalled > alive {
            // No clean ear: the ring is simple only up to rounding. Cut a
            // corner that is flat within rounding (a zero-area triangle),
            // else the most convex corner.
            let mut best = (false, false, f64::NEG_INFINITY, cur);
            let mut k = cur;
            for _ in 0..alive {
                let (pa, pb, pc) = (p(prev[k]), p(k), p(next[k]));
                let allowed = !along_edge(prev[k], next[k]);
                let o = orient2(pa, pb, pc);
                let flat = o.abs() <= eps * span(pa, pc);
                if (allowed, flat, o) > (best.0, best.1, best.2) {
                    best = (allowed, flat, o, k);
                }
                k = next[k];
            }
            let b = best.3;
            let (a, c) = (prev[b], next[b]);
            out.push([ring[a], ring[b], ring[c]]);
            next[a] = c;
            prev[c] = a;
            alive -= 1;
            stalled = 0;
            cur = a;
        }
    }
    let a = cur;
    out.push([ring[prev[a]], ring[a], ring[next[a]]]);
}

#[inline]
fn span(a: P2, b: P2) -> f64 {
    (a[0] - b[0]).abs() + (a[1] - b[1]).abs()
}

/// `b` is an ear: convex beyond rounding, and no other ring point inside or
/// within rounding of the triangle.
#[allow(clippy::too_many_arguments)]
fn is_ear(
    pts: &[P2],
    ring: &[u32],
    next: &[usize],
    a: usize,
    b: usize,
    c: usize,
    eps: f64,
) -> bool {
    let (pa, pb, pc) = (
        pts[ring[a] as usize],
        pts[ring[b] as usize],
        pts[ring[c] as usize],
    );
    let (tab, tbc, tca) = (eps * span(pa, pb), eps * span(pb, pc), eps * span(pc, pa));
    if orient2(pa, pb, pc) <= tca {
        return false;
    }
    let lo = [
        pa[0].min(pb[0]).min(pc[0]) - eps,
        pa[1].min(pb[1]).min(pc[1]) - eps,
    ];
    let hi = [
        pa[0].max(pb[0]).max(pc[0]) + eps,
        pa[1].max(pb[1]).max(pc[1]) + eps,
    ];
    let (ia, ib, ic) = (ring[a], ring[b], ring[c]);
    let mut k = next[c];
    while k != a {
        let v = ring[k];
        let q = pts[v as usize];
        k = next[k];
        if v == ia || v == ib || v == ic || q == pa || q == pb || q == pc {
            continue;
        }
        if q[0] < lo[0] || q[0] > hi[0] || q[1] < lo[1] || q[1] > hi[1] {
            continue;
        }
        if orient2(pa, pb, q) >= -tab && orient2(pb, pc, q) >= -tbc && orient2(pc, pa, q) >= -tca {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(pts: &[P2], tris: &[[u32; 3]]) -> f64 {
        tris.iter()
            .map(|t| ring_area(pts, &[t[0], t[1], t[2]]) / 2.0)
            .sum()
    }

    #[test]
    fn square_with_square_hole() {
        let pts = vec![
            [0.0, 0.0],
            [4.0, 0.0],
            [4.0, 4.0],
            [0.0, 4.0],
            [1.0, 1.0],
            [1.0, 3.0],
            [3.0, 3.0],
            [3.0, 1.0],
        ];
        let mut out = Vec::new();
        triangulate(
            &pts,
            &[],
            &[0, 1, 2, 3],
            &[&[4, 5, 6, 7]],
            &mut Scratch::default(),
            &mut out,
        );
        assert_eq!(out.len(), 8);
        assert!((area(&pts, &out) - 12.0).abs() < 1e-12);
        assert!(out.iter().all(|t| ring_area(&pts, t) > 0.0));
    }

    #[test]
    fn collinear_boundary_points() {
        let pts = vec![[0.0, 0.0], [0.5, 0.0], [1.0, 0.0], [0.0, 1.0]];
        let mut out = Vec::new();
        triangulate(
            &pts,
            &[],
            &[0, 1, 2, 3],
            &[],
            &mut Scratch::default(),
            &mut out,
        );
        assert_eq!(out.len(), 2);
        assert!((area(&pts, &out) - 0.5).abs() < 1e-12);
    }

    #[test]
    fn many_holes() {
        let mut pts = vec![[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
        let mut holes: Vec<Vec<u32>> = Vec::new();
        for i in 0..3 {
            for j in 0..3 {
                let (cx, cy) = (2.0 + 3.0 * i as f64, 2.0 + 3.0 * j as f64);
                let base = pts.len() as u32;
                for k in 0..8 {
                    let a = -std::f64::consts::TAU * k as f64 / 8.0;
                    pts.push([cx + a.cos(), cy + a.sin()]);
                }
                holes.push((base..base + 8).collect());
            }
        }
        let mut out = Vec::new();
        let rings: Vec<&[u32]> = holes.iter().map(|h| &h[..]).collect();
        triangulate(
            &pts,
            &[],
            &[0, 1, 2, 3],
            &rings,
            &mut Scratch::default(),
            &mut out,
        );
        assert_eq!(out.len(), 4 - 2 + 9 * 8 + 2 * 9);
        let hole_area: f64 = holes.iter().map(|h| -ring_area(&pts, h) / 2.0).sum();
        assert!((area(&pts, &out) - (100.0 - hole_area)).abs() < 1e-9);
        assert!(out.iter().all(|t| ring_area(&pts, t) > 0.0));
    }
}

#[cfg(test)]
mod edge_tests {
    use super::*;

    #[test]
    fn never_cuts_along_an_edge() {
        // Corners 0, 1, 2 with crossings 3, 4 on edge 0-1 rounded onto the
        // corners and interior points 5, 6 rounded onto them as well.
        let pts = vec![
            [0.0, 1.0],
            [1.0, 1.0],
            [1.0, 2.0],
            [0.0, 1.0],
            [1.0, 1.0],
            [0.0, 1.0],
            [1.0, 1.0],
        ];
        let edges = [0b101, 0b011, 0b110, 0b001, 0b001, 0, 0];
        let mut out = Vec::new();
        triangulate(
            &pts,
            &edges,
            &[0, 3, 5, 6, 4, 1, 2],
            &[],
            &mut Scratch::default(),
            &mut out,
        );
        assert_eq!(out.len(), 5);
        for t in &out {
            for k in 0..3 {
                let (a, c) = (t[k], t[(k + 1) % 3]);
                let ring_edge = [0, 3, 5, 6, 4, 1, 2]
                    .windows(2)
                    .chain(std::iter::once(&[2u32, 0][..]))
                    .any(|w| (w[0] == a && w[1] == c) || (w[0] == c && w[1] == a));
                assert!(
                    ring_edge || edges[a as usize] & edges[c as usize] == 0,
                    "{t:?}"
                );
            }
        }
    }
}

#[cfg(test)]
mod bridge_tests {
    use super::*;

    fn square(pts: &mut Vec<P2>, cx: f64, cy: f64, r: f64) -> Vec<u32> {
        let base = pts.len() as u32;
        pts.extend([[cx + r, cy], [cx, cy - r], [cx - r, cy], [cx, cy + r]]);
        (base..base + 4).collect()
    }

    #[test]
    fn holes_sharing_a_bridge_vertex_stay_unfolded() {
        let mut pts = vec![[0.4, 2.0], [0.4, 0.26], [4.0, 2.0]];
        let h0 = square(&mut pts, 2.4, 1.4, 0.15);
        let h1 = square(&mut pts, 2.4, 1.8, 0.15);
        let mut out = Vec::new();
        triangulate(
            &pts,
            &[],
            &[0, 1, 2],
            &[&h0, &h1],
            &mut Scratch::default(),
            &mut out,
        );
        assert_eq!(out.len(), 3 - 2 + 8 + 4);
        for t in &out {
            assert!(ring_area(&pts, &t[..]) > 0.0, "inverted {t:?}");
        }
    }
}
