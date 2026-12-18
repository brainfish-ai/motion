//! Face regions as soft masks, placed from six facial landmarks.
//!
//! The landmarks define a face frame: origin between the eyes, `x` toward
//! the subject's left eye, `y` up, `z` out of the face, measured in
//! inter-ocular distances. Each region is a soft ellipse or capsule in that
//! frame's `x`/`y` plane, gated to the front of the head, so the same table
//! fits any head whose landmarks are known.

use std::collections::BTreeMap;

use glam::DVec3;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::smoothstep;

/// A named face region.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum Region {
    Lips,
    /// Skin around the lips (pucker lines).
    Perioral,
    Nose,
    /// Forehead centre, glabella and nose: the oily zone.
    TZone,
    Forehead,
    /// Between the brows (frown lines).
    Glabella,
    /// Sides of the nose bridge (sneer lines).
    BunnyLines,
    CrowsFeetLeft,
    CrowsFeetRight,
    UnderEyeLeft,
    UnderEyeRight,
    CheekLeft,
    CheekRight,
    NasolabialLeft,
    NasolabialRight,
    MarionetteLeft,
    MarionetteRight,
    Chin,
    EarLeft,
    EarRight,
    Scalp,
    Neck,
}

impl Region {
    pub const ALL: [Region; 22] = [
        Region::Lips,
        Region::Perioral,
        Region::Nose,
        Region::TZone,
        Region::Forehead,
        Region::Glabella,
        Region::BunnyLines,
        Region::CrowsFeetLeft,
        Region::CrowsFeetRight,
        Region::UnderEyeLeft,
        Region::UnderEyeRight,
        Region::CheekLeft,
        Region::CheekRight,
        Region::NasolabialLeft,
        Region::NasolabialRight,
        Region::MarionetteLeft,
        Region::MarionetteRight,
        Region::Chin,
        Region::EarLeft,
        Region::EarRight,
        Region::Scalp,
        Region::Neck,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Region::Lips => "lips",
            Region::Perioral => "perioral",
            Region::Nose => "nose",
            Region::TZone => "t_zone",
            Region::Forehead => "forehead",
            Region::Glabella => "glabella",
            Region::BunnyLines => "bunny_lines",
            Region::CrowsFeetLeft => "crows_feet_left",
            Region::CrowsFeetRight => "crows_feet_right",
            Region::UnderEyeLeft => "under_eye_left",
            Region::UnderEyeRight => "under_eye_right",
            Region::CheekLeft => "cheek_left",
            Region::CheekRight => "cheek_right",
            Region::NasolabialLeft => "nasolabial_left",
            Region::NasolabialRight => "nasolabial_right",
            Region::MarionetteLeft => "marionette_left",
            Region::MarionetteRight => "marionette_right",
            Region::Chin => "chin",
            Region::EarLeft => "ear_left",
            Region::EarRight => "ear_right",
            Region::Scalp => "scalp",
            Region::Neck => "neck",
        }
    }

    pub fn from_name(s: &str) -> Option<Region> {
        Region::ALL.into_iter().find(|r| r.name() == s)
    }

    fn index(self) -> usize {
        Region::ALL.iter().position(|r| *r == self).unwrap_or(0)
    }
}

/// The landmarks the face frame needs, in model space.
pub const REQUIRED_LANDMARKS: [&str; 6] = [
    "eye_left",
    "eye_right",
    "nose_tip",
    "mouth_left",
    "mouth_right",
    "chin",
];

/// Landmarks that refine regions when present (estimated otherwise).
pub const OPTIONAL_LANDMARKS: [&str; 2] = ["ear_left", "ear_right"];

/// The face frame and the landmark-derived proportions regions are placed by.
#[derive(Debug, Clone, Copy)]
pub struct FaceFrame {
    pub origin: DVec3,
    pub x: DVec3,
    pub y: DVec3,
    pub z: DVec3,
    /// Inter-ocular distance in model units.
    pub iod: f64,
    /// Mouth centre, nose tip, chin and ears in frame units.
    mouth: DVec3,
    mouth_half: f64,
    nose: DVec3,
    chin: DVec3,
    ears: [DVec3; 2],
}

