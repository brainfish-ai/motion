//! Mouth cues (visemes) from a voice recording, for `timeline.lipsync`.
//!
//! [`estimate`] is a small built-in reader: it frames the sound every
//! 10 ms, measures loudness and brightness (how much energy sits high in
//! the spectrum), finds the first two formants from a linear-prediction
//! envelope, and maps them to the nine mouth shapes: silence rests, short
//! gaps close the lips, hiss reads as teeth, and vowels open, round or
//! spread by their formants. A label filter and a minimum run length keep
//! it from chattering. It works for speech and for sung, held vowels; for
//! dialogue with a transcript, Rhubarb Lip Sync (an external MIT-licensed
//! tool the CLI runs when installed) is more precise.

use motion_sdk_spec::{Cue, Viseme};

use crate::audio::Wav;

/// Analysis frames per second.
pub const FRAMES: f64 = 100.0;

/// Sample rate the formant analysis runs at.
const LPC_RATE: f64 = 12_000.0;
const LPC_ORDER: usize = 12;

/// Mean of the two channels.
pub fn mono(wav: &Wav) -> Vec<f32> {
    wav.stereo.iter().map(|[l, r]| 0.5 * (l + r)).collect()
}

/// RMS loudness of `samples` in windows of `1 / per_second` seconds.
pub fn energy(samples: &[f32], rate: u32, per_second: f64) -> Vec<f32> {
    let hop = (rate as f64 / per_second).round().max(1.0) as usize;
    samples
        .chunks(hop)
        .map(|c| (c.iter().map(|x| x * x).sum::<f32>() / c.len() as f32).sqrt())
        .collect()
}

