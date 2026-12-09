//! Smoke test for path tracing on lavapipe CI.

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

#[cfg(feature = "path-trace")]
#[test]
fn path_trace_smoke() {
    // Tiny test scene: single cube
    let json = r##"{"canvas":{"width":1920,"height":1080},"nodes":{"cube":{"geometry":{"cube":{}},"material":"default"}},"materials":{"default":{"base":"#808080"}}}"##;

    let scene: Scene = serde_json::from_str(json).expect("valid scene");
    let Some(mut renderer) = common::renderer(&scene) else {
        return; // Skip if no GPU
    };

    // Tiny resolution, low sample count for fast CI
    let opts = RenderOptions::new(64, 64);

    // Should complete without panicking
    let result = renderer.render_path_traced(0.0, opts, 2, 2);

    assert!(result.is_ok(), "path tracing failed: {:?}", result.err());
    let image = result.unwrap();
    assert_eq!(image.width, 64);
    assert_eq!(image.height, 64);
    assert_eq!(image.data.len(), 64 * 64 * 4);

    // Sanity: not all black (ambient light should illuminate cube)
    let total_brightness: u32 = image.data.iter().map(|&b| b as u32).sum();
    assert!(total_brightness > 0, "image is completely black");
}
