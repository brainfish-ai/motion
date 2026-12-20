//! Exact arithmetic on floating-point expansions: a value is held as a sum of
//! non-overlapping `f64` components in increasing magnitude, so sums and
//! products of input coordinates are represented without rounding. Only the
//! symbolic-perturbation tie-breakers use it: the adaptive predicates answer
//! every non-degenerate query first.

use crate::P3;

/// An exact value: the sum of its components (non-overlapping, increasing
/// magnitude, no zeros).
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Expansion(Vec<f64>);

#[inline]
fn two_sum(a: f64, b: f64) -> (f64, f64) {
    let x = a + b;
    let bv = x - a;
    let av = x - bv;
    (x, (a - av) + (b - bv))
}

const SPLITTER: f64 = 134_217_729.0; // 2^27 + 1

#[inline]
fn split(a: f64) -> (f64, f64) {
    let c = SPLITTER * a;
    let hi = c - (c - a);
    (hi, a - hi)
}

#[inline]
fn two_product(a: f64, b: f64) -> (f64, f64) {
    let x = a * b;
    let (ahi, alo) = split(a);
    let (bhi, blo) = split(b);
    let err = x - ahi * bhi - alo * bhi - ahi * blo;
    (x, alo * blo - err)
}

impl Expansion {
    #[cfg(test)]
    pub(crate) fn from_f64(a: f64) -> Self {
        if a == 0.0 {
            Self(Vec::new())
        } else {
            Self(vec![a])
        }
    }

    /// `a - b`, exactly.
    pub(crate) fn diff(a: f64, b: f64) -> Self {
        let (x, y) = two_sum(a, -b);
        let mut v = Vec::with_capacity(2);
        if y != 0.0 {
            v.push(y);
        }
        if x != 0.0 {
            v.push(x);
        }
        Self(v)
    }

    fn grow(&mut self, b: f64) {
        if b == 0.0 {
            return;
        }
        let mut q = b;
        let mut out = Vec::with_capacity(self.0.len() + 1);
        for &e in &self.0 {
            let (s, h) = two_sum(q, e);
            if h != 0.0 {
                out.push(h);
            }
            q = s;
        }
        if q != 0.0 {
            out.push(q);
        }
        self.0 = out;
    }

    pub(crate) fn add(&self, other: &Self) -> Self {
        let (mut r, small) = if self.0.len() >= other.0.len() {
            (self.clone(), other)
        } else {
            (other.clone(), self)
        };
        for &c in &small.0 {
            r.grow(c);
        }
        r
    }

    pub(crate) fn neg(&self) -> Self {
        Self(self.0.iter().map(|c| -c).collect())
    }

    pub(crate) fn sub(&self, other: &Self) -> Self {
        self.add(&other.neg())
    }

    fn scale(&self, b: f64) -> Self {
        if b == 0.0 || self.0.is_empty() {
            return Self::default();
        }
        let mut out = Vec::with_capacity(self.0.len() * 2);
        let (mut q, h) = two_product(self.0[0], b);
        if h != 0.0 {
            out.push(h);
        }
        for &e in &self.0[1..] {
            let (p1, p0) = two_product(e, b);
            let (s, h) = two_sum(q, p0);
            if h != 0.0 {
                out.push(h);
            }
            let (s2, h2) = two_sum(p1, s);
            if h2 != 0.0 {
                out.push(h2);
            }
            q = s2;
        }
        if q != 0.0 {
            out.push(q);
        }
        Self(out)
    }

    pub(crate) fn mul(&self, other: &Self) -> Self {
        let (long, short) = if self.0.len() >= other.0.len() {
            (self, other)
        } else {
            (other, self)
        };
        let mut acc = Self::default();
        for &c in &short.0 {
            acc = acc.add(&long.scale(c));
        }
        acc
    }

    /// The sum rounded to `f64` (within a few ulps).
    pub(crate) fn estimate(&self) -> f64 {
        self.0.iter().sum()
    }

