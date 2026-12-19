# cpp-3d-styles Objective Fidelity & Independent Vision Review Scores

Frames extracted at `t = 1.5 s`, `3.0 s`, and `4.5 s` (`1024x576`) from each original C++ clip. Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.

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
- **Visual Match Verdict (R2)**: **0 / 16** true visual matches yet (highest Astra score is `6.2 / 10` on `526 Engineering Blueprint`). The remaining gap on organic characters, curved vehicles/vessels, and articulated silhouettes is bounded by primitive assembly without a dedicated procedural mesh-builder package.

## Mesh Builder Pass (Astra R2 -> R3 -> R4 Final)

Added the build-time `@motion-sdk/mesh-gen` package (`packages/mesh-gen/`, dev/authoring only — **0 bytes** in every runtime bundle) and `examples/scripts/build-cpp-meshes.ts` to deterministically bake 16 quantized `.glb` assets into `apps/docs/public/showcase/cpp-styles/` (`1,284.7 KB` / `1.25 MB` total across `58,626` triangles), verified byte-for-byte in CI via `npm run verify:cpp-meshes`. All 16 `examples/ts/cpp-styles/*.ts` scenes were updated to load the baked meshes and incorporate Astra R2/R3 framing, lighting, palette, and motion critiques.

| ID | Look | Tier | SSIM (R2 -> Final) | HistDist (R2 -> Final) | LPIPS (R2 -> Final) | Gate (R2 -> Final) | Astra (R2 -> R3 -> Final) | `.glb` Size |
|---|---|---|---|---|---|---|---|---:|
| `534` | One-Bit Dither | P1 | 0.395 -> **0.414** (+0.020) | 0.244 -> **0.257** (+0.012) | 0.561 -> **0.534** (-0.027) | PASS -> **PASS** | 5.4 -> 4.1 -> **5.2** (-0.2) | 55.5 KB |
| `271` | Tilt-Shift Miniatures | P1 | 0.555 -> **0.513** (-0.042) | 0.314 -> **0.349** (+0.034) | 0.760 -> **0.765** (+0.005) | FAIL -> FAIL (`LPIPS 0.765`) | 5.1 -> 5.1 -> **5.4** (+0.3) | 75.9 KB |
| `503` | Wet Street Night | P1 | 0.339 -> **0.329** (-0.010) | 0.309 -> **0.418** (+0.109) | 0.669 -> **0.701** (+0.032) | FAIL -> FAIL (`Hist 0.418; LPIPS 0.701`) | 3.4 -> 4.1 -> **4.1** (+0.7) | 102.5 KB |
| `473` | Ink Wash | P1 | 0.415 -> **0.361** (-0.054) | 0.208 -> **0.208** (+0.000) | 0.689 -> **0.718** (+0.029) | FAIL -> FAIL (`LPIPS 0.718`) | 3.2 -> 3.2 -> **3.1** (-0.1) | 87.0 KB |
| `136` | Cel-Shading Duel | P1 | 0.437 -> **0.377** (-0.060) | 0.470 -> **0.486** (+0.015) | 0.612 -> **0.623** (+0.012) | FAIL -> FAIL (`Hist 0.486; LPIPS 0.623`) | 3.2 -> 3.5 -> **4.2** (+1.0) | 69.2 KB |
| `475` | Hand-Inked Cel | P1 | 0.313 -> **0.310** (-0.003) | 0.448 -> **0.378** (-0.070) | 0.679 -> **0.677** (-0.002) | FAIL -> FAIL (`LPIPS 0.677`) | 4.1 -> 4.0 -> **4.1** (+0.0) | 100.1 KB |
| `370` | Claymation | P1 | 0.422 -> **0.464** (+0.042) | 0.355 -> **0.411** (+0.056) | 0.695 -> **0.688** (-0.007) | FAIL -> FAIL (`Hist 0.411; LPIPS 0.688`) | 4.2 -> 4.1 -> **4.1** (-0.1) | 113.3 KB |
| `449` | Editorial Halftone | P1 | 0.117 -> **0.101** (-0.016) | 0.339 -> **0.383** (+0.045) | 0.788 -> **0.793** (+0.005) | FAIL -> FAIL (`SSIM 0.101; Hist 0.383; LPIPS 0.793`) | 3.1 -> 3.1 -> **3.2** (+0.1) | 102.6 KB |
| `535` | Isometric Pixel | P2 | 0.599 -> **0.619** (+0.020) | 0.366 -> **0.317** (-0.049) | 0.332 -> **0.305** (-0.026) | PASS -> **PASS** | 5.8 -> 6.1 -> **6.2** (+0.4) | 35.8 KB |
| `533` | Colour ASCII | P2 | 0.496 -> **0.663** (+0.167) | 0.315 -> **0.197** (-0.117) | 0.411 -> **0.338** (-0.073) | PASS -> **PASS** | 4.1 -> 5.2 -> **5.6** (+1.5) | 70.3 KB |
| `553` | Digital Glitch | P2 | 0.719 -> **0.743** (+0.024) | 0.345 -> **0.304** (-0.041) | 0.497 -> **0.481** (-0.016) | PASS -> **PASS** | 5.2 -> 5.4 -> **5.6** (+0.4) | 40.6 KB |
| `227` | Low-Poly Feast | P2 | 0.391 -> **0.418** (+0.027) | 0.400 -> **0.476** (+0.077) | 0.704 -> **0.679** (-0.025) | FAIL -> FAIL (`Hist 0.476; LPIPS 0.679`) | 4.2 -> 4.3 -> **4.1** (-0.1) | 117.6 KB |
| `496` | Comic Workshop | P2 | 0.224 -> **0.169** (-0.055) | 0.430 -> **0.363** (-0.067) | 0.790 -> **0.760** (-0.029) | FAIL -> FAIL (`SSIM 0.169; LPIPS 0.760`) | 4.1 -> 4.0 -> **4.3** (+0.2) | 98.0 KB |
| `536` | Hidden-Line Teapot | P2 | 0.765 -> **0.780** (+0.016) | 0.216 -> **0.207** (-0.009) | 0.210 -> **0.180** (-0.030) | PASS -> **PASS** | 5.4 -> 5.3 -> **6.1** (+0.7) | 75.9 KB |
| `526` | Engineering Blueprint | P2 | 0.484 -> **0.547** (+0.063) | 0.229 -> **0.375** (+0.147) | 0.416 -> **0.375** (-0.042) | PASS -> **PASS** | 6.2 -> 5.6 -> **5.6** (-0.6) | 66.0 KB |
| `470` | Risograph | P2 | 0.437 -> **0.432** (-0.005) | 0.433 -> **0.440** (+0.007) | 0.687 -> **0.643** (-0.044) | FAIL -> FAIL (`Hist 0.440; LPIPS 0.643`) | 4.3 -> 4.1 -> **4.2** (-0.1) | 74.4 KB |

