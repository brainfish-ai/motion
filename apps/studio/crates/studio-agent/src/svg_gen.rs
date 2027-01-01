//! Native SVG generation, editing, and vectorization via the configured
//! `svg_gen` role chain, with local `vtracer` as the offline raster fallback.
//!
//! All provider IDs, model IDs, endpoints, and limits come from `routing.json`
//! and persisted user configuration.

use crate::assets::{self, AssetDirs, AssetPipeline};
use crate::provider::{ChatRequest, HttpProvider, Message, ModelProvider};
use crate::routing::{ModelRef, Role, RoleConfig, Routing, SvgGenConfig};
use crate::secrets::SecretStore;
use crate::vectorize::{self, VectorizePreset, VectorizeRequest};
use quick_xml::Reader;
use quick_xml::Writer;
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::fs;
use std::path::Path;
use std::time::Instant;
use tokio_util::sync::CancellationToken;

const PREFIX: &str = "assets";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SvgGenRequest {
    /// Instructions for text-to-SVG generation, SVG editing, or image vectorization.
    pub prompt: String,
    /// Optional slug for the saved SVG filename under `assets/`.
    #[serde(default)]
    pub name: Option<String>,
    /// Optional existing project-relative asset under `assets/`:
    /// a raster image (`.png`/`.jpg`/`.jpeg`/`.webp`) for image-to-SVG vectorization,
    /// or an `.svg` file for iterative SVG editing.
    #[serde(default)]
    pub source: Option<String>,
    /// Optional extra raster reference images under `assets/`.
    #[serde(default)]
    pub refs: Vec<String>,
    /// Requested output width in SVG user units (used as viewBox hint).
    #[serde(default)]
    pub width: Option<u32>,
    /// Requested output height in SVG user units (used as viewBox hint).
    #[serde(default)]
    pub height: Option<u32>,
    /// Skip the gateway and vectorize `source` locally with `vtracer`.
    #[serde(default)]
    pub prefer_local: bool,
    /// Preset forwarded to local `vtracer` fallback when vectorizing a raster source.
    #[serde(default)]
    pub preset: VectorizePreset,
    /// Optional color cap forwarded to local `vtracer` fallback.
    #[serde(default)]
    pub max_colors: Option<usize>,
    /// Optional speckle filter size forwarded to local `vtracer` fallback.
    #[serde(default)]
    pub filter_speckle: Option<usize>,
    /// Optional curve precision forwarded to local `vtracer` fallback.
    #[serde(default)]
    pub curve_precision: Option<f64>,
    /// Optional stroke color forwarded to local `vtracer` fallback for outline mode.
    #[serde(default)]
    pub stroke_color: Option<String>,
    /// Optional stroke width forwarded to local `vtracer` fallback for outline mode.
    #[serde(default)]
    pub stroke_width: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SvgGenResult {
    pub path: String,
    /// `"gateway"` or `"local_vtracer"`.
    pub backend: String,
    pub provider: String,
    pub model: String,
    pub width: u32,
    pub height: u32,
    pub path_count: usize,
    pub shape_count: usize,
    pub bytes: usize,
    pub cost_usd: f64,
    pub latency_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_reason: Option<String>,
}

fn is_raster_path(path: &str) -> bool {
    matches!(
        Path::new(path)
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp")
    )
}

fn is_svg_path(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("svg"))
}

#[derive(Debug, Clone, PartialEq)]
pub struct SvgGenError {
    pub message: String,
    pub cost_usd: f64,
}

impl SvgGenError {
    fn free(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            cost_usd: 0.0,
        }
    }

    fn with_cost(message: impl Into<String>, cost_usd: f64) -> Self {
        Self {
            message: message.into(),
            cost_usd,
        }
    }
}

impl fmt::Display for SvgGenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for SvgGenError {}

/// Extracts the first `<svg ...>...</svg>` document from raw text or a markdown fence.
pub fn extract_svg(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    let start = lower
        .find("<svg")
        .filter(|&i| {
            let next = trimmed.as_bytes().get(i + 4).copied();
            matches!(next, Some(b' ' | b'\t' | b'\r' | b'\n' | b'>' | b'/'))
        })
        .ok_or_else(|| "Model reply did not contain an <svg> element".to_string())?;
    let rest = &lower[start..];
    let end_rel = rest
        .rfind("</svg>")
        .ok_or_else(|| "Model reply contained an unclosed <svg> element".to_string())?;
    let end = start + end_rel + "</svg>".len();
    Ok(trimmed[start..end].to_string())
}

fn is_allowed_element(local: &str) -> bool {
    matches!(
        local,
        "svg"
            | "g"
            | "defs"
            | "symbol"
            | "title"
            | "desc"
            | "path"
            | "rect"
            | "circle"
            | "ellipse"
            | "line"
            | "polyline"
            | "polygon"
            | "text"
            | "tspan"
            | "lineargradient"
            | "radialgradient"
            | "stop"
            | "clippath"
            | "mask"
            | "pattern"
            | "filter"
            | "fegaussianblur"
            | "feoffset"
            | "feblend"
            | "fecolormatrix"
            | "fecomposite"
            | "fedropshadow"
            | "feflood"
            | "femerge"
            | "femergenode"
            | "marker"
            | "style"
    )
}

fn is_local_fragment_id(val: &str) -> bool {
    // Use trim_ascii so non-ASCII whitespace (like U+00A0 NBSP) is rejected rather than stripped.
    val.trim_ascii().strip_prefix('#').is_some_and(|id| {
        !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    })
}

fn is_allowed_href_element(elem_lower: &str) -> bool {
    matches!(elem_lower, "lineargradient" | "radialgradient")
}

fn is_allowed_attr(name_lower: &str) -> bool {
    if name_lower.starts_with("on") || name_lower.contains(':') {
        return false;
    }
    matches!(
        name_lower,
        "xmlns"
            | "version"
            | "id"
            | "class"
            | "style"
            | "role"
            | "aria-label"
            | "viewbox"
            | "preserveaspectratio"
            | "width"
            | "height"
            | "x"
            | "y"
            | "x1"
            | "y1"
            | "x2"
            | "y2"
            | "cx"
            | "cy"
            | "r"
            | "rx"
            | "ry"
            | "dx"
            | "dy"
            | "d"
            | "points"
            | "pathlength"
            | "transform"
            | "transform-origin"
            | "fill"
            | "fill-opacity"
            | "fill-rule"
            | "stroke"
            | "stroke-width"
            | "stroke-linecap"
            | "stroke-linejoin"
            | "stroke-miterlimit"
            | "stroke-dasharray"
            | "stroke-dashoffset"
            | "stroke-opacity"
            | "opacity"
            | "color"
            | "display"
            | "visibility"
            | "clip-path"
            | "clip-rule"
            | "mask"
            | "maskunits"
            | "maskcontentunits"
            | "clippathunits"
            | "filter"
            | "filterunits"
            | "primitiveunits"
            | "gradientunits"
            | "gradienttransform"
            | "spreadmethod"
            | "fx"
            | "fy"
            | "fr"
            | "offset"
            | "stop-color"
            | "stop-opacity"
            | "patternunits"
            | "patterncontentunits"
            | "patterntransform"
            | "marker-start"
            | "marker-mid"
            | "marker-end"
            | "markerunits"
            | "markerwidth"
            | "markerheight"
            | "refx"
            | "refy"
            | "orient"
            | "font-family"
            | "font-size"
            | "font-weight"
            | "font-style"
            | "font-variant"
            | "letter-spacing"
            | "word-spacing"
            | "text-anchor"
            | "dominant-baseline"
            | "alignment-baseline"
            | "text-decoration"
            | "paint-order"
            | "vector-effect"
            | "shape-rendering"
            | "stddeviation"
            | "in"
            | "in2"
            | "result"
            | "mode"
            | "type"
            | "values"
            | "operator"
            | "k1"
            | "k2"
            | "k3"
            | "k4"
            | "flood-color"
            | "flood-opacity"
            | "edgecolor"
            | "edge"
    )
}

