//! Mouth cues from phoneme timings, for `timeline.lipsync` with
//! `coarticulation: dominance`.
//!
//! Timings come from a TTS engine or a voice track's own phone list (JSON),
//! from Montreal Forced Aligner (a Praat TextGrid) or from Rhubarb Lip
//! Sync's recognizer log. Each phone becomes a viseme with its own jaw
//! opening (vowel height, stress and loudness: the jaw and the lips are
//! separate, as in JALI, Edwards et al. 2016, "JALI: an animator-centric
//! viseme model for expressive lip synchronization", ACM TOG 35(4)), and
//! its own timing: closures and labiodentals are quick, rounding starts
//! early. Stressed vowels become accents, with the pitch rise into them.

use motion_sdk_spec::{Accent, Cue, Viseme};

use crate::audio::Wav;
use crate::lipsync::{energy, estimate, mono, pitch, FRAMES};

/// One timed sound.
#[derive(Debug, Clone, PartialEq)]
pub struct Phone {
    /// ARPABET with an optional stress digit (`AH0`, `OW1`), or a TTS
    /// engine's own symbol (`o`, `ae`, `_`).
    pub phone: String,
    pub start: f64,
    pub end: f64,
}

/// Phone timings from a JSON list (`[{"phone", "start", "end"}]`), a
/// TextGrid with a `phones` tier, or a Rhubarb Lip Sync log
/// (`--logLevel debug`).
pub fn read(text: &str) -> Result<Vec<Phone>, String> {
    let t = text.trim_start();
    let mut list = if t.contains("##phone[") {
        from_rhubarb_log(t)
    } else if t.contains("IntervalTier") {
        from_textgrid(t)?
    } else if t.starts_with('[') || t.starts_with('{') {
        from_json(t)?
    } else {
        return Err("not a phone list: expected JSON, a TextGrid or a Rhubarb log".into());
    };
    list.retain(|p| p.end > p.start && p.start.is_finite());
    list.sort_by(|a, b| a.start.total_cmp(&b.start));
    if list.is_empty() {
        return Err("no phones".into());
    }
    Ok(list)
}

fn from_json(text: &str) -> Result<Vec<Phone>, String> {
    let v: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let list = v
        .as_array()
        .or_else(|| v["phones"].as_array())
        .ok_or("expected a list of phones")?;
    list.iter()
        .map(|p| {
            Ok(Phone {
                phone: p["phone"].as_str().ok_or("phone without `phone`")?.into(),
                start: p["start"].as_f64().ok_or("phone without `start`")?,
                end: p["end"].as_f64().ok_or("phone without `end`")?,
            })
        })
        .collect()
}

/// The `phones` tier of a long-format Praat TextGrid.
fn from_textgrid(text: &str) -> Result<Vec<Phone>, String> {
    let mut out = Vec::new();
    let mut in_phones = false;
    let (mut xmin, mut xmax) = (None, None);
    for line in text.lines().map(str::trim) {
        if line.starts_with("name =") {
            in_phones = line.contains("\"phones\"");
            continue;
        }
        if !in_phones {
            continue;
        }
        let value = |l: &str| l.split_once('=').map(|(_, v)| v.trim().to_string());
        if line.starts_with("xmin =") {
            xmin = value(line).and_then(|v| v.parse::<f64>().ok());
        } else if line.starts_with("xmax =") {
            xmax = value(line).and_then(|v| v.parse::<f64>().ok());
        } else if line.starts_with("text =") {
            let label = value(line)
                .unwrap_or_default()
                .trim_matches('"')
                .to_string();
            if let (Some(a), Some(b)) = (xmin.take(), xmax.take()) {
                out.push(Phone {
                    phone: if label.is_empty() {
                        "sil".into()
                    } else {
                        label
                    },
                    start: a,
                    end: b,
                });
            }
        }
    }
    if out.is_empty() {
        return Err("no `phones` tier in the TextGrid".into());
    }
    Ok(out)
}

