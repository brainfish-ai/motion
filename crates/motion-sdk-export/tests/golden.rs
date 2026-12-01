//! Golden tests for exports: per-frame signatures of the viral loop at
//! export fps, deterministic stepping, loop seams, motion blur, and GIF/MP4/
//! PNG-sequence outputs end to end.
//!
//! Signatures are tolerant (software and hardware rasterizers differ by a few
//! LSBs): a 64-bit difference hash plus an 8x8 color thumbnail per frame.
//! Regenerate after an intentional visual change with
//! `UPDATE_GOLDEN=1 cargo test -p motion-sdk-export --test golden`.

use std::path::{Path, PathBuf};

use motion_sdk_export::{export, loop_check, ExportOptions, FrameRenderer};
use motion_sdk_render::{Gpu, Image, Output, Renderer};
use motion_sdk_spec::{ExportFormat, ExportTarget, MotionBlur, Scene};

/// Bits of the difference hash allowed to flip per frame.
const MAX_HAMMING: u32 = 8;
/// Mean absolute difference of the 8x8 thumbnail allowed (0-255).
const MAX_THUMB_MAD: f64 = 4.0;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn scene(name: &str) -> Scene {
    let json =
        std::fs::read_to_string(root().join("examples").join(format!("{name}.json"))).unwrap();
    serde_json::from_str(&json).unwrap()
}

