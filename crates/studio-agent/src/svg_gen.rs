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
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::Instant;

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

fn strip_ci_declarations(mut input: String, prefix: &str, allow_brackets: bool) -> String {
    let prefix_lower = prefix.to_ascii_lowercase();
    loop {
        let lower = input.to_ascii_lowercase();
        let Some(pos) = lower.find(&prefix_lower) else {
            break;
        };
        let bytes = input.as_bytes();
        let mut depth = 0usize;
        let mut i = pos + prefix.len();
        let mut end = None;
        while i < bytes.len() {
            match bytes[i] {
                b'[' if allow_brackets => depth += 1,
                b']' if allow_brackets && depth > 0 => depth -= 1,
                b'>' if depth == 0 => {
                    end = Some(i + 1);
                    break;
                }
                _ => {}
            }
            i += 1;
        }
        match end {
            Some(stop) => input.replace_range(pos..stop, ""),
            None => {
                input.truncate(pos);
                break;
            }
        }
    }
    input
}

fn tag_boundary(byte: Option<u8>) -> bool {
    matches!(
        byte,
        None | Some(b' ' | b'\t' | b'\r' | b'\n' | b'>' | b'/')
    )
}

fn strip_element(mut input: String, tag: &str) -> String {
    let open = format!("<{}", tag.to_ascii_lowercase());
    let close = format!("</{}>", tag.to_ascii_lowercase());
    loop {
        let lower = input.to_ascii_lowercase();
        let mut search_from = 0;
        let found = loop {
            let Some(rel) = lower[search_from..].find(&open) else {
                break None;
            };
            let pos = search_from + rel;
            if tag_boundary(lower.as_bytes().get(pos + open.len()).copied()) {
                break Some(pos);
            }
            search_from = pos + open.len();
        };
        let Some(start) = found else {
            break;
        };
        let Some(gt_rel) = lower[start..].find('>') else {
            input.truncate(start);
            break;
        };
        let open_end = start + gt_rel + 1;
        let self_closing = input[start..open_end - 1].trim_end().ends_with('/');
        if self_closing {
            input.replace_range(start..open_end, "");
            continue;
        }
        if let Some(close_rel) = lower[open_end..].find(&close) {
            let stop = open_end + close_rel + close.len();
            input.replace_range(start..stop, "");
        } else {
            input.replace_range(start..open_end, "");
        }
    }
    input
}

fn is_unsafe_url(value: &str) -> bool {
    let compact: String = value
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect::<String>()
        .to_ascii_lowercase();
    compact.starts_with("javascript:")
        || compact.starts_with("vbscript:")
        || compact.starts_with("data:text/html")
        || compact.starts_with("file:")
}

fn is_unsafe_style(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.contains("javascript:")
        || lower.contains("vbscript:")
        || lower.contains("data:text/html")
        || lower.contains("expression(")
}

