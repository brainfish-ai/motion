//! End-to-end GPU tests for the opt-in `print` visual-language building blocks:
//! 1. Depth + normal + object-ID ink lines (silhouette, crease, nib pressure)
//! 2. Cel/toon upgrades (thresholds, ramp, specular cutoff, rim)
//! 3. Object-space / light-space halftone & Risograph spot-colour misregistration
//! 4. 1-bit and ordered Bayer dithering with ink/paper colours
//! 5. Pixel-art internal depth contours
//! 6. Tilt-shift DOF (screen-space & world-plane)
//! 7. Hidden-line wireframe grid & engineering blueprint occluded dashed lines
//! 8. Post-stage custom post passes (`pp_sample`, `pp_local`, `post_u`)
//! 9. Wet-street roughness-stretched reflections & raindrop ripples
//! 10. Timing `hold_fps` animate-on-twos on Timeline & Track

use motion_sdk_render::{RenderOptions, Renderer};
use motion_sdk_spec::Scene;

fn render_json(json: &str, t: f64) -> motion_sdk_render::Image {
    let scene: Scene = serde_json::from_str(json).expect("valid scene json");
    let mut r = Renderer::new(&scene).expect("headless renderer");
    r.render(t, RenderOptions::new(160, 90))
        .expect("render frame")
}

fn diff_ratio(a: &motion_sdk_render::Image, b: &motion_sdk_render::Image) -> f32 {
    assert_eq!(a.data.len(), b.data.len());
    let mut changed = 0usize;
    let pixels = a.data.len() / 4;
    for i in 0..pixels {
        let p = i * 4;
        let d = (a.data[p] as i32 - b.data[p] as i32).abs()
            + (a.data[p + 1] as i32 - b.data[p + 1] as i32).abs()
            + (a.data[p + 2] as i32 - b.data[p + 2] as i32).abs();
        if d > 12 {
            changed += 1;
        }
    }
    changed as f32 / pixels.max(1) as f32
}

#[test]
fn depth_normal_ink_draws_contours_on_3d_forms() {
    let base = r##"{
        "environment": { "background": { "solid": "#f4efe4" } },
        "materials": { "clay": { "color": "#e07a5f", "shading": "toon", "bands": 3 } },
        "nodes": {
            "a": { "mesh": { "geometry": { "sphere": { "radius": 1.0 } }, "material": "clay" }, "transform": { "position": [-0.5, 0, 0] } },
            "b": { "mesh": { "geometry": { "box": { "size": [1.2, 1.2, 1.2] } }, "material": "clay" }, "transform": { "position": [0.7, -0.1, 0.3], "rotation": [15, 32, 0] } }
        },
        "post": { "bloom": 0, "vignette": 0, "stylise": { "ink": 0.0, "ink_mode": "depth_normal" } }
    }"##;
    let inked = base.replace(
        r##""ink": 0.0, "ink_mode": "depth_normal""##,
        r##""ink": 1.0, "ink_mode": "depth_normal", "ink_width": 2.5, "ink_pressure": 0.6, "ink_color": "#0d0d12""##,
    );
    let a = render_json(base, 0.0);
    let b = render_json(&inked, 0.0);
    assert!(
        diff_ratio(&a, &b) > 0.02,
        "depth_normal ink should visibly draw silhouette & crease contours"
    );
}

#[test]
fn cel_explicit_thresholds_specular_and_rim_render() {
    let json = r##"{
        "environment": { "background": { "solid": "#1e1633" } },
        "lighting": { "lights": { "sun": { "directional": { "direction": [-0.6, -0.8, -0.5], "intensity": 2.2 } } } },
        "materials": {
            "hero": {
                "color": "#d63031",
                "cel": {
                    "thresholds": [0.184, 0.689],
                    "shadow_color": "#4b1224",
                    "specular_cutoff": 0.588,
                    "specular_strength": 0.6,
                    "rim": 0.45,
                    "rim_threshold": 0.62,
                    "rim_color": "#ffeaa7"
                }
            }
        },
        "nodes": {
            "s": { "mesh": { "geometry": { "sphere": { "radius": 1.2 } }, "material": "hero" } }
        },
        "post": { "bloom": 0, "vignette": 0 }
    }"##;
    let img = render_json(json, 0.0);
    let non_bg = img.data.chunks_exact(4).filter(|px| px[0] > 80).count();
    assert!(non_bg > 500, "cel hero sphere should render visibly");
}

