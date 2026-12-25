//! Raster-to-SVG vectorization powered by `vtracer` (MIT OR Apache-2.0).
//!
//! Converts generated PNG/JPEG/WebP plates under `assets/` into editable SVGs
//! saved alongside them, returning shape and path count metadata to the agent.

use crate::assets::{self, AssetDirs};
use crate::routing::VectorizeConfig;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;
use vtracer::svg::SvgWriter;
use vtracer::{Clustering, ColorImage, Config, Hierarchical, Preset};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VectorizePreset {
    #[default]
    Illustration,
    Logo,
    Outline,
}

impl VectorizePreset {
    pub fn id(self) -> &'static str {
        match self {
            Self::Illustration => "illustration",
            Self::Logo => "logo",
            Self::Outline => "outline",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VectorizeRequest {
    /// Project-relative source image under `assets/`, e.g. `assets/hero.png`.
    pub source: String,
    /// Optional slug for the generated SVG filename under `assets/`.
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub preset: VectorizePreset,
    /// Target color cap (`2..=config.max_colors_limit`). Ignored for binary presets.
    #[serde(default)]
    pub max_colors: Option<usize>,
    /// Speckle side length in pixels (`0..=64`); smaller regions are discarded.
    #[serde(default)]
    pub filter_speckle: Option<usize>,
    /// Curve fitting fidelity from `0.05` (aggressive simplification) to `1.0` (tight fit).
    #[serde(default)]
    pub curve_precision: Option<f64>,
    /// Color separation threshold between stacked layers (`1..=128`).
    #[serde(default)]
    pub layer_difference: Option<i32>,
    /// Emit gapless cutout shapes instead of stacked painter layers.
    #[serde(default)]
    pub cutout: Option<bool>,
    /// Luminance threshold (`0..=255`) for `logo` and `outline` presets.
    #[serde(default)]
    pub binary_threshold: Option<u8>,
    /// Stroke color (`#rrggbb`) used by the `outline` preset.
    #[serde(default)]
    pub stroke_color: Option<String>,
    /// Stroke width in SVG pixels used by the `outline` preset.
    #[serde(default)]
    pub stroke_width: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VectorizeResult {
    pub path: String,
    pub source: String,
    pub preset: VectorizePreset,
    pub width: u32,
    pub height: u32,
    pub path_count: usize,
    pub shape_count: usize,
    pub bytes: usize,
    pub latency_ms: u64,
}

fn is_raster_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp")
    )
}

fn valid_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

fn validate_request(
    dirs: &AssetDirs,
    request: &VectorizeRequest,
    cfg: &VectorizeConfig,
) -> Result<(Vec<u8>, String), String> {
    let file = assets::resolve_regular_file(dirs, &request.source)?;
    if !is_raster_ext(&file) {
        return Err(format!(
            "`{}` must be a PNG, JPEG, or WebP image under assets/",
            request.source
        ));
    }
    let meta =
        fs::symlink_metadata(&file).map_err(|_| format!("`{}` does not exist", request.source))?;
    if !meta.file_type().is_file() {
        return Err(format!("`{}` is not a regular file", request.source));
    }
    if meta.len() > cfg.max_source_bytes as u64 {
        return Err(format!(
            "`{}` exceeds max source size of {} bytes",
            request.source, cfg.max_source_bytes
        ));
    }
    if let Some(precision) = request.curve_precision
        && (!precision.is_finite() || !(0.05..=1.0).contains(&precision))
    {
        return Err("curve_precision must be between 0.05 and 1.0".into());
    }
    if let Some(colors) = request.max_colors
        && !(2..=cfg.max_colors_limit).contains(&colors)
    {
        return Err(format!(
            "max_colors must be between 2 and {}",
            cfg.max_colors_limit
        ));
    }
    if let Some(speckle) = request.filter_speckle
        && speckle > 64
    {
        return Err("filter_speckle must be between 0 and 64".into());
    }
    if let Some(diff) = request.layer_difference
        && !(1..=128).contains(&diff)
    {
        return Err("layer_difference must be between 1 and 128".into());
    }
    if let Some(width) = request.stroke_width
        && (!width.is_finite() || !(cfg.min_stroke_width..=cfg.max_stroke_width).contains(&width))
    {
        return Err(format!(
            "stroke_width must be between {} and {}",
            cfg.min_stroke_width, cfg.max_stroke_width
        ));
    }
    let stroke_color = request
        .stroke_color
        .as_deref()
        .unwrap_or(&cfg.default_stroke_color);
    if !valid_hex_color(stroke_color) {
        return Err("stroke_color must be a #rrggbb hex color".into());
    }
    let bytes = fs::read(&file).map_err(|e| format!("`{}`: {e}", request.source))?;
    Ok((bytes, stroke_color.to_string()))
}

/// Rejects PNG metadata bombs (oversized compressed text/ICC/EXIF chunks) before decoding.
fn check_png_chunks(bytes: &[u8], max_metadata_bytes: u64) -> Result<(), String> {
    const SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if bytes.len() < 8 || &bytes[..8] != SIG {
        return Ok(());
    }
    let mut pos = 8usize;
    let mut meta_total = 0u64;
    while pos + 8 <= bytes.len() {
        let len =
            u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]) as u64;
        let kind = &bytes[pos + 4..pos + 8];
        let next = pos
            .checked_add(12)
            .and_then(|base| base.checked_add(len as usize))
            .ok_or_else(|| "PNG chunk length overflow".to_string())?;
        if next > bytes.len() {
            return Err("truncated PNG chunk".into());
        }
        if matches!(kind, b"zTXt" | b"iTXt" | b"tEXt" | b"eXIf" | b"iCCP") {
            meta_total = meta_total.saturating_add(len);
            if meta_total > max_metadata_bytes {
                return Err(format!(
                    "PNG metadata chunks exceed {max_metadata_bytes} bytes"
                ));
            }
        }
        pos = next;
        if kind == b"IEND" {
            break;
        }
    }
    Ok(())
}

