#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Path tracer against the rasterizer on one small scene: the primary-hit
//! silhouette must match the raster coverage (IoU >= 0.99) and the mean
//! luminance must stay close; the CPU port must match it. Outputs go to
//! `target/path-trace-smoke/`.

mod common;

use std::path::PathBuf;

use motion_sdk_core::{CameraState, Evaluator};
use motion_sdk_render::{
    path_trace::PathTracer, path_trace_cpu, path_trace_scene, Gpu, Image, RenderOptions,
};
use motion_sdk_spec::{Background, Scene};

const W: u32 = 64;
const H: u32 = 64;

const SCENE: &str = r##"{
    "version": "0.1",
    "canvas": {"width": 64, "height": 64, "fps": 30},
    "camera": {"position": [3, 2.5, 3], "target": [0, 0.5, 0], "fov": 45},
    "lighting": {"rig": "studio_soft", "rig_intensity": 1.5},
    "environment": {
        "background": {"solid": "#e0e8f0"},
        "reflections": "studio"
    },
    "post": {"tone_mapping": "neutral", "bloom": 0.1, "msaa": 1},
    "materials": {
        "glass_sphere": {"preset": "glass"},
        "chrome_cube": {"preset": "chrome"},
        "floor": {"preset": "matte_clay", "color": "#d0d8e0"}
    },
    "nodes": {
        "sphere": {
            "transform": {"position": [-0.8, 0.6, 0]},
            "mesh": {"geometry": {"sphere": {"radius": 0.6}}, "material": "glass_sphere"}
        },
        "cube": {
            "transform": {"position": [0.8, 0.5, 0], "rotation": [0, 25, 0]},
            "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}, "material": "chrome_cube"}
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

fn out_dir() -> PathBuf {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    std::env::var_os("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join("target"))
        .join("path-trace-smoke")
}

/// The scene with every material unlit white on black and no bloom, so the
/// raster output is the rasterizer's coverage of the same geometry and camera.
fn coverage_scene(scene: &Scene) -> Scene {
    let mut json = serde_json::to_value(scene).expect("scene to json");
    for m in json["materials"]
        .as_object_mut()
        .expect("materials")
        .values_mut()
    {
        *m = serde_json::json!({"color": "#ffffff", "unlit": true});
    }
    json["environment"]["background"] = serde_json::json!({"solid": "#000000"});
    json["post"]["bloom"] = serde_json::json!(0.0);
    serde_json::from_value(json).expect("coverage scene")
}

#[test]
fn path_trace_smoke() {
    let scene: Scene = serde_json::from_str(SCENE).expect("parse scene");
    let opts = RenderOptions::new(W, H);

    let Some(mut renderer) = common::renderer(&scene) else {
        return;
    };
    let raster = renderer.render(0.0, opts).expect("raster render");
    let gpu = renderer.gpu().clone();
    drop(renderer);

    let mut cover = common::renderer(&coverage_scene(&scene)).expect("coverage renderer");
    let coverage = cover.render(0.0, opts).expect("coverage render");
    drop(cover);
    let raster_mask: Vec<bool> = coverage
        .data
        .chunks_exact(4)
        .map(|p| luma(p) > 127.5)
        .collect();

    let (pt, hit) = path_trace(&gpu, &scene, 2, 2);
    let pt_mask: Vec<bool> = hit.iter().map(|&v| v > 0).collect();

    let n = (W * H) as usize;
    let count = |m: &[bool]| m.iter().filter(|&&b| b).count();
    let raster_cov = count(&raster_mask);
    let pt_cov = count(&pt_mask);
    let intersection = (0..n).filter(|&i| raster_mask[i] && pt_mask[i]).count();
    let union = (0..n).filter(|&i| raster_mask[i] || pt_mask[i]).count();
    let iou = if union == 0 {
        1.0
    } else {
        intersection as f32 / union as f32
    };

    let mean_luma = |img: &Image| img.data.chunks_exact(4).map(luma).sum::<f32>() / n as f32;
    let raster_lum = mean_luma(&raster);
    let pt_lum = mean_luma(&pt);
    let lum_ratio = pt_lum / raster_lum;

    let dir = out_dir();
    std::fs::create_dir_all(&dir).expect("create output dir");
    raster
        .save_png(dir.join("raster.png"))
        .expect("save raster");
    pt.save_png(dir.join("pathtrace.png"))
        .expect("save path trace");
    side_by_side(&raster, &pt)
        .save_png(dir.join("side_by_side.png"))
        .expect("save side by side");
    mask_image(&raster_mask)
        .save_png(dir.join("raster_mask.png"))
        .expect("save raster mask");
    mask_image(&pt_mask)
        .save_png(dir.join("pt_mask.png"))
        .expect("save pt mask");

    eprintln!(
        "path_trace_smoke: raster coverage {raster_cov}/{n}, path trace coverage {pt_cov}/{n}"
    );
    eprintln!("path_trace_smoke: IoU {iou:.3} (intersection {intersection}, union {union})");
    eprintln!(
        "path_trace_smoke: luminance raster {raster_lum:.1}, path trace {pt_lum:.1}, ratio {lum_ratio:.2}"
    );
    eprintln!("path_trace_smoke: outputs in {}", dir.display());

    assert!(iou >= 0.99, "silhouette IoU {iou:.3} < 0.99");
    assert!(
        (0.8..1.2).contains(&lum_ratio),
        "luminance ratio {lum_ratio:.2} outside [0.8, 1.2]"
    );
    eprintln!("path_trace_smoke: PASS (IoU {iou:.3} >= 0.99, luminance ratio {lum_ratio:.2})");
}

/// The CPU port (`path_trace_cpu`, the npm `path-trace` bundle) draws the same
/// random numbers as the shader, so only float rounding separates the two.
#[test]
fn cpu_matches_gpu() {
    let scene: Scene = serde_json::from_str(SCENE).expect("parse scene");
    let Some(renderer) = common::renderer(&scene) else {
        return;
    };
    let gpu = renderer.gpu().clone();
    drop(renderer);
    let (gpu_img, _) = path_trace(&gpu, &scene, 4, 3);
    let mut opts = path_trace_cpu::CpuPathTrace::new(W, H);
    (opts.samples, opts.max_bounces) = (4, 3);
    let cpu_img = path_trace_cpu::render(&scene, &opts);

    let diffs: Vec<u8> = gpu_img
        .data
        .iter()
        .zip(&cpu_img.data)
        .map(|(a, b)| a.abs_diff(*b))
        .collect();
    let close = diffs
        .chunks_exact(4)
        .filter(|d| d.iter().all(|&c| c <= 2))
        .count() as f32
        / (W * H) as f32;
    let mean = diffs.iter().map(|&d| d as f32).sum::<f32>() / diffs.len() as f32;
    let dir = out_dir();
    std::fs::create_dir_all(&dir).expect("create output dir");
    side_by_side(&gpu_img, &cpu_img)
        .save_png(dir.join("gpu_vs_cpu.png"))
        .expect("save gpu vs cpu");
    eprintln!(
        "cpu_matches_gpu: {:.1}% of pixels within 2, mean difference {mean:.2}",
        close * 100.0
    );
    assert!(
        close >= 0.98,
        "only {:.1}% of pixels within 2 levels",
        close * 100.0
    );
    assert!(mean < 0.5, "mean channel difference {mean:.2} >= 0.5");
}

/// BT.601 luma of an sRGB8 pixel, 0..255.
fn luma(p: &[u8]) -> f32 {
    0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32
}

/// Path-traced image and the primary-hit mask, traced from the camera through
/// the BVH with the same view-projection the rasterizer uses.
fn path_trace(gpu: &Gpu, scene: &Scene, samples: u32, bounces: u32) -> (Image, Vec<u32>) {
    let scene = scene.expanded();
    let mut eval = Evaluator::new(&scene);
    let frame = eval.evaluate(0.0);

    let (materials, names) = path_trace_scene::extract_materials(&scene.materials);
    let triangles = path_trace_scene::extract_triangles(&eval, &frame, &scene, &names);
    assert!(!triangles.is_empty(), "no triangles extracted");

    let cam = frame
        .camera
        .unwrap_or_else(|| CameraState::from_spec(&scene.camera));
    let view_proj = cam.projection(W as f32 / H as f32) * cam.view();
    eprintln!(
        "path_trace_smoke: {} triangles, camera {:?} -> {:?}, view_proj diagonal [{:.3}, {:.3}, {:.3}, {:.3}]",
        triangles.len(),
        cam.position,
        cam.target,
        view_proj.x_axis.x,
        view_proj.y_axis.y,
        view_proj.z_axis.z,
        view_proj.w_axis.w
    );

    let bg = match &scene.environment.background {
        Background::Solid(c) => [
            srgb_to_linear(c.r),
            srgb_to_linear(c.g),
            srgb_to_linear(c.b),
        ],
        _ => [0.5, 0.6, 0.7],
    };

    let mut tracer = PathTracer::new(gpu, W, H, bounces, triangles, &materials);
    tracer.trace_samples(gpu, view_proj.inverse(), cam.position, samples, bg);

    let rgba = read_texture(gpu, tracer.get_output(), 4);
    let hit = read_texture(gpu, tracer.get_hit_mask(), 4);
    (
        Image {
            width: W,
            height: H,
            data: rgba,
        },
        bytemuck::cast_slice(&hit).to_vec(),
    )
}

fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Tightly packed texels of a `W`x`H` texture with `bpp` bytes per texel.
fn read_texture(gpu: &Gpu, texture: &wgpu::Texture, bpp: u32) -> Vec<u8> {
    let row = W * bpp;
    let padded =
        row.div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("path trace readback"),
        size: (padded * H) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = gpu
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(H),
            },
        },
        texture.size(),
    );
    gpu.queue.submit(Some(encoder.finish()));

    let slice = buffer.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    gpu.device
        .poll(wgpu::PollType::Wait {
            submission_index: None,
            timeout: None,
        })
        .expect("poll");
    rx.recv().expect("map callback").expect("map buffer");
    let data = slice.get_mapped_range().expect("mapped range");
    let mut out = Vec::with_capacity((row * H) as usize);
    for y in 0..H {
        let start = (y * padded) as usize;
        out.extend_from_slice(&data[start..start + row as usize]);
    }
    out
}

fn side_by_side(left: &Image, right: &Image) -> Image {
    let mut data = Vec::with_capacity((W * 2 * H * 4) as usize);
    let row = (W * 4) as usize;
    for y in 0..H as usize {
        data.extend_from_slice(&left.data[y * row..(y + 1) * row]);
        data.extend_from_slice(&right.data[y * row..(y + 1) * row]);
    }
    Image {
        width: W * 2,
        height: H,
        data,
    }
}

fn mask_image(mask: &[bool]) -> Image {
    Image {
        width: W,
        height: H,
        data: mask
            .iter()
            .flat_map(|&b| if b { [255; 4] } else { [0, 0, 0, 255] })
            .collect(),
    }
}