    /// -1, 0 or 1: the sign of the largest component is the sign of the sum.
    pub(crate) fn sign(&self) -> i8 {
        match self.0.last() {
            None => 0,
            Some(&c) if c > 0.0 => 1,
            Some(_) => -1,
        }
    }
}

fn det2(a0: &Expansion, a1: &Expansion, b0: &Expansion, b1: &Expansion) -> Expansion {
    a0.mul(b1).sub(&a1.mul(b0))
}

fn diff3(p: P3, q: P3) -> [Expansion; 3] {
    [
        Expansion::diff(p[0], q[0]),
        Expansion::diff(p[1], q[1]),
        Expansion::diff(p[2], q[2]),
    ]
}

/// `det[u, v, w]` of exact vectors.
fn det3(u: &[Expansion; 3], v: &[Expansion; 3], w: &[Expansion; 3]) -> Expansion {
    let x = det2(&v[1], &v[2], &w[1], &w[2]);
    let y = det2(&v[2], &v[0], &w[2], &w[0]);
    let z = det2(&v[0], &v[1], &w[0], &w[1]);
    u[0].mul(&x).add(&u[1].mul(&y)).add(&u[2].mul(&z))
}

/// Exact `det[b - a, c - a, d - a]`: positive when `d` is on the side the
/// normal `(b - a) x (c - a)` points to.
pub(crate) fn orient3d(a: P3, b: P3, c: P3, d: P3) -> Expansion {
    det3(&diff3(b, a), &diff3(c, a), &diff3(d, a))
}

/// Exact components of the normal `(b - a) x (c - a)`.
pub(crate) fn normal(a: P3, b: P3, c: P3) -> [Expansion; 3] {
    let u = diff3(b, a);
    let v = diff3(c, a);
    cross(&u, &v)
}

/// Exact `(q1 - q0) x (p1 - p0)`.
pub(crate) fn cross_of_diffs(q0: P3, q1: P3, p0: P3, p1: P3) -> [Expansion; 3] {
    cross(&diff3(q1, q0), &diff3(p1, p0))
}

fn cross(u: &[Expansion; 3], v: &[Expansion; 3]) -> [Expansion; 3] {
    [
        det2(&u[1], &u[2], &v[1], &v[2]),
        det2(&u[2], &u[0], &v[2], &v[0]),
        det2(&u[0], &u[1], &v[0], &v[1]),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sums_cancel_exactly() {
        let a = Expansion::from_f64(1e300);
        let b = Expansion::from_f64(1.0);
        let s = a.add(&b).sub(&a);
        assert_eq!(s.sign(), 1);
        assert_eq!(s.sub(&b).sign(), 0);
    }

    #[test]
    fn products_are_exact() {
        let x = 1.0 + f64::EPSILON;
        let e = Expansion::from_f64(x).mul(&Expansion::from_f64(x));
        let rounded = Expansion::from_f64(x * x);
        assert_eq!(e.sub(&rounded).sign(), 1);
    }

    #[test]
    fn orient_matches_adaptive_predicate() {
        let pts = [
            [0.1, 0.2, 0.3],
            [1.7, -0.4, 0.9],
            [0.3, 2.2, -1.1],
            [0.5, 0.5, 0.5],
        ];
        let e = orient3d(pts[0], pts[1], pts[2], pts[3]).sign();
        let r = -robust::orient3d(
            robust::Coord3D {
                x: pts[0][0],
                y: pts[0][1],
                z: pts[0][2],
            },
            robust::Coord3D {
                x: pts[1][0],
                y: pts[1][1],
                z: pts[1][2],
            },
            robust::Coord3D {
                x: pts[2][0],
                y: pts[2][1],
                z: pts[2][2],
            },
            robust::Coord3D {
                x: pts[3][0],
                y: pts[3][1],
                z: pts[3][2],
            },
        );
        assert_eq!(e, r.signum() as i8);
        let coplanar = orient3d([0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.3, 0.7, 0.0]);
        assert_eq!(coplanar.sign(), 0);
    }
}
