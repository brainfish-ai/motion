//! Per-eye view and projection from an XR host (feature `xr`).
#![cfg(feature = "xr")]

mod common;

use glam::{Mat4, Vec3};
use motion_sdk_core::CameraState;
use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

const SCENE: &str = r##"{
    "canvas": {"width": 96, "height": 64},
    "camera": {"position": [0, 1.6, 4], "target": [0, 1, 0], "fov": 60},
    "environment": {"background": {"solid": "#101820"}},
    "post": {"vignette": 0, "bloom": 0},
    "materials": {"red": {"color": "#ff3030", "unlit": true}},
    "nodes": {"cube": {"transform": {"position": [0, 1, 0]},
        "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}, "material": "red"}}}
}"##;

fn red_columns(img: &motion_sdk_render::Image) -> (u32, u32) {
    let y = img.height / 2;
    let red: Vec<u32> = (0..img.width)
        .filter(|&x| {
            let p = img.pixel(x, y);
            p[0] > 200 && p[1] < 100
        })
        .collect();
    (*red.first().unwrap(), *red.last().unwrap())
}

#[test]
fn eye_matching_the_scene_camera_renders_the_same_frame() {
    let scene: Scene = serde_json::from_str(SCENE).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(96, 64);
    let reference = r.render(0.0, opts).unwrap();
    let cam = CameraState::from_spec(&scene.camera);
    r.set_view(Some((cam.view(), cam.projection(96.0 / 64.0))));
    let eye = r.render(0.0, opts).unwrap();
    let diff = reference
        .data
        .iter()
        .zip(&eye.data)
        .map(|(a, b)| a.abs_diff(*b))
        .max()
        .unwrap();
    assert!(diff <= 1, "max channel difference {diff}");
    r.set_view(None);
    assert_eq!(r.render(0.0, opts).unwrap().data, reference.data);
}

#[test]
fn left_and_right_eyes_see_the_cube_shifted_the_other_way() {
    let scene: Scene = serde_json::from_str(SCENE).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(96, 64);
    let center = red_columns(&r.render(0.0, opts).unwrap());
    let cam = CameraState::from_spec(&scene.camera);
    let proj = cam.projection(96.0 / 64.0);
    let mut eye = |dx: f32| {
        let offset = Mat4::from_translation(Vec3::new(-dx, 0.0, 0.0));
        r.set_view(Some((offset * cam.view(), proj)));
        red_columns(&r.render(0.0, opts).unwrap())
    };
    // Eyes 40 cm apart (exaggerated so it spans pixels at this size): the
    // left eye sees the cube right of center and vice versa.
    let left = eye(-0.2);
    let right = eye(0.2);
    assert!(
        left.0 > center.0 && right.0 < center.0,
        "{left:?} {center:?} {right:?}"
    );
}
