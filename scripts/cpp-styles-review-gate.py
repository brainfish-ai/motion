#!/usr/bin/env python3
"""Objective numeric fidelity review gate for cpp-3d-styles looks.

Extracts frames at t = 1.5, 3.0, and 4.5 s from both Peter Gostev's original
C++ clips and our Motion SDK renders, computes:

  1. SSIM       — Wang et al. (2004) 11x11 Gaussian-windowed luminance SSIM
                  (range [-1, 1], higher is better).
  2. HistDist   — Perceptual CIE-Lab colour-histogram Bhattacharyya distance
                  combining a 3D Lab cube (8x8x8) and marginal L/a/b histograms
                  (32 bins each) (range [0, 1], lower is better).
  3. LPIPS      — Learned Perceptual Image Patch Similarity (AlexNet, Zhang et
                  al. 2018) when torch + lpips are installed (lower is better).

Writes a Markdown score table (and optional JSON) and exits non-zero when
`--gate` is passed and any look fails the calibrated thresholds.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

TIMESTAMPS: Tuple[float, ...] = (1.5, 3.0, 4.5)

# All 16 looks in review order (id, slug, display name, priority tier)
LOOKS: List[Tuple[str, str, str, str]] = [
    ("534", "534-one-bit-dither", "One-Bit Dither", "P1"),
    ("271", "271-tilt-shift-miniatures", "Tilt-Shift Miniatures", "P1"),
    ("503", "503-wet-street-night", "Wet Street Night", "P1"),
    ("473", "473-ink-wash", "Ink Wash", "P1"),
    ("136", "136-cel-shading-duel", "Cel-Shading Duel", "P1"),
    ("475", "475-hand-inked-cel", "Hand-Inked Cel", "P1"),
    ("370", "370-claymation", "Claymation", "P1"),
    ("449", "449-editorial-halftone", "Editorial Halftone", "P1"),
    ("535", "535-isometric-pixel", "Isometric Pixel", "P2"),
    ("533", "533-colour-ascii", "Colour ASCII", "P2"),
    ("553", "553-digital-glitch", "Digital Glitch", "P2"),
    ("227", "227-low-poly-feast", "Low-Poly Feast", "P2"),
    ("496", "496-comic-workshop", "Comic Workshop", "P2"),
    ("536", "536-hidden-line-teapot", "Hidden-Line Teapot", "P2"),
    ("526", "526-engineering-blueprint", "Engineering Blueprint", "P2"),
    ("470", "470-riso", "Risograph", "P2"),
]

# Calibrated pass/fail gate thresholds for primitive-geometry procedural
# visual-language looks (pre-sculpted-mesh PR). A look passes only if ALL
# active metrics meet their threshold:
#   - SSIM >= MIN_SSIM (structural & tonal layout agreement; high-frequency
#     1-bit dither/ASCII/halftone naturally have lower pixel-wise SSIM because
#     micro-stipple phase shifts decorrelate pixel windows even when tonal
#     density matches, so a relaxed SSIM floor applies to micro-screened styles).
#   - HistDist <= MAX_HIST_DIST (CIE-Lab colour + luminance distribution match;
#     strictly catches palette drift like 503's warm orange vs moody teal and
#     534's smooth mid-grey vs high-contrast 1-bit distribution).
#   - LPIPS <= MAX_LPIPS (deep perceptual similarity via AlexNet features).
DEFAULT_THRESHOLDS = {
    "min_ssim": 0.30,
    "min_ssim_screened": 0.12,  # 534 1-bit dither, 533 ASCII, 449 halftone
    "max_hist_dist": 0.38,
    "max_lpips": 0.60,
}
SCREENED_IDS = {"534", "533", "449"}


def _gaussian_kernel_1d(size: int = 11, sigma: float = 1.5) -> np.ndarray:
    ax = np.arange(size, dtype=np.float64) - (size - 1) / 2.0
    k = np.exp(-0.5 * (ax / sigma) ** 2)
    return k / np.sum(k)


def _convolve_separable_2d(img: np.ndarray, k1d: np.ndarray) -> np.ndarray:
    """Separable 2D valid/reflect convolution using pure numpy."""
    pad = len(k1d) // 2
    # Horizontal pass
    p = np.pad(img, ((0, 0), (pad, pad)), mode="reflect")
    h, w = img.shape
    tmp = np.zeros((h, w), dtype=np.float64)
    for i, wgt in enumerate(k1d):
        tmp += wgt * p[:, i : i + w]
    # Vertical pass
    p2 = np.pad(tmp, ((pad, pad), (0, 0)), mode="reflect")
    out = np.zeros((h, w), dtype=np.float64)
    for i, wgt in enumerate(k1d):
        out += wgt * p2[i : i + h, :]
    return out


def compute_ssim(img_a: np.ndarray, img_b: np.ndarray) -> float:
    """Wang et al. (2004) 11x11 Gaussian-windowed luminance SSIM."""
    # Rec.709 luminance in [0, 255]
    a = 0.2126 * img_a[:, :, 0] + 0.7152 * img_a[:, :, 1] + 0.0722 * img_a[:, :, 2]
    b = 0.2126 * img_b[:, :, 0] + 0.7152 * img_b[:, :, 1] + 0.0722 * img_b[:, :, 2]
    k = _gaussian_kernel_1d(11, 1.5)
    c1 = (0.01 * 255.0) ** 2
    c2 = (0.03 * 255.0) ** 2

    mu_a = _convolve_separable_2d(a, k)
    mu_b = _convolve_separable_2d(b, k)
    mu_a2 = mu_a * mu_a
    mu_b2 = mu_b * mu_b
    mu_ab = mu_a * mu_b

    sig_a2 = np.maximum(_convolve_separable_2d(a * a, k) - mu_a2, 0.0)
    sig_b2 = np.maximum(_convolve_separable_2d(b * b, k) - mu_b2, 0.0)
    sig_ab = _convolve_separable_2d(a * b, k) - mu_ab

    num = (2.0 * mu_ab + c1) * (2.0 * sig_ab + c2)
    den = (mu_a2 + mu_b2 + c1) * (sig_a2 + sig_b2 + c2)
    # Trim 5px border to match skimage valid-window convention
    ssim_map = (num / den)[5:-5, 5:-5]
    return float(np.mean(ssim_map))


def _srgb_to_lab(rgb_u8: np.ndarray) -> np.ndarray:
    """Convert uint8 sRGB image (H, W, 3) to CIE Lab (L in [0,100], a,b in ~[-128,128])."""
    c = rgb_u8.astype(np.float64) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    # sRGB D65 -> XYZ
    x = lin[:, :, 0] * 0.4124564 + lin[:, :, 1] * 0.3575761 + lin[:, :, 2] * 0.1804375
    y = lin[:, :, 0] * 0.2126729 + lin[:, :, 1] * 0.7151522 + lin[:, :, 2] * 0.0721750
    z = lin[:, :, 0] * 0.0193339 + lin[:, :, 1] * 0.1191920 + lin[:, :, 2] * 0.9503041
    # Normalize by D65 white point
    x /= 0.95047
    z /= 1.08883

    eps = 216.0 / 24389.0
    kap = 24389.0 / 27.0

    def f(v: np.ndarray) -> np.ndarray:
        return np.where(v > eps, np.cbrt(np.maximum(v, 0.0)), (kap * v + 16.0) / 116.0)

    fx, fy, fz = f(x), f(y), f(z)
    L = 116.0 * fy - 16.0
    a = 500.0 * (fx - fy)
    b = 200.0 * (fy - fz)
    return np.stack([L, a, b], axis=-1)


def _bhattacharyya_distance(h1: np.ndarray, h2: np.ndarray) -> float:
    p = h1 / max(float(np.sum(h1)), 1e-12)
    q = h2 / max(float(np.sum(h2)), 1e-12)
    bc = float(np.clip(np.sum(np.sqrt(p * q)), 0.0, 1.0))
    # Hellinger distance in [0, 1] = sqrt(1 - BC): bounded, symmetric, true metric
    return math.sqrt(max(0.0, 1.0 - bc))


def compute_color_hist_distance(img_a: np.ndarray, img_b: np.ndarray) -> float:
    """CIE-Lab colour-histogram Hellinger/Bhattacharyya distance in [0, 1] (lower = closer)."""
    lab_a = _srgb_to_lab(img_a)
    lab_b = _srgb_to_lab(img_b)

    # 3D Lab cube (8x8x8) captures joint luminance-chroma relationships
    ranges_3d = [(0.0, 100.0), (-90.0, 90.0), (-90.0, 90.0)]
    h3_a, _ = np.histogramdd(lab_a.reshape(-1, 3), bins=(8, 8, 8), range=ranges_3d)
    h3_b, _ = np.histogramdd(lab_b.reshape(-1, 3), bins=(8, 8, 8), range=ranges_3d)
    d_3d = _bhattacharyya_distance(h3_a, h3_b)

    # 1D marginal histograms (32 bins each) capture fine tonal & tint shifts
    d_marg = []
    for ch, rng in enumerate(ranges_3d):
        ha, _ = np.histogram(lab_a[:, :, ch], bins=32, range=rng)
        hb, _ = np.histogram(lab_b[:, :, ch], bins=32, range=rng)
        d_marg.append(_bhattacharyya_distance(ha, hb))

    return 0.55 * d_3d + 0.45 * float(np.mean(d_marg))


class LpipsScorer:
    """Optional AlexNet LPIPS scorer (uses MPS on Apple Silicon when available)."""

    def __init__(self, enabled: bool = True) -> None:
        self.available = False
        self.device = None
        self.model = None
        if not enabled:
            return
        try:
            import torch  # type: ignore
            import lpips  # type: ignore

            self.torch = torch
            if torch.backends.mps.is_available():
                self.device = torch.device("mps")
            else:
                self.device = torch.device("cpu")
            self.model = lpips.LPIPS(net="alex", verbose=False).to(self.device)
            self.model.eval()
            self.available = True
        except Exception:
            self.available = False

    def score(self, img_a: np.ndarray, img_b: np.ndarray) -> Optional[float]:
        if not self.available:
            return None
        torch = self.torch
        # Normalize uint8 [0, 255] -> float32 [-1, 1], NCHW
        ta = (
            torch.from_numpy(img_a.astype(np.float32) / 127.5 - 1.0)
            .permute(2, 0, 1)
            .unsqueeze(0)
            .to(self.device)
        )
        tb = (
            torch.from_numpy(img_b.astype(np.float32) / 127.5 - 1.0)
            .permute(2, 0, 1)
            .unsqueeze(0)
            .to(self.device)
        )
        with torch.no_grad():
            d = self.model(ta, tb)
        return float(d.item())


def extract_frame(video_path: Path, t_sec: float, out_png: Path) -> Path:
    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-ss",
        f"{t_sec:.3f}",
        "-i",
        str(video_path),
        "-frames:v",
        "1",
        str(out_png),
    ]
    subprocess.run(cmd, check=True)
    return out_png


def load_rgb(path: Path, size: Tuple[int, int] = (1024, 576)) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    if im.size != size:
        im = im.resize(size, Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.uint8)


@dataclass
class FrameScore:
    t: float
    ssim: float
    hist_dist: float
    lpips: Optional[float]


@dataclass
class LookResult:
    look_id: str
    slug: str
    title: str
    tier: str
    ssim: float
    hist_dist: float
    lpips: Optional[float]
    passed: bool
    reasons: List[str]
    frames: List[FrameScore]


def evaluate_look(
    look_id: str,
    slug: str,
    title: str,
    tier: str,
    orig_dir: Path,
    motion_dir: Path,
    motion_suffix: str,
    frames_mode: bool,
    lpips_scorer: LpipsScorer,
    thresholds: Dict[str, float],
    tmpdir: Path,
) -> LookResult:
    orig_mp4 = orig_dir / f"{look_id}.mp4"
    if not orig_mp4.exists():
        raise FileNotFoundError(f"Original clip missing: {orig_mp4}")

    frame_scores: List[FrameScore] = []
    for t in TIMESTAMPS:
        orig_png = tmpdir / f"{look_id}_orig_t{t:.1f}.png"
        extract_frame(orig_mp4, t, orig_png)

        if frames_mode:
            # Expect pre-rendered Motion SDK PNGs: <slug>_t1.5.png or <slug>_m_t1.5.png
            cand1 = motion_dir / f"{slug}_t{t:.1f}.png"
            cand2 = motion_dir / f"{slug}_m_t{t:.1f}.png"
            motion_png = cand1 if cand1.exists() else cand2
            if not motion_png.exists():
                raise FileNotFoundError(f"Motion frame missing: {cand1} or {cand2}")
        else:
            motion_mp4 = motion_dir / f"{slug}{motion_suffix}"
            if not motion_mp4.exists():
                raise FileNotFoundError(f"Motion clip missing: {motion_mp4}")
            motion_png = tmpdir / f"{slug}_motion_t{t:.1f}.png"
            extract_frame(motion_mp4, t, motion_png)

        a = load_rgb(orig_png)
        b = load_rgb(motion_png)
        s = compute_ssim(a, b)
        h = compute_color_hist_distance(a, b)
        lp = lpips_scorer.score(a, b)
        frame_scores.append(FrameScore(t=t, ssim=s, hist_dist=h, lpips=lp))

    mean_ssim = float(np.mean([f.ssim for f in frame_scores]))
    mean_hist = float(np.mean([f.hist_dist for f in frame_scores]))
    lp_vals = [f.lpips for f in frame_scores if f.lpips is not None]
    mean_lpips = float(np.mean(lp_vals)) if lp_vals else None

    min_ssim = (
        thresholds["min_ssim_screened"]
        if look_id in SCREENED_IDS
        else thresholds["min_ssim"]
    )
    reasons: List[str] = []
    if mean_ssim < min_ssim:
        reasons.append(f"SSIM {mean_ssim:.3f} < {min_ssim:.2f}")
    if mean_hist > thresholds["max_hist_dist"]:
        reasons.append(f"HistDist {mean_hist:.3f} > {thresholds['max_hist_dist']:.2f}")
    if mean_lpips is not None and mean_lpips > thresholds["max_lpips"]:
        reasons.append(f"LPIPS {mean_lpips:.3f} > {thresholds['max_lpips']:.2f}")

    return LookResult(
        look_id=look_id,
        slug=slug,
        title=title,
        tier=tier,
        ssim=mean_ssim,
        hist_dist=mean_hist,
        lpips=mean_lpips,
        passed=(len(reasons) == 0),
        reasons=reasons,
        frames=frame_scores,
    )


def format_markdown(
    results: List[LookResult],
    thresholds: Dict[str, float],
    label: str,
    before_map: Optional[Dict[str, dict]] = None,
) -> str:
    has_lpips = any(r.lpips is not None for r in results)
    lines: List[str] = [
        f"# cpp-3d-styles Objective Fidelity Scores ({label})",
        "",
        "Frames extracted at `t = 1.5 s`, `3.0 s`, and `4.5 s` (`1024x576`) from each original C++ clip by Peter Gostev (`cpp-3d-styles`, MIT) and our Motion SDK GPU render.",
        "",
        "## Calibrated Gate Thresholds",
        "",
        f"- **SSIM** (11x11 Gaussian luminance, higher is better): `>= {thresholds['min_ssim']:.2f}` (`>= {thresholds['min_ssim_screened']:.2f}` for micro-screened styles `534`, `533`, `449` where 1-bit/glyph phase offsets decorrelate pixel windows even when tonal density matches)",
        f"- **HistDist** (CIE-Lab 3D + marginal Hellinger/Bhattacharyya distance, lower is better): `<= {thresholds['max_hist_dist']:.2f}`",
    ]
    if has_lpips:
        lines.append(
            f"- **LPIPS** (AlexNet perceptual distance, lower is better): `<= {thresholds['max_lpips']:.2f}`"
        )
    lines.append("")

    if before_map:
        hdr = "| ID | Look | Tier | SSIM (Before -> After) | HistDist (Before -> After) |"
        sep = "|---|---|---|---|---|"
        if has_lpips:
            hdr += " LPIPS (Before -> After) |"
            sep += "---|"
        hdr += " Gate |"
        sep += "---|"
        lines.extend([hdr, sep])
        for r in results:
            b = before_map.get(r.look_id)
            if b:
                d_s = r.ssim - b["ssim"]
                d_h = r.hist_dist - b["hist_dist"]
                s_col = f"{b['ssim']:.3f} -> **{r.ssim:.3f}** ({d_s:+.3f})"
                h_col = f"{b['hist_dist']:.3f} -> **{r.hist_dist:.3f}** ({d_h:+.3f})"
                if has_lpips and r.lpips is not None and b.get("lpips") is not None:
                    d_l = r.lpips - b["lpips"]
                    l_col = f"{b['lpips']:.3f} -> **{r.lpips:.3f}** ({d_l:+.3f})"
                else:
                    l_col = f"{r.lpips:.3f}" if r.lpips is not None else "N/A"
            else:
                s_col = f"**{r.ssim:.3f}**"
                h_col = f"**{r.hist_dist:.3f}**"
                l_col = f"**{r.lpips:.3f}**" if r.lpips is not None else "N/A"
            gate = "PASS" if r.passed else f"FAIL ({'; '.join(r.reasons)})"
            row = f"| `{r.look_id}` | {r.title} | {r.tier} | {s_col} | {h_col} |"
            if has_lpips:
                row += f" {l_col} |"
            row += f" {gate} |"
            lines.append(row)
    else:
        hdr = "| ID | Look | Tier | SSIM (↑) | HistDist (↓) |"
        sep = "|---|---|---|---|---|"
        if has_lpips:
            hdr += " LPIPS (↓) |"
            sep += "---|"
        hdr += " Gate |"
        sep += "---|"
        lines.extend([hdr, sep])
        for r in results:
            gate = "PASS" if r.passed else f"FAIL ({'; '.join(r.reasons)})"
            row = f"| `{r.look_id}` | {r.title} | {r.tier} | {r.ssim:.3f} | {r.hist_dist:.3f} |"
            if has_lpips:
                row += f" {r.lpips:.3f} |" if r.lpips is not None else " N/A |"
            row += f" {gate} |"
            lines.append(row)

    passed_n = sum(1 for r in results if r.passed)
    mean_ssim = float(np.mean([r.ssim for r in results]))
    mean_hist = float(np.mean([r.hist_dist for r in results]))
    lp_vals = [r.lpips for r in results if r.lpips is not None]
    mean_lpips = float(np.mean(lp_vals)) if lp_vals else None

    lines.append("")
    summary = (
        f"**Summary ({passed_n}/{len(results)} passed)**: "
        f"mean SSIM = `{mean_ssim:.3f}`, mean HistDist = `{mean_hist:.3f}`"
    )
    if mean_lpips is not None:
        summary += f", mean LPIPS = `{mean_lpips:.3f}`"
    if before_map:
        b_list = [before_map[r.look_id] for r in results if r.look_id in before_map]
        if b_list:
            b_ssim = float(np.mean([x["ssim"] for x in b_list]))
            b_hist = float(np.mean([x["hist_dist"] for x in b_list]))
            b_lps = [x["lpips"] for x in b_list if x.get("lpips") is not None]
            summary += (
                f" (delta vs before: SSIM `{mean_ssim - b_ssim:+.3f}`, "
                f"HistDist `{mean_hist - b_hist:+.3f}`"
            )
            if mean_lpips is not None and b_lps:
                summary += f", LPIPS `{mean_lpips - float(np.mean(b_lps)):+.3f}`"
            summary += ")"
    lines.append(summary)
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description="Objective fidelity review gate for cpp-3d-styles.")
    ap.add_argument(
        "--orig-dir",
        type=Path,
        default=Path("/Users/ajainvivek/cursor-worker/scratch/cpp-3d-styles-originals"),
        help="Directory containing original <id>.mp4 clips.",
    )
    ap.add_argument(
        "--motion-dir",
        type=Path,
        default=Path("/tmp/cpp-scenes"),
        help="Directory containing rendered Motion SDK clips or PNG frames.",
    )
    ap.add_argument(
        "--motion-suffix",
        default="_motion.mp4",
        help="Filename suffix after <slug> for Motion SDK clips.",
    )
    ap.add_argument(
        "--frames-mode",
        action="store_true",
        help="Compare pre-rendered PNGs (<slug>_t1.5.png) instead of extracting from MP4.",
    )
    ap.add_argument(
        "--only",
        nargs="*",
        default=None,
        help="Optional subset of look IDs (e.g. 534 271 503 473).",
    )
    ap.add_argument("--label", default="current", help="Run label for report header.")
    ap.add_argument("--out-md", type=Path, default=None, help="Output Markdown table path.")
    ap.add_argument("--out-json", type=Path, default=None, help="Output JSON results path.")
    ap.add_argument(
        "--compare-json",
        type=Path,
        default=None,
        help="Baseline JSON from a prior run to show Before -> After deltas.",
    )
    ap.add_argument("--no-lpips", action="store_true", help="Skip AlexNet LPIPS even if installed.")
    ap.add_argument("--min-ssim", type=float, default=DEFAULT_THRESHOLDS["min_ssim"])
    ap.add_argument("--min-ssim-screened", type=float, default=DEFAULT_THRESHOLDS["min_ssim_screened"])
    ap.add_argument("--max-hist-dist", type=float, default=DEFAULT_THRESHOLDS["max_hist_dist"])
    ap.add_argument("--max-lpips", type=float, default=DEFAULT_THRESHOLDS["max_lpips"])
    ap.add_argument(
        "--gate",
        action="store_true",
        help="Exit with code 1 if any evaluated look fails the thresholds.",
    )
    args = ap.parse_args()

    thresholds = {
        "min_ssim": args.min_ssim,
        "min_ssim_screened": args.min_ssim_screened,
        "max_hist_dist": args.max_hist_dist,
        "max_lpips": args.max_lpips,
    }
    lpips_scorer = LpipsScorer(enabled=not args.no_lpips)
    if lpips_scorer.available:
        print(f"[gate] LPIPS AlexNet active on device={lpips_scorer.device}", file=sys.stderr)
    else:
        print("[gate] LPIPS unavailable (running SSIM + CIE-Lab HistDist only)", file=sys.stderr)

    selected = LOOKS
    if args.only:
        wanted = set(args.only)
        selected = [l for l in LOOKS if l[0] in wanted or l[1] in wanted]

    before_map: Optional[Dict[str, dict]] = None
    if args.compare_json and args.compare_json.exists():
        raw = json.loads(args.compare_json.read_text())
        before_map = {r["look_id"]: r for r in raw["results"]}

    results: List[LookResult] = []
    with tempfile.TemporaryDirectory(prefix="cpp-gate-") as td:
        tmpdir = Path(td)
        for look_id, slug, title, tier in selected:
            r = evaluate_look(
                look_id=look_id,
                slug=slug,
                title=title,
                tier=tier,
                orig_dir=args.orig_dir,
                motion_dir=args.motion_dir,
                motion_suffix=args.motion_suffix,
                frames_mode=args.frames_mode,
                lpips_scorer=lpips_scorer,
                thresholds=thresholds,
                tmpdir=tmpdir,
            )
            results.append(r)
            lp_s = f"  LPIPS={r.lpips:.3f}" if r.lpips is not None else ""
            status = "PASS" if r.passed else f"FAIL ({'; '.join(r.reasons)})"
            print(
                f"  {r.look_id} {r.title:22s}  SSIM={r.ssim:.3f}  Hist={r.hist_dist:.3f}{lp_s}  [{status}]",
                file=sys.stderr,
            )

    md = format_markdown(results, thresholds, args.label, before_map=before_map)
    if args.out_md:
        args.out_md.parent.mkdir(parents=True, exist_ok=True)
        args.out_md.write_text(md)
    if args.out_json:
        args.out_json.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "label": args.label,
            "thresholds": thresholds,
            "timestamps": list(TIMESTAMPS),
            "lpips_enabled": lpips_scorer.available,
            "results": [asdict(r) for r in results],
        }
        args.out_json.write_text(json.dumps(payload, indent=2) + "\n")

    print(md)
    if args.gate and any(not r.passed for r in results):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
