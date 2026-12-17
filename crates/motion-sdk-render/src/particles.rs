//! Deterministic particles, evaluated in closed form at time `t`.
//!
//! Every particle's state is a pure function of (seed, index, t): no
//! simulation state, so any frame can be rendered in any order (scrubbing,
//! parallel export) and the result is identical. The same math ports to a
//! compute/vertex shader for large counts.

use glam::Vec3;
use motion_sdk_spec::{Color, Emitter, ParticlePreset, Particles, SplitMix64};

use crate::linear;

/// How a preset looks and moves.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Look {
    /// Sprite kind in `sprite.wgsl` (1 glow, 2 confetti, 3 bokeh, 4 smoke, 5 star, 6 streak, 7 dust).
    pub kind: f32,
    pub additive: bool,
    /// Shade with scene lights, sky/ambient bounce and directional shadows.
    pub lit: bool,
    /// Size multiplier at end of life.
    pub grow: f32,
    /// Fade in/out fractions of lifetime.
    pub fade_in: f32,
    pub fade_out: f32,
    /// Upward bias added to the random direction.
    pub lift: f32,
    /// Twinkle amount (alpha flicker).
    pub twinkle: f32,
    /// Air drag per second (velocity decays as e^(-drag t)).
    pub drag: f32,
    /// Streak length in seconds of travel (streak sprites only).
    pub stretch: f32,
}

pub fn look(p: Option<ParticlePreset>) -> Look {
    let base = Look {
        kind: 1.0,
        additive: true,
        lit: false,
        grow: 1.0,
        fade_in: 0.1,
        fade_out: 0.3,
        lift: 0.0,
        twinkle: 0.0,
        drag: 0.0,
        stretch: 0.0,
    };
    match p {
        None => base,
        Some(ParticlePreset::Sparkles) => Look {
            twinkle: 0.8,
            fade_in: 0.2,
            fade_out: 0.4,
            ..base
        },
        Some(ParticlePreset::Embers) => Look {
            lift: 0.8,
            grow: 0.4,
            fade_out: 0.6,
            twinkle: 0.3,
            ..base
        },
        Some(ParticlePreset::Confetti) => Look {
            kind: 2.0,
            additive: false,
            fade_in: 0.0,
            fade_out: 0.2,
            lift: 0.6,
            ..base
        },
        Some(ParticlePreset::Snow) => Look {
            kind: 5.0,
            additive: false,
            fade_in: 0.15,
            fade_out: 0.15,
            lift: -0.6,
            ..base
        },
        Some(ParticlePreset::Starfield) => Look {
            kind: 1.0,
            twinkle: 0.6,
            fade_in: 0.3,
            fade_out: 0.3,
            ..base
        },
        Some(ParticlePreset::Bokeh) => Look {
            kind: 3.0,
            fade_in: 0.3,
            fade_out: 0.4,
            ..base
        },
        Some(ParticlePreset::Smoke) => Look {
            kind: 4.0,
            additive: false,
            grow: 3.0,
            fade_in: 0.2,
            fade_out: 0.7,
            lift: 0.7,
            ..base
        },
        Some(ParticlePreset::Spray) => Look {
            kind: 4.0,
            additive: false,
            grow: 4.0,
            fade_in: 0.05,
            fade_out: 0.8,
            drag: 2.0,
            ..base
        },
        Some(ParticlePreset::Sparks) => Look {
            kind: 6.0,
            grow: 0.3,
            fade_in: 0.0,
            fade_out: 0.5,
            twinkle: 0.4,
            drag: 0.8,
            stretch: 0.05,
            ..base
        },
        Some(ParticlePreset::Dust) => Look {
            kind: 7.0,
            additive: false,
            lit: true,
            grow: 3.8,
            fade_in: 0.05,
            fade_out: 0.68,
            lift: 0.35,
            drag: 1.5,
            ..base
        },
    }
}

