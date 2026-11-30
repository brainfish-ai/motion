//! Easing curves and physically based springs.
//!
//! All curves are pure functions of normalized time and evaluate identically on
//! every platform (no wall-clock or frame-rate dependence), which keeps
//! rendering deterministic.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// An easing curve. Most are plain strings (`"ease_out_cubic"`); parametric
/// ones are objects: `{"spring": {"stiffness": 170, "damping": 12}}`,
/// `{"cubic_bezier": [0.2, 0.8, 0.2, 1]}`, `{"steps": 4}`.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Easing {
    Linear,
    EaseInSine,
    EaseOutSine,
    EaseInOutSine,
    EaseInQuad,
    EaseOutQuad,
    EaseInOutQuad,
    EaseInCubic,
    EaseOutCubic,
    #[default]
    EaseInOutCubic,
    EaseInQuart,
    EaseOutQuart,
    EaseInOutQuart,
    EaseInExpo,
    EaseOutExpo,
    EaseInOutExpo,
    EaseInBack,
    EaseOutBack,
    EaseInOutBack,
    EaseOutElastic,
    EaseOutBounce,
    /// Soft spring, minimal overshoot.
    SpringGentle,
    /// Playful spring with visible overshoot.
    SpringBouncy,
    /// Fast, crisp spring.
    SpringSnappy,
    /// Custom damped spring (mass-spring-damper step response).
    Spring(Spring),
    /// CSS-style cubic bezier `[x1, y1, x2, y2]`.
    CubicBezier([f32; 4]),
    /// Jump in N discrete steps.
    Steps(u32),
}

/// Damped spring parameters.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Spring {
    #[serde(default = "default_stiffness")]
    #[schemars(range(min = 0.01))]
    pub stiffness: f32,
    #[serde(default = "default_damping")]
    #[schemars(range(min = 0.0))]
    pub damping: f32,
    #[serde(default = "default_mass")]
    #[schemars(range(min = 0.01))]
    pub mass: f32,
}

fn default_stiffness() -> f32 {
    170.0
}
fn default_damping() -> f32 {
    26.0
}
fn default_mass() -> f32 {
    1.0
}

impl Default for Spring {
    fn default() -> Self {
        Self {
            stiffness: default_stiffness(),
            damping: default_damping(),
            mass: default_mass(),
        }
    }
}

impl Spring {
    pub const GENTLE: Spring = Spring {
        stiffness: 120.0,
        damping: 18.0,
        mass: 1.0,
    };
    pub const BOUNCY: Spring = Spring {
        stiffness: 200.0,
        damping: 10.0,
        mass: 1.0,
    };
    pub const SNAPPY: Spring = Spring {
        stiffness: 400.0,
        damping: 32.0,
        mass: 1.0,
    };

    /// Damping ratio (zeta). < 1 overshoots.
    pub fn damping_ratio(&self) -> f32 {
        self.damping / (2.0 * (self.stiffness * self.mass).sqrt())
    }

    /// Physical settle time in seconds (amplitude below 0.1%).
    pub fn settle_time(&self) -> f32 {
        let w0 = (self.stiffness / self.mass).sqrt();
        let zeta = self.damping_ratio().max(1e-3);
        let decay = if zeta < 1.0 {
            zeta * w0
        } else {
            w0 * (zeta - (zeta * zeta - 1.0).sqrt()).max(1e-3)
        };
        (1000.0f32).ln() / decay
    }

    /// Step response from 0 to 1, time-normalized so the spring has settled
    /// at `t = 1`.
    pub fn eval(&self, t: f32) -> f32 {
        if t <= 0.0 {
            return 0.0;
        }
        if t >= 1.0 {
            return 1.0;
        }
        let w0 = (self.stiffness / self.mass).sqrt();
        let zeta = self.damping_ratio();
        let tau = t * self.settle_time();
        if zeta < 1.0 {
            let wd = w0 * (1.0 - zeta * zeta).sqrt();
            let env = (-zeta * w0 * tau).exp();
            1.0 - env * ((wd * tau).cos() + (zeta * w0 / wd) * (wd * tau).sin())
        } else if (zeta - 1.0).abs() < 1e-4 {
            1.0 - (-w0 * tau).exp() * (1.0 + w0 * tau)
        } else {
            let s = (zeta * zeta - 1.0).sqrt();
            let r1 = -w0 * (zeta - s);
            let r2 = -w0 * (zeta + s);
            1.0 - (r2 * (r1 * tau).exp() - r1 * (r2 * tau).exp()) / (r2 - r1)
        }
    }
}

