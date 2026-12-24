//! Rule-based geometry and lighting checks run after every bot turn.

use crate::format;
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;
use std::time::Instant;
use studio_db::{ModifierKind, ObjectKind, SceneStore};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VerifyCheck {
    pub label: String,
    pub value: String,
    /// `ok`, `val` or `fail`.
    pub tone: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VerifyReport {
    pub passed: bool,
    pub clips: u32,
    pub checks: Vec<VerifyCheck>,
}

fn check(label: &str, value: impl Into<String>, tone: &str) -> VerifyCheck {
    VerifyCheck {
        label: label.into(),
        value: value.into(),
        tone: tone.into(),
    }
}

fn status(label: &str, ok: bool, good: &str, bad: &str) -> VerifyCheck {
    if ok {
        check(label, good, "ok")
    } else {
        check(label, bad, "fail")
    }
}

fn signed(value: f64) -> String {
    let rounded = (value * 10.0).round() / 10.0;
    let sign = if rounded < 0.0 { "-" } else { "+" };
    format!("{sign}{:.1}", rounded.abs())
}

pub fn verify(store: &SceneStore) -> VerifyReport {
    let started = Instant::now();
    let mut clips = 0u32;
    let mut manifold = true;
    let mut knurl_summary = None;

    for object in store.objects() {
        let Some(size) = object.size_mm else { continue };
        for modifier in object.modifiers.iter().filter(|m| m.enabled) {
            if modifier.kind != ModifierKind::RadialKnurl {
                continue;
            }
            let get = |k: &str| modifier.params.get(k).copied().unwrap_or_default();
            let (teeth, pitch, depth) = (get("teeth"), get("pitch_mm"), get("depth_mm"));
            if pitch <= 0.0 {
                continue;
            }
            manifold &= teeth >= 3.0 && depth < size.diameter / 2.0 * 0.5;
            if pitch * teeth > PI * size.diameter {
                clips += 1;
            }
            knurl_summary = Some(format!(
                "{} / {}mm",
                format::num(teeth, 0),
                format::num(pitch, 0)
            ));
        }
    }

    let key = store.object("softbox_key");
    if let Some(key) = key {
        let [x, y, z] = key.transform.position;
        if y < 0.3 {
            clips += 1;
        }
        if (x * x + y * y + z * z).sqrt() < 0.6 {
            clips += 1;
        }
    }

    let outward = store
        .objects()
        .all(|o| o.transform.scale.iter().all(|s| *s > 0.0));

    let mut checks = vec![
        status("Manifold", manifold, "Pass", "Fail"),
        check(
            "Collisions",
            format!("{clips} {}", if clips == 1 { "clip" } else { "clips" }),
            if clips == 0 { "val" } else { "fail" },
        ),
    ];
    if store.settings.id == "architectural-desk-lamp" {
        let rim = key.map_or(0.0, |k| (k.transform.position[0].abs() - 0.9) * 0.444);
        checks.push(check(
            "Knurl teeth",
            knurl_summary.unwrap_or_else(|| "off".into()),
            "val",
        ));
        checks.push(check("Arm rim EV", format!("{} stop", signed(rim)), "val"));
    } else {
        let meshes = store
            .objects()
            .filter(|o| o.kind == ObjectKind::Mesh)
            .count();
        checks.push(check("Meshes", meshes.to_string(), "val"));
        checks.push(check(
            "Exposure",
            format!("{} EV", signed(store.settings.post.exposure_ev)),
            "val",
        ));
    }
    checks.push(status("Normals", outward, "Outward", "Inverted"));
    let millis = started.elapsed().as_millis();
    checks.push(check(
        "Check time",
        if millis == 0 {
            "<1 ms".to_string()
        } else {
            format!("{millis} ms")
        },
        "val",
    ));

    VerifyReport {
        passed: manifold && outward && clips == 0,
        clips,
        checks,
    }
}