/// Default palette when `colors` is empty.
pub fn default_colors(p: Option<ParticlePreset>) -> &'static [[u8; 3]] {
    match p {
        Some(ParticlePreset::Confetti) => &[
            [0xff, 0x4d, 0x6d],
            [0xff, 0xc8, 0x57],
            [0x4d, 0xd4, 0xff],
            [0x7c, 0x5c, 0xff],
            [0x3d, 0xdc, 0x97],
        ],
        Some(ParticlePreset::Embers) => {
            &[[0xff, 0xd1, 0x66], [0xff, 0x6b, 0x1a], [0x80, 0x10, 0x00]]
        }
        Some(ParticlePreset::Smoke) => &[[0xb0, 0xb4, 0xbc], [0x60, 0x64, 0x6c]],
        Some(ParticlePreset::Bokeh) => &[[0xff, 0xe0, 0xa8], [0xa8, 0xc8, 0xff]],
        Some(ParticlePreset::Spray) => &[[0xf0, 0xf4, 0xf8], [0x9c, 0xa4, 0xb0]],
        Some(ParticlePreset::Sparks) => {
            &[[0xff, 0xf4, 0xc0], [0xff, 0xa0, 0x40], [0xd0, 0x30, 0x08]]
        }
        Some(ParticlePreset::Dust) => &[[0xd8, 0xcc, 0xb6], [0xb6, 0xa8, 0x92]],
        _ => &[[0xff, 0xff, 0xff]],
    }
}

/// One evaluated particle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Particle {
    /// Node-local position.
    pub position: Vec3,
    pub size: f32,
    pub rotation: f32,
    pub phase: f32,
    /// Linear RGB + alpha.
    pub color: [f32; 4],
    /// Seconds since this particle was born.
    pub age: f32,
    /// Normalized lifetime progress in 0..1.
    pub life_k: f32,
    /// The gravity part of `position` (applied in world space for trails).
    pub fall: Vec3,
    /// Node-local velocity (streak sprites stretch along it).
    pub velocity: Vec3,
}

fn hash_seed(seed: u64, i: u64, cycle: u64) -> SplitMix64 {
    SplitMix64(
        seed ^ i.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ cycle.wrapping_mul(0xD1B5_4A32_D192_ED03),
    )
}

fn unit_vector(rng: &mut SplitMix64) -> Vec3 {
    let z = rng.next_f32() * 2.0 - 1.0;
    let a = rng.next_f32() * std::f32::consts::TAU;
    let r = (1.0 - z * z).max(0.0).sqrt();
    Vec3::new(r * a.cos(), z, r * a.sin())
}

fn gradient(colors: &[[f32; 4]], k: f32) -> [f32; 4] {
    match colors.len() {
        0 => [1.0; 4],
        1 => colors[0],
        n => {
            let x = k.clamp(0.0, 1.0) * (n - 1) as f32;
            let i = (x.floor() as usize).min(n - 2);
            let f = x - i as f32;
            let (a, b) = (colors[i], colors[i + 1]);
            [0, 1, 2, 3].map(|c| a[c] + (b[c] - a[c]) * f)
        }
    }
}

/// Resolved, per-system constants (computed when the node changes).
#[derive(Debug, Clone)]
pub struct System {
    pub spec: Particles,
    pub look: Look,
    pub seed: u64,
    pub colors: Vec<[f32; 4]>,
    /// Constant per-particle color variant (confetti, bokeh pick a palette entry).
    pub palette_pick: bool,
    /// Loop length of a looping timeline: emission repeats exactly with
    /// this period (lifetimes are fitted to divide it), so loops are seamless.
    pub period: Option<f64>,
}

