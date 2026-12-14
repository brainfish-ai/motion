# cpp-3d-styles Objective Fidelity Scores (Before (Pass 2) vs After (Engine Fidelity Pass))

Frames extracted at `t = 1.5 s`, `3.0 s`, and `4.5 s` (`1024x576`) from each original C++ clip by Peter Gostev (`cpp-3d-styles`, MIT) and our Motion SDK GPU render.

## Calibrated Gate Thresholds

- **SSIM** (11x11 Gaussian luminance, higher is better): `>= 0.30` (`>= 0.12` for micro-screened styles `534`, `533`, `449` where 1-bit/glyph phase offsets decorrelate pixel windows even when tonal density matches)
- **HistDist** (CIE-Lab 3D + marginal Hellinger/Bhattacharyya distance, lower is better): `<= 0.38`
- **LPIPS** (AlexNet perceptual distance, lower is better): `<= 0.60`

| ID | Look | Tier | SSIM (Before -> After) | HistDist (Before -> After) | LPIPS (Before -> After) | Gate |
|---|---|---|---|---|---|---|
| `534` | One-Bit Dither | P1 | 0.394 -> **0.398** (+0.004) | 0.216 -> **0.291** (+0.075) | 0.613 -> **0.558** (-0.056) | PASS |
| `271` | Tilt-Shift Miniatures | P1 | 0.542 -> **0.511** (-0.031) | 0.432 -> **0.364** (-0.068) | 0.733 -> **0.793** (+0.060) | FAIL (LPIPS 0.793 > 0.60) |
| `503` | Wet Street Night | P1 | 0.277 -> **0.324** (+0.046) | 0.340 -> **0.300** (-0.039) | 0.704 -> **0.665** (-0.039) | FAIL (LPIPS 0.665 > 0.60) |
| `473` | Ink Wash | P1 | 0.471 -> **0.446** (-0.025) | 0.338 -> **0.324** (-0.014) | 0.729 -> **0.698** (-0.031) | FAIL (LPIPS 0.698 > 0.60) |
| `136` | Cel-Shading Duel | P1 | 0.270 -> **0.335** (+0.066) | 0.544 -> **0.484** (-0.060) | 0.655 -> **0.622** (-0.033) | FAIL (HistDist 0.484 > 0.38; LPIPS 0.622 > 0.60) |
| `475` | Hand-Inked Cel | P1 | 0.313 -> **0.342** (+0.029) | 0.424 -> **0.477** (+0.053) | 0.698 -> **0.686** (-0.012) | FAIL (HistDist 0.477 > 0.38; LPIPS 0.686 > 0.60) |
| `370` | Claymation | P1 | 0.426 -> **0.409** (-0.017) | 0.399 -> **0.339** (-0.060) | 0.719 -> **0.737** (+0.017) | FAIL (LPIPS 0.737 > 0.60) |
| `449` | Editorial Halftone | P1 | 0.045 -> **0.125** (+0.080) | 0.305 -> **0.369** (+0.064) | 0.843 -> **0.753** (-0.090) | FAIL (LPIPS 0.753 > 0.60) |
| `535` | Isometric Pixel | P2 | 0.554 -> **0.553** (-0.001) | 0.686 -> **0.367** (-0.319) | 0.408 -> **0.410** (+0.002) | PASS |
| `533` | Colour ASCII | P2 | 0.319 -> **0.319** (+0.000) | 0.317 -> **0.317** (+0.000) | 0.458 -> **0.458** (+0.000) | PASS |
| `553` | Digital Glitch | P2 | 0.705 -> **0.681** (-0.024) | 0.402 -> **0.258** (-0.144) | 0.495 -> **0.595** (+0.100) | PASS |
| `227` | Low-Poly Feast | P2 | 0.416 -> **0.411** (-0.005) | 0.532 -> **0.423** (-0.109) | 0.683 -> **0.669** (-0.014) | FAIL (HistDist 0.423 > 0.38; LPIPS 0.669 > 0.60) |
| `496` | Comic Workshop | P2 | 0.281 -> **0.246** (-0.036) | 0.541 -> **0.450** (-0.091) | 0.713 -> **0.715** (+0.002) | FAIL (SSIM 0.246 < 0.30; HistDist 0.450 > 0.38; LPIPS 0.715 > 0.60) |
| `536` | Hidden-Line Teapot | P2 | 0.770 -> **0.770** (+0.000) | 0.182 -> **0.182** (+0.000) | 0.240 -> **0.240** (+0.000) | PASS |
| `526` | Engineering Blueprint | P2 | 0.293 -> **0.378** (+0.085) | 0.383 -> **0.430** (+0.047) | 0.624 -> **0.577** (-0.047) | FAIL (HistDist 0.430 > 0.38) |
| `470` | Risograph | P2 | 0.446 -> **0.484** (+0.038) | 0.435 -> **0.457** (+0.022) | 0.633 -> **0.618** (-0.015) | FAIL (HistDist 0.457 > 0.38; LPIPS 0.618 > 0.60) |

**Summary (5/16 passed)**: mean SSIM = `0.421`, mean HistDist = `0.365`, mean LPIPS = `0.612` (delta vs before: SSIM `+0.013`, HistDist `-0.040`, LPIPS `-0.010`)
