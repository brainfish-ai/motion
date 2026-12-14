# cpp-3d-styles Objective Fidelity & Independent Vision Review Scores

Frames extracted at `t = 1.5 s`, `3.0 s`, and `4.5 s` (`1024x576`) from each original C++ clip by Peter Gostev (`cpp-3d-styles`, MIT) and our Motion SDK GPU render.

## Calibrated Gate Thresholds

- **SSIM** (11x11 Gaussian luminance, higher is better): `>= 0.30` (`>= 0.12` for micro-screened styles `534`, `533`, `449` where 1-bit/glyph phase offsets decorrelate pixel windows even when tonal density matches)
- **HistDist** (CIE-Lab 3D + marginal Hellinger/Bhattacharyya distance, lower is better): `<= 0.38`
- **LPIPS** (AlexNet perceptual distance, lower is better): `<= 0.60`
- **Astra Sameness**: independent `openai/gpt-6.3-astra` visual comparison on `1024px`-wide side-by-side frames at `t = 1.5, 3.0, 4.5 s` (`0–10` scale). A look is only considered a match when **both** the numeric gate and Astra agree.

## Astra R1 (Before) vs Astra R2 (After)

| ID | Look | Tier | SSIM (Before -> After) | HistDist (Before -> After) | LPIPS (Before -> After) | Gate (Before -> After) | Astra (R1 -> R2) |
|---|---|---|---|---|---|---|---|
| `534` | One-Bit Dither | P1 | 0.398 -> **0.395** (-0.003) | 0.291 -> **0.244** (-0.047) | 0.558 -> **0.561** (+0.003) | PASS -> **PASS** | 5.4 -> **5.4** (+0.0) |
| `271` | Tilt-Shift Miniatures | P1 | 0.511 -> **0.555** (+0.044) | 0.364 -> **0.314** (-0.050) | 0.793 -> **0.760** (-0.033) | FAIL -> FAIL (`LPIPS 0.760`) | 3.4 -> **5.1** (+1.7) |
| `503` | Wet Street Night | P1 | 0.324 -> **0.339** (+0.015) | 0.300 -> **0.309** (+0.009) | 0.665 -> **0.669** (+0.004) | FAIL -> FAIL (`LPIPS 0.669`) | 3.3 -> **3.4** (+0.1) |
| `473` | Ink Wash | P1 | 0.446 -> **0.415** (-0.031) | 0.324 -> **0.208** (-0.116) | 0.698 -> **0.689** (-0.009) | FAIL -> FAIL (`LPIPS 0.689`) | 2.1 -> **3.2** (+1.1) |
| `136` | Cel-Shading Duel | P1 | 0.335 -> **0.437** (+0.102) | 0.484 -> **0.470** (-0.013) | 0.622 -> **0.612** (-0.010) | FAIL -> FAIL (`Hist 0.470; LPIPS 0.612`) | 2.2 -> **3.2** (+1.0) |
| `475` | Hand-Inked Cel | P1 | 0.342 -> **0.313** (-0.029) | 0.477 -> **0.448** (-0.029) | 0.686 -> **0.679** (-0.007) | FAIL -> FAIL (`Hist 0.448; LPIPS 0.679`) | 2.7 -> **4.1** (+1.4) |
| `370` | Claymation | P1 | 0.409 -> **0.422** (+0.014) | 0.339 -> **0.355** (+0.017) | 0.737 -> **0.695** (-0.042) | FAIL -> FAIL (`LPIPS 0.695`) | 3.8 -> **4.2** (+0.4) |
| `449` | Editorial Halftone | P1 | 0.125 -> **0.117** (-0.008) | 0.369 -> **0.339** (-0.031) | 0.753 -> **0.788** (+0.035) | FAIL -> FAIL (`SSIM 0.117; LPIPS 0.788`) | 3.4 -> **3.1** (-0.3) |
| `535` | Isometric Pixel | P2 | 0.553 -> **0.599** (+0.046) | 0.367 -> **0.366** (-0.001) | 0.410 -> **0.332** (-0.078) | PASS -> **PASS** | 5.4 -> **5.8** (+0.4) |
| `533` | Colour ASCII | P2 | 0.319 -> **0.496** (+0.177) | 0.317 -> **0.315** (-0.003) | 0.458 -> **0.411** (-0.047) | PASS -> **PASS** | 4.3 -> **4.1** (-0.2) |
| `553` | Digital Glitch | P2 | 0.681 -> **0.719** (+0.039) | 0.258 -> **0.345** (+0.088) | 0.595 -> **0.497** (-0.098) | PASS -> **PASS** | 4.6 -> **5.2** (+0.6) |
| `227` | Low-Poly Feast | P2 | 0.411 -> **0.391** (-0.020) | 0.423 -> **0.400** (-0.023) | 0.669 -> **0.704** (+0.036) | FAIL -> FAIL (`Hist 0.400; LPIPS 0.704`) | 4.2 -> **4.2** (+0.0) |
| `496` | Comic Workshop | P2 | 0.246 -> **0.224** (-0.022) | 0.450 -> **0.430** (-0.020) | 0.715 -> **0.790** (+0.074) | FAIL -> FAIL (`SSIM 0.224; Hist 0.430; LPIPS 0.790`) | 2.4 -> **4.1** (+1.7) |
| `536` | Hidden-Line Teapot | P2 | 0.770 -> **0.765** (-0.006) | 0.182 -> **0.216** (+0.033) | 0.240 -> **0.210** (-0.030) | PASS -> **PASS** | 5.4 -> **5.4** (+0.0) |
| `526` | Engineering Blueprint | P2 | 0.378 -> **0.484** (+0.106) | 0.430 -> **0.229** (-0.201) | 0.577 -> **0.416** (-0.161) | FAIL -> **PASS** | 4.6 -> **6.2** (+1.6) |
| `470` | Risograph | P2 | 0.484 -> **0.437** (-0.047) | 0.457 -> **0.433** (-0.024) | 0.618 -> **0.687** (+0.068) | FAIL -> FAIL (`Hist 0.433; LPIPS 0.687`) | 3.5 -> **4.3** (+0.8) |

**Summary (6/16 gate passed, up from 5/16)**:
- **Mean SSIM**: `0.421 -> 0.444` (`+0.024`)
- **Mean HistDist**: `0.365 -> 0.339` (`-0.026`)
- **Mean LPIPS**: `0.612 -> 0.594` (`-0.019`)
- **Mean Astra Sameness**: `3.79 / 10 -> 4.44 / 10` (`+0.65`)
- **Visual Match Verdict**: **0 / 16** true visual matches yet (highest Astra score is `6.2 / 10` on `526 Engineering Blueprint`). The remaining gap on organic characters, curved vehicles/vessels, and articulated silhouettes is bounded by primitive assembly without a dedicated procedural mesh-builder package.
