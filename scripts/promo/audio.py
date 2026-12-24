#!/usr/bin/env python3
"""Synthesizes a subtle, editorial ambient pulse and soft transition cues for the 48s promo."""

import math
import sys
import wave
import numpy as np

SR = 48000
DUR = 48.0
N = int(SR * DUR)


def add_sine_pluck(buf, t_sec, freq, dur=0.22, gain=0.09, decay=11.0):
    i0 = int(t_sec * SR)
    n = min(int(dur * SR), N - i0)
    if n <= 0 or i0 < 0:
        return
    t = np.arange(n) / SR
    env = (1.0 - np.exp(-t * 280.0)) * np.exp(-t * decay)
    sig = (np.sin(2 * math.pi * freq * t) + 0.22 * np.sin(4 * math.pi * freq * t)) * env * gain
    buf[i0 : i0 + n] += sig


def add_click(buf, t_sec, gain=0.11):
    i0 = int(t_sec * SR)
    n = min(int(0.032 * SR), N - i0)
    if n <= 0 or i0 < 0:
        return
    t = np.arange(n) / SR
    env = np.exp(-t * 165.0)
    sig = np.sin(2 * math.pi * (1450.0 * np.exp(-t * 45.0)) * t) * env * gain
    buf[i0 : i0 + n] += sig


def add_soft_whoosh(buf, t_sec, dur=0.34, gain=0.065, rng=None):
    i0 = int((t_sec - dur * 0.5) * SR)
    n = int(dur * SR)
    if i0 < 0:
        n += i0
        i0 = 0
    n = min(n, N - i0)
    if n <= 0:
        return
    t = np.linspace(0.0, 1.0, n)
    env = np.sin(math.pi * t) ** 2
    noise = rng.normal(0.0, 1.0, n)
    # Gentle moving average low-pass for warm airy paper sweep.
    kernel = np.hanning(31)
    kernel /= kernel.sum()
    filtered = np.convolve(noise, kernel, mode="same")
    # Subtract ultra-slow DC drift for cleanliness.
    low = np.convolve(filtered, np.ones(181) / 181.0, mode="same")
    band = filtered - low * 0.65
    buf[i0 : i0 + n] += band * env * gain


def main(out_path):
    rng = np.random.default_rng(42)
    left = np.zeros(N, dtype=np.float64)
    right = np.zeros(N, dtype=np.float64)

    # Warm minimal sustained pad in Dmaj9 / Bm7 cycling every 8s.
    t = np.arange(N) / SR
    chords = [
        (146.83, 220.00, 277.18, 329.63),  # Dmaj7
        (123.47, 185.00, 220.00, 293.66),  # Bm7
        (110.00, 164.81, 220.00, 277.18),  # A6/add
        (130.81, 196.00, 246.94, 329.63),  # warm editorial lift
    ]
    for idx in range(6):
        c0 = idx * 8.0
        i0 = int(c0 * SR)
        i1 = min(N, int((c0 + 8.0) * SR))
        tt = np.arange(i1 - i0) / SR
        fade = np.minimum(1.0, tt / 0.8) * np.minimum(1.0, (8.0 - tt) / 0.8)
        chord = chords[idx % len(chords)]
        pad_l = np.zeros_like(tt)
        pad_r = np.zeros_like(tt)
        for k, f in enumerate(chord):
            det = 1.0 + (k - 1.5) * 0.0008
            pad_l += np.sin(2 * math.pi * f * det * tt) * 0.022
            pad_r += np.sin(2 * math.pi * f * (2.0 - det) * tt) * 0.022
        left[i0:i1] += pad_l * fade
        right[i0:i1] += pad_r * fade

    # Subtle 120 BPM drafting pulse (gentle eighth/quarter marimba-like sine ticks).
    scale = [293.66, 329.63, 369.99, 440.00, 554.37, 587.33]
    for step in range(96):
        ts = step * 0.5
        if ts >= 47.0:
            break
        freq = scale[(step * 2 + (step // 8)) % len(scale)]
        if step % 4 == 0:
            add_sine_pluck(left, ts, freq * 0.5, dur=0.42, gain=0.055, decay=7.0)
            add_sine_pluck(right, ts, freq * 0.5, dur=0.42, gain=0.055, decay=7.0)
        if step % 2 == 0 and ts >= 1.5 and ts < 46.0:
            pan = 0.5 + 0.28 * math.sin(step * 0.65)
            add_sine_pluck(left, ts, freq, dur=0.22, gain=0.042 * (1.0 - pan * 0.4), decay=11.0)
            add_sine_pluck(right, ts, freq, dur=0.22, gain=0.042 * (0.6 + pan * 0.4), decay=11.0)

    # Editorial transition cues synced to shot boundaries.
    for ts, d in [(6.0, 0.34), (12.0, 0.34), (14.0, 0.18), (16.0, 0.28), (18.0, 0.28), (20.0, 0.36), (28.0, 0.34), (34.0, 0.22), (40.0, 0.30), (44.0, 0.30)]:
        add_soft_whoosh(left, ts, dur=d, gain=0.085, rng=rng)
        add_soft_whoosh(right, ts, dur=d, gain=0.085, rng=rng)

    # Crisp tactile clicks on simulated Studio UI cursor presses (Beat 4).
    for tc in [22.98, 24.68, 26.38]:
        add_click(left, tc, gain=0.14)
        add_click(right, tc, gain=0.14)

    # Gentle typewriter ticks during prompt typing in Beat 4.
    for k in range(18):
        add_click(left, 20.48 + k * 0.085, gain=0.025)
        add_click(right, 20.48 + k * 0.085, gain=0.025)

    # Resolve chime on final Motion Studio end card.
    for f, dt in [(293.66, 45.45), (369.99, 45.55), (440.00, 45.65), (587.33, 45.78)]:
        add_sine_pluck(left, dt, f, dur=1.9, gain=0.055, decay=1.9)
        add_sine_pluck(right, dt, f * 1.001, dur=1.9, gain=0.055, decay=1.9)

    # Master fade in/out.
    master = np.minimum(1.0, t / 0.35) * np.minimum(1.0, (DUR - t) / 1.1)
    left *= master
    right *= master

    peak = max(float(np.max(np.abs(left))), float(np.max(np.abs(right))), 1e-6)
    target_peak = 0.55
    scale_gain = target_peak / peak
    left *= scale_gain
    right *= scale_gain

    interleaved = np.empty(N * 2, dtype=np.int16)
    interleaved[0::2] = np.clip(left * 32767.0, -32767, 32767).astype(np.int16)
    interleaved[1::2] = np.clip(right * 32767.0, -32767, 32767).astype(np.int16)

    with wave.open(out_path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(interleaved.tobytes())

    rms = math.sqrt(float(np.mean(0.5 * (left**2 + right**2))))
    print(f"wrote {out_path}: duration={DUR}s, peak={target_peak:.3f}, rms={rms:.4f}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "/tmp/motion-studio-svg2d-promo/audio.wav")