impl FaceFrame {
    /// Build the frame from model-space landmarks (`REQUIRED_LANDMARKS`
    /// must be present; ears are optional).
    pub fn new(lm: &BTreeMap<String, [f64; 3]>) -> Option<FaceFrame> {
        let get = |k: &str| lm.get(k).map(|p| DVec3::from_array(*p));
        let el = get("eye_left")?;
        let er = get("eye_right")?;
        let ml = get("mouth_left")?;
        let mr = get("mouth_right")?;
        let nose = get("nose_tip")?;
        let chin = get("chin")?;
        let origin = (el + er) * 0.5;
        let iod = (el - er).length();
        if iod < 1e-9 {
            return None;
        }
        let x = (el - er) / iod;
        let mouth_c = (ml + mr) * 0.5;
        let down = mouth_c - origin;
        let y = -(down - x * down.dot(x)).try_normalize()?;
        let z = x.cross(y);
        let mut f = FaceFrame {
            origin,
            x,
            y,
            z,
            iod,
            mouth: DVec3::ZERO,
            mouth_half: 0.0,
            nose: DVec3::ZERO,
            chin: DVec3::ZERO,
            ears: [DVec3::ZERO; 2],
        };
        f.mouth = f.local(mouth_c);
        f.mouth_half = (ml - mr).length() * 0.5 / iod;
        f.nose = f.local(nose);
        f.chin = f.local(chin);
        let ear = |k: &str, sx: f64| {
            get(k)
                .map(|p| f.local(p))
                .unwrap_or(DVec3::new(sx * 1.2, f.nose.y * 0.4, -1.25))
        };
        f.ears = [ear("ear_left", 1.0), ear("ear_right", -1.0)];
        Some(f)
    }

    /// A model-space point in frame units.
    pub fn local(&self, p: DVec3) -> DVec3 {
        let d = (p - self.origin) / self.iod;
        DVec3::new(d.dot(self.x), d.dot(self.y), d.dot(self.z))
    }

    /// A model-space direction in the frame's axes.
    pub fn local_dir(&self, n: DVec3) -> DVec3 {
        DVec3::new(n.dot(self.x), n.dot(self.y), n.dot(self.z))
    }

    /// How much a point belongs to the subject's left side (1) versus the
    /// right (0), crossfading over the midline.
    pub fn left(&self, p: DVec3) -> f64 {
        smoothstep(-0.08, 0.08, self.local(p).x)
    }

    /// Soft membership of a surface point (model-space position and normal)
    /// in every region, indexed like [`Region::ALL`].
    pub fn masks(&self, p: DVec3, n: DVec3) -> RegionMasks {
        let q = self.local(p);
        let nz = self.local_dir(n).z;
        // Front of the face: ahead of the ears and facing forward.
        let front = smoothstep(-1.0, -0.7, q.z) * smoothstep(-0.3, 0.1, nz);
        // Temples and cheeks curve away; accept more sideways normals.
        let side_front = smoothstep(-1.1, -0.8, q.z) * smoothstep(-0.6, -0.2, nz);
        let ell = |cx: f64, cy: f64, rx: f64, ry: f64| {
            let (ex, ey) = ((q.x - cx) / rx, (q.y - cy) / ry);
            let d = (ex * ex + ey * ey).sqrt();
            1.0 - smoothstep(0.55, 1.0, d)
        };
        let capsule = |a: [f64; 2], b: [f64; 2], r: f64| {
            let (ax, ay, bx, by) = (a[0], a[1], b[0], b[1]);
            let (dx, dy) = (bx - ax, by - ay);
            let len2 = (dx * dx + dy * dy).max(1e-12);
            let t = (((q.x - ax) * dx + (q.y - ay) * dy) / len2).clamp(0.0, 1.0);
            let (ex, ey) = (q.x - (ax + t * dx), q.y - (ay + t * dy));
            1.0 - smoothstep(0.5 * r, r, (ex * ex + ey * ey).sqrt())
        };
        let (m, mw, nose, chin) = (self.mouth, self.mouth_half, self.nose, self.chin);
        let lip_ry = (0.42 * mw).max(0.12);
        let lips = ell(m.x, m.y, mw * 1.12, lip_ry) * front;
        let perioral = (ell(m.x, m.y, mw * 1.7, lip_ry * 2.6) * front - lips).max(0.0);
        let nose_m = capsule([0.0, -0.05], [nose.x, nose.y - 0.05], 0.3) * front;
        let forehead = {
            let band = smoothstep(0.32, 0.45, q.y) * (1.0 - smoothstep(1.25, 1.45, q.y));
            band * (1.0 - smoothstep(0.85, 1.1, q.x.abs())) * front
        };
        let glabella = ell(0.0, 0.2, 0.2, 0.24) * front;
        let bunny = (ell(0.2, -0.22, 0.13, 0.16).max(ell(-0.2, -0.22, 0.13, 0.16))) * front;
        let t_zone = (forehead * (1.0 - smoothstep(0.3, 0.5, q.x.abs())))
            .max(glabella)
            .max(nose_m);
        let sided = |sx: f64| {
            let crows = ell(sx * 0.93, -0.02, 0.21, 0.3) * side_front;
            let under = ell(sx * 0.5, -0.28, 0.3, 0.15) * front;
            let cheek = ell(sx * 0.8, -0.62, 0.4, 0.4) * side_front;
            let naso = capsule(
                [sx * 0.33, nose.y + 0.05],
                [sx * (mw + 0.12), m.y - 0.12],
                0.12,
            ) * front;
            let mario = capsule(
                [sx * (mw + 0.05), m.y - 0.08],
                [sx * (mw - 0.02), m.y - 0.55],
                0.1,
            ) * front;
            [crows, under, cheek, naso, mario]
        };
        let [crows_l, under_l, cheek_l, naso_l, mario_l] = sided(1.0);
        let [crows_r, under_r, cheek_r, naso_r, mario_r] = sided(-1.0);
        let chin_m = ell(chin.x, chin.y + 0.25, 0.55, 0.32) * front;
        let ear = |e: DVec3| 1.0 - smoothstep(0.25, 0.45, (q - e).length());
        let scalp =
            smoothstep(1.35, 1.6, q.y).max(smoothstep(-1.2, -1.5, q.z) * smoothstep(0.0, 0.3, q.y));
        let neck = smoothstep(chin.y - 0.05, chin.y - 0.35, q.y);
        let mut v = [0.0f32; 22];
        let mut set = |r: Region, x: f64| v[r.index()] = x.clamp(0.0, 1.0) as f32;
        set(Region::Lips, lips);
        set(Region::Perioral, perioral);
        set(Region::Nose, nose_m);
        set(Region::TZone, t_zone);
        set(Region::Forehead, forehead);
        set(Region::Glabella, glabella);
        set(Region::BunnyLines, bunny);
        set(Region::CrowsFeetLeft, crows_l);
        set(Region::CrowsFeetRight, crows_r);
        set(Region::UnderEyeLeft, under_l);
        set(Region::UnderEyeRight, under_r);
        set(Region::CheekLeft, cheek_l);
        set(Region::CheekRight, cheek_r);
        set(Region::NasolabialLeft, naso_l);
        set(Region::NasolabialRight, naso_r);
        set(Region::MarionetteLeft, mario_l);
        set(Region::MarionetteRight, mario_r);
        set(Region::Chin, chin_m);
        set(Region::EarLeft, ear(self.ears[0]));
        set(Region::EarRight, ear(self.ears[1]));
        set(Region::Scalp, scalp);
        set(Region::Neck, neck);
        RegionMasks(v)
    }
}

