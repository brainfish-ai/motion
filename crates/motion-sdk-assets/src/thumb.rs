//! Thumbnail and contact-sheet scenes. The CLI renders them with the
//! engine; the key records what a thumbnail was rendered from so CI can
//! tell when it is stale.

use serde_json::{json, Value};

use crate::library::Library;
use crate::manifest::{Category, Kind, Manifest};
use crate::resolve::slot_material;
use crate::sha256;

/// Bump when the thumbnail scene below changes.
pub const RECIPE: &str = "thumb-3";
pub const SIZE: u32 = 256;
/// Scene time thumbnails are rendered at (weather is in flight by then).
pub const TIME: f64 = 1.5;

/// What a thumbnail depends on, hashed (with the textures of the library
/// materials its slots use).
pub fn key(m: &Manifest, lib: &Library) -> Option<String> {
    let b = m.build.as_ref()?;
    let materials: serde_json::Map<String, Value> = b
        .materials
        .iter()
        .map(|(k, s)| {
            let textures = s
                .library
                .as_deref()
                .and_then(|id| lib.get(id))
                .and_then(|l| l.build.as_ref())
                .map(|lb| lb.sha256.clone());
            let mut v = slot_material(s, None);
            if let Some(t) = textures {
                v = json!({ "material": v, "textures": t });
            }
            (k.clone(), v)
        })
        .collect();
    let v = json!({
        "recipe": RECIPE,
        "sha256": b.sha256,
        "derived": b.derived.as_ref().map(|d| &d.sha256),
        "materials": materials,
        "lights": b.lights,
        "environment": b.environment,
        "weather": b.weather,
    });
    Some(sha256::hex(serde_json::to_string(&v).ok()?.as_bytes()))
}

fn has_sun(b: &crate::manifest::Build) -> bool {
    b.lights.iter().any(|l| l.get("directional").is_some())
}

/// Degrees to turn a sunless photographic sky so the brightest stretch of
/// its horizon (city glow, airglow) is behind the thumbnail camera rather
/// than flaring in its view.
fn glare_turn(b: &crate::manifest::Build) -> Option<f64> {
    let d = b.derived.as_ref()?;
    let bytes = std::fs::read(crate::fetch::cache_dir().join(&d.file)).ok()?;
    let mut dec = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .ok()?;
    let mut buf = vec![0; dec.output_buffer_size()?];
    let info = dec.next_frame(&mut buf).ok()?;
    let (w, h) = (info.width as usize, info.height as usize);
    let ch = info.color_type.samples();
    if ch < 3 || info.bit_depth != png::BitDepth::Eight {
        return None;
    }
    let mut cols = vec![0.0f64; w];
    for y in h * 3 / 10..h / 2 {
        for (x, c) in cols.iter_mut().enumerate() {
            let q = &buf[(y * w + x) * ch..];
            *c += 0.2126 * q[0] as f64 + 0.7152 * q[1] as f64 + 0.0722 * q[2] as f64;
        }
    }
    let win = (w / 24).max(1);
    let mut best = (f64::MIN, 0usize);
    for x in 0..w {
        let sum: f64 = (0..win).map(|k| cols[(x + k) % w]).sum();
        if sum > best.0 {
            best = (sum, (x + win / 2) % w);
        }
    }
    // The same direction as the sun in `hdri::build`.
    let th = std::f64::consts::TAU * (best.1 as f64 + 0.5) / w as f64;
    let (dx, dz) = (th.cos(), th.sin());
    Some((crate::math::atan2(-dx, dz).to_degrees() * 10.0).round() / 10.0)
}

