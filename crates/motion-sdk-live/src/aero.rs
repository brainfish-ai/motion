//! Drag and Magnus lift on a spinning ball.
//!
//! `Tennis` uses Stepanek's wind-tunnel fit for a tennis ball, as a function of
//! the ratio of the ball's speed `v` to its peripheral speed `u = R*w`:
//!
//! ```text
//! Cd = 0.508 + (22.503 + 4.196 (v/u)^2.5)^(-2/5)
//! Cl = 1 / (2.022 + 0.981 (v/u))
//! ```
//!
//! A. Stepanek, "The aerodynamics of tennis balls: the topspin lob",
//! American Journal of Physics 56, 138 (1988). Later measurements (R. Cross
//! and C. Lindsey, "Measurements of drag and lift on tennis balls in flight",
//! Sports Engineering 17, 89 (2014)) give a drag coefficient near 0.5 to 0.6
//! over playing speeds, which this fit reproduces.

use crate::math::V3;

/// How a body's drag coefficient is found.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Drag {
    None,
    /// A constant coefficient.
    Constant(f64),
    /// Stepanek's spin-dependent tennis ball fit.
    Tennis,
}

/// How a body's lift (Magnus) coefficient is found.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Lift {
    None,
    /// A constant coefficient, applied along `spin x velocity`.
    Constant(f64),
    /// Stepanek's spin-dependent tennis ball fit.
    Tennis,
}

/// The real fifth root of a positive number by Newton's method, which needs no
/// transcendental functions and so is exact across targets.
fn fifth_root(x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    let mut y = if x > 1.0 { x.sqrt().sqrt() } else { 1.0 };
    for _ in 0..60 {
        let y4 = y * y * y * y;
        let next = y - (y4 * y - x) / (5.0 * y4);
        if (next - y).abs() <= y * 1e-15 {
            return next;
        }
        y = next;
    }
    y
}

/// Spin-dependent drag coefficient for a tennis ball; `ratio` is `v / u`.
pub fn tennis_drag(ratio: f64) -> f64 {
    let p = ratio * ratio * ratio.sqrt();
    let s = fifth_root(22.503 + 4.196 * p);
    0.508 + 1.0 / (s * s)
}

/// Spin-dependent lift coefficient for a tennis ball; `ratio` is `v / u`.
pub fn tennis_lift(ratio: f64) -> f64 {
    1.0 / (2.022 + 0.981 * ratio)
}

/// Aerodynamic force (newtons) on a sphere moving at `air_velocity` relative to
/// the air with angular velocity `spin`.
pub fn force(
    drag: Drag,
    lift: Lift,
    radius: f64,
    air_density: f64,
    air_velocity: V3,
    spin: V3,
) -> V3 {
    let speed = air_velocity.length();
    if speed < 1e-6 {
        return V3::ZERO;
    }
    let dir = air_velocity * (1.0 / speed);
    let q = 0.5 * air_density * std::f64::consts::PI * radius * radius * speed * speed;
    // Only the spin component across the flight path makes lift.
    let axis = spin.cross(dir);
    let peripheral = radius * axis.length();
    let cd = match drag {
        Drag::None => 0.0,
        Drag::Constant(c) => c,
        Drag::Tennis => {
            if peripheral > 1e-6 {
                tennis_drag(speed / peripheral)
            } else {
                0.55
            }
        }
    };
    let cl = match lift {
        Lift::None => 0.0,
        Lift::Constant(c) => c,
        Lift::Tennis => {
            if peripheral > 1e-6 {
                tennis_lift(speed / peripheral)
            } else {
                0.0
            }
        }
    };
    let mut f = dir * (-q * cd);
    if cl != 0.0 {
        f += axis.unit() * (q * cl);
    }
    f
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fifth_root_is_accurate() {
        for x in [1e-3f64, 0.5, 1.0, 32.0, 243.0, 1e6] {
            assert!((fifth_root(x) - x.powf(0.2)).abs() < 1e-12 * x.powf(0.2));
        }
    }

    #[test]
    fn coefficients_match_published_ranges() {
        // Flat 30 m/s ball with little spin: Cd near 0.55.
        let cd = tennis_drag(30.0 / (0.0335 * 50.0));
        assert!((0.5..0.62).contains(&cd), "{cd}");
        // Heavy topspin (v/u about 3): lift coefficient near 0.2.
        let cl = tennis_lift(3.0);
        assert!((0.18..0.23).contains(&cl), "{cl}");
    }
}
