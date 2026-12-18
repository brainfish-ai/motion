//! SVG drawings: a node's `svg` is parsed and expanded into plain 2D shape
//! nodes (authoring builds with the `svg` feature: the CLI and native
//! export). Every SVG element with an `id` becomes a node `<node>#<id>`, so
//! tracks, bones and `with` overrides can target `hero#arm-left`; unnamed
//! elements get `<node>#<k>`. A named part's origin is its pivot, and it
//! rests on a `<node>#<id>.rest` node, so its position, rotation and scale
//! tracks move it from where it was drawn.
//!
//! ```json
//! {"svg": {"src": "<svg viewBox='0 0 100 100'><circle id='head' cx='50' cy='40' r='30' fill='#f2c39b'/></svg>",
//!          "width": 4, "bones": {"head": {"pivot": [50, 70]}}}}
//! ```
//!
//! Supported: `path` (every command, arcs included), `rect` (rounded),
//! `circle`, `ellipse`, `line`, `polyline`, `polygon`, `g`, `use`,
//! transforms, `fill`/`stroke` colours (hex, `rgb()`, common names), stroke
//! width, round or square caps and round joins, `fill-rule`, opacity,
//! linear and radial gradients, rectangular `clip-path`s, `<style>` rules
//! with tag, `.class` and `#id` selectors, and `style` attributes. Text,
//! images, masks, filters and patterns are skipped with a warning.
//! `morph` blends a part into other shapes (any outlines, resampled to
//! match) on its `morph` track.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// An SVG drawing expanded into 2D shape nodes (see the module docs).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Svg {
    /// SVG markup (`<svg viewBox="0 0 200 300">...</svg>`), or a file path
    /// relative to the scene (the CLI reads it in).
    pub src: String,
    /// Width in world units of the drawing's viewBox (its height follows
    /// the aspect ratio). Default: 0.01 units per SVG unit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f32>,
    /// The point of the viewBox at the node's origin, as fractions from its
    /// top-left corner (default: the centre).
    #[serde(default = "centre", skip_serializing_if = "is_centre")]
    pub anchor: [f32; 2],
    /// Material for every part (node colours carry the SVG fills). Default:
    /// a generated unlit material, so colours match the SVG exactly.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    /// Rig: SVG ids of parts that move as bones, with the pivot they turn
    /// and scale about and, optionally, the part they hang from.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bones: BTreeMap<String, SvgBone>,
    /// Shape morphs: a part's SVG id -> the ids of the shapes it morphs
    /// into (keep them in `<defs>` so they don't draw). Its `morph` track
    /// blends through them: 1 = the first target, 2 = the second. A group
    /// morphs shape by shape into a group with as many shapes. Outlines are
    /// resampled to match, so any two paths blend.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub morph: BTreeMap<String, Vec<String>>,
}

/// How one SVG part moves (see [`Svg::bones`]).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SvgBone {
    /// Pivot `[x, y]` in the SVG's own units (viewBox coordinates). Default:
    /// a `data-pivot="x y"` attribute on the element (in its own units), or
    /// the centre of its bounding box.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pivot: Option<[f32; 2]>,
    /// SVG id of the part this one hangs from (default: its SVG parent),
    /// e.g. a hand hanging from the forearm.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    /// Bendable limb: joints after the pivot along the part, e.g. elbow
    /// and wrist, in viewBox units. The part's shapes are skinned to the
    /// pivot and these joints, so a `bend` track on the part curls it
    /// smoothly instead of turning it stiffly. Joints become nodes
    /// `<part>.joint1`, `<part>.joint2`, ...
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub joints: Vec<[f32; 2]>,
    /// A point inside the part it hangs from (e.g. in the torso, just
    /// before the shoulder) that stays put with it, so the limb's base
    /// stretches there instead of lifting off when it turns or bends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<[f32; 2]>,
}

fn centre() -> [f32; 2] {
    [0.5, 0.5]
}
fn is_centre(v: &[f32; 2]) -> bool {
    *v == [0.5, 0.5]
}

pub use expand::{expand, Drawing};

mod expand {
    use std::collections::BTreeMap;

    use serde_json::Value;

    use super::{Svg, SvgBone};
    use crate::{Color, Geometry, Material, Mesh, Node, Shape, Texture, TextureMap, Transform};

    type P = [f32; 2];
    /// Affine `[a, b, c, d, e, f]`: x' = a x + c y + e, y' = b x + d y + f.
    type Aff = [f32; 6];
    const ID: Aff = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    const KAPPA: f32 = 0.552_284_8;

    /// What an `svg` node expands to.
    #[derive(Debug, Default)]
    pub struct Drawing {
        /// Generated nodes, ids already prefixed (`hero#arm`).
        pub nodes: Vec<(String, Node)>,
        pub materials: Vec<(String, Material)>,
        pub textures: Vec<(String, Texture)>,
        /// `(error?, code, message, suggested fix)`.
        pub issues: Vec<(bool, &'static str, String, String)>,
        /// Every SVG id in the document (for checking references).
        pub ids: Vec<String>,
        /// Morph sources -> the shape nodes that carry their morph targets
        /// (`morph` tracks on the source are retargeted to these).
        pub morphed: Vec<(String, String)>,
    }

    fn ap(m: &Aff, p: P) -> P {
        [
            m[0] * p[0] + m[2] * p[1] + m[4],
            m[1] * p[0] + m[3] * p[1] + m[5],
        ]
    }
    /// `m` after `n` (apply `n` first).
    fn mul(m: &Aff, n: &Aff) -> Aff {
        [
            m[0] * n[0] + m[2] * n[1],
            m[1] * n[0] + m[3] * n[1],
            m[0] * n[2] + m[2] * n[3],
            m[1] * n[2] + m[3] * n[3],
            m[0] * n[4] + m[2] * n[5] + m[4],
            m[1] * n[4] + m[3] * n[5] + m[5],
        ]
    }
    fn sub(a: P, b: P) -> P {
        [a[0] - b[0], a[1] - b[1]]
    }
    fn len(a: P) -> f32 {
        a[0].hypot(a[1])
    }

    // ------------------------------------------------------------ XML

    #[derive(Default)]
    struct El {
        name: String,
        attrs: Vec<(String, String)>,
        kids: Vec<usize>,
        text: String,
    }

    impl El {
        fn get(&self, k: &str) -> Option<&str> {
            self.attrs
                .iter()
                .find(|(n, _)| n == k)
                .map(|(_, v)| v.as_str())
        }
        fn num(&self, k: &str, default: f32) -> f32 {
            self.get(k).and_then(number).unwrap_or(default)
        }
    }

    fn local(name: &str) -> &str {
        name.rsplit(':').next().unwrap_or(name)
    }

    fn entities(s: &str) -> String {
        if !s.contains('&') {
            return s.to_string();
        }
        let mut out = String::with_capacity(s.len());
        let mut rest = s;
        while let Some(i) = rest.find('&') {
            out.push_str(&rest[..i]);
            rest = &rest[i..];
            let Some(end) = rest.find(';') else { break };
            let ent = &rest[1..end];
            let c = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ => ent
                    .strip_prefix("#x")
                    .map(|h| u32::from_str_radix(h, 16).ok())
                    .unwrap_or_else(|| ent.strip_prefix('#').and_then(|d| d.parse().ok()))
                    .and_then(char::from_u32),
            };
            match c {
                Some(c) => {
                    out.push(c);
                    rest = &rest[end + 1..];
                }
                None => {
                    out.push('&');
                    rest = &rest[1..];
                }
            }
        }
        out.push_str(rest);
        out
    }

