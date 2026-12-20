//! Exact-filtered predicates with symbolic perturbation.
//!
//! Every topological decision of a boolean between meshes `A` and `B` is a
//! sign of a determinant of input coordinates. The adaptive `orient3d` and
//! `orient2d` of the `robust` crate answer it exactly. When the exact answer
//! is zero (a vertex on a plane, coplanar faces, edges through edges) the
//! configuration is resolved by Simulation of Simplicity: `B` is treated as
//! scaled about its centre `c` by an infinitesimal `ε` and then translated by
//! `ε³ (1, η, η²)`, with `η` infinitely smaller than every power of `ε`:
//!
//! ```text
//! b' = b + ε (b - c) + ε³ t,   t = (1, η, η²)
//! ```
//!
//! The perturbed configuration is generic (nothing touches, nothing is
//! coplanar) and is a similarity transform of `B`, so `B` stays a valid
//! closed surface. Growing `B` slightly also gives the result a CAD user
//! expects: flush faces of a cutter cut through, touching solids merge.
//! Each predicate below is the leading non-zero coefficient of its
//! determinant expanded in `ε` and `η`; the coefficients are exact.

use crate::exact::{self, Expansion};
use crate::P3;

#[inline]
fn c3(p: P3) -> robust::Coord3D<f64> {
    robust::Coord3D {
        x: p[0],
        y: p[1],
        z: p[2],
    }
}

#[inline]
fn c2(x: f64, y: f64) -> robust::Coord<f64> {
    robust::Coord { x, y }
}

/// `det[b - a, c - a, d - a]`, sign-exact (the `robust` adaptive predicate).
/// Positive when `d` is in front of the CCW triangle `a b c`.
#[inline]
pub(crate) fn orient(a: P3, b: P3, c: P3, d: P3) -> f64 {
    -robust::orient3d(c3(a), c3(b), c3(c), c3(d))
}

#[inline]
fn sgn(x: f64) -> i8 {
    if x > 0.0 {
        1
    } else if x < 0.0 {
        -1
    } else {
        0
    }
}

/// Exact signs of the normal `(b - a) x (c - a)` components.
#[inline]
fn normal_signs(t: &[P3; 3]) -> [i8; 3] {
    let [a, b, c] = *t;
    [
        sgn(robust::orient2d(
            c2(a[1], a[2]),
            c2(b[1], b[2]),
            c2(c[1], c[2]),
        )),
        sgn(robust::orient2d(
            c2(a[2], a[0]),
            c2(b[2], b[0]),
            c2(c[2], c[0]),
        )),
        sgn(robust::orient2d(
            c2(a[0], a[1]),
            c2(b[0], b[1]),
            c2(c[0], c[1]),
        )),
    ]
}

/// True when the triangle has exactly zero area (collinear corners).
pub(crate) fn is_degenerate(t: &[P3; 3]) -> bool {
    normal_signs(t) == [0, 0, 0]
}

#[inline]
fn first_nonzero(s: [i8; 3]) -> i8 {
    if s[0] != 0 {
        s[0]
    } else if s[1] != 0 {
        s[1]
    } else {
        s[2]
    }
}

/// A triangle's plane in floating point, for many side tests against it.
/// `det[e1, e2, p - o]` evaluated this way has the shape of the first stage
/// of `orient3d`, so its error bound holds; only uncertain signs (and true
/// zeros) go to the exact, perturbed predicates.
pub(crate) struct Plane {
    o: P3,
    n: P3,
    m: P3,
    /// Both products of normal component `i` have an exactly zero factor.
    zero: [bool; 3],
}