/// The scene a thumbnail is rendered from (before asset resolution).
pub fn scene(m: &Manifest) -> Value {
    let b = m.build.as_ref();
    match m.kind {
        Kind::Model | Kind::Character => {
            let (lo, hi) = b
                .and_then(|b| b.bounds.as_ref())
                .map(|b| (b.min, b.max))
                .unwrap_or(([-0.5, 0.0, -0.5], [0.5, 1.0, 0.5]));
            let c = [
                (lo[0] + hi[0]) * 0.5,
                (lo[1] + hi[1]) * 0.5,
                (lo[2] + hi[2]) * 0.5,
            ];
            let ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
            let r = 0.5 * (ext[0] * ext[0] + ext[1] * ext[1] + ext[2] * ext[2]).sqrt();
            let fov: f64 = 30.0;
            let dir = crate::math::norm([0.62, 0.42, 0.66]);
            let right = crate::math::norm(crate::math::cross([0.0, 1.0, 0.0], dir));
            let up = crate::math::cross(dir, right);
            // Closest distance that keeps all eight bounding-box corners
            // inside the (square) frame, with a margin.
            let tan = crate::math::sin(crate::math::rad(fov) * 0.5)
                / crate::math::cos(crate::math::rad(fov) * 0.5)
                * 0.88;
            let mut dist: f64 = 0.0;
            for k in 0..8 {
                let q = [
                    if k & 1 == 0 { lo[0] } else { hi[0] } - c[0],
                    if k & 2 == 0 { lo[1] } else { hi[1] } - c[1],
                    if k & 4 == 0 { lo[2] } else { hi[2] } - c[2],
                ];
                let (x, y, z) = (
                    crate::math::dot(q, right),
                    crate::math::dot(q, up),
                    crate::math::dot(q, dir),
                );
                dist = dist.max(z + x.abs() / tan).max(z + y.abs() / tan);
            }
            let pos = crate::math::add(c, crate::math::mul(dir, dist));
            let ground = (r * 30.0).max(20.0);
            json!({
                "timeline": { "duration": 3 },
                "canvas": { "width": SIZE, "height": SIZE },
                "camera": { "position": pos.map(r3), "target": c.map(r3), "fov": fov, "near": r3((dist - r * 1.5).max(0.02)), "far": r3(dist + ground * 2.0) },
                "environment": { "background": { "linear_gradient": { "from": "#3a4150", "to": "#171a21" } }, "reflections": "studio" },
                "lighting": { "rig": "studio_soft", "shadows": { "softness": 0.6 } },
                "materials": { "thumb-floor": { "color": "#4a505c", "roughness": 0.9 } },
                "nodes": {
                    "floor": { "transform": { "rotation": [-90, 0, 0], "position": [c[0], -0.001, c[2]] }, "mesh": { "geometry": { "plane": { "size": [ground, ground] } }, "material": "thumb-floor" } },
                    "asset": { "asset": m.id },
                },
            })
        }
        Kind::Environment | Kind::Hdri => {
            let turn = b
                .filter(|b| !has_sun(b))
                .and_then(glare_turn)
                .unwrap_or(0.0);
            json!({
            "timeline": { "duration": 3 },
                "canvas": { "width": SIZE, "height": SIZE },
            "camera": { "position": [0, 1.4, 6], "target": [0, 2.2, 0], "fov": 60 },
            "lighting": { "rig": null },
            "materials": {
                "thumb-floor": { "color": "#6b6e73", "roughness": 0.85 },
                "thumb-chrome": { "color": "#ffffff", "metalness": 1.0, "roughness": 0.05 },
                "thumb-clay": { "color": "#d9d4cc", "roughness": 0.7 },
            },
            "nodes": {
                "sky": { "asset": m.id, "transform": { "rotation": [0, turn, 0] } },
                "floor": { "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [60, 60] } }, "material": "thumb-floor" } },
                "chrome": { "transform": { "position": [-0.7, 0.6, 0] }, "mesh": { "geometry": { "sphere": { "radius": 0.6, "segments": 48 } }, "material": "thumb-chrome" } },
                "clay": { "transform": { "position": [0.8, 0.6, 0.4] }, "mesh": { "geometry": { "sphere": { "radius": 0.6, "segments": 48 } }, "material": "thumb-clay" } },
            },
            })
        }
        Kind::Material => {
            let tiling = matches!(&m.source, crate::manifest::Source::Textures { files, .. } if files.contains_key("normal"));
            let mut nodes = serde_json::Map::new();
            if tiling {
                nodes.insert("floor".into(), json!({ "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [4, 4] } }, "material": m.id } }));
                nodes.insert("ball".into(), json!({ "transform": { "position": [0, 0.75, 0] }, "mesh": { "geometry": { "sphere": { "radius": 0.75, "segments": 64 } }, "material": m.id } }));
            } else {
                nodes.insert("card".into(), json!({ "transform": { "position": [0, 1.1, 0] }, "mesh": { "geometry": { "plane": { "size": [2, 2] } }, "material": m.id } }));
            }
            json!({
                "timeline": { "duration": 3 },
                "canvas": { "width": SIZE, "height": SIZE },
                "camera": if tiling { json!({ "position": [0, 2.2, 3.2], "target": [0, 0.55, 0], "fov": 40 }) } else { json!({ "position": [0, 1.1, 3.2], "target": [0, 1.1, 0], "fov": 40 }) },
                "environment": { "background": { "linear_gradient": { "from": "#3a4150", "to": "#171a21" } }, "reflections": "studio" },
                "lighting": { "rig": "studio_soft", "shadows": { "softness": 0.6 } },
                "nodes": nodes,
            })
        }
        Kind::Effect => json!({
            "timeline": { "duration": 3 },
                "canvas": { "width": SIZE, "height": SIZE },
            "camera": { "position": [0, 1.6, 7], "target": [0, 1.4, 0], "fov": 45 },
            "environment": { "background": { "linear_gradient": { "from": "#2b3340", "to": "#0f1217" } }, "reflections": "studio", "fog": { "density": 0.03 } },
            "lighting": { "rig": "moonlight" },
            "materials": { "thumb-floor": { "color": "#30343b", "roughness": 0.4 } },
            "nodes": {
                "floor": { "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [40, 40] } }, "material": "thumb-floor" } },
                "fx": { "asset": m.id },
            },
        }),
    }
}

fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// The thumbnail's file name next to the manifest.
pub fn file_name(m: &Manifest) -> String {
    format!("{}.png", m.id.rsplit('/').next().unwrap_or(&m.id))
}

/// Thumbnails one contact-sheet band holds: the material table maps at most
/// `MAX_SLOTS` (64) textures per scene, so the sheet renders in bands.
pub const SHEET_BAND: usize = 60;

/// A contact sheet: every thumbnail on a grid, grouped by category, with
/// its id under it, as bands of at most [`SHEET_BAND`] thumbnails that are
/// rendered `SHEET_WIDTH` pixels wide and stacked top to bottom. `thumb(m)`
/// gives each thumbnail's path relative to the sheet scene's folder.
pub fn contact_sheet(
    assets: &[Manifest],
    thumb: &dyn Fn(&Manifest) -> String,
) -> Vec<(Value, u32, u32)> {
    let mut bands = Vec::new();
    for cat in Category::ALL {
        let items: Vec<&Manifest> = assets.iter().filter(|m| m.category == cat).collect();
        for (i, chunk) in items.chunks(SHEET_BAND).enumerate() {
            let heading = (i == 0).then(|| format!("{} ({})", cat.name(), items.len()));
            bands.push(sheet_band(chunk, heading, thumb));
        }
    }
    bands
}

/// Pixel width of every contact-sheet band.
pub const SHEET_WIDTH: u32 = 2400;

fn sheet_band(
    items: &[&Manifest],
    heading: Option<String>,
    thumb: &dyn Fn(&Manifest) -> String,
) -> (Value, u32, u32) {
    let cols = 10usize;
    let (cell_w, cell_h, img) = (1.1, 1.32, 1.0);
    let mut textures = serde_json::Map::new();
    let mut materials = serde_json::Map::new();
    let mut nodes = serde_json::Map::new();
    materials.insert("label".into(), json!({ "color": "#d8dde6", "unlit": true }));
    materials.insert(
        "heading".into(),
        json!({ "color": "#ffffff", "unlit": true }),
    );
    let top = if let Some(h) = &heading {
        nodes.insert(
            "heading".into(),
            json!({ "transform": { "position": [-0.5, 0.0, 0] }, "text": { "content": h, "size": 0.22, "align": "left", "material": "heading" } }),
        );
        0.3
    } else {
        -0.05
    };
    for (k, m) in items.iter().enumerate() {
        let (cx, cy) = (
            (k % cols) as f64 * cell_w,
            -((k / cols) as f64) * cell_h - 0.6,
        );
        let tid = format!("t{k}");
        textures.insert(tid.clone(), json!({ "src": thumb(m) }));
        materials.insert(
            tid.clone(),
            json!({ "color": "#ffffff", "unlit": true, "map": { "texture": tid } }),
        );
        nodes.insert(
            format!("{tid}-img"),
            json!({ "transform": { "position": [r3(cx), r3(cy), 0] }, "mesh": { "geometry": { "plane": { "size": [img, img] } }, "material": tid } }),
        );
        nodes.insert(
            format!("{tid}-label"),
            json!({ "transform": { "position": [r3(cx), r3(cy - 0.6), 0] }, "text": { "content": m.id.rsplit('/').next().unwrap_or(&m.id), "size": 0.075, "align": "center", "material": "label" } }),
        );
    }
    let rows = items.len().div_ceil(cols).max(1);
    let bottom = -0.6 - (rows - 1) as f64 * cell_h - 0.72;
    let height = top - bottom;
    let width = cols as f64 * cell_w + 0.4;
    let px_h = ((SHEET_WIDTH as f64) * height / width).round() as u32 / 2 * 2;
    let center = [
        r3(cols as f64 * cell_w * 0.5 - cell_w * 0.5),
        r3((top + bottom) * 0.5),
        0.0,
    ];
    let scene = json!({
        "timeline": { "duration": 1 },
        "canvas": { "width": SHEET_WIDTH, "height": px_h },
        "camera": { "projection": "orthographic", "ortho_height": r3(height), "position": [center[0], center[1], 10], "target": center },
        "environment": { "background": { "solid": "#14171d" } },
        "post": { "bloom": 0 },
        "textures": textures,
        "materials": materials,
        "nodes": nodes,
    });
    (scene, SHEET_WIDTH, px_h)
}
