// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

//! OpenPose 18-keypoint skeleton projection/rasterizer and contact-sheet / 2×2
//! quad grid composition.

use crate::image::Image;
use crate::mocap::HumanoidBone;
use glam::{Mat4, Quat, Vec2, Vec3, Vec4};

/// One humanoid actor's posed world-space joint positions for OpenPose
/// skeleton projection.
#[derive(Debug, Clone)]
pub struct ActorPose {
    /// World positions for each [`HumanoidBone`].
    pub joints: [Option<Vec3>; HumanoidBone::COUNT],
    /// Optional world orientation of the `Head` joint (used to place OpenPose
    /// Nose / Eye / Ear keypoints anatomically).
    pub head_rot: Option<Quat>,
    /// Character forward unit vector in world space (fallback when `head_rot`
    /// is unavailable).
    pub forward: Vec3,
    /// Character up unit vector in world space.
    pub up: Vec3,
}

impl Default for ActorPose {
    fn default() -> Self {
        Self {
            joints: [None; HumanoidBone::COUNT],
            head_rot: None,
            forward: Vec3::Z,
            up: Vec3::Y,
        }
    }
}

/// COCO-18 / OpenPose standard keypoint indices.
const KP_NOSE: usize = 0;
const KP_NECK: usize = 1;
const KP_R_SHOULDER: usize = 2;
const KP_R_ELBOW: usize = 3;
const KP_R_WRIST: usize = 4;
const KP_L_SHOULDER: usize = 5;
const KP_L_ELBOW: usize = 6;
const KP_L_WRIST: usize = 7;
const KP_R_HIP: usize = 8;
const KP_R_KNEE: usize = 9;
const KP_R_ANKLE: usize = 10;
const KP_L_HIP: usize = 11;
const KP_L_KNEE: usize = 12;
const KP_L_ANKLE: usize = 13;
const KP_R_EYE: usize = 14;
const KP_L_EYE: usize = 15;
const KP_R_EAR: usize = 16;
const KP_L_EAR: usize = 17;
const KP_COUNT: usize = 18;

/// Standard OpenPose COCO-18 limb edges `(from, to, [r, g, b])`.
pub const POSE_EDGES: [(usize, usize, [u8; 3]); 17] = [
    (KP_NECK, KP_R_SHOULDER, [255, 0, 0]),
    (KP_NECK, KP_L_SHOULDER, [255, 85, 0]),
    (KP_R_SHOULDER, KP_R_ELBOW, [255, 170, 0]),
    (KP_R_ELBOW, KP_R_WRIST, [255, 255, 0]),
    (KP_L_SHOULDER, KP_L_ELBOW, [170, 255, 0]),
    (KP_L_ELBOW, KP_L_WRIST, [85, 255, 0]),
    (KP_NECK, KP_R_HIP, [0, 255, 0]),
    (KP_R_HIP, KP_R_KNEE, [0, 255, 85]),
    (KP_R_KNEE, KP_R_ANKLE, [0, 255, 170]),
    (KP_NECK, KP_L_HIP, [0, 255, 255]),
    (KP_L_HIP, KP_L_KNEE, [0, 170, 255]),
    (KP_L_KNEE, KP_L_ANKLE, [0, 85, 255]),
    (KP_NECK, KP_NOSE, [0, 0, 255]),
    (KP_NOSE, KP_R_EYE, [85, 0, 255]),
    (KP_R_EYE, KP_R_EAR, [170, 0, 255]),
    (KP_NOSE, KP_L_EYE, [255, 0, 255]),
    (KP_L_EYE, KP_L_EAR, [255, 0, 170]),
];

