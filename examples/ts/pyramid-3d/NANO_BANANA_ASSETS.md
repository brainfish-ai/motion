# Nano Banana 3 Generated Assets - Drop-In Guide

## Overview

The look system is now fully data-driven via `texture-manifest.ts`. When the Nano Banana 3 generated assets arrive, they can be dropped in by:

1. Creating the `examples/ts/pyramid-3d/assets/nb3/` directory
2. Placing all textures in the structure below
3. Switching `ACTIVE_MANIFEST` in `texture-manifest.ts`

## Expected Asset Structure

```
examples/ts/pyramid-3d/assets/nb3/
├── limestone_albedo_1k.jpg       (seamless limestone)
├── limestone_albedo_512.jpg
├── limestone_normal_1k.jpg
├── limestone_normal_512.jpg
├── limestone_roughness_1k.jpg    (packed: roughness in GREEN channel)
├── limestone_roughness_512.jpg
├── limestone_ao_1k.jpg          (packed: AO in RED channel)
├── limestone_ao_512.jpg
│
├── core_limestone_albedo_1k.jpg  (core limestone variant)
├── core_limestone_albedo_512.jpg
├── core_limestone_normal_1k.jpg
├── core_limestone_normal_512.jpg
├── core_limestone_roughness_1k.jpg
├── core_limestone_roughness_512.jpg
├── core_limestone_ao_1k.jpg
├── core_limestone_ao_512.jpg
│
├── granite_albedo_1k.jpg        (rough-dressed granite)
├── granite_albedo_512.jpg
├── granite_normal_1k.jpg
├── granite_normal_512.jpg
├── granite_roughness_1k.jpg
├── granite_roughness_512.jpg
├── granite_ao_1k.jpg
├── granite_ao_512.jpg
│
├── sand_albedo_1k.jpg           (desert sand floor)
├── sand_albedo_512.jpg
├── sand_normal_1k.jpg
├── sand_normal_512.jpg
├── sand_roughness_1k.jpg
├── sand_roughness_512.jpg
├── sand_ao_1k.jpg
├── sand_ao_512.jpg
│
├── soot_albedo_1k.jpg           (darkened/soot-covered surfaces)
├── soot_albedo_512.jpg
├── soot_normal_1k.jpg
├── soot_normal_512.jpg
├── soot_roughness_1k.jpg
├── soot_roughness_512.jpg
├── soot_ao_1k.jpg
├── soot_ao_512.jpg
│
├── flame.jpg                     (2x2 flipbook animation)
│
├── night_sky_panorama.jpg       (equirectangular panorama)
│
└── decals/
    ├── soot_alpha.png           (alpha-masked soot decal)
    ├── crack_alpha.png          (alpha-masked crack decal)
    └── chisel_alpha.png         (alpha-masked chisel mark decal)
```

## Switching to Nano Banana Assets

### Step 1: Place Assets
Copy all Nano Banana 3 generated files into `examples/ts/pyramid-3d/assets/nb3/` following the structure above.

### Step 2: Update Manifest
In `texture-manifest.ts`, change:

```typescript
// FROM:
export const ACTIVE_MANIFEST = DEFAULT_MANIFEST;

// TO:
export const ACTIVE_MANIFEST = NANO_BANANA_MANIFEST;
```

### Step 3: Verify Paths
Check that the paths in `NANO_BANANA_MANIFEST` match the actual file names. Adjust if needed.

### Step 4: Test
Generate the testbed scene and verify textures load:

```bash
node examples/ts/pyramid-3d/look-testbed.ts > testbed.json
# Inspect testbed.json for correct texture paths
```

## Concept Frame Art Direction

When concept frames arrive (descending passage, Grand Gallery, King's Chamber), use them to:

1. **Adjust lighting intensities** to match reference brightness
2. **Tune material base colors** if needed
3. **Adjust normal scales** to match perceived surface detail
4. **Tune fog density** to match atmospheric depth
5. **Adjust shadow softness/strength** to match reference shadows
6. **Review post effects** (contrast, saturation, temperature) against frames

The look system parameters to adjust are in `look.ts`:
- Material base colors: `createMaterial()` calls
- Normal scales: third parameter to `createMaterial()`
- Torch intensity: `lighting.lights.torch.spot.intensity`
- Ambient: `lighting.lights.ambient.ambient.intensity`
- Fog: `environment.fog.density` and `scatter`
- Shadows: `lighting.shadows.softness` and `strength`
- Post: `post.grade.contrast`, `saturation`, `temperature`

## Decals (Optional)

If decals are provided, they can be applied to specific nodes:

```typescript
// In STREAM A's scene, add decals to nodes:
{
  parent: "wall_1",
  mesh: {
    geometry: { plane: { size: [0.5, 0.5] } },
    material: "decal_soot", // or decal_crack, decal_chisel
    // Position flush against wall
  }
}
```

Create decal materials in `look.ts`:

```typescript
// In setupMaterials, after loading decal textures:
if (scene.textures.decal_soot) {
  scene.materials.decal_soot = {
    map: { texture: "decal_soot" },
    alpha_map: { texture: "decal_soot" }, // Alpha in texture
    alpha_cutoff: 0.1,
    unlit: false,
    double_sided: false,
  };
}
```

## Night Sky Panorama

If provided, the night sky panorama will replace the procedural sky:

```typescript
// In setupAtmosphere:
if (scene.textures.night_sky) {
  // Use as environment background
  scene.environment.background = {
    // ... configure equirectangular panorama
  };
}
```

## Texture Requirements

All Nano Banana 3 textures should be:
- **Format**: JPEG for albedo/normal/roughness/AO, PNG for decals (alpha)
- **Channels**: 
  - Roughness in GREEN channel (packed metallic/roughness)
  - AO in RED channel
  - Decals with alpha channel
- **Normal maps**: OpenGL convention (+Y green up)
- **Compression**: High quality JPEG (88-92) for size optimization
- **Seamless**: All PBR textures should tile seamlessly

## Current Stand-Ins

The current CC0 textures from ambientCG will remain as fallbacks:
- Rock035 (limestone)
- Rock020 (granite)
- Ground054 (sand)
- Procedural flame

These serve as placeholders until Nano Banana 3 assets arrive.

## Testing After Drop-In

1. Generate test scene: `node look-testbed.ts > testbed.json`
2. Visual inspection of concept frames against testbed
3. Iterate on lighting/material parameters to match art direction
4. Test with STREAM A's real geometry
5. Performance test on target devices

## Notes

- The manifest system supports partial updates (some NB3, some CC0)
- Base colors can be adjusted in `createMaterial()` calls
- Material properties (roughness, normal scale) are independent of textures
- Quality tiers (1K vs 512) are automatically selected based on `quality` parameter
