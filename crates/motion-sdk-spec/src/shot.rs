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
}