fn sanitize_start_tag(tag: &str) -> String {
    let Some(name_end) = tag
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .filter(|&i| i > 1)
    else {
        return tag.to_string();
    };
    let head = &tag[..name_end];
    let tail = &tag[name_end..];
    let self_close = tail.trim_end().ends_with("/>");
    let inner = tail
        .strip_suffix('>')
        .unwrap_or(tail)
        .trim_end()
        .strip_suffix('/')
        .unwrap_or(tail.strip_suffix('>').unwrap_or(tail));

    let bytes = inner.as_bytes();
    let mut i = 0;
    let mut kept = Vec::new();
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let name_start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'=' {
            i += 1;
        }
        let attr_name = &inner[name_start..i];
        let mut ws_end = i;
        while ws_end < bytes.len() && bytes[ws_end].is_ascii_whitespace() {
            ws_end += 1;
        }
        let (attr_value, next_i) = if ws_end < bytes.len() && bytes[ws_end] == b'=' {
            let mut val_start = ws_end + 1;
            while val_start < bytes.len() && bytes[val_start].is_ascii_whitespace() {
                val_start += 1;
            }
            if val_start < bytes.len() && (bytes[val_start] == b'"' || bytes[val_start] == b'\'') {
                let quote = bytes[val_start];
                let q_start = val_start + 1;
                let mut q_end = q_start;
                while q_end < bytes.len() && bytes[q_end] != quote {
                    q_end += 1;
                }
                let next = (q_end + 1).min(bytes.len());
                (Some((&inner[q_start..q_end], Some(quote as char))), next)
            } else {
                let mut u_end = val_start;
                while u_end < bytes.len() && !bytes[u_end].is_ascii_whitespace() {
                    u_end += 1;
                }
                (Some((&inner[val_start..u_end], None)), u_end)
            }
        } else {
            (None, i)
        };
        i = next_i;

        let lower_name = attr_name.to_ascii_lowercase();
        if lower_name.starts_with("on") {
            continue;
        }
        if let Some((val, _)) = attr_value {
            if matches!(
                lower_name.as_str(),
                "href" | "xlink:href" | "formaction" | "action"
            ) && is_unsafe_url(val)
            {
                continue;
            }
            if lower_name == "style" && is_unsafe_style(val) {
                continue;
            }
        }
        match attr_value {
            Some((val, Some(q))) => kept.push(format!("{attr_name}={q}{val}{q}")),
            Some((val, None)) => kept.push(format!("{attr_name}=\"{val}\"")),
            None => kept.push(attr_name.to_string()),
        }
    }

    let suffix = if self_close { " />" } else { ">" };
    if kept.is_empty() {
        format!("{head}{}", suffix.trim_start())
    } else {
        format!("{head} {}{suffix}", kept.join(" "))
    }
}

fn sanitize_attributes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut pos = 0;
    while let Some(rel) = input[pos..].find('<') {
        let start = pos + rel;
        out.push_str(&input[pos..start]);
        if input[start..].starts_with("<!--") {
            if let Some(end_rel) = input[start..].find("-->") {
                let stop = start + end_rel + 3;
                out.push_str(&input[start..stop]);
                pos = stop;
            } else {
                break;
            }
            continue;
        }
        let bytes = input.as_bytes();
        let mut i = start + 1;
        let mut quote: Option<u8> = None;
        let mut end = None;
        while i < bytes.len() {
            let b = bytes[i];
            match quote {
                Some(q) if b == q => quote = None,
                Some(_) => {}
                None if b == b'"' || b == b'\'' => quote = Some(b),
                None if b == b'>' => {
                    end = Some(i + 1);
                    break;
                }
                _ => {}
            }
            i += 1;
        }
        let Some(stop) = end else {
            break;
        };
        let tag = &input[start..stop];
        if tag.starts_with("</") || tag.starts_with("<?") || tag.starts_with("<!") {
            out.push_str(tag);
        } else {
            out.push_str(&sanitize_start_tag(tag));
        }
        pos = stop;
    }
    out.push_str(&input[pos..]);
    out
}

fn parse_attr_number(tag: &str, name: &str) -> Option<u32> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{name}=");
    let idx = lower.find(&needle)?;
    let rest = tag[idx + needle.len()..].trim_start();
    let val = if let Some(stripped) = rest.strip_prefix('"') {
        stripped.split('"').next()?
    } else if let Some(stripped) = rest.strip_prefix('\'') {
        stripped.split('\'').next()?
    } else {
        rest.split_whitespace().next()?
    };
    let num: String = val
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let parsed: f64 = num.parse().ok()?;
    (parsed.is_finite() && parsed > 0.0).then_some(parsed.round() as u32)
}