/// A random unit vector within `spread` degrees of `axis` (unit length).
fn cone(rng: &mut SplitMix64, axis: Vec3, spread: f32) -> Vec3 {
    let cos_max = spread.clamp(0.0, 180.0).to_radians().cos();
    let z = 1.0 - rng.next_f32() * (1.0 - cos_max);
    let a = rng.next_f32() * std::f32::consts::TAU;
    let r = (1.0 - z * z).max(0.0).sqrt();
    let (u, v) = axis.any_orthonormal_pair();
    u * (r * a.cos()) + v * (r * a.sin()) + axis * z
}

impl System {
    pub fn new(spec: &Particles, scene_seed: u64, node_index: u32) -> Self {
        let mut look = look(spec.preset);
        if let Some(g) = spec.grow {
            look.grow = g;
        }
        if let Some(d) = spec.drag {
            look.drag = d;
        }
        if let Some(s) = spec.stretch {
            look.stretch = s;
            if s > 0.0 {
                look.kind = 6.0;
            }
        }
        if spec.lit {
            look.lit = true;
            look.additive = false;
            if look.kind == 1.0 || look.kind == 4.0 {
                look.kind = 7.0;
            }
        }
        let colors: Vec<[f32; 4]> = if spec.colors.is_empty() {
            default_colors(spec.preset)
                .iter()
                .map(|c| linear(Color::from_rgb8(c[0], c[1], c[2])))
                .collect()
        } else {
            spec.colors.iter().map(|c| linear(*c)).collect()
        };
        let palette_pick = matches!(
            spec.preset,
            Some(ParticlePreset::Confetti | ParticlePreset::Bokeh)
        );
        Self {
            spec: spec.clone(),
            look,
            seed: spec
                .seed
                .unwrap_or(scene_seed ^ (node_index as u64).wrapping_mul(0xA24B_AED4_963E_E407)),
            colors,
            palette_pick,
            period: None,
        }
    }

    /// Use raw sRGB color values (legacy color management).
    pub fn with_legacy_colors(mut self, legacy: bool) -> Self {
        if legacy {
            for c in &mut self.colors {
                for v in &mut c[..3] {
                    *v = crate::linear_to_srgb(*v);
                }
            }
        }
        self
    }

    /// Repeat exactly every `period` seconds (a looping timeline's length).
    pub fn with_period(mut self, period: Option<f64>) -> Self {
        self.period = period.filter(|p| *p > 0.0);
        self
    }

    pub fn count(&self) -> u32 {
        self.spec.count.min(100_000)
    }

