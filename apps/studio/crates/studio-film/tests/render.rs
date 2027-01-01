use std::sync::atomic::{AtomicBool, Ordering};
use studio_film::{Device, Error, Frame, Settings, render};

const FRAME: Frame = Frame {
    scene: include_str!("fixtures/scene.json"),
    time: 0.0,
    width: 48,
    height: 27,
};

fn settings() -> Settings {
    Settings {
        samples: 5,
        bounces: 3,
        device: Device::Cpu,
        ..Settings::default()
    }
}

#[test]
fn settings_arrive_as_the_export_dialog_sends_them() {
    let settings: Settings = serde_json::from_str(
        r#"{"samples":512,"bounces":12,"denoiser":"off","device":"gpu","aperture":0.02,
            "focusDistance":2.5,"fogDensity":null,"exposure":-0.5,"toneMapping":"aces"}"#,
    )
    .unwrap();
    assert_eq!(settings.samples, 512);
    assert_eq!(settings.device, Device::Gpu);
    assert_eq!(settings.focus_distance, Some(2.5));
    assert_eq!(settings.fog_density, None);
}

#[test]
fn a_cpu_render_reports_every_step_and_returns_a_png() {
    let mut steps = Vec::new();
    let rendered = render(
        &FRAME,
        &settings(),
        &AtomicBool::new(false),
        |done, total| {
            steps.push((done, total));
        },
    )
    .unwrap();
    assert_eq!(steps, [(0, 5), (2, 5), (4, 5), (5, 5)]);
    assert_eq!(rendered.device, "CPU");
    assert_ne!(rendered.denoiser, "none");
    assert_eq!(&rendered.png[1..4], b"PNG");
    assert_eq!(rendered.png[16..24], [0, 0, 0, 48, 0, 0, 0, 27]);
}

#[test]
fn the_same_settings_give_the_same_picture() {
    let once = || render(&FRAME, &settings(), &AtomicBool::new(false), |_, _| {}).unwrap();
    assert_eq!(once().png, once().png);
}

#[test]
fn cancelling_stops_at_the_next_step() {
    let cancel = AtomicBool::new(false);
    let mut last = 0;
    let result = render(&FRAME, &settings(), &cancel, |done, _| {
        last = done;
        if done > 0 {
            cancel.store(true, Ordering::Relaxed);
        }
    });
    assert!(matches!(result, Err(Error::Cancelled)));
    assert_eq!(last, 2);
}

/// Runs wherever there is an adapter, software ones included.
#[test]
fn the_gpu_traces_the_same_scene() {
    let settings = Settings {
        device: Device::Gpu,
        ..settings()
    };
    match render(&FRAME, &settings, &AtomicBool::new(false), |_, _| {}) {
        Ok(rendered) => {
            assert!(rendered.device.starts_with("GPU ("), "{}", rendered.device);
            assert_eq!(&rendered.png[1..4], b"PNG");
        }
        Err(Error::NoGpu(reason)) => eprintln!("skipped: {reason}"),
        Err(error) => panic!("{error}"),
    }
}
