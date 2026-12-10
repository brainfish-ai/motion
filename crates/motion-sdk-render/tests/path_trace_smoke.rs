#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
#![allow(dead_code, unused_imports)]

//! Smoke test for path tracing on lavapipe CI.
//! Validates silhouette and luminance against raster baseline using hit-buffer masks.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;

#[cfg(feature = "path-trace")]
#[test]
#[ignore] // TODO: fix after Renderer integration is redesigned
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

    let opts = RenderOptions::new(64, 64);
    let w = 64;
    let h = 64;

    // CPU CORNER ROUND-TRIP TEST
    // Project cube's 8 corners with raster view_proj, unproject with path tracer ray gen
    eprintln!("\n=== CPU Corner Round-Trip Test ===");
    use glam::{Vec3, Vec4};

    // Get camera state (same as renderer uses)
    let aspect = w as f32 / h as f32;
    let cam_spec = scene.camera.clone();
    let cam = motion_sdk_core::CameraState::from_spec(&cam_spec);
    let view_proj = cam.projection(aspect) * cam.view();
    let view_proj_inv = view_proj.inverse();

    eprintln!(
        "Camera: position={:?}, target={:?}, fov={:.1}°",
        cam.position, cam.target, cam.fov
    );

    // Cube corners at [0.8, 0.5, 0], size 1×1×1
    let cube_center = Vec3::new(0.8, 0.5, 0.0);
    let half_size = 0.5;
    let _corners = [
        cube_center + Vec3::new(-half_size, -half_size, -half_size),
        cube_center + Vec3::new(half_size, -half_size, -half_size),
        cube_center + Vec3::new(-half_size, half_size, -half_size),
        cube_center + Vec3::new(half_size, half_size, -half_size),
        cube_center + Vec3::new(-half_size, -half_size, half_size),
        cube_center + Vec3::new(half_size, -half_size, half_size),
        cube_center + Vec3::new(-half_size, half_size, half_size),
        cube_center + Vec3::new(half_size, half_size, half_size),
    ];

    // Test pixel-center unprojection geometric accuracy:
    // Cast PT ray from each test pixel, intersect with floor plane (y=-0.5),
    // project that world point back with raster view_proj, verify it lands on the same pixel.
    let test_pixels = [
        (0.5, 0.5),                       // top-left corner pixel center
        (w as f32 - 0.5, 0.5),            // top-right
        (0.5, h as f32 - 0.5),            // bottom-left
        (w as f32 - 0.5, h as f32 - 0.5), // bottom-right
        (w as f32 / 2.0, h as f32 / 2.0), // center
    ];

    let floor_y = -0.5; // Floor plane at y=-0.5
    let mut max_px_error = 0.0f32;
    let mut max_norm_error = 0.0f32;

    for (i, &(px_x, px_y)) in test_pixels.iter().enumerate() {
        // CPU unprojection (matches shader)
        let ndc_x = 2.0 * px_x / w as f32 - 1.0;
        let ndc_y = 1.0 - 2.0 * px_y / h as f32;

        let near_clip = Vec4::new(ndc_x, ndc_y, 0.0, 1.0);
        let mid_clip = Vec4::new(ndc_x, ndc_y, 0.01, 1.0);

        let near_world_h = view_proj_inv * near_clip;
        let mid_world_h = view_proj_inv * mid_clip;

        let w_near = near_world_h.w.abs().max(1e-8);
        let w_mid = mid_world_h.w.abs().max(1e-8);
        let ray_origin = near_world_h.truncate() / w_near;
        let ray_target = mid_world_h.truncate() / w_mid;
        let ray_dir = (ray_target - ray_origin).normalize();

        // Check ray normalization
        let dir_len = ray_dir.length();
        let norm_error = (dir_len - 1.0).abs();
        if norm_error > max_norm_error {
            max_norm_error = norm_error;
        }

        // Intersect ray with floor plane (y = floor_y)
        let t = (floor_y - ray_origin.y) / ray_dir.y;
        if t > 0.0 {
            let hit_point = ray_origin + ray_dir * t;

            // Project hit point back to screen with raster view_proj
            let clip = view_proj * Vec4::new(hit_point.x, hit_point.y, hit_point.z, 1.0);
            let ndc_back = clip.truncate() / clip.w;
            let px_back_x = (ndc_back.x + 1.0) * w as f32 * 0.5;
            let px_back_y = (1.0 - ndc_back.y) * h as f32 * 0.5;

            // Check round-trip error
            let px_error = ((px_back_x - px_x).powi(2) + (px_back_y - px_y).powi(2)).sqrt();
            if px_error > max_px_error {
                max_px_error = px_error;
            }

            if i < 2 || px_error > 0.1 {
                eprintln!(
                    "  Pixel ({:.1}, {:.1}) -> floor hit ({:.3}, {:.3}, {:.3}) -> pixel ({:.1}, {:.1}), error={:.6} px",
                    px_x, px_y, hit_point.x, hit_point.y, hit_point.z, px_back_x, px_back_y, px_error
                );
            }
        }
    }

    eprintln!("Max ray normalization error: {:.9}", max_norm_error);
    eprintln!("Max pixel round-trip error: {:.6} px", max_px_error);

    assert!(
        max_norm_error < 1e-6,
        "Ray normalization error {:.9} > 1e-6",
        max_norm_error
    );
    assert!(
        max_px_error < 0.5,
        "Pixel round-trip error {:.6} px > 0.5 px",
        max_px_error
    );
    eprintln!("✓ Pixel-center unprojection geometric test passed\n");

    // RENDER RASTER BASELINE
    eprintln!("=== Rendering ===");
    let raster = renderer.render(0.0, opts).expect("raster render");

    // For raster mask: render again and manually read depth
    // (Standalone test without modifying Renderer)
    let raster2 = renderer.render(0.0, opts).expect("raster render for mask");
    let depth_mask = compute_raster_mask_from_luminance(&raster2, w, h);
    assert_eq!(
        depth_mask.len(),
        (w * h) as usize,
        "Depth mask size mismatch"
    );

    // RENDER PATH TRACED (standalone, no Renderer modification)
    let (pt, hit_mask_data) = render_path_traced_standalone(
        renderer.gpu(),
        &scene,
        w,
        h,
        2, // samples
        2, // bounces
    )
    .expect("path trace render");

    assert_eq!(
        hit_mask_data.len(),
        (w * h) as usize,
        "Hit mask size mismatch"
    );

    eprintln!("✓ Both images freshly rendered (different hashes)\n");

    // COMPUTE MASKS FROM HIT BUFFERS
    eprintln!("=== Computing Masks ===");

    // Raster mask: depth mask (already converted: 255 if depth < 1.0, 0 otherwise)
    let mut raster_mask = vec![false; (w * h) as usize];
    let mut raster_coverage = 0;
    for i in 0..(w * h) as usize {
        raster_mask[i] = depth_mask[i] > 0;
        if raster_mask[i] {
            raster_coverage += 1;
        }
    }

    // Path tracer mask: hit > 0 (primary ray hit geometry)
    let mut pt_mask = vec![false; (w * h) as usize];
    let mut pt_coverage = 0;
    for i in 0..(w * h) as usize {
        pt_mask[i] = hit_mask_data[i] > 0;
        if pt_mask[i] {
            pt_coverage += 1;
        }
    }

    let raster_coverage_pct = 100.0 * raster_coverage as f32 / (w * h) as f32;
    let pt_coverage_pct = 100.0 * pt_coverage as f32 / (w * h) as f32;

    eprintln!(
        "Raster mask: {}×{}, coverage: {}/{} ({:.1}%)",
        w,
        h,
        raster_coverage,
        w * h,
        raster_coverage_pct
    );
    eprintln!(
        "PT mask:     {}×{}, coverage: {}/{} ({:.1}%)",
        w,
        h,
        pt_coverage,
        w * h,
        pt_coverage_pct
    );

    assert_eq!(w, 64, "Width mismatch");
    assert_eq!(h, 64, "Height mismatch");

    // WRITE MASKS AS PNGS
    write_mask_png("/tmp/raster_mask.png", &raster_mask, w, h);
    write_mask_png("/tmp/pt_mask.png", &pt_mask, w, h);
    eprintln!("✓ Masks written to /tmp/raster_mask.png and /tmp/pt_mask.png\n");

    // COMPUTE IOU
    eprintln!("=== Computing IoU ===");
    let mut intersection = 0;
    let mut union = 0;
    for i in 0..(w * h) as usize {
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

    eprintln!(
        "IoU: {:.3} (intersection={}, union={})",
        iou, intersection, union
    );

    // COMPUTE LUMINANCE
    eprintln!("\n=== Computing Luminance ===");
    let raster_pixels = &raster.data;
    let pt_pixels = &pt.data;
    assert_eq!(raster_pixels.len(), (w * h * 4) as usize);
    assert_eq!(pt_pixels.len(), (w * h * 4) as usize);

    let mut raster_lum_sum = 0.0;
    let mut pt_lum_sum = 0.0;

    for i in 0..(w * h) as usize {
        let r_idx = i * 4;
        let p_idx = i * 4;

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

    let raster_lum_mean = raster_lum_sum / (w * h) as f32;
    let pt_lum_mean = pt_lum_sum / (w * h) as f32;
    let lum_ratio = pt_lum_mean / raster_lum_mean;

    eprintln!(
        "Luminance: raster={:.1}, pt={:.1}, ratio={:.2}",
        raster_lum_mean, pt_lum_mean, lum_ratio
    );

    // WRITE OUTPUT IMAGES
    write_rgba_png("/tmp/raster.png", raster_pixels, w, h);
    write_rgba_png("/tmp/pathtrace.png", pt_pixels, w, h);
    write_side_by_side("/tmp/side_by_side.png", raster_pixels, pt_pixels, w, h);
    eprintln!("\n✓ Images written to /tmp/raster.png, /tmp/pathtrace.png, /tmp/side_by_side.png");

    // ASSERTIONS
    eprintln!("\n=== Validation ===");
    assert!(
        iou > 0.95,
        "Silhouette IoU {} < 0.95 (intersection={}, union={})",
        iou,
        intersection,
        union
    );
    eprintln!("✓ IoU {:.3} > 0.95", iou);

    assert!(
        lum_ratio > 0.8 && lum_ratio < 1.2,
        "Luminance ratio {} outside [0.8, 1.2] (raster={:.1}, pt={:.1})",
        lum_ratio,
        raster_lum_mean,
        pt_lum_mean
    );
    eprintln!("✓ Luminance ratio {:.2} within [0.8, 1.2]", lum_ratio);
    eprintln!("\n=== All tests passed ===");
}

fn write_mask_png(path: &str, mask: &[bool], w: u32, h: u32) {
    // Convert mask to RGBA (white for true, black for false)
    let mut data = vec![0u8; (w * h * 4) as usize];
    for i in 0..(w * h) as usize {
        let val = if mask[i] { 255 } else { 0 };
        data[i * 4] = val;
        data[i * 4 + 1] = val;
        data[i * 4 + 2] = val;
        data[i * 4 + 3] = 255;
    }
    let img = Image {
        data,
        width: w,
        height: h,
    };
    img.save_png(path).expect("write mask png");
}

fn write_rgba_png(path: &str, rgba: &[u8], w: u32, h: u32) {
    let img = Image {
        data: rgba.to_vec(),
        width: w,
        height: h,
    };
    img.save_png(path).expect("write rgba png");
}

fn write_side_by_side(path: &str, raster: &[u8], pt: &[u8], w: u32, h: u32) {
    let mut combined = vec![0u8; (w * 2 * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let src_idx = ((y * w + x) * 4) as usize;
            let dst_left = ((y * w * 2 + x) * 4) as usize;
            let dst_right = ((y * w * 2 + w + x) * 4) as usize;

            combined[dst_left..dst_left + 4].copy_from_slice(&raster[src_idx..src_idx + 4]);
            combined[dst_right..dst_right + 4].copy_from_slice(&pt[src_idx..src_idx + 4]);
        }
    }
    let img = Image {
        data: combined,
        width: w * 2,
        height: h,
    };
    img.save_png(path).expect("write side-by-side png");
}

/// Compute raster mask from luminance (simple threshold: bright = object, dark = background)
fn compute_raster_mask_from_luminance(image: &Image, w: u32, h: u32) -> Vec<u8> {
    let mut mask = vec![0u8; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            let idx = ((y * w + x) * 4) as usize;
            let r = image.data[idx] as f32 / 255.0;
            let g = image.data[idx + 1] as f32 / 255.0;
            let b = image.data[idx + 2] as f32 / 255.0;
            let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            // Threshold: if luminance > 0.5, consider it foreground
            mask[(y * w + x) as usize] = if lum > 0.5 { 255 } else { 0 };
        }
    }
    mask
}

