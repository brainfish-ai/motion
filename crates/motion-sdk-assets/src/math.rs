//! Scalar f64 maths for the generators. No SIMD and no platform libm, so a
//! generator's output (and its sha256) is the same on every machine.

pub type V3 = [f64; 3];

pub const PI: f64 = std::f64::consts::PI;
pub const TAU: f64 = std::f64::consts::TAU;

pub fn sin(x: f64) -> f64 {
    libm::sin(x)
}
pub fn cos(x: f64) -> f64 {
    libm::cos(x)
}
pub fn atan2(y: f64, x: f64) -> f64 {
    libm::atan2(y, x)
}
pub fn pow(x: f64, y: f64) -> f64 {
    libm::pow(x, y)
}
pub fn rad(deg: f64) -> f64 {
    deg * PI / 180.0
}

pub fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn mul(a: V3, s: f64) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}
pub fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross(a: V3, b: V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
pub fn len(a: V3) -> f64 {
    dot(a, a).sqrt()
}
pub fn norm(a: V3) -> V3 {
    let l = len(a);
    if l > 1e-12 {
        mul(a, 1.0 / l)
    } else {
        [0.0, 1.0, 0.0]
    }
}
pub fn lerp(a: V3, b: V3, t: f64) -> V3 {
    add(a, mul(sub(b, a), t))
}
pub fn lerpf(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}
pub fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    x.max(lo).min(hi)
}
pub fn smoothstep(e0: f64, e1: f64, x: f64) -> f64 {
    let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Any unit vector perpendicular to `n`.
pub fn perp(n: V3) -> V3 {
    let a = if n[0].abs() < 0.9 {
        [1.0, 0.0, 0.0]
    } else {
        [0.0, 1.0, 0.0]
    };
    norm(cross(n, a))
}

/// Affine transform: `p' = m * p + t` (row-major 3x3 plus translation).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Xf {
    pub m: [[f64; 3]; 3],
    pub t: V3,
}

impl Default for Xf {
    fn default() -> Self {
        Self::IDENTITY
    }
}

impl Xf {
    pub const IDENTITY: Xf = Xf {
        m: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
        t: [0.0; 3],
    };

    pub fn at(t: V3) -> Xf {
        Xf { t, ..Xf::IDENTITY }
    }
    pub fn scale(s: V3) -> Xf {
        Xf {
            m: [[s[0], 0.0, 0.0], [0.0, s[1], 0.0], [0.0, 0.0, s[2]]],
            t: [0.0; 3],
        }
    }
    pub fn rot_x(deg: f64) -> Xf {
        let (s, c) = (sin(rad(deg)), cos(rad(deg)));
        Xf {
            m: [[1.0, 0.0, 0.0], [0.0, c, -s], [0.0, s, c]],
            t: [0.0; 3],
        }
    }
    pub fn rot_y(deg: f64) -> Xf {
        let (s, c) = (sin(rad(deg)), cos(rad(deg)));
        Xf {
            m: [[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]],
            t: [0.0; 3],
        }
    }
    pub fn rot_z(deg: f64) -> Xf {
        let (s, c) = (sin(rad(deg)), cos(rad(deg)));
        Xf {
            m: [[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]],
            t: [0.0; 3],
        }
    }
    /// Rotation taking +y onto `dir` (shortest arc).
    pub fn y_to(dir: V3) -> Xf {
        let d = norm(dir);
        let y = [0.0, 1.0, 0.0];
        let c = dot(y, d);
        if c > 1.0 - 1e-12 {
            return Xf::IDENTITY;
        }
        if c < -1.0 + 1e-12 {
            return Xf::rot_x(180.0);
        }
        let axis = norm(cross(y, d));
        Xf::axis_angle(axis, libm::acos(c.clamp(-1.0, 1.0)))
    }
    pub fn axis_angle(a: V3, angle: f64) -> Xf {
        let (s, c) = (sin(angle), cos(angle));
        let k = 1.0 - c;
        let [x, y, z] = a;
        Xf {
            m: [
                [c + x * x * k, x * y * k - z * s, x * z * k + y * s],
                [y * x * k + z * s, c + y * y * k, y * z * k - x * s],
                [z * x * k - y * s, z * y * k + x * s, c + z * z * k],
            ],
            t: [0.0; 3],
        }
    }
    /// Basis from columns (x, y, z axes) at `origin`.
    pub fn basis(x: V3, y: V3, z: V3, origin: V3) -> Xf {
        Xf {
            m: [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]],
            t: origin,
        }
    }

    /// `self` after `inner`: `self.then_of(inner).p(x) == self.p(inner.p(x))`.
    pub fn of(&self, inner: &Xf) -> Xf {
        let mut m = [[0.0; 3]; 3];
        for (r, row) in m.iter_mut().enumerate() {
            for (c, v) in row.iter_mut().enumerate() {
                *v = (0..3).map(|k| self.m[r][k] * inner.m[k][c]).sum();
            }
        }
        Xf {
            m,
            t: self.p(inner.t),
        }
    }
    pub fn p(&self, v: V3) -> V3 {
        let m = &self.m;
        [
            m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2] + self.t[0],
            m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2] + self.t[1],
            m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2] + self.t[2],
        ]
    }
    pub fn v(&self, v: V3) -> V3 {
        let m = &self.m;
        [
            m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
            m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
            m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
        ]
    }
    /// Normal transform: the inverse transpose (the cofactor matrix, which
    /// is that times the determinant, so its sign is put back).
    pub fn n(&self, v: V3) -> V3 {
        let m = &self.m;
        let s = if self.det() < 0.0 { -1.0 } else { 1.0 };
        let c = |r0: usize, r1: usize, c0: usize, c1: usize| {
            m[r0][c0] * m[r1][c1] - m[r0][c1] * m[r1][c0]
        };
        let cof = [
            [c(1, 2, 1, 2), -c(1, 2, 0, 2), c(1, 2, 0, 1)],
            [-c(0, 2, 1, 2), c(0, 2, 0, 2), -c(0, 2, 0, 1)],
            [c(0, 1, 1, 2), -c(0, 1, 0, 2), c(0, 1, 0, 1)],
        ];
        norm(mul(
            [
                cof[0][0] * v[0] + cof[0][1] * v[1] + cof[0][2] * v[2],
                cof[1][0] * v[0] + cof[1][1] * v[1] + cof[1][2] * v[2],
                cof[2][0] * v[0] + cof[2][1] * v[1] + cof[2][2] * v[2],
            ],
            s,
        ))
    }
    pub fn det(&self) -> f64 {
        let m = &self.m;
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    }
}

