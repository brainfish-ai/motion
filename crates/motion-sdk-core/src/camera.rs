//! Camera evaluation, including cinematic move presets.

use glam::{Mat4, Vec3};
use motion_sdk_spec::{Camera, CameraMove, CameraMovePreset};

pub use motion_sdk_spec::Projection;

/// The camera for one frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CameraState {
    pub position: Vec3,
    pub target: Vec3,
    pub up: Vec3,
    /// Vertical field of view in degrees.
    pub fov: f32,
    pub ortho_height: f32,
    pub near: f32,
    pub far: f32,
    pub projection: Projection,
}

impl CameraState {
    pub fn from_spec(c: &Camera) -> Self {
        Self {
            position: c.position.into(),
            target: c.target.into(),
            up: Vec3::Y,
            fov: c.fov,
            ortho_height: c.ortho_height,
            near: c.near,
            far: c.far,
            projection: c.projection,
        }
    }

    pub fn view(&self) -> Mat4 {
        // A target on the eye has no direction and would turn the whole view
        // into NaNs (a black frame); look down -Z like the renderer's culling.
        let Some(back) = (self.position - self.target).try_normalize() else {
            return glam::camera::rh::view::look_to_mat4(self.position, Vec3::NEG_Z, Vec3::Y);
        };
        let up = if back.cross(self.up).length_squared() < 1e-8 {
            Vec3::Z
        } else {
            self.up
        };
        glam::camera::rh::view::look_at_mat4(self.position, self.target, up)
    }

    /// The near plane the projection uses: `near`, pulled back behind an
    /// orthographic camera by the full 2D layer range.
    pub fn depth_near(&self) -> f32 {
        match self.projection {
            Projection::Perspective => self.near,
            Projection::Orthographic => self.near - 1000.0 * crate::eval::LAYER_DEPTH,
        }
    }

    /// Right-handed projection with a 0..1 depth range.
    pub fn projection(&self, aspect: f32) -> Mat4 {
        match self.projection {
            Projection::Perspective => glam::camera::rh::proj::directx::perspective(
                self.fov.to_radians(),
                aspect,
                self.near,
                self.far,
            ),
            Projection::Orthographic => {
                let h = self.ortho_height / 2.0;
                let w = h * aspect;
                // 2D `layer`s lift nodes toward the camera (up to 1000 x
                // LAYER_DEPTH); an orthographic view has no eye point, so keep
                // that whole range in front of the near plane instead of
                // clipping the top layers when the camera sits close.
                glam::camera::rh::proj::directx::orthographic(
                    -w,
                    w,
                    -h,
                    h,
                    self.depth_near(),
                    self.far,
                )
            }
        }
    }

    /// Adapt the vertical FOV so a scene framed for `design_aspect` stays
    /// fully visible ("contain") at `aspect`.
    pub fn contain_fov(&self, design_aspect: f32, aspect: f32) -> f32 {
        if aspect >= design_aspect {
            return self.fov;
        }
        let half = (self.fov.to_radians() / 2.0).tan() * design_aspect / aspect;
        (2.0 * half.atan()).to_degrees().min(150.0)
    }

    /// Apply the spec's camera move (if any) at time `t` seconds.
    pub fn apply_move(&mut self, cam: &Camera, timeline_duration: f64, seed: u64, t: f64) {
        if let Some(m) = &cam.camera_move {
            self.apply_preset(m, timeline_duration, seed, t);
        }
    }