fn svg_dimensions(svg: &str, fallback_w: Option<u32>, fallback_h: Option<u32>) -> (u32, u32) {
    let root_end = svg.find('>').unwrap_or(svg.len());
    let root = &svg[..root_end];
    let lower = root.to_ascii_lowercase();
    if let Some(vb_idx) = lower.find("viewbox=") {
        let rest = root[vb_idx + "viewbox=".len()..].trim_start();
        let val = rest
            .strip_prefix('"')
            .and_then(|s| s.split('"').next())
            .or_else(|| rest.strip_prefix('\'').and_then(|s| s.split('\'').next()));
        if let Some(val) = val {
            let nums: Vec<f64> = val
                .split(|c: char| c.is_whitespace() || c == ',')
                .filter(|s| !s.is_empty())
                .filter_map(|s| s.parse::<f64>().ok())
                .collect();
            if nums.len() == 4 && nums[2] > 0.0 && nums[3] > 0.0 {
                return (nums[2].round() as u32, nums[3].round() as u32);
            }
        }
    }
    let w = parse_attr_number(root, "width")
        .or(fallback_w)
        .unwrap_or(512);
    let h = parse_attr_number(root, "height")
        .or(fallback_h)
        .unwrap_or(512);
    (w, h)
}

fn ensure_viewbox(svg: String, width: u32, height: u32) -> String {
    let Some(gt) = svg.find('>') else {
        return svg;
    };
    let root = &svg[..gt];
    if root.to_ascii_lowercase().contains("viewbox=") {
        return svg;
    }
    let insert_at = if root.trim_end().ends_with('/') {
        root.rfind('/').unwrap_or(gt)
    } else {
        gt
    };
    let mut out = svg;
    out.insert_str(insert_at, &format!(" viewBox=\"0 0 {width} {height}\""));
    out
}

fn count_tag(svg: &str, tag: &str) -> usize {
    let lower = svg.to_ascii_lowercase();
    let needle = format!("<{tag}");
    let mut count = 0;
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find(&needle) {
        let idx = pos + rel;
        if tag_boundary(lower.as_bytes().get(idx + needle.len()).copied()) {
            count += 1;
        }
        pos = idx + needle.len();
    }
    count
}

fn count_geometry(svg: &str) -> (usize, usize) {
    let paths = count_tag(svg, "path");
    let shapes = paths
        + count_tag(svg, "rect")
        + count_tag(svg, "circle")
        + count_tag(svg, "ellipse")
        + count_tag(svg, "polygon")
        + count_tag(svg, "polyline")
        + count_tag(svg, "line");
    (paths, shapes)
}

