//! Commands that build and animate a scene. Mirrors src/engine/scene.ts.

use crate::apply::{Applied, check_transform, editable, range, unit};
use crate::command::{Command, CommandError, MaterialFields, RemovedObject, RemovedTrack};
use crate::format;
use studio_db::{
    CameraProps, ClipRect, Components, Environment, Geometry, Keyframe, LightKind, LightProps,
    Material, ObjectKind, Projection, SceneObject, SceneStore, Shape2d, Shot, ShotCamera,
    ShotTransition, SvgProps, TextDynamic, TextProps, TextureSet, Track, Transform,
};

const MAX_OBJECTS: usize = 500;
const MAX_MATERIALS: usize = 200;
const MAX_TRACKS: usize = 200;
const MAX_KEYS: usize = 500;
pub(crate) const MAX_FRAMES: f64 = 3600.0;
const MAX_LATHE_POINTS: usize = 128;
const MAX_FIELD_SEGMENTS: f64 = 320.0;
const MAX_WAVES: usize = 8;
const MAX_OUTLINE_POINTS: usize = 256;
const MAX_HOLES: usize = 16;
const MAX_INSTANCES: usize = 4096;
const MAX_EXTENT: f64 = 100.0;
const ROOT_ID: &str = "scene_root";

fn invalid(message: impl Into<String>) -> CommandError {
    CommandError::Invalid(message.into())
}

fn valid_id(id: &str) -> Result<(), CommandError> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if ok {
        Ok(())
    } else {
        Err(invalid(format!(
            "`{id}` is not a valid id: use letters, digits, `_` and `-`"
        )))
    }
}

fn valid_label(label: &str) -> Result<(), CommandError> {
    let ok = !label.trim().is_empty()
        && label.chars().count() <= 64
        && !label
            .chars()
            .any(|c| c.is_control() || c == '"' || c == '\\');
    if ok {
        Ok(())
    } else {
        Err(invalid(
            "a name is 1 to 64 characters without quotes or backslashes",
        ))
    }
}

pub(crate) fn color(name: &str, value: &str) -> Result<String, CommandError> {
    let ok = value.len() == 7
        && value.starts_with('#')
        && value[1..].chars().all(|c| c.is_ascii_hexdigit());
    if ok {
        Ok(value.to_ascii_lowercase())
    } else {
        Err(invalid(format!("{name} expects #rrggbb")))
    }
}

/// An image inside the project's `assets/` folder, and nowhere else.
pub fn asset_path(path: &str) -> Result<(), CommandError> {
    let segment = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "._- ".contains(c))
    };
    let lower = path.to_ascii_lowercase();
    let ok = path.len() <= 200
        && path
            .strip_prefix("assets/")
            .is_some_and(|rest| rest.split('/').all(segment))
        && [".png", ".jpg", ".jpeg", ".webp"]
            .iter()
            .any(|ext| lower.ends_with(ext));
    if ok {
        Ok(())
    } else {
        Err(invalid(format!(
            "`{path}` is not an image under the project's assets/ folder"
        )))
    }
}

/// An SVG file inside the project's `assets/` folder.
pub fn svg_asset_path(path: &str) -> Result<(), CommandError> {
    let segment = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "._- ".contains(c))
    };
    let lower = path.to_ascii_lowercase();
    let ok = path.len() <= 200
        && path
            .strip_prefix("assets/")
            .is_some_and(|rest| rest.split('/').all(segment))
        && lower.ends_with(".svg");
    if ok {
        Ok(())
    } else {
        Err(invalid(format!(
            "`{path}` is not an .svg file under the project's assets/ folder"
        )))
    }
}

/// Procedural CSS-style gradient or pattern strings evaluated by the engine.
pub fn is_procedural_texture(src: &str) -> bool {
    let s = src.trim();
    s.ends_with(')')
        && (s.starts_with("linear-gradient(")
            || s.starts_with("radial-gradient(")
            || s.starts_with("paper(")
            || s.starts_with("watercolor(")
            || s.starts_with("bristle("))
}

fn split_top_level_commas(input: &str) -> Result<Vec<&str>, CommandError> {
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (i, ch) in input.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => {
                if depth == 0 {
                    return Err(invalid("unexpected `)` in procedural texture"));
                }
                depth -= 1;
            }
            ',' if depth == 0 => {
                parts.push(input[start..i].trim());
                start = i + 1;
            }
            _ => {}
        }
    }
    if depth != 0 {
        return Err(invalid("unclosed `(` in procedural texture"));
    }
    parts.push(input[start..].trim());
    Ok(parts)
}

fn is_hex_color(tok: &str) -> bool {
    tok.strip_prefix('#').is_some_and(|hex| {
        matches!(hex.len(), 3 | 4 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit())
    })
}

const CSS_NAMED_COLORS: &[&str] = &[
    "transparent",
    "black",
    "white",
    "red",
    "green",
    "blue",
    "yellow",
    "cyan",
    "magenta",
    "aqua",
    "fuchsia",
    "gray",
    "grey",
    "silver",
    "maroon",
    "olive",
    "lime",
    "teal",
    "navy",
    "purple",
    "orange",
    "pink",
    "brown",
    "gold",
    "coral",
    "salmon",
    "indigo",
    "violet",
    "beige",
    "ivory",
    "tan",
    "khaki",
    "crimson",
    "tomato",
    "skyblue",
    "steelblue",
    "slategray",
    "slategrey",
    "darkgray",
    "darkgrey",
    "lightgray",
    "lightgrey",
    "lightblue",
    "darkblue",
    "lightgreen",
    "darkgreen",
];

fn is_color_token(tok: &str) -> bool {
    is_hex_color(tok)
        || ((tok.starts_with("rgb(")
            || tok.starts_with("rgba(")
            || tok.starts_with("hsl(")
            || tok.starts_with("hsla("))
            && tok.ends_with(')'))
        || CSS_NAMED_COLORS.contains(&tok.to_ascii_lowercase().as_str())
}

fn is_angle_token(tok: &str) -> bool {
    for unit in ["deg", "rad", "turn", "grad"] {
        if let Some(num) = tok.strip_suffix(unit) {
            return num.trim().parse::<f64>().is_ok_and(f64::is_finite);
        }
    }
    false
}

fn is_direction_token(tok: &str) -> bool {
    let Some(rest) = tok.strip_prefix("to ") else {
        return false;
    };
    let words: Vec<&str> = rest.split_whitespace().collect();
    (1..=2).contains(&words.len())
        && words
            .iter()
            .all(|w| matches!(*w, "top" | "bottom" | "left" | "right"))
}

fn is_radial_position(tok: &str) -> bool {
    let Some(rest) = tok.strip_prefix("at ") else {
        return false;
    };
    let words: Vec<&str> = rest.split_whitespace().collect();
    (1..=2).contains(&words.len())
        && words.iter().all(|w| {
            matches!(*w, "left" | "right" | "top" | "bottom" | "center")
                || w.strip_suffix('%')
                    .unwrap_or(w)
                    .parse::<f64>()
                    .is_ok_and(f64::is_finite)
        })
}

fn validate_color_stop(stop: &str, full: &str) -> Result<(), CommandError> {
    if stop.is_empty() {
        return Err(invalid(format!(
            "invalid gradient `{full}`: empty colour stop"
        )));
    }
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (i, ch) in stop.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            c if c.is_ascii_whitespace() && depth == 0 => {
                if i > start {
                    parts.push(&stop[start..i]);
                }
                start = i + c.len_utf8();
            }
            _ => {}
        }
    }
    if start < stop.len() {
        parts.push(&stop[start..]);
    }
    if parts.is_empty() || !is_color_token(parts[0]) {
        return Err(invalid(format!(
            "invalid gradient `{full}`: `{stop}` is not a valid colour stop; expected CSS like linear-gradient(90deg, #0a84ff, #ffffff00 80%) or radial-gradient(at 50% 50%, #fff, #0a84ff)"
        )));
    }
    if parts.len() == 2 {
        let pos = parts[1];
        let num = pos.strip_suffix('%').or_else(|| pos.strip_suffix("px"));
        if !num.is_some_and(|n| n.parse::<f64>().is_ok_and(f64::is_finite)) {
            return Err(invalid(format!(
                "invalid gradient `{full}`: `{pos}` is not a valid stop position"
            )));
        }
    } else if parts.len() > 2 {
        return Err(invalid(format!(
            "invalid gradient `{full}`: unexpected extra token in stop `{stop}`"
        )));
    }
    Ok(())
}

