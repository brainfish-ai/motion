mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

fn scene(json: &str) -> Scene {
    serde_json::from_str(json).unwrap()
}

#[test]
fn solid_background_renders_exact_color() {
    let s = scene(
        r##"{"environment": {"background": {"solid": "#3366cc"}}, "post": {"vignette": 0, "bloom": 0}}"##,
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r
        .render(
            0.0,
            RenderOptions {
                width: 64,
                height: 48,
            },
        )
        .unwrap();
    assert_eq!((img.width, img.height), (64, 48));
    for (x, y) in [(0, 0), (32, 24), (63, 47)] {
        let p = img.pixel(x, y);
        assert!(
            p[0].abs_diff(0x33) <= 1 && p[1].abs_diff(0x66) <= 1 && p[2].abs_diff(0xcc) <= 1,
            "{p:?}"
        );
        assert_eq!(p[3], 255);
    }
}

#[test]
fn gradient_and_transparent_backgrounds() {
    let s = scene(
        r##"{"environment": {"background": {"linear_gradient": {"from": "#000000", "to": "#ffffff"}}}, "post": {"vignette": 0, "bloom": 0}}"##,
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r
        .render(
            0.0,
            RenderOptions {
                width: 16,
                height: 64,
            },
        )
        .unwrap();
    assert!(img.pixel(8, 1)[0] < 10);
    assert!(img.pixel(8, 62)[0] > 245);
    assert!(
        img.pixel(8, 32)[0].abs_diff(128) < 8,
        "srgb-space interpolation like CSS"
    );

    let s = scene(r#"{"environment": {"background": "transparent"}}"#);
    let mut r = common::renderer(&s).unwrap();
    let img = r
        .render(
            0.0,
            RenderOptions {
                width: 8,
                height: 8,
            },
        )
        .unwrap();
    assert_eq!(img.pixel(4, 4)[3], 0);
}
