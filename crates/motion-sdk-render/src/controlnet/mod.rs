// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

//! Synchronized ControlNet 4-pass previz (studio clay, adaptive depth,
//! camera-space normal, and OpenPose skeleton) plus contact-sheet grid
//! composition.

pub(crate) mod pass;
pub mod pose;

use crate::image::Image;
use glam::{Mat4, Vec3, Vec4};

pub use pose::{
    compose_grid, compose_quad, hip_spread_from_mesh, overlay_pose, project_keypoints,
    render_pose_frame, stroke_radii, ActorPose, FaceFrame, GUTTER_RGBA, KP_NAMES, POSE_EDGES,
};

/// Which ControlNet view to display on an interactive surface (browser canvas).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ControlNetView {
    /// Normal PBR/stylised renderer output.
    #[default]
    Off,
    /// Synchronized 2×2 quad (Clay / Depth / Normal / OpenPose).
    Quad,
    /// Sculpted studio clay pass only.
    Clay,
    /// Adaptive ControlNet inverse linear depth pass only.
    Depth,
    /// Camera-space surface normal pass only.
    Normal,
    /// OpenPose COCO-18 skeleton pass only.
    Pose,
}

impl ControlNetView {
    /// Parse a CLI / JS string (`"off"`, `"quad"`, `"clay"`, `"depth"`, `"normal"`, `"pose"`).
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "off" | "none" | "pbr" => Some(Self::Off),
            "quad" | "2x2" | "all" => Some(Self::Quad),
            "clay" => Some(Self::Clay),
            "depth" => Some(Self::Depth),
            "normal" | "normals" => Some(Self::Normal),
            "pose" | "openpose" | "skeleton" => Some(Self::Pose),
            _ => None,
        }
    }
}

/// Studio cyclorama and clay lighting mood (ported from misen's studio presets).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ClayMood {
    #[default]
    Studio,
    Void,
    Rembrandt,
    Noir,
    Overhead,
}

impl ClayMood {
    /// Parse a CLI / JS string (`"studio"`, `"void"`, `"rembrandt"`, `"noir"`, `"overhead"`).
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "studio" => Some(Self::Studio),
            "void" => Some(Self::Void),
            "rembrandt" => Some(Self::Rembrandt),
            "noir" => Some(Self::Noir),
            "overhead" => Some(Self::Overhead),
            _ => None,
        }
    }
}

/// How the depth pass allocates its 0..1 range.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum DepthMode {
    /// Conditioning matte: humanoid actors get the bright upper band, fitted
    /// to their own near/far extent, and the set (floor, walls, props)
    /// recedes in a darker lower band so feet never merge into the floor.
    #[default]
    Matte,
    /// One inverse linear ramp over the whole visible scene, ordered purely
    /// by camera distance (geometrically faithful).
    Raw,
}

impl DepthMode {
    /// Parse a CLI / JS string (`"matte"`, `"actor"`, `"raw"`, `"geometric"`).
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "matte" | "actor" | "actors" => Some(Self::Matte),
            "raw" | "geometric" | "linear" => Some(Self::Raw),
            _ => None,
        }
    }
}

/// Options controlling ControlNet 4-pass rendering.
#[derive(Debug, Clone, Copy)]
pub struct ControlNetOptions {
    pub mood: ClayMood,
    /// Dark studio border between quad panels in pixels (default: 4).
    pub gutter: u32,
    /// Depth range allocation (default: actor-prioritized matte).
    pub depth_mode: DepthMode,
    /// Optional manual near depth distance in camera view space (auto-fit
    /// when `None`): the actor band in `Matte`, the whole ramp in `Raw`.
    pub depth_near: Option<f32>,
    /// Optional manual depth range span in camera view space (auto-fit when `None`).
    pub depth_span: Option<f32>,
}

impl Default for ControlNetOptions {
    fn default() -> Self {
        Self {
            mood: ClayMood::Studio,
            gutter: 4,
            depth_mode: DepthMode::Matte,
            depth_near: None,
            depth_span: None,
        }
    }
}

/// Projected COCO-18 keypoints (pixel coordinates) of one actor.
pub type Keypoints2d = [Option<glam::Vec2>; pose::KP_COUNT];

/// The four synchronized ControlNet passes rendered from one camera + pose state.
#[derive(Debug, Clone)]
pub struct ControlNetFrame {
    pub clay: Image,
    pub depth: Image,
    pub normal: Image,
    pub pose: Image,
    /// Projected COCO-18 keypoints per actor, in the pose pass's pixels.
    pub keypoints: Vec<Keypoints2d>,
}

impl ControlNetFrame {
    /// Compose all four passes into a synchronized 2×2 quad image
    /// (TL clay, TR depth, BL normal, BR OpenPose).
    pub fn quad(&self, gutter: u32) -> Image {
        compose_quad(&self.clay, &self.depth, &self.normal, &self.pose, gutter)
    }

    /// Registration diagnostic: the OpenPose skeleton over a dimmed clay pass,
    /// with every keypoint ringed so its landing spot on the mesh is visible.
    pub fn pose_overlay(&self) -> Image {
        pose::overlay_pose(&self.clay, &self.pose, &self.keypoints)
    }
}

/// Camera-space depth ranges for the depth pass.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DepthBounds {
    /// Near distance and span of the humanoid actors (the bright matte band).
    pub actor_near: f32,
    pub actor_span: f32,
    /// Near distance and span of the whole visible set (the dark matte band,
    /// and the single ramp in [`DepthMode::Raw`]).
    pub scene_near: f32,
    pub scene_span: f32,
}