impl Easing {
    /// Evaluate the curve at normalized time `t` (clamped to 0..1).
    /// Returns 0 at `t = 0` and 1 at `t = 1`; may overshoot in between.
    pub fn eval(&self, t: f32) -> f32 {
        use std::f32::consts::PI;
        let t = t.clamp(0.0, 1.0);
        let c1 = 1.70158f32;
        let c2 = c1 * 1.525;
        let c3 = c1 + 1.0;
        match *self {
            Easing::Linear => t,
            Easing::EaseInSine => 1.0 - ((t * PI) / 2.0).cos(),
            Easing::EaseOutSine => ((t * PI) / 2.0).sin(),
            Easing::EaseInOutSine => -((PI * t).cos() - 1.0) / 2.0,
            Easing::EaseInQuad => t * t,
            Easing::EaseOutQuad => 1.0 - (1.0 - t) * (1.0 - t),
            Easing::EaseInOutQuad => {
                if t < 0.5 {
                    2.0 * t * t
                } else {
                    1.0 - (-2.0 * t + 2.0).powi(2) / 2.0
                }
            }
            Easing::EaseInCubic => t * t * t,
            Easing::EaseOutCubic => 1.0 - (1.0 - t).powi(3),
            Easing::EaseInOutCubic => {
                if t < 0.5 {
                    4.0 * t * t * t
                } else {
                    1.0 - (-2.0 * t + 2.0).powi(3) / 2.0
                }
            }
            Easing::EaseInQuart => t.powi(4),
            Easing::EaseOutQuart => 1.0 - (1.0 - t).powi(4),
            Easing::EaseInOutQuart => {
                if t < 0.5 {
                    8.0 * t.powi(4)
                } else {
                    1.0 - (-2.0 * t + 2.0).powi(4) / 2.0
                }
            }
            Easing::EaseInExpo => {
                if t == 0.0 {
                    0.0
                } else {
                    2f32.powf(10.0 * t - 10.0)
                }
            }
            Easing::EaseOutExpo => {
                if t == 1.0 {
                    1.0
                } else {
                    1.0 - 2f32.powf(-10.0 * t)
                }
            }
            Easing::EaseInOutExpo => {
                if t == 0.0 || t == 1.0 {
                    t
                } else if t < 0.5 {
                    2f32.powf(20.0 * t - 10.0) / 2.0
                } else {
                    (2.0 - 2f32.powf(-20.0 * t + 10.0)) / 2.0
                }
            }
            Easing::EaseInBack => c3 * t * t * t - c1 * t * t,
            Easing::EaseOutBack => 1.0 + c3 * (t - 1.0).powi(3) + c1 * (t - 1.0).powi(2),
            Easing::EaseInOutBack => {
                if t < 0.5 {
                    ((2.0 * t).powi(2) * ((c2 + 1.0) * 2.0 * t - c2)) / 2.0
                } else {
                    ((2.0 * t - 2.0).powi(2) * ((c2 + 1.0) * (t * 2.0 - 2.0) + c2) + 2.0) / 2.0
                }
            }
            Easing::EaseOutElastic => {
                if t == 0.0 || t == 1.0 {
                    t
                } else {
                    let c4 = (2.0 * PI) / 3.0;
                    2f32.powf(-10.0 * t) * ((t * 10.0 - 0.75) * c4).sin() + 1.0
                }
            }
            Easing::EaseOutBounce => bounce_out(t),
            Easing::SpringGentle => Spring::GENTLE.eval(t),
            Easing::SpringBouncy => Spring::BOUNCY.eval(t),
            Easing::SpringSnappy => Spring::SNAPPY.eval(t),
            Easing::Spring(s) => s.eval(t),
            Easing::CubicBezier([x1, y1, x2, y2]) => cubic_bezier(x1, y1, x2, y2, t),
            Easing::Steps(n) => {
                let n = n.max(1) as f32;
                if t >= 1.0 {
                    1.0
                } else {
                    (t * n).floor() / n
                }
            }
        }
    }
}

fn bounce_out(t: f32) -> f32 {
    let n1 = 7.5625;
    let d1 = 2.75;
    if t < 1.0 / d1 {
        n1 * t * t
    } else if t < 2.0 / d1 {
        let t = t - 1.5 / d1;
        n1 * t * t + 0.75
    } else if t < 2.5 / d1 {
        let t = t - 2.25 / d1;
        n1 * t * t + 0.9375
    } else {
        let t = t - 2.625 / d1;
        n1 * t * t + 0.984375
    }
}