fn is_allowed_css_property(prop: &str) -> bool {
    matches!(
        prop,
        "fill"
            | "fill-opacity"
            | "fill-rule"
            | "stroke"
            | "stroke-width"
            | "stroke-linecap"
            | "stroke-linejoin"
            | "stroke-dasharray"
            | "stroke-dashoffset"
            | "stroke-opacity"
            | "opacity"
            | "font-family"
            | "font-size"
            | "font-weight"
            | "font-style"
            | "font-variant"
            | "text-anchor"
            | "dominant-baseline"
            | "alignment-baseline"
            | "text-decoration"
            | "letter-spacing"
            | "word-spacing"
            | "visibility"
            | "display"
            | "clip-path"
            | "clip-rule"
            | "mask"
            | "filter"
            | "stop-color"
            | "stop-opacity"
            | "color"
            | "transform"
            | "transform-origin"
            | "vector-effect"
            | "paint-order"
            | "shape-rendering"
            | "flood-color"
            | "flood-opacity"
    )
}

fn has_only_local_urls(normalized_lower: &str) -> bool {
    let mut rest = normalized_lower;
    while let Some(idx) = rest.find("url(") {
        let after = &rest[idx + 4..];
        let Some(close) = after.find(')') else {
            return false;
        };
        let target = after[..close]
            .trim_ascii()
            .trim_matches(|c| c == '"' || c == '\'')
            .trim_ascii();
        if !is_local_fragment_id(target) {
            return false;
        }
        rest = &after[close + 1..];
    }
    true
}

fn has_unsafe_url_or_fn(compact: &str) -> bool {
    compact.contains("javascript:")
        || compact.contains("vbscript:")
        || compact.contains("data:")
        || compact.contains("file:")
        || compact.contains("http:")
        || compact.contains("https:")
        || compact.contains("//")
        || compact.contains("expression(")
        || compact.contains("image-set(")
        || compact.contains("-webkit-image-set(")
        || compact.contains("cross-fade(")
        || compact.contains("element(")
        || compact.contains("src(")
        || !has_only_local_urls(compact)
}

fn normalize_compact(value: &str) -> String {
    value
        .chars()
        .filter(|c| !c.is_control() && !c.is_ascii_whitespace())
        .collect::<String>()
        .to_ascii_lowercase()
}

fn is_safe_css_declarations(decls: &str) -> bool {
    for part in decls.split(';') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((prop, val)) = trimmed.split_once(':') else {
            return false;
        };
        let prop_lower = prop.trim().to_ascii_lowercase();
        if !is_allowed_css_property(&prop_lower) {
            return false;
        }
        let val_compact = normalize_compact(val);
        if has_unsafe_url_or_fn(&val_compact) {
            return false;
        }
    }
    true
}

fn is_safe_css_stylesheet(css: &str) -> bool {
    let mut rest = css.trim();
    if rest.is_empty() {
        return false;
    }
    while !rest.is_empty() {
        let Some(open) = rest.find('{') else {
            return false;
        };
        let selector = rest[..open].trim();
        if selector.is_empty() || selector.contains('}') || selector.contains(';') {
            return false;
        }
        let after_open = &rest[open + 1..];
        let Some(close) = after_open.find('}') else {
            return false;
        };
        let body = &after_open[..close];
        if body.contains('{') || !is_safe_css_declarations(body) {
            return false;
        }
        rest = after_open[close + 1..].trim();
    }
    true
}

fn is_safe_value(value: &str, is_css: bool) -> bool {
    if value
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return false;
    }
    // Browsers parse mask/fill/clip-path/marker-end/etc. as CSS, so block escapes and comments everywhere.
    if value.contains('\\') || value.contains("/*") || value.contains("*/") {
        return false;
    }
    if is_css && (value.contains('@') || value.contains('<') || value.contains('>')) {
        return false;
    }
    let compact = normalize_compact(value);
    !has_unsafe_url_or_fn(&compact)
}

fn parse_length_number(val: &str) -> Option<u32> {
    let num: String = val
        .trim()
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let parsed: f64 = num.parse().ok()?;
    (parsed.is_finite() && parsed > 0.0).then_some(parsed.round() as u32)
}

fn parse_viewbox_dims(val: &str) -> Option<(u32, u32)> {
    let nums: Vec<f64> = val
        .split(|c: char| c.is_whitespace() || c == ',')
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<f64>().ok())
        .collect();
    if nums.len() == 4
        && nums[2].is_finite()
        && nums[3].is_finite()
        && nums[2] > 0.0
        && nums[3] > 0.0
    {
        Some((nums[2].round() as u32, nums[3].round() as u32))
    } else {
        None
    }
}

fn is_shape_tag(local: &str) -> bool {
    matches!(
        local,
        "path" | "rect" | "circle" | "ellipse" | "polygon" | "polyline" | "line"
    )
}

fn resolve_general_ref(name: &str) -> Result<char, String> {
    let ch = if let Some(hex) = name.strip_prefix("#x").or_else(|| name.strip_prefix("#X")) {
        let code = u32::from_str_radix(hex, 16)
            .map_err(|_| format!("Invalid hex character reference `&{name};`"))?;
        char::from_u32(code).ok_or_else(|| format!("Invalid code point in `&{name};`"))?
    } else if let Some(dec) = name.strip_prefix('#') {
        let code = dec
            .parse::<u32>()
            .map_err(|_| format!("Invalid decimal character reference `&{name};`"))?;
        char::from_u32(code).ok_or_else(|| format!("Invalid code point in `&{name};`"))?
    } else {
        match name {
            "amp" => '&',
            "lt" => '<',
            "gt" => '>',
            "quot" => '"',
            "apos" => '\'',
            _ => return Err(format!("Disallowed XML entity reference `&{name};`")),
        }
    };
    if ch == '\0' {
        return Err("SVG document must not contain null character references".into());
    }
    Ok(ch)
}

fn decode_attr_value(
    attr: &quick_xml::events::attributes::Attribute<'_>,
) -> Result<String, String> {
    let val = attr
        .normalized_value(quick_xml::XmlVersion::Implicit1_0)
        .map(|s| s.into_owned())
        .map_err(|e| format!("Invalid SVG attribute encoding: {e}"))?;
    if val.contains('\0') {
        return Err("SVG attribute must not contain null bytes".into());
    }
    Ok(val)
}

#[derive(Default)]
struct RootMeta {
    has_viewbox: bool,
    viewbox_dims: Option<(u32, u32)>,
    width: Option<u32>,
    height: Option<u32>,
}

fn build_clean_start(
    start: &BytesStart<'_>,
    local_lower: &str,
    is_root: bool,
    root_meta: &mut RootMeta,
) -> Result<BytesStart<'static>, String> {
    let mut clean = BytesStart::new(if local_lower == "svg" {
        "svg".to_string()
    } else {
        start.name().as_ref().to_string()
    });
    for item in start.attributes() {
        let attr = item.map_err(|e| format!("Malformed SVG attribute: {e}"))?;
        let raw_name = attr.key.as_ref();
        let name_lower = raw_name.to_ascii_lowercase();
        if name_lower == "href" {
            if is_allowed_href_element(local_lower) {
                let value = decode_attr_value(&attr)?;
                if is_local_fragment_id(&value) {
                    clean.push_attribute(("href", value.trim()));
                }
            }
            continue;
        }
        if !is_allowed_attr(&name_lower) {
            continue;
        }
        let value = decode_attr_value(&attr)?;
        if name_lower == "xmlns" {
            if value.trim() == "http://www.w3.org/2000/svg" {
                clean.push_attribute(("xmlns", "http://www.w3.org/2000/svg"));
            }
            continue;
        }
        let is_css = name_lower == "style";
        if !is_safe_value(&value, is_css) || (is_css && !is_safe_css_declarations(&value)) {
            continue;
        }
        if is_root {
            if name_lower == "viewbox" {
                root_meta.has_viewbox = true;
                root_meta.viewbox_dims = parse_viewbox_dims(&value);
            } else if name_lower == "width" {
                root_meta.width = parse_length_number(&value);
            } else if name_lower == "height" {
                root_meta.height = parse_length_number(&value);
            }
        }
        clean.push_attribute((raw_name, value.as_str()));
    }
    Ok(clean)
}