/// Standard OpenPose keypoint disc colors.
const KP_COLORS: [[u8; 3]; KP_COUNT] = [
    [255, 0, 0],   // Nose
    [255, 85, 0],  // Neck
    [255, 170, 0], // RShoulder
    [255, 255, 0], // RElbow
    [170, 255, 0], // RWrist
    [85, 255, 0],  // LShoulder
    [0, 255, 0],   // LElbow
    [0, 255, 85],  // LWrist
    [0, 255, 170], // RHip
    [0, 255, 255], // RKnee
    [0, 170, 255], // RAnkle
    [0, 85, 255],  // LHip
    [0, 0, 255],   // LKnee
    [85, 0, 255],  // LAnkle
    [170, 0, 255], // REye
    [255, 0, 255], // LEye
    [255, 0, 170], // REar
    [255, 0, 85],  // LEar
];

/// Build the 18 OpenPose 3D world keypoints from a humanoid [`ActorPose`].
fn extract_openpose_keypoints(actor: &ActorPose) -> [Option<Vec3>; KP_COUNT] {
    let g = |b: HumanoidBone| actor.joints[b as usize];
    let mut kp = [None; KP_COUNT];

    let r_sh = g(HumanoidBone::RUpperArm).or_else(|| g(HumanoidBone::RShoulder));
    let l_sh = g(HumanoidBone::LUpperArm).or_else(|| g(HumanoidBone::LShoulder));
    let r_hip = g(HumanoidBone::RThigh);
    let l_hip = g(HumanoidBone::LThigh);

    // Neck sits at the midpoint between shoulders (or the Neck bone when shoulders are absent).
    let neck = match (l_sh, r_sh) {
        (Some(l), Some(r)) => Some((l + r) * 0.5),
        _ => g(HumanoidBone::Neck).or_else(|| g(HumanoidBone::Chest)),
    };

    kp[KP_NECK] = neck;
    kp[KP_R_SHOULDER] = r_sh;
    kp[KP_R_ELBOW] = g(HumanoidBone::RForearm);
    kp[KP_R_WRIST] = g(HumanoidBone::RHand);
    kp[KP_L_SHOULDER] = l_sh;
    kp[KP_L_ELBOW] = g(HumanoidBone::LForearm);
    kp[KP_L_WRIST] = g(HumanoidBone::LHand);
    kp[KP_R_HIP] = r_hip.or_else(|| g(HumanoidBone::Pelvis));
    kp[KP_R_KNEE] = g(HumanoidBone::RShin);
    kp[KP_R_ANKLE] = g(HumanoidBone::RFoot);
    kp[KP_L_HIP] = l_hip.or_else(|| g(HumanoidBone::Pelvis));
    kp[KP_L_KNEE] = g(HumanoidBone::LShin);
    kp[KP_L_ANKLE] = g(HumanoidBone::LFoot);

    // Estimate head & facial keypoints (Nose, Eyes, Ears) from Head bone and anatomical frame.
    if let Some(head) = g(HumanoidBone::Head).or_else(|| g(HumanoidBone::Neck)) {
        // Measure scale from shoulder width or torso height so facial points match character proportions.
        let scale = match (l_sh, r_sh) {
            (Some(l), Some(r)) if (l - r).length() > 0.05 => (l - r).length() * 0.34,
            _ => match (neck, g(HumanoidBone::Pelvis)) {
                (Some(n), Some(p)) if (n - p).length() > 0.1 => (n - p).length() * 0.24,
                _ => 0.12,
            },
        };

        let up = neck
            .map(|n| head - n)
            .filter(|v| v.length_squared() > 1e-4)
            .map_or(actor.up.normalize_or(Vec3::Y), |v| v.normalize());

        let left = match (l_sh, r_sh) {
            (Some(l), Some(r)) if (l - r).length_squared() > 1e-4 => {
                let raw = (l - r).normalize();
                (raw - up * raw.dot(up)).normalize_or(Vec3::X)
            }
            _ => actor.up.cross(actor.forward).normalize_or(Vec3::X),
        };
        let fwd = left
            .cross(up)
            .normalize_or(actor.forward.normalize_or(Vec3::Z));

        // If `head` sits near the base of the skull (common in UE/Quaternius rigs),
        // lift face center slightly along `up`.
        let face_center = head + up * (scale * 0.45);
        kp[KP_NOSE] = Some(face_center + fwd * (scale * 0.65));
        kp[KP_R_EYE] =
            Some(face_center + fwd * (scale * 0.45) - left * (scale * 0.28) + up * (scale * 0.24));
        kp[KP_L_EYE] =
            Some(face_center + fwd * (scale * 0.45) + left * (scale * 0.28) + up * (scale * 0.24));
        kp[KP_R_EAR] = Some(face_center - left * (scale * 0.56) + up * (scale * 0.14));
        kp[KP_L_EAR] = Some(face_center + left * (scale * 0.56) + up * (scale * 0.14));
    }

    kp
}

