//! Camera rigs for the four studio views, framed on a world AABB.

use glam::{Mat4, Vec3};

/// Which view a quadrant shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ViewKind {
    /// Orthographic, looking down -Z.
    Front,
    /// Orthographic, looking down -X.
    Right,
    /// Orthographic, looking down -Y with +Z toward the bottom of the frame.
    Top,
    /// Perspective from the front-right, above.
    ThreeQuarter,
}

impl ViewKind {
    pub const ALL: [ViewKind; 4] = [
        ViewKind::Front,
        ViewKind::Right,
        ViewKind::Top,
        ViewKind::ThreeQuarter,
    ];

    pub fn label(self) -> &'static str {
        match self {
            ViewKind::Front => "FRONT",
            ViewKind::Right => "RIGHT",
            ViewKind::Top => "TOP",
            ViewKind::ThreeQuarter => "3/4",
        }
    }
}

/// One framed camera and its camera-fixed lights.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StudioView {
    pub kind: ViewKind,
    pub eye: Vec3,
    pub view: Mat4,
    pub proj: Mat4,
    pub view_proj: Mat4,
    /// Unit direction the camera looks along.
    pub forward: Vec3,
    /// Unit directions toward the key and fill lights.
    pub key: Vec3,
    pub fill: Vec3,
}

/// Fraction of each quadrant left around the framed bounds.
const MARGIN: f32 = 1.12;
const FOV_Y: f32 = 30.0 * std::f32::consts::PI / 180.0;

/// The four views of [`ViewKind::ALL`], framing `min..max` in quadrants of
/// `aspect` (width over height).
pub fn rigs(min: Vec3, max: Vec3, aspect: f32) -> [StudioView; 4] {
    let aspect = if aspect.is_finite() && aspect > 0.0 {
        aspect
    } else {
        1.0
    };
    let (min, max) = (min.min(max), min.max(max));
    // One scale for the three orthographic views, so a unit is as long in
    // each of them and sizes compare across the sheet.
    let half_height = [ViewKind::Front, ViewKind::Right, ViewKind::Top]
        .map(|k| Ortho::new(k, min, max).half_height(aspect))
        .into_iter()
        .fold(0.0f32, f32::max);
    ViewKind::ALL.map(|kind| match kind {
        ViewKind::ThreeQuarter => perspective(kind, min, max, aspect),
        _ => Ortho::new(kind, min, max).view(half_height, aspect),
    })
}

fn corners(min: Vec3, max: Vec3) -> [Vec3; 8] {
    std::array::from_fn(|i| {
        Vec3::new(
            if i & 1 == 0 { min.x } else { max.x },
            if i & 2 == 0 { min.y } else { max.y },
            if i & 4 == 0 { min.z } else { max.z },
        )
    })
}

fn lights(forward: Vec3, up: Vec3) -> (Vec3, Vec3) {
    let right = forward.cross(up).normalize_or(Vec3::X);
    let up = right.cross(forward);
    let back = -forward;
    (
        (-right * 0.45 + up * 0.75 + back * 0.55).normalize(),
        (right * 0.65 + up * 0.05 + back * 0.75).normalize(),
    )
}

fn finish(
    kind: ViewKind,
    eye: Vec3,
    forward: Vec3,
    up: Vec3,
    view: Mat4,
    proj: Mat4,
) -> StudioView {
    let (key, fill) = lights(forward, up);
    StudioView {
        kind,
        eye,
        view,
        proj,
        view_proj: proj * view,
        forward,
        key,
        fill,
    }
}

/// An orthographic view along one axis, before its scale is chosen.
struct Ortho {
    kind: ViewKind,
    forward: Vec3,
    up: Vec3,
    radius: f32,
    eye: Vec3,
    view: Mat4,
    /// The bounds in view space.
    lo: Vec3,
    hi: Vec3,
}

impl Ortho {
    fn new(kind: ViewKind, min: Vec3, max: Vec3) -> Self {
        let (forward, up) = match kind {
            ViewKind::Right => (Vec3::NEG_X, Vec3::Y),
            ViewKind::Top => (Vec3::NEG_Y, Vec3::NEG_Z),
            _ => (Vec3::NEG_Z, Vec3::Y),
        };
        let center = (min + max) * 0.5;
        let radius = ((max - min).length() * 0.5).max(1e-3);
        let eye = center - forward * (radius * 2.0 + 1.0);
        let view = glam::camera::rh::view::look_to_mat4(eye, forward, up);
        let (mut lo, mut hi) = (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY));
        for c in corners(min, max) {
            let v = view.transform_point3(c);
            lo = lo.min(v);
            hi = hi.max(v);
        }
        Self {
            kind,
            forward,
            up,
            radius,
            eye,
            view,
            lo,
            hi,
        }
    }

    /// Half the view height that fits the bounds with [`MARGIN`].
    fn half_height(&self, aspect: f32) -> f32 {
        let hw = (self.hi.x - self.lo.x) * 0.5 * MARGIN;
        let hh = (self.hi.y - self.lo.y) * 0.5 * MARGIN;
        hh.max(hw / aspect).max(self.radius * 1e-3)
    }

    fn view(&self, half_height: f32, aspect: f32) -> StudioView {
        let (lo, hi) = (self.lo, self.hi);
        let (cx, cy) = ((lo.x + hi.x) * 0.5, (lo.y + hi.y) * 0.5);
        let (hw, hh) = (half_height * aspect, half_height);
        let pad = self.radius * 0.02 + 1e-3;
        let proj = glam::camera::rh::proj::directx::orthographic(
            cx - hw,
            cx + hw,
            cy - hh,
            cy + hh,
            (-hi.z - pad).max(1e-4),
            -lo.z + pad,
        );
        finish(self.kind, self.eye, self.forward, self.up, self.view, proj)
    }
}