/// A renderer, or `None` (skip) without a GPU adapter. CI sets
/// `MOTION_SDK_REQUIRE_GPU=1` so missing adapters fail there. Every test
/// shares one device ([`Gpu::shared`]).
fn renderer(scene: &Scene) -> Option<Renderer> {
    match Gpu::shared() {
        Ok(gpu) => Some(Renderer::with_gpu(gpu, scene, Output::Headless)),
        Err(e) if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none() => {
            eprintln!("skipping GPU test: {e}");
            None
        }
        Err(e) => panic!("{e}"),
    }
}

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("motion-export-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// Box-filtered `w` x `h` RGB thumbnail.
fn thumbnail(img: &Image, w: u32, h: u32) -> Vec<f64> {
    let mut out = vec![0.0; (w * h * 3) as usize];
    let mut count = vec![0.0; (w * h) as usize];
    for y in 0..img.height {
        for x in 0..img.width {
            let (tx, ty) = (x * w / img.width, y * h / img.height);
            let p = img.pixel(x, y);
            let i = (ty * w + tx) as usize;
            for c in 0..3 {
                out[i * 3 + c] += p[c] as f64;
            }
            count[i] += 1.0;
        }
    }
    for (i, v) in out.iter_mut().enumerate() {
        *v /= count[i / 3];
    }
    out
}

/// Difference hash: 9x8 luma, one bit per horizontal neighbor comparison.
fn dhash(img: &Image) -> u64 {
    let t = thumbnail(img, 9, 8);
    let luma = |x: usize, y: usize| {
        let i = (y * 9 + x) * 3;
        0.2126 * t[i] + 0.7152 * t[i + 1] + 0.0722 * t[i + 2]
    };
    let mut h = 0u64;
    for y in 0..8 {
        for x in 0..8 {
            h = (h << 1) | (luma(x + 1, y) > luma(x, y)) as u64;
        }
    }
    h
}

/// FNV-1a of the exact pixels (recorded for reference; only compared within
/// one run since rasterizers differ).
fn exact_hash(img: &Image) -> u64 {
    img.data.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| {
        (h ^ *b as u64).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

fn signature(img: &Image) -> serde_json::Value {
    let thumb: String = thumbnail(img, 8, 8)
        .iter()
        .map(|v| format!("{:02x}", v.round() as u8))
        .collect();
    serde_json::json!({
        "dhash": format!("{:016x}", dhash(img)),
        "thumb": thumb,
        "exact": format!("{:016x}", exact_hash(img)),
    })
}

fn small_target(scene: &Scene, name: &str, size: u32, fps: u32) -> ExportTarget {
    let mut t = scene.exports[name].clone();
    t.width = Some(size);
    t.height = Some(size);
    t.fps = Some(fps);
    t
}

#[test]
fn viral_loop_frame_signatures() {
    let scene = scene("viral-x-loop");
    let Some(mut r) = renderer(&scene) else {
        return;
    };
    // Every frame of the 6 s loop at 4 fps, captions included.
    let target = small_target(&scene, "x_square", 96, 4);
    let resolved = target.resolve(&scene.canvas, scene.timeline.duration);
    assert_eq!(resolved.frame_count(), 24);
    let mut frames = FrameRenderer::new(&mut r, resolved.clone()).with_captions(&target.captions);
    let actual: Vec<_> = (0..resolved.frame_count())
        .map(|i| {
            let img = frames.frame(i).unwrap();
            serde_json::json!({ "t": resolved.frame_time(i), "sig": signature(&img) })
        })
        .collect();
    let golden_path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/golden/viral-x-loop.frames.json");
    if std::env::var_os("UPDATE_GOLDEN").is_some() || !golden_path.exists() {
        std::fs::create_dir_all(golden_path.parent().unwrap()).unwrap();
        let doc = serde_json::json!({
            "about": "viral-x-loop x_square export at 96x96, 4 fps: per-frame dhash + 8x8 thumbnail (exact is informational)",
            "frames": actual,
        });
        std::fs::write(
            &golden_path,
            serde_json::to_string_pretty(&doc).unwrap() + "\n",
        )
        .unwrap();
        eprintln!("wrote {}", golden_path.display());
        return;
    }
    let golden: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&golden_path).unwrap()).unwrap();
    let golden = golden["frames"].as_array().unwrap();
    assert_eq!(golden.len(), actual.len(), "frame count");
    let mut failures = Vec::new();
    for (i, (a, g)) in actual.iter().zip(golden).enumerate() {
        assert_eq!(a["t"], g["t"], "frame {i} time");
        let hd = |v: &serde_json::Value| {
            u64::from_str_radix(v["sig"]["dhash"].as_str().unwrap(), 16).unwrap()
        };
        let hamming = (hd(a) ^ hd(g)).count_ones();
        let bytes = |v: &serde_json::Value| -> Vec<u8> {
            let s = v["sig"]["thumb"].as_str().unwrap();
            (0..s.len())
                .step_by(2)
                .map(|k| u8::from_str_radix(&s[k..k + 2], 16).unwrap())
                .collect()
        };
        let (ta, tg) = (bytes(a), bytes(g));
        let mad = ta
            .iter()
            .zip(&tg)
            .map(|(x, y)| x.abs_diff(*y) as f64)
            .sum::<f64>()
            / ta.len() as f64;
        if hamming > MAX_HAMMING || mad > MAX_THUMB_MAD {
            failures.push(format!(
                "frame {i} (t={}): dhash distance {hamming}, thumbnail MAD {mad:.2}",
                a["t"]
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "frames differ from the golden:\n{}",
        failures.join("\n")
    );
}

#[test]
fn frame_stepping_is_deterministic_and_order_independent() {
    let scene = scene("viral-x-loop");
    let Some(mut r) = renderer(&scene) else {
        return;
    };
    let target = small_target(&scene, "x_square", 64, 30);
    let resolved = target.resolve(&scene.canvas, scene.timeline.duration);
    // Frame times are exact rationals, not an accumulated clock.
    assert_eq!(resolved.frame_time(90), 3.0);
    assert_eq!(resolved.frame_time(179), 179.0 / 30.0);
    let mut f = FrameRenderer::new(&mut r, resolved).with_captions(&target.captions);
    let a = f.frame(17).unwrap();
    let _ = f.frame(3).unwrap();
    let _ = f.frame(150).unwrap();
    let b = f.frame(17).unwrap();
    assert_eq!(
        exact_hash(&a),
        exact_hash(&b),
        "same frame, same pixels, whatever came before"
    );
}

#[test]
fn seamless_loop_verification() {
    let viral = scene("viral-x-loop");
    let Some(mut r) = renderer(&viral) else {
        return;
    };
    let resolved =
        small_target(&viral, "x_square", 96, 15).resolve(&viral.canvas, viral.timeline.duration);
    let check = loop_check::verify(&mut FrameRenderer::new(&mut r, resolved.clone())).unwrap();
    assert!(check.seamless, "viral loop: {check}");
    assert!(check.seam_mean < 0.1, "{check}");

    // Cutting the loop short leaves a seam.
    let mut short = resolved;
    short.duration = 4.0;
    let check = loop_check::verify(&mut FrameRenderer::new(&mut r, short)).unwrap();
    assert!(!check.seamless, "4 s of a 6 s loop: {check}");

    // A play-once slide ends far from where it starts.
    let slide = scene("slide-hero");
    let mut r = renderer(&slide).unwrap();
    let resolved =
        small_target(&slide, "slide", 96, 15).resolve(&slide.canvas, slide.timeline.duration);
    let check = loop_check::verify(&mut FrameRenderer::new(&mut r, resolved)).unwrap();
    assert!(!check.seamless, "slide-hero: {check}");
}

#[test]
fn motion_blur_averages_subframes() {
    let scene = scene("viral-x-loop");
    let Some(mut r) = renderer(&scene) else {
        return;
    };
    let mut t = small_target(&scene, "x_portrait", 64, 30);
    let sharp = FrameRenderer::new(&mut r, t.resolve(&scene.canvas, 6.0))
        .frame(30)
        .unwrap();
    // A closed shutter averages identical subframes: the sharp frame.
    t.motion_blur = Some(MotionBlur {
        samples: 4,
        shutter: 0.0,
    });
    let closed = FrameRenderer::new(&mut r, t.resolve(&scene.canvas, 6.0))
        .frame(30)
        .unwrap();
    let d = sharp.diff(&closed).unwrap();
    assert!(d.max <= 1, "closed shutter: {d:?}");
    // An open shutter blurs: different from the sharp frame, and smoother.
    t.motion_blur = Some(MotionBlur {
        samples: 8,
        shutter: 1.0,
    });
    let blurred = FrameRenderer::new(&mut r, t.resolve(&scene.canvas, 6.0))
        .frame(30)
        .unwrap();
    let d = sharp.diff(&blurred).unwrap();
    assert!(d.mean > 0.3, "open shutter should blur: {d:?}");
}

#[test]
fn gif_export_loops_with_exact_timing() {
    let scene = scene("viral-x-loop");
    let Some(mut r) = renderer(&scene) else {
        return;
    };
    let dir = tmp("gif");
    let path = dir.join("viral.gif");
    let target = small_target(&scene, "gif", 64, 10);
    let report = export(&mut r, &scene, &target, &path, &ExportOptions::default()).unwrap();
    assert_eq!(report.frames, 60);
    assert!(
        report.loop_check.is_some_and(|c| c.seamless),
        "{:?}",
        report.loop_check
    );

    let mut opts = gif::DecodeOptions::new();
    opts.set_color_output(gif::ColorOutput::RGBA);
    let mut dec = opts.read_info(std::fs::File::open(&path).unwrap()).unwrap();
    let (w, h) = (dec.width() as usize, dec.height() as usize);
    assert_eq!((w, h), (64, 64));
    let mut canvas = vec![0u8; w * h * 4];
    let mut delays = 0u32;
    let mut count = 0;
    let mut first = None;
    while let Some(frame) = dec.read_next_frame().unwrap() {
        delays += frame.delay as u32;
        for y in 0..frame.height as usize {
            for x in 0..frame.width as usize {
                let s = &frame.buffer[(y * frame.width as usize + x) * 4..][..4];
                if s[3] > 0 {
                    let d = ((frame.top as usize + y) * w + frame.left as usize + x) * 4;
                    canvas[d..d + 4].copy_from_slice(s);
                }
            }
        }
        if count == 0 {
            first = Some(canvas.clone());
        }
        count += 1;
    }
    assert_eq!(count, 60);
    assert_eq!(delays, 600, "6 s of delays in centiseconds");
    assert_eq!(dec.repeat(), gif::Repeat::Infinite);
    // The decoded first frame matches the rendered one (palette + dither error only).
    let rendered = FrameRenderer::new(&mut r, target.resolve(&scene.canvas, 6.0))
        .with_captions(&target.captions)
        .frame(0)
        .unwrap();
    let first = Image {
        width: 64,
        height: 64,
        data: first.unwrap(),
    };
    let a = thumbnail(&first, 8, 8);
    let b = thumbnail(&rendered, 8, 8);
    let mad = a.iter().zip(&b).map(|(x, y)| (x - y).abs()).sum::<f64>() / a.len() as f64;
    assert!(mad < 6.0, "GIF frame 0 vs render: thumbnail MAD {mad:.2}");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn png_sequence_and_mp4_exports() {
    let scene = scene("viral-x-loop");
    let Some(mut r) = renderer(&scene) else {
        return;
    };
    let dir = tmp("seq");
    let mut target = small_target(&scene, "x_square", 64, 8);
    target.format = Some(ExportFormat::PngSequence);
    target.duration = Some(1.0);
    let opts = ExportOptions {
        verify_loop: Some(false),
        ..ExportOptions::default()
    };
    let report = export(&mut r, &scene, &target, &dir.join("frames"), &opts).unwrap();
    assert_eq!(report.frames, 8);
    let first = Image::load_png(dir.join("frames/frame_00000.png")).unwrap();
    assert_eq!((first.width, first.height), (64, 64));
    assert!(dir.join("frames/frame_00007.png").exists());
    assert!(!dir.join("frames/frame_00008.png").exists());

    #[cfg(feature = "openh264")]
    {
        target.format = Some(ExportFormat::Mp4);
        let path = dir.join("viral.mp4");
        let report = export(&mut r, &scene, &target, &path, &opts).unwrap();
        assert_eq!((report.frames, report.encoder.as_str()), (8, "openh264"));
        let data = std::fs::read(&path).unwrap();
        let boxes = motion_sdk_export::mp4::boxes(&data);
        let stsz = &boxes
            .iter()
            .find(|(p, _)| p.ends_with("stbl/stsz"))
            .unwrap()
            .1;
        assert_eq!(u32::from_be_bytes(stsz[8..12].try_into().unwrap()), 8);
        assert!(!dir.join("viral.mp4.mdat.tmp").exists());
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