/// Project a 3D world point to `(screen_xy, view_depth)`. Returns `None` if
/// behind the camera near plane.
fn project_point(p: Vec3, view: Mat4, proj: Mat4, w: f32, h: f32) -> Option<(Vec2, f32)> {
    let vp = view * Vec4::new(p.x, p.y, p.z, 1.0);
    let depth = -vp.z;
    if depth <= 0.05 {
        return None;
    }
    let clip = proj * vp;
    if clip.w.abs() < 1e-6 {
        return None;
    }
    let ndc = clip.truncate() / clip.w;
    if ndc.z < -0.1 || ndc.z > 1.1 {
        return None;
    }
    let sx = (ndc.x * 0.5 + 0.5) * w;
    let sy = (0.5 - ndc.y * 0.5) * h;
    Some((Vec2::new(sx, sy), depth))
}

/// Render an OpenPose COCO-18 skeleton pass (black background, color-coded
/// anti-aliased limb capsules and joint discs, back-to-front actor depth sort).
pub fn render_pose_frame(
    actors: &[ActorPose],
    view: Mat4,
    proj: Mat4,
    width: u32,
    height: u32,
) -> Image {
    let w = width.max(1);
    let h = height.max(1);
    let mut data = vec![0u8; (w * h * 4) as usize];
    for px in data.chunks_exact_mut(4) {
        px[3] = 255;
    }

    if actors.is_empty() {
        return Image {
            width: w,
            height: h,
            data,
        };
    }

    // Project all actors and sort back-to-front by average camera view depth.
    let wf = w as f32;
    let hf = h as f32;
    let base_radius = (hf * 0.0065).clamp(2.0, 12.0);

    struct ProjectedActor {
        avg_depth: f32,
        pts: [Option<(Vec2, f32)>; KP_COUNT],
    }

    let mut projected: Vec<ProjectedActor> = Vec::with_capacity(actors.len());
    for actor in actors {
        let kp3 = extract_openpose_keypoints(actor);
        let mut pts = [None; KP_COUNT];
        let mut sum_z = 0.0f32;
        let mut cnt = 0u32;
        for (i, p) in kp3.iter().enumerate() {
            if let Some(world_p) = *p {
                if let Some(sp) = project_point(world_p, view, proj, wf, hf) {
                    pts[i] = Some(sp);
                    sum_z += sp.1;
                    cnt += 1;
                }
            }
        }
        if cnt > 0 {
            projected.push(ProjectedActor {
                avg_depth: sum_z / cnt as f32,
                pts,
            });
        }
    }

    // Farther actors draw first so closer actors naturally paint over them.
    projected.sort_by(|a, b| b.avg_depth.total_cmp(&a.avg_depth));

    for actor in &projected {
        // Draw limbs first, then bright joint discs on top (canonical OpenPose look).
        for &(a, b, color) in &POSE_EDGES {
            if let (Some((pa, za)), Some((pb, zb))) = (actor.pts[a], actor.pts[b]) {
                let z = (za + zb) * 0.5;
                let r = (base_radius * (3.2 / z.max(0.8))).clamp(1.6, base_radius * 1.8);
                // Slightly tinted darker limb body (matches ControlNet OpenPose convention).
                let limb_col = [
                    (color[0] as f32 * 0.72) as u8,
                    (color[1] as f32 * 0.72) as u8,
                    (color[2] as f32 * 0.72) as u8,
                ];
                draw_capsule(&mut data, w, h, pa, pb, r, limb_col);
            }
        }
        for (i, pt) in actor.pts.iter().enumerate() {
            if let Some((p, z)) = *pt {
                let r = (base_radius * 1.15 * (3.2 / z.max(0.8))).clamp(2.0, base_radius * 2.1);
                draw_disc(&mut data, w, h, p, r, KP_COLORS[i]);
            }
        }
    }

    Image {
        width: w,
        height: h,
        data,
    }
}

