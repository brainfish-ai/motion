//! HTML + CSS to 3D expansion: a node's `html` is parsed, laid out with
//! `taffy` (CSS Flexbox, Grid, and Block layout), and expanded into real 3D
//! `rounded_box` panels and `text` nodes under the host node.
//!
//! Every HTML element with an `id` becomes `<node>#<id>` wrapped under a
//! `<node>#<id>.rest` rest-pose parent (mirroring `svg`), so keyframe tracks
//! and `with` overrides can target `card#cta` and animate relative to its
//! laid-out 3D position without fighting the layout.
//!
//! ```json
//! {"html": {
//!   "src": "<div style='display:flex;padding:24px;background:#0f172a;border-radius:16px'><button id='cta' data-depth='0.14' style='background:#3b82f6;color:#fff;padding:12px 24px;border-radius:8px'>Launch</button></div>",
//!   "width": 4.0
//! }}
//! ```
//!
//! Supported 3D attributes on elements:
//! - `data-depth` — slab thickness in world units (overrides `html.depth`)
//! - `data-z` — extra Z offset in world units (positive pops forward toward +Z)
//! - `data-material` — material name or `"preset:<name>"` (e.g. `"preset:frosted_glass"`, `"preset:chrome"`)
//! - `data-emissive` — emissive hex color (or `"self"` to match background)
//! - `data-emissive-intensity` — emissive strength multiplier (default `1.0` when `data-emissive` is set)
//! - `data-text-depth` — 3D text extrusion depth in world units (default `0.0` = crisp flat text on the front face)

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// An HTML + CSS layout expanded into 3D `rounded_box` and `text` nodes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Html {
    /// HTML markup (with optional `<style>...</style>`), or a file path
    /// relative to the scene (the CLI inlines file paths automatically).
    pub src: String,
    /// Width in world units of the root layout viewport (height follows the
    /// laid-out aspect ratio). Default: `viewport[0] * 0.005` (4.0 units for
    /// an 800 px viewport).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f32>,
    /// CSS layout viewport `[width, height]` in pixels. Default: `[800, 0]`
    /// where height `0` means auto-size vertically to fit content.
    #[serde(
        default = "default_viewport",
        skip_serializing_if = "is_default_viewport"
    )]
    pub viewport: [f32; 2],
    /// Default 3D slab thickness in world units for elements with a visible
    /// background or border (default `0.06`). Override per element with
    /// `data-depth`.
    #[serde(default = "default_depth", skip_serializing_if = "is_default_depth")]
    pub depth: f32,
    /// Default Z lift in world units added for each nested container with a
    /// visible surface, so child cards/buttons protrude cleanly in front of
    /// their parent without z-fighting (default `0.025`).
    #[serde(
        default = "default_layer_step",
        skip_serializing_if = "is_default_layer_step"
    )]
    pub layer_step: f32,
    /// Origin point of the laid-out root box as fractions from its top-left
    /// corner (default `[0.5, 0.5]`, centred).
    #[serde(default = "centre", skip_serializing_if = "is_centre")]
    pub anchor: [f32; 2],
    /// Default base material for generated 3D panels (e.g. `"preset:matte"`
    /// or a named material in `scene.materials`). Default: generated satin
    /// PBR material (`roughness: 0.38`, `metalness: 0.05`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
}

fn default_viewport() -> [f32; 2] {
    [800.0, 0.0]
}
fn is_default_viewport(v: &[f32; 2]) -> bool {
    *v == [800.0, 0.0]
}
fn default_depth() -> f32 {
    0.06
}
fn is_default_depth(v: &f32) -> bool {
    *v == 0.06
}
fn default_layer_step() -> f32 {
    0.025
}
fn is_default_layer_step(v: &f32) -> bool {
    *v == 0.025
}
fn centre() -> [f32; 2] {
    [0.5, 0.5]
}
fn is_centre(v: &[f32; 2]) -> bool {
    *v == [0.5, 0.5]
}

/// Output of expanding an `Html` node into plain Motion SDK nodes/materials/textures.
pub(crate) struct ExpandedHtml {
    pub nodes: Vec<(String, crate::Node)>,
    pub materials: BTreeMap<String, crate::Material>,
    pub textures: BTreeMap<String, crate::Texture>,
    pub issues: Vec<(bool, &'static str, String, String)>,
}

pub(crate) fn expand(
    host_id: &str,
    html: &Html,
    overrides: &BTreeMap<String, serde_json::Value>,
) -> ExpandedHtml {
    imp::expand(host_id, html, overrides)
}

mod imp {
    use super::{ExpandedHtml, Html};
    use crate::{
        Color, Font, Geometry, Gradient, Material, Mesh, Node, Text, TextAlign, Texture, TextureMap,
    };
    use std::collections::{BTreeMap, HashMap, HashSet};
    use taffy::compute_leaf_layout;
    use taffy::prelude::*;

    // =========================================================================
    // 1. Minimal HTML DOM parser (zero-unsafe, tolerant of void tags & comments)
    // =========================================================================

    #[derive(Debug, Clone)]
    enum DomKind {
        Element {
            tag: String,
            attrs: Vec<(String, String)>,
            children: Vec<usize>,
        },
        Text(String),
    }

    #[derive(Debug, Clone)]
    struct DomNode {
        kind: DomKind,
    }

    impl DomNode {
        fn attr(&self, key: &str) -> Option<&str> {
            match &self.kind {
                DomKind::Element { attrs, .. } => attrs
                    .iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case(key))
                    .map(|(_, v)| v.as_str()),
                DomKind::Text(_) => None,
            }
        }
    }

    fn is_void_tag(tag: &str) -> bool {
        matches!(
            tag,
            "area"
                | "base"
                | "br"
                | "col"
                | "embed"
                | "hr"
                | "img"
                | "input"
                | "link"
                | "meta"
                | "param"
                | "source"
                | "track"
                | "wbr"
        )
    }