pub(crate) fn validate_procedural_texture(src: &str) -> Result<(), CommandError> {
    let s = src.trim();
    for kind in ["paper", "watercolor", "bristle"] {
        if let Some(inner) = s
            .strip_prefix(kind)
            .and_then(|r| r.strip_prefix('('))
            .and_then(|r| r.strip_suffix(')'))
        {
            let args = split_top_level_commas(inner)?;
            if args.is_empty() || args.len() > 2 || args[0].is_empty() {
                return Err(invalid(format!(
                    "invalid pattern `{s}`: expected {kind}(0.2) or {kind}(0.2, 7)"
                )));
            }
            let amount = args[0].parse::<f64>().ok().filter(|v| v.is_finite()).ok_or_else(|| {
                invalid(format!(
                    "invalid pattern `{s}`: `{}` is not a number (the amount, 0..1); expected {kind}(0.2) or {kind}(0.2, 7)",
                    args[0]
                ))
            })?;
            if !(0.0..=1.0).contains(&amount) {
                return Err(invalid(format!(
                    "invalid pattern `{s}`: amount {amount} is outside 0..1"
                )));
            }
            if let Some(seed) = args.get(1)
                && (seed.is_empty()
                    || !seed.bytes().all(|b| b.is_ascii_digit())
                    || seed.parse::<u32>().is_err())
            {
                return Err(invalid(format!(
                    "invalid pattern `{s}`: `{seed}` is not a whole-number seed (0..4294967295)"
                )));
            }
            return Ok(());
        }
    }
    if let Some(inner) = s
        .strip_prefix("linear-gradient(")
        .and_then(|r| r.strip_suffix(')'))
    {
        let args = split_top_level_commas(inner)?;
        let mut stops = args.as_slice();
        if let Some(first) = args.first()
            && !is_color_token(first.split_whitespace().next().unwrap_or(""))
        {
            if is_angle_token(first) || is_direction_token(first) {
                stops = &args[1..];
            } else {
                return Err(invalid(format!(
                    "invalid gradient `{s}`: `{first}`: expected an angle like `90deg` or a direction like `to right`"
                )));
            }
        }
        if stops.len() < 2 {
            return Err(invalid(format!(
                "invalid gradient `{s}`: a gradient needs at least two colour stops"
            )));
        }
        for stop in stops {
            validate_color_stop(stop, s)?;
        }
        return Ok(());
    }
    if let Some(inner) = s
        .strip_prefix("radial-gradient(")
        .and_then(|r| r.strip_suffix(')'))
    {
        let args = split_top_level_commas(inner)?;
        let mut stops = args.as_slice();
        if let Some(first) = args.first()
            && !is_color_token(first.split_whitespace().next().unwrap_or(""))
        {
            if is_radial_position(first) {
                stops = &args[1..];
            } else {
                return Err(invalid(format!(
                    "invalid gradient `{s}`: radial-gradient takes `at X% Y%` or a colour first"
                )));
            }
        }
        if stops.len() < 2 {
            return Err(invalid(format!(
                "invalid gradient `{s}`: a gradient needs at least two colour stops"
            )));
        }
        for stop in stops {
            validate_color_stop(stop, s)?;
        }
        return Ok(());
    }
    Err(invalid(format!(
        "unsupported procedural texture `{s}`; use linear-gradient(...), radial-gradient(...), paper(0.2), watercolor(0.35) or bristle(0.5)"
    )))
}

const ENGINE_EASINGS: &[&str] = &[
    "linear",
    "ease_in",
    "ease_out",
    "ease_in_out",
    "hold",
    "ease_in_sine",
    "ease_out_sine",
    "ease_in_out_sine",
    "ease_in_quad",
    "ease_out_quad",
    "ease_in_out_quad",
    "ease_in_cubic",
    "ease_out_cubic",
    "ease_in_out_cubic",
    "ease_in_quart",
    "ease_out_quart",
    "ease_in_out_quart",
    "ease_in_expo",
    "ease_out_expo",
    "ease_in_out_expo",
    "ease_in_back",
    "ease_out_back",
    "ease_in_out_back",
    "ease_out_elastic",
    "ease_out_bounce",
    "spring_gentle",
    "spring_bouncy",
    "spring_snappy",
];

fn validate_easing_name(name: &str, context: &str) -> Result<(), CommandError> {
    if ENGINE_EASINGS.contains(&name) {
        Ok(())
    } else {
        Err(invalid(format!(
            "unknown {context} easing `{name}`; use one of linear, ease_in, ease_out, ease_in_out, hold, ease_in_cubic, ease_out_cubic, ease_in_out_cubic, ease_in_sine, ease_out_sine, ease_in_out_sine, ease_in_quad, ease_out_quad, ease_in_out_quad, ease_in_quart, ease_out_quart, ease_in_out_quart, ease_in_expo, ease_out_expo, ease_in_out_expo, ease_in_back, ease_out_back, ease_in_out_back, ease_out_elastic, ease_out_bounce, spring_gentle, spring_bouncy or spring_snappy"
        )))
    }
}

fn collect_svg_ids_and_check(src: &str) -> Result<std::collections::HashSet<String>, CommandError> {
    let bytes = src.as_bytes();
    let mut i = 0usize;
    let mut stack: Vec<String> = Vec::new();
    let mut saw_root = false;
    let mut ids = std::collections::HashSet::new();
    while i < bytes.len() {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        if src[i..].starts_with("<!--") {
            let end = src[i + 4..]
                .find("-->")
                .ok_or_else(|| invalid("the SVG does not parse: unclosed XML comment"))?;
            i += 4 + end + 3;
            continue;
        }
        if src[i..].starts_with("<?") {
            let end = src[i + 2..]
                .find("?>")
                .ok_or_else(|| invalid("the SVG does not parse: unclosed XML declaration"))?;
            i += 2 + end + 2;
            continue;
        }
        if src[i..].starts_with("<!") {
            let end = src[i + 2..]
                .find('>')
                .ok_or_else(|| invalid("the SVG does not parse: unclosed declaration"))?;
            i += 2 + end + 1;
            continue;
        }
        let closing = bytes.get(i + 1) == Some(&b'/');
        let start = i + if closing { 2 } else { 1 };
        let mut j = start;
        let mut quote: Option<u8> = None;
        while j < bytes.len() {
            let b = bytes[j];
            if let Some(q) = quote {
                if b == q {
                    quote = None;
                }
            } else {
                match b {
                    b'"' | b'\'' => quote = Some(b),
                    b'<' => {
                        return Err(invalid(
                            "the SVG does not parse: unexpected `<` inside a tag (missing `>`)",
                        ));
                    }
                    b'>' => break,
                    _ => {}
                }
            }
            j += 1;
        }
        if j >= bytes.len() {
            return Err(invalid("the SVG does not parse: unclosed tag"));
        }
        if quote.is_some() {
            return Err(invalid("the SVG does not parse: unclosed attribute quote"));
        }
        let inner = src[start..j].trim();
        let self_closing = !closing && inner.ends_with('/');
        let inner = if self_closing {
            inner[..inner.len() - 1].trim_end()
        } else {
            inner
        };
        let name_end = inner
            .find(|c: char| c.is_ascii_whitespace())
            .unwrap_or(inner.len());
        let tag = &inner[..name_end];
        if tag.is_empty() {
            return Err(invalid("the SVG does not parse: empty tag name"));
        }
        if closing {
            if stack.pop().as_deref() != Some(tag) {
                return Err(invalid(format!(
                    "the SVG does not parse: unexpected closing tag `</{tag}>`"
                )));
            }
        } else {
            if !saw_root {
                if tag != "svg" && !tag.ends_with(":svg") {
                    return Err(invalid(format!(
                        "the SVG does not parse: root element must be <svg>, found <{tag}>"
                    )));
                }
                saw_root = true;
            }
            // Parse attributes to catch bare attributes and collect id="...".
            let mut k = name_end;
            let attr_bytes = inner.as_bytes();
            while k < attr_bytes.len() {
                while k < attr_bytes.len() && attr_bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k >= attr_bytes.len() {
                    break;
                }
                let an_start = k;
                while k < attr_bytes.len()
                    && !attr_bytes[k].is_ascii_whitespace()
                    && attr_bytes[k] != b'='
                {
                    k += 1;
                }
                let attr_name = &inner[an_start..k];
                while k < attr_bytes.len() && attr_bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k >= attr_bytes.len() || attr_bytes[k] != b'=' {
                    return Err(invalid(format!(
                        "the SVG does not parse: <{tag}> attribute `{attr_name}` is missing a value"
                    )));
                }
                k += 1;
                while k < attr_bytes.len() && attr_bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                let q = attr_bytes
                    .get(k)
                    .copied()
                    .filter(|c| *c == b'"' || *c == b'\'');
                let Some(q) = q else {
                    return Err(invalid(format!(
                        "the SVG does not parse: <{tag}> attribute `{attr_name}` value must be quoted"
                    )));
                };
                k += 1;
                let v_start = k;
                while k < attr_bytes.len() && attr_bytes[k] != q {
                    k += 1;
                }
                if k >= attr_bytes.len() {
                    return Err(invalid(format!(
                        "the SVG does not parse: <{tag}> attribute `{attr_name}` has an unclosed quote"
                    )));
                }
                if attr_name == "id" && k > v_start {
                    ids.insert(inner[v_start..k].to_string());
                }
                k += 1;
            }
            if !self_closing {
                stack.push(tag.to_string());
            }
        }
        i = j + 1;
    }
    if !saw_root {
        return Err(invalid(
            "the SVG does not parse: missing <svg> root element",
        ));
    }
    if let Some(open) = stack.last() {
        return Err(invalid(format!(
            "the SVG does not parse: unclosed tag `<{open}>`"
        )));
    }
    Ok(ids)
}

