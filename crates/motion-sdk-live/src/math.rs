//! Just enough vector maths, using only `+ - * /` and `sqrt` so that every
//! target computes identical bits.

use std::ops::{Add, AddAssign, Mul, Neg, Sub, SubAssign};

/// `x.clamp(-h, h)` without its panic path, which would link float formatting
/// into the wasm bundle.
pub(crate) fn within(x: f64, h: f64) -> f64 {
    if x < -h {
        -h
    } else if x > h {
        h
    } else {
        x
    }
}

/// A 3D vector in metres, metres per second, or radians per second.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct V3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl V3 {
    pub const ZERO: V3 = V3::new(0.0, 0.0, 0.0);
    pub const Y: V3 = V3::new(0.0, 1.0, 0.0);

    pub const fn new(x: f64, y: f64, z: f64) -> Self {
        Self { x, y, z }
    }

    pub fn dot(self, o: V3) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    pub fn cross(self, o: V3) -> V3 {
        V3::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }

    pub fn length(self) -> f64 {
        self.dot(self).sqrt()
    }

    /// The unit vector, or zero for a zero vector.
    pub fn unit(self) -> V3 {
        let l = self.length();
        if l > 1e-12 {
            self * (1.0 / l)
        } else {
            V3::ZERO
        }
    }

    pub fn lerp(self, o: V3, t: f64) -> V3 {
        self + (o - self) * t
    }

    pub fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.z.is_finite()
    }

    pub fn array(self) -> [f64; 3] {
        [self.x, self.y, self.z]
    }
}

impl From<[f64; 3]> for V3 {
    fn from(a: [f64; 3]) -> Self {
        V3::new(a[0], a[1], a[2])
    }
}

impl Add for V3 {
    type Output = V3;
    fn add(self, o: V3) -> V3 {
        V3::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }
}

impl Sub for V3 {
    type Output = V3;
    fn sub(self, o: V3) -> V3 {
        V3::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }
}

impl Mul<f64> for V3 {
    type Output = V3;
    fn mul(self, k: f64) -> V3 {
        V3::new(self.x * k, self.y * k, self.z * k)
    }
}

impl Neg for V3 {
    type Output = V3;
    fn neg(self) -> V3 {
        V3::new(-self.x, -self.y, -self.z)
    }
}

impl AddAssign for V3 {
    fn add_assign(&mut self, o: V3) {
        *self = *self + o;
    }
}

impl SubAssign for V3 {
    fn sub_assign(&mut self, o: V3) {
        *self = *self - o;
    }
}

/// A unit quaternion `[x, y, z, w]` for orientation.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Quat {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub w: f64,
}

impl Default for Quat {
    fn default() -> Self {
        Quat::IDENTITY
    }
}

impl Quat {
    pub const IDENTITY: Quat = Quat {
        x: 0.0,
        y: 0.0,
        z: 0.0,
        w: 1.0,
    };

    pub fn unit(self) -> Quat {
        let l = (self.x * self.x + self.y * self.y + self.z * self.z + self.w * self.w).sqrt();
        if l > 1e-12 {
            let k = 1.0 / l;
            Quat {
                x: self.x * k,
                y: self.y * k,
                z: self.z * k,
                w: self.w * k,
            }
        } else {
            Quat::IDENTITY
        }
    }

    /// Rotate a vector by this quaternion.
    pub fn rotate(self, v: V3) -> V3 {
        let q = V3::new(self.x, self.y, self.z);
        let t = q.cross(v) * 2.0;
        v + t * self.w + q.cross(t)
    }

    /// Rotate by the inverse.
    pub fn unrotate(self, v: V3) -> V3 {
        Quat {
            x: -self.x,
            y: -self.y,
            z: -self.z,
            w: self.w,
        }
        .rotate(v)
    }

    /// Advance by angular velocity `w` (world frame) over `dt`, first order and renormalised.
    pub fn integrate(self, w: V3, dt: f64) -> Quat {
        let h = dt * 0.5;
        let (wx, wy, wz) = (w.x * h, w.y * h, w.z * h);
        Quat {
            x: self.x + wx * self.w + wy * self.z - wz * self.y,
            y: self.y + wy * self.w + wz * self.x - wx * self.z,
            z: self.z + wz * self.w + wx * self.y - wy * self.x,
            w: self.w - wx * self.x - wy * self.y - wz * self.z,
        }
        .unit()
    }
}
