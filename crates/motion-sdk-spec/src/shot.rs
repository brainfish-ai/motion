//! Shot lists: an edit of camera setups with hard cuts.
//!
//! `shots` play back to back on the main timeline. Each shot holds or moves
//! its own camera (position, target, lens) and cuts instantly to the next,
//! so there is no blending between setups. A shot can track a node and
//! layer a cinematic `move` preset.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Camera, CameraMove, Easing, Projection, Vec3};

/// Sensor height (mm) used to turn `focal_length` into a field of view
/// (full-frame 35 mm).
pub const SENSOR_HEIGHT_MM: f32 = 24.0;

/// Camera settings for a shot. Anything omitted comes from the scene
/// `camera`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShotCamera {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<Vec3>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<Vec3>,
    /// Vertical field of view, degrees.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fov: Option<f32>,
    /// Lens focal length in mm (full-frame); overrides `fov`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focal_length: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub projection: Option<Projection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ortho_height: Option<f32>,
}

impl ShotCamera {
    /// Vertical FOV in degrees, if this sets one.
    pub fn fov_deg(&self) -> Option<f32> {
        self.focal_length
            .filter(|f| *f > 0.0)
            .map(|f| (2.0 * (SENSOR_HEIGHT_MM / (2.0 * f)).atan()).to_degrees())
            .or(self.fov)
    }

    /// Fill unset fields from `base`.
    pub fn resolve(&self, base: &Camera) -> Camera {
        Camera {
            projection: self.projection.unwrap_or(base.projection),
            position: self.position.unwrap_or(base.position),
            target: self.target.unwrap_or(base.target),
            fov: self.fov_deg().unwrap_or(base.fov),
            ortho_height: self.ortho_height.unwrap_or(base.ortho_height),
            near: base.near,
            far: base.far,
            camera_move: None,
        }
    }
}

/// One camera setup in the edit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Shot {
    /// Label for humans and error messages.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Seconds. The next shot starts with a hard cut.
    pub duration: f64,
    /// Camera at the start of the shot.
    #[serde(default)]
    pub camera: ShotCamera,
    /// Camera at the end of the shot (unset fields stay as at the start).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<ShotCamera>,
    /// Waypoints between `camera` and `to`: the camera flies one smooth
    /// curve through each in order at an even speed (`easing` shapes the
    /// whole flight). Unset fields carry over from the point before. Without
    /// `to`, the last waypoint is the end.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub via: Vec<ShotCamera>,
    /// Easing of the start→end move.
    #[serde(default = "linear")]
    pub easing: Easing,
    /// Track this node: `position` and `target` are offsets from its world
    /// position.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follow: Option<String>,
    /// Cinematic preset layered on the shot (`start` is relative to the
    /// shot; `duration` defaults to the shot's).
    #[serde(rename = "move", default, skip_serializing_if = "Option::is_none")]
    pub camera_move: Option<CameraMove>,
    /// How the cut into this shot looks (default: a hard cut). Centred on
    /// the cut, half before it and half after. Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition: Option<ShotTransition>,
    /// Motion blur for exported frames inside this shot (overrides the
    /// export's; previews draw sharp). Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion_blur: Option<crate::MotionBlur>,
    /// Stylise look for this shot (replaces `post.stylise` while it plays).
    #[cfg(feature = "stylise")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stylise: Option<crate::Stylise>,
    /// Light shafts for this shot (replaces `post.rays` while it plays).
    #[cfg(feature = "stylise")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rays: Option<crate::Rays>,
    /// Nodes this shot owns: they (and their children) are drawn only
    /// while a shot that lists them plays, and only those shots' textures
    /// are kept loaded, so a film can map far more textures than fit at
    /// once. Nodes no shot lists are drawn in every shot. Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nodes: Vec<String>,
    /// Speed ramp, freeze frame or reverse for this shot's action (see
    /// `TimeRemap`). Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remap: Option<crate::TimeRemap>,
    /// Post for this shot (exposure, grade, bloom, depth of field, vignette,
    /// grain): fields set here replace its sequence's and the scene's, and
    /// blend across transitions. Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub post: Option<crate::PostOverride>,
    /// The sequence (in the scene's `sequences`) this shot belongs to; it
    /// takes the sequence's post. Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sequence: Option<String>,
}