/// Soft membership in each region, indexed like [`Region::ALL`].
#[derive(Debug, Clone, Copy)]
pub struct RegionMasks(pub [f32; 22]);

impl RegionMasks {
    pub fn get(&self, r: Region) -> f32 {
        self.0[r.index()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame() -> FaceFrame {
        let lm: BTreeMap<String, [f64; 3]> = [
            ("eye_left", [0.032, 0.0, 0.08]),
            ("eye_right", [-0.032, 0.0, 0.08]),
            ("nose_tip", [0.0, -0.045, 0.115]),
            ("mouth_left", [0.024, -0.075, 0.09]),
            ("mouth_right", [-0.024, -0.075, 0.09]),
            ("chin", [0.0, -0.12, 0.085]),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
        FaceFrame::new(&lm).unwrap()
    }

    #[test]
    fn frame_axes_follow_the_landmarks() {
        let f = frame();
        assert!((f.x - DVec3::X).length() < 1e-9);
        // The mouth sits ahead of the eyes, so "up" leans back a little.
        assert!(f.y.dot(DVec3::Y) > 0.98 && f.z.dot(DVec3::Z) > 0.98);
        assert!(f.x.dot(f.y).abs() < 1e-12 && f.y.dot(f.z).abs() < 1e-12);
        assert!((f.x.cross(f.y) - f.z).length() < 1e-12);
        assert!((f.iod - 0.064).abs() < 1e-12);
    }

    #[test]
    fn regions_land_where_they_belong() {
        let f = frame();
        let fwd = DVec3::Z;
        let lips = f.masks(DVec3::new(0.0, -0.075, 0.09), fwd);
        assert!(lips.get(Region::Lips) > 0.99);
        assert!(lips.get(Region::Forehead) < 0.01);
        let crow = f.masks(DVec3::new(0.06, 0.0, 0.06), DVec3::new(0.6, 0.0, 0.8));
        assert!(crow.get(Region::CrowsFeetLeft) > 0.9);
        assert!(crow.get(Region::CrowsFeetRight) < 0.01);
        let brow = f.masks(DVec3::new(0.0, 0.05, 0.09), fwd);
        assert!(brow.get(Region::Forehead) > 0.9 && brow.get(Region::TZone) > 0.9);
        // The back of the head is in no front region.
        let back = f.masks(DVec3::new(0.0, 0.0, -0.1), -fwd);
        assert!(back.get(Region::Forehead) < 1e-6 && back.get(Region::Lips) < 1e-6);
    }
}