/// Fit [`DepthBounds`] to the actors' joints in (or just outside) the frame
/// of `view`/`proj`, padded by body thickness, and to the set's bounding
/// spheres `(center, radius)`.
pub fn auto_depth_bounds(
    view: Mat4,
    proj: Mat4,
    set: &[(Vec3, f32)],
    actors: &[ActorPose],
    cam_pos: Vec3,
    cam_target: Vec3,
) -> DepthBounds {
    const BODY_PAD: f32 = 0.2;
    const MIN_ACTOR_SPAN: f32 = 0.45;
    // Joints this far past the frame edge (in NDC) still shape the band, so
    // limbs reaching in from off-screen keep their depth.
    const FRAME_MARGIN: f32 = 1.3;
    let vz = |p: Vec3| -(view * Vec4::new(p.x, p.y, p.z, 1.0)).z;
    let view_proj = proj * view;
    let in_frame = |p: Vec3| {
        let c = view_proj * Vec4::new(p.x, p.y, p.z, 1.0);
        c.w > 0.05 && c.x.abs() <= FRAME_MARGIN * c.w && c.y.abs() <= FRAME_MARGIN * c.w
    };

    let joints = || actors.iter().flat_map(|a| a.joints.iter().flatten());
    let framed: Vec<Vec3> = joints().copied().filter(|p| in_frame(*p)).collect();
    let fit: Vec<Vec3> = if framed.is_empty() {
        joints().copied().collect()
    } else {
        framed
    };
    let mut a_min = f32::INFINITY;
    let mut a_max = f32::NEG_INFINITY;
    for p in fit {
        let z = vz(p);
        if z > 0.05 {
            a_min = a_min.min(z);
            a_max = a_max.max(z);
        }
    }
    let focus = (cam_target - cam_pos).length().max(1.0);
    if !a_min.is_finite() {
        a_min = focus - 0.5;
        a_max = focus + 0.5;
    }
    let mut actor_near = (a_min - BODY_PAD).max(0.05);
    let mut actor_far = a_max + BODY_PAD;
    if actor_far - actor_near < MIN_ACTOR_SPAN {
        let grow = (MIN_ACTOR_SPAN - (actor_far - actor_near)) * 0.5;
        actor_near = (actor_near - grow).max(0.05);
        actor_far = actor_near + MIN_ACTOR_SPAN;
    }

    // The set recedes from just in front of the camera to well behind the
    // actors; huge ground planes only count up to a few metres past them.
    let mut set_far = actor_far + (actor_far - actor_near).max(3.0);
    for &(center, radius) in set {
        let z = vz(center);
        if radius < 12.0 && z - radius < actor_far + 25.0 {
            set_far = set_far.max(z + radius.min(6.0));
        }
    }
    let scene_near = (actor_near * 0.3).max(0.1);
    let set_far = set_far.min(actor_far + 25.0);

    DepthBounds {
        actor_near,
        actor_span: actor_far - actor_near,
        scene_near,
        scene_span: (set_far - scene_near).max(1.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mocap::HumanoidBone;

    fn actor_at(x: f32, z: f32) -> ActorPose {
        let mut a = ActorPose::default();
        for (b, y) in [
            (HumanoidBone::Pelvis, 0.95),
            (HumanoidBone::Chest, 1.32),
            (HumanoidBone::Neck, 1.48),
            (HumanoidBone::Head, 1.62),
            (HumanoidBone::LFoot, 0.05),
            (HumanoidBone::RFoot, 0.05),
        ] {
            a.joints[b as usize] = Some(Vec3::new(x, y, z));
        }
        a
    }

    fn camera(pos: Vec3, target: Vec3, fov_deg: f32) -> (Mat4, Mat4) {
        (
            glam::camera::rh::view::look_at_mat4(pos, target, Vec3::Y),
            glam::camera::rh::proj::directx::perspective(
                fov_deg.to_radians(),
                16.0 / 9.0,
                0.1,
                100.0,
            ),
        )
    }

    #[test]
    fn depth_band_fits_only_framed_actors() {
        let near_actor = actor_at(0.0, 0.0);
        let far_actor = actor_at(-3.0, -6.0);
        let (pos, target) = (Vec3::new(0.0, 1.62, 1.2), Vec3::new(0.0, 1.62, 0.0));
        let (view, proj) = camera(pos, target, 14.0);
        let both = [near_actor.clone(), far_actor];
        let close = auto_depth_bounds(view, proj, &[], &both, pos, target);
        let alone = auto_depth_bounds(view, proj, &[], &[near_actor], pos, target);
        assert_eq!(close, alone, "an off-screen actor must not widen the band");
        assert!(close.actor_span < 0.5, "close-up band {close:?}");
    }

    #[test]
    fn depth_band_keeps_a_minimum_span_and_falls_back_off_screen() {
        let a = actor_at(0.0, 0.0);
        let (pos, target) = (Vec3::new(0.0, 1.0, 4.0), Vec3::new(0.0, 1.0, 0.0));
        let (view, proj) = camera(pos, target, 40.0);
        let b = auto_depth_bounds(view, proj, &[], std::slice::from_ref(&a), pos, target);
        assert!(b.actor_span >= 0.45 - 1e-5);
        assert!(b.actor_near < 4.0 && b.actor_near + b.actor_span > 4.0);
        assert!(b.scene_near < b.actor_near && b.scene_span > b.actor_span);

        let away = Vec3::new(0.0, 1.0, 8.0);
        let (view, proj) = camera(pos, away, 40.0);
        let b = auto_depth_bounds(view, proj, &[], &[a], pos, away);
        assert!(b.actor_span.is_finite() && b.actor_span >= 0.45 - 1e-5);
    }
}