    /// Apply a camera move preset at time `t` (`default_duration` when the
    /// move has none).
    pub fn apply_preset(&mut self, m: &CameraMove, default_duration: f64, seed: u64, t: f64) {
        let duration = m.duration.unwrap_or(default_duration).max(1e-6);
        let raw = ((t - m.start) / duration).clamp(0.0, 1.0) as f32;
        let k = m.easing.eval(raw);
        let a = m.amount;
        let offset = self.position - self.target;
        let dist = offset.length().max(1e-4);
        let dir = offset / dist;
        let yaw = |v: Vec3, deg: f32| glam::Quat::from_rotation_y(deg.to_radians()) * v;
        match m.preset {
            CameraMovePreset::Orbit => {
                let turns = a.round().max(1.0);
                self.position = self.target + yaw(offset, 360.0 * turns * k);
            }
            CameraMovePreset::Arc => {
                let swing = (k * std::f32::consts::TAU).sin() * 25.0 * a;
                self.position = self.target + yaw(offset, swing);
            }
            CameraMovePreset::DollyIn => {
                self.position = self.target + dir * dist * (1.0 - 0.35 * a * k).max(0.05);
            }
            CameraMovePreset::DollyOut => {
                self.position = self.target + dir * dist * (1.0 + 0.5 * a * k);
            }
            CameraMovePreset::CraneUp => {
                self.position.y += 2.0 * a * k;
            }
            CameraMovePreset::DollyZoom => {
                let d = dist * (1.0 - 0.4 * a * k).max(0.05);
                let half = (self.fov.to_radians() / 2.0).tan() * dist / d;
                self.fov = (2.0 * half.atan()).to_degrees().clamp(1.0, 170.0);
                self.position = self.target + dir * d;
            }
            CameraMovePreset::HandheldDrift => {
                let tt = t as f32;
                let ph = |i: u64| {
                    ((seed
                        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
                        .wrapping_add(i.wrapping_mul(0x632B_E59B_D9B4_E019)))
                        >> 40) as f32
                        / (1u64 << 24) as f32
                        * std::f32::consts::TAU
                };
                let n = |i: u64, f: f32| {
                    (tt * f + ph(i)).sin() * 0.6 + (tt * f * 2.13 + ph(i + 7)).sin() * 0.4
                };
                let amp = 0.04 * a * dist;
                self.position += Vec3::new(n(1, 0.7), n(2, 0.9), n(3, 0.5) * 0.5) * amp;
                self.target += Vec3::new(n(4, 0.6), n(5, 0.8), 0.0) * amp * 0.5;
            }
            CameraMovePreset::RevealSpin => {
                let inv = 1.0 - k;
                self.position =
                    self.target + yaw(dir * dist * (1.0 + 0.6 * a * inv), 180.0 * a * inv);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cam(json: &str) -> Camera {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn orbit_loops_seamlessly() {
        let c = cam(r#"{"position":[0,1,6],"move":{"preset":"orbit","easing":"linear"}}"#);
        let at = |t| {
            let mut s = CameraState::from_spec(&c);
            s.apply_move(&c, 4.0, 0, t);
            s.position
        };
        assert!((at(0.0) - at(4.0)).length() < 1e-4);
        assert!(
            (at(2.0) - Vec3::new(0.0, 1.0, -6.0)).length() < 1e-4,
            "{}",
            at(2.0)
        );
    }

    #[test]
    fn dolly_in_gets_closer_and_dolly_zoom_keeps_framing() {
        let c = cam(r#"{"position":[0,0,10],"move":{"preset":"dolly_in","duration":2}}"#);
        let mut s = CameraState::from_spec(&c);
        s.apply_move(&c, 5.0, 0, 2.0);
        assert!((s.position.z - 6.5).abs() < 1e-4);
        let c = cam(r#"{"position":[0,0,10],"fov":40,"move":{"preset":"dolly_zoom"}}"#);
        let mut s = CameraState::from_spec(&c);
        s.apply_move(&c, 1.0, 0, 1.0);
        let frame = |fov: f32, d: f32| (fov.to_radians() / 2.0).tan() * d;
        assert!((frame(s.fov, s.position.z) - frame(40.0, 10.0)).abs() < 1e-3);
    }

    #[test]
    fn handheld_is_deterministic_per_seed() {
        let c = cam(r#"{"move":{"preset":"handheld_drift"}}"#);
        let at = |seed, t| {
            let mut s = CameraState::from_spec(&c);
            s.apply_move(&c, 5.0, seed, t);
            s.position
        };
        assert_eq!(at(1, 1.3), at(1, 1.3));
        assert_ne!(at(1, 1.3), at(2, 1.3));
    }

    #[test]
    fn target_on_the_eye_still_gives_a_finite_view() {
        // A walk whose eye passes through a fixed look-at point lands exactly
        // on it at one frame; that frame used to render black.
        let mut s = CameraState::from_spec(&Camera::default());
        s.position = Vec3::new(0.0, 20.2, -66.5);
        s.target = s.position;
        let v = s.view();
        assert!(v.is_finite(), "{v}");
        let ahead = v.transform_point3(s.position + Vec3::NEG_Z);
        assert!((ahead - Vec3::NEG_Z).length() < 1e-5, "{ahead}");
        // Any other target keeps the usual look-at.
        s.target = s.position + Vec3::new(0.0, 0.0, -1e-3);
        assert!(s.view().is_finite());
    }

    #[test]
    fn contain_widens_fov_for_portrait() {
        let s = CameraState::from_spec(&Camera::default());
        assert_eq!(s.contain_fov(16.0 / 9.0, 2.0), s.fov);
        assert!(s.contain_fov(16.0 / 9.0, 9.0 / 16.0) > s.fov);
    }
}