/// Seeded PRNG (SplitMix64): the same seed gives the same asset.
#[derive(Debug, Clone)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed ^ 0x9E37_79B9_7F4A_7C15)
    }
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in `[0, 1)`.
    pub fn f(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.f()
    }
    /// Uniform in `[-a, a]`.
    pub fn jitter(&mut self, a: f64) -> f64 {
        (self.f() * 2.0 - 1.0) * a
    }
    pub fn below(&mut self, n: usize) -> usize {
        (self.f() * n as f64) as usize % n.max(1)
    }
    pub fn unit(&mut self) -> V3 {
        let z = self.f() * 2.0 - 1.0;
        let a = self.f() * TAU;
        let r = (1.0 - z * z).max(0.0).sqrt();
        [r * cos(a), z, r * sin(a)]
    }
    pub fn fork(&mut self, salt: u64) -> Rng {
        Rng::new(self.next_u64() ^ salt.wrapping_mul(0xD6E8_FEB8_6659_FD93))
    }
}

/// Smooth seeded value noise in 3D, about -1..1.
pub fn noise3(seed: u64, p: V3) -> f64 {
    let hash = |x: i64, y: i64, z: i64| -> f64 {
        let mut h = seed
            ^ (x as u64).wrapping_mul(0x9E37_79B1)
            ^ (y as u64).wrapping_mul(0x85EB_CA77)
            ^ (z as u64).wrapping_mul(0xC2B2_AE3D);
        h = (h ^ (h >> 33)).wrapping_mul(0xFF51_AFD7_ED55_8CCD);
        h = (h ^ (h >> 33)).wrapping_mul(0xC4CE_B9FE_1A85_EC53);
        h ^= h >> 33;
        (h >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
    };
    let f = [p[0].floor(), p[1].floor(), p[2].floor()];
    let i = [f[0] as i64, f[1] as i64, f[2] as i64];
    let t = [p[0] - f[0], p[1] - f[1], p[2] - f[2]];
    let s = t.map(|x| x * x * (3.0 - 2.0 * x));
    let mut acc = 0.0;
    for dz in 0..2 {
        for dy in 0..2 {
            for dx in 0..2 {
                let w = (if dx == 1 { s[0] } else { 1.0 - s[0] })
                    * (if dy == 1 { s[1] } else { 1.0 - s[1] })
                    * (if dz == 1 { s[2] } else { 1.0 - s[2] });
                acc += w * hash(i[0] + dx, i[1] + dy, i[2] + dz);
            }
        }
    }
    acc
}

/// A few octaves of [`noise3`], about -1..1.
pub fn fbm(seed: u64, p: V3, octaves: u32) -> f64 {
    let (mut a, mut f, mut sum, mut norm_) = (1.0, 1.0, 0.0, 0.0);
    for o in 0..octaves {
        sum += a * noise3(seed.wrapping_add(o as u64 * 7919), mul(p, f));
        norm_ += a;
        a *= 0.5;
        f *= 2.03;
    }
    sum / norm_
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transforms_compose_like_functions() {
        let a = Xf::at([1.0, 2.0, 3.0]).of(&Xf::rot_y(90.0));
        let p = a.p([1.0, 0.0, 0.0]);
        assert!(
            (p[0] - 1.0).abs() < 1e-9 && (p[2] - 2.0).abs() < 1e-9,
            "{p:?}"
        );
        let up = Xf::y_to([1.0, 0.0, 0.0]).v([0.0, 1.0, 0.0]);
        assert!((up[0] - 1.0).abs() < 1e-9, "{up:?}");
    }

    #[test]
    fn rng_is_seeded() {
        let a: Vec<f64> = (0..4).scan(Rng::new(7), |r, _| Some(r.f())).collect();
        let b: Vec<f64> = (0..4).scan(Rng::new(7), |r, _| Some(r.f())).collect();
        assert_eq!(a, b);
        assert!(a.iter().all(|x| (0.0..1.0).contains(x)));
    }
}