    fn decode_entities(s: &str) -> String {
        if !s.contains('&') {
            return s.to_string();
        }
        let mut out = String::with_capacity(s.len());
        let mut rest = s;
        while let Some(i) = rest.find('&') {
            out.push_str(&rest[..i]);
            rest = &rest[i..];
            let Some(end) = rest.find(';') else {
                out.push_str(rest);
                return out;
            };
            let ent = &rest[1..end];
            let ch = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" | "#39" => Some('\''),
                "nbsp" => Some(' '),
                "mdash" => Some('—'),
                "ndash" => Some('–'),
                "bull" => Some('•'),
                "rarr" => Some('→'),
                "larr" => Some('←'),
                _ => ent
                    .strip_prefix("#x")
                    .or_else(|| ent.strip_prefix("#X"))
                    .and_then(|h| u32::from_str_radix(h, 16).ok())
                    .or_else(|| ent.strip_prefix('#').and_then(|d| d.parse().ok()))
                    .and_then(char::from_u32),
            };
            if let Some(c) = ch {
                out.push(c);
                rest = &rest[end + 1..];
            } else {
                out.push('&');
                rest = &rest[1..];
            }
        }
        out.push_str(rest);
        out
    }

    fn parse_html(src: &str) -> Result<(Vec<DomNode>, Vec<usize>, String), String> {
        let mut nodes: Vec<DomNode> = Vec::new();
        let mut roots: Vec<usize> = Vec::new();
        let mut stack: Vec<(String, usize)> = Vec::new();
        let mut style_blocks = String::new();

        let bytes = src.as_bytes();
        let mut i = 0;

        let push_child = |nodes: &mut Vec<DomNode>,
                          roots: &mut Vec<usize>,
                          stack: &[(String, usize)],
                          idx: usize| {
            if let Some((_, parent)) = stack.last() {
                if let DomKind::Element { children, .. } = &mut nodes[*parent].kind {
                    children.push(idx);
                }
            } else {
                roots.push(idx);
            }
        };

        while i < bytes.len() {
            if bytes[i] == b'<' {
                // HTML comment <!-- ... -->
                if src[i..].starts_with("<!--") {
                    if let Some(end) = src[i + 4..].find("-->") {
                        i += 4 + end + 3;
                        continue;
                    } else {
                        break;
                    }
                }
                // DOCTYPE / XML declaration
                if src[i..].starts_with("<!") || src[i..].starts_with("<?") {
                    if let Some(end) = src[i..].find('>') {
                        i += end + 1;
                        continue;
                    } else {
                        break;
                    }
                }
                // Closing tag </tag>
                if src[i..].starts_with("</") {
                    let start = i + 2;
                    let end = src[start..]
                        .find('>')
                        .map(|o| start + o)
                        .unwrap_or(src.len());
                    let tag = src[start..end].trim().to_ascii_lowercase();
                    if let Some(pos) = stack.iter().rposition(|(t, _)| t == &tag) {
                        stack.truncate(pos);
                    }
                    i = (end + 1).min(bytes.len());
                    continue;
                }
                // Opening tag
                i += 1;
                while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                let tag_start = i;
                while i < bytes.len()
                    && !bytes[i].is_ascii_whitespace()
                    && bytes[i] != b'>'
                    && bytes[i] != b'/'
                {
                    i += 1;
                }
                let tag = src[tag_start..i].to_ascii_lowercase();
                if tag.is_empty() {
                    continue;
                }
                let mut attrs = Vec::new();
                let mut self_closing = false;
                while i < bytes.len() {
                    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                        i += 1;
                    }
                    if i >= bytes.len() {
                        break;
                    }
                    if bytes[i] == b'/' {
                        self_closing = true;
                        i += 1;
                        if i < bytes.len() && bytes[i] == b'>' {
                            i += 1;
                        }
                        break;
                    }
                    if bytes[i] == b'>' {
                        i += 1;
                        break;
                    }
                    let k_start = i;
                    while i < bytes.len()
                        && !bytes[i].is_ascii_whitespace()
                        && bytes[i] != b'='
                        && bytes[i] != b'>'
                        && bytes[i] != b'/'
                    {
                        i += 1;
                    }
                    let key = src[k_start..i].to_ascii_lowercase();
                    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                        i += 1;
                    }
                    let val = if i < bytes.len() && bytes[i] == b'=' {
                        i += 1;
                        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                            i += 1;
                        }
                        if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                            let q = bytes[i];
                            i += 1;
                            let v_start = i;
                            while i < bytes.len() && bytes[i] != q {
                                i += 1;
                            }
                            let v = decode_entities(&src[v_start..i]);
                            if i < bytes.len() {
                                i += 1;
                            }
                            v
                        } else {
                            let v_start = i;
                            while i < bytes.len()
                                && !bytes[i].is_ascii_whitespace()
                                && bytes[i] != b'>'
                            {
                                i += 1;
                            }
                            decode_entities(&src[v_start..i])
                        }
                    } else {
                        String::new()
                    };
                    if !key.is_empty() {
                        attrs.push((key, val));
                    }
                }

                // Special raw-text handling for <style> and <script>
                if tag == "style" || tag == "script" {
                    let close = format!("</{tag}>");
                    let rest_lower = src[i..].to_ascii_lowercase();
                    let end = rest_lower.find(&close).unwrap_or(src.len() - i);
                    if tag == "style" {
                        style_blocks.push_str(&src[i..i + end]);
                        style_blocks.push('\n');
                    }
                    i = (i + end + close.len()).min(bytes.len());
                    continue;
                }

                let idx = nodes.len();
                nodes.push(DomNode {
                    kind: DomKind::Element {
                        tag: tag.clone(),
                        attrs,
                        children: Vec::new(),
                    },
                });
                push_child(&mut nodes, &mut roots, &stack, idx);
                if !self_closing && !is_void_tag(&tag) {
                    stack.push((tag, idx));
                }
            } else {
                let start = i;
                while i < bytes.len() && bytes[i] != b'<' {
                    i += 1;
                }
                let raw = &src[start..i];
                let collapsed = collapse_ws(&decode_entities(raw));
                if !collapsed.is_empty() {
                    let idx = nodes.len();
                    nodes.push(DomNode {
                        kind: DomKind::Text(collapsed),
                    });
                    push_child(&mut nodes, &mut roots, &stack, idx);
                }
            }
        }

        if roots.is_empty() {
            return Err("HTML markup contained no elements".into());
        }
        Ok((nodes, roots, style_blocks))
    }

    fn collapse_ws(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        let mut prev_ws = false;
        for c in s.chars() {
            if c.is_whitespace() {
                if !prev_ws && !out.is_empty() {
                    out.push(' ');
                    prev_ws = true;
                }
            } else {
                out.push(c);
                prev_ws = false;
            }
        }
        if out.ends_with(' ') {
            out.pop();
        }
        out
    }

    // =========================================================================
    // 2. CSS parser & cascade (rules, selectors, inline styles, computed props)
    // =========================================================================

    #[derive(Debug, Clone)]
    struct CssRule {
        selector: String,
        specificity: (u32, u32, u32),
        decls: Vec<(String, String)>,
    }

    fn strip_css_comments(css: &str) -> String {
        let mut out = String::with_capacity(css.len());
        let mut rest = css;
        while let Some(i) = rest.find("/*") {
            out.push_str(&rest[..i]);
            if let Some(end) = rest[i + 2..].find("*/") {
                rest = &rest[i + 2 + end + 2..];
            } else {
                return out;
            }
        }
        out.push_str(rest);
        out
    }

    fn parse_decls(body: &str) -> Vec<(String, String)> {
        let mut out = Vec::new();
        for part in body.split(';') {
            let part = part.trim();
            if part.is_empty() {
                continue;
            }
            if let Some((k, v)) = part.split_once(':') {
                let k = k.trim().to_ascii_lowercase();
                let v = v.trim().trim_end_matches("!important").trim().to_string();
                if !k.is_empty() && !v.is_empty() {
                    out.push((k, v));
                }
            }
        }
        out
    }

    fn parse_stylesheet(css: &str) -> Vec<CssRule> {
        let clean = strip_css_comments(css);
        let mut rules = Vec::new();
        let mut rest = clean.as_str();
        while let Some(open) = rest.find('{') {
            let sel_group = rest[..open].trim();
            rest = &rest[open + 1..];
            let Some(close) = rest.find('}') else { break };
            let body = &rest[..close];
            rest = &rest[close + 1..];
            if sel_group.starts_with('@') {
                continue;
            }
            let decls = parse_decls(body);
            if decls.is_empty() {
                continue;
            }
            for sel in sel_group.split(',') {
                let sel = sel.trim();
                if sel.is_empty() {
                    continue;
                }
                rules.push(CssRule {
                    selector: sel.to_string(),
                    specificity: selector_specificity(sel),
                    decls: decls.clone(),
                });
            }
        }
        rules
    }

    fn selector_specificity(sel: &str) -> (u32, u32, u32) {
        let mut ids = 0;
        let mut classes = 0;
        let mut tags = 0;
        for part in sel.split_whitespace() {
            if part == ">" || part == "+" || part == "~" || part == "*" {
                continue;
            }
            let mut cur = part;
            if let Some(first) = cur.chars().next() {
                if first != '#' && first != '.' {
                    tags += 1;
                }
            }
            while let Some(idx) = cur.find(['#', '.']) {
                if cur.as_bytes()[idx] == b'#' {
                    ids += 1;
                } else {
                    classes += 1;
                }
                cur = &cur[idx + 1..];
            }
        }
        (ids, classes, tags)
    }

    fn matches_simple(dom: &[DomNode], idx: usize, simple: &str) -> bool {
        let DomKind::Element { tag, .. } = &dom[idx].kind else {
            return false;
        };
        if simple == "*" {
            return true;
        }
        let id_attr = dom[idx].attr("id");
        let classes: Vec<&str> = dom[idx]
            .attr("class")
            .map(|c| c.split_whitespace().collect())
            .unwrap_or_default();

        // Split compound selector like `button.primary#cta`
        let mut i = 0;
        let bytes = simple.as_bytes();
        while i < bytes.len() {
            let prefix = if bytes[i] == b'#' || bytes[i] == b'.' {
                let p = bytes[i];
                i += 1;
                p
            } else {
                0
            };
            let start = i;
            while i < bytes.len() && bytes[i] != b'#' && bytes[i] != b'.' && bytes[i] != b':' {
                i += 1;
            }
            let tok = &simple[start..i];
            match prefix {
                b'#' => {
                    if id_attr != Some(tok) {
                        return false;
                    }
                }
                b'.' => {
                    if !classes.contains(&tok) {
                        return false;
                    }
                }
                _ => {
                    if !tok.is_empty() && !tag.eq_ignore_ascii_case(tok) {
                        return false;
                    }
                }
            }
            // Skip pseudo-classes if any
            if i < bytes.len() && bytes[i] == b':' {
                return false;
            }
        }
        true
    }

    fn matches_selector(dom: &[DomNode], ancestors: &[usize], idx: usize, sel: &str) -> bool {
        let tokens: Vec<&str> = sel.split_whitespace().filter(|t| *t != ">").collect();
        let Some((last, rest)) = tokens.split_last() else {
            return false;
        };
        if !matches_simple(dom, idx, last) {
            return false;
        }
        if rest.is_empty() {
            return true;
        }
        let mut anc_pos = ancestors.len();
        for &tok in rest.iter().rev() {
            let mut found = false;
            while anc_pos > 0 {
                anc_pos -= 1;
                if matches_simple(dom, ancestors[anc_pos], tok) {
                    found = true;
                    break;
                }
            }
            if !found {
                return false;
            }
        }
        true
    }

    #[derive(Debug, Clone)]
    struct ComputedStyle {
        layout: Style,
        // Visual
        bg_color: Option<Color>,
        bg_gradient: Option<String>,
        border_color: Option<Color>,
        border_width_px: f32,
        border_radius_px: f32,
        opacity: f32,
        // Typography (inherited)
        color: Color,
        font_size_px: f32,
        font_weight: u16,
        font_family: Option<Font>,
        text_align: TextAlign,
        letter_spacing_em: f32,
        // 3D hints
        data_depth: Option<f32>,
        data_z: f32,
        data_material: Option<String>,
        data_emissive: Option<String>,
        data_emissive_intensity: Option<f32>,
        data_text_depth: f32,
    }

    impl ComputedStyle {
        fn root_default() -> Self {
            Self {
                layout: Style {
                    display: Display::Block,
                    ..Style::DEFAULT
                },
                bg_color: None,
                bg_gradient: None,
                border_color: None,
                border_width_px: 0.0,
                border_radius_px: 0.0,
                opacity: 1.0,
                color: Color::from_hex("#f8fafc").unwrap_or(Color::WHITE),
                font_size_px: 16.0,
                font_weight: 400,
                font_family: None,
                text_align: TextAlign::Left,
                letter_spacing_em: 0.0,
                data_depth: None,
                data_z: 0.0,
                data_material: None,
                data_emissive: None,
                data_emissive_intensity: None,
                data_text_depth: 0.0,
            }
        }

        fn inherit_from(parent: &Self, tag: &str) -> Self {
            let mut s = Self {
                layout: Style {
                    display: Display::Block,
                    ..Style::DEFAULT
                },
                bg_color: None,
                bg_gradient: None,
                border_color: None,
                border_width_px: 0.0,
                border_radius_px: 0.0,
                opacity: parent.opacity,
                color: parent.color,
                font_size_px: parent.font_size_px,
                font_weight: parent.font_weight,
                font_family: parent.font_family,
                text_align: parent.text_align,
                letter_spacing_em: parent.letter_spacing_em,
                data_depth: None,
                data_z: 0.0,
                data_material: None,
                data_emissive: None,
                data_emissive_intensity: None,
                data_text_depth: parent.data_text_depth,
            };
            // Sensible HTML tag defaults
            match tag {
                "h1" => {
                    s.font_size_px = 36.0;
                    s.font_weight = 700;
                }
                "h2" => {
                    s.font_size_px = 28.0;
                    s.font_weight = 700;
                }
                "h3" => {
                    s.font_size_px = 22.0;
                    s.font_weight = 600;
                }
                "h4" => {
                    s.font_size_px = 18.0;
                    s.font_weight = 600;
                }
                "strong" | "b" => {
                    s.font_weight = 700;
                }
                "code" | "pre" => {
                    s.font_family = Some(Font::JetbrainsMono);
                }
                "button" => {
                    s.layout.display = Display::Flex;
                    s.layout.align_items = AlignItems::CENTER;
                    s.layout.justify_content = JustifyContent::CENTER;
                    s.text_align = TextAlign::Center;
                    s.font_weight = 600;
                }
                "hr" => {
                    s.layout.size.height = Dimension::length(1.0);
                    s.layout.size.width = Dimension::percent(1.0);
                    s.bg_color = Some(Color::from_hex("#334155").unwrap_or(Color::WHITE));
                }
                _ => {}
            }
            s
        }

        fn resolved_font(&self) -> Font {
            if let Some(f) = self.font_family {
                return f;
            }
            if self.font_weight >= 600 {
                Font::InterBold
            } else {
                Font::Inter
            }
        }
    }

    fn parse_px(v: &str) -> Option<f32> {
        let v = v.trim();
        if v == "0" {
            return Some(0.0);
        }
        if let Some(n) = v.strip_suffix("px") {
            return n.trim().parse().ok();
        }
        if let Some(n) = v.strip_suffix("rem") {
            return n.trim().parse::<f32>().ok().map(|x| x * 16.0);
        }
        if let Some(n) = v.strip_suffix("em") {
            return n.trim().parse::<f32>().ok().map(|x| x * 16.0);
        }
        v.parse().ok()
    }

    fn parse_dim(v: &str) -> Option<Dimension> {
        let v = v.trim();
        if v == "auto" {
            return Some(Dimension::auto());
        }
        if let Some(p) = v.strip_suffix('%') {
            return p
                .trim()
                .parse::<f32>()
                .ok()
                .map(|x| Dimension::percent(x / 100.0));
        }
        parse_px(v).map(Dimension::length)
    }

    fn parse_lp(v: &str) -> Option<LengthPercentage> {
        let v = v.trim();
        if let Some(p) = v.strip_suffix('%') {
            return p
                .trim()
                .parse::<f32>()
                .ok()
                .map(|x| LengthPercentage::percent(x / 100.0));
        }
        parse_px(v).map(LengthPercentage::length)
    }

    fn parse_lpa(v: &str) -> Option<LengthPercentageAuto> {
        let v = v.trim();
        if v == "auto" {
            return Some(LengthPercentageAuto::auto());
        }
        if let Some(p) = v.strip_suffix('%') {
            return p
                .trim()
                .parse::<f32>()
                .ok()
                .map(|x| LengthPercentageAuto::percent(x / 100.0));
        }
        parse_px(v).map(LengthPercentageAuto::length)
    }

    fn parse_rect_lp(v: &str) -> Option<Rect<LengthPercentage>> {
        let parts: Vec<LengthPercentage> = v.split_whitespace().filter_map(parse_lp).collect();
        match parts.as_slice() {
            [a] => Some(Rect {
                top: *a,
                right: *a,
                bottom: *a,
                left: *a,
            }),
            [tb, lr] => Some(Rect {
                top: *tb,
                right: *lr,
                bottom: *tb,
                left: *lr,
            }),
            [t, lr, b] => Some(Rect {
                top: *t,
                right: *lr,
                bottom: *b,
                left: *lr,
            }),
            [t, r, b, l] => Some(Rect {
                top: *t,
                right: *r,
                bottom: *b,
                left: *l,
            }),
            _ => None,
        }
    }

    fn parse_rect_lpa(v: &str) -> Option<Rect<LengthPercentageAuto>> {
        let parts: Vec<LengthPercentageAuto> = v.split_whitespace().filter_map(parse_lpa).collect();
        match parts.as_slice() {
            [a] => Some(Rect {
                top: *a,
                right: *a,
                bottom: *a,
                left: *a,
            }),
            [tb, lr] => Some(Rect {
                top: *tb,
                right: *lr,
                bottom: *tb,
                left: *lr,
            }),
            [t, lr, b] => Some(Rect {
                top: *t,
                right: *lr,
                bottom: *b,
                left: *lr,
            }),
            [t, r, b, l] => Some(Rect {
                top: *t,
                right: *r,
                bottom: *b,
                left: *l,
            }),
            _ => None,
        }
    }

    fn parse_grid_tracks(v: &str) -> Vec<TrackSizingFunction> {
        let v = v.trim();
        let mut out = Vec::new();
        // Handle repeat(N, track)
        if let Some(inner) = v.strip_prefix("repeat(").and_then(|s| s.strip_suffix(')')) {
            if let Some((count_str, track_str)) = inner.split_once(',') {
                if let Ok(n) = count_str.trim().parse::<usize>() {
                    let sub = parse_grid_tracks(track_str);
                    for _ in 0..n.min(24) {
                        out.extend(sub.iter().cloned());
                    }
                    return out;
                }
            }
        }
        for tok in v.split_whitespace() {
            if let Some(fr_s) = tok.strip_suffix("fr") {
                if let Ok(f) = fr_s.parse::<f32>() {
                    out.push(fr(f));
                    continue;
                }
            }
            if tok == "auto" {
                out.push(auto());
                continue;
            }
            if let Some(p) = tok.strip_suffix('%') {
                if let Ok(f) = p.parse::<f32>() {
                    out.push(percent(f / 100.0));
                    continue;
                }
            }
            if let Some(px) = parse_px(tok) {
                out.push(length(px));
            }
        }
        out
    }

    fn parse_css_color(v: &str) -> Option<Color> {
        let v = v.trim();
        if v.eq_ignore_ascii_case("transparent") || v.eq_ignore_ascii_case("none") {
            return None;
        }
        if v.starts_with('#') {
            return Color::from_hex(v).ok();
        }
        // rgb(r, g, b) / rgba(r, g, b, a)
        if let Some(inner) = v
            .strip_prefix("rgba(")
            .or_else(|| v.strip_prefix("rgb("))
            .and_then(|s| s.strip_suffix(')'))
        {
            let parts: Vec<&str> = inner
                .split(|c: char| c == ',' || c == '/' || c.is_whitespace())
                .filter(|s| !s.is_empty())
                .collect();
            if parts.len() >= 3 {
                let r: u8 = parts[0].parse::<f32>().ok()?.clamp(0.0, 255.0) as u8;
                let g: u8 = parts[1].parse::<f32>().ok()?.clamp(0.0, 255.0) as u8;
                let b: u8 = parts[2].parse::<f32>().ok()?.clamp(0.0, 255.0) as u8;
                let a: u8 = if parts.len() >= 4 {
                    (parts[3].parse::<f32>().ok()?.clamp(0.0, 1.0) * 255.0).round() as u8
                } else {
                    255
                };
                return Color::from_hex(&format!("#{r:02x}{g:02x}{b:02x}{a:02x}")).ok();
            }
        }
        let hex = match v.to_ascii_lowercase().as_str() {
            "white" => "#ffffff",
            "black" => "#000000",
            "red" => "#ef4444",
            "green" => "#22c55e",
            "blue" => "#3b82f6",
            "yellow" => "#eab308",
            "cyan" | "aqua" => "#06b6d4",
            "magenta" | "fuchsia" => "#d946ef",
            "orange" => "#f97316",
            "purple" => "#a855f7",
            "pink" => "#ec4899",
            "gray" | "grey" => "#6b7280",
            "silver" => "#cbd5e1",
            "gold" => "#f59e0b",
            "navy" => "#1e3a8a",
            "teal" => "#14b8a6",
            _ => return None,
        };
        Color::from_hex(hex).ok()
    }

    fn parse_font_family(v: &str) -> Option<Font> {
        let lower = v.to_ascii_lowercase();
        if lower.contains("mono") || lower.contains("jetbrains") || lower.contains("code") {
            Some(Font::JetbrainsMono)
        } else if lower.contains("space") || lower.contains("grotesk") {
            Some(Font::SpaceGrotesk)
        } else if lower.contains("playfair") || lower.contains("serif") {
            Some(Font::PlayfairDisplay)
        } else if lower.contains("display") || lower.contains("black") {
            Some(Font::DisplayBlack)
        } else if lower.contains("inter") || lower.contains("sans") {
            Some(Font::Inter)
        } else {
            None
        }
    }

    fn apply_decl(style: &mut ComputedStyle, key: &str, val: &str) {
        match key {
            "display" => match val.to_ascii_lowercase().as_str() {
                "flex" | "inline-flex" => style.layout.display = Display::Flex,
                "grid" | "inline-grid" => style.layout.display = Display::Grid,
                "block" | "inline-block" | "inline" => style.layout.display = Display::Block,
                "none" => style.layout.display = Display::None,
                _ => {}
            },
            "flex-direction" => match val.to_ascii_lowercase().as_str() {
                "row" => style.layout.flex_direction = FlexDirection::Row,
                "column" => style.layout.flex_direction = FlexDirection::Column,
                "row-reverse" => style.layout.flex_direction = FlexDirection::RowReverse,
                "column-reverse" => style.layout.flex_direction = FlexDirection::ColumnReverse,
                _ => {}
            },
            "flex-wrap" => match val.to_ascii_lowercase().as_str() {
                "wrap" => style.layout.flex_wrap = FlexWrap::Wrap,
                "nowrap" => style.layout.flex_wrap = FlexWrap::NoWrap,
                "wrap-reverse" => style.layout.flex_wrap = FlexWrap::WrapReverse,
                _ => {}
            },
            "justify-content" => {
                style.layout.justify_content = match val.to_ascii_lowercase().as_str() {
                    "flex-start" | "start" | "left" => JustifyContent::FLEX_START,
                    "flex-end" | "end" | "right" => JustifyContent::FLEX_END,
                    "center" => JustifyContent::CENTER,
                    "space-between" => JustifyContent::SPACE_BETWEEN,
                    "space-around" => JustifyContent::SPACE_AROUND,
                    "space-evenly" => JustifyContent::SPACE_EVENLY,
                    _ => JustifyContent::NORMAL,
                };
            }
            "align-items" => {
                style.layout.align_items = match val.to_ascii_lowercase().as_str() {
                    "flex-start" | "start" => AlignItems::FLEX_START,
                    "flex-end" | "end" => AlignItems::FLEX_END,
                    "center" => AlignItems::CENTER,
                    "stretch" => AlignItems::STRETCH,
                    "baseline" => AlignItems::BASELINE,
                    _ => AlignItems::NORMAL,
                };
            }
            "align-self" => {
                style.layout.align_self = match val.to_ascii_lowercase().as_str() {
                    "flex-start" | "start" => Some(AlignSelf::FLEX_START),
                    "flex-end" | "end" => Some(AlignSelf::FLEX_END),
                    "center" => Some(AlignSelf::CENTER),
                    "stretch" => Some(AlignSelf::STRETCH),
                    "baseline" => Some(AlignSelf::BASELINE),
                    _ => None,
                };
            }
            "flex" => {
                let parts: Vec<&str> = val.split_whitespace().collect();
                if let Some(g) = parts.first().and_then(|s| s.parse::<f32>().ok()) {
                    style.layout.flex_grow = g;
                    style.layout.flex_shrink = 1.0;
                    style.layout.flex_basis = Dimension::length(0.0);
                }
                if let Some(sh) = parts.get(1).and_then(|s| s.parse::<f32>().ok()) {
                    style.layout.flex_shrink = sh;
                }
                if let Some(b) = parts.get(2).and_then(|s| parse_dim(s)) {
                    style.layout.flex_basis = b;
                }
            }
            "flex-grow" => {
                if let Ok(v) = val.parse::<f32>() {
                    style.layout.flex_grow = v;
                }
            }
            "flex-shrink" => {
                if let Ok(v) = val.parse::<f32>() {
                    style.layout.flex_shrink = v;
                }
            }
            "flex-basis" => {
                if let Some(d) = parse_dim(val) {
                    style.layout.flex_basis = d;
                }
            }
            "gap" => {
                let parts: Vec<LengthPercentage> =
                    val.split_whitespace().filter_map(parse_lp).collect();
                match parts.as_slice() {
                    [a] => {
                        style.layout.gap = Size {
                            width: *a,
                            height: *a,
                        }
                    }
                    [r, c] => {
                        style.layout.gap = Size {
                            width: *c,
                            height: *r,
                        }
                    }
                    _ => {}
                }
            }
            "row-gap" => {
                if let Some(lp) = parse_lp(val) {
                    style.layout.gap.height = lp;
                }
            }
            "column-gap" => {
                if let Some(lp) = parse_lp(val) {
                    style.layout.gap.width = lp;
                }
            }
            "grid-template-columns" => {
                let tracks = parse_grid_tracks(val);
                if !tracks.is_empty() {
                    style.layout.grid_template_columns =
                        tracks.into_iter().map(Into::into).collect();
                }
            }
            "grid-template-rows" => {
                let tracks = parse_grid_tracks(val);
                if !tracks.is_empty() {
                    style.layout.grid_template_rows = tracks.into_iter().map(Into::into).collect();
                }
            }
            "width" => {
                if let Some(d) = parse_dim(val) {
                    style.layout.size.width = d;
                }
            }
            "height" => {
                if let Some(d) = parse_dim(val) {
                    style.layout.size.height = d;
                }
            }
            "min-width" => {
                if let Some(d) = parse_lpa(val) {
                    style.layout.min_size.width = d;
                }
            }
            "min-height" => {
                if let Some(d) = parse_lpa(val) {
                    style.layout.min_size.height = d;
                }
            }
            "max-width" => {
                if let Some(d) = parse_lpa(val) {
                    style.layout.max_size.width = d;
                }
            }
            "max-height" => {
                if let Some(d) = parse_lpa(val) {
                    style.layout.max_size.height = d;
                }
            }
            "padding" => {
                if let Some(r) = parse_rect_lp(val) {
                    style.layout.padding = r;
                }
            }
            "padding-top" => {
                if let Some(v) = parse_lp(val) {
                    style.layout.padding.top = v;
                }
            }
            "padding-right" => {
                if let Some(v) = parse_lp(val) {
                    style.layout.padding.right = v;
                }
            }
            "padding-bottom" => {
                if let Some(v) = parse_lp(val) {
                    style.layout.padding.bottom = v;
                }
            }
            "padding-left" => {
                if let Some(v) = parse_lp(val) {
                    style.layout.padding.left = v;
                }
            }
            "margin" => {
                if let Some(r) = parse_rect_lpa(val) {
                    style.layout.margin = r;
                }
            }
            "margin-top" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.margin.top = v;
                }
            }
            "margin-right" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.margin.right = v;
                }
            }
            "margin-bottom" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.margin.bottom = v;
                }
            }
            "margin-left" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.margin.left = v;
                }
            }
            "position" => match val.to_ascii_lowercase().as_str() {
                "absolute" => style.layout.position = Position::Absolute,
                "relative" | "static" => style.layout.position = Position::Relative,
                _ => {}
            },
            "top" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.inset.top = v;
                }
            }
            "right" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.inset.right = v;
                }
            }
            "bottom" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.inset.bottom = v;
                }
            }
            "left" => {
                if let Some(v) = parse_lpa(val) {
                    style.layout.inset.left = v;
                }
            }
            "background" | "background-color" => {
                let t = val.trim();
                if t.starts_with("linear-gradient(") || t.starts_with("radial-gradient(") {
                    if let Some(Ok(_)) = Gradient::parse(t) {
                        style.bg_gradient = Some(t.to_string());
                        style.bg_color = None;
                    }
                } else if let Some(c) = parse_css_color(t) {
                    style.bg_color = Some(c);
                    style.bg_gradient = None;
                }
            }
            "border-radius" => {
                if let Some(first) = val.split_whitespace().next() {
                    if let Some(px) = parse_px(first) {
                        style.border_radius_px = px.max(0.0);
                    }
                }
            }
            "border" => {
                // e.g. "1px solid #334155"
                for tok in val.split_whitespace() {
                    if let Some(px) = parse_px(tok) {
                        style.border_width_px = px.max(0.0);
                    } else if let Some(c) = parse_css_color(tok) {
                        style.border_color = Some(c);
                    }
                }
                if style.border_width_px > 0.0 {
                    let b = LengthPercentage::length(style.border_width_px);
                    style.layout.border = Rect {
                        top: b,
                        right: b,
                        bottom: b,
                        left: b,
                    };
                }
            }
            "border-color" => {
                if let Some(c) = parse_css_color(val) {
                    style.border_color = Some(c);
                }
            }
            "border-width" => {
                if let Some(px) = parse_px(val) {
                    style.border_width_px = px.max(0.0);
                    let b = LengthPercentage::length(style.border_width_px);
                    style.layout.border = Rect {
                        top: b,
                        right: b,
                        bottom: b,
                        left: b,
                    };
                }
            }
            "color" => {
                if let Some(c) = parse_css_color(val) {
                    style.color = c;
                }
            }
            "font-size" => {
                if let Some(px) = parse_px(val) {
                    style.font_size_px = px.clamp(4.0, 400.0);
                }
            }
            "font-weight" => {
                style.font_weight = match val.to_ascii_lowercase().as_str() {
                    "bold" | "bolder" => 700,
                    "semibold" | "demibold" => 600,
                    "medium" => 500,
                    "normal" => 400,
                    "light" | "lighter" => 300,
                    n => n.parse::<u16>().unwrap_or(style.font_weight),
                };
            }
            "font-family" => {
                if let Some(f) = parse_font_family(val) {
                    style.font_family = Some(f);
                }
            }
            "text-align" => match val.to_ascii_lowercase().as_str() {
                "left" | "start" => style.text_align = TextAlign::Left,
                "center" => style.text_align = TextAlign::Center,
                "right" | "end" => style.text_align = TextAlign::Right,
                _ => {}
            },
            "letter-spacing" => {
                if let Some(em) = val
                    .strip_suffix("em")
                    .and_then(|s| s.trim().parse::<f32>().ok())
                {
                    style.letter_spacing_em = em;
                } else if let Some(px) = parse_px(val) {
                    style.letter_spacing_em = px / style.font_size_px.max(1.0);
                }
            }
            "opacity" => {
                if let Ok(o) = val.parse::<f32>() {
                    style.opacity = o.clamp(0.0, 1.0);
                }
            }
            "transform" => {
                // Support translateZ(0.1) or translateZ(20px)
                if let Some(pos) = val.find("translateZ(") {
                    let rest = &val[pos + 11..];
                    if let Some(end) = rest.find(')') {
                        let arg = rest[..end].trim();
                        if let Some(px) = arg
                            .strip_suffix("px")
                            .and_then(|s| s.trim().parse::<f32>().ok())
                        {
                            // Convert px hint using 0.005 default scale factor
                            style.data_z += px * 0.005;
                        } else if let Ok(wu) = arg.parse::<f32>() {
                            style.data_z += wu;
                        }
                    }
                }
            }
            _ => {}
        }
    }

    fn compute_style(
        dom: &[DomNode],
        ancestors: &[usize],
        idx: usize,
        parent: &ComputedStyle,
        rules: &[CssRule],
    ) -> ComputedStyle {
        let DomKind::Element { tag, .. } = &dom[idx].kind else {
            return parent.clone();
        };
        let mut style = ComputedStyle::inherit_from(parent, tag);

        // Apply matching stylesheet rules sorted by specificity (stable for source order)
        let mut matched: Vec<((u32, u32, u32), usize)> = Vec::new();
        for (ri, rule) in rules.iter().enumerate() {
            if matches_selector(dom, ancestors, idx, &rule.selector) {
                matched.push((rule.specificity, ri));
            }
        }
        matched.sort_by_key(|&(spec, ri)| (spec, ri));
        for (_, ri) in matched {
            for (k, v) in &rules[ri].decls {
                apply_decl(&mut style, k, v);
            }
        }

        // Inline style="" attribute wins over stylesheet rules
        if let Some(inline) = dom[idx].attr("style") {
            for (k, v) in parse_decls(inline) {
                apply_decl(&mut style, &k, &v);
            }
        }

        // 3D data-* attributes
        if let Some(v) = dom[idx]
            .attr("data-depth")
            .and_then(|s| s.trim().parse::<f32>().ok())
        {
            style.data_depth = Some(v.max(0.002));
        }
        if let Some(v) = dom[idx]
            .attr("data-z")
            .and_then(|s| s.trim().parse::<f32>().ok())
        {
            style.data_z += v;
        }
        if let Some(m) = dom[idx].attr("data-material") {
            let m = m.trim();
            if !m.is_empty() {
                style.data_material = Some(m.to_string());
            }
        }
        if let Some(e) = dom[idx].attr("data-emissive") {
            let e = e.trim();
            if !e.is_empty() {
                style.data_emissive = Some(e.to_string());
            }
        }
        if let Some(v) = dom[idx]
            .attr("data-emissive-intensity")
            .and_then(|s| s.trim().parse::<f32>().ok())
        {
            style.data_emissive_intensity = Some(v.max(0.0));
        }
        if let Some(v) = dom[idx]
            .attr("data-text-depth")
            .and_then(|s| s.trim().parse::<f32>().ok())
        {
            style.data_text_depth = v.max(0.0);
        }

        style
    }

    // =========================================================================
    // 3. Taffy layout tree & approximate text measurement
    // =========================================================================

    #[derive(Debug, Clone)]
    struct TextLeafContext {
        content: String,
        font_size_px: f32,
        font: Font,
        letter_spacing_em: f32,
    }

    fn avg_char_ratio(font: Font) -> f32 {
        match font {
            Font::JetbrainsMono => 0.60,
            Font::DisplayBlack => 0.58,
            Font::InterBold => 0.55,
            Font::SpaceGrotesk => 0.54,
            Font::PlayfairDisplay => 0.50,
            Font::Inter => 0.52,
        }
    }

    fn measure_text(
        known: Size<Option<f32>>,
        available: Size<AvailableSpace>,
        ctx: &TextLeafContext,
    ) -> Size<f32> {
        let char_w = ctx.font_size_px * (avg_char_ratio(ctx.font) + ctx.letter_spacing_em.max(0.0));
        let line_h = ctx.font_size_px * 1.28;
        let max_line_chars = ctx
            .content
            .lines()
            .map(|l| l.chars().count())
            .max()
            .unwrap_or(0) as f32;
        let intrinsic_w = (max_line_chars * char_w).max(char_w * 0.5);

        let avail_w = known.width.or(match available.width {
            AvailableSpace::Definite(w) => Some(w),
            AvailableSpace::MaxContent => Some(intrinsic_w),
            AvailableSpace::MinContent => {
                let longest_word = ctx
                    .content
                    .split_whitespace()
                    .map(|w| w.chars().count())
                    .max()
                    .unwrap_or(1) as f32;
                Some(longest_word * char_w)
            }
        });

        let width = match avail_w {
            Some(aw) if aw > 0.0 => intrinsic_w.min(aw),
            _ => intrinsic_w,
        };
        let lines = if width > 0.0 && intrinsic_w > width + 0.5 {
            (intrinsic_w / width).ceil().max(1.0)
        } else {
            ctx.content.lines().count().max(1) as f32
        };
        let height = known.height.unwrap_or(lines * line_h);
        Size { width, height }
    }

    struct BuiltItem {
        dom_idx: usize,
        taffy_node: NodeId,
        style: ComputedStyle,
        text: Option<String>,
        children: Vec<usize>,
    }

    fn build_taffy_subtree(
        dom: &[DomNode],
        idx: usize,
        ancestors: &mut Vec<usize>,
        parent_style: &ComputedStyle,
        rules: &[CssRule],
        tree: &mut TaffyTree<TextLeafContext>,
        items: &mut Vec<BuiltItem>,
    ) -> Option<usize> {
        match &dom[idx].kind {
            DomKind::Text(content) => {
                let ctx = TextLeafContext {
                    content: content.clone(),
                    font_size_px: parent_style.font_size_px,
                    font: parent_style.resolved_font(),
                    letter_spacing_em: parent_style.letter_spacing_em,
                };
                let taffy_node = tree.new_leaf_with_context(Style::DEFAULT, ctx).ok()?;
                let item_idx = items.len();
                items.push(BuiltItem {
                    dom_idx: idx,
                    taffy_node,
                    style: parent_style.clone(),
                    text: Some(content.clone()),
                    children: Vec::new(),
                });
                Some(item_idx)
            }
            DomKind::Element { children, .. } => {
                let style = compute_style(dom, ancestors, idx, parent_style, rules);
                if style.layout.display == Display::None {
                    return None;
                }
                ancestors.push(idx);
                let mut child_items = Vec::new();
                let mut child_taffy = Vec::new();
                for &c in children {
                    if let Some(ci) =
                        build_taffy_subtree(dom, c, ancestors, &style, rules, tree, items)
                    {
                        child_taffy.push(items[ci].taffy_node);
                        child_items.push(ci);
                    }
                }
                ancestors.pop();

                let taffy_node = tree
                    .new_with_children(style.layout.clone(), &child_taffy)
                    .ok()?;
                let item_idx = items.len();
                items.push(BuiltItem {
                    dom_idx: idx,
                    taffy_node,
                    style,
                    text: None,
                    children: child_items,
                });
                Some(item_idx)
            }
        }
    }

    // =========================================================================
    // 4. 3D Node Emission
    // =========================================================================

    struct Emitter<'a> {
        host_id: &'a str,
        html: &'a Html,
        overrides: &'a BTreeMap<String, serde_json::Value>,
        scale: f32,
        origin_x: f32,
        origin_y: f32,
        nodes: Vec<(String, Node)>,
        materials: BTreeMap<String, Material>,
        textures: BTreeMap<String, Texture>,
        mat_cache: HashMap<String, String>,
        used_ids: HashSet<String>,
        anon_counter: usize,
        issues: Vec<(bool, &'static str, String, String)>,
    }

    impl<'a> Emitter<'a> {
        fn next_anon_id(&mut self, suffix: &str) -> String {
            let n = self.anon_counter;
            self.anon_counter += 1;
            format!("{}#_{n}{suffix}", self.host_id)
        }

        #[allow(clippy::too_many_arguments)]
        fn ensure_material(
            &mut self,
            explicit: Option<&str>,
            color: Option<Color>,
            gradient: Option<&str>,
            emissive: Option<&str>,
            emissive_intensity: Option<f32>,
            opacity: f32,
            is_text: bool,
        ) -> String {
            // If user explicitly provided data-material and there's no gradient/emissive override, use it directly.
            if let Some(m) = explicit {
                if gradient.is_none() && emissive.is_none() && (opacity - 1.0).abs() < 0.001 {
                    return m.to_string();
                }
            }
            if is_text && explicit.is_none() && emissive.is_none() {
                let c = color.unwrap_or(Color::WHITE);
                let key = format!("text_{}_{:.2}", c.to_hex(), opacity);
                if let Some(id) = self.mat_cache.get(&key) {
                    return id.clone();
                }
                let id = format!("__html_mat_{}", self.mat_cache.len());
                let mut mat = Material {
                    color: Some(c),
                    roughness: Some(0.45),
                    metalness: Some(0.0),
                    emissive: Some(c),
                    emissive_intensity: Some(0.18),
                    ..Material::default()
                };
                if opacity < 0.999 {
                    mat.opacity = Some(opacity);
                }
                self.materials.insert(id.clone(), mat);
                self.mat_cache.insert(key, id.clone());
                return id;
            }

            let base_hex = color
                .map(|c| c.to_hex())
                .unwrap_or_else(|| "#ffffff".into());
            let key = format!(
                "panel_{}_{}_{}_{}_{:.2}_{:.2}",
                explicit.unwrap_or(""),
                base_hex,
                gradient.unwrap_or(""),
                emissive.unwrap_or(""),
                emissive_intensity.unwrap_or(0.0),
                opacity
            );
            if let Some(id) = self.mat_cache.get(&key) {
                return id.clone();
            }

            let id = format!("__html_mat_{}", self.mat_cache.len());
            let mut mat = Material {
                color: if gradient.is_some() {
                    Some(Color::WHITE)
                } else {
                    color.or(Some(Color::WHITE))
                },
                roughness: Some(0.38),
                metalness: Some(0.06),
                ..Material::default()
            };

            if let Some(grad_src) = gradient {
                let tex_id = format!("__html_tex_{}", self.textures.len());
                self.textures.insert(
                    tex_id.clone(),
                    Texture {
                        src: grad_src.to_string(),
                        size: None,
                    },
                );
                mat.map = Some(TextureMap {
                    texture: tex_id,
                    repeat: [1.0, 1.0],
                    offset: [0.0, 0.0],
                    rotation: 0.0,
                    flipbook: None,
                });
            }

            if let Some(em) = emissive {
                let em_col = if em.eq_ignore_ascii_case("self") {
                    color
                } else {
                    parse_css_color(em)
                };
                if let Some(ec) = em_col {
                    mat.emissive = Some(ec);
                    mat.emissive_intensity = Some(emissive_intensity.unwrap_or(1.0));
                }
            }

            if opacity < 0.999 {
                mat.opacity = Some(opacity);
            }

            self.materials.insert(id.clone(), mat);
            self.mat_cache.insert(key, id.clone());
            id
        }

        fn visible_node(parent: &str) -> Node {
            Node {
                parent: Some(parent.to_string()),
                visible: true,
                opacity: 1.0,
                interactive: true,
                ..Node::default()
            }
        }

        #[allow(clippy::too_many_arguments)]
        fn emit_item(
            &mut self,
            dom: &[DomNode],
            items: &[BuiltItem],
            tree: &TaffyTree<TextLeafContext>,
            item_idx: usize,
            parent_node_id: &str,
            parent_abs_x: f32,
            parent_abs_y: f32,
            parent_front_z: f32,
        ) {
            let item = &items[item_idx];
            let Ok(layout) = tree.layout(item.taffy_node) else {
                return;
            };
            let abs_x = parent_abs_x + layout.location.x;
            let abs_y = parent_abs_y + layout.location.y;
            let w_px = layout.size.width;
            let h_px = layout.size.height;

            // Text leaf -> emit a `Text` node on the front face of the parent container
            if let Some(content) = &item.text {
                if w_px <= 0.1 || h_px <= 0.1 {
                    return;
                }
                let w_world = w_px * self.scale;
                let h_world = h_px * self.scale;
                let cx_px = abs_x + w_px * 0.5;
                let cy_px = abs_y + h_px * 0.5;

                // X position depends on TextAlign (Left=0 is left edge, Center=0 is center, Right=0 is right edge)
                let x_px = match item.style.text_align {
                    TextAlign::Left => abs_x,
                    TextAlign::Center => cx_px,
                    TextAlign::Right => abs_x + w_px,
                };
                let wx = (x_px - self.origin_x) * self.scale;
                let wy = -(cy_px - self.origin_y) * self.scale;
                let wz = parent_front_z + 0.003 + item.style.data_text_depth * 0.5;

                let mat_id = self.ensure_material(
                    item.style.data_material.as_deref(),
                    Some(item.style.color),
                    None,
                    item.style.data_emissive.as_deref(),
                    item.style.data_emissive_intensity,
                    item.style.opacity,
                    true,
                );

                // Cap height in world units (~0.72 of CSS font-size)
                let cap_size = (item.style.font_size_px * self.scale * 0.72).max(0.01);
                let mut node = Self::visible_node(parent_node_id);
                node.text = Some(Text {
                    content: content.clone(),
                    font: item.style.resolved_font(),
                    size: cap_size,
                    depth: item.style.data_text_depth,
                    align: item.style.text_align,
                    letter_spacing: item.style.letter_spacing_em,
                    max_width: (w_world * 1.08).max(cap_size),
                    material: Some(mat_id),
                    animate_in: None,
                    dynamic: None,
                    stroke: None,
                });
                node.transform.position = [wx, wy, wz];
                let id = self.next_anon_id("_txt");
                self.nodes.push((id, node));
                let _ = h_world;
                return;
            }

            // Element node
            let elem_id = dom[item.dom_idx]
                .attr("id")
                .map(str::trim)
                .filter(|s| !s.is_empty());

            let has_bg = item.style.bg_color.is_some() || item.style.bg_gradient.is_some();
            let has_border = item.style.border_width_px > 0.0 && item.style.border_color.is_some();
            let has_surface = (has_bg || has_border || item.style.data_depth.is_some())
                && w_px > 0.5
                && h_px > 0.5;

            let depth = if has_surface {
                item.style.data_depth.unwrap_or(self.html.depth).max(0.002)
            } else {
                0.0
            };

            let step = if has_surface {
                self.html.layer_step
            } else {
                0.0
            };
            let slab_center_z = parent_front_z + step + depth * 0.5 + item.style.data_z;
            let next_front_z = if has_surface {
                slab_center_z + depth * 0.5
            } else {
                parent_front_z + item.style.data_z
            };

            let cx_world = (abs_x + w_px * 0.5 - self.origin_x) * self.scale;
            let cy_world = -(abs_y + h_px * 0.5 - self.origin_y) * self.scale;

            // Determine container node id for children (and wrap named elements in `.rest` like svg.rs)
            let (child_parent_id, local_origin_x, local_origin_y, local_origin_z) =
                if let Some(eid) = elem_id {
                    let full_id = format!("{}#{eid}", self.host_id);
                    if !self.used_ids.insert(eid.to_string()) {
                        self.issues.push((
                            false,
                            "html_duplicate_id",
                            format!("duplicate HTML id `{eid}`"),
                            "use unique `id` attributes for elements you want to animate".into(),
                        ));
                    }
                    let rest_id = format!("{full_id}.rest");
                    let mut rest = Self::visible_node(parent_node_id);
                    rest.transform.position = [cx_world, cy_world, slab_center_z];
                    self.nodes.push((rest_id.clone(), rest));

                    let mut target = Self::visible_node(&rest_id);
                    if let Some(ov) = self.overrides.get(eid) {
                        merge_override(&mut target, ov);
                    }
                    if has_surface {
                        self.attach_panel_mesh(&mut target, item, w_px, h_px, depth);
                    }
                    self.nodes.push((full_id.clone(), target));
                    if has_border && has_bg {
                        self.emit_border_frame(&full_id, item, w_px, h_px, depth, [0.0, 0.0, 0.0]);
                    }
                    (full_id, cx_world, cy_world, slab_center_z)
                } else {
                    if has_surface {
                        let panel_id = self.next_anon_id("");
                        let mut panel = Self::visible_node(parent_node_id);
                        panel.transform.position = [cx_world, cy_world, slab_center_z];
                        self.attach_panel_mesh(&mut panel, item, w_px, h_px, depth);
                        self.nodes.push((panel_id.clone(), panel));
                        if has_border && has_bg {
                            self.emit_border_frame(
                                &panel_id,
                                item,
                                w_px,
                                h_px,
                                depth,
                                [0.0, 0.0, 0.0],
                            );
                        }
                    }
                    (parent_node_id.to_string(), 0.0, 0.0, 0.0)
                };

            // Recurse into children. If we created a `.rest`-rooted named node,
            // shift emitter origin temporarily so children sit in local space of `<host>#<id>`.
            let saved_ox = self.origin_x;
            let saved_oy = self.origin_y;
            if elem_id.is_some() {
                self.origin_x = abs_x + w_px * 0.5;
                self.origin_y = abs_y + h_px * 0.5;
            }
            let child_front_z = if elem_id.is_some() {
                next_front_z - local_origin_z
            } else {
                next_front_z
            };
            let _ = (local_origin_x, local_origin_y);

            for &ci in &item.children {
                self.emit_item(
                    dom,
                    items,
                    tree,
                    ci,
                    &child_parent_id,
                    abs_x,
                    abs_y,
                    child_front_z,
                );
            }

            self.origin_x = saved_ox;
            self.origin_y = saved_oy;
        }

        fn attach_panel_mesh(
            &mut self,
            node: &mut Node,
            item: &BuiltItem,
            w_px: f32,
            h_px: f32,
            depth: f32,
        ) {
            let w = (w_px * self.scale).max(0.002);
            let h = (h_px * self.scale).max(0.002);
            let max_r = (w.min(h).min(depth) * 0.45).max(0.0);
            let r = (item.style.border_radius_px * self.scale).min(max_r);

            let explicit_mat = item
                .style
                .data_material
                .as_deref()
                .or(self.html.material.as_deref());
            let fill_color = item.style.bg_color.or(item.style.border_color);
            let mat_id = self.ensure_material(
                explicit_mat,
                fill_color,
                item.style.bg_gradient.as_deref(),
                item.style.data_emissive.as_deref(),
                item.style.data_emissive_intensity,
                item.style.opacity,
                false,
            );

            let geom = if r > 0.001 {
                Geometry::RoundedBox {
                    size: [w, h, depth],
                    radius: r,
                }
            } else {
                Geometry::Box {
                    size: [w, h, depth],
                }
            };
            node.mesh = Some(Mesh {
                geometry: geom,
                material: Some(mat_id),
                cast_shadows: true,
                receive_shadows: true,
                instances: None,
                skin: None,
                billboard: None,
                wind: false,
            });
        }

        fn emit_border_frame(
            &mut self,
            parent_id: &str,
            item: &BuiltItem,
            w_px: f32,
            h_px: f32,
            depth: f32,
            pos: [f32; 3],
        ) {
            let Some(border_col) = item.style.border_color else {
                return;
            };
            let bw = (item.style.border_width_px * self.scale * 2.0).max(0.004);
            let w = (w_px * self.scale) + bw;
            let h = (h_px * self.scale) + bw;
            let frame_depth = (depth * 0.82).max(0.002);
            let max_r = (w.min(h).min(frame_depth) * 0.45).max(0.0);
            let r = ((item.style.border_radius_px * self.scale) + bw * 0.35).min(max_r);
            let mat_id = self.ensure_material(
                None,
                Some(border_col),
                None,
                None,
                None,
                item.style.opacity,
                false,
            );
            let mut frame = Self::visible_node(parent_id);
            frame.mesh = Some(Mesh {
                geometry: if r > 0.001 {
                    Geometry::RoundedBox {
                        size: [w, h, frame_depth],
                        radius: r,
                    }
                } else {
                    Geometry::Box {
                        size: [w, h, frame_depth],
                    }
                },
                material: Some(mat_id),
                cast_shadows: true,
                receive_shadows: true,
                instances: None,
                skin: None,
                billboard: None,
                wind: false,
            });
            frame.transform.position = [pos[0], pos[1], pos[2] - depth * 0.08];
            let id = self.next_anon_id("_border");
            self.nodes.push((id, frame));
        }
    }

    fn merge_override(dst: &mut Node, ov: &serde_json::Value) {
        let Some(ov_obj) = ov.as_object() else {
            return;
        };
        let Ok(mut base) = serde_json::to_value(&*dst) else {
            return;
        };
        if let Some(base_obj) = base.as_object_mut() {
            for (k, v) in ov_obj {
                if k == "parent" {
                    continue;
                }
                base_obj.insert(k.clone(), v.clone());
            }
            // Same deserializer as scenes and prefabs (no second copy).
            if let Ok(merged) =
                serde_path_to_error::deserialize::<_, Node>(crate::value_de::Objects(&base))
            {
                *dst = merged;
            }
        }
    }

    pub(super) fn expand(
        host_id: &str,
        html: &Html,
        overrides: &BTreeMap<String, serde_json::Value>,
    ) -> ExpandedHtml {
        let mut out = ExpandedHtml {
            nodes: Vec::new(),
            materials: BTreeMap::new(),
            textures: BTreeMap::new(),
            issues: Vec::new(),
        };

        let src = html.src.trim();
        if src.is_empty() || !src.contains('<') {
            out.issues.push((
                true,
                "html_parse",
                format!("`{host_id}` html.src must contain HTML markup (or a file path inlined by the CLI)"),
                "set `html.src` to HTML markup like `<div>Hello</div>`".into(),
            ));
            return out;
        }

        let (dom, roots, style_css) = match parse_html(src) {
            Ok(v) => v,
            Err(e) => {
                out.issues.push((
                    true,
                    "html_parse",
                    format!("failed to parse HTML in `{host_id}`: {e}"),
                    "check that `html.src` contains at least one HTML element".into(),
                ));
                return out;
            }
        };

        let rules = parse_stylesheet(&style_css);
        let mut tree: TaffyTree<TextLeafContext> = TaffyTree::new();
        let mut items: Vec<BuiltItem> = Vec::new();
        let root_style = ComputedStyle::root_default();

        let mut root_items = Vec::new();
        let mut root_taffy_kids = Vec::new();
        let mut ancestors = Vec::new();
        for r in roots {
            if let Some(ci) = build_taffy_subtree(
                &dom,
                r,
                &mut ancestors,
                &root_style,
                &rules,
                &mut tree,
                &mut items,
            ) {
                root_taffy_kids.push(items[ci].taffy_node);
                root_items.push(ci);
            }
        }

        if root_items.is_empty() {
            out.issues.push((
                false,
                "html_empty",
                format!("`{host_id}` HTML produced no visible elements"),
                "add at least one visible element inside `html.src`".into(),
            ));
            return out;
        }

        let vp_w = if html.viewport[0] > 1.0 {
            html.viewport[0]
        } else {
            800.0
        };
        let vp_h = html.viewport[1];

        let root_container_style = Style {
            display: Display::Flex,
            flex_direction: FlexDirection::Column,
            size: Size {
                width: Dimension::length(vp_w),
                height: if vp_h > 1.0 {
                    Dimension::length(vp_h)
                } else {
                    Dimension::auto()
                },
            },
            ..Style::DEFAULT
        };

        let Ok(taffy_root) = tree.new_with_children(root_container_style, &root_taffy_kids) else {
            return out;
        };

        let avail = Size {
            width: AvailableSpace::Definite(vp_w),
            height: if vp_h > 1.0 {
                AvailableSpace::Definite(vp_h)
            } else {
                AvailableSpace::MaxContent
            },
        };

        if let Err(e) =
            tree.compute_layout_with_measure(taffy_root, avail, |inputs, _node_id, ctx, style| {
                compute_leaf_layout(
                    inputs,
                    style,
                    |_, _| 0.0,
                    |known, available| match ctx {
                        Some(t) => measure_text(known, available, t),
                        None => Size::ZERO,
                    },
                )
            })
        {
            out.issues.push((
                true,
                "html_layout",
                format!("layout failed for `{host_id}`: {e:?}"),
                "check CSS width/height/grid values in `html.src`".into(),
            ));
            return out;
        }

        let Ok(root_layout) = tree.layout(taffy_root) else {
            return out;
        };
        let total_w = root_layout.size.width.max(1.0);
        let total_h = root_layout.size.height.max(1.0);

        let world_width = html.width.unwrap_or(total_w * 0.005).max(0.01);
        let scale = world_width / total_w;
        let origin_x = total_w * html.anchor[0];
        let origin_y = total_h * html.anchor[1];

        let mut emitter = Emitter {
            host_id,
            html,
            overrides,
            scale,
            origin_x,
            origin_y,
            nodes: Vec::new(),
            materials: BTreeMap::new(),
            textures: BTreeMap::new(),
            mat_cache: HashMap::new(),
            used_ids: HashSet::new(),
            anon_counter: 0,
            issues: Vec::new(),
        };

        for ci in root_items {
            emitter.emit_item(&dom, &items, &tree, ci, host_id, 0.0, 0.0, 0.0);
        }

        // Report unknown `with` override ids
        for key in overrides.keys() {
            if !emitter.used_ids.contains(key) {
                emitter.issues.push((
                    true,
                    "html_unknown_id",
                    format!(
                        "`{host_id}` `with` references `{key}`, which is not an `id` in its HTML"
                    ),
                    format!(
                        "add `id=\"{key}\"` to an element in `html.src` or remove it from `with`"
                    ),
                ));
            }
        }

        out.nodes = emitter.nodes;
        out.materials = emitter.materials;
        out.textures = emitter.textures;
        out.issues = emitter.issues;
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Node, Scene};

    fn expand_scene(html: Html) -> Scene {
        let mut s = Scene::default();
        let n = Node {
            html: Some(html),
            ..Node::default()
        };
        s.nodes.insert("card".into(), n);
        let ex = crate::prefab::expand(&s);
        assert!(
            ex.issues
                .iter()
                .all(|i| i.severity != crate::Severity::Error),
            "unexpected errors: {:?}",
            ex.issues
        );
        ex.scene.into_owned()
    }

    #[test]
    fn expands_flexbox_card_into_3d_panels_and_text() {
        let s = expand_scene(Html {
            src: r#"
                <style>
                    .card { display: flex; flex-direction: column; gap: 16px; padding: 24px; background: #0f172a; border-radius: 16px; }
                    .row { display: flex; flex-direction: row; gap: 12px; }
                    .btn { padding: 12px 20px; background: #3b82f6; color: #ffffff; border-radius: 8px; font-weight: 700; }
                </style>
                <div id="root" class="card">
                    <h2 id="title">Motion SDK</h2>
                    <div class="row">
                        <button id="cta" data-depth="0.14" data-z="0.08" class="btn">Launch</button>
                        <button id="docs" class="btn">Docs</button>
                    </div>
                </div>
            "#
            .into(),
            width: Some(4.0),
            ..Html::default()
        });

        assert!(s.nodes.contains_key("card#root.rest"));
        assert!(s.nodes.contains_key("card#root"));
        assert!(s.nodes.contains_key("card#cta.rest"));
        assert!(s.nodes.contains_key("card#cta"));
        assert!(s.nodes.contains_key("card#docs"));

        // CTA should have custom depth 0.14 and protrude forward in Z relative to root
        let cta_mesh = s.nodes["card#cta"].mesh.as_ref().expect("cta has mesh");
        match cta_mesh.geometry {
            crate::Geometry::RoundedBox { size, .. } => {
                assert!(
                    (size[2] - 0.14).abs() < 1e-4,
                    "expected depth 0.14, got {}",
                    size[2]
                );
            }
            ref other => panic!("expected RoundedBox, got {other:?}"),
        }

        let cta_rest = &s.nodes["card#cta.rest"];
        let docs_rest = &s.nodes["card#docs.rest"];
        assert!(
            cta_rest.transform.position[2] > docs_rest.transform.position[2] + 0.05,
            "cta with data-z=0.08 should protrude ahead of docs"
        );
        assert!(
            cta_rest.transform.position[0] < docs_rest.transform.position[0],
            "flex-direction: row should place cta to the left of docs"
        );

        // Text nodes should exist
        let texts: Vec<&str> = s
            .nodes
            .values()
            .filter_map(|n| n.text.as_ref().map(|t| t.content.as_str()))
            .collect();
        assert!(texts.contains(&"Motion SDK"), "texts: {texts:?}");
        assert!(texts.contains(&"Launch"), "texts: {texts:?}");
        assert!(texts.contains(&"Docs"), "texts: {texts:?}");
    }

    #[test]
    fn supports_css_grid_and_linear_gradient() {
        let s = expand_scene(Html {
            src: r#"
                <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; padding: 20px; background: linear-gradient(135deg, #0f172a, #1e293b); border-radius: 12px;">
                    <div id="c1" style="height: 80px; background: #22c55e;">One</div>
                    <div id="c2" style="height: 80px; background: #3b82f6;">Two</div>
                    <div id="c3" style="height: 80px; background: #f97316;">Three</div>
                </div>
            "#
            .into(),
            width: Some(6.0),
            ..Html::default()
        });

        let x1 = s.nodes["card#c1.rest"].transform.position[0];
        let x2 = s.nodes["card#c2.rest"].transform.position[0];
        let x3 = s.nodes["card#c3.rest"].transform.position[0];
        assert!(
            x1 < x2 && x2 < x3,
            "grid columns must increase in X: {x1}, {x2}, {x3}"
        );
        assert!(
            s.textures
                .values()
                .any(|t| t.src.starts_with("linear-gradient(")),
            "expected gradient texture in scene.textures"
        );
    }

    #[test]
    fn reports_parse_and_unknown_with_id_errors() {
        let mut s = Scene::default();
        let n = Node {
            html: Some(Html {
                src: "not-html.html".into(),
                ..Html::default()
            }),
            ..Node::default()
        };
        s.nodes.insert("ui".into(), n);
        let ex = crate::prefab::expand(&s);
        assert!(ex.issues.iter().any(|i| i.code == "html_parse"));

        let mut s2 = Scene::default();
        let mut n2 = Node {
            html: Some(Html {
                src: "<div id='ok' style='background:#fff'>Hi</div>".into(),
                ..Html::default()
            }),
            ..Node::default()
        };
        n2.with
            .insert("missing".into(), serde_json::json!({ "opacity": 0.5 }));
        s2.nodes.insert("ui".into(), n2);
        let ex2 = crate::prefab::expand(&s2);
        assert!(ex2.issues.iter().any(|i| i.code == "html_unknown_id"));
    }
}