/// Extracts and sanitizes an SVG document before saving to disk or rendering.
pub fn sanitize_svg(
    raw: &str,
    cfg: &SvgGenConfig,
    fallback_w: Option<u32>,
    fallback_h: Option<u32>,
) -> Result<(String, u32, u32, usize, usize), String> {
    let mut svg = extract_svg(raw)?;
    svg = strip_ci_declarations(svg, "<!doctype", true);
    svg = strip_ci_declarations(svg, "<!entity", true);
    svg = strip_ci_declarations(svg, "<?xml-stylesheet", false);
    for tag in [
        "script",
        "foreignobject",
        "iframe",
        "object",
        "embed",
        "link",
    ] {
        svg = strip_element(svg, tag);
    }
    svg = sanitize_attributes(&svg);
    if !svg.to_ascii_lowercase().starts_with("<svg") || !svg.to_ascii_lowercase().contains("</svg>")
    {
        return Err("Sanitized output is not a valid SVG document".into());
    }
    let (width, height) = svg_dimensions(&svg, fallback_w, fallback_h);
    svg = ensure_viewbox(svg, width, height);
    if svg.len() > cfg.max_output_bytes {
        return Err(format!(
            "Generated SVG exceeds max output size of {} bytes",
            cfg.max_output_bytes
        ));
    }
    let (path_count, shape_count) = count_geometry(&svg);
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

fn fallback_local(
    dirs: &AssetDirs,
    routing: &Routing,
    request: &SvgGenRequest,
    source: &str,
    started: Instant,
    reason: Option<String>,
) -> Result<SvgGenResult, String> {
    let vec_req = VectorizeRequest {
        source: source.to_string(),
        name: request.name.clone(),
        preset: request.preset,
        max_colors: request.max_colors,
        filter_speckle: request.filter_speckle,
        curve_precision: request.curve_precision,
        layer_difference: None,
        cutout: None,
        binary_threshold: None,
        stroke_color: request.stroke_color.clone(),
        stroke_width: request.stroke_width,
    };
    let res = vectorize::vectorize_asset(dirs, &vec_req, &routing.assets.vectorize)?;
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
        cost_usd: 0.0,
        latency_ms: started.elapsed().as_millis() as u64,
        fallback_reason: reason,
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
            let file = assets::resolve(dirs, source)?;
            let meta =
                fs::symlink_metadata(&file).map_err(|_| format!("`{source}` does not exist"))?;
            if !meta.file_type().is_file() {
                return Err(format!("`{source}` is not a regular file"));
            }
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
) -> Result<SvgGenResult, String> {
    let chat = ChatRequest {
        system: "You are a vector graphics engine. Return only a single self-contained, valid <svg>...</svg> document with clean paths, explicit viewBox, and no scripts, foreignObject, external links, or event handlers.".into(),
        messages: vec![call.message.clone()],
        model: call.target.model.clone(),
        temperature: Some(call.config.temperature),
        max_tokens: call.config.max_tokens,
        tools: Vec::new(),
        effort: None,
        cache: false,
        stable_prefix: None,
        hide_thinking: true,
    };
    let reply = provider
        .complete(&chat, &|_| {})
        .await
        .map_err(|e| format!("{}/{}: {e}", call.target.provider, call.target.model))?;
    let (svg, width, height, path_count, shape_count) = sanitize_svg(
        &reply.text,
        &call.routing.assets.svg_gen,
        call.request.width,
        call.request.height,
    )?;
    let bytes = svg.len();
    let path = save_svg(call.dirs, call.request, &svg)?;
    let cost_usd = call
        .routing
        .cost(call.target, reply.input_tokens, reply.output_tokens);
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
) -> Result<SvgGenResult, String> {
    let started = Instant::now();
    let raster_source = request.source.as_deref().filter(|s| is_raster_path(s));

    if request.prefer_local {
        let source = raster_source.ok_or_else(|| {
            "Local SVG vectorization requires a raster `source` image under assets/".to_string()
        })?;
        return fallback_local(
            dirs,
            routing,
            request,
            source,
            started,
            Some("Local vectorization requested".into()),
        );
    }

    let chain = routing.chain(Role::SvgGen);
    let config = routing.role_config(Role::SvgGen);
    let pipeline = AssetPipeline {
        routing,
        secrets,
        dirs: dirs.clone(),
    };

    let mut errors = Vec::new();
    if let (Some(config), false) = (config, chain.is_empty()) {
        if budget_usd <= 0.0 {
            errors.push("SVG generation budget exhausted for this turn".into());
        } else {
            let message = build_message(dirs, routing, request)?;
            for target in &chain {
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
                match run_gateway_candidate(&call, &http).await {
                    Ok(result) => return Ok(result),
                    Err(err) => errors.push(err),
                }
            }
        }
    } else {
        errors.push("No model is assigned to SVG Generation".into());
    }

    let reason = errors.join("; ");
    if let Some(source) = raster_source {
        return fallback_local(dirs, routing, request, source, started, Some(reason));
    }
    Err(format!(
        "SVG generation failed ({reason}). Add a gateway API key for SVG Generation or supply a raster `source` image to use local vtracer."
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
        assert_eq!(shapes, 3);
        assert!(clean.contains("viewBox=\"0 0 120 80\""));
        let lower = clean.to_ascii_lowercase();
        assert!(!lower.contains("<script"));
        assert!(!lower.contains("<foreignobject"));
        assert!(!lower.contains("<iframe"));
        assert!(!lower.contains("<!doctype"));
        assert!(!lower.contains("<!entity"));
        assert!(!lower.contains("onload"));
        assert!(!lower.contains("onclick"));
        assert!(!lower.contains("javascript:"));
        assert!(!lower.contains("expression("));
        assert!(clean.contains("<path d=\"M10 10 L110 70\""));
        assert!(clean.contains("<rect width=\"120\" height=\"80\""));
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
        assert!(err.contains("no API key") || err.contains("local vtracer"));
    }
}