fn decode_color_image(bytes: &[u8], defaults: &VectorizeConfig) -> Result<ColorImage, String> {
    use std::io::Cursor;

    check_png_chunks(bytes, defaults.max_png_metadata_bytes)?;

    // Inspect image dimensions from the header before allocating pixel buffers.
    let reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| format!("could not read source image header: {e}"))?;
    let (header_w, header_h) = reader
        .into_dimensions()
        .map_err(|e| format!("could not read source image dimensions: {e}"))?;
    if header_w == 0 || header_h == 0 {
        return Err("source image is empty".into());
    }
    if header_w > defaults.max_dimension || header_h > defaults.max_dimension {
        return Err(format!(
            "source image {header_w}x{header_h} exceeds max dimension {}",
            defaults.max_dimension
        ));
    }

    let mut limits = image::Limits::default();
    limits.max_image_width = Some(defaults.max_dimension);
    limits.max_image_height = Some(defaults.max_dimension);
    limits.max_alloc = Some(
        (defaults.max_dimension as u64)
            .saturating_mul(defaults.max_dimension as u64)
            .saturating_mul(8)
            .min(defaults.max_decode_alloc_bytes),
    );
    let mut decoder = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| format!("could not read source image header: {e}"))?;
    decoder.limits(limits);
    let img = decoder
        .decode()
        .map_err(|e| format!("could not decode source image: {e}"))?
        .to_rgba8();
    let (width, height) = (img.width(), img.height());
    Ok(ColorImage {
        pixels: img.into_raw(),
        width: width as usize,
        height: height as usize,
    })
}

fn build_vtracer_config(request: &VectorizeRequest, defaults: &VectorizeConfig) -> Config {
    let mut cfg = match request.preset {
        VectorizePreset::Illustration => {
            let mut c = Config::from_preset(Preset::Poster);
            c.clustering = Clustering::ColorCluster;
            c.max_colors = Some(request.max_colors.unwrap_or(defaults.default_colors));
            c
        }
        VectorizePreset::Logo => {
            let mut c = Config::from_preset(Preset::Bw);
            c.clustering = Clustering::Binary;
            c.binary_threshold = request.binary_threshold.unwrap_or(140);
            c
        }
        VectorizePreset::Outline => {
            let mut c = Config::from_preset(Preset::Bw);
            c.clustering = Clustering::Binary;
            c.binary_threshold = request.binary_threshold.unwrap_or(160);
            c
        }
    };
    cfg.filter_speckle = request
        .filter_speckle
        .unwrap_or(defaults.default_filter_speckle);
    if let Some(diff) = request.layer_difference {
        cfg.layer_difference = diff;
    }
    if request.cutout.unwrap_or(false) && cfg.clustering == Clustering::ColorCluster {
        cfg.hierarchical = Hierarchical::Cutout;
    }

    // Higher curve_precision lowers the simplification tolerance and increases decimals.
    let precision = request
        .curve_precision
        .unwrap_or(defaults.default_curve_precision);
    let simplify = ((1.0 - precision) * 3.0).max(0.0);
    cfg.simplify = (simplify > 0.05).then_some(simplify);
    cfg.path_precision = Some(if precision >= 0.85 {
        3
    } else if precision >= 0.5 {
        2
    } else {
        1
    });
    cfg
}

