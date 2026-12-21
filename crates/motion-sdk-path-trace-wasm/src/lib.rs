//! # motion-sdk-path-trace-wasm
//!
//! The CPU path tracer ([`motion_sdk_render::path_trace_cpu`]) for
//! JavaScript: the opt-in `path-trace` wasm bundle that
//! `@motion-sdk/core/path-trace` loads. It needs no GPU, canvas or DOM, so
//! it runs the same in Node and in browsers, and no player bundle links it.
//!
//! ```js
//! const still = render(sceneJson, 512, 512, 64, 4, 0, new Float32Array());
//! still.width; still.height; still.rgba(); still.png(); still.free();
//! ```
//!
//! Option handling lives in [`trace`], which is plain Rust and tested
//! natively; only the bindings in `web` are wasm-specific.

#[cfg(target_arch = "wasm32")]
mod web;

use glam::Vec3;
use motion_sdk_render::path_trace_cpu::{self, CameraOverride, CpuPathTrace, MAX_SIZE};
use motion_sdk_render::Image;
use motion_sdk_spec::{validate_str, Mode, Severity};

/// Most samples per pixel one call takes.
pub const MAX_SAMPLES: u32 = 65_536;
/// Longest path in bounces.
pub const MAX_BOUNCES: u32 = 64;

/// Path trace scene JSON into an sRGB RGBA8 image.
///
/// - `width` / `height`: output size; 0 takes the scene's `canvas` size.
/// - `samples`: samples per pixel, `1..=MAX_SAMPLES`.
/// - `max_bounces`: bounces per path, `1..=MAX_BOUNCES`.
/// - `time`: scene time in seconds.
/// - `camera`: empty, or `[px, py, pz, tx, ty, tz, fov]` replacing the
///   camera's position, target and vertical field of view (degrees); a NaN
///   keeps the scene's value for its field.
///
/// Fails with one line per error (`code /path: message (fix: ...)`) when
/// the scene does not parse; warnings never block a render.
pub fn trace(
    scene: &str,
    width: u32,
    height: u32,
    samples: u32,
    max_bounces: u32,
    time: f64,
    camera: &[f32],
) -> Result<Image, String> {
    if !(1..=MAX_SAMPLES).contains(&samples) {
        return Err(format!("samples must be 1..={MAX_SAMPLES}, got {samples}"));
    }
    if !(1..=MAX_BOUNCES).contains(&max_bounces) {
        return Err(format!(
            "bounces must be 1..={MAX_BOUNCES}, got {max_bounces}"
        ));
    }
    if !time.is_finite() || time < 0.0 {
        return Err(format!("time must be a finite number >= 0, got {time}"));
    }
    let camera = camera_override(camera)?;
    let validated = validate_str(scene, Mode::Streaming);
    let Some(scene) = validated.scene else {
        let errors: Vec<String> = validated
            .report
            .issues
            .iter()
            .filter(|i| i.severity == Severity::Error)
            .map(|i| {
                format!(
                    "{} {}: {} (fix: {})",
                    i.code,
                    if i.path.is_empty() { "/" } else { &i.path },
                    i.message,
                    i.suggested_fix
                )
            })
            .collect();
        return Err(errors.join("\n"));
    };
    let width = if width == 0 {
        scene.canvas.width
    } else {
        width
    };
    let height = if height == 0 {
        scene.canvas.height
    } else {
        height
    };
    if !(1..=MAX_SIZE).contains(&width) || !(1..=MAX_SIZE).contains(&height) {
        return Err(format!(
            "width and height must be 1..={MAX_SIZE}, got {width}x{height}"
        ));
    }
    Ok(path_trace_cpu::render(
        &scene,
        &CpuPathTrace {
            width,
            height,
            samples,
            max_bounces,
            time,
            camera,
        },
    ))
}