/// A full-frame transition over a cut.
#[cfg(feature = "authoring")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum ShotTransition {
    /// The frame flashes to `color` at the cut and quickly fades back.
    Flash {
        /// Flash colour (white by default).
        #[serde(default = "white")]
        color: crate::Color,
        /// Seconds, centred on the cut (0.25 by default).
        #[serde(default = "flash_len")]
        duration: f64,
    },
    /// Fade through `color` (black by default).
    Fade {
        /// Colour faded through (black by default).
        #[serde(default = "black")]
        color: crate::Color,
        /// Seconds, centred on the cut (0.5 by default).
        #[serde(default = "wipe_len")]
        duration: f64,
    },
    /// A solid `color` panel sweeps across to cover the frame by the cut,
    /// then sweeps on to uncover the new shot. `angle` is the sweep
    /// direction in degrees (0 left to right, 90 top to bottom).
    Wipe {
        /// Panel colour (white by default).
        #[serde(default = "white")]
        color: crate::Color,
        /// Seconds, centred on the cut (0.5 by default).
        #[serde(default = "wipe_len")]
        duration: f64,
        /// Sweep direction in degrees: 0 left to right, 90 top to bottom.
        #[serde(default)]
        angle: f32,
    },
    /// A whip pan: the camera swings away fast towards `angle`, the cut
    /// lands mid-swing, and the new shot swings in from the other side and
    /// settles. Exports streak it with motion blur (32 subframes over a
    /// full-frame shutter, or the shot's `motion_blur` if larger).
    Whip {
        /// Seconds, centred on the cut (0.3 by default).
        #[serde(default = "whip_len")]
        duration: f64,
        /// Swing direction in degrees: 0 pans right (the picture streaks
        /// left), 90 pans down.
        #[serde(default)]
        angle: f32,
        /// How far each half swings, in frame heights (1.5 by default).
        #[serde(default = "whip_distance")]
        distance: f32,
    },
    /// Cross-dissolve: both shots render and their pictures blend in
    /// linear light over `duration` seconds centred on the cut (12 frames
    /// at 24 fps is 0.5). Film builds (native export).
    #[cfg(feature = "film")]
    Dissolve {
        /// Seconds, centred on the cut (0.5 by default).
        #[serde(default = "wipe_len")]
        duration: f64,
    },
    /// Dip to `color`: fade out, hold `hold` seconds on the colour, fade
    /// in. `duration` covers all of it, centred on the cut. Film builds.
    #[cfg(feature = "film")]
    Dip {
        /// Colour dipped to (black by default).
        #[serde(default = "black")]
        color: crate::Color,
        /// Seconds, centred on the cut (1 by default).
        #[serde(default = "dip_len")]
        duration: f64,
        /// Seconds held fully on the colour, inside `duration`.
        #[serde(default)]
        hold: f64,
    },
}

#[cfg(feature = "film")]
fn dip_len() -> f64 {
    1.0
}

#[cfg(feature = "authoring")]
fn whip_len() -> f64 {
    0.3
}
#[cfg(feature = "authoring")]
fn whip_distance() -> f32 {
    1.5
}

/// Subframes a whip's export blur uses at least.
#[cfg(feature = "authoring")]
pub const WHIP_BLUR_SAMPLES: u32 = 32;

/// The whip pan at timeline time `t`: the camera offset in frame heights
/// along the swing direction (positive while leaving the old shot,
/// negative while settling into the new one) and the direction in radians.
#[cfg(feature = "authoring")]
pub fn whip_at(shots: &[Shot], t: f64) -> Option<(f32, f32)> {
    let mut cut = 0.0;
    for s in shots {
        if let Some(ShotTransition::Whip {
            duration,
            angle,
            distance,
        }) = &s.transition
        {
            let half = duration.max(1e-3) * 0.5;
            if (t - cut).abs() < half {
                let k = ((t - cut) / half) as f32; // -1..1
                                                   // Accelerate out of the old shot, decelerate into the new.
                let off = if k < 0.0 {
                    (1.0 + k).powi(3)
                } else {
                    -(1.0 - k).powi(3)
                };
                return Some((off * distance, angle.to_radians()));
            }
        }
        cut += s.duration.max(0.0);
    }
    None
}