#[test]
fn one_bit_bayer8_produces_strictly_two_colours() {
    let json = r##"{
        "environment": { "background": { "solid": "#121a24" } },
        "materials": { "m": { "color": "#cccccc" } },
        "nodes": {
            "s": { "mesh": { "geometry": { "sphere": { "radius": 1.3 } }, "material": "m" } }
        },
        "post": {
            "bloom": 0, "vignette": 0, "tone_mapping": "none",
            "stylise": {
                "dither": 1.0,
                "dither_mode": "one_bit_bayer8",
                "dither_scale": 2.0,
                "dither_ink": "#0c131a",
                "dither_paper": "#f5f1e4"
            }
        }
    }"##;
    let img = render_json(json, 0.0);
    let mut dark = 0usize;
    let mut light = 0usize;
    let mut mid = 0usize;
    for px in img.data.chunks_exact(4) {
        let l = (px[0] as u32 + px[1] as u32 + px[2] as u32) / 3;
        if l < 55 {
            dark += 1;
        } else if l > 200 {
            light += 1;
        } else {
            mid += 1;
        }
    }
    assert!(
        dark > 1000 && light > 500,
        "expected both ink & paper pixels"
    );
    assert_eq!(mid, 0, "1-bit Bayer dither must produce strictly 2 tones");
}

#[test]
fn object_halftone_and_riso_misregistration_render() {
    let riso = r##"{
        "environment": { "background": { "solid": "#faf5db" } },
        "materials": {
            "a": { "color": "#3a5ed7", "shading": "toon", "bands": 3 },
            "b": { "color": "#c43585", "shading": "toon", "bands": 3 }
        },
        "nodes": {
            "s1": { "mesh": { "geometry": { "sphere": { "radius": 1.0 } }, "material": "a" }, "transform": { "position": [-0.5, 0, 0] } },
            "s2": { "mesh": { "geometry": { "box": { "size": [1.1, 1.1, 1.1] } }, "material": "b" }, "transform": { "position": [0.6, 0, 0.2] } }
        },
        "post": {
            "bloom": 0, "vignette": 0,
            "stylise": {
                "halftone": 0.65,
                "halftone_mode": "object",
                "halftone_scale": 8.0,
                "riso": {
                    "paper": "#faf5db",
                    "ink_a": "#3a5ed7",
                    "offset_a": [-2.0, 1.0],
                    "ink_b": "#c43585",
                    "offset_b": [2.0, -1.0],
                    "overprint": 1.1,
                    "grain": 0.3
                }
            }
        }
    }"##;
    let img = render_json(riso, 0.0);
    assert_eq!(img.data.len(), 160 * 90 * 4);
}

#[test]
fn pixel_art_depth_contour_and_tilt_shift_render() {
    let px = r##"{
        "environment": { "background": { "solid": "#f8decb" } },
        "camera": { "projection": "orthographic", "ortho_height": 5.0, "position": [6, 5, 6], "target": [0, 0, 0] },
        "materials": { "m": { "color": "#c95b45", "shading": "toon", "bands": 3 } },
        "nodes": {
            "a": { "mesh": { "geometry": { "box": { "size": [2, 1, 2] } }, "material": "m" } },
            "b": { "mesh": { "geometry": { "box": { "size": [1, 2, 1] } }, "material": "m" }, "transform": { "position": [0.5, 1.0, 0.4] } }
        },
        "post": {
            "bloom": 0, "vignette": 0,
            "pixel_art": { "size": 2, "supersample": 1, "depth_contour": 0.9, "depth_threshold": 0.03, "contour_color": "#261c18" }
        }
    }"##;
    let img = render_json(px, 0.0);
    assert_eq!(img.width, 160);

    let ts = r##"{
        "environment": { "background": { "solid": "#dde8f0" } },
        "materials": { "m": { "color": "#e67e22" } },
        "nodes": {
            "ground": { "mesh": { "geometry": { "plane": { "size": [12, 12] } }, "material": "m" }, "transform": { "rotation": [-90, 0, 0] } }
        },
        "post": {
            "bloom": 0, "vignette": 0,
            "dof": { "distance": 6.0, "aperture": 1.8, "max_blur": 0.04, "range": 0.1, "tilt": [0.08, 0.65], "tilt_center": [0.5, 0.5] }
        }
    }"##;
    let img2 = render_json(ts, 0.0);
    assert_eq!(img2.height, 90);
}