impl Plane {
    #[inline]
    pub(crate) fn new(t: &[P3; 3]) -> Self {
        let e1 = diff(t[1], t[0]);
        let e2 = diff(t[2], t[0]);
        let p = [e1[1] * e2[2], e1[2] * e2[0], e1[0] * e2[1]];
        let q = [e1[2] * e2[1], e1[0] * e2[2], e1[1] * e2[0]];
        Self {
            o: t[0],
            n: [p[0] - q[0], p[1] - q[1], p[2] - q[2]],
            m: [
                p[0].abs() + q[0].abs(),
                p[1].abs() + q[1].abs(),
                p[2].abs() + q[2].abs(),
            ],
            zero: [(1, 2), (2, 0), (0, 1)]
                .map(|(j, k)| (e1[j] == 0.0 || e2[k] == 0.0) && (e1[k] == 0.0 || e2[j] == 0.0)),
        }
    }

    /// Sign of `orient(t, p)` when the filter certifies it. Zero is
    /// certified when every term has an exactly zero factor (points on an
    /// axis-aligned plane), with no rounding or underflow involved.
    #[inline]
    pub(crate) fn side(&self, p: P3) -> Option<i8> {
        let w = diff(p, self.o);
        let d = w[0] * self.n[0] + w[1] * self.n[1] + w[2] * self.n[2];
        let perm = w[0].abs() * self.m[0] + w[1].abs() * self.m[1] + w[2].abs() * self.m[2];
        if d.abs() > perm * 1e-15 {
            return Some(sgn(d));
        }
        let zero = (0..3).all(|i| w[i] == 0.0 || self.zero[i]);
        zero.then_some(0)
    }
}

/// Side of the perturbed `B` point `b` relative to the `A` triangle `t`.
pub(crate) fn side_of_a(t: &[P3; 3], b: P3, c: P3) -> i8 {
    let d = orient(t[0], t[1], t[2], b);
    if d != 0.0 {
        return sgn(d);
    }
    tie_of_a(t, c)
}

/// [`side_of_a`] for a `B` point exactly on the plane of `t`: the same
/// for every such point.
pub(crate) fn tie_of_a(t: &[P3; 3], c: P3) -> i8 {
    // ε: n · (b - c) = -orient(t, c) since b is on the plane.
    let e = orient(t[0], t[1], t[2], c);
    if e != 0.0 {
        return -sgn(e);
    }
    first_nonzero(normal_signs(t))
}

/// Side of the `A` point `a` relative to the perturbed `B` triangle `u`.
pub(crate) fn side_of_b(u: &[P3; 3], a: P3, c: P3) -> i8 {
    let d = orient(u[0], u[1], u[2], a);
    if d != 0.0 {
        return sgn(d);
    }
    -tie_of_a(u, c)
}

/// `orient(a1, a2, b1', b2')` for an `A` segment and a perturbed `B` segment.
pub(crate) fn edge_edge(a1: P3, a2: P3, b1: P3, b2: P3, c: P3) -> i8 {
    let d = orient(a1, a2, b1, b2);
    if d != 0.0 {
        return sgn(d);
    }
    edge_edge_tie(a1, a2, b1, b2, c)
}

/// Coplanar segments. Symmetric parts often have both segments in a plane
/// through the perturbation centre (a mirror or axial plane), where the `ε`
/// and `ε²` terms vanish and only the translation decides.
pub(crate) fn edge_edge_tie(a1: P3, a2: P3, b1: P3, b2: P3, c: P3) -> i8 {
    if let Some(s) = edge_edge_filtered(a1, a2, b1, b2, c) {
        return s;
    }
    let through_c = orient(c, a2, b1, b2) == 0.0
        && orient(c, a1, b1, b2) == 0.0
        && orient(a1, a2, c, b2) == 0.0
        && orient(a1, a2, c, b1) == 0.0;
    if through_c {
        return edge_edge_translation(a1, a2, b1, b2);
    }
    edge_edge_exact(a1, a2, b1, b2, c)
}