/// Motion blur for an exported frame at timeline time `t`: the shot's own
/// `motion_blur`, raised to a full-shutter blur during a whip. `None`
/// leaves it to the export settings.
#[cfg(feature = "authoring")]
pub fn motion_blur_at(shots: &[Shot], t: f64) -> Option<crate::MotionBlur> {
    let own = shot_at(shots, t).and_then(|(k, _)| shots[k].motion_blur);
    if whip_at(shots, t).is_some() {
        let mut mb = own.unwrap_or_default();
        mb.samples = mb.samples.max(WHIP_BLUR_SAMPLES);
        mb.shutter = 1.0;
        return Some(mb);
    }
    own
}

#[cfg(feature = "authoring")]
fn white() -> crate::Color {
    crate::Color::WHITE
}
#[cfg(feature = "authoring")]
fn black() -> crate::Color {
    crate::Color::BLACK
}
#[cfg(feature = "authoring")]
fn flash_len() -> f64 {
    0.25
}
#[cfg(feature = "authoring")]
fn wipe_len() -> f64 {
    0.5
}

/// The transition overlay at timeline time `t`: `(kind, amount, angle in
/// radians)` and its colour, where kind 1 is a uniform cover of `amount`
/// (flash, fade), 2 a wipe covering the first `amount` of the sweep and 3 a
/// wipe uncovering it.
#[cfg(feature = "authoring")]
pub fn transition_at(shots: &[Shot], t: f64) -> Option<([f32; 3], crate::Color)> {
    let mut cut = 0.0;
    for s in shots {
        if let Some(tr) = &s.transition {
            let (color, duration) = match tr {
                ShotTransition::Flash { color, duration }
                | ShotTransition::Fade { color, duration }
                | ShotTransition::Wipe {
                    color, duration, ..
                } => (*color, duration.max(1e-3)),
                #[cfg(feature = "film")]
                ShotTransition::Dip {
                    color, duration, ..
                } => (*color, duration.max(1e-3)),
                // Whips move the camera (`whip_at`), with no overlay;
                // dissolves blend two renders.
                #[cfg(feature = "film")]
                ShotTransition::Dissolve { .. } => {
                    cut += s.duration.max(0.0);
                    continue;
                }
                ShotTransition::Whip { .. } => {
                    cut += s.duration.max(0.0);
                    continue;
                }
            };
            let half = duration * 0.5;
            if (t - cut).abs() < half {
                let k = ((t - cut) / half) as f32; // -1..1
                let out = match tr {
                    ShotTransition::Flash { .. } => {
                        // Snap up just before the cut, ease out after it.
                        let a = if k < 0.0 { 1.0 + k } else { (1.0 - k).powi(2) };
                        [1.0, a, 0.0]
                    }
                    ShotTransition::Fade { .. } => [1.0, 1.0 - k.abs(), 0.0],
                    #[cfg(feature = "film")]
                    ShotTransition::Dip { hold, .. } => {
                        // Linear to the hold, then fully covered through it.
                        let h = (*hold / duration).clamp(0.0, 1.0) as f32;
                        let a = ((1.0 - k.abs()) / (1.0 - h).max(1e-3)).min(1.0);
                        [1.0, a * a * (3.0 - 2.0 * a), 0.0]
                    }
                    #[cfg(feature = "film")]
                    ShotTransition::Dissolve { .. } => [0.0; 3],
                    ShotTransition::Whip { .. } => [0.0; 3],
                    ShotTransition::Wipe { angle, .. } => {
                        let a = angle.to_radians();
                        if k < 0.0 {
                            [2.0, 1.0 + k, a]
                        } else {
                            [3.0, k, a]
                        }
                    }
                };
                return Some((out, color));
            }
        }
        cut += s.duration.max(0.0);
    }
    None
}

