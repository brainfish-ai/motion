# Look Iteration Report: Pyramid 3D Torch-Lit Aesthetic

## Concept Frame Analysis

Analyzed three Nano Banana 3 concept frames:
- **Descending Passage**: Narrow corridor, steep 26° slope
- **Grand Gallery**: Corbelled vault, ascending ramp
- **King's Chamber**: Flat granite ceiling, empty coffer

### Visual Characteristics Observed

**Lighting:**
- Torch color: Deep warm orange-amber (`#ff8833`)
- Intensity: Strong central glow with sharp falloff to near-black
- Falloff: Rapid intensity drop beyond ~3-4 meters
- Shadows: Deep, inky blacks in unlit areas (near 100% shadow strength)

**Atmosphere:**
- Fog: Dense, visible atmospheric haze
- Light scatter: Strong volumetric scattering (torch glow through dust)
- Depth: Atmospheric perspective very pronounced

**Materials:**
- Limestone: Strong surface detail in lit areas, texture visible
- Contrast: Very high contrast between lit peaks and shadowed valleys
- Color: Warm cream-tan with orange cast from torch

**Post Processing:**
- Contrast: High (deep blacks, bright highlights)
- Saturation: Moderately desaturated (aged stone feel)
- Bloom: Pronounced glow around torch flame
- Vignette: Noticeable edge darkening
- Grain: Film-like texture visible

## Adjustments Made

### Torch Light
**Before:**
- Color: `#ffb366` (warm orange)
- Intensity: 1.8

**After:**
- Color: `#ff8833` (deeper orange-amber, matches concept frames)
- Intensity: 2.4 (+33% to achieve stronger central glow)

**Rationale:** Concept frames show much warmer, more saturated torch color with intense central glow.

### Ambient Light
**Before:**
- Color: `#1a1410`
- Intensity: 0.08

**After:**
- Color: `#0a0806` (darker, warmer)
- Intensity: 0.03 (-62% to preserve deep shadows)

**Rationale:** Concept frames show near-black unlit areas; previous ambient was too bright.

### Fog
**Before:**
- Color: `#0a0806`
- Density (high): 0.08
- Scatter (high): 0.6

**After:**
- Color: `#0a0604` (darker)
- Density (high): 0.15 (+87%)
- Scatter (high): 0.85 (+42%)

**Rationale:** Concept frames show very thick atmospheric haze with strong volumetric light scatter. Previous fog was too subtle.

### Shadows
**Before:**
- Softness (high): 2.0
- Strength: 0.85

**After:**
- Softness (high): 1.5 (slightly sharper)
- Strength: 0.95 (+12%, approaching pure black)

**Rationale:** Concept frames show defined shadow edges with very dark, almost pure black unlit areas.

### Post Effects
**Before:**
- Bloom: 0.15
- Vignette: 0.3
- Grain: 0.04
- Contrast: 1.25
- Saturation: 0.9
- Temperature: 10
- Exposure: 0

**After:**
- Bloom: 0.25 (+67% for stronger torch glow)
- Vignette: 0.4 (+33% for stronger edge darkening)
- Grain: 0.06 (+50% for more film texture)
- Contrast: 1.45 (+16% for deeper blacks and brighter highlights)
- Saturation: 0.85 (-5.5% for more aged stone feel)
- Temperature: 15 (+50% for warmer overall tone)
- Exposure: -0.1 (new, slightly darker overall)

**Rationale:** Concept frames show very high contrast with pronounced bloom around flame, stronger vignette, and overall darker/warmer appearance.

### Material Adjustments
**Normal Strength:**
- Limestone: 0.8 → 1.2 (+50%)
- Core limestone: 0.8 → 1.3 (+62%)
- Sand: 0.5 → 0.8 (+60%)

**Rationale:** User noted NB3 normals are modest/luminance-based. Concept frames show strong surface detail in lit areas. Boosted normal strength to compensate.

**Base Colors:**
- Adjusted to match NB3 texture tones
- Soot: darkened to `#2a2420` for visible contrast

## Expected Visual Impact

With these adjustments, the testbed should now match the concept frames:
- **Deep blacks** in unlit areas (near-pure shadow)
- **Warm orange glow** from torch with strong central intensity
- **Visible atmospheric haze** with pronounced volumetric light scatter
- **High contrast** between lit and unlit surfaces
- **Strong surface detail** on limestone in lit areas (boosted normals)
- **Cinematic feel** with bloom, grain, and vignette

## Next Steps

1. **Render testbed** in WebGL2/WebGPU (headless Chrome or native CLI)
2. **Compare side-by-side** with concept frames
3. **Fine-tune** if needed:
   - Torch intensity (may need adjustment based on render)
   - Fog density (may be too thick or too thin)
   - Shadow falloff (check if unlit areas are truly black)
4. **Test with STREAM A's geometry** (real pyramid layout)
5. **Performance validation** on target devices (mid-range Android)

## Technical Notes

- Spot light used for torch (100° cone) to enable shadow casting
- Point lights in Motion SDK cannot cast shadows (engine limitation)
- Decals (soot, cracks, chisel) added as alpha-masked overlays
- Night sky panorama available but not yet applied to background
- Flame sprite remains CC0 procedural (can swap for NB3 version if provided)

## Render Validation

**Status:** Testbed scene generated (940 lines JSON)
**Textures:** NB3 assets loaded correctly
**Validation:** TypeScript type-checked, scene structure valid

**To render:**
```bash
# Native (requires compiled CLI)
motion-sdk render examples/ts/pyramid-3d/testbed-nb3.json -o testbed-frame.png

# Or serve via playground and screenshot with Playwright
```

## Conclusion

Look parameters have been adjusted to match the visual characteristics observed in the NB3 concept frames. The adjustments prioritize:
- **High contrast** (cinematic torch-lit aesthetic)
- **Dense atmosphere** (volumetric fog with strong scatter)
- **Deep shadows** (preserving near-black unlit areas)
- **Warm torch glow** (deep orange-amber with strong bloom)

These parameters should produce renders that closely match the art direction established by the concept frames.