/// The `ε³ (1, η, η²)` term: `t · ((b2 - b1) x (a2 - a1))`.
fn edge_edge_translation(a1: P3, a2: P3, b1: P3, b2: P3) -> i8 {
    let (u, v) = (diff(b2, b1), diff(a2, a1));
    for (i, j) in [(1, 2), (2, 0), (0, 1)] {
        let (p, q) = (u[i] * v[j], u[j] * v[i]);
        let m = p - q;
        if m.abs() > 1e-15 * (p.abs() + q.abs()) {
            return sgn(m);
        }
        let zero = |x: f64, y: f64| x == 0.0 || y == 0.0;
        if !(zero(u[i], v[j]) && zero(u[j], v[i])) {
            let m = exact::cross_of_diffs(b1, b2, a1, a2);
            return first_nonzero([m[0].sign(), m[1].sign(), m[2].sign()]);
        }
    }
    0
}

/// `det[u, v, w]` of rounded differences, with an error bound covering the
/// rounding of the differences and of the products (Shewchuk's first-stage
/// bound for `orient3d`, which has the same shape).
#[inline]
fn det_bounded(u: P3, v: P3, w: P3) -> (f64, f64) {
    let (a, b, c) = (v[1] * w[2], v[2] * w[1], v[2] * w[0]);
    let (d, e, f) = (v[0] * w[2], v[0] * w[1], v[1] * w[0]);
    let det = u[0] * (a - b) + u[1] * (c - d) + u[2] * (e - f);
    let perm = u[0].abs() * (a.abs() + b.abs())
        + u[1].abs() * (c.abs() + d.abs())
        + u[2].abs() * (e.abs() + f.abs());
    (det, perm * 1e-15)
}

/// Sign of `det[u, v, w]` for differences of input points against one
/// common point, when the first-stage filter certifies it; zero only when
/// every term has an exactly zero factor.
#[inline]
pub(crate) fn det_sign(u: P3, v: P3, w: P3) -> Option<i8> {
    let (d, err) = det_bounded(u, v, w);
    if d.abs() > err {
        return Some(sgn(d));
    }
    let z = |x: f64, y: f64| x == 0.0 || y == 0.0;
    let zero = (u[0] == 0.0 || (z(v[1], w[2]) && z(v[2], w[1])))
        && (u[1] == 0.0 || (z(v[2], w[0]) && z(v[0], w[2])))
        && (u[2] == 0.0 || (z(v[0], w[1]) && z(v[1], w[0])));
    zero.then_some(0)
}

