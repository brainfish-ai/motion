//! One impulse for every impact: the ball against the court, a wall, a racket.
//!
//! The normal part uses a coefficient of restitution. The tangential part uses
//! the grip-slip model: friction first tries to stop the contact point from
//! sliding (with a little tangential restitution from the ball's and surface's
//! elasticity) and is limited by Coulomb friction, in which case the ball
//! slides through the bounce.
//!
//! - H. Brody, "The physics of tennis III: the ball-court interaction",
//!   American Journal of Physics 52, 981 (1984).
//! - R. Cross, "Grip-slip behavior of a bouncing ball",
//!   American Journal of Physics 70, 1093 (2002).
//!
//! A racket is the same impact against a moving surface: with the racket face
//! moving at `V`, the outgoing normal speed is `(1 + e) V_n - e v_n`, the
//! apparent coefficient of restitution form of R. Cross and C. Lindsey,
//! "Technical Tennis" (2005).

use crate::math::V3;

/// Surface properties used for one impact.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Material {
    /// Normal coefficient of restitution at low speed, 0 to 1.
    pub restitution: f64,
    /// Restitution lost per m/s of normal impact speed above 7 m/s.
    pub restitution_falloff: f64,
    /// Coulomb friction coefficient.
    pub friction: f64,
    /// Restitution of the tangential contact velocity when the ball grips.
    pub tangential_restitution: f64,
}

impl Default for Material {
    fn default() -> Self {
        Material {
            restitution: 0.75,
            restitution_falloff: 0.0,
            friction: 0.6,
            tangential_restitution: 0.1,
        }
    }
}

/// The result of one impact.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Impulse {
    /// Impulse applied to the ball, newton seconds.
    pub linear: V3,
    /// Change of angular velocity, radians per second.
    pub spin: V3,
    /// Approach speed along the normal before the impact, m/s.
    pub speed: f64,
    /// Whether the contact point stopped sliding.
    pub gripped: bool,
}

/// Below this approach speed the ball settles instead of bouncing.
const REST_SPEED: f64 = 0.35;

/// The impulse on a sphere of `mass`, `radius` and moment of inertia
/// `inertia_factor * mass * radius^2` hitting a surface of unit normal `n`
/// that moves at `surface`.
#[allow(clippy::too_many_arguments)]
pub fn impulse(
    mass: f64,
    radius: f64,
    inertia_factor: f64,
    velocity: V3,
    spin: V3,
    n: V3,
    surface: V3,
    material: &Material,
) -> Impulse {
    let rel = velocity - surface;
    let vn = rel.dot(n);
    if vn >= 0.0 {
        return Impulse::default();
    }
    let speed = -vn;
    let e = if speed < REST_SPEED {
        0.0
    } else {
        let lost = material.restitution_falloff * (speed - 7.0).max(0.0);
        (material.restitution - lost).clamp(0.0, 1.0)
    };
    let jn = (1.0 + e) * mass * speed;
    let arm = n * -radius;
    // Velocity of the contact point along the surface.
    let slip = rel - n * vn + spin.cross(arm);
    let alpha = inertia_factor.max(1e-3);
    let et = if speed < REST_SPEED {
        0.0
    } else {
        material.tangential_restitution
    };
    let grip = slip * (-(1.0 + et) * mass / (1.0 + 1.0 / alpha));
    let limit = material.friction * jn;
    let (jt, gripped) = if grip.length() <= limit {
        (grip, true)
    } else {
        (slip.unit() * -limit, false)
    };
    let inertia = alpha * mass * radius * radius;
    Impulse {
        linear: n * jn + jt,
        spin: arm.cross(jt) * (1.0 / inertia),
        speed,
        gripped,
    }
}