fn ensure_viewbox(svg: &str, width: u32, height: u32) -> String {
    if svg.contains("viewBox=") {
        return svg.to_string();
    }
    let needle = format!("width=\"{width}\" height=\"{height}\">");
    let replacement =
        format!("width=\"{width}\" height=\"{height}\" viewBox=\"0 0 {width} {height}\">");
    svg.replacen(&needle, &replacement, 1)
}

fn convert_to_outline(svg: &str, stroke_color: &str, stroke_width: f64) -> String {
    let mut out = String::with_capacity(svg.len() + 256);
    for line in svg.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("<path d=\"")
            && let Some(end_d) = rest.find('"')
        {
            let d = &rest[..end_d];
            out.push_str(&format!(
                "<path d=\"{d}\" fill=\"none\" stroke=\"{stroke_color}\" stroke-width=\"{stroke_width:.2}\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>\n"
            ));
        } else {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

fn count_paths(svg: &str) -> usize {
    svg.matches("<path ").count()
}

fn output_filename(request: &VectorizeRequest, hash: &str) -> String {
    let base = request.name.as_deref().unwrap_or_else(|| {
        Path::new(&request.source)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("vector")
    });
    let slug: String = studio_cmd::templates::slug(base).chars().take(32).collect();
    let slug = slug.trim_end_matches('-');
    let slug = if slug.is_empty() { "vector" } else { slug };
    format!("svg-{}-{}-{}.svg", request.preset.id(), slug, &hash[..10])
}

fn ensure_not_cancelled(cancelled: &dyn Fn() -> bool) -> Result<(), String> {
    if cancelled() {
        Err("vectorization cancelled".into())
    } else {
        Ok(())
    }
}

/// Converts a raster asset in `assets/` into an editable SVG saved under `assets/`.
pub fn vectorize_asset(
    dirs: &AssetDirs,
    request: &VectorizeRequest,
    defaults: &VectorizeConfig,
) -> Result<VectorizeResult, String> {
    let never = AtomicBool::new(false);
    vectorize_asset_cancellable(dirs, request, defaults, &|| never.load(Ordering::Relaxed))
}

/// Converts a raster asset in `assets/` into an editable SVG, checking `cancelled`
/// before decoding, before tracing, and right before writing the output file.
pub fn vectorize_asset_cancellable(
    dirs: &AssetDirs,
    request: &VectorizeRequest,
    defaults: &VectorizeConfig,
    cancelled: &dyn Fn() -> bool,
) -> Result<VectorizeResult, String> {
    let started = Instant::now();
    ensure_not_cancelled(cancelled)?;
    let (bytes, stroke_color) = validate_request(dirs, request, defaults)?;
    ensure_not_cancelled(cancelled)?;
    let color_img = decode_color_image(&bytes, defaults)?;
    ensure_not_cancelled(cancelled)?;
    let width = color_img.width as u32;
    let height = color_img.height as u32;
    let vcfg = build_vtracer_config(request, defaults);
    let mut pipeline = vcfg
        .build()
        .map_err(|e| format!("vectorization pipeline error: {e}"))?;
    if request.preset == VectorizePreset::Outline {
        pipeline.writer = SvgWriter {
            relative: false,
            shorthands: false,
            precision: vcfg.path_precision,
        };
    }
    let doc = pipeline
        .run(&color_img)
        .map_err(|e| format!("vectorization failed: {e}"))?;
    ensure_not_cancelled(cancelled)?;
    let shape_count = doc.shapes.len();
    let raw_svg = pipeline.writer.write(&doc);
    let stroke_width = request
        .stroke_width
        .unwrap_or(defaults.default_stroke_width);
    let svg = if request.preset == VectorizePreset::Outline {
        convert_to_outline(&raw_svg, &stroke_color, stroke_width)
    } else {
        raw_svg
    };
    let svg = ensure_viewbox(&svg, width, height);
    let path_count = count_paths(&svg);

    let key_seed = format!(
        "{}|{}|{}|{stroke_width:.4}|{:?}|{:?}|{:?}|{:?}|{:?}|{:?}",
        assets::hex(&bytes),
        request.preset.id(),
        stroke_color,
        request.max_colors,
        request.filter_speckle,
        request.curve_precision,
        request.layer_difference,
        request.cutout,
        request.binary_threshold
    );
    let file = output_filename(request, &assets::hex(key_seed.as_bytes()));
    let dest = dirs.assets.join(&file);
    let svg_bytes = svg.into_bytes();
    ensure_not_cancelled(cancelled)?;
    assets::write_atomic(&dest, &svg_bytes)
        .map_err(|e| format!("could not write SVG `{file}`: {e}"))?;

    Ok(VectorizeResult {
        path: format!("assets/{file}"),
        source: request.source.clone(),
        preset: request.preset,
        width,
        height,
        path_count,
        shape_count,
        bytes: svg_bytes.len(),
        latency_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn scratch(name: &str) -> PathBuf {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "motion-vectorize-{name}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("assets")).unwrap();
        dir
    }

    fn write_test_png(path: &Path) {
        let mut img = RgbaImage::from_pixel(128, 128, Rgba([251, 249, 244, 255]));
        // Solid blue rectangle and dark circle so vtracer emits clean distinct shapes.
        for y in 20..76 {
            for x in 18..74 {
                img.put_pixel(x, y, Rgba([29, 92, 255, 255]));
            }
        }
        for y in 40..108 {
            for x in 56..118 {
                let dx = x as f32 - 87.0;
                let dy = y as f32 - 74.0;
                if dx * dx + dy * dy <= 28.0 * 28.0 {
                    img.put_pixel(x, y, Rgba([23, 24, 28, 255]));
                }
            }
        }
        img.save(path).unwrap();
    }

    fn dirs(root: &Path) -> AssetDirs {
        AssetDirs {
            cache: root.join("cache"),
            assets: root.join("assets"),
        }
    }

    #[test]
    fn vectorizes_png_to_svg_for_every_preset_with_accurate_path_count() {
        let root = scratch("presets");
        write_test_png(&root.join("assets/plate.png"));
        let cfg = VectorizeConfig::default();

        for (preset, extra_check) in [
            (VectorizePreset::Illustration, "viewBox=\"0 0 128 128\""),
            (VectorizePreset::Logo, "viewBox=\"0 0 128 128\""),
            (VectorizePreset::Outline, "fill=\"none\" stroke=\"#1d5cff\""),
        ] {
            let res = vectorize_asset(
                &dirs(&root),
                &VectorizeRequest {
                    source: "assets/plate.png".into(),
                    name: Some("plate".into()),
                    preset,
                    max_colors: Some(8),
                    filter_speckle: Some(2),
                    curve_precision: Some(0.8),
                    layer_difference: Some(16),
                    cutout: None,
                    binary_threshold: Some(160),
                    stroke_color: Some("#1d5cff".into()),
                    stroke_width: Some(2.5),
                },
                &cfg,
            )
            .unwrap();

            assert!(res.path.starts_with("assets/svg-"));
            assert!(res.path.ends_with(".svg"));
            assert_eq!((res.width, res.height), (128, 128));
            assert!(res.path_count > 0, "expected paths for {preset:?}");
            assert!(res.shape_count >= res.path_count);

            let saved = fs::read_to_string(
                root.join(
                    res.path
                        .strip_prefix("assets/")
                        .map(|f| format!("assets/{f}"))
                        .unwrap(),
                ),
            )
            .unwrap();
            assert!(saved.contains("<svg"), "missing <svg> tag");
            assert!(saved.contains("</svg>"), "missing </svg> tag");
            assert!(
                saved.contains(extra_check),
                "missing `{extra_check}` in:\n{saved}"
            );
            assert_eq!(saved.matches("<path ").count(), res.path_count);
        }

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_invalid_paths_and_bad_inputs() {
        let root = scratch("invalid");
        fs::write(root.join("assets/notes.txt"), "not an image").unwrap();
        let cfg = VectorizeConfig::default();

        for source in [
            "../escape.png",
            "/etc/passwd",
            "assets/../secret.png",
            "assets/missing.png",
            "assets/notes.txt",
            "other/plate.png",
        ] {
            let err = vectorize_asset(
                &dirs(&root),
                &VectorizeRequest {
                    source: source.into(),
                    name: None,
                    preset: VectorizePreset::Illustration,
                    max_colors: None,
                    filter_speckle: None,
                    curve_precision: None,
                    layer_difference: None,
                    cutout: None,
                    binary_threshold: None,
                    stroke_color: None,
                    stroke_width: None,
                },
                &cfg,
            )
            .unwrap_err();
            assert!(!err.is_empty(), "expected error for {source}");
        }

        // Invalid curve_precision and stroke_color
        write_test_png(&root.join("assets/ok.png"));
        let err = vectorize_asset(
            &dirs(&root),
            &VectorizeRequest {
                source: "assets/ok.png".into(),
                name: None,
                preset: VectorizePreset::Outline,
                max_colors: None,
                filter_speckle: None,
                curve_precision: Some(2.0),
                layer_difference: None,
                cutout: None,
                binary_threshold: None,
                stroke_color: None,
                stroke_width: None,
            },
            &cfg,
        )
        .unwrap_err();
        assert!(err.contains("curve_precision"), "{err}");

        let err = vectorize_asset(
            &dirs(&root),
            &VectorizeRequest {
                source: "assets/ok.png".into(),
                name: None,
                preset: VectorizePreset::Outline,
                max_colors: None,
                filter_speckle: None,
                curve_precision: None,
                layer_difference: None,
                cutout: None,
                binary_threshold: None,
                stroke_color: Some("blue".into()),
                stroke_width: None,
            },
            &cfg,
        )
        .unwrap_err();
        assert!(err.contains("stroke_color"), "{err}");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_oversized_png_from_header_before_decoding_pixels() {
        let root = scratch("header-dim");
        let path = root.join("assets/bomb.png");
        // Minimal valid PNG signature + IHDR declaring 21000x21000 (no pixel data needed).
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&21_000u32.to_be_bytes());
        ihdr.extend_from_slice(&21_000u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        png.extend_from_slice(&(ihdr.len() as u32).to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&ihdr);
        png.extend_from_slice(&0x5097_22f0u32.to_be_bytes());
        // Empty IDAT chunk (length 0 + standard CRC32 0x35AF061E) + IEND, zero pixel data.
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IDAT");
        png.extend_from_slice(&0x35AF_061Eu32.to_be_bytes());
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IEND");
        png.extend_from_slice(&0xAE42_6082u32.to_be_bytes());
        fs::write(&path, &png).unwrap();

        let cfg = VectorizeConfig::default();
        let err = vectorize_asset(
            &dirs(&root),
            &VectorizeRequest {
                source: "assets/bomb.png".into(),
                name: None,
                preset: VectorizePreset::Illustration,
                max_colors: None,
                filter_speckle: None,
                curve_precision: None,
                layer_difference: None,
                cutout: None,
                binary_threshold: None,
                stroke_color: None,
                stroke_width: None,
            },
            &cfg,
        )
        .unwrap_err();
        assert!(err.contains("21000x21000"), "{err}");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn stroke_width_changes_output_filename_hash() {
        let root = scratch("stroke-hash");
        write_test_png(&root.join("assets/plate.png"));
        let cfg = VectorizeConfig::default();
        let run = |stroke_width| {
            vectorize_asset(
                &dirs(&root),
                &VectorizeRequest {
                    source: "assets/plate.png".into(),
                    name: Some("outline".into()),
                    preset: VectorizePreset::Outline,
                    max_colors: None,
                    filter_speckle: Some(2),
                    curve_precision: Some(0.75),
                    layer_difference: None,
                    cutout: None,
                    binary_threshold: Some(160),
                    stroke_color: Some("#17181c".into()),
                    stroke_width: Some(stroke_width),
                },
                &cfg,
            )
            .unwrap()
        };
        let thin = run(1.0);
        let thick = run(4.0);
        assert_ne!(thin.path, thick.path);
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_source_outside_assets_root() {
        let root = scratch("symlink-escape");
        let outside = root.join("outside.png");
        write_test_png(&outside);
        std::os::unix::fs::symlink(&outside, root.join("assets/link.png")).unwrap();
        let cfg = VectorizeConfig::default();
        let err = vectorize_asset(
            &dirs(&root),
            &VectorizeRequest {
                source: "assets/link.png".into(),
                name: None,
                preset: VectorizePreset::Illustration,
                max_colors: None,
                filter_speckle: None,
                curve_precision: None,
                layer_difference: None,
                cutout: None,
                binary_threshold: None,
                stroke_color: None,
                stroke_width: None,
            },
            &cfg,
        )
        .unwrap_err();
        assert!(err.contains("symlink") || err.contains("outside"), "{err}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_png_metadata_bomb_and_cancelled_vectorize_skips_write() {
        let root = scratch("meta-bomb");
        // Valid PNG signature + IHDR + oversized zTXt metadata chunk (> 256 KiB) + IEND.
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&64u32.to_be_bytes());
        ihdr.extend_from_slice(&64u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        png.extend_from_slice(&(ihdr.len() as u32).to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&ihdr);
        png.extend_from_slice(&0u32.to_be_bytes());
        let cfg = VectorizeConfig::default();
        let big = vec![b'a'; (cfg.max_png_metadata_bytes as usize) + 16];
        png.extend_from_slice(&(big.len() as u32).to_be_bytes());
        png.extend_from_slice(b"zTXt");
        png.extend_from_slice(&big);
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(&0u32.to_be_bytes());
        png.extend_from_slice(b"IEND");
        png.extend_from_slice(&0xAE42_6082u32.to_be_bytes());
        fs::write(root.join("assets/meta.png"), &png).unwrap();

        let err = vectorize_asset(
            &dirs(&root),
            &VectorizeRequest {
                source: "assets/meta.png".into(),
                name: None,
                preset: VectorizePreset::Illustration,
                max_colors: None,
                filter_speckle: None,
                curve_precision: None,
                layer_difference: None,
                cutout: None,
                binary_threshold: None,
                stroke_color: None,
                stroke_width: None,
            },
            &cfg,
        )
        .unwrap_err();
        assert!(err.contains("metadata"), "{err}");

        write_test_png(&root.join("assets/ok.png"));
        let err = vectorize_asset_cancellable(
            &dirs(&root),
            &VectorizeRequest {
                source: "assets/ok.png".into(),
                name: Some("should-not-write".into()),
                preset: VectorizePreset::Logo,
                max_colors: None,
                filter_speckle: None,
                curve_precision: None,
                layer_difference: None,
                cutout: None,
                binary_threshold: None,
                stroke_color: None,
                stroke_width: None,
            },
            &cfg,
            &|| true,
        )
        .unwrap_err();
        assert!(err.contains("cancelled"), "{err}");
        let svgs: Vec<_> = fs::read_dir(root.join("assets"))
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().is_some_and(|x| x == "svg"))
            .collect();
        assert!(svgs.is_empty());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn layer_difference_and_cutout_change_output_filename_hash() {
        let root = scratch("ld-cutout-hash");
        write_test_png(&root.join("assets/plate.png"));
        let cfg = VectorizeConfig::default();
        let run = |layer_difference, cutout| {
            vectorize_asset(
                &dirs(&root),
                &VectorizeRequest {
                    source: "assets/plate.png".into(),
                    name: Some("hash".into()),
                    preset: VectorizePreset::Illustration,
                    max_colors: Some(8),
                    filter_speckle: Some(2),
                    curve_precision: Some(0.75),
                    layer_difference,
                    cutout,
                    binary_threshold: None,
                    stroke_color: None,
                    stroke_width: None,
                },
                &cfg,
            )
            .unwrap()
        };
        let a = run(Some(8), Some(false));
        let b = run(Some(32), Some(false));
        let c = run(Some(8), Some(true));
        assert_ne!(a.path, b.path);
        assert_ne!(a.path, c.path);
        let _ = fs::remove_dir_all(root);
    }
}