#[inline]
pub(crate) fn diff(p: P3, q: P3) -> P3 {
    [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
}

/// The leading `ε` coefficients of [`edge_edge_exact`] in floating point,
/// when their signs are certain.
#[inline]
fn edge_edge_filtered(a1: P3, a2: P3, b1: P3, b2: P3, c: P3) -> Option<i8> {
    let da = diff(a2, a1);
    let (e2, err2) = det_bounded(da, diff(b1, c), diff(b2, c));
    let (d3, err3) = det_bounded(da, diff(c, a1), diff(b2, b1));
    let e1 = 2.0 * e2 + d3;
    let err1 = 2.0 * err2 + err3 + 1e-15 * e1.abs();
    (e1.abs() > err1).then(|| sgn(e1))
}

#[cold]
fn edge_edge_exact(a1: P3, a2: P3, b1: P3, b2: P3, c: P3) -> i8 {
    // ε²: det[a2 - a1, b1 - c, b2 - c]
    let e2 = exact::orient3d(c, a2, b1, b2).sub(&exact::orient3d(c, a1, b1, b2));
    // ε: 2 ε² + det[a2 - a1, c - a1, b2 - b1]
    let e1 = e2
        .add(&e2)
        .add(&exact::orient3d(a1, a2, c, b2))
        .sub(&exact::orient3d(a1, a2, c, b1));
    let s = e1.sign();
    if s != 0 {
        return s;
    }
    let s = e2.sign();
    if s != 0 {
        return s;
    }
    // ε³ (1, η, η²) · ((b2 - b1) x (a2 - a1))
    let m = exact::cross_of_diffs(b1, b2, a1, a2);
    first_nonzero([m[0].sign(), m[1].sign(), m[2].sign()])
}

/// A polynomial in the infinitesimals, ordered by dominance: monomial
/// `ε^i η^j` outranks `ε^k η^l` when `j < l`, or `j == l` and `i < k`.
struct Poly(Vec<((u8, u8), Expansion)>);

impl Poly {
    fn new(mut terms: Vec<((u8, u8), Expansion)>) -> Self {
        terms.sort_by_key(|t| t.0);
        Self(terms)
    }

    fn mul(&self, o: &Poly) -> Poly {
        let mut out: Vec<((u8, u8), Expansion)> = Vec::new();
        for (ma, a) in &self.0 {
            for (mb, b) in &o.0 {
                let m = (ma.0 + mb.0, ma.1 + mb.1);
                let v = a.mul(b);
                match out.iter_mut().find(|t| t.0 == m) {
                    Some(t) => t.1 = t.1.add(&v),
                    None => out.push((m, v)),
                }
            }
        }
        Poly::new(out)
    }

    fn sub(&self, o: &Poly) -> Poly {
        let mut out = self.0.clone();
        for (m, b) in &o.0 {
            match out.iter_mut().find(|t| t.0 == *m) {
                Some(t) => t.1 = t.1.sub(b),
                None => out.push((*m, b.neg())),
            }
        }
        Poly::new(out)
    }

    fn sign(&self) -> i8 {
        self.0
            .iter()
            .map(|t| t.1.sign())
            .find(|&s| s != 0)
            .unwrap_or(0)
    }
}

// Keys are (eta power, eps power) so sorting puts dominant terms first.
const ONE: (u8, u8) = (0, 0);
const EPS: (u8, u8) = (0, 1);
const EPS3: (u8, u8) = (0, 3);
const EPS3_ETA: (u8, u8) = (1, 3);
const EPS3_ETA2: (u8, u8) = (2, 3);

/// Perturbed `orient(u', a)` for a `B` triangle and an `A` point (up to a
/// positive factor shared by every `A` point).
fn poly_of_b(u: &[P3; 3], a: P3, c: P3) -> Poly {
    let n = exact::normal(u[0], u[1], u[2]);
    Poly::new(vec![
        (ONE, exact::orient3d(u[0], u[1], u[2], a)),
        (EPS, exact::orient3d(u[0], u[1], u[2], c)),
        (EPS3, n[0].neg()),
        (EPS3_ETA, n[1].neg()),
        (EPS3_ETA2, n[2].neg()),
    ])
}

/// Perturbed `orient(t, b')` for an `A` triangle and a `B` point.
fn poly_of_a(t: &[P3; 3], b: P3, c: P3) -> Poly {
    let n = exact::normal(t[0], t[1], t[2]);
    let d = exact::orient3d(t[0], t[1], t[2], b);
    let dc = exact::orient3d(t[0], t[1], t[2], c);
    let [nx, ny, nz] = n;
    Poly::new(vec![
        (EPS, d.sub(&dc)),
        (ONE, d),
        (EPS3, nx),
        (EPS3_ETA, ny),
        (EPS3_ETA2, nz),
    ])
}

/// Approximate signed distance (times the normal length) with an absolute
/// error bound, for the ordering filter.
#[inline]
fn orient_bounded(t: &[P3; 3], p: P3) -> (f64, f64) {
    let [a, b, c] = *t;
    let (adx, ady, adz) = (a[0] - p[0], a[1] - p[1], a[2] - p[2]);
    let (bdx, bdy, bdz) = (b[0] - p[0], b[1] - p[1], b[2] - p[2]);
    let (cdx, cdy, cdz) = (c[0] - p[0], c[1] - p[1], c[2] - p[2]);
    let bc = bdx * cdy - cdx * bdy;
    let ca = cdx * ady - adx * cdy;
    let ab = adx * bdy - bdx * ady;
    let det = adz * bc + bdz * ca + cdz * ab;
    let perm = ((bdx * cdy).abs() + (cdx * bdy).abs()) * adz.abs()
        + ((cdx * ady).abs() + (adx * cdy).abs()) * bdz.abs()
        + ((adx * bdy).abs() + (bdx * ady).abs()) * cdz.abs();
    // Shewchuk's first-stage bound is (7 + 56u)u; 1e-15 covers it.
    (-det, perm * 1e-15)
}

/// `orient(t, p)` to a few ulps: the filtered value when its error bound
/// is small against it, the rounded exact determinant otherwise.
pub(crate) fn orient_accurate(t: &[P3; 3], p: P3) -> f64 {
    let (d, err) = orient_bounded(t, p);
    if err <= 1e-14 * d.abs() {
        d
    } else {
        exact::orient3d(t[0], t[1], t[2], p).estimate()
    }
}

/// Which side of the mesh owns the segment and which owns the planes.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum EdgeOf {
    /// An `A` edge crossing perturbed `B` triangles.
    A,
    /// A perturbed `B` edge crossing `A` triangles.
    B,
}

