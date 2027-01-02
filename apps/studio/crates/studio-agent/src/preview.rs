//! Frames the agent renders to look at its own work: where the camera goes for a
//! named view, and how large the pictures sent to a model may be.

use crate::routing::ViewPreset;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat};
use studio_db::Document;
use studio_db::model::{CameraProps, ObjectKind, SceneObject, Transform};

/// The view that leaves the scene camera where the artist put it.
pub const SCENE_CAMERA: &str = "camera";
const PREVIEW_CAMERA: &str = "preview_camera";
/// Where a camera without a target is taken to look.
const STAGE_CENTRE: [f64; 3] = [0.0, 0.35, 0.0];

/// Whether there is anything to draw: the older samples are pictures with no
/// geometry, SVG or text behind them.
pub fn drawable(doc: &Document) -> bool {
    doc.render_asset.is_none()
        || doc
            .objects
            .iter()
            .any(|o| o.geometry.is_some() || o.svg.is_some() || o.text.is_some())
}

fn position_of(doc: &Document, object: &SceneObject) -> [f64; 3] {
    let mut at = object.transform.position;
    let mut parent = object.parent.as_deref();
    for _ in 0..doc.objects.len() {
        let Some(next) = parent.and_then(|id| doc.objects.iter().find(|o| o.id == id)) else {
            break;
        };
        for (axis, value) in at.iter_mut().enumerate() {
            *value += next.transform.position[axis];
        }
        parent = next.parent.as_deref();
    }
    at
}

fn stage_camera() -> SceneObject {
    SceneObject {
        id: PREVIEW_CAMERA.into(),
        name: "Preview camera".into(),
        kind: ObjectKind::Camera,
        parent: None,
        visible: true,
        locked: false,
        transform: Transform {
            position: [0.0, 0.6, 2.6],
            rotation: [0.0; 3],
            scale: [1.0; 3],
        },
        material: None,
        modifiers: Vec::new(),
        light: None,
        camera: Some(CameraProps {
            focal_mm: 50.0,
            aperture: 8.0,
            iso: 100.0,
            target: Some(STAGE_CENTRE),
            near: None,
            far: None,
            projection: None,
            ortho_height: None,
        }),
        anchor: None,
        size_mm: None,
        diff_key: None,
        geometry: None,
        svg: None,
        text: None,
        layer: None,
        clip: None,
        opacity: None,
        color: None,
        with_overrides: None,
        baked: false,
        instances: Vec::new(),
        cast_shadows: None,
        components: None,
    }
}

/// A copy of the scene whose active camera orbits its target as `preset` asks.
/// Camera animation is dropped from the copy so the view holds on every frame.
pub fn framed(mut doc: Document, preset: &ViewPreset) -> Document {
    let active = doc.active_camera.as_deref();
    let found = doc
        .objects
        .iter()
        .position(|o| Some(o.id.as_str()) == active && o.camera.is_some())
        .or_else(|| doc.objects.iter().position(|o| o.camera.is_some()));
    let index = found.unwrap_or_else(|| {
        doc.objects.push(stage_camera());
        doc.objects.len() - 1
    });
    let target = doc.objects[index]
        .camera
        .and_then(|c| c.target)
        .unwrap_or(STAGE_CENTRE);
    let from = position_of(&doc, &doc.objects[index]);
    let distance = (0..3)
        .map(|i| (from[i] - target[i]).powi(2))
        .sum::<f64>()
        .sqrt();
    let radius = (distance * preset.distance).max(0.2);
    let azimuth = preset.azimuth_deg.to_radians();
    let elevation = preset.elevation_deg.to_radians();
    let camera = &mut doc.objects[index];
    camera.parent = None;
    camera.transform.rotation = [0.0; 3];
    camera.transform.position = [
        target[0] + radius * elevation.cos() * azimuth.sin(),
        target[1] + radius * elevation.sin(),
        target[2] + radius * elevation.cos() * azimuth.cos(),
    ];
    if let Some(props) = camera.camera.as_mut() {
        props.target = Some(target);
    }
    let id = camera.id.clone();
    doc.timeline.tracks.retain(|t| t.object != id);
    doc.active_camera = Some(id);
    doc
}

/// An encoded picture within its caps.
#[derive(Debug, Clone, PartialEq)]
pub struct Capped {
    pub url: String,
    pub width: u32,
    pub height: u32,
    /// Encoded bytes, before base64.
    pub bytes: usize,
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", STANDARD.encode(bytes))
}