pub(crate) fn validate_with_overrides(
    with_map: &std::collections::BTreeMap<String, serde_json::Value>,
    svg: Option<&SvgProps>,
) -> Result<(), CommandError> {
    let inline_ids = svg
        .map(|s| s.src.trim())
        .filter(|s| s.starts_with('<'))
        .and_then(|s| collect_svg_ids_and_check(s).ok());
    for (part, val) in with_map {
        if !valid_part_id(part) {
            return Err(invalid(format!(
                "`with` key `{part}` is not a valid SVG element id"
            )));
        }
        if !val.is_object() {
            return Err(invalid(format!(
                "`with.{part}` must be a node-override object such as {{\"visible\": false}}, not {val}"
            )));
        }
        if let Some(ids) = &inline_ids
            && !ids.contains(part)
        {
            return Err(invalid(format!(
                "`with` names `{part}`, which is not an id in the SVG"
            )));
        }
    }
    Ok(())
}

fn valid_part_id(part: &str) -> bool {
    !part.is_empty()
        && part.len() <= 64
        && part
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
}

pub(crate) fn validate_shape(s: &Shape2d) -> Result<(), CommandError> {
    let kinds = usize::from(s.rect.is_some())
        + usize::from(s.circle.is_some())
        + usize::from(s.ellipse.is_some())
        + usize::from(s.polygon.is_some())
        + usize::from(s.bezier.is_some())
        + usize::from(s.line.is_some());
    if kinds != 1 {
        return Err(invalid(
            "a 2D shape needs exactly one of rect, circle, ellipse, polygon, bezier or line",
        ));
    }
    let size = |name: &str, v: f64| range(name, v, 0.001, MAX_EXTENT).map(|_| ());
    let pt2 = |name: &str, p: [f64; 2]| {
        range(name, p[0], -MAX_EXTENT, MAX_EXTENT)?;
        range(name, p[1], -MAX_EXTENT, MAX_EXTENT)?;
        Ok(())
    };
    if let Some([w, h]) = s.rect {
        size("shape rect width", w)?;
        size("shape rect height", h)?;
    }
    if let Some(r) = s.circle {
        size("shape circle radius", r)?;
    }
    if let Some([rx, ry]) = s.ellipse {
        size("shape ellipse rx", rx)?;
        size("shape ellipse ry", ry)?;
    }
    for (name, pts, min_len) in [
        ("polygon", s.polygon.as_deref(), 3usize),
        ("bezier", s.bezier.as_deref(), 2usize),
        ("line", s.line.as_deref(), 2usize),
    ] {
        if let Some(pts) = pts {
            if pts.len() < min_len || pts.len() > 256 {
                return Err(invalid(format!(
                    "shape {name} needs {min_len} to 256 points"
                )));
            }
            for p in pts {
                pt2(&format!("shape {name}"), *p)?;
            }
        }
    }
    if let Some(r) = s.radius {
        range("shape radius", r, 0.0, MAX_EXTENT)?;
    }
    if let Some(st) = s.stroke {
        range("shape stroke", st, 0.0001, MAX_EXTENT)?;
    }
    if let Some([a, b]) = s.trim {
        range("shape trim start", a, 0.0, 1.0)?;
        range("shape trim end", b, 0.0, 1.0)?;
    }
    if let Some(contours) = &s.contours {
        if contours.len() > 64 {
            return Err(invalid("shape contours holds at most 64 loops"));
        }
        for c in contours {
            if c.len() < 2 || c.len() > 256 {
                return Err(invalid("each shape contour needs 2 to 256 points"));
            }
            for p in c {
                pt2("shape contour", *p)?;
            }
        }
    }
    if let Some(morph) = &s.morph {
        if morph.len() > 16 {
            return Err(invalid("shape morph holds at most 16 targets"));
        }
        for m in morph {
            if m.len() < 2 || m.len() > 256 {
                return Err(invalid("each shape morph target needs 2 to 256 points"));
            }
            for p in m {
                pt2("shape morph", *p)?;
            }
        }
    }
    if let Some([t0, t1]) = s.taper {
        range("shape taper start", t0, 0.0, 1.0)?;
        range("shape taper end", t1, 0.0, 1.0)?;
    }
    if let Some(pressure) = &s.pressure {
        if pressure.len() > 256 {
            return Err(invalid("shape pressure holds at most 256 values"));
        }
        for p in pressure {
            range("shape pressure", *p, 0.0, 4.0)?;
        }
    }
    if let Some(w) = s.wobble {
        range("shape wobble", w, 0.0, 1.0)?;
    }
    Ok(())
}