/// Extracts and strictly allowlist-sanitizes an SVG document via `quick-xml`.
pub fn sanitize_svg(
    raw: &str,
    cfg: &SvgGenConfig,
    fallback_w: Option<u32>,
    fallback_h: Option<u32>,
) -> Result<(String, u32, u32, usize, usize), String> {
    if raw.contains('\0') {
        return Err("SVG document must not contain null bytes".into());
    }
    let extracted = extract_svg(raw)?;
    let mut reader = Reader::from_str(&extracted);
    reader.config_mut().trim_text(false);
    reader.config_mut().check_end_names = true;

    let mut writer = Writer::new(Vec::new());
    let mut buf = Vec::new();
    let mut skip_depth: usize = 0;
    let mut saw_root = false;
    let mut root_closed = false;
    let mut root_meta = RootMeta::default();
    let mut in_style = false;
    let mut style_buf = String::new();
    let mut open_stack: Vec<String> = Vec::new();
    let mut path_count = 0usize;
    let mut shape_count = 0usize;

    loop {
        let event = reader
            .read_event_into(&mut buf)
            .map_err(|e| format!("Malformed SVG XML: {e}"))?;
        match event {
            Event::Eof => break,
            Event::DocType(_) => {
                return Err("SVG document must not contain DOCTYPE declarations".into());
            }
            Event::PI(_) => {
                return Err("SVG document must not contain processing instructions".into());
            }
            Event::Decl(_) | Event::Comment(_) => {}
            Event::Start(ref start) => {
                if skip_depth > 0 {
                    skip_depth += 1;
                    buf.clear();
                    continue;
                }
                let name = start.name();
                let raw_name = name.as_ref();
                let local_lower = raw_name.to_ascii_lowercase();
                if !saw_root {
                    if local_lower != "svg" || raw_name.contains(':') {
                        return Err("SVG root element must be unprefixed <svg>".into());
                    }
                    saw_root = true;
                    let mut clean = build_clean_start(start, &local_lower, true, &mut root_meta)?;
                    if !root_meta.has_viewbox {
                        let w = root_meta.width.or(fallback_w).unwrap_or(512);
                        let h = root_meta.height.or(fallback_h).unwrap_or(512);
                        clean.push_attribute(("viewBox", format!("0 0 {w} {h}").as_str()));
                        root_meta.has_viewbox = true;
                        root_meta.viewbox_dims = Some((w, h));
                    }
                    writer
                        .write_event(Event::Start(clean))
                        .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                    open_stack.push("svg".to_string());
                } else if root_closed {
                    return Err("SVG document must contain a single root element".into());
                } else if raw_name.contains(':') || !is_allowed_element(&local_lower) {
                    skip_depth = 1;
                } else if local_lower == "style" {
                    if in_style {
                        return Err("Nested <style> elements are not allowed".into());
                    }
                    in_style = true;
                    style_buf.clear();
                    open_stack.push("style".to_string());
                } else if in_style {
                    return Err("Elements are not allowed inside <style>".into());
                } else {
                    let clean = build_clean_start(start, &local_lower, false, &mut root_meta)?;
                    if local_lower == "path" {
                        path_count += 1;
                    }
                    if is_shape_tag(&local_lower) {
                        shape_count += 1;
                    }
                    writer
                        .write_event(Event::Start(clean))
                        .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                    open_stack.push(raw_name.to_string());
                }
            }
            Event::Empty(ref start) => {
                if skip_depth > 0 {
                    buf.clear();
                    continue;
                }
                let name = start.name();
                let raw_name = name.as_ref();
                let local_lower = raw_name.to_ascii_lowercase();
                if !saw_root {
                    if local_lower != "svg" || raw_name.contains(':') {
                        return Err("SVG root element must be unprefixed <svg>".into());
                    }
                    saw_root = true;
                    root_closed = true;
                    let mut clean = build_clean_start(start, &local_lower, true, &mut root_meta)?;
                    if !root_meta.has_viewbox {
                        let w = root_meta.width.or(fallback_w).unwrap_or(512);
                        let h = root_meta.height.or(fallback_h).unwrap_or(512);
                        clean.push_attribute(("viewBox", format!("0 0 {w} {h}").as_str()));
                        root_meta.has_viewbox = true;
                        root_meta.viewbox_dims = Some((w, h));
                    }
                    writer
                        .write_event(Event::Empty(clean))
                        .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                } else if root_closed {
                    return Err("SVG document must contain a single root element".into());
                } else if in_style && local_lower == "style" {
                    return Err("Nested <style> elements are not allowed".into());
                } else if raw_name.contains(':')
                    || !is_allowed_element(&local_lower)
                    || local_lower == "style"
                {
                    // Drop disallowed or empty style elements.
                } else if in_style {
                    return Err("Elements are not allowed inside <style>".into());
                } else {
                    let clean = build_clean_start(start, &local_lower, false, &mut root_meta)?;
                    if local_lower == "path" {
                        path_count += 1;
                    }
                    if is_shape_tag(&local_lower) {
                        shape_count += 1;
                    }
                    writer
                        .write_event(Event::Empty(clean))
                        .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                }
            }
            Event::End(_) => {
                if skip_depth > 0 {
                    skip_depth -= 1;
                    buf.clear();
                    continue;
                }
                if let Some(tag) = open_stack.pop() {
                    if in_style && tag == "style" {
                        in_style = false;
                        if !style_buf.trim().is_empty()
                            && is_safe_value(&style_buf, true)
                            && is_safe_css_stylesheet(&style_buf)
                        {
                            writer
                                .write_event(Event::Start(BytesStart::new("style")))
                                .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                            writer
                                .write_event(Event::Text(BytesText::new(&style_buf)))
                                .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                            writer
                                .write_event(Event::End(BytesEnd::new("style")))
                                .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                        }
                        style_buf.clear();
                    } else {
                        if open_stack.is_empty() && tag == "svg" {
                            root_closed = true;
                        }
                        writer
                            .write_event(Event::End(BytesEnd::new(tag)))
                            .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                    }
                }
            }
            Event::Text(ref text) => {
                if skip_depth > 0 {
                    buf.clear();
                    continue;
                }
                let raw_text = text.as_ref();
                if in_style {
                    style_buf.push_str(raw_text);
                } else if saw_root && !root_closed {
                    writer
                        .write_event(Event::Text(BytesText::new(raw_text)))
                        .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                }
            }
            Event::CData(ref cdata) => {
                if skip_depth > 0 {
                    buf.clear();
                    continue;
                }
                let raw_text = cdata.as_ref();
                if in_style {
                    style_buf.push_str(raw_text);
                } else if saw_root && !root_closed {
                    writer
                        .write_event(Event::Text(BytesText::new(raw_text)))
                        .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                }
            }
            Event::GeneralRef(ref gref) => {
                if skip_depth > 0 {
                    buf.clear();
                    continue;
                }
                let name = gref.as_ref();
                let resolved = resolve_general_ref(name)?;
                if in_style {
                    style_buf.push(resolved);
                } else if saw_root && !root_closed {
                    let s = resolved.to_string();
                    writer
                        .write_event(Event::Text(BytesText::new(&s)))
                        .map_err(|e| format!("Could not write sanitized SVG: {e}"))?;
                }
            }
        }
        buf.clear();
    }

    if !saw_root || !root_closed {
        return Err("Sanitized output is not a valid SVG document".into());
    }

    let svg = String::from_utf8(writer.into_inner())
        .map_err(|e| format!("Sanitized SVG is not valid UTF-8: {e}"))?;
    if svg.len() > cfg.max_output_bytes {
        return Err(format!(
            "Generated SVG exceeds max output size of {} bytes",
            cfg.max_output_bytes
        ));
    }
    let (width, height) = root_meta.viewbox_dims.unwrap_or_else(|| {
        (
            root_meta.width.or(fallback_w).unwrap_or(512),
            root_meta.height.or(fallback_h).unwrap_or(512),
        )
    });
    Ok((svg, width, height, path_count, shape_count))
}