fn linear() -> Easing {
    Easing::Linear
}

/// Small tolerance so a cut authored at `frame / fps` lands on that frame
/// despite floating-point rounding.
pub const CUT_EPSILON: f64 = 1e-6;

/// Index of the shot playing at `t` and the time into it. After the last
/// shot ends, the last shot holds its final frame.
pub fn shot_at(shots: &[Shot], t: f64) -> Option<(usize, f64)> {
    let mut start = 0.0;
    for (i, s) in shots.iter().enumerate() {
        let end = start + s.duration.max(0.0);
        if t + CUT_EPSILON < end || i + 1 == shots.len() {
            return Some((i, (t - start).clamp(0.0, s.duration.max(0.0))));
        }
        start = end;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shots(d: &[f64]) -> Vec<Shot> {
        d.iter()
            .map(|d| Shot {
                name: None,
                duration: *d,
                camera: ShotCamera::default(),
                to: None,
                via: Vec::new(),
                easing: Easing::Linear,
                follow: None,
                camera_move: None,
                #[cfg(feature = "authoring")]
                transition: None,
                #[cfg(feature = "authoring")]
                motion_blur: None,
                #[cfg(feature = "stylise")]
                stylise: None,
                #[cfg(feature = "stylise")]
                rays: None,
                #[cfg(feature = "film")]
                nodes: Vec::new(),
                #[cfg(feature = "film")]
                remap: None,
                #[cfg(feature = "film")]
                post: None,
                #[cfg(feature = "film")]
                sequence: None,
            })
            .collect()
    }

    #[test]
    fn cuts_land_on_frame_boundaries() {
        // Cuts at frames 65 and 129 at 24 fps.
        let s = shots(&[65.0 / 24.0, 64.0 / 24.0, 1.0]);
        assert_eq!(shot_at(&s, 64.0 / 24.0).unwrap().0, 0);
        assert_eq!(shot_at(&s, 65.0 / 24.0).unwrap().0, 1);
        // Float drift from summing durations does not delay the cut.
        assert_eq!(shot_at(&s, 129.0 / 24.0).unwrap().0, 2);
        assert_eq!(shot_at(&s, 128.0 / 24.0).unwrap().0, 1);
        // Holds the last shot.
        let (i, u) = shot_at(&s, 100.0).unwrap();
        assert_eq!((i, u), (2, 1.0));
        assert!(shot_at(&[], 1.0).is_none());
    }

    #[test]
    fn focal_length_sets_fov() {
        let c = ShotCamera {
            focal_length: Some(24.0),
            fov: Some(10.0),
            ..ShotCamera::default()
        };
        // 24 mm on a 24 mm-tall sensor: 2 * atan(0.5) = 53.13 degrees.
        assert!((c.fov_deg().unwrap() - 53.130_1).abs() < 1e-3);
        let r = c.resolve(&Camera::default());
        assert_eq!(r.position, Camera::default().position);
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn whips_swing_out_and_in_and_blur_exports() {
        let mut list = shots(&[1.0, 1.0]);
        list[1].transition = Some(ShotTransition::Whip {
            duration: 0.4,
            angle: 90.0,
            distance: 2.0,
        });
        assert!(whip_at(&list, 0.5).is_none());
        let (out, a) = whip_at(&list, 0.9).unwrap();
        assert!(out > 0.0 && out < 2.0 && (a - std::f32::consts::FRAC_PI_2).abs() < 1e-6);
        let (inn, _) = whip_at(&list, 1.1).unwrap();
        assert!(inn < 0.0 && inn > -2.0);
        assert!(transition_at(&list, 1.0).is_none(), "no overlay for whips");
        let mb = motion_blur_at(&list, 1.0).unwrap();
        assert_eq!((mb.samples, mb.shutter), (WHIP_BLUR_SAMPLES, 1.0));
        assert!(motion_blur_at(&list, 0.5).is_none());
        list[0].motion_blur = Some(crate::MotionBlur {
            samples: 4,
            shutter: 0.5,
        });
        assert_eq!(motion_blur_at(&list, 0.5).unwrap().samples, 4);
    }
}
