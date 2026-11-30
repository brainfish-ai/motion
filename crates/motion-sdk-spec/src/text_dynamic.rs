//! Text whose content changes over time: number counters, scramble /
//! glitch reveals and word swaps (motion-graphics staples).
//!
//! ```json
//! {"text": {"content": "$347", "dynamic": {"counter": {"to": 347, "prefix": "$", "duration": 0.8}}}}
//! {"text": {"content": "was never this easy", "dynamic": {"scramble": {"start": 0.2, "duration": 0.6}}}}
//! {"text": {"content": "skip the math", "dynamic": {"swap": {"words": ["skip the math", "skip the hassle"], "every": 0.7}}}}
//! ```

use std::fmt::Write;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::Easing;

/// How a text node's content changes over time (overrides `content` while
/// it plays; `content` is still the layout used for sizing).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum TextDynamic {
    /// Count from `from` to `to`, e.g. a price ticking up.
    Counter(Counter),
    /// Random characters that resolve into `content` left to right.
    Scramble(Scramble),
    /// Cycle through whole strings; the entrance animation replays on each.
    Swap(Swap),
}

/// A number counting from `from` to `to`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Counter {
    /// Starting value.
    #[serde(default)]
    pub from: f64,
    /// Final value, held once the count ends.
    pub to: f64,
    /// Seconds.
    #[serde(default)]
    pub start: f64,
    /// Seconds.
    #[serde(default = "one")]
    pub duration: f64,
    /// How the count speeds up and slows down (ease-out by default).
    #[serde(default = "ease_out")]
    pub easing: Easing,
    /// Digits after the decimal point.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub decimals: u32,
    /// Put this between thousands, e.g. `","` for `12,500`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub separator: String,
    /// Text before the number, e.g. `"$"`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub prefix: String,
    /// Text after the number, e.g. `"%"`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub suffix: String,
}

/// Random characters resolving into `content`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Scramble {
    /// Seconds.
    #[serde(default)]
    pub start: f64,
    /// Seconds until the last character settles.
    #[serde(default = "one")]
    pub duration: f64,
    /// Characters to flicker through.
    #[serde(default = "charset", skip_serializing_if = "is_charset")]
    pub charset: String,
    /// Flicker changes per second.
    #[serde(default = "rate")]
    pub rate: f64,
    /// Keep flickering this share of characters forever (0 = all settle):
    /// a permanent glitch ticker.
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub glitch: f32,
}

/// Whole strings shown one after another.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Swap {
    /// The strings, in order (the first shows from `start`).
    pub words: Vec<String>,
    /// Seconds when the second word appears is `start + every`.
    #[serde(default)]
    pub start: f64,
    /// Seconds per word.
    #[serde(default = "one")]
    pub every: f64,
    /// Start over after the last word (otherwise it stays).
    #[serde(default, rename = "loop", skip_serializing_if = "std::ops::Not::not")]
    pub repeat: bool,
}

fn one() -> f64 {
    1.0
}
fn rate() -> f64 {
    24.0
}
fn ease_out() -> Easing {
    Easing::EaseOutCubic
}
fn charset() -> String {
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$%#&@".into()
}
fn is_charset(s: &String) -> bool {
    *s == charset()
}
fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}

fn hash(mut x: u32) -> u32 {
    x = (x ^ 61) ^ (x >> 16);
    x = x.wrapping_mul(9);
    x ^= x >> 4;
    x = x.wrapping_mul(0x27d4_eb2d);
    x ^ (x >> 15)
}