fn perspective(kind: ViewKind, min: Vec3, max: Vec3, aspect: f32) -> StudioView {
    let center = (min + max) * 0.5;
    let radius = ((max - min).length() * 0.5).max(1e-3);
    let back = Vec3::new(1.0, 0.75, 1.0).normalize();
    let forward = -back;
    let right = forward.cross(Vec3::Y).normalize();
    let up = right.cross(forward);
    let tan_y = (FOV_Y * 0.5).tan() / MARGIN;
    let tan_x = tan_y * aspect;
    // Each corner needs |lateral| <= tan * (distance - its offset toward
    // the camera): the smallest distance that holds for all eight.
    let mut dist = radius * 0.1;
    let mut toward = f32::NEG_INFINITY;
    let mut away = f32::INFINITY;
    for c in corners(min, max) {
        let q = c - center;
        let along = q.dot(back);
        toward = toward.max(along);
        away = away.min(along);
        dist = dist
            .max(q.dot(right).abs() / tan_x + along)
            .max(q.dot(up).abs() / tan_y + along);
    }
    let dist = dist.max(toward + radius * 0.05);
    let eye = center + back * dist;
    let view = glam::camera::rh::view::look_to_mat4(eye, forward, Vec3::Y);
    let near = ((dist - toward) * 0.9).max(dist * 1e-3);
    let far = (dist - away) * 1.1 + 1e-3;
    let proj =
        glam::camera::rh::proj::directx::perspective(FOV_Y, aspect, near, far.max(near * 1.01));
    finish(kind, eye, forward, up, view, proj)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_view_frames_the_whole_box() {
        let (min, max) = (Vec3::new(-3.0, 0.0, -1.0), Vec3::new(1.0, 5.0, 2.0));
        for aspect in [1.0, 16.0 / 9.0, 0.5] {
            let mut tight = [0.0f32; 4];
            for v in rigs(min, max, aspect) {
                let mut touches = 0.0f32;
                for c in corners(min, max) {
                    let p = v.view_proj.project_point3(c);
                    assert!(p.x.abs() <= 1.0 && p.y.abs() <= 1.0, "{:?} {p}", v.kind);
                    assert!((0.0..=1.0).contains(&p.z), "{:?} depth {p}", v.kind);
                    touches = touches.max(p.x.abs()).max(p.y.abs());
                }
                tight[v.kind as usize] = touches;
            }
            assert!(tight[3] > 0.75, "3/4 frames tightly: {tight:?}");
            assert!(tight[..3].iter().any(|&t| t > 0.75), "{tight:?}");
        }
    }

    #[test]
    fn orthographic_views_share_one_scale() {
        // Wide and shallow: the top view alone would zoom in on the depth.
        let v = rigs(Vec3::new(-4.0, 0.0, -0.3), Vec3::new(4.0, 2.0, 0.3), 1.0);
        let unit = |s: &StudioView| s.proj.y_axis.y;
        assert_eq!(unit(&v[0]), unit(&v[1]));
        assert_eq!(unit(&v[0]), unit(&v[2]));
    }

    #[test]
    fn views_look_along_their_axes() {
        let v = rigs(Vec3::splat(-1.0), Vec3::splat(1.0), 1.0);
        assert_eq!(v[0].forward, Vec3::NEG_Z);
        assert_eq!(v[1].forward, Vec3::NEG_X);
        assert_eq!(v[2].forward, Vec3::NEG_Y);
        // +Z (the front) is at the bottom of the top view.
        assert!(v[2].view_proj.project_point3(Vec3::new(0.0, 0.0, 1.0)).y < 0.0);
        assert!(v[3].eye.x > 0.0 && v[3].eye.y > 0.0 && v[3].eye.z > 0.0);
        for s in &v {
            assert!(s.key.dot(-s.forward) > 0.0 && s.fill.dot(-s.forward) > 0.0);
        }
    }

    #[test]
    fn flat_and_point_bounds_still_frame() {
        for (min, max) in [
            (Vec3::new(-1.0, 0.0, -1.0), Vec3::new(1.0, 0.0, 1.0)),
            (Vec3::ZERO, Vec3::ZERO),
        ] {
            for v in rigs(min, max, 1.0) {
                assert!(v.view_proj.is_finite(), "{:?}", v.kind);
            }
        }
    }
}