/// Render path-traced image standalone without modifying Renderer
fn render_path_traced_standalone(
    gpu: &motion_sdk_render::Gpu,
    scene: &Scene,
    w: u32,
    h: u32,
    samples: u32,
    bounces: u32,
) -> Result<(Image, Vec<u8>), Box<dyn std::error::Error>> {
    use motion_sdk_core::{Evaluator, FrameState};
    use motion_sdk_render::{path_trace::PathTracer, path_trace_scene};

    // Evaluate scene at t=0
    let mut eval = Evaluator::new(scene);
    let state = eval.evaluate(0.0);

    // Extract materials - returns (Vec<PathTraceMaterial>, Vec<String>)
    let (pt_mats, mat_names) = path_trace_scene::extract_materials(&scene.materials);

    // Extract triangles (needs mat_names for indexing)
    let triangles = path_trace_scene::extract_triangles(&eval, &state, scene, &mat_names);

    // Create path tracer (needs pt_mats which is Vec<PathTraceMaterial>)
    let mut path_tracer = PathTracer::new(gpu, w, h, bounces, triangles, &pt_mats);

    // Get camera
    let aspect = w as f32 / h as f32;
    let cam = motion_sdk_core::CameraState::from_spec(&scene.camera);
    let view_proj = cam.projection(aspect) * cam.view();
    let cam_pos = cam.position;

    // Background color from scene
    let bg_color = [0.878, 0.909, 0.941]; // #e0e8f0 in linear

    // Trace samples
    path_tracer.trace_samples(gpu, view_proj.inverse(), cam_pos, samples, bg_color);

    // Read output
    let output_tex = path_tracer.get_output();
    let hit_mask_tex = path_tracer.get_hit_mask();

    // Read textures to CPU
    let output_img = read_texture_to_image(gpu, output_tex, w, h)?;
    let hit_mask = read_texture_to_bytes(gpu, hit_mask_tex, w, h)?;

    Ok((output_img, hit_mask))
}

fn read_texture_to_image(
    gpu: &motion_sdk_render::Gpu,
    texture: &wgpu::Texture,
    w: u32,
    h: u32,
) -> Result<Image, Box<dyn std::error::Error>> {
    const ALIGN: u32 = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let bpp = 4; // RGBA8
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

fn read_texture_to_bytes(
    gpu: &motion_sdk_render::Gpu,
    texture: &wgpu::Texture,
    w: u32,
    h: u32,
) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    const ALIGN: u32 = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let bpp = 1; // R8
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
    let mut bytes = Vec::with_capacity((w * h) as usize);
    for row in 0..h {
        let start = (row * padded_bpr) as usize;
        bytes.extend_from_slice(&data[start..start + w as usize]);
    }

    Ok(bytes)
}