impl TextDynamic {
    /// Write the content at time `t` into `out` (cleared first). Returns
    /// when the current string appeared if the entrance animation should
    /// replay from there (swaps after the first word).
    pub fn content(&self, base: &str, t: f64, out: &mut String) -> Option<f64> {
        out.clear();
        match self {
            TextDynamic::Counter(c) => {
                let k = if c.duration > 0.0 {
                    ((t - c.start) / c.duration).clamp(0.0, 1.0)
                } else if t >= c.start {
                    1.0
                } else {
                    0.0
                };
                let v = c.from + (c.to - c.from) * c.easing.eval(k as f32) as f64;
                out.push_str(&c.prefix);
                let at = out.len();
                let _ = write!(out, "{:.*}", c.decimals as usize, v);
                if !c.separator.is_empty() {
                    let digits_start = at + usize::from(out[at..].starts_with('-'));
                    let int_end = out[at..].find('.').map_or(out.len(), |i| at + i);
                    let mut i = int_end;
                    while i > digits_start + 3 {
                        i -= 3;
                        out.insert_str(i, &c.separator);
                    }
                }
                out.push_str(&c.suffix);
                None
            }
            TextDynamic::Scramble(s) => {
                let chars: Vec<char> = s.charset.chars().collect();
                let n = base.chars().filter(|c| !c.is_whitespace()).count().max(1);
                let step = ((t - s.start).max(0.0) * s.rate) as u32;
                let progress = if s.duration > 0.0 {
                    ((t - s.start) / s.duration).clamp(0.0, 1.0)
                } else {
                    1.0
                };
                let settled = if t < s.start {
                    0
                } else {
                    (progress * n as f64).floor() as usize
                };
                let mut k = 0usize;
                for (i, ch) in base.chars().enumerate() {
                    if ch.is_whitespace() {
                        out.push(ch);
                        continue;
                    }
                    let h = hash((i as u32 * 0x9e37) ^ step.wrapping_mul(0x85eb_ca6b));
                    let glitching = s.glitch > 0.0
                        && (hash(i as u32 ^ 0xabcd) % 1000) as f32 / 1000.0 < s.glitch;
                    if (k < settled && !glitching) || chars.is_empty() {
                        out.push(ch);
                    } else {
                        out.push(chars[h as usize % chars.len()]);
                    }
                    k += 1;
                }
                None
            }
            TextDynamic::Swap(w) => {
                if w.words.is_empty() {
                    out.push_str(base);
                    return None;
                }
                let raw = if w.every > 0.0 {
                    ((t - w.start) / w.every).floor().max(0.0) as usize
                } else {
                    0
                };
                let i = if w.repeat {
                    raw % w.words.len()
                } else {
                    raw.min(w.words.len() - 1)
                };
                out.push_str(&w.words[i]);
                (raw > 0 && (w.repeat || raw < w.words.len()))
                    .then_some(w.start + raw as f64 * w.every)
            }
        }
    }

    /// Every string it can show, or the characters it can use, so glyphs
    /// can be rasterised and buffers sized up front.
    pub fn candidates(&self, base: &str) -> Vec<String> {
        match self {
            TextDynamic::Counter(c) => {
                let mut a = String::new();
                let mut b = String::new();
                let mut s = self.clone();
                if let TextDynamic::Counter(cc) = &mut s {
                    cc.easing = Easing::Linear;
                }
                s.content(base, c.start, &mut a);
                s.content(base, c.start + c.duration.max(0.0) + 1.0, &mut b);
                vec![a, b, format!("-0123456789.{}", c.separator)]
            }
            TextDynamic::Scramble(s) => vec![base.to_string(), s.charset.clone()],
            TextDynamic::Swap(w) => w.words.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dynamic(json: &str) -> TextDynamic {
        serde_json::from_str(json).unwrap()
    }

    fn at(d: &TextDynamic, base: &str, t: f64) -> String {
        let mut s = String::new();
        d.content(base, t, &mut s);
        s
    }

    #[test]
    fn counter_eases_formats_and_groups() {
        let d = dynamic(
            r#"{"counter": {"to": 12500, "prefix": "$", "separator": ",", "easing": "linear"}}"#,
        );
        assert_eq!(at(&d, "", 0.0), "$0");
        assert_eq!(at(&d, "", 0.5), "$6,250");
        assert_eq!(at(&d, "", 2.0), "$12,500");
        let d = dynamic(
            r#"{"counter": {"from": 1, "to": 2, "decimals": 2, "suffix": "x", "start": 1}}"#,
        );
        assert_eq!(at(&d, "", 0.0), "1.00x");
        assert_eq!(at(&d, "", 9.0), "2.00x");
    }

    #[test]
    fn scramble_settles_left_to_right_and_is_deterministic() {
        let d = dynamic(r##"{"scramble": {"duration": 1, "charset": "#"}}"##);
        assert_eq!(at(&d, "ab cd", 0.0), "## ##");
        assert_eq!(at(&d, "ab cd", 0.5), "ab ##");
        assert_eq!(at(&d, "ab cd", 1.0), "ab cd");
        let d = dynamic(r#"{"scramble": {"duration": 1}}"#);
        assert_eq!(at(&d, "hello", 0.3), at(&d, "hello", 0.3));
        let g = dynamic(r#"{"scramble": {"duration": 0, "glitch": 1, "charset": "%"}}"#);
        assert_eq!(at(&g, "99", 5.0), "%%");
    }

    #[test]
    fn swap_steps_and_replays_the_entrance() {
        let d = dynamic(r#"{"swap": {"words": ["a", "b"], "every": 1, "start": 1}}"#);
        let mut s = String::new();
        assert_eq!(d.content("", 0.5, &mut s), None);
        assert_eq!(s, "a");
        assert_eq!(d.content("", 2.2, &mut s), Some(2.0));
        assert_eq!(s, "b");
        assert_eq!(d.content("", 9.0, &mut s), None);
        assert_eq!(s, "b");
        assert_eq!(d.candidates(""), ["a", "b"]);
    }
}