fn save_svg(dirs: &AssetDirs, request: &SvgGenRequest, svg: &str) -> Result<String, String> {
    let label = request.name.as_deref().unwrap_or(&request.prompt);
    let label = if label.chars().any(|c| c.is_ascii_alphanumeric()) {
        label
    } else {
        "vector"
    };
    let slug: String = studio_cmd::templates::slug(label)
        .chars()
        .take(32)
        .collect();
    let hash = assets::hex(svg.as_bytes());
    let file = format!("svg-{}-{}.svg", slug.trim_end_matches('-'), &hash[..10]);
    let target = dirs.assets.join(&file);
    assets::write_atomic(&target, svg.as_bytes())
        .map_err(|e| format!("Could not save SVG: {e}"))?;
    Ok(format!("{PREFIX}/{file}"))
}

struct LocalFallback<'a> {
    dirs: &'a AssetDirs,
    routing: &'a Routing,
    request: &'a SvgGenRequest,
    source: &'a str,
    started: Instant,
    spent_usd: f64,
    reason: Option<String>,
    cancel: CancellationToken,
}

async fn fallback_local(ctx: LocalFallback<'_>) -> Result<SvgGenResult, SvgGenError> {
    if ctx.cancel.is_cancelled() {
        return Err(SvgGenError::with_cost(
            "SVG generation cancelled",
            ctx.spent_usd,
        ));
    }
    let dirs_owned = ctx.dirs.clone();
    let vec_cfg = ctx.routing.assets.vectorize.clone();
    let vec_req = VectorizeRequest {
        source: ctx.source.to_string(),
        name: ctx.request.name.clone(),
        preset: ctx.request.preset,
        max_colors: ctx.request.max_colors,
        filter_speckle: ctx.request.filter_speckle,
        curve_precision: ctx.request.curve_precision,
        layer_difference: None,
        cutout: None,
        binary_threshold: None,
        stroke_color: ctx.request.stroke_color.clone(),
        stroke_width: ctx.request.stroke_width,
    };
    let cancel_bg = ctx.cancel.clone();
    let res = tokio::select! {
        () = ctx.cancel.cancelled() => {
            return Err(SvgGenError::with_cost("SVG generation cancelled", ctx.spent_usd));
        }
        joined = tokio::task::spawn_blocking(move || {
            vectorize::vectorize_asset_cancellable(
                &dirs_owned,
                &vec_req,
                &vec_cfg,
                &|| cancel_bg.is_cancelled(),
            )
        }) => {
            joined
                .map_err(|e| SvgGenError::with_cost(format!("Vectorize task failed: {e}"), ctx.spent_usd))?
                .map_err(|e| SvgGenError::with_cost(e, ctx.spent_usd))?
        }
    };
    Ok(SvgGenResult {
        path: res.path,
        backend: "local_vtracer".into(),
        provider: "local".into(),
        model: "vtracer".into(),
        width: res.width,
        height: res.height,
        path_count: res.path_count,
        shape_count: res.shape_count,
        bytes: res.bytes,
        cost_usd: ctx.spent_usd,
        latency_ms: ctx.started.elapsed().as_millis() as u64,
        fallback_reason: ctx.reason,
    })
}

fn build_message(
    dirs: &AssetDirs,
    routing: &Routing,
    request: &SvgGenRequest,
) -> Result<Message, String> {
    let cfg = &routing.assets.svg_gen;
    let prompt = request.prompt.trim();
    if prompt.is_empty() {
        return Err("SVG generation prompt must not be empty".into());
    }
    if prompt.chars().count() > cfg.max_prompt_chars {
        return Err(format!(
            "SVG generation prompt exceeds max length of {} characters",
            cfg.max_prompt_chars
        ));
    }
    let mut parts = vec![prompt.to_string()];
    if let (Some(w), Some(h)) = (request.width, request.height) {
        parts.push(format!("Use viewBox=\"0 0 {w} {h}\"."));
    }
    let mut images = Vec::new();
    if let Some(source) = &request.source {
        if is_svg_path(source) {
            let file = assets::resolve_regular_file(dirs, source)?;
            let meta =
                fs::symlink_metadata(&file).map_err(|_| format!("`{source}` does not exist"))?;
            if meta.len() > cfg.max_edit_svg_bytes as u64 {
                return Err(format!(
                    "`{source}` exceeds max editable SVG size of {} bytes",
                    cfg.max_edit_svg_bytes
                ));
            }
            let text =
                fs::read_to_string(&file).map_err(|e| format!("Could not read `{source}`: {e}"))?;
            parts.push(format!(
                "Edit this existing SVG according to the instructions and return only the updated <svg>...</svg>:\n{text}"
            ));
        } else if is_raster_path(source) {
            let img = assets::read_image(dirs, source, routing.assets.max_ref_bytes)?;
            images.push(assets::data_url(&img));
            parts.push(
                "Vectorize the attached raster image into clean, layered <svg> paths with solid fills and crisp curves."
                    .into(),
            );
        } else {
            return Err(format!(
                "`{source}` must be an SVG or raster image (PNG, JPEG, WebP) under assets/"
            ));
        }
    }
    for ref_path in request.refs.iter().take(routing.assets.max_refs) {
        let img = assets::read_image(dirs, ref_path, routing.assets.max_ref_bytes)?;
        images.push(assets::data_url(&img));
    }
    let mut msg = Message::user(parts.join("\n\n"));
    msg.images = images;
    Ok(msg)
}

struct GatewayCall<'a> {
    routing: &'a Routing,
    target: &'a ModelRef,
    config: &'a RoleConfig,
    message: &'a Message,
    request: &'a SvgGenRequest,
    dirs: &'a AssetDirs,
    started: Instant,
}

async fn run_gateway_candidate(
    call: &GatewayCall<'_>,
    provider: &dyn ModelProvider,
) -> Result<SvgGenResult, SvgGenError> {
    let chat = ChatRequest {
        system: "You are a vector graphics engine. Return only a single self-contained, valid <svg>...</svg> document with clean paths, explicit viewBox, and no scripts, foreignObject, external links, or event handlers.".into(),
        messages: vec![call.message.clone()],
        model: call.target.model.clone(),
        temperature: call
            .routing
            .temperature(&call.target.model, call.config.temperature),
        max_tokens: call.config.max_tokens,
        tools: Vec::new(),
        effort: None,
        cache: false,
        stable_prefix: None,
        hide_thinking: true,
    };
    let reply = provider.complete(&chat, &|_| {}).await.map_err(|e| {
        SvgGenError::free(format!(
            "{}/{}: {e}",
            call.target.provider, call.target.model
        ))
    })?;
    // Charge as soon as the provider responds so rejected or failed outputs still count.
    let cost_usd = call
        .routing
        .cost(call.target, reply.input_tokens, reply.output_tokens);
    let (svg, width, height, path_count, shape_count) = sanitize_svg(
        &reply.text,
        &call.routing.assets.svg_gen,
        call.request.width,
        call.request.height,
    )
    .map_err(|e| SvgGenError::with_cost(e, cost_usd))?;
    let bytes = svg.len();
    let path =
        save_svg(call.dirs, call.request, &svg).map_err(|e| SvgGenError::with_cost(e, cost_usd))?;
    Ok(SvgGenResult {
        path,
        backend: "gateway".into(),
        provider: call.target.provider.clone(),
        model: call.target.model.clone(),
        width,
        height,
        path_count,
        shape_count,
        bytes,
        cost_usd,
        latency_ms: call.started.elapsed().as_millis() as u64,
        fallback_reason: None,
    })
}

/// Generates, edits, or vectorizes an SVG using the configured `svg_gen` chain,
/// falling back to local `vtracer` when requested, unconfigured, or unavailable.
pub async fn generate_svg(
    routing: &Routing,
    secrets: &dyn SecretStore,
    dirs: &AssetDirs,
    request: &SvgGenRequest,
    budget_usd: f64,
) -> Result<SvgGenResult, SvgGenError> {
    generate_svg_cancellable(
        routing,
        secrets,
        dirs,
        request,
        budget_usd,
        CancellationToken::new(),
    )
    .await
}