/// Does the crossing of segment `p -> q` with plane `ti` come before its
/// crossing with plane `tj`? Both crossings exist. Exact under the
/// perturbation; `None` only for crossings that coincide symbolically.
pub(crate) fn crossing_before(
    edge: EdgeOf,
    p: P3,
    q: P3,
    ti: &[P3; 3],
    tj: &[P3; 3],
    c: P3,
) -> Option<bool> {
    let (dpi, epi) = orient_bounded(ti, p);
    let (dqi, eqi) = orient_bounded(ti, q);
    let (dpj, epj) = orient_bounded(tj, p);
    let (dqj, eqj) = orient_bounded(tj, q);
    if let (Some((lo_i, hi_i)), Some((lo_j, hi_j))) = (
        param_interval(dpi, epi, dqi, eqi),
        param_interval(dpj, epj, dqj, eqj),
    ) {
        if hi_i < lo_j {
            return Some(true);
        }
        if hi_j < lo_i {
            return Some(false);
        }
    }
    crossing_before_exact(edge, p, q, ti, tj, c)
}

/// Bounds on `s = dp / (dp - dq)` given absolute errors on `dp` and `dq`.
#[inline]
fn param_interval(dp: f64, ep: f64, dq: f64, eq: f64) -> Option<(f64, f64)> {
    let den = dp - dq;
    let eden = ep + eq;
    if den.abs() <= 2.0 * eden || den == 0.0 {
        return None;
    }
    let s = dp / den;
    // |Δs| <= (ep + |s| eden) / (|den| - eden), plus rounding slack.
    let err = (ep + s.abs() * eden) / (den.abs() - eden) + 4.0 * f64::EPSILON * (1.0 + s.abs());
    Some((s - err, s + err))
}

#[cold]
fn crossing_before_exact(
    edge: EdgeOf,
    p: P3,
    q: P3,
    ti: &[P3; 3],
    tj: &[P3; 3],
    c: P3,
) -> Option<bool> {
    let f = |t: &[P3; 3], x: P3| match edge {
        EdgeOf::A => poly_of_b(t, x, c),
        EdgeOf::B => poly_of_a(t, x, c),
    };
    let (gpi, gqi, gpj, gqj) = (f(ti, p), f(ti, q), f(tj, p), f(tj, q));
    // g_j(X_i) has the sign of (g_i(p) g_j(q) - g_j(p) g_i(q)) / (g_i(p) - g_i(q)).
    let num = gpi.mul(&gqj).sub(&gpj.mul(&gqi)).sign();
    if num == 0 {
        return None;
    }
    let den = gpi.sub(&gqi).sign();
    let at_xi = num * den;
    Some(at_xi == gpj.sign())
}