/// CSS cubic-bezier timing function, solved with a fixed number of bisection
/// steps so results are bit-for-bit reproducible.
fn cubic_bezier(x1: f32, y1: f32, x2: f32, y2: f32, x: f32) -> f32 {
    if x <= 0.0 || x >= 1.0 {
        return x;
    }
    let x1 = x1.clamp(0.0, 1.0);
    let x2 = x2.clamp(0.0, 1.0);
    let bez = |a: f32, b: f32, t: f32| {
        let u = 1.0 - t;
        3.0 * u * u * t * a + 3.0 * u * t * t * b + t * t * t
    };
    let (mut lo, mut hi) = (0.0f32, 1.0f32);
    let mut s = x;
    for _ in 0..40 {
        s = (lo + hi) / 2.0;
        if bez(x1, x2, s) < x {
            lo = s;
        } else {
            hi = s;
        }
    }
    bez(y1, y2, s)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL_NAMED: [Easing; 24] = [
        Easing::Linear,
        Easing::EaseInSine,
        Easing::EaseOutSine,
        Easing::EaseInOutSine,
        Easing::EaseInQuad,
        Easing::EaseOutQuad,
        Easing::EaseInOutQuad,
        Easing::EaseInCubic,
        Easing::EaseOutCubic,
        Easing::EaseInOutCubic,
        Easing::EaseInQuart,
        Easing::EaseOutQuart,
        Easing::EaseInOutQuart,
        Easing::EaseInExpo,
        Easing::EaseOutExpo,
        Easing::EaseInOutExpo,
        Easing::EaseInBack,
        Easing::EaseOutBack,
        Easing::EaseInOutBack,
        Easing::EaseOutElastic,
        Easing::EaseOutBounce,
        Easing::SpringGentle,
        Easing::SpringBouncy,
        Easing::SpringSnappy,
    ];

    #[test]
    fn endpoints_are_exact() {
        let mut all = ALL_NAMED.to_vec();
        all.push(Easing::Spring(Spring::default()));
        all.push(Easing::Spring(Spring {
            stiffness: 100.0,
            damping: 40.0,
            mass: 1.0,
        }));
        all.push(Easing::CubicBezier([0.2, 0.8, 0.2, 1.0]));
        all.push(Easing::Steps(4));
        for e in all {
            assert!(e.eval(0.0).abs() < 1e-5, "{e:?} at 0 = {}", e.eval(0.0));
            assert!(
                (e.eval(1.0) - 1.0).abs() < 1e-5,
                "{e:?} at 1 = {}",
                e.eval(1.0)
            );
        }
    }

    #[test]
    fn springs_settle_near_one_before_the_end() {
        for s in [
            Spring::GENTLE,
            Spring::BOUNCY,
            Spring::SNAPPY,
            Spring::default(),
        ] {
            assert!((s.eval(0.999) - 1.0).abs() < 0.01, "{s:?}");
        }
    }

    #[test]
    fn bouncy_spring_overshoots() {
        let max = (1..100)
            .map(|i| Spring::BOUNCY.eval(i as f32 / 100.0))
            .fold(0.0, f32::max);
        assert!(max > 1.05, "max = {max}");
    }

    #[test]
    fn cubic_bezier_matches_linear_when_linear() {
        let e = Easing::CubicBezier([0.25, 0.25, 0.75, 0.75]);
        for i in 0..=10 {
            let t = i as f32 / 10.0;
            assert!((e.eval(t) - t).abs() < 1e-3);
        }
    }

    #[test]
    fn serde_forms() {
        let e: Easing = serde_json::from_str(r#""ease_out_back""#).unwrap();
        assert_eq!(e, Easing::EaseOutBack);
        let e: Easing = serde_json::from_str(r#"{"spring":{"stiffness":300}}"#).unwrap();
        assert_eq!(
            e,
            Easing::Spring(Spring {
                stiffness: 300.0,
                ..Spring::default()
            })
        );
        let e: Easing = serde_json::from_str(r#"{"cubic_bezier":[0.2,0.8,0.2,1]}"#).unwrap();
        assert!(matches!(e, Easing::CubicBezier(_)));
        let e: Easing = serde_json::from_str(r#"{"steps":3}"#).unwrap();
        assert_eq!(e, Easing::Steps(3));
    }
}