fn camera_override(c: &[f32]) -> Result<CameraOverride, String> {
    match c {
        [] => Ok(CameraOverride::default()),
        [px, py, pz, tx, ty, tz, fov] => {
            let vec = |x: f32, y: f32, z: f32, name: &str| {
                let v = [x, y, z];
                if v.iter().all(|c| c.is_nan()) {
                    Ok(None)
                } else if v.iter().all(|c| c.is_finite()) {
                    Ok(Some(Vec3::from(v)))
                } else {
                    Err(format!("camera {name} must be three finite numbers"))
                }
            };
            let fov = match *fov {
                f if f.is_nan() => None,
                f if f > 0.0 && f < 180.0 => Some(f),
                f => return Err(format!("camera fov must be in (0, 180) degrees, got {f}")),
            };
            Ok(CameraOverride {
                position: vec(*px, *py, *pz, "position")?,
                target: vec(*tx, *ty, *tz, "target")?,
                fov,
            })
        }
        _ => Err(format!(
            "camera takes 7 numbers [px, py, pz, tx, ty, tz, fov], got {}",
            c.len()
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORB: &str = r##"{
        "canvas": {"width": 40, "height": 24},
        "camera": {"position": [0, 1, 4], "target": [0, 0.5, 0]},
        "materials": {"clay": {"preset": "matte_clay", "color": "#c06040"}},
        "prefabs": {"orb": {"nodes": {"ball": {"mesh": {"geometry": {"sphere": {"radius": 0.6}}, "material": "clay"}}}}},
        "nodes": {"orb": {"use": "orb", "transform": {"position": [0, 0.6, 0]}}}
    }"##;

    #[test]
    fn zero_size_takes_the_canvas_and_prefabs_expand() {
        let img = trace(ORB, 0, 0, 2, 2, 0.0, &[]).unwrap();
        assert_eq!((img.width, img.height), (40, 24));
        let sky = trace("{}", 1, 1, 1, 1, 0.0, &[]).unwrap().pixel(0, 0);
        assert_ne!(img.pixel(20, 12), sky, "the prefab's ball fills the centre");
        assert_eq!(&img.encode_png()[..8], b"\x89PNG\r\n\x1a\n");
    }

    #[test]
    fn same_input_same_pixels() {
        let a = trace(ORB, 16, 16, 3, 3, 0.0, &[]).unwrap();
        assert_eq!(a, trace(ORB, 16, 16, 3, 3, 0.0, &[]).unwrap());
    }

    #[test]
    fn nan_keeps_camera_fields() {
        let nan = f32::NAN;
        let kept = trace(ORB, 16, 16, 1, 2, 0.0, &[nan; 7]).unwrap();
        assert_eq!(kept, trace(ORB, 16, 16, 1, 2, 0.0, &[]).unwrap());
        let wide = [nan, nan, nan, nan, nan, nan, 90.0];
        assert_ne!(kept, trace(ORB, 16, 16, 1, 2, 0.0, &wide).unwrap());
    }

    #[test]
    fn bad_input_is_rejected_with_a_reason() {
        let err = trace(
            r#"{"nodes": {"a": {"mesh": {"geometry": {"spher": {}}}}}}"#,
            8,
            8,
            1,
            1,
            0.0,
            &[],
        )
        .unwrap_err();
        assert!(err.contains("/nodes/a") && err.contains("fix:"), "{err}");
        assert!(trace("{", 8, 8, 1, 1, 0.0, &[])
            .unwrap_err()
            .contains("invalid_json"));
        assert!(trace("{}", 8, 8, 0, 1, 0.0, &[])
            .unwrap_err()
            .contains("samples"));
        assert!(trace("{}", 8, 8, 1, 65, 0.0, &[])
            .unwrap_err()
            .contains("bounces"));
        assert!(trace("{}", 8, MAX_SIZE + 1, 1, 1, 0.0, &[])
            .unwrap_err()
            .contains("height"));
        assert!(trace("{}", 8, 8, 1, 1, -1.0, &[])
            .unwrap_err()
            .contains("time"));
        assert!(trace("{}", 8, 8, 1, 1, 0.0, &[1.0])
            .unwrap_err()
            .contains("7 numbers"));
        let inf = [
            f32::INFINITY,
            0.0,
            0.0,
            f32::NAN,
            f32::NAN,
            f32::NAN,
            f32::NAN,
        ];
        assert!(trace("{}", 8, 8, 1, 1, 0.0, &inf)
            .unwrap_err()
            .contains("position"));
    }
}
