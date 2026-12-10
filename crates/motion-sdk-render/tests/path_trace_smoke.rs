#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Smoke test for path tracing: validates render completes and produces reasonable output.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;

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
        "post": {"tone_mapping": "neutral", "bloom": 0.1, "msaa": 1},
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

    let w = 64;
    let h = 64;
    let opts = RenderOptions::new(w, h);

    eprintln!("\n=== Rendering raster baseline ===");
    let raster = renderer.render(0.0, opts).expect("raster render");

    eprintln!("=== Rendering path traced ===");
    let pt = render_path_traced(&renderer.gpu(), &scene, w, h, 4, 4).expect("path trace");

    // Create output directory
    std::fs::create_dir_all("target/path-trace-smoke").ok();

    // Save images
    raster
        .save_png("target/path-trace-smoke/raster.png")
        .expect("save raster");
    pt.save_png("target/path-trace-smoke/pathtrace.png")
        .expect("save pt");
    write_side_by_side(
        "target/path-trace-smoke/side_by_side.png",
        &raster.data,
        &pt.data,
        w,
        h,
    );

    // Compute luminance metrics
    let (raster_lum, pt_lum, iou) = compute_metrics(&raster.data, &pt.data, w, h);
    let lum_ratio = pt_lum / raster_lum.max(1.0);

    eprintln!("IoU: {:.3}, Luminance ratio: {:.2}", iou, lum_ratio);
    eprintln!("✓ Images written to target/path-trace-smoke/");

    // Validation: check IoU and luminance are reasonable
    assert!(iou >= 0.99, "IoU {:.3} < 0.99", iou);
    assert!(
        lum_ratio > 0.8 && lum_ratio < 1.2,
        "Luminance ratio {:.2} outside [0.8, 1.2]",
        lum_ratio
    );

    eprintln!("✓ IoU {:.3} >= 0.99", iou);
    eprintln!("✓ Luminance ratio {:.2} within [0.8, 1.2]", lum_ratio);
    eprintln!("\n=== Path tracing smoke test passed ===");
}

fn render_path_traced(
    gpu: &motion_sdk_render::Gpu,
    scene: &Scene,
    w: u32,
    h: u32,
    samples: u32,
    bounces: u32,
) -> Result<Image, Box<dyn std::error::Error>> {
    use motion_sdk_core::Evaluator;
    use motion_sdk_render::{path_trace::PathTracer, path_trace_scene};

    let mut eval = Evaluator::new(scene);
    let state = eval.evaluate(0.0);

    let (pt_mats, mat_names) = path_trace_scene::extract_materials(&scene.materials);
    let triangles = path_trace_scene::extract_triangles(&eval, &state, scene, &mat_names);

    let mut path_tracer = PathTracer::new(gpu, w, h, bounces, triangles, &pt_mats);

    let aspect = w as f32 / h as f32;
    let cam = motion_sdk_core::CameraState::from_spec(&scene.camera);
    let view_proj = cam.projection(aspect) * cam.view();
    let cam_pos = cam.position;

    let bg_color = [0.878, 0.909, 0.941]; // #e0e8f0 in linear
    path_tracer.trace_samples(gpu, view_proj.inverse(), cam_pos, samples, bg_color);

    read_texture_to_image(gpu, path_tracer.get_output(), w, h)
}

fn read_texture_to_image(
    gpu: &motion_sdk_render::Gpu,
    texture: &wgpu::Texture,
    w: u32,
    h: u32,
) -> Result<Image, Box<dyn std::error::Error>> {
    const ALIGN: u32 = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let bpp = 4;
    let padded_bpr = ((w * bpp + ALIGN - 1) / ALIGN) * ALIGN;
    let size = (padded_bpr * h) as u64;

    let buffer = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("readback"),
        size,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });

    let mut encoder = gpu
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor {
            label: Some("copy"),
        });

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
                bytes_per_row: Some(padded_bpr),
                rows_per_image: Some(h),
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
    gpu.device.poll(wgpu::PollType::Wait {
        submission_index: None,
        timeout: None,
    })?;
    rx.recv()??;

    let data = slice.get_mapped_range()?;
    let mut img_data = Vec::with_capacity((w * h * 4) as usize);
    for row in 0..h {
        let start = (row * padded_bpr) as usize;
        img_data.extend_from_slice(&data[start..start + (w * 4) as usize]);
    }

    Ok(Image {
        data: img_data,
        width: w,
        height: h,
    })
}

fn compute_metrics(raster: &[u8], pt: &[u8], w: u32, h: u32) -> (f32, f32, f32) {
    let mut raster_lum_sum = 0.0;
    let mut pt_lum_sum = 0.0;
    let mut intersection = 0;
    let mut union_count = 0;

    for y in 0..h {
        for x in 0..w {
            let idx = ((y * w + x) * 4) as usize;

            let r_lum = 0.2126 * (raster[idx] as f32 / 255.0).powf(2.2)
                + 0.7152 * (raster[idx + 1] as f32 / 255.0).powf(2.2)
                + 0.0722 * (raster[idx + 2] as f32 / 255.0).powf(2.2);

            let pt_lum = 0.2126 * (pt[idx] as f32 / 255.0).powf(2.2)
                + 0.7152 * (pt[idx + 1] as f32 / 255.0).powf(2.2)
                + 0.0722 * (pt[idx + 2] as f32 / 255.0).powf(2.2);

            raster_lum_sum += r_lum;
            pt_lum_sum += pt_lum;

            // Silhouette: > 0.1 luminance = foreground
            let r_fg = r_lum > 0.1;
            let pt_fg = pt_lum > 0.1;

            if r_fg && pt_fg {
                intersection += 1;
            }
            if r_fg || pt_fg {
                union_count += 1;
            }
        }
    }

    let iou = if union_count > 0 {
        intersection as f32 / union_count as f32
    } else {
        1.0
    };

    (raster_lum_sum, pt_lum_sum, iou)
}

fn write_side_by_side(path: &str, left: &[u8], right: &[u8], w: u32, h: u32) {
    let mut combined = vec![0u8; (w * 2 * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let src = ((y * w + x) * 4) as usize;
            let dst_left = ((y * w * 2 + x) * 4) as usize;
            let dst_right = ((y * w * 2 + (w + x)) * 4) as usize;
            combined[dst_left..dst_left + 4].copy_from_slice(&left[src..src + 4]);
            combined[dst_right..dst_right + 4].copy_from_slice(&right[src..src + 4]);
        }
    }
    Image {
        data: combined,
        width: w * 2,
        height: h,
    }
    .save_png(path)
    .expect("save side-by-side");
}
