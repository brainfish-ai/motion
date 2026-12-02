//! WebXR eye matrices (feature `xr`): what `@motion-sdk/core/xr` hands the
//! engine for each `XRView`, converted to the renderer's conventions.

use glam::Mat4;

/// WebGL's clip depth (-1..1) to the renderer's (0..1): `z' = (z + w) / 2`.
const GL_TO_ZERO_ONE: Mat4 = Mat4::from_cols_array(&[
    1.0, 0.0, 0.0, 0.0, //
    0.0, 1.0, 0.0, 0.0, //
    0.0, 0.0, 0.5, 0.0, //
    0.0, 0.0, 0.5, 1.0,
]);

/// The renderer's `(view, projection)` for one eye from WebXR's column-major
/// `view` (world to eye, `XRView.transform.inverse.matrix`) and
/// `projection` (`XRView.projectionMatrix`, -1..1 depth). `None` (back to
/// the scene camera) unless both hold 16 finite floats.
pub fn eye_matrices(view: &[f32], projection: &[f32]) -> Option<(Mat4, Mat4)> {
    let (view, projection): (&[f32; 16], &[f32; 16]) =
        (view.try_into().ok()?, projection.try_into().ok()?);
    if !view.iter().chain(projection).all(|v| v.is_finite()) {
        return None;
    }
    Some((
        Mat4::from_cols_array(view),
        GL_TO_ZERO_ONE * Mat4::from_cols_array(projection),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::{Vec3, Vec4};

    /// A WebGL-style (-1..1 depth) right-handed perspective, as WebXR gives.
    fn gl_perspective(fov_y: f32, aspect: f32, near: f32, far: f32) -> Mat4 {
        let f = 1.0 / (fov_y / 2.0).tan();
        Mat4::from_cols(
            Vec4::new(f / aspect, 0.0, 0.0, 0.0),
            Vec4::new(0.0, f, 0.0, 0.0),
            Vec4::new(0.0, 0.0, (far + near) / (near - far), -1.0),
            Vec4::new(0.0, 0.0, 2.0 * far * near / (near - far), 0.0),
        )
    }

    #[test]
    fn webgl_projection_maps_near_and_far_to_zero_and_one() {
        let gl = gl_perspective(1.2, 0.9, 0.1, 100.0);
        let view = Mat4::IDENTITY;
        let (v, p) = eye_matrices(&view.to_cols_array(), &gl.to_cols_array()).unwrap();
        assert_eq!(v, view);
        let near = p.project_point3(Vec3::new(0.0, 0.0, -0.1));
        let far = p.project_point3(Vec3::new(0.0, 0.0, -100.0));
        assert!(near.z.abs() < 1e-4, "{near}");
        assert!((far.z - 1.0).abs() < 1e-4, "{far}");
        // x and y are untouched: it is the same frustum.
        let q = Vec3::new(0.3, -0.2, -2.0);
        let (a, b) = (gl.project_point3(q), p.project_point3(q));
        assert!((a.x - b.x).abs() < 1e-6 && (a.y - b.y).abs() < 1e-6);
    }

    #[test]
    fn matches_the_renderer_projection_for_a_symmetric_eye() {
        let ours = glam::camera::rh::proj::directx::perspective(1.0, 1.5, 0.1, 50.0);
        let (_, p) = eye_matrices(
            &Mat4::IDENTITY.to_cols_array(),
            &gl_perspective(1.0, 1.5, 0.1, 50.0).to_cols_array(),
        )
        .unwrap();
        assert!(p.abs_diff_eq(ours, 1e-5), "{p} vs {ours}");
    }

    #[test]
    fn bad_input_returns_to_the_scene_camera() {
        let m = Mat4::IDENTITY.to_cols_array();
        assert!(eye_matrices(&[], &[]).is_none());
        assert!(eye_matrices(&m[..12], &m).is_none());
        let mut nan = m;
        nan[3] = f32::NAN;
        assert!(eye_matrices(&m, &nan).is_none());
    }
}
