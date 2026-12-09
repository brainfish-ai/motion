//! Smoke test for path tracing on lavapipe CI.
//! Validates silhouette and luminance against raster baseline.

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

#[cfg(feature = "path-trace")]
#[test]
fn path_trace_smoke() {
    // Test scene: cube, floor, sphere
    let scene_json = r##"{
        "version": "0.1",
        "canvas": {"width": 64, "height": 64, "fps": 30},
        "camera": {"position": [3, 2.5, 3], "target": [0, 0.5, 0], "fov": 45},
        "lighting": {"rig": "studio_soft", "rig_intensity": 1.5},
        "environment": {
            "background": {"solid": "#e0e8f0"},
            "reflections": "studio"
        },
        "post": {"tone_mapping": "neutral", "bloom": 0.1},
        "materials": {
            "glass_sphere": {"preset": "glass"},
            "chrome_cube": {"preset": "chrome"},
            "floor": {"preset": "matte_clay", "color": "#d0d8e0"}
        },
        "nodes": {
            "sphere": {
                "transform": {"position": [-0.8, 0.6, 0]},
                "mesh": {
                    "geometry": {"sphere": {"radius": 0.6}},
                    "material": "glass_sphere"
                }
            },
            "cube": {
                "transform": {"position": [0.8, 0.5, 0], "rotation": [0, 25, 0]},
                "mesh": {
                    "geometry": {"box": {"size": [1, 1, 1]}},
                    "material": "chrome_cube"
                }
            },
            "floor": {
                "transform": {"position": [0, -0.5, 0], "rotation": [-90, 0, 0]},
                "interactive": false,
                "mesh": {
                    "geometry": {"plane": {"size": [10, 10]}},
                    "material": "floor",
                    "cast_shadows": false
                }
            }
        },
        "timeline": {"duration": 1, "loop": "once"}
    }"##;

    let scene: Scene = serde_json::from_str(scene_json).expect("parse scene");
    let Some(mut renderer) = common::renderer(&scene) else {
        return; // Skip if no GPU
    };

    let opts = RenderOptions::new(64, 64);

    // Render raster baseline
    let raster = renderer.render(0.0, opts).expect("raster render");

    // Render path traced at 2 samples per pixel
    let pt = renderer
        .render_path_traced(0.0, opts, 2, 2)
        .expect("path trace render");

    // Convert to silhouette masks and luminance
    let raster_pixels = &raster.data;
    let pt_pixels = &pt.data;
    assert_eq!(raster_pixels.len(), 64 * 64 * 4);
    assert_eq!(pt_pixels.len(), 64 * 64 * 4);

    let bg_threshold = 200; // Background is light (#e0e8f0 ≈ 224,232,240)
    let mut raster_mask = Vec::with_capacity(64 * 64);
    let mut pt_mask = Vec::with_capacity(64 * 64);
    let mut raster_lum_sum = 0.0;
    let mut pt_lum_sum = 0.0;

    for i in 0..(64 * 64) {
        let r_idx = i * 4;
        let p_idx = i * 4;

        // Silhouette: foreground if any channel below threshold
        let r_fg = raster_pixels[r_idx] < bg_threshold
            || raster_pixels[r_idx + 1] < bg_threshold
            || raster_pixels[r_idx + 2] < bg_threshold;
        let p_fg = pt_pixels[p_idx] < bg_threshold
            || pt_pixels[p_idx + 1] < bg_threshold
            || pt_pixels[p_idx + 2] < bg_threshold;

        raster_mask.push(r_fg);
        pt_mask.push(p_fg);

        // Luminance (ITU-R BT.601)
        let r_lum = 0.299 * raster_pixels[r_idx] as f32
            + 0.587 * raster_pixels[r_idx + 1] as f32
            + 0.114 * raster_pixels[r_idx + 2] as f32;
        let p_lum = 0.299 * pt_pixels[p_idx] as f32
            + 0.587 * pt_pixels[p_idx + 1] as f32
            + 0.114 * pt_pixels[p_idx + 2] as f32;

        raster_lum_sum += r_lum;
        pt_lum_sum += p_lum;
    }

    // Compute IoU (Intersection over Union) of silhouettes
    let mut intersection = 0;
    let mut union = 0;
    for i in 0..(64 * 64) {
        if raster_mask[i] && pt_mask[i] {
            intersection += 1;
        }
        if raster_mask[i] || pt_mask[i] {
            union += 1;
        }
    }

    let iou = if union > 0 {
        intersection as f32 / union as f32
    } else {
        1.0
    };

    // Compute mean luminance
    let raster_lum_mean = raster_lum_sum / (64.0 * 64.0);
    let pt_lum_mean = pt_lum_sum / (64.0 * 64.0);
    let lum_ratio = pt_lum_mean / raster_lum_mean;

    eprintln!("Silhouette IoU: {:.3}", iou);
    eprintln!(
        "Luminance: raster={:.1}, pt={:.1}, ratio={:.2}",
        raster_lum_mean, pt_lum_mean, lum_ratio
    );

    // Require IoU > 0.95 (silhouettes match)
    assert!(
        iou > 0.95,
        "Silhouette IoU {} < 0.95 (intersection={}, union={})",
        iou,
        intersection,
        union
    );

    // Require luminance within 20% (0.8 to 1.2)
    assert!(
        lum_ratio > 0.8 && lum_ratio < 1.2,
        "Luminance ratio {} outside [0.8, 1.2] (raster={:.1}, pt={:.1})",
        lum_ratio,
        raster_lum_mean,
        pt_lum_mean
    );
}