pub(crate) fn validate_svg(svg: &SvgProps) -> Result<(), CommandError> {
    let trimmed = svg.src.trim();
    if trimmed.is_empty() {
        return Err(invalid(
            "svg.src is empty: supply inline <svg>...</svg> markup or an assets/*.svg path",
        ));
    }
    let inline_ids = if trimmed.starts_with('<') {
        if !trimmed.contains("<svg") || !trimmed.contains("</svg>") {
            return Err(invalid(
                "inline svg.src must contain both <svg ...> and </svg>",
            ));
        }
        Some(collect_svg_ids_and_check(trimmed)?)
    } else {
        svg_asset_path(trimmed)?;
        None
    };
    if let Some(w) = svg.width {
        range("svg width", w, 0.001, MAX_EXTENT)?;
    }
    if let Some([ax, ay]) = svg.anchor {
        range("svg anchor x", ax, -10.0, 10.0)?;
        range("svg anchor y", ay, -10.0, 10.0)?;
    }
    for (name, bone) in &svg.bones {
        if !valid_part_id(name) {
            return Err(invalid(format!("`{name}` is not a valid svg bone id")));
        }
        if let Some(p) = bone.pivot {
            range("bone pivot x", p[0], -10000.0, 10000.0)?;
            range("bone pivot y", p[1], -10000.0, 10000.0)?;
        }
        if let Some(b) = bone.base {
            range("bone base x", b[0], -10000.0, 10000.0)?;
            range("bone base y", b[1], -10000.0, 10000.0)?;
        }
        for j in &bone.joints {
            range("bone joint x", j[0], -10000.0, 10000.0)?;
            range("bone joint y", j[1], -10000.0, 10000.0)?;
        }
    }
    for (part, targets) in &svg.morph {
        if !valid_part_id(part) {
            return Err(invalid(format!("`{part}` is not a valid svg part id")));
        }
        if let Some(ids) = &inline_ids
            && !ids.contains(part)
        {
            return Err(invalid(format!(
                "svg morph source `{part}` is not an id in the SVG"
            )));
        }
        for t in targets {
            if !valid_part_id(t) {
                return Err(invalid(format!(
                    "svg morph target `{t}` must be an element id in the SVG, not path data"
                )));
            }
            if let Some(ids) = &inline_ids
                && !ids.contains(t)
            {
                return Err(invalid(format!(
                    "svg morph target `{t}` is not an id in the SVG"
                )));
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_text(t: &TextProps) -> Result<(), CommandError> {
    if t.content.len() > 2000 {
        return Err(invalid("text content is at most 2000 bytes"));
    }
    if let Some(s) = t.size {
        range("text size", s, 0.001, MAX_EXTENT)?;
    }
    if let Some(w) = t.max_width {
        range("text max_width", w, 0.001, MAX_EXTENT)?;
    }
    if let Some(d) = t.depth {
        range("text depth", d, 0.0, MAX_EXTENT)?;
    }
    if let Some(ls) = t.letter_spacing {
        range("text letter_spacing", ls, -2.0, 2.0)?;
    }
    if let Some(stroke) = &t.stroke {
        if !stroke.width.is_finite() || stroke.width <= 0.0 || stroke.width > MAX_EXTENT {
            return Err(invalid(format!(
                "text stroke width must be greater than 0 and at most {MAX_EXTENT} (got {})",
                stroke.width
            )));
        }
        if let Some(c) = &stroke.color {
            color("text stroke color", c)?;
        }
    }
    if let Some(anim) = &t.animate_in {
        if let Some(s) = anim.start {
            range("text animate_in start", s, 0.0, MAX_FRAMES)?;
        }
        if let Some(st) = anim.stagger {
            range("text animate_in stagger", st, 0.0, 10.0)?;
        }
    }
    if let Some(dynamic) = &t.dynamic {
        match dynamic {
            TextDynamic::Counter(c) => {
                if !c.to.is_finite() {
                    return Err(invalid("text counter `to` must be finite"));
                }
                if let Some(d) = c.duration {
                    range("text counter duration", d, 0.0, MAX_FRAMES)?;
                }
                if let Some(dec) = c.decimals {
                    range("text counter decimals", f64::from(dec), 0.0, 8.0)?;
                }
                if let Some(e) = &c.easing {
                    validate_easing_name(e, "text counter")?;
                }
            }
            TextDynamic::Scramble(s) => {
                if let Some(d) = s.duration {
                    range("text scramble duration", d, 0.0, MAX_FRAMES)?;
                }
                if let Some(r) = s.rate {
                    range("text scramble rate", r, 0.1, 240.0)?;
                }
                if let Some(g) = s.glitch {
                    range("text scramble glitch", g, 0.0, 1.0)?;
                }
            }
            TextDynamic::Swap(sw) => {
                if sw.words.is_empty() || sw.words.len() > 64 {
                    return Err(invalid("text swap needs 1 to 64 words"));
                }
                if let Some(every) = sw.every {
                    range("text swap every", every, 0.05, MAX_FRAMES)?;
                }
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_clip(clip: &ClipRect) -> Result<(), CommandError> {
    range("clip width", clip.rect[0], 0.001, MAX_EXTENT)?;
    range("clip height", clip.rect[1], 0.001, MAX_EXTENT)?;
    if let Some(r) = clip.radius {
        range("clip radius", r, 0.0, MAX_EXTENT)?;
    }
    if let Some([ox, oy]) = clip.offset {
        range("clip offset x", ox, -MAX_EXTENT, MAX_EXTENT)?;
        range("clip offset y", oy, -MAX_EXTENT, MAX_EXTENT)?;
    }
    Ok(())
}

fn validate_shot_camera(cam: &ShotCamera) -> Result<(), CommandError> {
    if let Some(p) = cam.position {
        point("shot camera position", p)?;
    }
    if let Some(t) = cam.target {
        point("shot camera target", t)?;
    }
    if let Some(fov) = cam.fov {
        range("shot camera fov", fov, 1.0, 170.0)?;
    }
    if let Some(fl) = cam.focal_length {
        range("shot camera focal_length", fl, 10.0, 200.0)?;
    }
    if let Some(oh) = cam.ortho_height {
        range("shot camera ortho_height", oh, 0.001, 200.0)?;
    }
    Ok(())
}

pub(crate) fn validate_shots(shots: &[Shot]) -> Result<(), CommandError> {
    if shots.len() > 64 {
        return Err(invalid("a scene holds at most 64 shots"));
    }
    for shot in shots {
        range("shot duration", shot.duration, 0.05, MAX_FRAMES)?;
        if let Some(cam) = &shot.camera {
            validate_shot_camera(cam)?;
        }
        if let Some(to) = &shot.to {
            validate_shot_camera(to)?;
        }
        if let Some(e) = &shot.easing {
            validate_easing_name(e, "shot")?;
        }
        if let Some(tr) = &shot.transition {
            match tr {
                ShotTransition::Flash(c) | ShotTransition::Fade(c) => {
                    if let Some(col) = &c.color {
                        color("transition color", col)?;
                    }
                    if let Some(d) = c.duration {
                        range("transition duration", d, 0.01, 10.0)?;
                    }
                }
                ShotTransition::Wipe(w) => {
                    if let Some(col) = &w.color {
                        color("transition color", col)?;
                    }
                    if let Some(a) = w.angle {
                        range("wipe angle", a, -360.0, 360.0)?;
                    }
                    if let Some(d) = w.duration {
                        range("transition duration", d, 0.01, 10.0)?;
                    }
                }
                ShotTransition::Whip(wh) => {
                    if let Some(a) = wh.angle {
                        range("whip angle", a, -360.0, 360.0)?;
                    }
                    if let Some(dist) = wh.distance {
                        range("whip distance", dist, 0.0, 10.0)?;
                    }
                    if let Some(d) = wh.duration {
                        range("transition duration", d, 0.01, 10.0)?;
                    }
                }
            }
        }
        if let Some(mb) = &shot.motion_blur {
            if let Some(samples) = mb.samples {
                range("motion_blur samples", f64::from(samples), 2.0, 64.0)?;
            }
            if let Some(shutter) = mb.shutter {
                range("motion_blur shutter", shutter, 0.0, 1.0)?;
            }
        }
    }
    Ok(())
}

fn point(name: &str, v: [f64; 3]) -> Result<(), CommandError> {
    for c in v {
        range(name, c, -MAX_EXTENT, MAX_EXTENT)?;
    }
    Ok(())
}

pub(crate) fn geometry(g: &Geometry) -> Result<(), CommandError> {
    let size = |name: &str, v: f64| range(name, v, 0.001, MAX_EXTENT).map(|_| ());
    match g {
        Geometry::Box {
            size: s,
            bevel,
            irregularity,
            seed: _,
        } => {
            s.iter().try_for_each(|v| size("box size", *v))?;
            if let Some(v) = bevel {
                range("bevel", *v, 0.0, MAX_EXTENT)?;
            }
            if let Some(v) = irregularity {
                range("irregularity", *v, 0.0, 1.0)?;
            }
            Ok(())
        }
        Geometry::Sphere { radius } => size("radius", *radius),
        Geometry::Cylinder { radius, height } | Geometry::Cone { radius, height } => {
            size("radius", *radius)?;
            size("height", *height)
        }
        Geometry::Torus { radius, tube } => {
            size("radius", *radius)?;
            size("tube", *tube)
        }
        Geometry::Plane { size: s } => s.iter().try_for_each(|v| size("plane size", *v)),
        Geometry::Capsule { radius, length } => {
            size("radius", *radius)?;
            size("length", *length)
        }
        Geometry::Lathe { points, segments } => {
            if points.len() < 2 || points.len() > MAX_LATHE_POINTS {
                return Err(invalid(format!(
                    "a lathe profile needs 2 to {MAX_LATHE_POINTS} points"
                )));
            }
            range("segments", f64::from(*segments), 3.0, 256.0)?;
            for [radius, height] in points {
                range("lathe radius", *radius, 0.0, MAX_EXTENT)?;
                range("lathe height", *height, -MAX_EXTENT, MAX_EXTENT)?;
            }
            if points.iter().all(|p| p[0] == 0.0) {
                return Err(invalid("a lathe profile needs a radius above zero"));
            }
            Ok(())
        }
        Geometry::Cyclorama {
            width,
            depth,
            height,
            radius,
        } => {
            size("width", *width)?;
            size("depth", *depth)?;
            size("height", *height)?;
            size("radius", *radius)
        }
        Geometry::Shape(shape) => validate_shape(shape),
        Geometry::Heightfield {
            size: s,
            segments,
            waves,
            noise,
            slope,
        } => {
            s.iter().try_for_each(|v| size("heightfield size", *v))?;
            range("segments", f64::from(*segments), 2.0, MAX_FIELD_SEGMENTS)?;
            if waves.len() > MAX_WAVES {
                return Err(invalid(format!(
                    "a height field takes at most {MAX_WAVES} waves"
                )));
            }
            for wave in waves {
                range("wave angle", wave.angle, -360.0, 360.0)?;
                range("wave length", wave.length, 0.01, MAX_EXTENT)?;
                range("wave amplitude", wave.amplitude, 0.0, MAX_EXTENT)?;
                range("wave sharpness", wave.sharpness, 0.0, 1.0)?;
                range("wave phase", wave.phase, -1.0, 1.0)?;
            }
            if let Some(n) = noise {
                range("noise amplitude", n.amplitude, 0.0, MAX_EXTENT)?;
                range("noise scale", n.scale, 0.01, MAX_EXTENT)?;
                range("noise warp", n.warp, 0.0, MAX_EXTENT)?;
            }
            if let Some(s) = slope {
                s.iter()
                    .try_for_each(|v| range("slope", *v, -10.0, 10.0).map(|_| ()))?;
            }
            Ok(())
        }
        Geometry::Extrude {
            points,
            depth,
            bevel,
            holes,
        } => {
            size("depth", *depth)?;
            if let Some(v) = bevel {
                range("bevel", *v, 0.0, MAX_EXTENT)?;
            }
            if holes.len() > MAX_HOLES {
                return Err(invalid(format!(
                    "an outline takes at most {MAX_HOLES} holes"
                )));
            }
            for outline in std::iter::once(points).chain(holes) {
                if outline.len() < 3 || outline.len() > MAX_OUTLINE_POINTS {
                    return Err(invalid(format!(
                        "an outline needs 3 to {MAX_OUTLINE_POINTS} points"
                    )));
                }
                for c in outline.iter().flatten() {
                    range("outline point", *c, -MAX_EXTENT, MAX_EXTENT)?;
                }
            }
            Ok(())
        }
        Geometry::Scatter { shape, items } => {
            if !matches!(
                shape.as_str(),
                "pebble" | "rock" | "strata" | "coral" | "kelp" | "fish" | "fastener"
            ) {
                return Err(invalid(format!("unknown scatter shape '{shape}'")));
            }
            if items.is_empty() || items.len() > 8000 {
                return Err(invalid("scatter needs 1 to 8000 items"));
            }
            Ok(())
        }
    }
}

fn object_kind(g: Option<&Geometry>) -> ObjectKind {
    match g {
        Some(Geometry::Cyclorama { .. }) => ObjectKind::Floor,
        Some(_) => ObjectKind::Mesh,
        None => ObjectKind::Group,
    }
}

fn object_kind_full(
    g: Option<&Geometry>,
    svg: Option<&SvgProps>,
    text: Option<&TextProps>,
) -> ObjectKind {
    if svg.is_some() {
        ObjectKind::Svg
    } else if text.is_some() {
        ObjectKind::Text
    } else {
        object_kind(g)
    }
}

fn free_object(store: &SceneStore, id: &str) -> Result<(), CommandError> {
    valid_id(id)?;
    if store.object(id).is_some() {
        return Err(invalid(format!("an object `{id}` already exists")));
    }
    if store.objects().count() >= MAX_OBJECTS {
        return Err(invalid(format!(
            "a scene holds at most {MAX_OBJECTS} objects"
        )));
    }
    Ok(())
}

fn default_parent(store: &SceneStore) -> Option<String> {
    store.object(ROOT_ID).map(|o| o.id.clone())
}

fn blank(id: &str, label: Option<&str>, kind: ObjectKind) -> Result<SceneObject, CommandError> {
    let name = label.unwrap_or(id);
    valid_label(name)?;
    Ok(SceneObject {
        id: id.to_string(),
        name: name.to_string(),
        kind,
        parent: None,
        visible: true,
        locked: false,
        transform: Transform {
            position: [0.0; 3],
            rotation: [0.0; 3],
            scale: [1.0; 3],
        },
        material: None,
        modifiers: Vec::new(),
        light: None,
        camera: None,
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
    })
}

/// Checks an object handed back by a restore, which arrives as data.
fn check_object(object: &SceneObject) -> Result<(), CommandError> {
    valid_id(&object.id)?;
    let t = object.transform;
    check_transform(Some(t.position), Some(t.rotation), Some(t.scale))?;
    if let Some(g) = &object.geometry {
        geometry(g)?;
    }
    if object.instances.len() > MAX_INSTANCES {
        return Err(CommandError::Invalid(format!(
            "an object holds at most {MAX_INSTANCES} instances"
        )));
    }
    for i in &object.instances {
        check_transform(Some(i.position), i.rotation, i.scale)?;
    }
    if let Some(s) = &object.svg {
        validate_svg(s)?;
    }
    if let Some(tx) = &object.text {
        validate_text(tx)?;
    }
    if let Some(c) = &object.clip {
        validate_clip(c)?;
    }
    if let Some(l) = object.layer {
        range("layer", f64::from(l), -1000.0, 1000.0)?;
    }
    if let Some(o) = object.opacity {
        unit("opacity", o)?;
    }
    if let Some(col) = &object.color {
        color("color", col)?;
    }
    if let Some(w) = &object.with_overrides {
        validate_with_overrides(w, object.svg.as_ref())?;
    }
    Ok(())
}

fn add(store: &mut SceneStore, object: SceneObject) {
    let index = store.objects().count();
    store.insert_object(index, object);
}

/// The object and everything parented to it, in outliner order.
fn subtree(store: &SceneStore, id: &str) -> Vec<String> {
    let mut ids = vec![id.to_string()];
    loop {
        let next: Vec<String> = store
            .objects()
            .filter(|o| !ids.contains(&o.id) && o.parent.as_ref().is_some_and(|p| ids.contains(p)))
            .map(|o| o.id.clone())
            .collect();
        if next.is_empty() {
            break;
        }
        ids.extend(next);
    }
    store
        .objects()
        .filter(|o| ids.contains(&o.id))
        .map(|o| o.id.clone())
        .collect()
}

fn delete(store: &mut SceneStore, id: &str, force: bool) -> Result<Applied, CommandError> {
    let target = store
        .object(id)
        .ok_or_else(|| CommandError::UnknownObject(id.to_string()))?;
    if target.kind == ObjectKind::Root {
        return Err(invalid("the scene root cannot be deleted"));
    }
    let name = target.name.clone();
    let ids = subtree(store, id);
    if !force
        && let Some(locked) = ids
            .iter()
            .filter_map(|i| store.object(i))
            .find(|o| o.locked)
    {
        return Err(CommandError::Locked(locked.name.clone()));
    }
    let objects: Vec<RemovedObject> = ids
        .iter()
        .filter_map(|i| {
            Some(RemovedObject {
                index: store.object_index(i)?,
                object: store.object(i)?.clone(),
            })
        })
        .collect();
    for i in &ids {
        store.remove_object(i);
    }
    let timeline = &mut store.settings.timeline;
    let tracks: Vec<RemovedTrack> = timeline
        .tracks
        .iter()
        .enumerate()
        .filter(|(_, t)| ids.contains(&t.object))
        .map(|(index, track)| RemovedTrack {
            index,
            track: track.clone(),
        })
        .collect();
    timeline.tracks.retain(|t| {
        let base = t.object.split('#').next().unwrap_or(&t.object);
        !ids.contains(&base.to_string())
    });
    let active = store.settings.active_camera.clone();
    if active.as_ref().is_some_and(|a| ids.contains(a)) {
        store.settings.active_camera = None;
    }
    Ok(Applied {
        label: format!("Delete {name}"),
        inverse: Command::RestoreObjects {
            objects,
            tracks,
            active_camera: active,
        },
    })
}

fn locked_holder(store: &SceneStore, material: &str) -> Option<String> {
    store
        .objects()
        .find(|o| o.locked && o.material.as_deref() == Some(material))
        .map(|o| o.name.clone())
}

fn check_locked_material(store: &SceneStore, id: &str) -> Result<(), CommandError> {
    if let (Some(object), Some(material)) = (locked_holder(store, id), store.material(id)) {
        return Err(CommandError::LockedMaterial {
            object,
            material: material.name.clone(),
        });
    }
    Ok(())
}

fn set_fields(material: &mut Material, fields: &MaterialFields) -> Result<(), CommandError> {
    let amount = |name: &str, v: Option<f64>| v.map(|v| unit(name, v)).transpose();
    if let Some(c) = &fields.base_color {
        material.base_color = color("base_color", c)?;
    }
    if let Some(v) = amount("metallic", fields.metallic)? {
        material.metallic = v;
    }
    if let Some(v) = amount("roughness", fields.roughness)? {
        material.roughness = v;
    }
    if let Some(v) = amount("clearcoat", fields.clearcoat)? {
        material.clearcoat = Some(v);
    }
    if let Some(v) = amount("clearcoat_roughness", fields.clearcoat_roughness)? {
        material.clearcoat_roughness = Some(v);
    }
    if let Some(v) = amount("transmission", fields.transmission)? {
        material.transmission = Some(v);
    }
    if let Some(v) = fields.ior {
        material.ior = Some(range("ior", v, 1.0, 3.0)?);
    }
    if let Some(v) = amount("opacity", fields.opacity)? {
        material.opacity = Some(v);
    }
    if let Some(v) = fields.normal_scale {
        material.normal_scale = Some(range("normal_scale", v, 0.0, 10.0)?);
    }
    if let Some(c) = &fields.emissive {
        material.emissive = Some(color("emissive", c)?);
    }
    if let Some(v) = fields.emissive_intensity {
        material.emissive_intensity = Some(range("emissive_intensity", v, 0.0, 100.0)?);
    }
    if let Some(textures) = &fields.textures {
        let mut set = material.textures.clone().unwrap_or_default();
        for (slot, path) in textures {
            let target = set.slot_mut(slot).ok_or_else(|| {
                invalid(format!(
                    "unknown texture slot `{slot}`; use {}",
                    TextureSet::SLOTS.join(", ")
                ))
            })?;
            *target = match path.as_deref() {
                None | Some("") => None,
                Some(path) => {
                    if slot == "albedo" && is_procedural_texture(path) {
                        validate_procedural_texture(path)?;
                        Some(path.trim().to_string())
                    } else {
                        asset_path(path)?;
                        Some(path.to_string())
                    }
                }
            };
        }
        material.textures = (!set.is_empty()).then_some(set);
    }
    if let Some(rect) = fields.decal_rect {
        let [u0, v0, u1, v1] = rect;
        for v in rect {
            unit("decal_rect", v)?;
        }
        if u1 <= u0 || v1 <= v0 {
            return Err(invalid(
                "decal_rect is [u0, v0, u1, v1] with u1 > u0 and v1 > v0",
            ));
        }
        material.decal_rect = Some(rect);
    }
    if let Some(unlit) = fields.unlit {
        material.unlit = unlit.then_some(true);
    }
    Ok(())
}

fn new_material(id: &str, label: Option<&str>) -> Result<Material, CommandError> {
    let name = label.unwrap_or(id);
    valid_label(name)?;
    Ok(Material {
        id: id.to_string(),
        name: name.to_string(),
        kind: "physical".to_string(),
        base_color: "#b4b6ba".to_string(),
        metallic: 0.0,
        roughness: 0.5,
        anisotropy: 0.0,
        bump: None,
        diff_key: None,
        clearcoat: None,
        clearcoat_roughness: None,
        transmission: None,
        ior: None,
        opacity: None,
        normal_scale: None,
        emissive: None,
        emissive_intensity: None,
        textures: None,
        decal_rect: None,
        unlit: None,
        preset: None,
    })
}

struct Aim {
    pos: Option<[f64; 3]>,
    target: Option<[f64; 3]>,
    focal_mm: Option<f64>,
    aperture: Option<f64>,
    projection: Option<Projection>,
    ortho_height: Option<f64>,
}

fn apply_aim(camera: &mut SceneObject, aim: Aim) -> Result<(), CommandError> {
    let props = camera
        .camera
        .as_mut()
        .ok_or_else(|| invalid(format!("`{}` is not a camera", camera.id)))?;
    if let Some(p) = aim.pos {
        point("camera position", p)?;
        camera.transform.position = p;
    }
    if let Some(t) = aim.target {
        point("camera target", t)?;
        props.target = Some(t);
    }
    if let Some(v) = aim.focal_mm {
        props.focal_mm = range("focal_mm", v, 10.0, 200.0)?;
    }
    if let Some(v) = aim.aperture {
        props.aperture = range("aperture", v, 1.0, 32.0)?;
    }
    if let Some(proj) = aim.projection {
        props.projection = Some(proj);
    }
    if let Some(oh) = aim.ortho_height {
        props.ortho_height = Some(range("ortho_height", oh, 0.001, 200.0)?);
    }
    Ok(())
}

/// The range a keyed value may take, or `None` when the object has no such property.
fn property_range(object: &SceneObject, property: &str, is_part: bool) -> Option<(f64, f64)> {
    let camera = !is_part && object.camera.is_some();
    let light = !is_part && object.light.is_some();
    let material = !is_part && object.material.is_some();
    let shape = !is_part && matches!(object.geometry, Some(Geometry::Shape(_)));
    let svg = object.svg.is_some();
    let position = (-MAX_EXTENT, MAX_EXTENT);
    let rotation = (-1.0e6, 1.0e6);
    Some(match property {
        "pos.x" | "pos.y" | "pos.z" => position,
        "rot.x" | "rot.y" | "rot.z" | "rotation.z" => rotation,
        "scale" | "scale.x" | "scale.y" | "scale.z" => (0.01, 20.0),
        "opacity" if !camera && !light => (0.0, 1.0),
        "trim_start" | "trim_end" if shape || svg => (0.0, 1.0),
        "morph" if shape || svg => (0.0, 100.0),
        "bend" if svg => (-720.0, 720.0),
        "cam.pos.x" | "cam.pos.y" | "cam.pos.z" | "cam.target.x" | "cam.target.y"
        | "cam.target.z"
            if camera =>
        {
            position
        }
        "cam.focal_mm" if camera => (10.0, 200.0),
        "cam.aperture" if camera => (1.0, 32.0),
        "cam.ortho_height" if camera => (0.001, 200.0),
        "dolly" if camera => (-1.0, 4.0),
        "light.intensity" | "intensity" if light => (0.0, 10.0),
        "light.kelvin" if light => (1000.0, 12000.0),
        "material.roughness"
        | "material.metallic"
        | "material.opacity"
        | "material.clearcoat"
        | "material.transmission"
            if material =>
        {
            (0.0, 1.0)
        }
        "material.emissive_intensity" if material => (0.0, 100.0),
        _ => return None,
    })
}

fn set_keyframe(
    store: &mut SceneStore,
    track_id: Option<&str>,
    object_id: &str,
    property: &str,
    key: Keyframe,
) -> Result<Applied, CommandError> {
    let (base_id, part) = match object_id.split_once('#') {
        Some((b, p)) => (b, Some(p)),
        None => (object_id, None),
    };
    let object = store
        .object(base_id)
        .ok_or_else(|| CommandError::UnknownObject(base_id.to_string()))?;
    if let Some(p) = part {
        if object.svg.is_none() {
            return Err(invalid(format!(
                "`{object_id}` targets a part, but `{}` is not an SVG object",
                object.name
            )));
        }
        if !valid_part_id(p) {
            return Err(invalid(format!("`{p}` is not a valid SVG part id")));
        }
    }
    let (min, max) = property_range(object, property, part.is_some())
        .ok_or_else(|| invalid(format!("`{object_id}` has no property `{property}`")))?;
    range(property, key.value, min, max)?;
    range("frame", key.frame, 0.0, MAX_FRAMES)?;
    let name = match part {
        Some(p) => format!("{}#{p}", object.name),
        None => object.name.clone(),
    };
    let tracks = &store.settings.timeline.tracks;
    let index = match track_id {
        Some(id) => tracks.iter().position(|t| t.id == id),
        None => tracks
            .iter()
            .position(|t| t.object == object_id && t.property == property),
    };
    let id = match (index, track_id) {
        (Some(i), _) => tracks[i].id.clone(),
        (None, Some(id)) => id.to_string(),
        (None, None) => format!("{object_id}:{property}"),
    };
    if let Some(i) = index
        && (tracks[i].object != object_id || tracks[i].property != property)
    {
        return Err(invalid(format!("track `{id}` animates something else")));
    }
    if index.is_none() {
        if id.is_empty() || id.len() > 128 || id.chars().any(char::is_control) {
            return Err(invalid("a track id is 1 to 128 characters"));
        }
        if tracks.len() >= MAX_TRACKS {
            return Err(invalid(format!(
                "a timeline holds at most {MAX_TRACKS} tracks"
            )));
        }
    }
    let previous = index.map(|i| tracks[i].clone());
    let at = index.unwrap_or(tracks.len());
    let tracks = &mut store.settings.timeline.tracks;
    if index.is_none() {
        tracks.push(Track {
            id: id.clone(),
            object: object_id.to_string(),
            property: property.to_string(),
            label: format!("{name}.{property}"),
            keys: Vec::new(),
        });
    }
    let keys = &mut tracks[at].keys;
    match keys
        .iter()
        .position(|k| (k.frame - key.frame).abs() < 1.0e-3)
    {
        Some(existing) => {
            let easing = key.easing.or(keys[existing].easing);
            keys[existing] = Keyframe { easing, ..key };
        }
        None => {
            if keys.len() >= MAX_KEYS {
                return Err(invalid(format!("a track holds at most {MAX_KEYS} keys")));
            }
            let insert = keys
                .iter()
                .position(|k| k.frame > key.frame)
                .unwrap_or(keys.len());
            keys.insert(insert, key);
        }
    }
    Ok(Applied {
        label: format!(
            "Key {name} {property} at frame {}",
            format::num(key.frame, 0)
        ),
        inverse: Command::RestoreTrack {
            track_id: id,
            index: at,
            previous,
        },
    })
}

fn delete_keyframe(
    store: &mut SceneStore,
    track_id: &str,
    frame: f64,
) -> Result<Applied, CommandError> {
    let tracks = &mut store.settings.timeline.tracks;
    let index = tracks
        .iter()
        .position(|t| t.id == track_id)
        .ok_or_else(|| invalid(format!("unknown track `{track_id}`")))?;
    let previous = tracks[index].clone();
    let key = tracks[index]
        .keys
        .iter()
        .position(|k| (k.frame - frame).abs() < 1.0e-3)
        .ok_or_else(|| {
            invalid(format!(
                "track `{track_id}` has no key at frame {}",
                format::num(frame, 0)
            ))
        })?;
    tracks[index].keys.remove(key);
    if tracks[index].keys.is_empty() {
        tracks.remove(index);
    }
    Ok(Applied {
        label: format!(
            "Delete {} key at frame {}",
            previous.label,
            format::num(frame, 0)
        ),
        inverse: Command::RestoreTrack {
            track_id: track_id.to_string(),
            index,
            previous: Some(previous),
        },
    })
}

fn check_components(c: &Components) -> Result<(), CommandError> {
    let range = |v: Option<f64>, name: &str, max: f64| match v {
        Some(v) if !(0.0..=max).contains(&v) => Err(invalid(format!("{name} is 0 to {max}"))),
        _ => Ok(()),
    };
    if let Some(body) = &c.rigid_body {
        range(body.mass, "mass", 100_000.0)?;
        range(body.friction, "friction", 4.0)?;
        range(body.restitution, "restitution", 1.0)?;
    }
    if let Some(size) = c.collider.as_ref().and_then(|c| c.size) {
        for v in size {
            range(Some(v), "collider size", 10_000.0)?;
        }
    }
    if c.controller.as_ref().is_some_and(|c| c.kind.is_empty()) {
        return Err(invalid("a controller needs a type"));
    }
    if c.script.as_ref().is_some_and(|s| s.file.is_empty()) {
        return Err(invalid("a script component needs a file"));
    }
    Ok(())
}

pub(crate) fn apply(store: &mut SceneStore, command: &Command) -> Result<Applied, CommandError> {
    Ok(match command {
        Command::AddObject {
            id,
            label,
            parent,
            geometry: shape,
            svg,
            text,
            layer,
            clip,
            opacity,
            color: tint,
            with_overrides,
            transform,
            material_id,
            visible,
            locked,
        } => {
            free_object(store, id)?;
            if let Some(shape) = shape {
                geometry(shape)?;
            }
            if let Some(svg) = svg {
                validate_svg(svg)?;
            }
            if let Some(text) = text {
                validate_text(text)?;
            }
            if let Some(clip) = clip {
                validate_clip(clip)?;
            }
            if let Some(layer) = layer {
                range("layer", f64::from(*layer), -1000.0, 1000.0)?;
            }
            if let Some(opacity) = opacity {
                unit("opacity", *opacity)?;
            }
            let checked_color = tint.as_deref().map(|c| color("color", c)).transpose()?;
            let kind = object_kind_full(shape.as_ref(), svg.as_ref(), text.as_ref());
            let mut object = blank(id, label.as_deref(), kind)?;
            object.parent = match parent {
                Some(parent) => {
                    if store.object(parent).is_none() {
                        return Err(CommandError::UnknownObject(parent.clone()));
                    }
                    Some(parent.clone())
                }
                None => default_parent(store),
            };
            if let Some(patch) = transform {
                check_transform(patch.position, patch.rotation, patch.scale)?;
                let t = &mut object.transform;
                t.position = patch.position.unwrap_or(t.position);
                t.rotation = patch.rotation.unwrap_or(t.rotation);
                t.scale = patch.scale.unwrap_or(t.scale);
            }
            if let Some(material) = material_id {
                if store.material(material).is_none() {
                    return Err(CommandError::UnknownMaterial(material.clone()));
                }
                object.material = Some(material.clone());
            }
            object.geometry = shape.clone();
            object.svg = svg.clone();
            object.text = text.clone();
            object.layer = *layer;
            object.clip = clip.clone();
            object.opacity = *opacity;
            object.color = checked_color;
            if let Some(w) = with_overrides {
                validate_with_overrides(w, svg.as_ref())?;
            }
            object.with_overrides = with_overrides.clone();
            object.visible = visible.unwrap_or(true);
            object.locked = locked.unwrap_or(false);
            let name = object.name.clone();
            add(store, object);
            Applied {
                label: format!("Add {name}"),
                inverse: Command::UndoAdd { id: id.clone() },
            }
        }
        Command::DeleteObject { id } => delete(store, id, false)?,
        Command::UndoAdd { id } if store.object(id).is_none() => Applied {
            label: format!("Remove {id}"),
            inverse: Command::UndoAdd { id: id.clone() },
        },
        Command::UndoAdd { id } => delete(store, id, true)?,
        Command::UndoAddMaterial { id } if store.material(id).is_none() => Applied {
            label: format!("Remove material {id}"),
            inverse: Command::UndoAddMaterial { id: id.clone() },
        },
        Command::RestoreObjects {
            objects,
            tracks,
            active_camera,
        } => {
            let mut names = Vec::new();
            for removed in objects {
                check_object(&removed.object)?;
                free_object(store, &removed.object.id)?;
                store.insert_object(removed.index, removed.object.clone());
                names.push(removed.object.name.clone());
            }
            let list = &mut store.settings.timeline.tracks;
            for removed in tracks {
                let at = removed.index.min(list.len());
                list.insert(at, removed.track.clone());
            }
            store.settings.active_camera.clone_from(active_camera);
            let root = objects
                .iter()
                .find(|o| {
                    !objects
                        .iter()
                        .any(|p| Some(&p.object.id) == o.object.parent.as_ref())
                })
                .map(|o| o.object.id.clone())
                .ok_or_else(|| invalid("nothing to restore"))?;
            Applied {
                label: format!("Restore {}", names.join(", ")),
                inverse: Command::UndoAdd { id: root },
            }
        }
        Command::SetGeometry {
            id,
            geometry: shape,
        } => {
            if let Some(shape) = shape {
                geometry(shape)?;
            }
            let target = editable(store, id)?;
            if target.light.is_some() || target.camera.is_some() || target.kind == ObjectKind::Root
            {
                return Err(invalid(format!("`{}` cannot have geometry", target.name)));
            }
            let previous = std::mem::replace(&mut target.geometry, shape.clone());
            if shape.is_some() {
                target.kind = object_kind(shape.as_ref());
            }
            Applied {
                label: format!("Set {} geometry", target.name),
                inverse: Command::SetGeometry {
                    id: id.clone(),
                    geometry: previous,
                },
            }
        }
        Command::SetComponents { id, components } => {
            if let Some(components) = components {
                check_components(components)?;
            }
            let target = editable(store, id)?;
            let next = components.clone().filter(|c| *c != Components::default());
            let previous = std::mem::replace(&mut target.components, next);
            Applied {
                label: format!("Set {} components", target.name),
                inverse: Command::SetComponents {
                    id: id.clone(),
                    components: previous,
                },
            }
        }
        Command::SetSvg { id, svg } => {
            if let Some(svg) = svg {
                validate_svg(svg)?;
            }
            let active = store.settings.active_camera.clone();
            let target = editable(store, id)?;
            if target.light.is_some() || target.camera.is_some() || target.kind == ObjectKind::Root
            {
                return Err(invalid(format!("`{}` cannot hold an SVG", target.name)));
            }
            let previous = target.clone();
            target.svg = svg.clone();
            if svg.is_some() {
                target.kind = ObjectKind::Svg;
            }
            Applied {
                label: format!("Set {} SVG", target.name),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: active,
                },
            }
        }
        Command::SetText { id, text } => {
            if let Some(text) = text {
                validate_text(text)?;
            }
            let active = store.settings.active_camera.clone();
            let target = editable(store, id)?;
            if target.light.is_some() || target.camera.is_some() || target.kind == ObjectKind::Root
            {
                return Err(invalid(format!("`{}` cannot hold text", target.name)));
            }
            let previous = target.clone();
            target.text = text.clone();
            if text.is_some() {
                target.kind = ObjectKind::Text;
            }
            Applied {
                label: format!("Set {} text", target.name),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: active,
                },
            }
        }
        Command::SetNode2d {
            id,
            layer,
            clip,
            clear_clip,
            opacity,
            color: tint,
            with_overrides,
        } => {
            if let Some(l) = layer {
                range("layer", f64::from(*l), -1000.0, 1000.0)?;
            }
            if let Some(c) = clip {
                validate_clip(c)?;
            }
            if let Some(o) = opacity {
                unit("opacity", *o)?;
            }
            let checked_color = match tint.as_deref() {
                None => None,
                Some("") => Some(None),
                Some(c) => Some(Some(color("color", c)?)),
            };
            let active = store.settings.active_camera.clone();
            let target = editable(store, id)?;
            let previous = target.clone();
            if let Some(l) = layer {
                target.layer = Some(*l);
            }
            if clear_clip.unwrap_or(false) {
                target.clip = None;
            } else if let Some(c) = clip {
                target.clip = Some(c.clone());
            }
            if let Some(o) = opacity {
                target.opacity = Some(*o);
            }
            if let Some(c) = checked_color {
                target.color = c;
            }
            if let Some(w) = with_overrides {
                validate_with_overrides(w, target.svg.as_ref())?;
                target.with_overrides = (!w.is_empty()).then(|| w.clone());
            }
            Applied {
                label: format!("Update {} 2D properties", target.name),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: active,
                },
            }
        }
        Command::SetShots { shots } => {
            validate_shots(shots)?;
            let previous = std::mem::replace(&mut store.settings.shots, shots.clone());
            Applied {
                label: format!(
                    "Set {} shot{}",
                    shots.len(),
                    if shots.len() == 1 { "" } else { "s" }
                ),
                inverse: Command::SetShots { shots: previous },
            }
        }
        Command::AddMaterial { id, label, fields } => {
            valid_id(id)?;
            if store.material(id).is_some() {
                return Err(invalid(format!("a material `{id}` already exists")));
            }
            let count = store.materials().count();
            if count >= MAX_MATERIALS {
                return Err(invalid(format!(
                    "a scene holds at most {MAX_MATERIALS} materials"
                )));
            }
            let mut material = new_material(id, label.as_deref())?;
            set_fields(&mut material, fields)?;
            let name = material.name.clone();
            store.insert_material(count, material);
            Applied {
                label: format!("Add material {name}"),
                inverse: Command::UndoAddMaterial { id: id.clone() },
            }
        }
        Command::UpdateMaterial { id, label, fields } => {
            check_locked_material(store, id)?;
            let index = store
                .material_index(id)
                .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?;
            let target = store
                .material_mut(id)
                .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?;
            let previous = target.clone();
            if let Some(label) = label {
                valid_label(label)?;
                target.name.clone_from(label);
            }
            set_fields(target, fields)?;
            Applied {
                label: format!("Update material {}", target.name),
                inverse: Command::RestoreMaterial {
                    material: previous,
                    index,
                },
            }
        }
        Command::DeleteMaterial { id } | Command::UndoAddMaterial { id } => {
            if let Some(user) = store
                .objects()
                .find(|o| o.material.as_deref() == Some(id.as_str()))
            {
                return Err(invalid(format!("`{}` still uses `{id}`", user.name)));
            }
            let (index, material) = store
                .remove_material(id)
                .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?;
            Applied {
                label: format!("Delete material {}", material.name),
                inverse: Command::RestoreMaterial { material, index },
            }
        }
        Command::RestoreMaterial { material, index } => {
            valid_id(&material.id)?;
            let name = material.name.clone();
            let inverse = match store.material_mut(&material.id) {
                Some(current) => {
                    let previous = std::mem::replace(current, material.clone());
                    Command::RestoreMaterial {
                        material: previous,
                        index: *index,
                    }
                }
                None => {
                    store.insert_material(*index, material.clone());
                    Command::UndoAddMaterial {
                        id: material.id.clone(),
                    }
                }
            };
            Applied {
                label: format!("Restore material {name}"),
                inverse,
            }
        }
        Command::AssignMaterial {
            object_id,
            material_id,
        } => {
            let material = match material_id {
                Some(id) => Some(
                    store
                        .material(id)
                        .ok_or_else(|| CommandError::UnknownMaterial(id.clone()))?
                        .name
                        .clone(),
                ),
                None => None,
            };
            let target = editable(store, object_id)?;
            if target.light.is_some() || target.camera.is_some() {
                return Err(invalid(format!("`{}` takes no material", target.name)));
            }
            let previous = std::mem::replace(&mut target.material, material_id.clone());
            let label = match material {
                Some(material) => format!("Assign {material} to {}", target.name),
                None => format!("Clear the material of {}", target.name),
            };
            Applied {
                label,
                inverse: Command::AssignMaterial {
                    object_id: object_id.clone(),
                    material_id: previous,
                },
            }
        }
        Command::AddLight {
            id,
            label,
            kind,
            pos,
            target,
            kelvin,
            color: tint,
            intensity,
            angle,
        } => {
            free_object(store, id)?;
            point("light position", *pos)?;
            if let Some(t) = target {
                point("light target", *t)?;
            }
            let mut object = blank(id, label.as_deref(), ObjectKind::Light)?;
            object.parent = default_parent(store);
            object.transform.position = *pos;
            object.light = Some(LightProps {
                intensity: range("intensity", intensity.unwrap_or(1.0), 0.0, 10.0)?,
                kelvin: range("kelvin", kelvin.unwrap_or(5500.0), 1000.0, 12000.0)?,
                kind: Some(kind.unwrap_or(LightKind::Area)),
                color: tint.as_deref().map(|c| color("color", c)).transpose()?,
                target: Some(target.unwrap_or([0.0; 3])),
                angle: angle.map(|a| range("angle", a, 1.0, 89.0)).transpose()?,
            });
            let name = object.name.clone();
            add(store, object);
            Applied {
                label: format!("Add light {name}"),
                inverse: Command::UndoAdd { id: id.clone() },
            }
        }
        Command::RemoveLight { id } => {
            let target = store
                .object(id)
                .ok_or_else(|| CommandError::UnknownObject(id.clone()))?;
            if target.light.is_none() {
                return Err(invalid(format!("`{id}` is not a light")));
            }
            delete(store, id, false)?
        }
        Command::AddCamera {
            id,
            label,
            pos,
            target,
            focal_mm,
            aperture,
            projection,
            ortho_height,
        } => {
            free_object(store, id)?;
            let mut object = blank(id, label.as_deref(), ObjectKind::Camera)?;
            object.parent = default_parent(store);
            object.camera = Some(CameraProps {
                focal_mm: 50.0,
                aperture: 4.0,
                iso: 100.0,
                target: Some([0.0; 3]),
                near: None,
                far: None,
                projection: None,
                ortho_height: None,
            });
            apply_aim(
                &mut object,
                Aim {
                    pos: Some(*pos),
                    target: *target,
                    focal_mm: *focal_mm,
                    aperture: *aperture,
                    projection: *projection,
                    ortho_height: *ortho_height,
                },
            )?;
            let name = object.name.clone();
            add(store, object);
            Applied {
                label: format!("Add camera {name}"),
                inverse: Command::UndoAdd { id: id.clone() },
            }
        }
        Command::SetActiveCamera {
            id,
            label,
            pos,
            target,
            focal_mm,
            aperture,
            projection,
            ortho_height,
        } => {
            let previous_active = store.settings.active_camera.clone();
            let camera = editable(store, id)?;
            let previous = camera.clone();
            if camera.camera.is_none() {
                return Err(invalid(format!("`{id}` is not a camera")));
            }
            if let Some(label) = label {
                valid_label(label)?;
                camera.name.clone_from(label);
            }
            apply_aim(
                camera,
                Aim {
                    pos: *pos,
                    target: *target,
                    focal_mm: *focal_mm,
                    aperture: *aperture,
                    projection: *projection,
                    ortho_height: *ortho_height,
                },
            )?;
            let name = camera.name.clone();
            store.settings.active_camera = Some(id.clone());
            Applied {
                label: format!("Look through {name}"),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: previous_active,
                },
            }
        }
        Command::RestoreObject {
            object,
            active_camera,
        } => {
            check_object(object)?;
            let previous_active =
                std::mem::replace(&mut store.settings.active_camera, active_camera.clone());
            let target = store
                .object_mut(&object.id)
                .ok_or_else(|| CommandError::UnknownObject(object.id.clone()))?;
            let previous = std::mem::replace(target, object.clone());
            Applied {
                label: format!("Restore {}", object.name),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: previous_active,
                },
            }
        }
        Command::SetLight {
            id,
            kind,
            target,
            color: tint,
            angle,
        } => {
            if let Some(t) = target {
                point("light target", *t)?;
            }
            let active = store.settings.active_camera.clone();
            let object = editable(store, id)?;
            let previous = object.clone();
            let props = object
                .light
                .as_mut()
                .ok_or_else(|| invalid(format!("`{id}` is not a light")))?;
            if let Some(kind) = kind {
                props.kind = Some(*kind);
            }
            if let Some(t) = target {
                props.target = Some(*t);
            }
            if let Some(c) = tint {
                props.color = if c.is_empty() {
                    None
                } else {
                    Some(color("color", c)?)
                };
            }
            if let Some(a) = angle {
                props.angle = Some(range("angle", *a, 1.0, 89.0)?);
            }
            Applied {
                label: format!("Set {}", object.name),
                inverse: Command::RestoreObject {
                    object: previous,
                    active_camera: active,
                },
            }
        }
        Command::SetEnvironment {
            sky_asset,
            intensity,
            rotation,
            cyclorama_color,
        } => {
            let previous = store.settings.environment.clone();
            let mut next: Environment = previous.clone().unwrap_or_default();
            if let Some(sky) = sky_asset {
                next.sky_asset = if sky.is_empty() {
                    None
                } else {
                    asset_path(sky)?;
                    Some(sky.clone())
                };
            }
            if let Some(v) = intensity {
                next.intensity = range("environment intensity", *v, 0.0, 8.0)?;
            }
            if let Some(v) = rotation {
                next.rotation = range("environment rotation", *v, -3600.0, 3600.0)?;
            }
            if let Some(c) = cyclorama_color {
                next.cyclorama_color = Some(color("cyclorama_color", c)?);
            }
            store.settings.environment = Some(next);
            Applied {
                label: "Set environment".to_string(),
                inverse: Command::RestoreEnvironment {
                    environment: previous,
                },
            }
        }
        Command::RestoreEnvironment { environment } => {
            let previous = std::mem::replace(&mut store.settings.environment, environment.clone());
            Applied {
                label: "Restore environment".to_string(),
                inverse: Command::RestoreEnvironment {
                    environment: previous,
                },
            }
        }
        Command::SetTimeline {
            fps,
            frames,
            looped,
            markers,
        } => {
            let timeline = &mut store.settings.timeline;
            let inverse = Command::RestoreTimeline {
                fps: timeline.fps,
                frames: timeline.frames,
                looped: timeline.looped,
                markers: timeline.markers.clone(),
            };
            if let Some(fps) = fps {
                range("fps", f64::from(*fps), 1.0, 120.0)?;
                timeline.fps = *fps;
            }
            if let Some(frames) = frames {
                range("frames", f64::from(*frames), 1.0, MAX_FRAMES)?;
                timeline.frames = *frames;
            }
            if let Some(looped) = looped {
                timeline.looped = Some(*looped);
            }
            if let Some(markers) = markers {
                if markers.len() > 64 {
                    return Err(invalid("at most 64 markers"));
                }
                for m in markers {
                    range("marker", *m, 0.0, MAX_FRAMES)?;
                }
                timeline.markers.clone_from(markers);
            }
            Applied {
                label: format!(
                    "Set timeline to {} frames at {} fps",
                    timeline.frames, timeline.fps
                ),
                inverse,
            }
        }
        Command::RestoreTimeline {
            fps,
            frames,
            looped,
            markers,
        } => {
            let timeline = &mut store.settings.timeline;
            let inverse = Command::RestoreTimeline {
                fps: timeline.fps,
                frames: timeline.frames,
                looped: timeline.looped,
                markers: timeline.markers.clone(),
            };
            timeline.fps = *fps;
            timeline.frames = *frames;
            timeline.looped = *looped;
            timeline.markers.clone_from(markers);
            Applied {
                label: "Restore timeline".to_string(),
                inverse,
            }
        }
        Command::SetKeyframe {
            track_id,
            object_id,
            property,
            frame,
            value,
            easing,
        } => set_keyframe(
            store,
            track_id.as_deref(),
            object_id,
            property,
            Keyframe {
                frame: *frame,
                value: *value,
                easing: *easing,
            },
        )?,
        Command::DeleteKeyframe { track_id, frame } => delete_keyframe(store, track_id, *frame)?,
        Command::RestoreTrack {
            track_id,
            index,
            previous,
        } => {
            let tracks = &mut store.settings.timeline.tracks;
            let current = tracks.iter().position(|t| t.id == *track_id);
            let replaced = current.map(|i| tracks.remove(i));
            if let Some(track) = previous {
                let at = current.unwrap_or(*index).min(tracks.len());
                tracks.insert(at, track.clone());
            }
            Applied {
                label: "Restore keyframes".to_string(),
                inverse: Command::RestoreTrack {
                    track_id: track_id.clone(),
                    index: current.unwrap_or(*index),
                    previous: replaced,
                },
            }
        }
        _ => return Err(invalid("not a scene command")),
    })
}