#[cfg(test)]
mod tests {
    use super::*;

    const C: P3 = [10.0, 10.0, 10.0];

    #[test]
    fn coplanar_points_get_a_side() {
        let t = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]];
        // The centre is in front of t: grown B points on the plane move away from c.
        assert_eq!(side_of_a(&t, [0.2, 0.2, 0.0], C), -1);
        assert_eq!(side_of_b(&t, [0.2, 0.2, 0.0], C), 1);
        let below = [10.0, 10.0, -10.0];
        assert_eq!(side_of_a(&t, [0.2, 0.2, 0.0], below), 1);
    }

    #[test]
    fn parallel_coplanar_segments_never_tie_when_queried() {
        let s = edge_edge(
            [0.0; 3],
            [1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, -1.0, 0.0],
            C,
        );
        assert_ne!(s, 0);
    }

    #[test]
    fn ordering_matches_geometry() {
        let p = [0.0, 0.0, 0.0];
        let q = [1.0, 0.0, 0.0];
        let plane = |x: f64| [[x, 0.0, 0.0], [x, 1.0, 0.0], [x, 0.0, 1.0]];
        let a = plane(0.25);
        let b = plane(0.75);
        assert_eq!(crossing_before(EdgeOf::A, p, q, &a, &b, C), Some(true));
        assert_eq!(crossing_before(EdgeOf::A, p, q, &b, &a, C), Some(false));
        // Planes through the same line point are ordered by the perturbation.
        let tilted = [[0.5, 0.0, 0.0], [0.5, 1.0, 0.0], [0.6, 0.0, 1.0]];
        let front = plane(0.5);
        let r = crossing_before_exact(EdgeOf::A, p, q, &front, &tilted, C);
        let s = crossing_before_exact(EdgeOf::A, p, q, &tilted, &front, C);
        assert!(r.is_some());
        assert_eq!(r.map(|x| !x), s);
        // Coincident planes stay coincident under a similarity: a symbolic tie.
        let back = [[0.5, 0.0, 0.0], [0.5, 0.0, 1.0], [0.5, 1.0, 0.0]];
        assert_eq!(
            crossing_before_exact(EdgeOf::A, p, q, &front, &back, C),
            None
        );
    }

    #[test]
    fn filtered_edge_edge_agrees_with_exact() {
        let mut seed = 0x2545_f491_4f6c_dd1du64;
        let mut rnd = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed >> 11) as f64 / (1u64 << 53) as f64
        };
        let mut certified = 0;
        for i in 0..20_000 {
            // Coplanar segments on a coarse grid (the `orient` tie the filter
            // resolves), some with a centre on the same plane or tiny offsets.
            let mut p = || {
                let g = if i % 3 == 0 { 0.1 } else { 1.0 / 3.0 };
                [(rnd() * 8.0).floor() * g, (rnd() * 8.0).floor() * g, 0.4]
            };
            let (a1, a2, b1, b2) = (p(), p(), p(), p());
            let z = match i % 4 {
                0 => 0.4,
                1 => 0.4 + 1e-15,
                _ => rnd() * 2.0 - 1.0,
            };
            let c = [rnd() * 3.0, rnd() * 3.0, z];
            if let Some(s) = edge_edge_filtered(a1, a2, b1, b2, c) {
                certified += 1;
                let e2 = exact::orient3d(c, a2, b1, b2).sub(&exact::orient3d(c, a1, b1, b2));
                let e1 = e2
                    .add(&e2)
                    .add(&exact::orient3d(a1, a2, c, b2))
                    .sub(&exact::orient3d(a1, a2, c, b1));
                assert_eq!(s, e1.sign(), "{a1:?} {a2:?} {b1:?} {b2:?} {c:?}");
            }
        }
        assert!(certified > 10_000);
    }
}