    fn skip_past<'a>(s: &'a str, pat: &str) -> Result<&'a str, String> {
        s.find(pat)
            .map(|i| &s[i + pat.len()..])
            .ok_or(format!("unclosed markup: expected `{pat}`"))
    }

    /// A tiny XML reader: elements, attributes, text (for `<style>`).
    /// Element 0 is the document.
    fn xml(s: &str) -> Result<Vec<El>, String> {
        let mut els = vec![El::default()];
        let mut stack = vec![0usize];
        let mut rest = s;
        while let Some(lt) = rest.find('<') {
            let top = *stack.last().unwrap_or(&0);
            els[top].text.push_str(&rest[..lt]);
            rest = &rest[lt..];
            if let Some(r) = rest.strip_prefix("<!--") {
                rest = skip_past(r, "-->")?;
            } else if let Some(r) = rest.strip_prefix("<![CDATA[") {
                let end = r.find("]]>").ok_or("unclosed CDATA")?;
                els[top].text.push_str(&r[..end]);
                rest = &r[end + 3..];
            } else if rest.starts_with("<?") || rest.starts_with("<!") {
                rest = skip_past(rest, ">")?;
            } else if let Some(r) = rest.strip_prefix("</") {
                rest = skip_past(r, ">")?;
                if stack.len() > 1 {
                    stack.pop();
                }
            } else {
                let r = &rest[1..];
                let end = r
                    .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
                    .ok_or("unclosed tag")?;
                let name = local(&r[..end]).to_string();
                let mut r = &r[end..];
                let mut attrs = Vec::new();
                let open = loop {
                    r = r.trim_start();
                    if let Some(x) = r.strip_prefix("/>") {
                        r = x;
                        break false;
                    }
                    if let Some(x) = r.strip_prefix('>') {
                        r = x;
                        break true;
                    }
                    let eq = r
                        .find('=')
                        .ok_or(format!("<{name}>: attribute without a value"))?;
                    let key = local(r[..eq].trim()).to_string();
                    let v = r[eq + 1..].trim_start();
                    let q = v
                        .chars()
                        .next()
                        .filter(|c| *c == '"' || *c == '\'')
                        .ok_or(format!("<{name} {key}=...>: quote attribute values"))?;
                    let close = v[1..].find(q).ok_or("unclosed attribute value")?;
                    attrs.push((key, entities(&v[1..1 + close])));
                    r = &v[close + 2..];
                };
                let idx = els.len();
                els.push(El {
                    name,
                    attrs,
                    ..El::default()
                });
                els[top].kids.push(idx);
                if open {
                    stack.push(idx);
                }
                rest = r;
            }
        }
        Ok(els)
    }

    // ------------------------------------------------------------ numbers

    struct Nums<'a> {
        s: &'a [u8],
        i: usize,
    }

    impl Nums<'_> {
        fn new(s: &str) -> Nums<'_> {
            Nums {
                s: s.as_bytes(),
                i: 0,
            }
        }
        fn skip(&mut self) {
            while self.i < self.s.len()
                && (self.s[self.i].is_ascii_whitespace() || self.s[self.i] == b',')
            {
                self.i += 1;
            }
        }
        fn peek(&mut self) -> Option<u8> {
            self.skip();
            self.s.get(self.i).copied()
        }
        fn num(&mut self) -> Option<f32> {
            self.skip();
            let start = self.i;
            let at = |i: usize| self.s.get(i).copied().unwrap_or(0);
            let mut i = self.i;
            if matches!(at(i), b'+' | b'-') {
                i += 1;
            }
            let mut dot = false;
            while at(i).is_ascii_digit() || (at(i) == b'.' && !dot) {
                dot |= at(i) == b'.';
                i += 1;
            }
            if matches!(at(i), b'e' | b'E')
                && (at(i + 1).is_ascii_digit()
                    || (matches!(at(i + 1), b'+' | b'-') && at(i + 2).is_ascii_digit()))
            {
                i += 2;
                while at(i).is_ascii_digit() {
                    i += 1;
                }
            }
            let v = std::str::from_utf8(&self.s[start..i]).ok()?.parse().ok()?;
            self.i = i;
            Some(v)
        }
        fn flag(&mut self) -> Option<bool> {
            self.skip();
            let c = *self.s.get(self.i)?;
            self.i += 1;
            match c {
                b'0' => Some(false),
                b'1' => Some(true),
                _ => None,
            }
        }
        fn list(s: &str) -> Vec<f32> {
            let mut n = Nums::new(s);
            std::iter::from_fn(|| n.num()).collect()
        }
    }

    /// A length: a number, ignoring a `px` unit.
    fn number(s: &str) -> Option<f32> {
        Nums::new(s.trim()).num()
    }

    fn transform(s: &str) -> Aff {
        let mut m = ID;
        for part in s.split(')') {
            let Some((name, args)) = part.split_once('(') else {
                continue;
            };
            let a = Nums::list(args);
            let g = |i: usize, d: f32| a.get(i).copied().unwrap_or(d);
            let t = match name.trim_matches(|c: char| c.is_whitespace() || c == ',') {
                "matrix" if a.len() == 6 => [a[0], a[1], a[2], a[3], a[4], a[5]],
                "translate" => [1.0, 0.0, 0.0, 1.0, g(0, 0.0), g(1, 0.0)],
                "scale" => [g(0, 1.0), 0.0, 0.0, g(1, g(0, 1.0)), 0.0, 0.0],
                "rotate" => {
                    let (s, c) = g(0, 0.0).to_radians().sin_cos();
                    let (x, y) = (g(1, 0.0), g(2, 0.0));
                    [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]
                }
                "skewX" => [1.0, 0.0, g(0, 0.0).to_radians().tan(), 1.0, 0.0, 0.0],
                "skewY" => [1.0, g(0, 0.0).to_radians().tan(), 0.0, 1.0, 0.0, 0.0],
                _ => ID,
            };
            m = mul(&m, &t);
        }
        m
    }

    // ------------------------------------------------------------ colours

    fn color(s: &str, current: Color) -> Option<Color> {
        let s = s.trim();
        if let Some(h) = s.strip_prefix('#') {
            let full: String = if h.len() == 3 || h.len() == 4 {
                h.chars().flat_map(|c| [c, c]).collect()
            } else {
                h.to_string()
            };
            return Color::from_hex(&format!("#{full}")).ok();
        }
        if let Some(args) = s.strip_prefix("rgba(").or_else(|| s.strip_prefix("rgb(")) {
            let parts: Vec<&str> = args
                .trim_end_matches(')')
                .split(|c: char| c == ',' || c == '/' || c.is_whitespace())
                .filter(|p| !p.is_empty())
                .collect();
            let v = |i: usize, scale: f32| -> Option<f32> {
                let p = parts.get(i)?;
                Some(match p.strip_suffix('%') {
                    Some(p) => p.parse::<f32>().ok()? / 100.0,
                    None => p.parse::<f32>().ok()? / scale,
                })
            };
            return Some(Color {
                r: v(0, 255.0)?,
                g: v(1, 255.0)?,
                b: v(2, 255.0)?,
                a: v(3, 1.0).unwrap_or(1.0),
            });
        }
        let hex: u32 = match s.to_ascii_lowercase().as_str() {
            "currentcolor" => return Some(current),
            "transparent" => return Some(Color { a: 0.0, ..current }),
            "black" => 0x000000,
            "white" => 0xffffff,
            "red" => 0xff0000,
            "green" => 0x008000,
            "lime" => 0x00ff00,
            "blue" => 0x0000ff,
            "yellow" => 0xffff00,
            "cyan" | "aqua" => 0x00ffff,
            "magenta" | "fuchsia" => 0xff00ff,
            "gray" | "grey" => 0x808080,
            "silver" => 0xc0c0c0,
            "maroon" => 0x800000,
            "navy" => 0x000080,
            "olive" => 0x808000,
            "purple" => 0x800080,
            "teal" => 0x008080,
            "orange" => 0xffa500,
            "pink" => 0xffc0cb,
            "brown" => 0xa52a2a,
            "gold" => 0xffd700,
            "beige" => 0xf5f5dc,
            "tan" => 0xd2b48c,
            "salmon" => 0xfa8072,
            "skyblue" => 0x87ceeb,
            "darkgreen" => 0x006400,
            "darkred" => 0x8b0000,
            "darkblue" => 0x00008b,
            "darkgray" | "darkgrey" => 0xa9a9a9,
            "lightgray" | "lightgrey" => 0xd3d3d3,
            "indigo" => 0x4b0082,
            "violet" => 0xee82ee,
            "crimson" => 0xdc143c,
            "coral" => 0xff7f50,
            "khaki" => 0xf0e68c,
            "chocolate" => 0xd2691e,
            "sienna" => 0xa0522d,
            "ivory" => 0xfffff0,
            "wheat" => 0xf5deb3,
            "peru" => 0xcd853f,
            _ => return None,
        };
        Some(Color::from_rgb8(
            (hex >> 16) as u8,
            (hex >> 8) as u8,
            hex as u8,
        ))
    }

    // ------------------------------------------------------------ styles

    #[derive(Clone, Debug, PartialEq)]
    enum Paint {
        None,
        Color(Color),
        Url(String),
    }

    /// Inherited presentation properties.
    #[derive(Clone)]
    struct Style {
        fill: Paint,
        stroke: Paint,
        width: f32,
        fill_op: f32,
        stroke_op: f32,
        evenodd: bool,
        round: bool,
        square: bool,
        color: Color,
        /// `mix-blend-mode` adds light (`screen`, `plus-lighter`, `lighten`, `color-dodge`).
        add: bool,
    }

    struct Rule {
        sel: String,
        spec: u8,
        decls: Vec<(String, String)>,
    }

    fn decls(s: &str) -> Vec<(String, String)> {
        s.split(';')
            .filter_map(|d| d.split_once(':'))
            .map(|(k, v)| {
                (
                    k.trim().to_ascii_lowercase(),
                    v.replace("!important", "").trim().to_string(),
                )
            })
            .collect()
    }

    fn css(text: &str) -> Vec<Rule> {
        let mut clean = String::new();
        let mut rest = text;
        while let Some(i) = rest.find("/*") {
            clean.push_str(&rest[..i]);
            rest = rest[i..].find("*/").map_or("", |j| &rest[i + j + 2..]);
        }
        clean.push_str(rest);
        let mut rules = Vec::new();
        for block in clean.split('}') {
            let Some((sels, body)) = block.split_once('{') else {
                continue;
            };
            let d = decls(body);
            for sel in sels.split(',').map(str::trim) {
                if sel.is_empty()
                    || sel.contains(|c: char| c.is_whitespace() || ">:+~[".contains(c))
                {
                    continue;
                }
                let spec = if sel.contains('#') {
                    3
                } else if sel.contains('.') {
                    2
                } else {
                    1
                };
                rules.push(Rule {
                    sel: sel.to_string(),
                    spec,
                    decls: d.clone(),
                });
            }
        }
        for i in 1..rules.len() {
            let mut j = i;
            while j > 0 && rules[j - 1].spec > rules[j].spec {
                rules.swap(j - 1, j);
                j -= 1;
            }
        }
        rules
    }

    fn matches(sel: &str, el: &El) -> bool {
        if sel == "*" {
            return true;
        }
        let (tag, rest) = match sel.find(['.', '#']) {
            Some(i) => (&sel[..i], &sel[i..]),
            None => (sel, ""),
        };
        if !tag.is_empty() && tag != el.name {
            return false;
        }
        if let Some(id) = rest.strip_prefix('#') {
            return el.get("id") == Some(id);
        }
        rest.split('.').filter(|c| !c.is_empty()).all(|c| {
            el.get("class")
                .is_some_and(|cl| cl.split_whitespace().any(|x| x == c))
        })
    }

    // ------------------------------------------------------------ geometry

    #[derive(Clone, Debug)]
    struct Sub {
        pts: Vec<P>,
        closed: bool,
    }

    /// Builds flattened subpaths in world units from local drawing commands.
    struct Pen {
        m: Aff,
        tol: f32,
        subs: Vec<Sub>,
        cur: P,
        start: P,
    }

    impl Pen {
        fn new(m: Aff, tol: f32) -> Pen {
            Pen {
                m,
                tol,
                subs: Vec::new(),
                cur: [0.0; 2],
                start: [0.0; 2],
            }
        }
        fn open(&mut self) -> &mut Sub {
            if self.subs.last().is_none_or(|s| s.closed) {
                let p = ap(&self.m, self.cur);
                self.subs.push(Sub {
                    pts: vec![p],
                    closed: false,
                });
                self.start = self.cur;
            }
            let last = self.subs.len() - 1;
            &mut self.subs[last]
        }
        fn move_to(&mut self, p: P) {
            if self.subs.last().is_some_and(|s| s.pts.len() < 2) {
                self.subs.pop();
            }
            self.cur = p;
            self.start = p;
            self.subs.push(Sub {
                pts: vec![ap(&self.m, p)],
                closed: false,
            });
        }
        fn line_to(&mut self, p: P) {
            let q = ap(&self.m, p);
            self.open().pts.push(q);
            self.cur = p;
        }
        fn cubic_to(&mut self, c1: P, c2: P, p: P) {
            let (m, tol) = (self.m, self.tol);
            let w = [ap(&m, self.cur), ap(&m, c1), ap(&m, c2), ap(&m, p)];
            let dd = |a: P, b: P, c: P| len([a[0] - 2.0 * b[0] + c[0], a[1] - 2.0 * b[1] + c[1]]);
            let d = dd(w[0], w[1], w[2]).max(dd(w[1], w[2], w[3]));
            let n = ((0.75 * d / tol).sqrt().ceil() as usize).clamp(1, 64);
            let sub = self.open();
            for k in 1..=n {
                let t = k as f32 / n as f32;
                let u = 1.0 - t;
                let (a, b, c, e) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                sub.pts.push([
                    a * w[0][0] + b * w[1][0] + c * w[2][0] + e * w[3][0],
                    a * w[0][1] + b * w[1][1] + c * w[2][1] + e * w[3][1],
                ]);
            }
            self.cur = p;
        }
        fn quad_to(&mut self, c: P, p: P) {
            let q = self.cur;
            let k = 2.0 / 3.0;
            let c1 = [q[0] + k * (c[0] - q[0]), q[1] + k * (c[1] - q[1])];
            let c2 = [p[0] + k * (c[0] - p[0]), p[1] + k * (c[1] - p[1])];
            self.cubic_to(c1, c2, p);
        }
        /// SVG elliptical arc (endpoint form) as cubics.
        fn arc_to(&mut self, r: P, rot: f32, large: bool, sweep: bool, p: P) {
            let p0 = self.cur;
            let (mut rx, mut ry) = (r[0].abs(), r[1].abs());
            if rx < 1e-6 || ry < 1e-6 || len(sub(p, p0)) < 1e-6 {
                return self.line_to(p);
            }
            let (s, c) = rot.to_radians().sin_cos();
            let (dx, dy) = ((p0[0] - p[0]) * 0.5, (p0[1] - p[1]) * 0.5);
            let (x1, y1) = (c * dx + s * dy, -s * dx + c * dy);
            let l = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
            if l > 1.0 {
                rx *= l.sqrt();
                ry *= l.sqrt();
            }
            let num = (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1).max(0.0);
            let den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
            let mut k = (num / den.max(1e-12)).sqrt();
            if large == sweep {
                k = -k;
            }
            let (cx1, cy1) = (k * rx * y1 / ry, -k * ry * x1 / rx);
            let cx = c * cx1 - s * cy1 + (p0[0] + p[0]) * 0.5;
            let cy = s * cx1 + c * cy1 + (p0[1] + p[1]) * 0.5;
            let t1 = ((y1 - cy1) / ry).atan2((x1 - cx1) / rx);
            let mut dt = ((-y1 - cy1) / ry).atan2((-x1 - cx1) / rx) - t1;
            let tau = std::f32::consts::TAU;
            if sweep && dt < 0.0 {
                dt += tau;
            } else if !sweep && dt > 0.0 {
                dt -= tau;
            }
            let n = (dt.abs() / (tau / 4.0)).ceil().max(1.0) as usize;
            let step = dt / n as f32;
            let kk = 4.0 / 3.0 * (step / 4.0).tan();
            let at = |t: f32| {
                let (st, ct) = t.sin_cos();
                (
                    [
                        cx + rx * ct * c - ry * st * s,
                        cy + rx * ct * s + ry * st * c,
                    ],
                    [-rx * st * c - ry * ct * s, -rx * st * s + ry * ct * c],
                )
            };
            for i in 0..n {
                let (ta, tb) = (t1 + step * i as f32, t1 + step * (i + 1) as f32);
                let ((a, da), (b, db)) = (at(ta), at(tb));
                let end = if i + 1 == n { p } else { b };
                self.cubic_to(
                    [a[0] + kk * da[0], a[1] + kk * da[1]],
                    [b[0] - kk * db[0], b[1] - kk * db[1]],
                    end,
                );
            }
        }
        fn close(&mut self) {
            if let Some(s) = self.subs.last_mut() {
                s.closed = true;
            }
            self.cur = self.start;
        }
        fn ellipse(&mut self, c: P, rx: f32, ry: f32) {
            if rx <= 0.0 || ry <= 0.0 {
                return;
            }
            let (kx, ky) = (rx * KAPPA, ry * KAPPA);
            let [x, y] = c;
            self.move_to([x + rx, y]);
            self.cubic_to([x + rx, y + ky], [x + kx, y + ry], [x, y + ry]);
            self.cubic_to([x - kx, y + ry], [x - rx, y + ky], [x - rx, y]);
            self.cubic_to([x - rx, y - ky], [x - kx, y - ry], [x, y - ry]);
            self.cubic_to([x + kx, y - ry], [x + rx, y - ky], [x + rx, y]);
            self.close();
        }
        fn finish(mut self) -> Vec<Sub> {
            for s in &mut self.subs {
                s.pts.dedup_by(|a, b| len(sub(*a, *b)) < 1e-7);
                if s.closed && s.pts.len() > 1 && len(sub(s.pts[0], s.pts[s.pts.len() - 1])) < 1e-6
                {
                    s.pts.pop();
                }
            }
            self.subs.retain(|s| s.pts.len() >= 2);
            self.subs
        }
    }

    fn path(pen: &mut Pen, d: &str) {
        let mut n = Nums::new(d);
        let mut cmd = b'M';
        let mut last_c: Option<P> = None; // reflected control for S/T
        let mut last_q = false;
        while let Some(c) = n.peek() {
            if c.is_ascii_alphabetic() {
                cmd = c;
                n.i += 1;
                if cmd.eq_ignore_ascii_case(&b'z') {
                    pen.close();
                    last_c = None;
                    continue;
                }
            }
            let rel = cmd.is_ascii_lowercase();
            let o = if rel { pen.cur } else { [0.0; 2] };
            let pt = |n: &mut Nums| -> Option<P> { Some([n.num()? + o[0], n.num()? + o[1]]) };
            let before = n.i;
            let mut ctrl = None;
            let mut quad = false;
            let reflect = |want_q: bool, cur: P| match last_c.filter(|_| last_q == want_q) {
                Some(l) => [2.0 * cur[0] - l[0], 2.0 * cur[1] - l[1]],
                None => cur,
            };
            match cmd.to_ascii_uppercase() {
                b'M' => {
                    let Some(p) = pt(&mut n) else { break };
                    pen.move_to(p);
                    cmd = if rel { b'l' } else { b'L' };
                }
                b'L' => {
                    let Some(p) = pt(&mut n) else { break };
                    pen.line_to(p);
                }
                b'H' => {
                    let Some(x) = n.num() else { break };
                    pen.line_to([x + o[0], pen.cur[1]]);
                }
                b'V' => {
                    let Some(y) = n.num() else { break };
                    pen.line_to([pen.cur[0], y + o[1]]);
                }
                b'C' => {
                    let (Some(a), Some(b), Some(p)) = (pt(&mut n), pt(&mut n), pt(&mut n)) else {
                        break;
                    };
                    pen.cubic_to(a, b, p);
                    ctrl = Some(b);
                }
                b'S' => {
                    let (Some(b), Some(p)) = (pt(&mut n), pt(&mut n)) else {
                        break;
                    };
                    pen.cubic_to(reflect(false, pen.cur), b, p);
                    ctrl = Some(b);
                }
                b'Q' => {
                    let (Some(a), Some(p)) = (pt(&mut n), pt(&mut n)) else {
                        break;
                    };
                    pen.quad_to(a, p);
                    (ctrl, quad) = (Some(a), true);
                }
                b'T' => {
                    let Some(p) = pt(&mut n) else { break };
                    let a = reflect(true, pen.cur);
                    pen.quad_to(a, p);
                    (ctrl, quad) = (Some(a), true);
                }
                b'A' => {
                    let (Some(rx), Some(ry), Some(rot)) = (n.num(), n.num(), n.num()) else {
                        break;
                    };
                    let (Some(large), Some(sweep)) = (n.flag(), n.flag()) else {
                        break;
                    };
                    let Some(p) = pt(&mut n) else { break };
                    pen.arc_to([rx, ry], rot, large, sweep, p);
                }
                _ => break,
            }
            last_c = ctrl;
            last_q = quad;
            if n.i == before {
                break;
            }
        }
    }

    // ------------------------------------------------------------ reading

    enum Kind {
        Group(Vec<Item>),
        Paint {
            subs: Vec<Sub>,
            fill: Option<Paint>,
            stroke: Option<Paint>,
            style: Style,
            /// Stroke width in world units.
            width: f32,
            /// Element transform (for gradients in user space).
            m: Aff,
            /// The fill is a `<pattern>`: its tile, read in world units.
            pattern: Option<Box<Pat>>,
        },
    }

    /// A `<pattern>` fill: the tile's shapes (world units, tile 0) and the
    /// world vectors from one tile to the next.
    struct Pat {
        items: Vec<Item>,
        u: P,
        v: P,
        origin: P,
        /// A full-tile background rect's colour (drawn as a plain fill).
        bg: Option<Color>,
    }

    struct Item {
        name: Option<String>,
        opacity: f32,
        /// `data-pivot`, in world units.
        pivot: Option<P>,
        /// Clip rectangle `[min, max]` in world units.
        clip: Option<[P; 2]>,
        kind: Kind,
    }

    impl Item {
        fn bounds(&self, lo: &mut P, hi: &mut P) {
            match &self.kind {
                Kind::Group(items) => items.iter().for_each(|i| i.bounds(lo, hi)),
                Kind::Paint { subs, .. } => {
                    for p in subs.iter().flat_map(|s| &s.pts) {
                        *lo = [lo[0].min(p[0]), lo[1].min(p[1])];
                        *hi = [hi[0].max(p[0]), hi[1].max(p[1])];
                    }
                }
            }
        }
        fn bbox(&self) -> Option<[P; 2]> {
            let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
            self.bounds(&mut lo, &mut hi);
            (lo[0] <= hi[0]).then_some([lo, hi])
        }
    }

    fn url(v: &str) -> Option<&str> {
        let id = v.trim().strip_prefix("url(")?.split(')').next()?;
        Some(id.trim_matches(|c| c == '#' || c == '\'' || c == '"' || c == ' '))
    }

    fn fraction(v: &str, d: f32) -> f32 {
        let n = number(v).unwrap_or(d);
        if v.trim_end().ends_with('%') {
            n / 100.0
        } else {
            n
        }
    }

    struct Reader<'a> {
        els: &'a [El],
        ids: BTreeMap<&'a str, usize>,
        rules: Vec<Rule>,
        tol: f32,
        base: Aff,
        warned: Vec<String>,
        depth: u32,
    }

    impl Reader<'_> {
        /// The element's properties: attributes, then `<style>` rules, then
        /// its `style` attribute (later wins).
        fn props(&self, el: &El) -> Vec<(String, String)> {
            let mut p = el.attrs.clone();
            for r in &self.rules {
                if matches(&r.sel, el) {
                    p.extend(r.decls.iter().cloned());
                }
            }
            if let Some(s) = el.get("style") {
                p.extend(decls(s));
            }
            p
        }

        fn warn(&mut self, what: String) {
            if !self.warned.contains(&what) {
                self.warned.push(what);
            }
        }

        fn kids(
            &mut self,
            el: usize,
            m: &Aff,
            style: &Style,
            op: f32,
            anon: bool,
            out: &mut Vec<Item>,
        ) {
            let els = self.els;
            for &k in &els[el].kids {
                self.read(k, m, style, op, anon, out);
            }
        }

        /// Read element `idx` into `out` (unnamed groups flatten into it).
        fn read(
            &mut self,
            idx: usize,
            m: &Aff,
            parent: &Style,
            op: f32,
            anon: bool,
            out: &mut Vec<Item>,
        ) {
            let els = self.els;
            let el = &els[idx];
            let mut st = parent.clone();
            let mut own = 1.0f32;
            let mut clip = None;
            let paint = |v: &str, current: Color| match v.trim() {
                "none" => Paint::None,
                v => match url(v) {
                    Some(id) => Paint::Url(id.to_string()),
                    None => color(v, current).map_or(Paint::None, Paint::Color),
                },
            };
            for (k, v) in &self.props(el) {
                let num = number(v);
                let v = v.trim();
                match k.as_str() {
                    "color" => st.color = color(v, st.color).unwrap_or(st.color),
                    "fill" => st.fill = paint(v, st.color),
                    "stroke" => st.stroke = paint(v, st.color),
                    "stroke-width" => st.width = num.unwrap_or(st.width),
                    "fill-opacity" => st.fill_op = num.unwrap_or(1.0).clamp(0.0, 1.0),
                    "stroke-opacity" => st.stroke_op = num.unwrap_or(1.0).clamp(0.0, 1.0),
                    "opacity" => own = num.unwrap_or(1.0).clamp(0.0, 1.0),
                    "fill-rule" => st.evenodd = v == "evenodd",
                    "mix-blend-mode" => {
                        st.add = matches!(v, "screen" | "plus-lighter" | "lighten" | "color-dodge")
                    }
                    "stroke-linecap" => (st.round, st.square) = (v == "round", v == "square"),
                    "stroke-linejoin" => st.round |= v == "round",
                    "display" if v == "none" => return,
                    "visibility" if v == "hidden" || v == "collapse" => return,
                    "clip-path" => clip = url(v).map(str::to_string),
                    _ => {}
                }
            }
            let mut m = *m;
            if let Some(t) = el.get("transform") {
                m = mul(&m, &transform(t));
            }
            let name = el.get("id").filter(|_| !anon).map(str::to_string);
            let pivot = el.get("data-pivot").and_then(|p| match Nums::list(p)[..] {
                [x, y] => Some(ap(&m, [x, y])),
                _ => None,
            });
            let clip = clip.and_then(|c| self.clip(&c, &m));
            let opacity = op * own;
            let mut pen = Pen::new(m, self.tol);
            let n = |k: &str, d: f32| el.num(k, d);
            match el.name.as_str() {
                "g" | "a" | "switch" | "svg" | "use" => {
                    let keep = name.is_some() || clip.is_some();
                    let inner = if keep { 1.0 } else { opacity };
                    let mut items = Vec::new();
                    if el.name == "use" {
                        let href = el.get("href").unwrap_or("").trim_start_matches('#');
                        let Some(&target) = self.ids.get(href) else {
                            self.warn(format!("<use> of unknown `#{href}`"));
                            return;
                        };
                        if self.depth > 8 {
                            return;
                        }
                        let mt = mul(&m, &[1.0, 0.0, 0.0, 1.0, n("x", 0.0), n("y", 0.0)]);
                        self.depth += 1;
                        self.read(target, &mt, &st, inner, true, &mut items);
                        self.depth -= 1;
                    } else {
                        self.kids(idx, &m, &st, inner, anon, &mut items);
                    }
                    if keep {
                        out.push(Item {
                            name,
                            opacity,
                            pivot,
                            clip,
                            kind: Kind::Group(items),
                        });
                    } else {
                        out.extend(items);
                    }
                    return;
                }
                "rect" => {
                    let (x, y, w, h) =
                        (n("x", 0.0), n("y", 0.0), n("width", 0.0), n("height", 0.0));
                    let (rx, ry) = (el.get("rx").and_then(number), el.get("ry").and_then(number));
                    let rx = rx.or(ry).unwrap_or(0.0).clamp(0.0, w * 0.5);
                    let ry = ry.or(Some(rx)).unwrap_or(0.0).clamp(0.0, h * 0.5);
                    if w <= 0.0 || h <= 0.0 {
                        return;
                    }
                    let r = [rx, ry];
                    pen.move_to([x + rx, y]);
                    pen.line_to([x + w - rx, y]);
                    pen.arc_to(r, 0.0, false, true, [x + w, y + ry]);
                    pen.line_to([x + w, y + h - ry]);
                    pen.arc_to(r, 0.0, false, true, [x + w - rx, y + h]);
                    pen.line_to([x + rx, y + h]);
                    pen.arc_to(r, 0.0, false, true, [x, y + h - ry]);
                    pen.line_to([x, y + ry]);
                    pen.arc_to(r, 0.0, false, true, [x + rx, y]);
                    pen.close();
                }
                "circle" => {
                    let r = n("r", 0.0);
                    pen.ellipse([n("cx", 0.0), n("cy", 0.0)], r, r);
                }
                "ellipse" => pen.ellipse([n("cx", 0.0), n("cy", 0.0)], n("rx", 0.0), n("ry", 0.0)),
                "line" => {
                    pen.move_to([n("x1", 0.0), n("y1", 0.0)]);
                    pen.line_to([n("x2", 0.0), n("y2", 0.0)]);
                }
                "polyline" | "polygon" => {
                    let v = Nums::list(el.get("points").unwrap_or(""));
                    for (i, p) in v.chunks_exact(2).enumerate() {
                        if i == 0 {
                            pen.move_to([p[0], p[1]]);
                        } else {
                            pen.line_to([p[0], p[1]]);
                        }
                    }
                    if el.name == "polygon" {
                        pen.close();
                    }
                }
                "path" => path(&mut pen, el.get("d").unwrap_or("")),
                "pattern" => return,
                "text" | "image" | "foreignObject" | "mask" | "filter" => {
                    self.warn(format!("<{}>", el.name));
                    return;
                }
                _ => return,
            }
            let subs = pen.finish();
            let scale = (m[0] * m[3] - m[1] * m[2]).abs().sqrt();
            let fill = Some(st.fill.clone()).filter(|p| *p != Paint::None);
            let stroke = Some(st.stroke.clone()).filter(|p| *p != Paint::None && st.width > 0.0);
            if subs.is_empty() || (fill.is_none() && stroke.is_none()) {
                return;
            }
            let pattern = match &fill {
                Some(Paint::Url(id)) => self.pattern(id, &m),
                _ => None,
            };
            out.push(Item {
                name,
                opacity,
                pivot,
                clip,
                kind: Kind::Paint {
                    subs,
                    fill,
                    stroke,
                    width: st.width * scale,
                    style: st,
                    m,
                    pattern,
                },
            });
        }

        /// Read `<pattern id>` (user-space units) as painted by an element
        /// with transform `m`.
        fn pattern(&mut self, id: &str, m: &Aff) -> Option<Box<Pat>> {
            let els = self.els;
            let idx = *self.ids.get(id)?;
            let el = &els[idx];
            if el.name != "pattern" || self.depth > 8 {
                return None;
            }
            let (w, h) = (el.num("width", 0.0), el.num("height", 0.0));
            if w <= 0.0 || h <= 0.0 {
                return None;
            }
            let mut pm = *m;
            if let Some(t) = el.get("patternTransform") {
                pm = mul(&pm, &transform(t));
            }
            pm = mul(
                &pm,
                &[1.0, 0.0, 0.0, 1.0, el.num("x", 0.0), el.num("y", 0.0)],
            );
            let style = Style {
                fill: Paint::Color(Color::BLACK),
                stroke: Paint::None,
                width: 1.0,
                fill_op: 1.0,
                stroke_op: 1.0,
                evenodd: false,
                round: false,
                square: false,
                color: Color::BLACK,
                add: false,
            };
            let mut bg = None;
            let mut items = Vec::new();
            self.depth += 1;
            for &k in &el.kids {
                let c = &els[k];
                let full = c.name == "rect"
                    && c.num("x", 0.0) <= 0.0
                    && c.num("y", 0.0) <= 0.0
                    && c.num("width", 0.0) >= w
                    && c.num("height", 0.0) >= h;
                if full && bg.is_none() && items.is_empty() {
                    let fill = self.props(c).into_iter().rev().find(|(n, _)| n == "fill");
                    bg = fill.and_then(|(_, v)| color(v.trim(), Color::BLACK));
                    if bg.is_some() {
                        continue;
                    }
                }
                self.read(k, &pm, &style, 1.0, true, &mut items);
            }
            self.depth -= 1;
            let lin = |p: P| [pm[0] * p[0] + pm[2] * p[1], pm[1] * p[0] + pm[3] * p[1]];
            Some(Box::new(Pat {
                items,
                u: lin([w, 0.0]),
                v: lin([0.0, h]),
                origin: ap(&pm, [0.0, 0.0]),
                bg,
            }))
        }

        /// A `clip-path` whose clipPath holds one axis-aligned `rect`.
        fn clip(&mut self, id: &str, m: &Aff) -> Option<[P; 2]> {
            let els = self.els;
            let cp = &els[*self.ids.get(id)?];
            let rect = match cp.kids[..] {
                [k] if els[k].name == "rect" => &els[k],
                _ => {
                    self.warn("clip-path other than one rect".into());
                    return None;
                }
            };
            let mut m = *m;
            for t in [cp.get("transform"), rect.get("transform")]
                .into_iter()
                .flatten()
            {
                m = mul(&m, &transform(t));
            }
            let (x, y) = (rect.num("x", 0.0), rect.num("y", 0.0));
            let (w, h) = (rect.num("width", 0.0), rect.num("height", 0.0));
            let c = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(|p| ap(&m, p));
            let lo = c
                .iter()
                .fold([f32::MAX; 2], |a, p| [a[0].min(p[0]), a[1].min(p[1])]);
            let hi = c
                .iter()
                .fold([f32::MIN; 2], |a, p| [a[0].max(p[0]), a[1].max(p[1])]);
            Some([lo, hi])
        }

        /// A CSS gradient for SVG gradient `id`, painted over `bb` (world)
        /// by an element with transform `m`.
        fn gradient(&self, id: &str, bb: [P; 2], m: &Aff) -> Option<String> {
            let els = self.els;
            // `href` chains: attributes and stops come from the nearest
            // gradient that has them.
            let mut chain = Vec::new();
            let mut cur = *self.ids.get(id)?;
            while chain.len() < 8 {
                chain.push(&els[cur]);
                match els[cur]
                    .get("href")
                    .and_then(|h| self.ids.get(h.trim_start_matches('#')))
                {
                    Some(&n) => cur = n,
                    None => break,
                }
            }
            let g = chain[0];
            let linear = g.name == "linearGradient";
            if !linear && g.name != "radialGradient" {
                return None;
            }
            let attr = |k: &str| chain.iter().find_map(|e| e.get(k));
            let user = attr("gradientUnits") == Some("userSpaceOnUse");
            let gt = attr("gradientTransform").map_or(ID, transform);
            let size = [
                (bb[1][0] - bb[0][0]).max(1e-6),
                (bb[1][1] - bb[0][1]).max(1e-6),
            ];
            let to_world = mul(m, &gt);
            // A gradient point in UV space (u right, v down over `bb`).
            let uv = |p: P| -> P {
                if user {
                    let w = ap(&to_world, p);
                    [(w[0] - bb[0][0]) / size[0], (bb[1][1] - w[1]) / size[1]]
                } else {
                    ap(&gt, p)
                }
            };
            let frac = |k: &str, d: f32| attr(k).map_or(d, |v| fraction(v, d));
            let holder = chain
                .iter()
                .find(|e| e.kids.iter().any(|&k| els[k].name == "stop"))?;
            let mut stops: Vec<(f32, Color)> = Vec::new();
            for &k in &holder.kids {
                if els[k].name != "stop" {
                    continue;
                }
                let props = self.props(&els[k]);
                let get = |key: &str| {
                    props
                        .iter()
                        .rev()
                        .find(|(k, _)| k == key)
                        .map(|(_, v)| v.as_str())
                };
                let off = get("offset").map_or(0.0, |v| fraction(v, 0.0));
                let mut c = get("stop-color")
                    .and_then(|v| color(v, Color::BLACK))
                    .unwrap_or(Color::BLACK);
                c.a *= get("stop-opacity").and_then(number).unwrap_or(1.0);
                stops.push((off.clamp(0.0, 1.0), c));
            }
            match stops.len() {
                0 => return None,
                1 => stops.push(stops[0]),
                _ => {}
            }
            let (mut css, pos): (String, Vec<f32>) = if linear {
                let p1 = uv([frac("x1", 0.0), frac("y1", 0.0)]);
                let p2 = uv([frac("x2", 1.0), frac("y2", 0.0)]);
                let d = sub(p2, p1);
                let dl = len(d).max(1e-6);
                let n = [d[0] / dl, d[1] / dl];
                let l = n[0].abs() + n[1].abs();
                let dot = p1[0] * n[0] + p1[1] * n[1];
                // CSS measures along its corner-to-corner line instead.
                let angle = n[0].atan2(-n[1]).to_degrees();
                (
                    format!("linear-gradient({angle:.2}deg"),
                    stops
                        .iter()
                        .map(|s| (s.0 * dl + dot - 0.5 * (n[0] + n[1])) / l + 0.5)
                        .collect(),
                )
            } else {
                let c = uv([frac("cx", 0.5), frac("cy", 0.5)]);
                let mut r = frac("r", 0.5);
                if user {
                    let s = (to_world[0] * to_world[3] - to_world[1] * to_world[2])
                        .abs()
                        .sqrt();
                    r *= s * 2.0 / (size[0] + size[1]);
                }
                (
                    format!(
                        "radial-gradient(at {:.2}% {:.2}%",
                        c[0] * 100.0,
                        c[1] * 100.0
                    ),
                    stops.iter().map(|s| 2.0 * r * s.0).collect(),
                )
            };
            for ((_, c), p) in stops.iter().zip(pos) {
                css.push_str(&format!(", {c} {:.2}%", p * 100.0));
            }
            css.push(')');
            Some(css)
        }
    }

    // ------------------------------------------------------------ expanding

    fn issue(d: &mut Drawing, error: bool, code: &'static str, msg: String, fix: &str) {
        d.issues.push((error, code, msg, fix.to_string()));
    }

    /// Expand node `id`'s `svg` into plain nodes. `with` holds per-part
    /// node overrides keyed by SVG id.
    pub fn expand(id: &str, svg: &Svg, with: &BTreeMap<String, Value>) -> Drawing {
        let mut d = Drawing::default();
        let src = svg.src.trim();
        let parse = "svg_parse";
        if !src.starts_with('<') {
            let head: String = src.chars().take(40).collect();
            issue(&mut d, true, parse, format!("`svg.src` is not SVG markup (`{head}`)"),
                "inline the markup (<svg viewBox=...>...</svg>): the CLI reads file paths relative to the scene, and the TypeScript svg(file(\"x.svg\")) helper inlines them");
            return d;
        }
        let els = match xml(src) {
            Ok(e) => e,
            Err(e) => {
                issue(
                    &mut d,
                    true,
                    parse,
                    format!("the SVG does not parse: {e}"),
                    "check it is well-formed XML with quoted attribute values",
                );
                return d;
            }
        };
        let Some(root) = els[0].kids.iter().copied().find(|&k| els[k].name == "svg") else {
            issue(
                &mut d,
                true,
                parse,
                "no <svg> element".into(),
                "wrap the drawing in <svg viewBox=\"0 0 W H\">...</svg>",
            );
            return d;
        };
        let mut ids = BTreeMap::new();
        let mut style_text = String::new();
        for (i, e) in els.iter().enumerate() {
            if let Some(v) = e.get("id") {
                ids.insert(v, i);
            }
            if e.name == "style" {
                style_text.push_str(&e.text);
            }
        }
        d.ids = ids.keys().map(|s| s.to_string()).collect();
        let r = &els[root];
        let [vx, vy, vw, vh] = match Nums::list(r.get("viewBox").unwrap_or(""))[..] {
            [x, y, w, h] if w > 0.0 && h > 0.0 => [x, y, w, h],
            _ => [
                0.0,
                0.0,
                r.num("width", 100.0).max(1e-3),
                r.num("height", 100.0).max(1e-3),
            ],
        };
        let s = svg.width.map_or(0.01, |w| w / vw);
        let o = [vx + svg.anchor[0] * vw, vy + svg.anchor[1] * vh];
        // SVG y runs down; world y runs up.
        let base: Aff = [s, 0.0, 0.0, -s, -o[0] * s, o[1] * s];
        let mut rd = Reader {
            els: &els,
            ids,
            rules: css(&style_text),
            tol: vw.max(vh) * 5e-4 * s,
            base,
            warned: Vec::new(),
            depth: 0,
        };
        let style = Style {
            fill: Paint::Color(Color::BLACK),
            stroke: Paint::None,
            width: 1.0,
            fill_op: 1.0,
            stroke_op: 1.0,
            evenodd: false,
            round: false,
            square: false,
            color: Color::BLACK,
            add: false,
        };
        let mut items = Vec::new();
        rd.kids(root, &base, &style, 1.0, false, &mut items);
        for w in &rd.warned {
            issue(
                &mut d,
                false,
                "svg_unsupported",
                format!("skipped {w}: not supported in `svg`"),
                "draw it with paths, basic shapes and gradients instead",
            );
        }
        let material = svg.material.clone().unwrap_or_else(|| {
            let name = safe(&format!("{id}_svg"));
            let m = Material {
                unlit: Some(true),
                ..Material::default()
            };
            d.materials.push((name.clone(), m));
            name
        });
        let mut targets = BTreeMap::new();
        for (from, to) in &svg.morph {
            if !rd.ids.contains_key(from.as_str()) {
                unknown(&mut d, "morph", from);
            }
            for t in to {
                let Some(&k) = rd.ids.get(t.as_str()) else {
                    unknown(&mut d, "morph", t);
                    continue;
                };
                let mut items = Vec::new();
                rd.read(k, &base, &style, 1.0, true, &mut items);
                let mut subs = Vec::new();
                leaves(&items, &mut subs);
                targets.insert(t.clone(), subs);
            }
        }
        let mut em = Emit {
            root: id,
            svg,
            rd: &rd,
            material,
            add: false,
            layer: 0,
            unnamed: 0,
            pivots: BTreeMap::new(),
            targets,
            pending: None,
            d: &mut d,
        };
        for it in &items {
            em.item(it, id, [0.0; 2]);
        }
        let pivots = std::mem::take(&mut em.pivots);
        let pivots = limbs(id, svg, &rd.base, pivots, &mut d);
        rig(id, svg, &pivots, &mut d);
        for (key, over) in with {
            let full = format!("{id}#{key}");
            let Some((_, node)) = d.nodes.iter_mut().find(|(n, _)| *n == full) else {
                unknown(&mut d, "with", key);
                continue;
            };
            // Through text, not `to_value`: a second (`Value`) serializer for
            // every node type costs kilobytes of brotli (see `prefab`).
            let text = serde_json::to_string(&*node).expect("node serializes");
            let mut v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            crate::deep_merge(&mut v, over);
            // The same deserializer the scene and prefabs use: serde_json's
            // owned-`Value` one would instantiate every node type's
            // deserializer a second time (over 100 kB of wasm before opt).
            match serde_path_to_error::deserialize(crate::value_de::Objects(&v)) {
                Ok(n) => *node = n,
                Err(e) => issue(
                    &mut d,
                    true,
                    parse,
                    format!("`with.{key}` is not a valid node: {e}"),
                    "use node fields, e.g. {\"visible\": false}",
                ),
            }
        }
        d
    }

    /// Check bone ids and pivots, and re-hang bones under their `parent`.
    fn rig(id: &str, svg: &Svg, pivots: &BTreeMap<String, P>, d: &mut Drawing) {
        for (name, bone) in &svg.bones {
            let me = format!("{id}#{name}");
            if !pivots.contains_key(&me) {
                unknown(d, "bones", name);
                continue;
            }
            if bone
                .pivot
                .is_some_and(|p| !(p[0].is_finite() && p[1].is_finite()))
            {
                issue(
                    d,
                    true,
                    "svg_bad_pivot",
                    format!("bone `{name}` has a pivot that is not a finite point"),
                    "give the pivot in the SVG's viewBox units, e.g. [120, 80]",
                );
            }
            let Some(parent) = &bone.parent else { continue };
            let up = format!("{id}#{parent}");
            if !pivots.contains_key(&up) {
                unknown(d, "bones", parent);
                continue;
            }
            // Hang from the tip of a bendable limb.
            // The parent needn't be a bone itself (it can be any part).
            let tip = (1..=svg.bones.get(parent).map_or(0, |b| b.joints.len())).last();
            let up = tip.map_or(up.clone(), |k| format!("{up}.joint{k}"));
            let Some(&pp) = pivots.get(&up) else {
                unknown(d, "bones", parent);
                continue;
            };
            // The new parent may not hang below this part.
            let mut at = Some(up.clone());
            let mut cycle = false;
            while let Some(a) = at.take() {
                if a == me {
                    cycle = true;
                    break;
                }
                at = d
                    .nodes
                    .iter()
                    .find(|(n, _)| *n == a)
                    .and_then(|(_, n)| n.parent.clone());
            }
            if cycle {
                let msg = format!("bone `{name}` would hang from its own child `{parent}`");
                issue(
                    d,
                    true,
                    "svg_bad_pivot",
                    msg,
                    "pick a parent above it in the rig",
                );
                continue;
            }
            let mine = pivots[&me];
            let rest = format!("{me}.rest");
            if let Some((_, n)) = d.nodes.iter_mut().find(|(n, _)| *n == rest) {
                n.parent = Some(up);
                n.transform.position = [mine[0] - pp[0], mine[1] - pp[1], 0.0];
            }
        }
    }

    /// Bendable limbs: joint and base bone nodes for bones with `joints` or
    /// `base`, and a `skin` on the part's shapes (not on parts that are
    /// bones of their own). Returns the pivots with the joints added.
    fn limbs(
        id: &str,
        svg: &Svg,
        base: &Aff,
        mut pivots: BTreeMap<String, P>,
        d: &mut Drawing,
    ) -> BTreeMap<String, P> {
        let parts: Vec<String> = svg.bones.keys().map(|n| format!("{id}#{n}")).collect();
        for (name, bone) in &svg.bones {
            let me = format!("{id}#{name}");
            let Some(&at) = pivots.get(&me) else { continue };
            if bone.joints.is_empty() && bone.base.is_none() {
                continue;
            }
            let pts: Vec<P> = bone.joints.iter().chain(&bone.base).copied().collect();
            if pts.iter().flatten().any(|v| !v.is_finite()) {
                let msg = format!("bone `{name}` has a joint or base that is not a finite point");
                issue(
                    d,
                    true,
                    "svg_bad_pivot",
                    msg,
                    "give joints in the SVG's viewBox units, e.g. [[120, 80], [140, 60]]",
                );
                continue;
            }
            let joint = |parent: &str, p: P, from: P| Node {
                parent: Some(parent.to_string()),
                transform: Transform {
                    position: [p[0] - from[0], p[1] - from[1], 0.0],
                    ..Transform::default()
                },
                ..blank()
            };
            let mut chain = Vec::new();
            if let Some(b) = bone.base {
                let b = ap(base, b);
                let bid = format!("{me}.base");
                d.nodes
                    .push((bid.clone(), joint(&format!("{me}.rest"), b, at)));
                chain.push(bid);
            }
            chain.push(me.clone());
            let mut prev = (me.clone(), at);
            for (k, j) in bone.joints.iter().enumerate() {
                let j = ap(base, *j);
                let jid = format!("{me}.joint{}", k + 1);
                d.nodes.push((jid.clone(), joint(&prev.0, j, prev.1)));
                pivots.insert(jid.clone(), j);
                chain.push(jid.clone());
                prev = (jid, j);
            }
            // A single-shape part is its own bone: move its shape to a child.
            if let Some(k) = d
                .nodes
                .iter()
                .position(|(n, x)| *n == me && x.mesh.is_some())
            {
                let node = &mut d.nodes[k].1;
                let shape = Node {
                    parent: Some(me.clone()),
                    mesh: node.mesh.take(),
                    color: node.color.take(),
                    layer: std::mem::take(&mut node.layer),
                    opacity: std::mem::replace(&mut node.opacity, 1.0),
                    ..blank()
                };
                d.nodes.push((format!("{me}.shape"), shape));
            }
            // Bones spaced this far apart need stroke points closer than it.
            let step = chain
                .iter()
                .filter_map(|b| pivots.get(b))
                .collect::<Vec<_>>()
                .windows(2)
                .map(|w| len(sub(*w[1], *w[0])))
                .fold(f32::MAX, f32::min)
                .min(len(sub(prev.1, at)).max(1e-3))
                / 6.0;
            let mut parent_of = BTreeMap::new();
            for (n, x) in &d.nodes {
                parent_of.insert(n.clone(), x.parent.clone());
            }
            for (n, node) in d.nodes.iter_mut() {
                let Some(mesh) = node.mesh.as_mut() else {
                    continue;
                };
                // The nearest bone part above this shape must be this one.
                let mut up = Some(n.clone());
                while let Some(u) = up.as_ref().filter(|u| !parts.contains(u)) {
                    up = parent_of.get(u).cloned().flatten();
                }
                if up.as_deref() != Some(me.as_str()) {
                    continue;
                }
                if let Geometry::Shape(sh) = &mut mesh.geometry {
                    // (Morph outlines keep their matching point counts.)
                    if !sh.morph.is_empty() {
                    } else if let Some(pts) = sh.polygon.as_mut() {
                        densify(pts, step, true);
                    } else if let Some(pts) = sh.line.as_mut() {
                        densify(pts, step, false);
                    }
                }
                mesh.skin = Some(crate::Skin {
                    bones: chain.clone(),
                    blend: None,
                    weights: Vec::new(),
                });
            }
        }
        pivots
    }

    fn unknown(d: &mut Drawing, field: &str, key: &str) {
        let fix = match crate::validate::did_you_mean(key, d.ids.iter().map(String::as_str)) {
            Some(n) => format!("did you mean `{n}`?"),
            None => format!("use one of the SVG's ids: {}", d.ids.join(", ")),
        };
        let msg = format!("`{field}` names `{key}`, which is not an id in the SVG");
        issue(d, true, "svg_unknown_id", msg, &fix);
    }

    struct Emit<'a> {
        root: &'a str,
        svg: &'a Svg,
        rd: &'a Reader<'a>,
        material: String,
        /// The shape being painted adds light.
        add: bool,
        layer: i32,
        unnamed: u32,
        /// Node id -> pivot in world units (relative to the svg node).
        pivots: BTreeMap<String, P>,
        /// Morph target id -> its shapes' outlines, in world units.
        targets: BTreeMap<String, Vec<Sub>>,
        /// Inside a morph source: its node id and, per shape still to
        /// come, that shape's outline in each target.
        pending: Option<(String, std::collections::VecDeque<Vec<Sub>>)>,
        d: &'a mut Drawing,
    }

    impl Emit<'_> {
        /// Fill `subs` with a `<pattern>`: every tile's strokes are cut
        /// exactly at the outline, its small filled shapes (dots, scales)
        /// are kept when their centre is inside. One mesh per colour.
        #[allow(clippy::too_many_arguments)]
        fn pattern_fill(
            &mut self,
            id: &str,
            node: Node,
            subs: &[Sub],
            style: &Style,
            pat: &Pat,
            at: P,
            bb: [P; 2],
            m: &Aff,
        ) {
            let rings: Vec<&Vec<P>> = subs
                .iter()
                .filter(|s| s.pts.len() >= 3)
                .map(|s| &s.pts)
                .collect();
            if rings.is_empty() {
                return;
            }
            let rel = |p: P| [p[0] - at[0], p[1] - at[1]];
            let mut n = node;
            n.opacity *= style.fill_op;
            n.layer = self.next_layer();
            match pat.bg {
                Some(c) => {
                    let mut it = rings.iter().map(|r| r.iter().map(|p| rel(*p)).collect());
                    let shape = Shape {
                        polygon: it.next(),
                        contours: it.collect(),
                        evenodd: style.evenodd,
                        ..Shape::default()
                    };
                    self.paint(id, n, shape, &Paint::Color(c), bb, m);
                }
                None => self.d.nodes.push((id.to_string(), n)),
            }
            let inside = |p: P| {
                let mut c = false;
                for r in &rings {
                    for i in 0..r.len() {
                        let (a, b) = (r[i], r[(i + 1) % r.len()]);
                        if (a[1] > p[1]) != (b[1] > p[1])
                            && p[0] < a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0])
                        {
                            c = !c;
                        }
                    }
                }
                c
            };
            let (u, v) = (pat.u, pat.v);
            let det = u[0] * v[1] - u[1] * v[0];
            if det.abs() < 1e-12 {
                return;
            }
            let coord = |p: P| {
                let d = sub(p, pat.origin);
                [
                    (d[0] * v[1] - d[1] * v[0]) / det,
                    (u[0] * d[1] - u[1] * d[0]) / det,
                ]
            };
            let (mut lo, mut hi) = ([f32::MAX; 2], [f32::MIN; 2]);
            for c in [bb[0], bb[1], [bb[0][0], bb[1][1]], [bb[1][0], bb[0][1]]].map(coord) {
                lo = [lo[0].min(c[0]), lo[1].min(c[1])];
                hi = [hi[0].max(c[0]), hi[1].max(c[1])];
            }
            let (i0, i1) = (lo[0].floor() as i64 - 1, hi[0].ceil() as i64 + 1);
            let (j0, j1) = (lo[1].floor() as i64 - 1, hi[1].ceil() as i64 + 1);
            if (i1 - i0) * (j1 - j0) > 60_000 {
                let msg = format!("pattern fill of `{id}` needs over 60000 tiles");
                issue(
                    self.d,
                    false,
                    "svg_unsupported",
                    msg,
                    "use a bigger pattern tile",
                );
                return;
            }
            let offsets: Vec<P> = (i0..=i1)
                .flat_map(|i| (j0..=j1).map(move |j| (i as f32, j as f32)))
                .map(|(i, j)| [u[0] * i + v[0] * j, u[1] * i + v[1] * j])
                .collect();
            let edges: Vec<(P, P)> = rings
                .iter()
                .flat_map(|r| (0..r.len()).map(|i| (r[i], r[(i + 1) % r.len()])))
                .collect();
            let near = |a: P, b: P, pad: f32| {
                a[0].max(b[0]) >= bb[0][0] - pad
                    && a[0].min(b[0]) <= bb[1][0] + pad
                    && a[1].max(b[1]) >= bb[0][1] - pad
                    && a[1].min(b[1]) <= bb[1][1] + pad
            };
            // Colour -> (vertices, triangles).
            let mut out: Vec<(Color, Vec<P>, Vec<f32>)> = Vec::new();
            let mut leaves_of = vec![&pat.items];
            let mut paints = Vec::new();
            while let Some(items) = leaves_of.pop() {
                for it in items {
                    match &it.kind {
                        Kind::Group(k) => leaves_of.push(k),
                        Kind::Paint {
                            subs,
                            fill,
                            stroke,
                            width,
                            ..
                        } => paints.push((subs, fill, stroke, *width)),
                    }
                }
            }
            for (tsubs, fill, stroke, width) in paints {
                if let Some(Paint::Color(c)) = stroke {
                    let k = slot(&mut out, *c);
                    let (_, verts, tris) = &mut out[k];
                    let half = width * 0.5;
                    for ts in tsubs {
                        let n = ts.pts.len();
                        let segs = if ts.closed { n } else { n.saturating_sub(1) };
                        for i in 0..segs {
                            let (p0, p1) = (ts.pts[i], ts.pts[(i + 1) % n]);
                            for o in &offsets {
                                let (a, b) =
                                    ([p0[0] + o[0], p0[1] + o[1]], [p1[0] + o[0], p1[1] + o[1]]);
                                if !near(a, b, half) {
                                    continue;
                                }
                                let d = sub(b, a);
                                let mut cuts = vec![0.0f32, 1.0];
                                for (c0, c1) in &edges {
                                    let e = sub(*c1, *c0);
                                    let den = d[0] * e[1] - d[1] * e[0];
                                    if den.abs() < 1e-12 {
                                        continue;
                                    }
                                    let w = sub(*c0, a);
                                    let t = (w[0] * e[1] - w[1] * e[0]) / den;
                                    let s = (w[0] * d[1] - w[1] * d[0]) / den;
                                    if t > 0.0 && t < 1.0 && (0.0..=1.0).contains(&s) {
                                        cuts.push(t);
                                    }
                                }
                                cuts.sort_by(f32::total_cmp);
                                let l = len(d).max(1e-9);
                                let nv = [-d[1] / l * half, d[0] / l * half];
                                for w in cuts.windows(2) {
                                    let at_t = |t: f32| [a[0] + d[0] * t, a[1] + d[1] * t];
                                    if w[1] - w[0] < 1e-6 || !inside(at_t((w[0] + w[1]) * 0.5)) {
                                        continue;
                                    }
                                    let (q0, q1) = (at_t(w[0]), at_t(w[1]));
                                    let base = verts.len() as f32;
                                    for q in [
                                        [q0[0] + nv[0], q0[1] + nv[1]],
                                        [q1[0] + nv[0], q1[1] + nv[1]],
                                        [q1[0] - nv[0], q1[1] - nv[1]],
                                        [q0[0] - nv[0], q0[1] - nv[1]],
                                    ] {
                                        verts.push(rel(q));
                                    }
                                    tris.extend([0.0, 1.0, 2.0, 0.0, 2.0, 3.0].map(|i| base + i));
                                }
                            }
                        }
                    }
                }
                if let Some(Paint::Color(c)) = fill {
                    let k = slot(&mut out, *c);
                    let (_, verts, tris) = &mut out[k];
                    for ts in tsubs.iter().filter(|s| s.pts.len() >= 3) {
                        let n = ts.pts.len() as f32;
                        let cen = ts
                            .pts
                            .iter()
                            .fold([0.0, 0.0], |a, p| [a[0] + p[0] / n, a[1] + p[1] / n]);
                        for o in &offsets {
                            if !inside([cen[0] + o[0], cen[1] + o[1]]) {
                                continue;
                            }
                            let base = verts.len() as f32;
                            verts.push(rel([cen[0] + o[0], cen[1] + o[1]]));
                            for p in &ts.pts {
                                verts.push(rel([p[0] + o[0], p[1] + o[1]]));
                            }
                            let m = ts.pts.len() as f32;
                            for i in 0..ts.pts.len() {
                                let i = i as f32;
                                tris.extend([base, base + 1.0 + i, base + 1.0 + (i + 1.0) % m]);
                            }
                        }
                    }
                }
            }
            for (k, (c, verts, mut tris)) in out.into_iter().enumerate() {
                if tris.is_empty() {
                    continue;
                }
                // Counter-clockwise, like the ear-clipped fills.
                for t in tris.chunks_exact_mut(3) {
                    let [a, b, c] = [t[0], t[1], t[2]].map(|i| verts[i as usize]);
                    if (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0.0 {
                        t.swap(1, 2);
                    }
                }
                let mut child = blank();
                child.parent = Some(id.to_string());
                child.layer = self.next_layer();
                let shape = Shape {
                    polygon: Some(vec![
                        rel(bb[0]),
                        rel([bb[1][0], bb[0][1]]),
                        rel(bb[1]),
                        rel([bb[0][0], bb[1][1]]),
                    ]),
                    vertices: verts,
                    triangles: tris,
                    ..Shape::default()
                };
                self.paint(
                    &format!("{id}.pattern{k}"),
                    child,
                    shape,
                    &Paint::Color(c),
                    bb,
                    m,
                );
            }
        }

        /// The svg's material with additive blending (made on first use).
        fn add_material(&mut self) -> String {
            let name = format!("{}_add", self.material);
            if !self.d.materials.iter().any(|(n, _)| *n == name) {
                let base = self.d.materials.iter().find(|(n, _)| *n == self.material);
                let mut m = base.map_or_else(
                    || Material {
                        unlit: Some(true),
                        ..Material::default()
                    },
                    |(_, m)| m.clone(),
                );
                m.blend = Some(crate::Blend::Add);
                self.d.materials.push((name.clone(), m));
            }
            name
        }

        /// Enter a morph source: queue each of its shapes' target outlines.
        fn morph_start(&mut self, it: &Item, id: &str) -> bool {
            let Some(to) = it.name.as_ref().and_then(|n| self.svg.morph.get(n)) else {
                return false;
            };
            if self.pending.is_some() {
                return false;
            }
            let mut mine = Vec::new();
            leaves(std::slice::from_ref(it), &mut mine);
            let mut q: std::collections::VecDeque<Vec<Sub>> =
                mine.iter().map(|_| Vec::new()).collect();
            for t in to {
                let Some(subs) = self.targets.get(t) else {
                    return false;
                };
                if subs.len() != mine.len() {
                    let msg = format!(
                        "`{t}` has {} shapes but `{id}` has {}, so they can't morph",
                        subs.len(),
                        mine.len()
                    );
                    issue(
                        self.d,
                        false,
                        "svg_unsupported",
                        msg,
                        "morph between shapes, or groups with the same number of shapes",
                    );
                    return false;
                }
                for (slot, s) in q.iter_mut().zip(subs) {
                    slot.push(s.clone());
                }
            }
            self.pending = Some((id.to_string(), q));
            true
        }

        /// The morph source node the current shape belongs to.
        fn pending_source(&self, fallback: &str) -> String {
            self.pending
                .as_ref()
                .map_or(fallback, |(s, _)| s)
                .to_string()
        }

        fn next_layer(&mut self) -> i32 {
            self.layer = (self.layer + 1).min(1000);
            self.layer
        }

        fn item(&mut self, it: &Item, parent: &str, parent_at: P) {
            let Some(bb) = it.bbox() else { return };
            let bone = it.name.as_ref().and_then(|n| self.svg.bones.get(n));
            let at = bone
                .and_then(|b: &SvgBone| b.pivot)
                .map(|p| ap(&self.rd.base, p))
                .or(it.pivot)
                .unwrap_or([(bb[0][0] + bb[1][0]) * 0.5, (bb[0][1] + bb[1][1]) * 0.5]);
            let id = match &it.name {
                Some(n) => format!("{}#{n}", self.root),
                None => {
                    self.unnamed += 1;
                    format!("{}#{}", self.root, self.unnamed)
                }
            };
            self.pivots.insert(id.clone(), at);
            let starts = self.morph_start(it, &id);
            let mut parent = parent.to_string();
            let mut position = [at[0] - parent_at[0], at[1] - parent_at[1], 0.0];
            if it.name.is_some() {
                // A named part rests on `<id>.rest`, so its own position
                // tracks move it from where it was drawn.
                let rest = Node {
                    parent: Some(parent),
                    transform: Transform {
                        position,
                        ..Transform::default()
                    },
                    ..blank()
                };
                parent = format!("{id}.rest");
                position = [0.0; 3];
                self.d.nodes.push((parent.clone(), rest));
            }
            let mut node = Node {
                parent: Some(parent),
                transform: Transform {
                    position,
                    ..Transform::default()
                },
                opacity: it.opacity,
                clip: it.clip.map(|[lo, hi]| crate::Clip {
                    rect: [hi[0] - lo[0], hi[1] - lo[1]],
                    radius: 0.0,
                    offset: [(lo[0] + hi[0]) * 0.5 - at[0], (lo[1] + hi[1]) * 0.5 - at[1]],
                }),
                ..blank()
            };
            let (subs, fill, stroke, style, width, m, pattern) = match &it.kind {
                Kind::Group(items) => {
                    self.d.nodes.push((id.clone(), node));
                    for c in items {
                        self.item(c, &id, at);
                    }
                    if starts {
                        self.pending = None;
                    }
                    return;
                }
                Kind::Paint {
                    subs,
                    fill,
                    stroke,
                    style,
                    width,
                    m,
                    pattern,
                } => (subs, fill, stroke, style, *width, m, pattern),
            };
            self.add = style.add;
            // Fill and stroke: a group holding `.fill` and `.stroke` above it.
            let (fill_id, stroke_id) = if fill.is_some() && stroke.is_some() {
                self.d.nodes.push((id.clone(), node.clone()));
                node = Node {
                    parent: Some(id.clone()),
                    ..blank()
                };
                (format!("{id}.fill"), format!("{id}.stroke"))
            } else {
                (id.clone(), id.clone())
            };
            let rel = |p: &P| [p[0] - at[0], p[1] - at[1]];
            let morph = self.pending.as_mut().and_then(|(_, q)| q.pop_front());
            if starts {
                self.pending = None;
            }
            let rings = subs.iter().filter(|s| s.pts.len() >= 3).count();
            if morph.is_some() && (subs.len() > 1 || (fill.is_some() && rings != 1)) {
                let msg = format!("morph of `{id}`, which has more than one outline");
                issue(self.d, false, "svg_unsupported", msg, "morph single-outline shapes: split holes and extra subpaths into their own paths");
            } else if let Some(to) = morph {
                let s0 = &subs[0];
                let n = to
                    .iter()
                    .fold(s0.pts.len(), |n, t| n.max(t.pts.len()))
                    .clamp(3, 400);
                let base = resample(&s0.pts, s0.closed, n);
                let morph: Vec<Vec<P>> = to
                    .iter()
                    .map(|t| {
                        align(&base, resample(&t.pts, s0.closed, n), s0.closed)
                            .iter()
                            .map(rel)
                            .collect()
                    })
                    .collect();
                let pts: Vec<P> = base.iter().map(rel).collect();
                let src = self.pending_source(&id);
                if let Some(paint) = fill {
                    let mut n = node.clone();
                    n.opacity *= style.fill_op;
                    n.layer = self.next_layer();
                    let shape = Shape {
                        polygon: Some(pts.clone()),
                        morph: morph.clone(),
                        ..Shape::default()
                    };
                    self.paint(&fill_id, n, shape, paint, bb, m);
                    self.d.morphed.push((src.clone(), fill_id.clone()));
                }
                if let Some(paint) = stroke {
                    let mut n = node;
                    n.opacity *= style.stroke_op;
                    n.layer = self.next_layer();
                    let shape = Shape {
                        stroke: Some(width),
                        round: style.round,
                        polygon: s0.closed.then(|| pts.clone()),
                        line: (!s0.closed).then_some(pts),
                        morph,
                        ..Shape::default()
                    };
                    self.paint(&stroke_id, n, shape, paint, bb, m);
                    self.d.morphed.push((src, stroke_id.clone()));
                }
                return;
            }
            if let (Some(_), Some(pat)) = (fill, pattern) {
                self.pattern_fill(&fill_id, node.clone(), subs, style, pat, at, bb, m);
            } else if let Some(paint) = fill {
                let mut rings = subs
                    .iter()
                    .filter(|s| s.pts.len() >= 3)
                    .map(|s| s.pts.iter().map(rel).collect::<Vec<P>>());
                if let Some(first) = rings.next() {
                    let shape = Shape {
                        polygon: Some(first),
                        contours: rings.collect(),
                        evenodd: style.evenodd,
                        ..Shape::default()
                    };
                    let mut n = node.clone();
                    n.opacity *= style.fill_op;
                    n.layer = self.next_layer();
                    self.paint(&fill_id, n, shape, paint, bb, m);
                }
            }
            if let Some(paint) = stroke {
                let mut n = node;
                n.opacity *= style.stroke_op;
                n.layer = self.next_layer();
                // Extra subpaths hang under the first stroke.
                for (k, s) in subs.iter().enumerate() {
                    let mut pts: Vec<P> = s.pts.iter().map(rel).collect();
                    if style.square && !s.closed {
                        extend(&mut pts, width * 0.5);
                    }
                    let shape = Shape {
                        stroke: Some(width),
                        round: style.round,
                        polygon: s.closed.then(|| pts.clone()),
                        line: (!s.closed).then_some(pts),
                        ..Shape::default()
                    };
                    if k == 0 {
                        self.paint(&stroke_id, n.clone(), shape, paint, bb, m);
                    } else {
                        let child = Node {
                            parent: Some(stroke_id.clone()),
                            ..blank()
                        };
                        self.paint(&format!("{stroke_id}.{k}"), child, shape, paint, bb, m);
                    }
                }
            }
        }

        fn paint(
            &mut self,
            id: &str,
            mut node: Node,
            shape: Shape,
            paint: &Paint,
            bb: [P; 2],
            m: &Aff,
        ) {
            let mut material = self.material.clone();
            match paint {
                Paint::Url(g) => match self.rd.gradient(g, bb, m) {
                    Some(src) => {
                        let id = &safe(id);
                        let tex = Texture { src, size: None };
                        self.d.textures.push((id.to_string(), tex));
                        let map = TextureMap::new(id);
                        let mat = Material {
                            unlit: Some(true),
                            map: Some(map),
                            blend: self.add.then_some(crate::Blend::Add),
                            ..Material::default()
                        };
                        self.d.materials.push((id.to_string(), mat));
                        material = id.to_string();
                    }
                    None => node.color = Some(Color::BLACK),
                },
                Paint::Color(c) => {
                    node.color = Some(*c);
                    if self.add {
                        material = self.add_material();
                    }
                }
                Paint::None => {}
            }
            node.mesh = Some(Mesh {
                geometry: Geometry::Shape(shape),
                material: Some(material),
                cast_shadows: false,
                receive_shadows: false,
                instances: None,
                skin: None,
                billboard: None,
                wind: false,
            });
            self.d.nodes.push((id.to_string(), node));
        }
    }

    /// The `(colour, vertices, triangles)` entry for `c`, added if new.
    fn slot(out: &mut Vec<(Color, Vec<P>, Vec<f32>)>, c: Color) -> usize {
        match out.iter().position(|(o, _, _)| *o == c) {
            Some(k) => k,
            None => {
                out.push((c, Vec::new(), Vec::new()));
                out.len() - 1
            }
        }
    }

    /// A visible, opaque node to fill in.
    fn blank() -> Node {
        Node {
            visible: true,
            opacity: 1.0,
            interactive: true,
            ..Node::default()
        }
    }

    /// A material or texture name for a part: those ids allow only
    /// `[A-Za-z0-9_-]`.
    fn safe(id: &str) -> String {
        id.chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .take(64)
            .collect()
    }

    /// The first outline of every shape in `items`, in document order.
    fn leaves(items: &[Item], out: &mut Vec<Sub>) {
        for it in items {
            match &it.kind {
                Kind::Group(kids) => leaves(kids, out),
                Kind::Paint { subs, .. } => out.extend(subs.first().cloned()),
            }
        }
    }

    /// `n` points spaced evenly along an outline.
    fn resample(pts: &[P], closed: bool, n: usize) -> Vec<P> {
        let mut ring = pts.to_vec();
        if closed && ring.len() > 1 {
            ring.push(ring[0]);
        }
        let mut at = vec![0.0f32];
        for w in ring.windows(2) {
            at.push(at[at.len() - 1] + len(sub(w[1], w[0])));
        }
        let total = at[at.len() - 1];
        if ring.len() < 2 || total <= 0.0 {
            return vec![pts.first().copied().unwrap_or_default(); n];
        }
        let step = total / if closed { n } else { n - 1 } as f32;
        let mut seg = 0;
        (0..n)
            .map(|i| {
                let d = (i as f32 * step).min(total);
                while seg + 2 < at.len() && at[seg + 1] < d {
                    seg += 1;
                }
                let t = (d - at[seg]) / (at[seg + 1] - at[seg]).max(1e-9);
                let (a, b) = (ring[seg], ring[seg + 1]);
                [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
            })
            .collect()
    }

    /// Turn a closed target to run the same way as `base` and start at the
    /// point that keeps the morph's paths shortest.
    fn align(base: &[P], mut t: Vec<P>, closed: bool) -> Vec<P> {
        if !closed {
            return t;
        }
        let area = |p: &[P]| {
            (0..p.len()).fold(0.0, |a, i| {
                let (u, v) = (p[i], p[(i + 1) % p.len()]);
                a + u[0] * v[1] - v[0] * u[1]
            })
        };
        if area(base) * area(&t) < 0.0 {
            t.reverse();
        }
        let n = t.len();
        let cost = |k: usize| {
            (0..n).fold(0.0, |c, i| {
                let d = sub(base[i], t[(i + k) % n]);
                c + d[0] * d[0] + d[1] * d[1]
            })
        };
        let best = (0..n)
            .min_by(|&a, &b| cost(a).total_cmp(&cost(b)))
            .unwrap_or(0);
        t.rotate_left(best);
        t
    }

    /// Add points so no segment is longer than `step` (so skins bend it).
    fn densify(pts: &mut Vec<P>, step: f32, closed: bool) {
        if step <= 0.0 || pts.len() < 2 {
            return;
        }
        let mut out = Vec::with_capacity(pts.len());
        let n = pts.len();
        for i in 0..n - usize::from(!closed) {
            let (a, b) = (pts[i], pts[(i + 1) % n]);
            let k = ((len(sub(b, a)) / step).ceil() as usize).clamp(1, 64);
            for j in 0..k {
                let t = j as f32 / k as f32;
                out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        if !closed {
            out.push(pts[n - 1]);
        }
        *pts = out;
    }

    /// Lengthen an open polyline by `by` at both ends (square caps).
    fn extend(p: &mut [P], by: f32) {
        let n = p.len();
        for (a, b) in [(0, 1), (n - 1, n - 2)] {
            let d = sub(p[a], p[b]);
            let l = len(d).max(1e-9);
            p[a] = [p[a][0] + d[0] / l * by, p[a][1] + d[1] / l * by];
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn draw(src: &str) -> Drawing {
            let svg = Svg {
                src: src.into(),
                width: Some(100.0),
                anchor: [0.0, 0.0],
                ..Svg::default()
            };
            expand("d", &svg, &BTreeMap::new())
        }

        fn node<'a>(d: &'a Drawing, id: &str) -> &'a Node {
            let ids: Vec<_> = d.nodes.iter().map(|n| n.0.as_str()).collect();
            let found = d.nodes.iter().find(|(n, _)| n == id);
            &found.unwrap_or_else(|| panic!("no {id} in {ids:?}")).1
        }

        fn shape<'a>(d: &'a Drawing, id: &str) -> &'a Shape {
            match &node(d, id).mesh.as_ref().unwrap().geometry {
                Geometry::Shape(s) => s,
                _ => panic!("{id} is not a shape"),
            }
        }

        #[test]
        fn with_overrides_merge_into_parts_and_report_bad_fields() {
            let svg = Svg {
                src: r#"<svg viewBox="0 0 100 100"><rect id="a" width="10" height="10"/><rect id="b" width="10" height="10"/></svg>"#.into(),
                width: Some(100.0),
                anchor: [0.0, 0.0],
                ..Svg::default()
            };
            let with = BTreeMap::from([
                ("a".to_string(), serde_json::json!({"visible": false})),
                ("b".to_string(), serde_json::json!({"visible": "no"})),
            ]);
            let d = expand("d", &svg, &with);
            assert!(!node(&d, "d#a").visible);
            assert!(node(&d, "d#b").visible);
            let bad: Vec<_> = d
                .issues
                .iter()
                .filter(|i| i.2.contains("`with.b`"))
                .collect();
            assert_eq!(bad.len(), 1, "{:?}", d.issues);
            assert!(bad[0].0 && bad[0].2.contains("visible"), "{:?}", bad[0]);
        }

        #[test]
        fn paths_flatten_with_every_command() {
            let d = draw(
                r#"<svg viewBox="0 0 100 100"><path id="p" d="M10 10h20v20H10z m40 0 l10 0 c0 5 5 10 10 10 s10-5 10-10 q5 5 10 0 t10 0 a5 5 0 0 1 10 0 Z"/></svg>"#,
            );
            assert!(d.issues.is_empty(), "{:?}", d.issues);
            let s = shape(&d, "d#p");
            assert_eq!(s.polygon.as_ref().unwrap().len(), 4);
            assert_eq!(s.contours.len(), 1);
            assert!(s.contours[0].len() > 20);
        }

        #[test]
        fn ids_become_nodes_with_pivots_layers_and_colours() {
            let d = draw(
                r##"<svg viewBox="0 0 100 100"><style>.skin{fill:#f0c090}</style>
                <g id="arm" data-pivot="10 10" transform="translate(5 0)">
                  <rect id="upper" class="skin" x="10" y="10" width="10" height="40"/>
                  <circle cx="15" cy="55" r="5" fill="red" stroke="black" stroke-width="2"/>
                </g></svg>"##,
            );
            // Pivot (10, 10) after translate(5, 0); y flips. The part
            // itself sits at zero on its `.rest` node.
            assert_eq!(
                node(&d, "d#arm.rest").transform.position,
                [15.0, -10.0, 0.0]
            );
            assert_eq!(node(&d, "d#arm").transform.position, [0.0; 3]);
            let upper = node(&d, "d#upper");
            assert_eq!(upper.parent.as_deref(), Some("d#upper.rest"));
            assert_eq!(node(&d, "d#upper.rest").parent.as_deref(), Some("d#arm"));
            assert_eq!(upper.color.unwrap().to_hex(), "#f0c090");
            assert_eq!(upper.layer, 1);
            // Fill and stroke: a group holding both, the stroke above.
            assert_eq!(node(&d, "d#1.fill").layer, 2);
            assert_eq!(node(&d, "d#1.stroke").layer, 3);
            assert_eq!(shape(&d, "d#1.stroke").stroke, Some(2.0));
        }

        #[test]
        fn gradients_map_to_css_over_the_bounding_box() {
            let d = draw(
                r##"<svg viewBox="0 0 100 100"><defs>
                <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="100%" stop-color="#000" stop-opacity="0.5"/></linearGradient>
                <radialGradient id="r"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></radialGradient></defs>
                <rect id="a" width="50" height="20" fill="url(#g)"/><circle id="b" cx="70" cy="70" r="10" fill="url(#r)"/></svg>"##,
            );
            let tex = |id: &str| &d.textures.iter().find(|(n, _)| n == id).unwrap().1.src;
            assert_eq!(
                tex("d_a"),
                "linear-gradient(180.00deg, #ffffff 0.00%, #00000080 100.00%)"
            );
            assert_eq!(
                tex("d_b"),
                "radial-gradient(at 50.00% 50.00%, #ff0000 0.00%, #0000ff 100.00%)"
            );
            assert!(crate::Gradient::parse(tex("d_a")).unwrap().is_ok());
        }

        #[test]
        fn patterns_tile_inside_the_outline() {
            let d = draw(
                r##"<svg viewBox="0 0 100 100"><defs>
                <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse">
                  <rect width="10" height="10" fill="#204080"/>
                  <path d="M0 5 H10" stroke="#ffffff" stroke-width="2"/>
                  <circle cx="5" cy="1" r="1" fill="#ff0000"/>
                </pattern></defs>
                <rect id="a" x="10" y="10" width="40" height="30" fill="url(#hatch)"/></svg>"##,
            );
            assert!(d.issues.is_empty(), "{:?}", d.issues);
            // The full-tile rect is the background; one mesh per colour.
            assert_eq!(node(&d, "d#a").color.unwrap().to_hex(), "#204080");
            let ids: Vec<_> = d.nodes.iter().map(|n| n.0.as_str()).collect();
            let mut meshes = 0;
            for id in ids.iter().filter(|i| i.contains(".pattern")) {
                let s = shape(&d, id);
                assert!(
                    !s.triangles.is_empty() && s.triangles.len() % 3 == 0,
                    "{id}"
                );
                assert!(s.vertices.len() >= 3);
                meshes += 1;
            }
            assert_eq!(meshes, 2, "{ids:?}");
        }

        #[test]
        fn screen_blend_makes_additive_shapes() {
            let d = draw(
                r##"<svg viewBox="0 0 100 100"><g style="mix-blend-mode:screen"><circle id="glow" cx="50" cy="50" r="20" fill="#ffa040"/></g><rect id="solid" width="10" height="10"/></svg>"##,
            );
            let mat = |id: &str| {
                node(&d, id)
                    .mesh
                    .as_ref()
                    .unwrap()
                    .material
                    .clone()
                    .unwrap_or_default()
            };
            let add = mat("d#glow");
            assert!(add.ends_with("_add"), "{add}");
            let m = &d.materials.iter().find(|(n, _)| *n == add).unwrap().1;
            assert_eq!(m.blend, Some(crate::Blend::Add));
            assert!(!mat("d#solid").ends_with("_add"));
        }

        #[test]
        fn bad_references_are_reported() {
            let svg = Svg {
                src: r#"<svg viewBox="0 0 10 10"><rect id="arm" width="5" height="5"/><text>hi</text></svg>"#.into(),
                bones: BTreeMap::from([("amr".to_string(), SvgBone::default())]),
                ..Svg::default()
            };
            let d = expand("d", &svg, &BTreeMap::new());
            let codes: Vec<_> = d.issues.iter().map(|i| i.1).collect();
            assert_eq!(codes, ["svg_unsupported", "svg_unknown_id"]);
            assert!(d.issues[1].3.contains("`arm`"));
            assert_eq!(draw("<svg").issues[0].1, "svg_parse");
            assert_eq!(draw("hero.svg").issues[0].1, "svg_parse");
        }

        #[test]
        fn a_bone_can_hang_from_a_part_that_is_not_a_bone() {
            let svg = Svg {
                src: r#"<svg viewBox="0 0 10 10"><g id="string"><g id="bob"><rect width="2" height="2"/></g></g><rect id="post" width="1" height="1"/></svg>"#.into(),
                bones: BTreeMap::from([(
                    "bob".to_string(),
                    SvgBone {
                        parent: Some("post".into()),
                        ..SvgBone::default()
                    },
                )]),
                ..Svg::default()
            };
            let d = expand("d", &svg, &BTreeMap::new());
            assert!(d.issues.is_empty(), "{:?}", d.issues);
            assert_eq!(node(&d, "d#bob.rest").parent.as_deref(), Some("d#post"));
        }

        #[test]
        fn bones_rehang_under_their_parent() {
            let bone = |x: f32, parent: Option<&str>| SvgBone {
                pivot: Some([x, 0.0]),
                parent: parent.map(str::to_string),
                ..SvgBone::default()
            };
            let svg = Svg {
                src: r#"<svg viewBox="0 0 100 100"><rect id="fore" width="10" height="10"/><rect id="hand" x="20" width="10" height="10"/></svg>"#.into(),
                width: Some(100.0),
                anchor: [0.0, 0.0],
                bones: BTreeMap::from([
                    ("fore".to_string(), bone(0.0, None)),
                    ("hand".to_string(), bone(20.0, Some("fore"))),
                ]),
                ..Svg::default()
            };
            let d = expand("d", &svg, &BTreeMap::new());
            assert!(d.issues.is_empty(), "{:?}", d.issues);
            let hand = node(&d, "d#hand.rest");
            assert_eq!(hand.parent.as_deref(), Some("d#fore"));
            assert_eq!(hand.transform.position, [20.0, 0.0, 0.0]);
        }

        #[test]
        fn limbs_skin_their_shapes_and_bend_through_joints() {
            let scene = crate::Scene::from_json(r##"{"nodes": {"d": {"svg": {
                "src": "<svg viewBox='0 0 100 100'><g id='arm' data-pivot='10 50'><path d='M0 50 L90 50' stroke='blue' stroke-width='8' fill='none'/><g id='hand'><circle cx='90' cy='50' r='5'/></g></g><path id='stick' d='M0 0 L50 0' stroke='red' fill='none'/></svg>",
                "width": 100, "anchor": [0, 0],
                "bones": {"arm": {"base": [0, 50], "joints": [[50, 50], [90, 50]]}, "hand": {"parent": "arm"},
                          "stick": {"joints": [[25, 0]]}}}}},
                "timeline": {"duration": 1, "tracks": {
                  "b": {"target": "d#arm", "property": "bend", "keyframes": [{"t": 0, "value": 0}, {"t": 1, "value": 60}]},
                  "s": {"target": "d#stick", "property": "bend", "keyframes": [{"t": 0, "value": 0}, {"t": 1, "value": 10}]}}}}"##).unwrap();
            let ex = crate::prefab::expand(&scene);
            assert!(ex.issues.is_empty(), "{:?}", ex.issues);
            let s = &ex.scene;
            let mesh = |id: &str| s.nodes[id].mesh.clone().unwrap();
            let sleeve = s
                .nodes
                .iter()
                .find(|(_, n)| n.parent.as_deref() == Some("d#arm") && n.mesh.is_some())
                .unwrap()
                .1;
            let skin = sleeve.mesh.as_ref().unwrap().skin.as_ref().unwrap();
            assert_eq!(
                skin.bones,
                ["d#arm.base", "d#arm", "d#arm.joint1", "d#arm.joint2"]
            );
            let Geometry::Shape(sh) = &sleeve.mesh.as_ref().unwrap().geometry else {
                panic!()
            };
            assert!(
                sh.line.as_ref().unwrap().len() > 10,
                "densified for bending"
            );
            // The hand is its own bone: rigid, hanging from the wrist joint.
            assert!(s
                .nodes
                .values()
                .filter(|n| n.parent.as_deref() == Some("d#hand"))
                .all(|n| n.mesh.as_ref().is_none_or(|m| m.skin.is_none())));
            let hand = &s.nodes["d#hand.rest"];
            assert_eq!(hand.parent.as_deref(), Some("d#arm.joint2"));
            assert_eq!(s.nodes["d#arm.joint1"].transform.position, [40.0, 0.0, 0.0]);
            // A single-shape limb moves its shape to a skinned child.
            assert!(s.nodes["d#stick"].mesh.is_none());
            assert_eq!(
                mesh("d#stick.shape").skin.unwrap().bones,
                ["d#stick", "d#stick.joint1"]
            );
            // bend: equal shares of rotation on the joints after the part.
            let t = &s.timeline.tracks;
            assert_eq!(t["b"].target, "d#arm.joint1");
            assert_eq!(t["b.bend.1"].target, "d#arm.joint2");
            assert_eq!(
                t["b.bend.1"].keyframes[1].value,
                crate::AnimValue::Vec3([0.0, 0.0, 30.0])
            );
            assert_eq!(
                t["s"].keyframes[1].value,
                crate::AnimValue::Vec3([0.0, 0.0, 10.0])
            );
            // Bending something that is not a limb is an error.
            let bad = crate::Scene::from_json(r#"{"nodes": {"a": {}}, "timeline": {"duration": 1, "tracks": {"x": {"target": "a", "property": "bend", "keyframes": [{"t": 0, "value": 0}]}}}}"#).unwrap();
            let codes: Vec<_> = crate::prefab::expand(&bad)
                .issues
                .into_iter()
                .map(|i| i.code)
                .collect();
            assert_eq!(codes, ["bend_without_joints"]);
        }

        #[test]
        fn morphs_resample_any_outlines_and_retarget_tracks() {
            let scene = crate::Scene::from_json(r##"{"nodes": {"d": {"svg": {
                "src": "<svg viewBox='0 0 100 100'><defs><circle id='o' cx='50' cy='50' r='20'/><g id='pair-b'><rect width='5' height='5'/><circle cx='90' cy='90' r='5'/></g></defs><rect id='sq' x='30' y='30' width='40' height='40' fill='red' stroke='black'/><g id='pair'><circle cx='10' cy='10' r='5'/><rect x='80' y='80' width='9' height='9'/></g></svg>",
                "width": 100, "morph": {"sq": ["o"], "pair": ["pair-b"]}}}},
                "timeline": {"duration": 1, "tracks": {
                  "m": {"target": "d#sq", "property": "morph", "keyframes": [{"t": 0, "value": 0}, {"t": 1, "value": 1}]},
                  "p": {"target": "d#pair", "property": "morph", "keyframes": [{"t": 0, "value": 0}, {"t": 1, "value": 1}]}}}}"##).unwrap();
            let ex = crate::prefab::expand(&scene);
            assert!(ex.issues.is_empty(), "{:?}", ex.issues);
            let s = &ex.scene;
            let shape = |id: &str| match &s.nodes[id].mesh.as_ref().unwrap().geometry {
                Geometry::Shape(s) => s.clone(),
                _ => panic!(),
            };
            let sq = shape("d#sq.fill");
            assert_eq!(sq.morph.len(), 1);
            assert_eq!(sq.morph[0].len(), sq.polygon.as_ref().unwrap().len());
            // At 1, every point lies on the circle.
            for p in sq.morphed(1.0).polygon.unwrap() {
                assert!(
                    ((p[0] * p[0] + p[1] * p[1]).sqrt() - 20.0).abs() < 0.5,
                    "{p:?}"
                );
            }
            assert_eq!(shape("d#sq.stroke").morph.len(), 1);
            let t = &s.timeline.tracks;
            assert_eq!(t["m"].target, "d#sq.fill");
            assert_eq!(t["m.1"].target, "d#sq.stroke");
            assert_eq!(t["p"].target, "d#1");
            assert_eq!(t["p.1"].target, "d#2");
            assert_eq!(shape("d#2").morph.len(), 1);
            // Mismatched groups warn instead of morphing.
            let d = expand("d", &Svg { morph: BTreeMap::from([("pair".into(), vec!["o".into()])]), ..Svg {
                src: r#"<svg viewBox="0 0 10 10"><defs><circle id="o" r="2"/></defs><g id="pair"><circle r="1"/><circle cx="5" r="1"/></g></svg>"#.into(), ..Svg::default() } }, &BTreeMap::new());
            assert_eq!(d.issues.len(), 1, "{:?}", d.issues);
            assert_eq!(d.issues[0].1, "svg_unsupported");
        }
    }
}