/// `##phone[1.02-1.11]: HH` lines of a Rhubarb Lip Sync log.
fn from_rhubarb_log(text: &str) -> Vec<Phone> {
    text.lines()
        .filter_map(|l| {
            let rest = &l[l.find("##phone[")? + 8..];
            let (span, phone) = rest.split_once("]:")?;
            let (a, b) = span.split_once('-')?;
            Some(Phone {
                phone: phone.trim().into(),
                start: a.parse().ok()?,
                end: b.parse().ok()?,
            })
        })
        .collect()
}

/// A phone as ARPABET (without stress) and its stress, if marked.
fn arpabet(p: &str) -> (String, Option<u8>) {
    let stress = p
        .chars()
        .last()
        .and_then(|c| c.to_digit(10))
        .map(|d| d as u8);
    let base = p.trim_end_matches(|c: char| c.is_ascii_digit());
    // Single-letter symbols some TTS voices use for their own phone lists.
    let up = match base {
        "_" | "" | "pau" | "sp" | "sil" => "SIL",
        // Speech the aligner could not place (an unknown word, or a
        // recogniser that heard noise).
        "spn" | "Noise" | "noise" | "[UM]" => "UNK",
        "a" => "AA",
        "ae" => "AE",
        "e" => "EH",
        "i" => "IY",
        "o" => "OW",
        "u" => "UW",
        "h" => "HH",
        "y" => "Y",
        "j" => "JH",
        "c" => "K",
        "x" => "K",
        "q" => "K",
        other => return (other.to_ascii_uppercase(), stress),
    };
    (up.into(), stress)
}

fn is_vowel(p: &str) -> bool {
    matches!(
        p,
        "AA" | "AE"
            | "AH"
            | "AO"
            | "AW"
            | "AY"
            | "EH"
            | "ER"
            | "EY"
            | "IH"
            | "IY"
            | "OW"
            | "OY"
            | "UH"
            | "UW"
    )
}

/// Viseme and jaw opening (0..1) of a monophthong or consonant; how wide
/// the jaw opens per vowel follows vowel height.
fn shape(p: &str) -> (Viseme, f32) {
    match p {
        "M" | "B" | "P" => (Viseme::A, 0.0),
        "F" | "V" => (Viseme::G, 0.05),
        "UW" => (Viseme::F, 0.12),
        "W" => (Viseme::F, 0.1),
        "OW" => (Viseme::E, 0.3),
        "UH" => (Viseme::E, 0.25),
        "AO" => (Viseme::E, 0.45),
        "ER" => (Viseme::E, 0.25),
        "R" => (Viseme::E, 0.15),
        "SH" | "ZH" | "CH" | "JH" => (Viseme::E, 0.1),
        "AA" => (Viseme::D, 0.7),
        "AE" => (Viseme::C, 0.55),
        "AH" => (Viseme::C, 0.45),
        "EH" => (Viseme::C, 0.4),
        "IH" => (Viseme::B, 0.2),
        "IY" => (Viseme::B, 0.12),
        "Y" => (Viseme::B, 0.1),
        "S" | "Z" | "T" | "D" | "N" => (Viseme::B, 0.08),
        "K" | "G" | "NG" => (Viseme::B, 0.15),
        "L" => (Viseme::H, 0.2),
        "TH" | "DH" => (Viseme::H, 0.1),
        "SIL" => (Viseme::X, 0.0),
        _ => (Viseme::B, 0.12),
    }
}

/// A typical jaw opening for a viseme with no phone behind it.
fn open_of(v: Viseme) -> f32 {
    match v {
        Viseme::A | Viseme::X => 0.0,
        Viseme::B => 0.12,
        Viseme::C => 0.4,
        Viseme::D => 0.65,
        Viseme::E => 0.3,
        Viseme::F => 0.12,
        Viseme::G => 0.05,
        Viseme::H => 0.2,
    }
}