    /// Evaluate particle `i` at time `t` (seconds since the node became
    /// active). Returns `None` when invisible.
    pub fn eval(&self, i: u32, t: f64) -> Option<Particle> {
        let s = &self.spec;
        let is_confetti = matches!(s.preset, Some(ParticlePreset::Confetti));
        let burst = s.burst || is_confetti;
        let mut life = s.lifetime.max(1e-3);
        let mut t = t;
        // Cycles per loop: emission and twinkle repeat with the loop period.
        let mut cycles = None;
        if let Some(p) = self.period {
            t = t.rem_euclid(p);
            if !burst {
                let n = (p / life).round().max(1.0);
                life = p / n;
                cycles = Some(n as u64);
            }
        }
        let t = t - s.start;
        if s.start > 0.0 && t < 0.0 {
            return None;
        }
        let mut rng = hash_seed(self.seed, i as u64, 0);
        let offset = rng.next_f32() as f64 * life;
        // Continuous emission: each particle restarts every `life` seconds,
        // staggered by a random offset. Bursts fire once from `start` (per loop).
        let (age, cycle) = if burst {
            let spread = if is_confetti { 0.08 } else { 0.22 };
            (t - offset * spread, 0)
        } else {
            let x = t + offset;
            let cycle = (x / life).floor().max(0.0) as u64;
            (x.rem_euclid(life), cycles.map_or(cycle, |n| cycle % n))
        };
        if age < 0.0 || age > life {
            return None;
        }
        let mut rng = hash_seed(self.seed, i as u64, cycle + 1);
        let origin = match &s.emitter {
            Emitter::Point | Emitter::Surface { .. } => Vec3::ZERO,
            Emitter::Sphere { radius } => unit_vector(&mut rng) * radius * rng.next_f32().cbrt(),
            Emitter::Box { size } => {
                Vec3::new(
                    rng.next_f32() - 0.5,
                    rng.next_f32() - 0.5,
                    rng.next_f32() - 0.5,
                ) * Vec3::from(*size)
            }
        };
        let dir = match s.direction.map(Vec3::from).and_then(Vec3::try_normalize) {
            Some(axis) => cone(&mut rng, axis, s.spread.unwrap_or(15.0)),
            None => (unit_vector(&mut rng) + Vec3::Y * self.look.lift).normalize_or_zero(),
        };
        let speed = s.speed * (0.5 + rng.next_f32());
        let a = age as f32;
        // Distance travelled under drag: v (1 - e^(-d a)) / d, or v a without it.
        let d = self.look.drag;
        let travel = if d > 1e-4 {
            (1.0 - (-d * a).exp()) / d
        } else {
            a
        };
        let fall = 0.5 * Vec3::from(s.gravity) * a * a;
        let velocity = dir * speed * (-d * a).exp() + Vec3::from(s.gravity) * a;
        let position = origin + dir * speed * travel + fall;
        let k = (age / life) as f32;
        let mut alpha = 1.0f32;
        if self.look.fade_in > 0.0 {
            alpha *= (k / self.look.fade_in).min(1.0);
        }
        if self.look.fade_out > 0.0 {
            alpha *= ((1.0 - k) / self.look.fade_out).min(1.0);
        }
        let phase = rng.next_f32() * std::f32::consts::TAU;
        if self.look.twinkle > 0.0 {
            // ~7 rad/s, rounded to whole cycles per loop when looping.
            let w = match self.period {
                Some(p) => {
                    std::f64::consts::TAU * (7.0 * p / std::f64::consts::TAU).round().max(1.0) / p
                }
                None => 7.0,
            };
            let tw = 0.5 + 0.5 * ((t * w) as f32 + phase * 3.0).sin();
            alpha *= 1.0 - self.look.twinkle * (1.0 - tw);
        }
        let size = s.size * (0.6 + 0.8 * rng.next_f32()) * (1.0 + (self.look.grow - 1.0) * k);
        let pick = rng.next_f32();
        let mut color = if self.palette_pick {
            self.colors[((pick * self.colors.len() as f32) as usize).min(self.colors.len() - 1)]
        } else {
            gradient(&self.colors, k)
        };
        color[3] *= alpha;
        if let Some(g) = s.glow {
            for c in &mut color[..3] {
                *c *= g;
            }
        }
        if color[3] <= 0.002 {
            return None;
        }
        let spin = if is_confetti { 6.0 } else { 0.55 };
        Some(Particle {
            position,
            size,
            rotation: phase + a * spin * (pick - 0.5) * 2.0,
            phase,
            color,
            age: a,
            life_k: k,
            fall,
            velocity,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn system(json: &str) -> System {
        System::new(&serde_json::from_str(json).unwrap(), 7, 0)
    }

    #[test]
    fn stretch_turns_any_preset_into_streaks() {
        let snow = system(r#"{"preset": "snow", "count": 10}"#);
        assert_eq!((snow.look.kind, snow.look.stretch), (5.0, 0.0));
        let streaks = system(r#"{"preset": "snow", "count": 10, "stretch": 0.04}"#);
        assert_eq!((streaks.look.kind, streaks.look.stretch), (6.0, 0.04));
        // Sparks streak by default, and `stretch: 0` shortens them to dots.
        assert_eq!(
            system(r#"{"preset": "sparks", "count": 10}"#).look.stretch,
            0.05
        );
        let dots = system(r#"{"preset": "sparks", "count": 10, "stretch": 0}"#);
        assert_eq!((dots.look.kind, dots.look.stretch), (6.0, 0.0));
    }

    #[test]
    fn periodic_systems_repeat_exactly() {
        // Lifetime 1.7 does not divide 6: it is fitted to 1.5 (4 cycles).
        let sys = system(
            r#"{"preset": "sparkles", "count": 200, "emitter": {"sphere": {"radius": 2}}, "lifetime": 1.7, "speed": 0.3}"#,
        )
        .with_period(Some(6.0));
        for i in 0..sys.count() {
            for t in [0.0, 0.37, 2.9] {
                let a = sys.eval(i, t);
                let b = sys.eval(i, t + 6.0);
                match (a, b) {
                    (None, None) => {}
                    (Some(a), Some(b)) => {
                        assert!(
                            (a.position - b.position).length() < 1e-4,
                            "particle {i} at {t}"
                        );
                        assert!((a.color[3] - b.color[3]).abs() < 1e-3);
                    }
                    _ => panic!("particle {i} visibility differs at {t} vs {}", t + 6.0),
                }
            }
            // Continuous across the wrap: just before the end ~ the start.
            if let (Some(a), Some(b)) = (sys.eval(i, 6.0 - 1e-6), sys.eval(i, 0.0)) {
                assert!(
                    (a.position - b.position).length() < 1e-3,
                    "particle {i} jumps at the seam"
                );
            }
        }
    }

    #[test]
    fn deterministic_and_order_independent() {
        let s =
            system(r#"{"preset": "sparkles", "count": 50, "emitter": {"sphere": {"radius": 2}}}"#);
        let a: Vec<_> = (0..50).map(|i| s.eval(i, 1.25)).collect();
        let _ = s.eval(3, 9.0);
        let b: Vec<_> = (0..50).map(|i| s.eval(i, 1.25)).collect();
        assert_eq!(a, b);
        assert!(a.iter().flatten().count() > 20);
    }

    #[test]
    fn gravity_pulls_burst_down_and_it_ends() {
        let s = system(
            r#"{"preset": "confetti", "count": 100, "emitter": "point", "lifetime": 1.2, "speed": 3, "gravity": [0, -4, 0]}"#,
        );
        let early: f32 = (0..100)
            .filter_map(|i| s.eval(i, 0.3))
            .map(|p| p.position.y)
            .sum::<f32>();
        let late: f32 = (0..100)
            .filter_map(|i| s.eval(i, 1.1))
            .map(|p| p.position.y)
            .sum::<f32>();
        assert!(late < early);
        assert_eq!(
            (0..100).filter_map(|i| s.eval(i, 5.0)).count(),
            0,
            "burst is over"
        );
    }

    #[test]
    fn cone_direction_and_drag() {
        let s = system(
            r#"{"preset": "spray", "count": 200, "emitter": "point", "speed": 5, "direction": [1, 0, 0], "spread": 20, "lifetime": 2}"#,
        );
        let ps: Vec<_> = (0..200).filter_map(|i| s.eval(i, 1.0)).collect();
        assert!(ps.len() > 50);
        let cos = 20f32.to_radians().cos();
        for p in &ps {
            let d = p.position.normalize();
            assert!(d.x >= cos - 1e-3, "outside the cone: {d}");
            // Drag 2: the farthest a particle can get is v_max / drag = 7.5 / 2.
            assert!(p.position.length() <= 3.75 + 1e-3);
            assert!(p.velocity.x > 0.0 && p.velocity.length() < 7.5);
        }
    }

    #[test]
    fn grow_glow_and_streak_kind() {
        let s = system(
            r##"{"preset": "sparks", "count": 50, "emitter": "point", "glow": 4, "grow": 2, "colors": ["#808080"]}"##,
        );
        assert_eq!(s.look.kind, 6.0);
        assert_eq!(s.look.grow, 2.0);
        let p = (0..50).find_map(|i| s.eval(i, 0.5)).unwrap();
        assert!(p.color[0] > 0.8, "glow multiplies colour: {:?}", p.color);
    }
}
