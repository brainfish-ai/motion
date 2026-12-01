//! Shape morphs: a `morph` track blends a shape through its outlines.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::json;

fn lit(img: &Image) -> usize {
    img.data.chunks(4).filter(|p| p[0] > 100).count()
}

#[test]
fn a_morph_track_opens_a_mouth() {
    let v = json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 4},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"ink": {"color": "#ffffff", "unlit": true}},
        "timeline": {"duration": 3, "tracks": {"talk": {"target": "mouth", "property": "morph",
            "keyframes": [{"t": 0, "value": 0, "easing": "linear"}, {"t": 1, "value": 1, "easing": "linear"}, {"t": 2, "value": 2}]}}},
        "nodes": {"mouth": {"mesh": {"geometry": {"shape": {
            "polygon": [[-1, 0], [0, 0.05], [1, 0], [0, -0.05]],
            "morph": [[[-1, 0], [0, 0.6], [1, 0], [0, -0.6]], [[-0.4, 0], [0, 0.3], [0.4, 0], [0, -0.3]]]
        }}, "material": "ink"}}}
    });
    let checked = motion_sdk_spec::validate_value(&v, motion_sdk_spec::Mode::Final);
    assert!(checked.report.is_ok(), "{:?}", checked.report);
    let s: Scene = serde_json::from_value(v).unwrap();
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let shut = lit(&r.render(0.0, RenderOptions::new(96, 96)).unwrap());
    let open = lit(&r.render(1.0, RenderOptions::new(96, 96)).unwrap());
    let small = lit(&r.render(2.0, RenderOptions::new(96, 96)).unwrap());
    let half = lit(&r.render(0.5, RenderOptions::new(96, 96)).unwrap());
    assert!(shut * 4 < open, "shut {shut} vs open {open}");
    assert!(shut < half && half < open, "half {half}");
    assert!(
        small * 2 < open && small > shut,
        "shut {shut} small {small} open {open}"
    );
}