/// A diphthong as two targets, and where the second starts (share of the
/// sound).
fn glide(p: &str) -> Option<(&'static str, &'static str, f64)> {
    match p {
        "AY" => Some(("AA", "IY", 0.6)),
        "AW" => Some(("AA", "UW", 0.6)),
        "EY" => Some(("EH", "IY", 0.6)),
        "OY" => Some(("AO", "IY", 0.6)),
        "OW" => Some(("OW", "UW", 0.6)),
        _ => None,
    }
}

/// `(lead, attack, release)` seconds per viseme: closures and the lip on
/// the teeth are quick; rounding starts well ahead of its vowel, up to
/// several consonants early (Benguerel and Cowan 1974, "Coarticulation of
/// upper lip protrusion in French", Phonetica 30:41-55).
fn timing(v: Viseme, vowel: bool) -> (f32, f32, f32) {
    match v {
        Viseme::A => (0.0, 0.035, 0.06),
        Viseme::G => (0.01, 0.06, 0.06),
        Viseme::E | Viseme::F => (0.04, 0.15, 0.1),
        Viseme::X => (LEAD, ATTACK, RELEASE),
        _ if vowel => (0.03, 0.07, 0.09),
        _ => (0.02, 0.06, 0.07),
    }
}

/// The track-level defaults [`track`] leaves out of each cue.
pub const LEAD: f32 = 0.03;
pub const ATTACK: f32 = 0.07;
pub const RELEASE: f32 = 0.09;

/// Mouth cues and accents for a lipsync track.
#[derive(Debug, Clone, Default)]
pub struct Track {
    pub visemes: Vec<Cue>,
    pub accents: Vec<Accent>,
}

