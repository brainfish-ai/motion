//! Procedural skies: an `environment` (sky background lit through
//! `reflections: "sky"`) and the lights that match it, a sun or moon
//! along the disc plus an ambient fill in the sky's colour.

use serde_json::{json, Value};

use super::{Output, Params};
use crate::math::*;

/// The light a sun at `azimuth`/`elevation` (degrees, as the sky's) casts.
fn along(azimuth: f64, elevation: f64) -> [f64; 3] {
    let (az, el) = (rad(azimuth), rad(elevation));
    let d = [sin(az) * cos(el), sin(el), -cos(az) * cos(el)];
    d.map(|x| (-x * 1000.0).round() / 1000.0)
}

fn sun_light(o: &mut Output, color: &str, intensity: f64, azimuth: f64, elevation: f64) {
    o.lights.push(json!({ "directional": {
        "color": color, "intensity": intensity,
        "direction": along(azimuth, elevation), "cast_shadows": true,
    }}));
}

fn ambient(o: &mut Output, color: &str, intensity: f64) {
    o.lights
        .push(json!({ "ambient": { "color": color, "intensity": intensity } }));
}

pub fn sky(p: &Params) -> Output {
    let preset = p.s("preset", "day");
    let az = p.f("azimuth", 35.0);
    let clouds = p.f("clouds", -1.0);
    let mut o = Output::default();
    let cover = |default: f64| if clouds >= 0.0 { clouds } else { default };
    let (sky, fog): (Value, Option<Value>) = match preset.as_str() {
        "dusk" => {
            let el = p.f("elevation", 3.0);
            ambient(&mut o, "#8c7fb0", 0.32);
            sun_light(&mut o, "#ffb27a", 2.2, az, el.max(4.0));
            (
                json!({
                    "zenith": "#23285e", "horizon": "#ff8d5c", "ground": "#2a1f2c",
                    "sun": { "azimuth": az, "elevation": el, "color": "#ffb36e", "size": 3.0, "glow": 1.3, "intensity": 10.0 },
                    "clouds": { "coverage": cover(0.4), "color": "#ffc9a8", "shade": "#5a4a6e", "underlight": "#ff8a4a", "scale": 1.0, "speed": 0.004, "layers": 2 },
                    "haze": 0.5,
                }),
                None,
            )
        }
        "night" => {
            let el = p.f("elevation", 38.0);
            ambient(&mut o, "#3c4a78", 0.24);
            sun_light(&mut o, "#a9bcff", 0.55, az, el);
            let mut s = json!({
                "zenith": "#060c26", "horizon": "#1f2d4e", "ground": "#07080e",
                "sun": { "azimuth": az, "elevation": el, "color": "#dfe7ff", "size": 1.6, "glow": 0.15, "intensity": 4.0 },
                "clouds": { "coverage": cover(0.25), "color": "#2c3550", "shade": "#0b1020", "underlight": "#3a3040", "scale": 1.2, "speed": 0.003, "layers": 1 },
                "haze": 0.15,
            });
            if p.b("city_glow", true) {
                s["glow"] = json!({ "color": "#ff9a52", "intensity": 0.5, "azimuth": az + 180.0, "width": 160.0, "height": 9.0 });
            }
            (s, None)
        }
        "overcast" => {
            ambient(&mut o, "#c4cad4", 0.75);
            sun_light(&mut o, "#e8ecf2", 1.1, az, p.f("elevation", 60.0));
            (
                json!({
                    "zenith": "#8a95a3", "horizon": "#c6cbd0", "ground": "#4b4e52",
                    "sun": null,
                    "clouds": { "coverage": cover(0.92), "color": "#d6dade", "shade": "#8b9199", "underlight": "#b8bcc2", "scale": 0.8, "speed": 0.002, "layers": 2 },
                    "haze": 0.6,
                }),
                Some(json!({ "density": 0.012 })),
            )
        }
        _ => {
            let el = p.f("elevation", 52.0);
            ambient(&mut o, "#bcd4ff", 0.42);
            sun_light(&mut o, "#fff3df", 2.6, az, el);
            (
                json!({
                    "zenith": "#2a68c2", "horizon": "#a9cdf0", "ground": "#5a5850",
                    "sun": { "azimuth": az, "elevation": el, "color": "#fff6e4", "size": 1.4, "glow": 0.35, "intensity": 9.0 },
                    "clouds": { "coverage": cover(0.32), "color": "#ffffff", "shade": "#aebdd2", "underlight": "#f2efe8", "scale": 1.0, "speed": 0.004, "layers": 2 },
                    "haze": 0.3,
                }),
                None,
            )
        }
    };
    let mut env = json!({ "background": { "sky": sky }, "reflections": "sky" });
    if let Some(f) = fog {
        env["fog"] = f;
    }
    o.environment = Some(env);
    o
}
