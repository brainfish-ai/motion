//! Path traces one compiled scene to a PNG, without the desktop app.
//!
//!   cargo run --release -p studio-film --example still -- scene.json settings.json out.png 960 540

use std::sync::atomic::AtomicBool;

use studio_film::{Frame, Settings, render};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [scene, settings, out, width, height] = args.as_slice() else {
        return Err("usage: still <scene.json> <settings.json> <out.png> <width> <height>".into());
    };
    let scene = std::fs::read_to_string(scene)?;
    let settings: Settings = serde_json::from_str(&std::fs::read_to_string(settings)?)?;
    let frame = Frame {
        scene: &scene,
        time: 0.0,
        width: width.parse()?,
        height: height.parse()?,
    };
    let started = std::time::Instant::now();
    let image = render(&frame, &settings, &AtomicBool::new(false), |done, total| {
        if done > 0 && (done % 8 == 0 || done == total) {
            eprintln!(
                "{out}: {done}/{total} samples ({:.1}s)",
                started.elapsed().as_secs_f64()
            );
        }
    })?;
    std::fs::write(out, &image.png)?;
    println!(
        "{out}: {} samples on {}, denoiser {}, {:.0}s",
        settings.samples,
        image.device,
        image.denoiser,
        started.elapsed().as_secs_f64()
    );
    Ok(())
}
