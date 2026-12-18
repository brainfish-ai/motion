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

#[test]
fn gtao_and_contact_shadows_darken_crevices() {
    let base = r##"{
        "camera": { "position": [0, 2.2, 4.5], "target": [0, 0.4, 0] },
        "environment": { "background": { "solid": "#8090a0" } },
        "lighting": {
            "rig": null,
            "lights": {
                "amb": { "ambient": { "color": "#ffffff", "intensity": 0.65 } },
                "sun": { "directional": { "color": "#fff5e0", "intensity": 1.8, "direction": [-0.6, -1.0, -0.4], "cast_shadows": false } }
            }
        },
        "materials": { "m": { "color": "#e8e4dc", "roughness": 0.85 } },
        "nodes": {
            "floor": { "mesh": { "geometry": { "plane": { "size": [10, 10] } }, "material": "m" }, "transform": { "rotation": [-90, 0, 0] } },
            "cube": { "mesh": { "geometry": { "box": { "size": [1.2, 1.2, 1.2] } }, "material": "m" }, "transform": { "position": [0, 0.6, 0] } }
        },
        "post": { "bloom": 0, "vignette": 0, "tone_mapping": "neutral"__AO__ }
    }"##;
    let flat = render_json(&base.replace("__AO__", ""), 0.0);
    let occluded = render_json(
        &base.replace(
            "__AO__",
            r#", "ao": { "strength": 1.4, "radius": 1.2, "bias": 0.03, "power": 1.6, "contact_shadows": 0.8, "contact_length": 0.8 }"#,
        ),
        0.0,
    );
    let mean = |img: &motion_sdk_render::Image| -> f64 {
        img.data
            .chunks_exact(4)
            .map(|p| p[0] as f64 + p[1] as f64 + p[2] as f64)
            .sum::<f64>()
            / (img.data.len() as f64 / 4.0)
    };
    assert!(
        mean(&occluded) < mean(&flat) - 1.5,
        "expected GTAO + contact shadows to darken crevices: flat={} occluded={}",
        mean(&flat),
        mean(&occluded)
    );
}

#[test]
fn pcss_soft_shadows_and_volumetric_height_fog_render() {
    let scene_tpl = r##"{
        "camera": { "position": [0, 2.6, 6.2], "target": [0, 0.8, -1.0] },
        "environment": {
            "background": { "solid": "#d8e4ec" },
            "fog": {
                "color": "#e8eff4",
                "density": 0.14,
                "height": 0.3,
                "height_falloff": 1.4,
                "start": 1.0,
                "max_opacity": 0.82,
                "shafts": 1.2,
                "shaft_color": "#ffe2a8",
                "anisotropy": 0.72
            }
        },
        "lighting": {
            "rig": null,
            "shadows": { "softness": 1.5, "strength": 0.9, "light_size": __LS__ },
            "lights": {
                "amb": { "ambient": { "color": "#b0c4d8", "intensity": 0.45 } },
                "sun": { "directional": { "color": "#fff0cc", "intensity": 2.4, "direction": [-0.5, -0.7, -0.4], "cast_shadows": true } }
            }
        },
        "materials": { "m": { "color": "#909aa4", "roughness": 0.8 } },
        "nodes": {
            "floor": { "mesh": { "geometry": { "plane": { "size": [18, 18] } }, "material": "m" }, "transform": { "rotation": [-90, 0, 0] } },
            "pillar": { "mesh": { "geometry": { "box": { "size": [0.9, 3.2, 0.9] } }, "material": "m" }, "transform": { "position": [-0.8, 1.6, -1.2] } }
        },
        "post": { "bloom": 0, "vignette": 0, "tone_mapping": "filmic" }
    }"##;
    let pcf = render_json(&scene_tpl.replace("__LS__", "0.0"), 0.0);
    let pcss = render_json(&scene_tpl.replace("__LS__", "3.5"), 0.0);
    let count_diff = |a: &motion_sdk_render::Image, b: &motion_sdk_render::Image| -> usize {
        a.data
            .chunks_exact(4)
            .zip(b.data.chunks_exact(4))
            .filter(|(a, b)| {
                a[0].abs_diff(b[0]) > 2 || a[1].abs_diff(b[1]) > 2 || a[2].abs_diff(b[2]) > 2
            })
            .count()
    };
    let diff = count_diff(&pcf, &pcss);
    // WebGL2 shaders draw PCSS lights with plain PCF.
    assert!(
        cfg!(feature = "webgl") || diff >= 10,
        "expected PCSS penumbra to soften shadow boundary vs PCF (diff={diff})"
    );
    let no_fog = render_json(
        &scene_tpl
            .replace("__LS__", "3.5")
            .replace("\"density\": 0.14", "\"density\": 0.0")
            .replace("\"shafts\": 1.2", "\"shafts\": 0.0"),
        0.0,
    );
    let fog_diff = count_diff(&pcss, &no_fog);
    assert!(
        fog_diff > 500,
        "expected atmospheric height fog + light shafts to render (fog_diff={fog_diff})"
    );
}