/// The voice's pitch in Hz per 10 ms frame, 0 where it is unvoiced: the
/// strongest normalised autocorrelation peak between 70 and 400 Hz over a
/// 40 ms window.
pub fn pitch(samples: &[f32], rate: u32) -> Vec<f32> {
    let n = (rate / 8000).max(1) as usize;
    let down: Vec<f32> = samples
        .chunks(n)
        .map(|c| c.iter().sum::<f32>() / c.len() as f32)
        .collect();
    let (samples, rate) = (&down[..], rate / n as u32);
    let hop = (rate as f64 / FRAMES).round().max(1.0) as usize;
    let win = (rate as f64 * 0.04) as usize;
    let (lo, hi) = ((rate / 400) as usize, (rate / 70) as usize);
    let loud = energy(samples, rate, FRAMES);
    let peak = loud.iter().cloned().fold(0.0, f32::max);
    (0..samples.len().div_ceil(hop))
        .map(|k| {
            let a = k * hop;
            let x = &samples[a.min(samples.len())..(a + win + hi).min(samples.len())];
            if x.len() < win + hi || loud[k] < 0.05 * peak {
                return 0.0;
            }
            let e0: f32 = x[..win].iter().map(|v| v * v).sum();
            let mut best = (0.0f32, 0usize);
            for lag in lo..=hi {
                let (mut num, mut e1) = (0.0f32, 0.0f32);
                for i in 0..win {
                    num += x[i] * x[i + lag];
                    e1 += x[i + lag] * x[i + lag];
                }
                let r = num / (e0 * e1).sqrt().max(1e-9);
                if r > best.0 {
                    best = (r, lag);
                }
            }
            if best.0 > 0.5 {
                rate as f32 / best.1 as f32
            } else {
                0.0
            }
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Frame {
    db: f32,
    /// Spectral centroid estimate in Hz (from the first difference).
    bright: f32,
    /// Share of the energy below 6 kHz.
    low: f32,
    f1: f32,
    f2: f32,
}

/// Linear-prediction coefficients `a[1..=p]` (with `a[0] = 1`) of `x`, by
/// autocorrelation and Levinson-Durbin.
fn lpc(x: &[f32], p: usize) -> Option<Vec<f64>> {
    let r: Vec<f64> = (0..=p)
        .map(|k| {
            x.iter()
                .zip(&x[k.min(x.len())..])
                .map(|(a, b)| *a as f64 * *b as f64)
                .sum()
        })
        .collect();
    if r[0] <= 1e-12 {
        return None;
    }
    let mut a = vec![0.0f64; p + 1];
    a[0] = 1.0;
    // A little white-noise correction keeps the recursion stable.
    let mut e = r[0] * 1.0001;
    for i in 1..=p {
        let acc: f64 = (1..i).map(|j| a[j] * r[i - j]).sum::<f64>() + r[i];
        let k = -acc / e;
        let prev = a.clone();
        for j in 1..i {
            a[j] = prev[j] + k * prev[i - j];
        }
        a[i] = k;
        e *= 1.0 - k * k;
        if e <= 0.0 {
            return None;
        }
    }
    Some(a)
}

/// The first two peaks of the LPC envelope above 200 Hz.
fn formants(a: &[f64], rate: f64) -> (f32, f32) {
    let n = 300;
    let top = 4000.0f64.min(rate * 0.5);
    let env: Vec<f64> = (0..n)
        .map(|k| {
            let w = std::f64::consts::TAU * (k as f64 * top / n as f64) / rate;
            let (mut re, mut im) = (0.0, 0.0);
            for (j, c) in a.iter().enumerate() {
                re += c * (w * j as f64).cos();
                im -= c * (w * j as f64).sin();
            }
            1.0 / (re * re + im * im).max(1e-12)
        })
        .collect();
    let mut peaks = (1..n - 1)
        .filter(|&k| env[k] > env[k - 1] && env[k] >= env[k + 1])
        .map(|k| (k as f64 * top / n as f64) as f32)
        .filter(|f| *f > 200.0);
    let f1 = peaks.next().unwrap_or(500.0);
    let f2 = peaks.next().unwrap_or(1500.0);
    (f1, f2)
}

fn analyse(x: &[f32], rate: u32) -> Vec<Frame> {
    let rate_f = rate as f64;
    let hop = (rate_f / FRAMES).round().max(1.0) as usize;
    let win = (0.025 * rate_f).round() as usize;
    // Decimate to about 12 kHz with a boxcar (enough for formants up to 4 kHz).
    let step = (rate_f / LPC_RATE).round().max(1.0) as usize;
    let lo: Vec<f32> = x
        .chunks(step)
        .map(|c| c.iter().sum::<f32>() / c.len() as f32)
        .collect();
    let lo_rate = rate_f / step as f64;
    let lo_win = (0.03 * lo_rate).round() as usize;
    let frames = x.len().div_ceil(hop);
    let mut out = Vec::with_capacity(frames);
    let mut buf = vec![0.0f32; lo_win];
    for f in 0..frames {
        let c = f * hop + hop / 2;
        let a = c.saturating_sub(win / 2);
        let b = (c + win / 2).min(x.len());
        let s = &x[a..b.max(a)];
        let e: f32 = s.iter().map(|v| v * v).sum::<f32>() / s.len().max(1) as f32;
        let d: f32 =
            s.windows(2).map(|w| (w[1] - w[0]).powi(2)).sum::<f32>() / s.len().max(2) as f32;
        let bright = if e > 1e-12 {
            (rate_f as f32 / std::f32::consts::TAU) * (d / e).sqrt().min(2.0)
        } else {
            0.0
        };
        let lc = c / step;
        let la = lc.saturating_sub(lo_win / 2);
        let lb = (la + lo_win).min(lo.len());
        let ls = &lo[la..lb.max(la)];
        let le: f32 = ls.iter().map(|v| v * v).sum::<f32>() / ls.len().max(1) as f32;
        // Pre-emphasised, Hann-windowed frame for the formant envelope.
        buf.iter_mut().for_each(|v| *v = 0.0);
        for (i, v) in ls.iter().enumerate().skip(1) {
            let h = (std::f32::consts::PI * i as f32 / ls.len() as f32)
                .sin()
                .powi(2);
            buf[i] = (v - 0.94 * ls[i - 1]) * h;
        }
        let (f1, f2) = lpc(&buf[..ls.len()], LPC_ORDER)
            .map(|a| formants(&a, lo_rate))
            .unwrap_or((500.0, 1500.0));
        out.push(Frame {
            db: 10.0 * (e + 1e-12).log10(),
            bright,
            low: if e > 1e-12 { (le / e).min(1.0) } else { 0.0 },
            f1,
            f2,
        });
    }
    out
}

/// The vowel a voiced frame's formants read as.
fn vowel(f1: f32, f2: f32) -> Viseme {
    if f1 >= 680.0 {
        Viseme::D
    } else if f1 >= 520.0 {
        Viseme::C
    } else if f2 < 1150.0 {
        if f1 < 420.0 {
            Viseme::F
        } else {
            Viseme::E
        }
    } else if f2 > 1900.0 {
        Viseme::B
    } else if f1 < 450.0 {
        Viseme::E
    } else {
        Viseme::C
    }
}

/// Mouth cues for a recording, starting at 0 with rest.
pub fn estimate(wav: &Wav) -> Vec<Cue> {
    let x = mono(wav);
    let frames = analyse(&x, wav.rate);
    if frames.is_empty() {
        return vec![Cue::new(0.0, Viseme::X, 1.0)];
    }
    let peak = frames.iter().map(|f| f.db).fold(f32::MIN, f32::max);
    let floor = (peak - 38.0).max(-62.0);
    let span = (peak - floor).max(1.0);
    let mut labels: Vec<(Viseme, f32)> = frames
        .iter()
        .map(|f| {
            if f.db < floor {
                return (Viseme::X, 1.0);
            }
            let loud = ((f.db - floor) / span).clamp(0.0, 1.0);
            let voiced = f.low > 0.5 && f.bright < 2600.0;
            if !voiced {
                // Hiss and bursts: teeth together, lips apart.
                return (Viseme::B, 1.0);
            }
            if f.f1 < 300.0 && f.bright < 700.0 {
                // A hum: voiced through the nose with the lips shut.
                return (Viseme::A, 1.0);
            }
            (vowel(f.f1, f.f2), 0.35 + 0.65 * loud)
        })
        .collect();
    // Short gaps between sounds are stop closures: shut the lips.
    let n = labels.len();
    let mut i = 0;
    while i < n {
        if labels[i].0 != Viseme::X {
            i += 1;
            continue;
        }
        let j = (i..n).find(|&j| labels[j].0 != Viseme::X).unwrap_or(n);
        if i > 0 && j < n && j - i <= 12 {
            for l in &mut labels[i..j] {
                *l = (Viseme::A, 1.0);
            }
        }
        i = j;
    }
    // Majority over five frames (50 ms) smooths flicker.
    let smoothed: Vec<Viseme> = (0..n)
        .map(|k| {
            let w = &labels[k.saturating_sub(2)..(k + 3).min(n)];
            let mut best = (labels[k].0, 0);
            for v in Viseme::ALL {
                let c = w.iter().filter(|l| l.0 == v).count();
                if c > best.1 || (c == best.1 && v == labels[k].0) {
                    best = (v, c);
                }
            }
            best.0
        })
        .collect();
    // Runs shorter than 40 ms join the run before them.
    let mut runs: Vec<(usize, usize, Viseme)> = Vec::new();
    for (k, v) in smoothed.iter().enumerate() {
        match runs.last_mut() {
            Some(r) if r.2 == *v => r.1 = k + 1,
            _ => runs.push((k, k + 1, *v)),
        }
    }
    let mut merged: Vec<(usize, usize, Viseme)> = Vec::new();
    for r in runs {
        match merged.last_mut() {
            Some(m) if r.1 - r.0 < 4 && r.2 != Viseme::A => m.1 = r.1,
            Some(m) if m.2 == r.2 => m.1 = r.1,
            _ => merged.push(r),
        }
    }
    let mut cues: Vec<Cue> = merged
        .into_iter()
        .map(|(a, b, v)| {
            let w = if matches!(v, Viseme::X | Viseme::A | Viseme::B) {
                1.0
            } else {
                let mean = labels[a..b].iter().map(|l| l.1).sum::<f32>() / (b - a) as f32;
                ((mean * 20.0).round() / 20.0).clamp(0.35, 1.0)
            };
            Cue::new((a as f64 / FRAMES * 100.0).round() / 100.0, v, w)
        })
        .collect();
    if cues.first().is_none_or(|c| c.t > 0.0) {
        cues.insert(0, Cue::new(0.0, Viseme::X, 1.0));
    }
    cues
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;

    /// Seconds, then two formants (Hz) for a vowel, or hiss, or silence.
    type Part = (f64, Option<(f32, f32)>, bool);

    /// A crude voice: a pulse train at `pitch` through two formant
    /// resonators, or noise for hiss.
    fn vowel_wav(parts: &[Part], pitch: f32) -> Wav {
        let mut out = Vec::new();
        let mut seed = 1u32;
        let (mut y1, mut y2, mut z1, mut z2) = (0.0f32, 0.0, 0.0, 0.0);
        for &(dur, formants, hiss) in parts {
            let n = (dur * RATE as f64) as usize;
            let from = out.len();
            for i in 0..n {
                let t = i as f32 / RATE as f32;
                let s = if let Some((f1, f2)) = formants {
                    let phase = (t * pitch).fract();
                    let src = if phase < 0.02 { 1.0 } else { -0.02 };
                    let res = |f: f32, bw: f32, y1: &mut f32, y2: &mut f32, x: f32| {
                        let r = (-std::f32::consts::PI * bw / RATE as f32).exp();
                        let c = 2.0 * r * (std::f32::consts::TAU * f / RATE as f32).cos();
                        let y = x + c * *y1 - r * r * *y2;
                        *y2 = *y1;
                        *y1 = y;
                        y
                    };
                    let a = res(f1, 80.0, &mut y1, &mut y2, src);
                    0.02 * res(f2, 120.0, &mut z1, &mut z2, a)
                } else if hiss {
                    seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    let w = (seed >> 9) as f32 / (1u32 << 23) as f32 - 0.5;
                    let prev = out.last().map_or(0.0, |s: &[f32; 2]| s[0]);
                    0.3 * (w - 0.9 * prev).clamp(-1.0, 1.0)
                } else {
                    0.0
                };
                out.push([s, s]);
            }
            // Each part at its own level: vowels loud, hiss softer.
            let part = &mut out[from..];
            let peak = part.iter().map(|s| s[0].abs()).fold(1e-6, f32::max);
            let level = if hiss { 0.2 } else { 0.5 };
            for s in part {
                s[0] *= level / peak;
                s[1] = s[0];
            }
        }
        Wav {
            rate: RATE,
            stereo: out,
        }
    }

    fn shape_at(cues: &[Cue], t: f64) -> Viseme {
        cues.iter()
            .rev()
            .find(|c| c.t <= t)
            .map_or(Viseme::X, |c| c.v)
    }

    #[test]
    fn vowels_open_round_and_rest() {
        let wav = vowel_wav(
            &[
                (0.3, None, false),
                (0.6, Some((800.0, 1200.0)), false), // AA
                (0.05, None, false),
                (0.6, Some((320.0, 800.0)), false), // OO
                (0.4, None, false),
                (0.4, None, true), // SS
                (0.3, None, false),
            ],
            140.0,
        );
        let cues = estimate(&wav);
        assert_eq!(shape_at(&cues, 0.1), Viseme::X, "{cues:?}");
        assert_eq!(shape_at(&cues, 0.6), Viseme::D, "{cues:?}");
        assert_eq!(
            shape_at(&cues, 0.92),
            Viseme::A,
            "a short gap closes: {cues:?}"
        );
        assert_eq!(shape_at(&cues, 1.3), Viseme::F, "{cues:?}");
        assert_eq!(shape_at(&cues, 1.8), Viseme::X, "{cues:?}");
        assert_eq!(shape_at(&cues, 2.2), Viseme::B, "{cues:?}");
        assert_eq!(shape_at(&cues, 2.55), Viseme::X, "{cues:?}");
        assert!(cues.windows(2).all(|w| w[0].t < w[1].t && w[0].v != w[1].v));
    }

    #[test]
    fn energy_windows() {
        let e = energy(&[1.0; 480], 48_000, 100.0);
        assert_eq!(e, vec![1.0]);
    }
}