/// Cancellable variant of [`generate_svg`]. Runs local `vtracer` fallback on
/// `spawn_blocking` and stops before writing output when `cancel` is triggered.
pub async fn generate_svg_cancellable(
    routing: &Routing,
    secrets: &dyn SecretStore,
    dirs: &AssetDirs,
    request: &SvgGenRequest,
    budget_usd: f64,
    cancel: CancellationToken,
) -> Result<SvgGenResult, SvgGenError> {
    let started = Instant::now();
    let raster_source = request.source.as_deref().filter(|s| is_raster_path(s));

    if cancel.is_cancelled() {
        return Err(SvgGenError::free("SVG generation cancelled"));
    }

    if request.prefer_local {
        let source = raster_source.ok_or_else(|| {
            SvgGenError::free(
                "Local SVG vectorization requires a raster `source` image under assets/",
            )
        })?;
        return fallback_local(LocalFallback {
            dirs,
            routing,
            request,
            source,
            started,
            spent_usd: 0.0,
            reason: Some("Local vectorization requested".into()),
            cancel,
        })
        .await;
    }

    let chain = routing.chain(Role::SvgGen);
    let config = routing.role_config(Role::SvgGen);
    let pipeline = AssetPipeline {
        routing,
        secrets,
        dirs: dirs.clone(),
    };

    let mut errors = Vec::new();
    let mut spent_usd = 0.0;
    if let (Some(config), false) = (config, chain.is_empty()) {
        if budget_usd <= 0.0 {
            errors.push("SVG generation budget exhausted for this turn".into());
        } else {
            let message = build_message(dirs, routing, request).map_err(SvgGenError::free)?;
            for target in &chain {
                if cancel.is_cancelled() {
                    return Err(SvgGenError::with_cost(
                        "SVG generation cancelled",
                        spent_usd,
                    ));
                }
                if spent_usd >= budget_usd {
                    errors.push("SVG generation budget exhausted for this turn".into());
                    break;
                }
                let Some(provider_cfg) = routing.provider(&target.provider) else {
                    errors.push(format!("Unknown provider `{}`", target.provider));
                    continue;
                };
                let key = match pipeline.key_for(provider_cfg) {
                    Ok(key) => key,
                    Err(err) => {
                        errors.push(format!("{}: {err}", provider_cfg.label));
                        continue;
                    }
                };
                let http = match HttpProvider::new(provider_cfg, key) {
                    Ok(http) => http,
                    Err(err) => {
                        errors.push(format!("{}: {err}", provider_cfg.label));
                        continue;
                    }
                };
                let call = GatewayCall {
                    routing,
                    target,
                    config: &config,
                    message: &message,
                    request,
                    dirs,
                    started,
                };
                let candidate = tokio::select! {
                    () = cancel.cancelled() => {
                        return Err(SvgGenError::with_cost("SVG generation cancelled", spent_usd));
                    }
                    res = run_gateway_candidate(&call, &http) => res,
                };
                match candidate {
                    Ok(mut result) => {
                        result.cost_usd += spent_usd;
                        return Ok(result);
                    }
                    Err(err) => {
                        spent_usd += err.cost_usd;
                        errors.push(err.message);
                    }
                }
            }
        }
    } else {
        errors.push("No model is assigned to SVG Generation".into());
    }

    if cancel.is_cancelled() {
        return Err(SvgGenError::with_cost(
            "SVG generation cancelled",
            spent_usd,
        ));
    }

    let reason = errors.join("; ");
    if let Some(source) = raster_source {
        return fallback_local(LocalFallback {
            dirs,
            routing,
            request,
            source,
            started,
            spent_usd,
            reason: Some(reason),
            cancel,
        })
        .await;
    }
    Err(SvgGenError::with_cost(
        format!(
            "SVG generation failed ({reason}). Add a gateway API key for SVG Generation or supply a raster `source` image to use local vtracer."
        ),
        spent_usd,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::{ChatResponse, FinishReason, ProviderError};
    use crate::secrets::MemoryStore;
    use async_trait::async_trait;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDirs {
        root: PathBuf,
        dirs: AssetDirs,
    }

    impl Drop for TempDirs {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn temp_dirs() -> TempDirs {
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "motion-studio-svg-gen-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let dirs = AssetDirs {
            cache: root.join("cache"),
            assets: root.join("assets"),
        };
        fs::create_dir_all(&dirs.cache).unwrap();
        fs::create_dir_all(&dirs.assets).unwrap();
        TempDirs { root, dirs }
    }

    struct StubSvgProvider {
        reply: String,
    }

    #[async_trait]
    impl ModelProvider for StubSvgProvider {
        async fn complete(
            &self,
            _request: &ChatRequest,
            _on_delta: crate::provider::DeltaSink<'_>,
        ) -> Result<ChatResponse, ProviderError> {
            Ok(ChatResponse {
                text: self.reply.clone(),
                tool_calls: Vec::new(),
                input_tokens: 1_000,
                output_tokens: 500,
                cache_read_tokens: 0,
                cache_write_tokens: 0,
                finish_reason: Some(FinishReason::Stop),
                native: None,
            })
        }

        async fn ping(&self) -> Result<String, ProviderError> {
            Ok("ok".into())
        }
    }

    fn write_sample_png(dirs: &AssetDirs, name: &str) {
        let mut img = image::RgbaImage::new(48, 48);
        for (x, y, px) in img.enumerate_pixels_mut() {
            *px = if (10..38).contains(&x) && (10..38).contains(&y) {
                image::Rgba([29, 92, 255, 255])
            } else {
                image::Rgba([255, 255, 255, 255])
            };
        }
        img.save(dirs.assets.join(name)).unwrap();
    }

    #[test]
    fn svg_gen_routing_defaults_and_migration() {
        let routing = Routing::default();
        let chain = routing.chain(Role::SvgGen);
        assert_eq!(chain.len(), 2);
        assert_eq!(chain[0].provider, "vercel_gateway");
        assert_eq!(chain[0].model, "quiverai/arrow-2.5");
        assert_eq!(chain[1].provider, "vercel_gateway");
        assert_eq!(chain[1].model, "quiverai/arrow-2.5-telos");
        assert_eq!(routing.pricing["quiverai/arrow-2.5"], [4.0, 20.0]);
        assert_eq!(routing.pricing["quiverai/arrow-2.5-telos"], [6.0, 30.0]);
        assert_eq!(routing.model_labels["quiverai/arrow-2.5"], "Arrow 2.5");
        assert_eq!(
            routing.model_labels["quiverai/arrow-2.5-telos"],
            "Arrow 2.5 Telos"
        );

        let mut old: serde_json::Value = serde_json::to_value(Routing::default()).unwrap();
        old["version"] = 8.into();
        old["roles"].as_object_mut().unwrap().remove("svg_gen");
        let vercel = old["providers"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|p| p["id"] == "vercel_gateway")
            .unwrap();
        vercel["models"]
            .as_array_mut()
            .unwrap()
            .retain(|m| !m.as_str().unwrap_or_default().starts_with("quiverai/"));
        vercel["role_models"]
            .as_object_mut()
            .unwrap()
            .remove("svg_gen");
        let migrated: Routing = serde_json::from_value::<Routing>(old).unwrap().migrate();
        assert_eq!(migrated.version, Routing::default().version);
        assert_eq!(migrated.chain(Role::SvgGen)[0].model, "quiverai/arrow-2.5");
        assert_eq!(
            migrated.chain(Role::SvgGen)[1].model,
            "quiverai/arrow-2.5-telos"
        );
    }

    #[test]
    fn extract_and_sanitize_strips_dangerous_content() {
        let cfg = SvgGenConfig::default();
        let dirty = r##"Here is your icon:
```svg
<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" onload="alert(1)">
  <script>alert('xss')</script>
  <foreignObject width="10" height="10"><div>bad</div></foreignObject>
  <iframe src="https://evil.test"></iframe>
  <a href="javascript:alert(1)" xlink:href="JavaScript:void(0)"><rect width="120" height="80" fill="#1d5cff" onclick="boom()"/></a>
  <path d="M10 10 L110 70" stroke="#17181c" style="width:expression(alert(1))"/>
  <circle cx="60" cy="40" r="20" fill="#ffffff"/>
</svg>
```"##;
        let (clean, w, h, paths, shapes) = sanitize_svg(dirty, &cfg, None, None).unwrap();
        assert_eq!((w, h), (120, 80));
        assert_eq!(paths, 1);
        assert_eq!(shapes, 2);
        assert!(clean.contains("viewBox=\"0 0 120 80\""));
        let lower = clean.to_ascii_lowercase();
        assert!(!lower.contains("<script"));
        assert!(!lower.contains("<foreignobject"));
        assert!(!lower.contains("<iframe"));
        assert!(!lower.contains("<a "));
        assert!(!lower.contains("<!doctype"));
        assert!(!lower.contains("<!entity"));
        assert!(!lower.contains("onload"));
        assert!(!lower.contains("onclick"));
        assert!(!lower.contains("javascript:"));
        assert!(!lower.contains("expression("));
        assert!(clean.contains("<path d=\"M10 10 L110 70\""));
        assert!(clean.contains("<circle cx=\"60\" cy=\"40\" r=\"20\" fill=\"#ffffff\""));
    }

    #[test]
    fn sanitize_blocks_all_hostile_svg_vectors() {
        let cfg = SvgGenConfig::default();
        let vectors: &[(&str, &str)] = &[
            (
                "nested_splice",
                r#"<svg width="10" height="10"><scr<foreignObject/>ipt>alert(1)</script></svg>"#,
            ),
            (
                "ns_script",
                r#"<svg width="10" height="10" xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>"#,
            ),
            (
                "ns_foreign",
                r#"<svg width="10" height="10" xmlns:svg="http://www.w3.org/2000/svg"><svg:foreignObject><div/></svg:foreignObject></svg>"#,
            ),
            (
                "svg_slash_onload",
                r#"<svg/onload="alert(1)" width="10" height="10"><rect width="5" height="5"/></svg>"#,
            ),
            (
                "entity_js_href",
                r#"<svg width="10" height="10"><a href="&#106;avascript:alert(1)"><rect width="5" height="5"/></a></svg>"#,
            ),
            (
                "entity_js_hex",
                r#"<svg width="10" height="10"><a href="&#x6a;avascript:alert(1)"><rect width="5" height="5"/></a></svg>"#,
            ),
            (
                "set_href",
                r#"<svg width="10" height="10"><set attributeName="href" to="javascript:alert(1)"/></svg>"#,
            ),
            (
                "animate_href",
                r#"<svg width="10" height="10"><animate attributeName="xlink:href" values="https://evil.test/x"/></svg>"#,
            ),
            (
                "animate_transform",
                r#"<svg width="10" height="10"><animateTransform attributeName="transform" type="rotate" from="0" to="360"/></svg>"#,
            ),
            (
                "animate_motion",
                r#"<svg width="10" height="10"><animateMotion path="M0 0 L10 10"/></svg>"#,
            ),
            (
                "style_import",
                r#"<svg width="10" height="10"><style>@import url("https://evil.test/x.css");</style></svg>"#,
            ),
            (
                "style_escaped_import",
                r#"<svg width="10" height="10"><style>\69 mport url("https://evil.test/x.css");</style></svg>"#,
            ),
            (
                "style_comment_url",
                r#"<svg width="10" height="10"><style>rect { fill: /*x*/ url(https://evil.test/a.svg#b); }</style></svg>"#,
            ),
            (
                "style_attr_ext_url",
                r#"<svg width="10" height="10"><rect width="5" height="5" style="fill:url(https://evil.test/a.png)"/></svg>"#,
            ),
            (
                "style_attr_import",
                r#"<svg width="10" height="10"><rect width="5" height="5" style="@import 'https://evil.test/a.css'"/></svg>"#,
            ),
            (
                "style_attr_expr",
                r#"<svg width="10" height="10"><rect width="5" height="5" style="width:expression(alert(1))"/></svg>"#,
            ),
            (
                "ext_image",
                r#"<svg width="10" height="10"><image href="https://evil.test/a.png" width="5" height="5"/></svg>"#,
            ),
            (
                "ext_use",
                r#"<svg width="10" height="10"><use href="https://evil.test/a.svg#icon"/></svg>"#,
            ),
            (
                "ext_feimage",
                r#"<svg width="10" height="10"><filter id="f"><feImage href="https://evil.test/a.png"/></filter></svg>"#,
            ),
            (
                "fill_ext_url",
                r#"<svg width="10" height="10"><rect width="5" height="5" fill="url(https://evil.test/grad#g)"/></svg>"#,
            ),
            (
                "data_url_fill",
                r#"<svg width="10" height="10"><rect width="5" height="5" fill="url(data:image/svg+xml;base64,AAAA)"/></svg>"#,
            ),
            (
                "proto_rel_url",
                r#"<svg width="10" height="10"><rect width="5" height="5" filter="url(//evil.test/f.svg#x)"/></svg>"#,
            ),
            (
                "xml_pi",
                r#"<svg width="10" height="10"><?xml-stylesheet type="text/xsl" href="https://evil.test/x.xsl"?><rect width="5" height="5"/></svg>"#,
            ),
            (
                "xxe_entity",
                r#"<svg width="10" height="10"><text>&xxe;</text></svg>"#,
            ),
            (
                "doctype_inside",
                r#"<svg width="10" height="10"><!DOCTYPE svg><rect width="5" height="5"/></svg>"#,
            ),
            (
                "vbscript_handler",
                r#"<svg width="10" height="10"><rect width="5" height="5" ONMOUSEOVER="vbscript:msgbox(1)"/></svg>"#,
            ),
        ];
        for (label, raw) in vectors {
            match sanitize_svg(raw, &cfg, None, None) {
                Err(_) => {}
                Ok((clean, _, _, _, _)) => {
                    let lower = clean.to_ascii_lowercase();
                    for banned in [
                        "script",
                        "foreignobject",
                        "onload",
                        "onmouseover",
                        "onclick",
                        "javascript:",
                        "vbscript:",
                        "@import",
                        "expression(",
                        "https://",
                        "http://",
                        "//evil",
                        "<set",
                        "<animate",
                        "<image",
                        "<use",
                        "<feimage",
                        "xlink:",
                        "href=",
                        "xml-stylesheet",
                        "<!doctype",
                        "&xxe;",
                        "data:image",
                    ] {
                        assert!(
                            !lower.contains(banned),
                            "vector `{label}` leaked `{banned}` in: {clean}"
                        );
                    }
                    assert!(
                        !lower.contains("<style"),
                        "vector `{label}` leaked `<style>` in: {clean}"
                    );
                }
            }
        }

        // Local fragment URLs for gradients/filters remain allowed.
        let benign = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g1"><stop offset="0" stop-color="#1d5cff"/><stop offset="1" stop-color="#0b1220"/></linearGradient></defs><rect width="64" height="64" fill="url(#g1)"/><style>.ink { fill: #17181c; }</style></svg>"##;
        let (clean, w, h, _, shapes) = sanitize_svg(benign, &cfg, None, None).unwrap();
        assert_eq!((w, h), (64, 64));
        assert_eq!(shapes, 1);
        assert!(clean.contains("url(#g1)"));
        assert!(clean.contains(".ink { fill: #17181c; }"));

        // Safe local gradient href and feDropShadow remain allowed, while <use> is stripped.
        let local_refs = r##"<svg viewBox="0 0 64 64"><defs><path id="p" d="M0 0 L10 10"/><linearGradient id="base"><stop offset="0" stop-color="#fff"/></linearGradient><linearGradient id="derived" href="#base"/><filter id="sh"><feDropShadow dx="1" dy="2" stdDeviation="3" flood-color="#000" flood-opacity="0.2"/></filter></defs><rect width="10" height="10" filter="url(#sh)" fill="url(#derived)"/><use href="#p"/></svg>"##;
        let (clean_local, _, _, _, _) = sanitize_svg(local_refs, &cfg, None, None).unwrap();
        assert!(!clean_local.contains("<use"), "{clean_local}");
        assert!(clean_local.contains("href=\"#base\""), "{clean_local}");
        assert!(clean_local.contains("<feDropShadow"), "{clean_local}");
    }

    #[test]
    fn sanitize_blocks_nested_use_and_attr_css_escape_bypasses() {
        let cfg = SvgGenConfig::default();
        let nested_use = r##"<svg viewBox="0 0 10 10"><defs><g id="g0"><circle r="1"/></g><g id="g1"><use href="#g0"/><use href="#g0"/><use href="#g0"/><use href="#g0"/></g><g id="g2"><use href="#g1"/><use href="#g1"/><use href="#g1"/><use href="#g1"/></g><g id="g3"><use href="#g2"/><use href="#g2"/><use href="#g2"/><use href="#g2"/></g></defs><use href="#g3"/></svg>"##;
        let (clean_use, _, _, _, _) = sanitize_svg(nested_use, &cfg, None, None).unwrap();
        assert!(
            !clean_use.to_ascii_lowercase().contains("<use"),
            "nested <use> bomb must be stripped: {clean_use}"
        );

        let attr_vectors: &[(&str, &str)] = &[
            (
                "mask_css_escape",
                r#"<svg viewBox="0 0 9 9"><rect width="9" height="9" mask="\75rl(\68ttps:\2f\2f evil.test/x.png)"/></svg>"#,
            ),
            (
                "fill_css_escape",
                r#"<svg viewBox="0 0 9 9"><rect width="9" height="9" fill="\75rl(\68ttps:\2f\2f evil.test/x.svg#a)"/></svg>"#,
            ),
            (
                "mask_imageset_escape",
                r#"<svg viewBox="0 0 9 9"><rect width="9" height="9" mask="image-s\65t(&quot;\2f\2f evil.test/x.png&quot; 1x)"/></svg>"#,
            ),
            (
                "style_nbsp_url",
                "<svg viewBox=\"0 0 9 9\"><rect width=\"9\" height=\"9\" style=\"mask:url(\u{00A0}#a)\"/></svg>",
            ),
        ];
        for (label, raw) in attr_vectors {
            let (clean, _, _, _, _) = sanitize_svg(raw, &cfg, None, None).unwrap();
            let lower = clean.to_ascii_lowercase();
            assert!(!lower.contains("mask="), "`{label}` leaked mask: {clean}");
            assert!(!lower.contains("fill="), "`{label}` leaked fill: {clean}");
            assert!(!lower.contains("style="), "`{label}` leaked style: {clean}");
            assert!(
                !lower.contains("evil.test"),
                "`{label}` leaked evil.test: {clean}"
            );
        }
    }

    #[test]
    fn sanitize_blocks_css_comment_escape_imageset_and_xml_edge_cases() {
        let cfg = SvgGenConfig::default();
        let css_vectors: &[(&str, &str)] = &[
            (
                "attr_comment_in_str",
                r#"<svg width="10" height="10"><rect width="5" height="5" style="font-family:'/*';background-image:url(https://evil.test/x.png)"/></svg>"#,
            ),
            (
                "attr_comment_end_in_str",
                r#"<svg width="10" height="10"><rect width="5" height="5" style="font-family:'*/';background-image:url(https://evil.test/x.png)"/></svg>"#,
            ),
            (
                "style_esc_comment",
                r#"<svg width="10" height="10"><style>\2f *{} svg{background-image:url(https://evil.test/x.png)}</style></svg>"#,
            ),
            (
                "style_esc_url",
                r#"<svg width="10" height="10"><style>svg{background-image:\75 rl(https://evil.test/x.png)}</style></svg>"#,
            ),
            (
                "style_str_comment_pair",
                r#"<svg width="10" height="10"><style>rect{font-family:'/*';fill:red;background:url(https://evil.test/x.png);font-family:'*/'}</style></svg>"#,
            ),
            (
                "style_bs_escape_bg",
                r#"<svg width="10" height="10"><style>rect{b\61 ckground-image:url(https://evil.test/x.png)}</style></svg>"#,
            ),
            (
                "imageset_bs_rel",
                r#"<svg width="10" height="10"><style>svg{background-image:image-set("\\\\evil.test/x.png" 1x)}</style></svg>"#,
            ),
            (
                "imageset_https",
                r#"<svg width="10" height="10"><style>rect{background-image:image-set("https://evil.test/x.png" 1x)}</style></svg>"#,
            ),
            (
                "webkit_imageset",
                r#"<svg width="10" height="10"><style>rect{background-image:-webkit-image-set("https://evil.test/x.png" 1x)}</style></svg>"#,
            ),
            (
                "attr_imageset",
                r#"<svg width="10" height="10"><rect width="5" height="5" style="fill:image-set('https://evil.test/x.png' 1x)"/></svg>"#,
            ),
            (
                "cross_fade",
                r#"<svg width="10" height="10"><style>rect{fill:cross-fade(url(https://evil.test/a.png), red, 50%)}</style></svg>"#,
            ),
            (
                "border_image",
                r#"<svg width="10" height="10"><style>rect{border-image:url(https://evil.test/a.png)}</style></svg>"#,
            ),
            (
                "cursor_url",
                r#"<svg width="10" height="10"><style>rect{cursor:url(https://evil.test/a.cur),auto}</style></svg>"#,
            ),
            (
                "src_fn",
                r#"<svg width="10" height="10"><style>rect{fill:src("https://evil.test/a.png")}</style></svg>"#,
            ),
        ];
        for (label, raw) in css_vectors {
            let (clean, _, _, _, _) = sanitize_svg(raw, &cfg, None, None).unwrap();
            let lower = clean.to_ascii_lowercase();
            assert!(
                !lower.contains("<style"),
                "`{label}` leaked <style>: {clean}"
            );
            assert!(
                !lower.contains("style="),
                "`{label}` leaked style attr: {clean}"
            );
            assert!(
                !lower.contains("evil.test"),
                "`{label}` leaked evil.test: {clean}"
            );
            assert!(
                !lower.contains("image-set"),
                "`{label}` leaked image-set: {clean}"
            );
        }

        // Invalid XML edge cases rejected outright.
        assert!(
            sanitize_svg(
                "<svg width=\"10\" height=\"10\"><style><style>a{fill:red}</style></style></svg>",
                &cfg,
                None,
                None
            )
            .is_err()
        );
        assert!(
            sanitize_svg(
                "<svg width=\"10\" height=\"10\"><text>&#0;</text></svg>",
                &cfg,
                None,
                None
            )
            .is_err()
        );
        assert!(
            sanitize_svg("<svg width=\"10\" height=\"10\">\0</svg>", &cfg, None, None).is_err()
        );
        assert!(
            sanitize_svg(
                "<svg width=\"10\" height=\"10\"></svg><svg width=\"10\" height=\"10\"></svg>",
                &cfg,
                None,
                None
            )
            .is_err()
        );
    }

    #[tokio::test]
    async fn cancelled_local_fallback_writes_nothing() {
        let tmp = temp_dirs();
        let dirs = &tmp.dirs;
        write_sample_png(dirs, "badge.png");
        let routing = Routing::default();
        let secrets = MemoryStore::default();
        let req = SvgGenRequest {
            prompt: "Vectorize badge".into(),
            name: Some("cancelled-badge".into()),
            source: Some("assets/badge.png".into()),
            refs: Vec::new(),
            width: None,
            height: None,
            prefer_local: true,
            preset: VectorizePreset::Logo,
            max_colors: None,
            filter_speckle: None,
            curve_precision: None,
            stroke_color: None,
            stroke_width: None,
        };
        let cancel = CancellationToken::new();
        cancel.cancel();
        let err = generate_svg_cancellable(&routing, &secrets, dirs, &req, 0.5, cancel)
            .await
            .unwrap_err();
        assert!(err.message.contains("cancelled"), "{err}");
        let svgs: Vec<_> = fs::read_dir(&dirs.assets)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().is_some_and(|x| x == "svg"))
            .collect();
        assert!(svgs.is_empty(), "cancelled fallback must not write SVG");
    }

    #[tokio::test]
    async fn rejected_gateway_reply_still_reports_cost() {
        let tmp = temp_dirs();
        let dirs = &tmp.dirs;
        let routing = Routing::default();
        let target = routing.chain(Role::SvgGen)[0].clone();
        let config = routing.role_config(Role::SvgGen).unwrap();
        let req = SvgGenRequest {
            prompt: "Icon".into(),
            name: None,
            source: None,
            refs: Vec::new(),
            width: Some(64),
            height: Some(64),
            prefer_local: false,
            preset: VectorizePreset::Illustration,
            max_colors: None,
            filter_speckle: None,
            curve_precision: None,
            stroke_color: None,
            stroke_width: None,
        };
        let msg = build_message(dirs, &routing, &req).unwrap();
        let stub = StubSvgProvider {
            reply: "not an svg at all".into(),
        };
        let call = GatewayCall {
            routing: &routing,
            target: &target,
            config: &config,
            message: &msg,
            request: &req,
            dirs,
            started: Instant::now(),
        };
        let err = run_gateway_candidate(&call, &stub).await.unwrap_err();
        assert!(
            (err.cost_usd - 0.014).abs() < 1e-6,
            "expected 0.014 cost on rejected reply, got {}",
            err.cost_usd
        );
    }

    #[cfg(unix)]
    #[test]
    fn build_message_rejects_symlink_svg_escape() {
        let tmp = temp_dirs();
        let outside = tmp.root.join("secret.svg");
        fs::write(&outside, "<svg viewBox=\"0 0 10 10\"/>").unwrap();
        std::os::unix::fs::symlink(&outside, tmp.dirs.assets.join("link.svg")).unwrap();
        let routing = Routing::default();
        let req = SvgGenRequest {
            prompt: "Edit".into(),
            name: None,
            source: Some("assets/link.svg".into()),
            refs: Vec::new(),
            width: None,
            height: None,
            prefer_local: false,
            preset: VectorizePreset::Illustration,
            max_colors: None,
            filter_speckle: None,
            curve_precision: None,
            stroke_color: None,
            stroke_width: None,
        };
        let err = build_message(&tmp.dirs, &routing, &req).unwrap_err();
        assert!(err.contains("symlink") || err.contains("outside"));
    }

    #[test]
    fn extract_svg_rejects_missing_or_unclosed_markup() {
        assert!(extract_svg("No vector here").is_err());
        assert!(extract_svg("<svg width=\"10\"><path d=\"M0 0\"/>").is_err());
    }

    #[tokio::test]
    async fn gateway_candidate_sanitizes_saves_and_prices_svg() {
        let tmp = temp_dirs();
        let dirs = &tmp.dirs;
        let routing = Routing::default();
        let target = routing.chain(Role::SvgGen)[0].clone();
        let config = routing.role_config(Role::SvgGen).unwrap();
        let req = SvgGenRequest {
            prompt: "Minimal electric blue arrow mark".into(),
            name: Some("arrow-mark".into()),
            source: None,
            refs: Vec::new(),
            width: Some(64),
            height: Some(64),
            prefer_local: false,
            preset: VectorizePreset::Illustration,
            max_colors: None,
            filter_speckle: None,
            curve_precision: None,
            stroke_color: None,
            stroke_width: None,
        };
        let msg = build_message(dirs, &routing, &req).unwrap();
        let stub = StubSvgProvider {
            reply: "```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"64\" height=\"64\" onload=\"bad()\"><path d=\"M8 32 L56 32\" stroke=\"#1d5cff\"/><circle cx=\"48\" cy=\"32\" r=\"6\" fill=\"#1d5cff\"/></svg>\n```".into(),
        };
        let call = GatewayCall {
            routing: &routing,
            target: &target,
            config: &config,
            message: &msg,
            request: &req,
            dirs,
            started: Instant::now(),
        };
        let res = run_gateway_candidate(&call, &stub).await.unwrap();
        assert_eq!(res.backend, "gateway");
        assert_eq!(res.provider, "vercel_gateway");
        assert_eq!(res.model, "quiverai/arrow-2.5");
        assert_eq!(res.path_count, 1);
        assert_eq!(res.shape_count, 2);
        assert!((res.cost_usd - 0.014).abs() < 1e-6);
        let saved = fs::read_to_string(dirs.assets.join(res.path.strip_prefix("assets/").unwrap()))
            .unwrap();
        assert!(!saved.to_ascii_lowercase().contains("onload"));
        assert!(saved.contains("viewBox=\"0 0 64 64\""));
    }

    #[derive(Default)]
    struct TemperatureProbe {
        sent: std::sync::Mutex<Vec<Option<f64>>>,
    }

    #[async_trait]
    impl ModelProvider for TemperatureProbe {
        async fn complete(
            &self,
            request: &ChatRequest,
            on_delta: crate::provider::DeltaSink<'_>,
        ) -> Result<ChatResponse, ProviderError> {
            self.sent.lock().unwrap().push(request.temperature);
            let reply = "<svg viewBox=\"0 0 8 8\"><path d=\"M0 0 L8 8\"/></svg>".into();
            StubSvgProvider { reply }.complete(request, on_delta).await
        }

        async fn ping(&self) -> Result<String, ProviderError> {
            Ok("ok".into())
        }
    }

    #[tokio::test]
    async fn gateway_candidate_omits_temperature_only_for_listed_models() {
        let tmp = temp_dirs();
        let dirs = &tmp.dirs;
        let routing = Routing::default();
        let config = routing.role_config(Role::SvgGen).unwrap();
        let req = SvgGenRequest {
            prompt: "Icon".into(),
            name: None,
            source: None,
            refs: Vec::new(),
            width: None,
            height: None,
            prefer_local: false,
            preset: VectorizePreset::Illustration,
            max_colors: None,
            filter_speckle: None,
            curve_precision: None,
            stroke_color: None,
            stroke_width: None,
        };
        let msg = build_message(dirs, &routing, &req).unwrap();
        for (model, expected) in [
            ("quiverai/arrow-2.5", None),
            ("quiverai/arrow-2.5-telos", None),
            ("acme/vector-1", Some(config.temperature)),
        ] {
            let target = ModelRef {
                provider: "vercel_gateway".into(),
                model: model.into(),
            };
            let probe = TemperatureProbe::default();
            let call = GatewayCall {
                routing: &routing,
                target: &target,
                config: &config,
                message: &msg,
                request: &req,
                dirs,
                started: Instant::now(),
            };
            run_gateway_candidate(&call, &probe).await.unwrap();
            assert_eq!(*probe.sent.lock().unwrap(), [expected], "{model}");
        }
    }

    #[tokio::test]
    async fn falls_back_to_local_vtracer_when_no_gateway_key() {
        let tmp = temp_dirs();
        let dirs = &tmp.dirs;
        write_sample_png(dirs, "badge.png");
        let routing = Routing::default();
        let secrets = MemoryStore::default();
        let req = SvgGenRequest {
            prompt: "Vectorize badge cleanly".into(),
            name: Some("badge-vec".into()),
            source: Some("assets/badge.png".into()),
            refs: Vec::new(),
            width: None,
            height: None,
            prefer_local: false,
            preset: VectorizePreset::Logo,
            max_colors: None,
            filter_speckle: Some(2),
            curve_precision: None,
            stroke_color: None,
            stroke_width: None,
        };
        let res = generate_svg(&routing, &secrets, dirs, &req, 0.5)
            .await
            .unwrap();
        assert_eq!(res.backend, "local_vtracer");
        assert_eq!(res.provider, "local");
        assert_eq!(res.model, "vtracer");
        assert_eq!(res.cost_usd, 0.0);
        assert!(res.path_count > 0);
        assert!(res.fallback_reason.is_some());
        assert!(
            dirs.assets
                .join(res.path.strip_prefix("assets/").unwrap())
                .is_file()
        );
    }

    #[tokio::test]
    async fn text_to_svg_without_key_returns_actionable_error() {
        let tmp = temp_dirs();
        let dirs = &tmp.dirs;
        let routing = Routing::default();
        let secrets = MemoryStore::default();
        let req = SvgGenRequest {
            prompt: "Geometric kinetic spark mark".into(),
            name: None,
            source: None,
            refs: Vec::new(),
            width: Some(64),
            height: Some(64),
            prefer_local: false,
            preset: VectorizePreset::Illustration,
            max_colors: None,
            filter_speckle: None,
            curve_precision: None,
            stroke_color: None,
            stroke_width: None,
        };
        let err = generate_svg(&routing, &secrets, dirs, &req, 0.5)
            .await
            .unwrap_err();
        assert!(err.message.contains("no API key") || err.message.contains("local vtracer"));
    }
}
