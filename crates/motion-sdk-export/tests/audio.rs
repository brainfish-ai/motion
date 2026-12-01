//! Scene `audio` ends up in MP4 exports: muxed with ffmpeg, or a WAV beside
//! the video without it.

#![cfg(feature = "openh264")]

use motion_sdk_export::{audio, export, AudioOutput, ExportOptions};
use motion_sdk_render::Renderer;
use motion_sdk_spec::{ExportFormat, ExportTarget, Scene};

#[test]
fn mp4_exports_carry_the_scene_audio() {
    let dir = std::env::temp_dir().join(format!("motion-audio-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // A WAV clip next to the scene, plus a generated tone and beat clicks.
    let beep: Vec<[f32; 2]> = (0..4800)
        .map(|i| [((i as f32) * 0.06).sin() * 0.3; 2])
        .collect();
    std::fs::write(dir.join("beep.wav"), audio::encode_wav(&beep, 24_000)).unwrap();
    let scene: Scene = serde_json::from_value(serde_json::json!({
        "timeline": {"duration": 1, "beats": {"bpm": 240}},
        "audio": [
            {"src": "beep.wav", "start": 0.25},
            {"src": "tone(220)", "volume": 0.5, "fade_out": 0.3},
            {"src": "clicks"}
        ]
    }))
    .unwrap();
    let Ok(mut r) = Renderer::new(&scene) else {
        assert!(std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none());
        return;
    };
    let target = ExportTarget {
        format: Some(ExportFormat::Mp4),
        width: Some(64),
        height: Some(64),
        fps: Some(8),
        ..ExportTarget::default()
    };
    let opts = ExportOptions {
        verify_loop: Some(false),
        asset_dir: Some(dir.clone()),
        ..ExportOptions::default()
    };
    let path = dir.join("a.mp4");
    let report = export(&mut r, &scene, &target, &path, &opts).unwrap();
    let data = std::fs::read(&path).unwrap();
    match report.audio {
        Some(AudioOutput::Muxed) => {
            assert!(data.windows(4).any(|w| w == b"mp4a"), "an AAC track");
            assert!(!dir.join("a.wav").exists());
        }
        Some(AudioOutput::Sidecar(wav)) => {
            assert!(!audio::ffmpeg_available());
            let w = audio::decode_wav(&std::fs::read(wav).unwrap()).unwrap();
            assert_eq!(
                (w.rate, w.stereo.len()),
                (audio::RATE, audio::RATE as usize)
            );
        }
        None => panic!("the scene has audio"),
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