#[test]
fn filmic_reinhard_cdl_and_lut_presets_grade_distinctly() {
    let tpl = r##"{
        "environment": { "background": { "solid": "#604838" } },
        "materials": { "m": { "color": "#e88848", "roughness": 0.45 } },
        "nodes": {
            "s": { "mesh": { "geometry": { "sphere": { "radius": 1.1 } }, "material": "m" } }
        },
        "post": { "bloom": 0, "vignette": 0, "tone_mapping": "__TM__"__GR__ }
    }"##;
    let filmic = render_json(&tpl.replace("__TM__", "filmic").replace("__GR__", ""), 0.0);
    let teal = render_json(
        &tpl.replace("__TM__", "reinhard").replace(
            "__GR__",
            r#", "grade": { "contrast": 1.05, "saturation": 0.85, "lift": [-0.02, 0.01, 0.03], "gamma": [0.95, 1.02, 1.08], "gain": [0.9, 1.0, 1.1], "split_balance": -0.2, "lut": "teal_noir", "lut_strength": 1.0 }"#,
        ),
        0.0,
    );
    let avg_rb = |img: &motion_sdk_render::Image| -> (f64, f64) {
        let n = (img.data.len() / 4) as f64;
        let r = img.data.chunks_exact(4).map(|p| p[0] as f64).sum::<f64>() / n;
        let b = img.data.chunks_exact(4).map(|p| p[2] as f64).sum::<f64>() / n;
        (r, b)
    };
    let (fr, fb) = avg_rb(&filmic);
    let (tr, tb) = avg_rb(&teal);
    assert!(
        tb - tr > fb - fr + 8.0,
        "expected teal_noir + cool lift/gain to shift blue vs red: filmic=({fr:.1},{fb:.1}) teal=({tr:.1},{tb:.1})"
    );
}

#[test]
fn cel_normal_smooth_and_ink_material_id_crease_angle_render() {
    let cel_tpl = r##"{
        "environment": { "background": { "solid": "#d8dce2" } },
        "lighting": {
            "rig": null,
            "lights": {
                "sun": { "directional": { "color": "#ffffff", "intensity": 2.2, "direction": [-0.6, -0.7, -0.4] } }
            }
        },
        "materials": {
            "m": {
                "color": "#4870b8",
                "shading": "toon",
                "cel": { "thresholds": [0.25, 0.72], "softness": 0.02, "normal_smooth": __NS__ }
            }
        },
        "nodes": {
            "s": { "mesh": { "geometry": { "sphere": { "radius": 1.15 } }, "material": "m" } }
        },
        "post": { "bloom": 0, "vignette": 0, "tone_mapping": "none" }
    }"##;
    let raw = render_json(&cel_tpl.replace("__NS__", "0.0"), 0.0);
    let smooth = render_json(&cel_tpl.replace("__NS__", "0.85"), 0.0);
    let cel_diff = raw
        .data
        .chunks_exact(4)
        .zip(smooth.data.chunks_exact(4))
        .filter(|(a, b)| {
            a[0].abs_diff(b[0]) > 4 || a[1].abs_diff(b[1]) > 4 || a[2].abs_diff(b[2]) > 4
        })
        .count();
    assert!(
        cel_diff > 50,
        "expected cel.normal_smooth to shift cel band distribution (cel_diff={cel_diff})"
    );

    let ink_tpl = r##"{
        "environment": { "background": { "solid": "#f0eee8" } },
        "materials": {
            "a": { "color": "#d6d2c8", "shading": "flat" },
            "b": { "color": "#d6d2c8", "shading": "flat" }
        },
        "nodes": {
            "left": { "mesh": { "geometry": { "box": { "size": [1.0, 1.4, 0.6] } }, "material": "a" }, "transform": { "position": [-0.5, 0, 0] } },
            "right": { "mesh": { "geometry": { "box": { "size": [1.0, 1.4, 0.6] } }, "material": "b" }, "transform": { "position": [0.5, 0, 0] } }
        },
        "post": {
            "bloom": 0,
            "vignette": 0,
            "tone_mapping": "none",
            "stylise": {
                "ink": 1.0,
                "ink_mode": "depth_normal",
                "ink_width": 2.5,
                "ink_color": "#101018",
                "ink_id": false,
                "ink_material_id": __MAT_ID__,
                "ink_crease": 1.0,
                "ink_crease_angle": 65.0
            }
        }
    }"##;
    let no_mat = render_json(&ink_tpl.replace("__MAT_ID__", "false"), 0.0);
    let with_mat = render_json(&ink_tpl.replace("__MAT_ID__", "true"), 0.0);
    let dark_px = |img: &motion_sdk_render::Image| -> usize {
        img.data
            .chunks_exact(4)
            .filter(|p| p[0] < 45 && p[1] < 45 && p[2] < 55)
            .count()
    };
    assert!(
        dark_px(&with_mat) > dark_px(&no_mat) + 20,
        "expected ink_material_id to ink the seam between distinct materials (no_mat={}, with_mat={})",
        dark_px(&no_mat),
        dark_px(&with_mat)
    );
}