**Summary (6/16 gate passed)**:
- **Mean SSIM**: `0.444 -> 0.452` (`+0.008`)
- **Mean HistDist**: `0.339 -> 0.348` (`+0.009`)
- **Mean LPIPS**: `0.594 -> 0.579` (`-0.015`)
- **Mean Astra Sameness**: `4.44 / 10 -> 4.69 / 10` (`+0.25`)
- **Baked `.glb` Total**: `16` files, `1,284.7 KB` (`1.25 MB`), `58,626` triangles (`35.8 KB`–`117.6 KB` per file)
- **Visual Match Verdict**: **0 / 16** true visual matches (highest Astra scores are `535 Isometric Pixel` at `6.2 / 10` and `536 Hidden-Line Teapot` at `6.1 / 10`, both passing the numeric gate). Procedural `.glb` silhouettes closed a large portion of the rigid-body and sculptural gap (`533` `+1.5`, `136` `+1.0`, `503` `+0.7`, `536` `+0.7`, `535` `+0.4`, `553` `+0.4`), while full-figure skeletal/cloth character acting (`475`, `449`, `496`, `370`), multi-layer painterly ink brushwork (`473`), and complex street/feast prop density (`503`, `227`, `271`) still clearly differ from the hand-coded C++ reference clips.

### Checked-In `.glb` Convention

Baked `.glb` files are checked into `apps/docs/public/showcase/cpp-styles/*.glb` following the repository's existing static showcase convention (`apps/docs/public/showcase/{pip,fox,littlest-tokyo}/`), so the docs site and browser examples serve static assets with zero build-step coupling. Byte-for-byte reproducibility against `examples/scripts/build-cpp-meshes.ts` is enforced on every PR by `npm run verify:cpp-meshes` in the `ts-sdk` CI job.