fn round2(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

fn round_w(x: f32) -> f32 {
    (x * 100.0).round() / 100.0
}

/// Cues and accents from phone timings, with the recording (when there is
/// one) for loudness and pitch.
pub fn track(phones: &[Phone], wav: Option<&Wav>) -> Track {
    let (loud, f0) = match wav {
        Some(w) => {
            let x = mono(w);
            (energy(&x, w.rate, FRAMES), pitch(&x, w.rate))
        }
        None => (Vec::new(), Vec::new()),
    };
    let frame = |t: f64| ((t * FRAMES) as usize).min(loud.len().saturating_sub(1));
    let mean_over = |v: &[f32], a: f64, b: f64| {
        if v.is_empty() {
            return 0.0;
        }
        let (i, j) = (frame(a), frame(b).max(frame(a) + 1).min(v.len()));
        v[i..j].iter().sum::<f32>() / (j - i).max(1) as f32
    };
    let vowels: Vec<(usize, String, Option<u8>)> = phones
        .iter()
        .enumerate()
        .filter_map(|(k, p)| {
            let (a, s) = arpabet(&p.phone);
            is_vowel(&a).then_some((k, a, s))
        })
        .collect();
    let marked = vowels.iter().any(|v| v.2.is_some());
    // Loudness per vowel, against the loud end of this voice.
    let vl: Vec<f32> = vowels
        .iter()
        .map(|(k, _, _)| mean_over(&loud, phones[*k].start, phones[*k].end))
        .collect();
    let top = {
        let mut s = vl.clone();
        s.sort_by(f32::total_cmp);
        s.get(s.len() * 9 / 10).copied().unwrap_or(0.0).max(1e-6)
    };
    let median = {
        let mut s = vl.clone();
        s.sort_by(f32::total_cmp);
        s.get(s.len() / 2).copied().unwrap_or(0.0)
    };
    let stress_of = |i: usize| -> f32 {
        match vowels[i].2 {
            Some(1) => 1.0,
            Some(2) => 0.85,
            Some(_) => 0.65,
            None if marked || loud.is_empty() => 0.85,
            None => {
                if vl[i] >= median {
                    1.0
                } else {
                    0.75
                }
            }
        }
    };
    let loud_of = |i: usize| {
        if loud.is_empty() {
            0.0
        } else {
            (vl[i] / top).min(1.0)
        }
    };
    let loudness = |i: usize| {
        if loud.is_empty() {
            1.0
        } else {
            0.6 + 0.5 * loud_of(i)
        }
    };
    // Louder speech opens the jaw further whatever the vowel (JALI, Edwards
    // et al. 2016), so a shouted "fifteen" still opens.
    let push_open = |i: usize| 0.12 * loud_of(i);

    let guessed = match wav {
        Some(w) if phones.iter().any(|p| arpabet(&p.phone).0 == "UNK") => estimate(w),
        _ => Vec::new(),
    };
    let mut cues: Vec<Cue> = Vec::new();
    let mut push = |t: f64, v: Viseme, w: f32, jaw: f32, vowel: bool| {
        let (lead, attack, release) = timing(v, vowel);
        let mut c = Cue::new(round2(t), v, round_w(w.clamp(0.0, 1.0)));
        c.jaw = (v != Viseme::X).then(|| round_w(jaw.clamp(0.0, 1.0)));
        c.lead = (lead != LEAD).then_some(lead);
        c.attack = (attack != ATTACK).then_some(attack);
        c.release = (release != RELEASE).then_some(release);
        if let Some(last) = cues.last_mut() {
            if last.t >= c.t {
                *last = c;
                return;
            }
            if last.v == c.v && last.jaw == c.jaw && last.w == c.w {
                return;
            }
        }
        cues.push(c);
    };
    if phones.first().is_some_and(|p| p.start > 0.0) {
        push(0.0, Viseme::X, 1.0, 0.0, false);
    }
    let mut vi = 0;
    for (k, p) in phones.iter().enumerate() {
        // Aligners that leave pauses out (Rhubarb's log) leave gaps: rest.
        if let Some(prev) = k.checked_sub(1).map(|j| &phones[j]) {
            if p.start - prev.end > 0.02 {
                push(prev.end, Viseme::X, 1.0, 0.0, false);
            }
        }
        let (a, _) = arpabet(&p.phone);
        if is_vowel(&a) {
            let gain = stress_of(vi) * loudness(vi);
            let more = push_open(vi);
            let w = 0.7 + 0.3 * stress_of(vi);
            vi += 1;
            match glide(&a) {
                Some((x, y, at)) => {
                    let (v1, j1) = shape(x);
                    let (v2, j2) = shape(y);
                    push(p.start, v1, w, j1 * gain + more, true);
                    push(
                        p.start + at * (p.end - p.start),
                        v2,
                        w,
                        j2 * gain + more,
                        true,
                    );
                }
                None => {
                    let (v, j) = shape(&a);
                    push(p.start, v, w, j * gain + more, true);
                }
            }
        } else if a == "UNK" {
            // Unplaced speech: the loudness-driven estimate over its span.
            let inside: Vec<&Cue> = guessed
                .iter()
                .filter(|c| c.t >= p.start && c.t < p.end)
                .collect();
            if inside.is_empty() {
                push(p.start, Viseme::B, 0.6, 0.2, false);
            }
            for c in inside {
                push(c.t, c.v, c.w, open_of(c.v), false);
            }
        } else if a == "HH" {
            // H takes the shape of the vowel it breathes into, half open.
            let next = phones[k + 1..]
                .iter()
                .map(|n| arpabet(&n.phone).0)
                .find(|n| n != "HH");
            let (v, j) = match next.as_deref() {
                Some(n) if is_vowel(n) => {
                    let n = glide(n).map_or(n, |g| g.0);
                    shape(n)
                }
                _ => (Viseme::B, 0.15),
            };
            push(p.start, v, 0.5, 0.6 * j, false);
        } else {
            let (v, j) = shape(&a);
            // English r rounds the lips only a little, so it shouldn't round
            // the vowel before it.
            let w = if a == "R" { 0.5 } else { 1.0 };
            push(p.start, v, w, j, false);
        }
    }
    if let Some(last) = phones.last() {
        push(last.end, Viseme::X, 1.0, 0.0, false);
    }

    // Accents: stressed (or, unmarked, loud) vowels at least 0.35 s apart.
    let mut accents: Vec<Accent> = Vec::new();
    for (i, (k, _, s)) in vowels.iter().enumerate() {
        let p = &phones[*k];
        let strong = match s {
            Some(d) => *d == 1,
            None => loud.is_empty() || vl[i] >= median,
        };
        if !strong {
            continue;
        }
        let w = if loud.is_empty() {
            1.0
        } else {
            (vl[i] / top).min(1.0)
        };
        if w < 0.3 {
            continue;
        }
        let t = p.start + 0.25 * (p.end - p.start);
        let rise = rise_into(&f0, p.start, p.end);
        let a = Accent {
            t: round2(t),
            w: round_w(w),
            rise: round_w(rise),
        };
        match accents.last_mut() {
            Some(l) if a.t - l.t < 0.35 => {
                if a.w > l.w {
                    *l = a;
                }
            }
            _ => accents.push(a),
        }
    }
    Track {
        visemes: cues,
        accents,
    }
}

/// How far the pitch rises into `[a, b]` from the half second before it,
/// 0..1: nothing under 1.5 semitones, full at 5.5.
fn rise_into(f0: &[f32], a: f64, b: f64) -> f32 {
    let st = |hz: f32| 12.0 * (hz / 100.0).log2();
    let voiced = |x: f64, y: f64| -> Option<f32> {
        let (i, j) = (
            ((x.max(0.0) * FRAMES) as usize).min(f0.len()),
            ((y.max(0.0) * FRAMES) as usize).min(f0.len()),
        );
        let mut v: Vec<f32> = f0[i..j]
            .iter()
            .filter(|h| **h > 0.0)
            .map(|h| st(*h))
            .collect();
        if v.len() < 3 {
            return None;
        }
        v.sort_by(f32::total_cmp);
        Some(v[v.len() / 2])
    };
    let peak = {
        let (i, j) = (
            ((a * FRAMES) as usize).min(f0.len()),
            ((b * FRAMES) as usize).min(f0.len()),
        );
        f0[i..j]
            .iter()
            .filter(|h| **h > 0.0)
            .map(|h| st(*h))
            .fold(None, |m: Option<f32>, x| Some(m.map_or(x, |m| m.max(x))))
    };
    match (voiced(a - 0.5, a), peak) {
        (Some(before), Some(p)) => ((p - before - 1.5) / 4.0).clamp(0.0, 1.0),
        _ => 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn phones(list: &[(&str, f64, f64)]) -> Vec<Phone> {
        list.iter()
            .map(|(p, a, b)| Phone {
                phone: p.to_string(),
                start: *a,
                end: *b,
            })
            .collect()
    }

    #[test]
    fn reads_json_textgrid_and_rhubarb_logs() {
        let j = read(r#"[{"phone": "HH", "start": 0.1, "end": 0.2}, {"phone": "OW1", "start": 0.2, "end": 0.5}]"#).unwrap();
        assert_eq!(j.len(), 2);
        let tg = read(
            r#"File type = "ooTextFile"
Object class = "TextGrid"
item [2]:
    class = "IntervalTier"
    name = "phones"
    intervals [1]:
        xmin = 0
        xmax = 0.12
        text = ""
    intervals [2]:
        xmin = 0.12
        xmax = 0.3
        text = "M"
"#,
        )
        .unwrap();
        assert_eq!(tg[1].phone, "M");
        assert_eq!(tg[0].phone, "sil");
        let log = read("[x] 1 [Debug] ##word[0.9-1.0]: hi\n[x] 1 [Debug] ##phone[1.02-1.11]: HH\n[x] 1 [Debug] ##phone[1.11-1.18]: EH\n").unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[1].start, 1.11);
        assert!(read("hello").is_err());
    }

    #[test]
    fn maps_sounds_to_shapes_jaw_and_timing() {
        // "move food": M UW1 V F UW1 D
        let t = track(
            &phones(&[
                ("sil", 0.0, 0.2),
                ("M", 0.2, 0.28),
                ("UW1", 0.28, 0.45),
                ("V", 0.45, 0.52),
                ("F", 0.52, 0.6),
                ("UW1", 0.6, 0.8),
                ("D", 0.8, 0.86),
                ("AA0", 0.86, 1.0),
            ]),
            None,
        );
        let at = |t0: f64| t.visemes.iter().find(|c| (c.t - t0).abs() < 1e-6).unwrap();
        assert_eq!(at(0.2).v, Viseme::A);
        assert_eq!(at(0.2).jaw, Some(0.0));
        assert_eq!(at(0.28).v, Viseme::F);
        assert_eq!(at(0.28).attack, Some(0.15), "rounding starts early");
        assert_eq!(at(0.45).v, Viseme::G);
        // F after V repeats the shape: one cue.
        assert!(t.visemes.iter().all(|c| (c.t - 0.52).abs() > 1e-6));
        // Unstressed AA opens less than a stressed one would.
        assert!(at(0.86).jaw.unwrap() < 0.6);
        assert_eq!(t.visemes.last().unwrap().v, Viseme::X);
        // Stresses closer than 0.35 s make one accent.
        assert_eq!(t.accents.len(), 1, "{:?}", t.accents);
        // R rounds the lips only half way.
        let r = track(&phones(&[("AA1", 0.1, 0.3), ("R", 0.3, 0.4)]), None);
        let r = r.visemes.iter().find(|c| c.t == 0.3).unwrap();
        assert_eq!((r.v, r.w), (Viseme::E, 0.5));
    }

    #[test]
    fn splits_diphthongs_and_breathes_into_vowels() {
        let t = track(
            &phones(&[
                ("h", 0.0, 0.1),
                ("o", 0.1, 0.5),
                ("a", 0.6, 0.7),
                ("i", 0.7, 0.9),
            ]),
            None,
        );
        let v: Vec<Viseme> = t.visemes.iter().map(|c| c.v).collect();
        // h -> the O's shape, half open; o -> open-round then round.
        assert_eq!(v[..3], [Viseme::E, Viseme::E, Viseme::F]);
        assert_eq!(t.visemes[0].w, 0.5);
    }

    #[test]
    fn unplaced_speech_still_moves_the_mouth() {
        let list = phones(&[("sil", 0.0, 0.2), ("Noise", 0.2, 0.8), ("sil", 0.8, 1.0)]);
        let t = track(&list, None);
        assert_eq!(t.visemes[1].v, Viseme::B, "{:?}", t.visemes);
        assert!(t.visemes[1].jaw.unwrap() > 0.1);
        // With the recording, the loudness estimate fills the span.
        let rate = 16000;
        let stereo = (0..rate)
            .map(|i| {
                let t = i as f32 / rate as f32;
                let on = (0.25..0.75).contains(&t) as u8 as f32;
                [on * 0.5 * (t * 2.0 * std::f32::consts::PI * 180.0).sin(); 2]
            })
            .collect();
        let wav = Wav { rate, stereo };
        let t = track(&list, Some(&wav));
        let inside: Vec<&Cue> = t
            .visemes
            .iter()
            .filter(|c| (0.2..0.8).contains(&c.t))
            .collect();
        assert!(
            inside.iter().any(|c| c.jaw.unwrap_or(0.0) > 0.2),
            "{inside:?}"
        );
        // A gap between phones is a pause.
        let gap = phones(&[("AA1", 0.1, 0.3), ("AA1", 0.6, 0.8)]);
        let t = track(&gap, None);
        assert!(
            t.visemes.iter().any(|c| c.v == Viseme::X && c.t == 0.3),
            "{:?}",
            t.visemes
        );
    }
}
