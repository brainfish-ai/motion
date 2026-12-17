// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

//! Synchronized ControlNet 4-pass previz (studio clay, adaptive depth,
//! camera-space normal, and OpenPose skeleton) plus contact-sheet grid
//! composition.

pub(crate) mod pass;
pub mod pose;

use crate::image::Image;
use glam::{Mat4, Vec3, Vec4};

pub use pose::{compose_grid, compose_quad, render_pose_frame, ActorPose, GUTTER_RGBA, POSE_EDGES};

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

/// Options controlling ControlNet 4-pass rendering.
#[derive(Debug, Clone, Copy)]
pub struct ControlNetOptions {
    pub mood: ClayMood,
    /// Dark studio border between quad panels in pixels (default: 4).
    pub gutter: u32,
    /// Optional manual near depth distance in camera view space (auto-fit when `None`).
    pub depth_near: Option<f32>,
    /// Optional manual depth range span in camera view space (auto-fit when `None`).
    pub depth_span: Option<f32>,
}

impl Default for ControlNetOptions {
    fn default() -> Self {
        Self {
            mood: ClayMood::Studio,
            gutter: 4,
            depth_near: None,
            depth_span: None,
        }
    }
}

/// The four synchronized ControlNet passes rendered from one camera + pose state.
#[derive(Debug, Clone)]
pub struct ControlNetFrame {
    pub clay: Image,
    pub depth: Image,
    pub normal: Image,
    pub pose: Image,
}

impl ControlNetFrame {
    /// Compose all four passes into a synchronized 2×2 quad image
    /// (TL clay, TR depth, BL normal, BR OpenPose).
    pub fn quad(&self, gutter: u32) -> Image {
        compose_quad(&self.clay, &self.depth, &self.normal, &self.pose, gutter)
    }
}

/// Estimate adaptive `(depth_near, depth_span)` in camera view space from
/// visible scene bounds `(center, radius)` and actor joint positions so the
/// subject spans rich 0..1 ControlNet depth contrast automatically.
pub fn auto_depth_bounds(
    view: Mat4,
    spheres: &[(Vec3, f32)],
    actors: &[ActorPose],
    cam_pos: Vec3,
    cam_target: Vec3,
) -> (f32, f32) {
    let mut z_min = f32::INFINITY;
    let mut z_max = f32::NEG_INFINITY;

    // Prefer tight bounds around humanoid actors when present so wide ground
    // planes don't compress the character's depth contrast.
    for actor in actors {
        for p in actor.joints.iter().flatten() {
            let vz = -(view * Vec4::new(p.x, p.y, p.z, 1.0)).z;
            if vz > 0.1 {
                z_min = z_min.min(vz - 0.35);
                z_max = z_max.max(vz + 0.35);
            }
        }
    }

    // Blend in nearby scene geometry (ignoring huge horizon floors > 12m radius).
    for &(center, radius) in spheres {
        let vz = -(view * Vec4::new(center.x, center.y, center.z, 1.0)).z;
        let r = radius.min(4.0);
        if vz + r > 0.1 && radius < 12.0 {
            z_min = z_min.min((vz - r).max(0.1));
            z_max = z_max.max(vz + r);
        }
    }

    if !z_min.is_finite() || !z_max.is_finite() || z_max <= z_min + 0.1 {
        let dist = (cam_target - cam_pos).length().max(1.5);
        return ((dist * 0.45).max(0.2), (dist * 1.35).max(2.0));
    }

    let pad = ((z_max - z_min) * 0.12).max(0.35);
    let near = (z_min - pad).max(0.15);
    let span = ((z_max + pad) - near).max(1.2);
    (near, span)
}