fn draw_capsule(buf: &mut [u8], w: u32, h: u32, a: Vec2, b: Vec2, radius: f32, color: [u8; 3]) {
    let pad = radius + 1.5;
    let min_x = (a.x.min(b.x) - pad).floor().max(0.0) as u32;
    let max_x = (a.x.max(b.x) + pad).ceil().min((w - 1) as f32) as u32;
    let min_y = (a.y.min(b.y) - pad).floor().max(0.0) as u32;
    let max_y = (a.y.max(b.y) + pad).ceil().min((h - 1) as f32) as u32;
    if min_x > max_x || min_y > max_y {
        return;
    }

    let ab = b - a;
    let ab_len2 = ab.length_squared();

    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let p = Vec2::new(x as f32 + 0.5, y as f32 + 0.5);
            let t = if ab_len2 > 1e-6 {
                ((p - a).dot(ab) / ab_len2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let d = (p - (a + ab * t)).length();
            let cov = (radius + 0.75 - d).clamp(0.0, 1.0);
            if cov > 0.0 {
                blend_pixel(buf, w, x, y, color, cov);
            }
        }
    }
}

fn draw_disc(buf: &mut [u8], w: u32, h: u32, c: Vec2, radius: f32, color: [u8; 3]) {
    let pad = radius + 1.5;
    let min_x = (c.x - pad).floor().max(0.0) as u32;
    let max_x = (c.x + pad).ceil().min((w - 1) as f32) as u32;
    let min_y = (c.y - pad).floor().max(0.0) as u32;
    let max_y = (c.y + pad).ceil().min((h - 1) as f32) as u32;
    if min_x > max_x || min_y > max_y {
        return;
    }

    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let p = Vec2::new(x as f32 + 0.5, y as f32 + 0.5);
            let d = (p - c).length();
            let cov = (radius + 0.75 - d).clamp(0.0, 1.0);
            if cov > 0.0 {
                blend_pixel(buf, w, x, y, color, cov);
            }
        }
    }
}

#[inline]
fn blend_pixel(buf: &mut [u8], w: u32, x: u32, y: u32, rgb: [u8; 3], alpha: f32) {
    let idx = ((y * w + x) * 4) as usize;
    let inv = 1.0 - alpha;
    buf[idx] = (buf[idx] as f32 * inv + rgb[0] as f32 * alpha).round() as u8;
    buf[idx + 1] = (buf[idx + 1] as f32 * inv + rgb[1] as f32 * alpha).round() as u8;
    buf[idx + 2] = (buf[idx + 2] as f32 * inv + rgb[2] as f32 * alpha).round() as u8;
    buf[idx + 3] = 255;
}

/// Studio gutter color (`#181818`) separating tiles in 2×2 quads and 3×3 contact sheets.
pub const GUTTER_RGBA: [u8; 4] = [24, 24, 24, 255];

/// Compose `tiles` into a `cols × rows` contact sheet where every tile is
/// bilinearly resampled to `(tile_w, tile_h)` and separated by a `gutter`-pixel
/// dark studio border.
pub fn compose_grid(
    tiles: &[Image],
    cols: u32,
    rows: u32,
    tile_w: u32,
    tile_h: u32,
    gutter: u32,
) -> Image {
    let cols = cols.max(1);
    let rows = rows.max(1);
    let tile_w = tile_w.max(1);
    let tile_h = tile_h.max(1);

    let out_w = cols * tile_w + (cols + 1) * gutter;
    let out_h = rows * tile_h + (rows + 1) * gutter;
    let mut data = vec![0u8; (out_w * out_h * 4) as usize];
    for px in data.chunks_exact_mut(4) {
        px.copy_from_slice(&GUTTER_RGBA);
    }

    for (i, tile) in tiles.iter().enumerate().take((cols * rows) as usize) {
        let col = (i as u32) % cols;
        let row = (i as u32) / cols;
        let ox = gutter + col * (tile_w + gutter);
        let oy = gutter + row * (tile_h + gutter);
        blit_bilinear(tile, &mut data, out_w, ox, oy, tile_w, tile_h);
    }

    Image {
        width: out_w,
        height: out_h,
        data,
    }
}