#[test]
fn hidden_line_grid_blueprint_and_post_stage_pass_render() {
    let bp = r##"{
        "environment": { "background": { "solid": "#0e488e" } },
        "materials": {
            "wire": {
                "hidden_line": {
                    "mode": "blueprint",
                    "color": "#ffffff",
                    "fill": "#0e488e",
                    "divisions": [16, 8],
                    "width": 1.4,
                    "glow": 1.1,
                    "back_color": "#8cbcf2",
                    "dash": [6, 4]
                }
            }
        },
        "nodes": {
            "torus": { "mesh": { "geometry": { "torus": { "radius": 1.0, "tube": 0.3 } }, "material": "wire" } }
        },
        "post": {
            "bloom": 0, "vignette": 0,
            "passes": [{
                "name": "glitch-test",
                "stage": "post",
                "params": [0.02, 10.0],
                "wgsl": "let r = pp_sample(uv + vec2<f32>(post_u.p0.x, 0.0)).r; let b = pp_sample(uv - vec2<f32>(post_u.p0.x, 0.0)).b; color = vec3<f32>(r, color.g, b);"
            }]
        }
    }"##;
    let img = render_json(bp, 0.5);
    assert_eq!(img.data.len(), 160 * 90 * 4);
}

#[test]
fn wet_street_and_hold_fps_on_twos() {
    let wet = r##"{
        "environment": { "background": { "solid": "#05070e" } },
        "materials": {
            "road": { "color": "#10141c", "roughness": 0.15, "water": { "waves": 0.1, "scale": 1.5, "speed": 1.0, "reflect": 1.0, "roughness_stretch": 1.8, "ripples": 1.0, "puddles": 0.65 } },
            "neon": { "color": "#ff2a6d", "emissive": "#ff2a6d", "emissive_intensity": 5.0, "unlit": true }
        },
        "nodes": {
            "street": { "mesh": { "geometry": { "plane": { "size": [20, 20] } }, "material": "road" }, "transform": { "rotation": [-90, 0, 0] } },
            "sign": { "mesh": { "geometry": { "box": { "size": [1.8, 0.6, 0.15] } }, "material": "neon" }, "transform": { "position": [0, 1.5, -2] } }
        },
        "timeline": {
            "duration": 2.0,
            "hold_fps": 12.0,
            "tracks": {
                "move": {
                    "target": "sign",
                    "property": "position",
                    "keyframes": [
                        { "t": 0.0, "value": [-1, 1.5, -2] },
                        { "t": 2.0, "value": [1, 1.5, -2] }
                    ]
                }
            }
        }
    }"##;
    let scene: Scene = serde_json::from_str(wet).unwrap();
    // 12 fps hold -> t=0.0 and t=0.04s both quantize to 0.0s; t=0.09s steps to 1/12s.
    assert!((scene.timeline.local_time(0.0) - scene.timeline.local_time(0.04)).abs() < 1e-9);
    assert!((scene.timeline.local_time(0.09) - (1.0 / 12.0)).abs() < 1e-6);
    let img = render_json(wet, 0.5);
    assert_eq!(img.data.len(), 160 * 90 * 4);
}