fn jpeg(image: &DynamicImage, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, quality)
        .encode_image(&image.to_rgb8())
        .map_err(|e| e.to_string())?;
    Ok(out)
}

/// `count` frames spread evenly from the first to `last`, both included.
pub fn sample_frames(last: u32, count: u32) -> Vec<u32> {
    if count <= 1 {
        return vec![last / 2];
    }
    let steps = u64::from(count - 1);
    let mut frames: Vec<u32> = (0..u64::from(count))
        .map(|i| ((i * u64::from(last) + steps / 2) / steps) as u32)
        .collect();
    frames.dedup();
    frames
}

/// Columns of a contact sheet holding `count` frames, keeping it close to square.
pub fn sheet_columns(count: usize) -> u32 {
    (1..).find(|c| (c * c) as usize >= count).unwrap_or(1)
}

/// Pixels of mid grey between panels, so neighbouring frames stay apart.
const SHEET_GAP: u32 = 4;

/// Lays frames out left to right, top to bottom, at the size of the first one.
pub fn contact_sheet(frames: &[String]) -> Result<String, String> {
    let images = frames
        .iter()
        .map(|url| Ok(decode(url)?.2.to_rgb8()))
        .collect::<Result<Vec<_>, String>>()?;
    let (width, height) = images.first().ok_or("there are no frames")?.dimensions();
    let columns = sheet_columns(images.len());
    let rows = (images.len() as u32).div_ceil(columns);
    let mut sheet = image::RgbImage::from_pixel(
        columns * width + (columns - 1) * SHEET_GAP,
        rows * height + (rows - 1) * SHEET_GAP,
        image::Rgb([128, 128, 128]),
    );
    for (i, frame) in (0u32..).zip(&images) {
        let x = i64::from((i % columns) * (width + SHEET_GAP));
        let y = i64::from((i / columns) * (height + SHEET_GAP));
        if frame.dimensions() == (width, height) {
            image::imageops::replace(&mut sheet, frame, x, y);
        } else {
            let sized = image::imageops::resize(frame, width, height, FilterType::Lanczos3);
            image::imageops::replace(&mut sheet, &sized, x, y);
        }
    }
    let mut png = std::io::Cursor::new(Vec::new());
    sheet
        .write_to(&mut png, ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(data_url("image/png", &png.into_inner()))
}

/// The header, bytes and pixels of a `data:image/...;base64,` URL.
fn decode(url: &str) -> Result<(&str, Vec<u8>, DynamicImage), String> {
    let (header, data) = url
        .strip_prefix("data:")
        .and_then(|rest| rest.split_once(";base64,"))
        .ok_or("the frame is not a base64 data URL")?;
    let raw = STANDARD
        .decode(data)
        .map_err(|_| "the frame is not valid base64")?;
    let image = image::load_from_memory(&raw).map_err(|e| format!("unreadable frame: {e}"))?;
    Ok((header, raw, image))
}

/// Shrinks a `data:image/...` URL until its longest edge is at most `max_edge` and
/// its encoded size at most `max_bytes`, preferring lossless PNG and then JPEG at
/// lower quality and smaller sizes.
pub fn cap(url: &str, max_edge: u32, max_bytes: u32, quality: u8) -> Result<Capped, String> {
    let (header, raw, source) = decode(url)?;
    let limit = max_bytes as usize;
    let fits_edge = source.width().max(source.height()) <= max_edge;
    if fits_edge && raw.len() <= limit && matches!(header, "image/png" | "image/jpeg") {
        return Ok(Capped {
            url: url.to_string(),
            width: source.width(),
            height: source.height(),
            bytes: raw.len(),
        });
    }
    let mut edge = max_edge.min(source.width().max(source.height()));
    loop {
        let sized = if source.width().max(source.height()) > edge {
            source.resize(edge, edge, FilterType::Lanczos3)
        } else {
            source.clone()
        };
        let mut png = std::io::Cursor::new(Vec::new());
        sized
            .write_to(&mut png, ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        let png = png.into_inner();
        let mut encoded = (png.len() <= limit).then_some(("image/png", png));
        for q in [quality, quality.saturating_mul(3) / 4, quality / 2] {
            if encoded.is_some() {
                break;
            }
            let bytes = jpeg(&sized, q.max(20))?;
            encoded = (bytes.len() <= limit).then_some(("image/jpeg", bytes));
        }
        if let Some((mime, bytes)) = encoded {
            return Ok(Capped {
                url: data_url(mime, &bytes),
                width: sized.width(),
                height: sized.height(),
                bytes: bytes.len(),
            });
        }
        if edge <= 16 {
            return Err(format!(
                "the frame cannot be made smaller than {limit} bytes"
            ));
        }
        edge = (edge * 3 / 4).max(16);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Routing;
    use studio_db::seeds;

    fn noise(width: u32, height: u32) -> String {
        let mut seed = 7u32;
        let image = image::RgbImage::from_fn(width, height, |_, _| {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            image::Rgb([(seed >> 8) as u8, (seed >> 16) as u8, (seed >> 24) as u8])
        });
        let mut png = std::io::Cursor::new(Vec::new());
        image.write_to(&mut png, ImageFormat::Png).unwrap();
        data_url("image/png", &png.into_inner())
    }

    fn decoded(url: &str) -> (u32, u32, usize) {
        let data = url.split_once(";base64,").unwrap().1;
        let bytes = STANDARD.decode(data).unwrap();
        let image = image::load_from_memory(&bytes).unwrap();
        (image.width(), image.height(), bytes.len())
    }

    #[test]
    fn large_frames_are_cut_to_the_edge_and_byte_caps() {
        let capped = cap(&noise(2400, 1350), 1600, 400_000, 85).unwrap();
        let (width, height, bytes) = decoded(&capped.url);
        assert!(
            width.max(height) <= 1600 && bytes <= 400_000,
            "{width}x{height} {bytes}"
        );
        assert_eq!(
            (width, height, bytes),
            (capped.width, capped.height, capped.bytes)
        );
        assert!(capped.url.starts_with("data:image/jpeg"));

        let small = noise(8, 8);
        assert_eq!(cap(&small, 1600, 400_000, 85).unwrap().url, small);
        let tiny = cap(&noise(640, 360), 320, 24_000, 85).unwrap();
        assert!(tiny.width <= 320 && tiny.bytes <= 24_000);
        assert!(cap("data:text/plain;base64,aGk=", 100, 10_000, 85).is_err());
    }

    #[test]
    fn frames_are_sampled_evenly_and_laid_out_in_reading_order() {
        assert_eq!(sample_frames(144, 6), [0, 29, 58, 86, 115, 144]);
        assert_eq!(sample_frames(144, 1), [72]);
        assert_eq!(sample_frames(2, 6), [0, 1, 2]);
        assert_eq!(
            [1, 2, 4, 5, 6, 9, 12].map(sheet_columns),
            [1, 2, 2, 3, 3, 3, 4]
        );

        let solid = |rgb: [u8; 3]| {
            let mut png = std::io::Cursor::new(Vec::new());
            image::RgbImage::from_pixel(16, 8, image::Rgb(rgb))
                .write_to(&mut png, ImageFormat::Png)
                .unwrap();
            data_url("image/png", &png.into_inner())
        };
        let colours = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];
        let sheet = contact_sheet(&colours.map(solid)).unwrap();
        let pixels = decode(&sheet).unwrap().2.to_rgb8();
        assert_eq!(pixels.dimensions(), (36, 20));
        assert_eq!(pixels.get_pixel(0, 0).0, colours[0]);
        assert_eq!(pixels.get_pixel(20, 0).0, colours[1]);
        assert_eq!(pixels.get_pixel(0, 12).0, colours[2]);
        assert_eq!(pixels.get_pixel(17, 0).0, [128, 128, 128]);
        assert!(contact_sheet(&[]).is_err());
    }

    #[test]
    fn a_view_preset_orbits_the_camera_and_holds_it_still() {
        let doc = seeds::load("empty-studio").unwrap().document;
        let views = Routing::default().render_preview.views;
        let target = doc
            .objects
            .iter()
            .find_map(|o| o.camera.and_then(|c| c.target))
            .unwrap();
        let side = framed(doc.clone(), &views["side"]);
        let camera = side
            .objects
            .iter()
            .find(|o| Some(&o.id) == side.active_camera.as_ref())
            .unwrap();
        assert!(camera.transform.position[0] > target[0] + 0.1);
        assert!((camera.transform.position[2] - target[2]).abs() < 1e-6);
        assert_eq!(camera.camera.unwrap().target, Some(target));
        assert!(side.timeline.tracks.iter().all(|t| t.object != camera.id));

        let mut bare = doc.clone();
        bare.objects.retain(|o| o.camera.is_none());
        bare.active_camera = None;
        let top = framed(bare, &views["top"]);
        assert_eq!(top.active_camera.as_deref(), Some(PREVIEW_CAMERA));
        assert!(drawable(&doc));
        assert!(!drawable(
            &seeds::load("architectural-desk-lamp").unwrap().document
        ));
    }
}