/// Compose a synchronized 2×2 ControlNet quad image:
/// - Top-left: Clay
/// - Top-right: Depth
/// - Bottom-left: Normal
/// - Bottom-right: OpenPose
pub fn compose_quad(
    clay: &Image,
    depth: &Image,
    normal: &Image,
    pose: &Image,
    gutter: u32,
) -> Image {
    let tw = clay.width.max(1);
    let th = clay.height.max(1);
    let out_w = tw * 2 + gutter * 3;
    let out_h = th * 2 + gutter * 3;
    let mut data = vec![0u8; (out_w * out_h * 4) as usize];
    for px in data.chunks_exact_mut(4) {
        px.copy_from_slice(&GUTTER_RGBA);
    }
    let placements = [
        (clay, gutter, gutter),
        (depth, gutter * 2 + tw, gutter),
        (normal, gutter, gutter * 2 + th),
        (pose, gutter * 2 + tw, gutter * 2 + th),
    ];
    for (img, ox, oy) in placements {
        blit_bilinear(img, &mut data, out_w, ox, oy, tw, th);
    }
    Image {
        width: out_w,
        height: out_h,
        data,
    }
}

fn blit_bilinear(
    src: &Image,
    dst: &mut [u8],
    dst_stride_w: u32,
    ox: u32,
    oy: u32,
    dw: u32,
    dh: u32,
) {
    if src.width == 0 || src.height == 0 {
        return;
    }
    if src.width == dw && src.height == dh {
        let row_bytes = (dw * 4) as usize;
        for y in 0..dh {
            let s0 = (y * src.width * 4) as usize;
            let d0 = (((oy + y) * dst_stride_w + ox) * 4) as usize;
            dst[d0..d0 + row_bytes].copy_from_slice(&src.data[s0..s0 + row_bytes]);
        }
        return;
    }

    let sx_scale = src.width as f32 / dw as f32;
    let sy_scale = src.height as f32 / dh as f32;
    let max_sx = (src.width - 1) as f32;
    let max_sy = (src.height - 1) as f32;

    for y in 0..dh {
        let fy = ((y as f32 + 0.5) * sy_scale - 0.5).clamp(0.0, max_sy);
        let y0 = fy.floor() as u32;
        let y1 = (y0 + 1).min(src.height - 1);
        let wy = fy - y0 as f32;
        for x in 0..dw {
            let fx = ((x as f32 + 0.5) * sx_scale - 0.5).clamp(0.0, max_sx);
            let x0 = fx.floor() as u32;
            let x1 = (x0 + 1).min(src.width - 1);
            let wx = fx - x0 as f32;

            let i00 = ((y0 * src.width + x0) * 4) as usize;
            let i10 = ((y0 * src.width + x1) * 4) as usize;
            let i01 = ((y1 * src.width + x0) * 4) as usize;
            let i11 = ((y1 * src.width + x1) * 4) as usize;

            let w00 = (1.0 - wx) * (1.0 - wy);
            let w10 = wx * (1.0 - wy);
            let w01 = (1.0 - wx) * wy;
            let w11 = wx * wy;

            let di = (((oy + y) * dst_stride_w + (ox + x)) * 4) as usize;
            for c in 0..4 {
                let v = src.data[i00 + c] as f32 * w00
                    + src.data[i10 + c] as f32 * w10
                    + src.data[i01 + c] as f32 * w01
                    + src.data[i11 + c] as f32 * w11;
                dst[di + c] = v.round().clamp(0.0, 255.0) as u8;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn standing_actor(offset: Vec3) -> ActorPose {
        let mut a = ActorPose::default();
        let set = |a: &mut ActorPose, b: HumanoidBone, p: Vec3| {
            a.joints[b as usize] = Some(p + offset);
        };
        set(&mut a, HumanoidBone::Pelvis, Vec3::new(0.0, 0.95, 0.0));
        set(&mut a, HumanoidBone::Spine, Vec3::new(0.0, 1.10, 0.0));
        set(&mut a, HumanoidBone::Chest, Vec3::new(0.0, 1.32, 0.0));
        set(&mut a, HumanoidBone::Neck, Vec3::new(0.0, 1.48, 0.0));
        set(&mut a, HumanoidBone::Head, Vec3::new(0.0, 1.62, 0.0));
        set(&mut a, HumanoidBone::LUpperArm, Vec3::new(0.20, 1.42, 0.0));
        set(&mut a, HumanoidBone::LForearm, Vec3::new(0.45, 1.35, 0.05));
        set(&mut a, HumanoidBone::LHand, Vec3::new(0.68, 1.30, 0.10));
        set(&mut a, HumanoidBone::RUpperArm, Vec3::new(-0.20, 1.42, 0.0));
        set(&mut a, HumanoidBone::RForearm, Vec3::new(-0.45, 1.35, 0.05));
        set(&mut a, HumanoidBone::RHand, Vec3::new(-0.68, 1.30, 0.10));
        set(&mut a, HumanoidBone::LThigh, Vec3::new(0.11, 0.90, 0.0));
        set(&mut a, HumanoidBone::LShin, Vec3::new(0.12, 0.48, 0.02));
        set(&mut a, HumanoidBone::LFoot, Vec3::new(0.12, 0.05, 0.04));
        set(&mut a, HumanoidBone::RThigh, Vec3::new(-0.11, 0.90, 0.0));
        set(&mut a, HumanoidBone::RShin, Vec3::new(-0.12, 0.48, 0.02));
        set(&mut a, HumanoidBone::RFoot, Vec3::new(-0.12, 0.05, 0.04));
        a
    }

    #[test]
    fn renders_colored_openpose_skeleton() {
        let actor = standing_actor(Vec3::ZERO);
        let mut cam = motion_sdk_core::camera::CameraState::from_spec(&Default::default());
        cam.position = Vec3::new(0.0, 1.1, 3.6);
        cam.target = Vec3::new(0.0, 0.95, 0.0);
        cam.fov = 45.0;
        let view = cam.view();
        let proj = cam.projection(16.0 / 9.0);
        let img = render_pose_frame(&[actor], view, proj, 320, 180);

        let colored = img
            .data
            .chunks_exact(4)
            .filter(|px| px[0] > 20 || px[1] > 20 || px[2] > 20)
            .count();
        assert!(
            colored > 150,
            "expected visible skeleton pixels, got {colored}"
        );
    }

    #[test]
    fn composes_3x3_contact_sheet_and_2x2_quad() {
        let tiles: Vec<Image> = (0..9)
            .map(|i| {
                let c = (i as u8) * 25 + 20;
                let mut d = vec![0u8; 32 * 18 * 4];
                for px in d.chunks_exact_mut(4) {
                    px.copy_from_slice(&[c, 255 - c, 128, 255]);
                }
                Image {
                    width: 32,
                    height: 18,
                    data: d,
                }
            })
            .collect();
        let sheet = compose_grid(&tiles, 3, 3, 16, 9, 2);
        assert_eq!(sheet.width, 3 * 16 + 4 * 2);
        assert_eq!(sheet.height, 3 * 9 + 4 * 2);
        // Corner pixel must be gutter color.
        assert_eq!(&sheet.data[0..4], &GUTTER_RGBA);

        let quad = compose_quad(&tiles[0], &tiles[1], &tiles[2], &tiles[3], 4);
        assert_eq!(quad.width, 32 * 2 + 12);
        assert_eq!(quad.height, 18 * 2 + 12);
    }
}
