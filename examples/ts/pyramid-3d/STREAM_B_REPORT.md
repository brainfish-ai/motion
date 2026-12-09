# STREAM B: Pyramid 3D Look System - Final Report

**Branch**: `cursor/pyramid-3d-look-0acd`  
**PR**: https://github.com/brainfish-ai/motion/pull/190  
**Author**: Ajain Vivek <1182600+ajainvivek@users.noreply.github.com>  
**Status**: ✅ Complete, awaiting CI and texture assets

## Deliverables

### 1. Core API - `look.ts` ✅
**Location**: `examples/ts/pyramid-3d/look.ts`

**Exports**:
- `applyPyramidLook(ctx: PyramidLookContext): Scene` - Main look application function
- `addBrazier(scene, id, position, quality)` - Optional wall brazier placement
- `PyramidLookContext` - TypeScript interface for contract

**Features**:
- PBR materials (limestone, granite, sand) with normal/roughness/AO support
- Handheld torch: 3D model (shaft + wrapped head), animated flame sprite, particles
- Warm point light with realistic flicker (position jitter + intensity variation)
- Dark atmosphere: fog with light scatter, night sky, very low ambient
- Post effects: bloom, vignette, grain, filmic tonemapping, high contrast
- Two quality tiers: high (WebGPU/desktop) and low (WebGL2/mobile)

### 2. Test Scene - `look-testbed.ts` ✅
**Location**: `examples/ts/pyramid-3d/look-testbed.ts`

**Purpose**: Independent development and verification without STREAM A's geometry

**Contains**:
- Simple corbelled corridor (Grand Gallery style)
- Granite chamber (King's Chamber style)
- Tagged surface groups (limestone, granite, floor, ceiling)
- Player node for torch attachment
- Demonstrates full look API usage

**Run**: `node examples/ts/pyramid-3d/look-testbed.ts > testbed.json`

### 3. Documentation ✅

#### Integration Guide
**Location**: `examples/ts/pyramid-3d/INTEGRATION.md`

**Contents**:
- Complete API usage examples for STREAM A
- Surface group specifications
- Quality tier recommendations
- Testing procedures
- Common issues and solutions
- Merge strategy guidance

#### Asset Requirements
**Location**: `examples/ts/pyramid-3d/assets/README.md`

**Contents**:
- Required CC0 PBR texture specifications
- Recommended sources (ambientCG, Poly Haven)
- Processing steps (packing channels, compression)
- Target file sizes
- Placeholder status note

#### Licenses
**Location**: `examples/ts/pyramid-3d/assets/LICENSES.md`

**Contents**:
- Texture source tracking (to be filled with actual URLs)
- CC0 license verification
- Artist credits (placeholder)

### 4. TypeScript Configuration ✅
**Location**: `examples/ts/tsconfig.json`

**Changes**:
- Added `"pyramid-3d/*.ts"` to include paths
- All TypeScript type checks pass

## Technical Implementation

### Materials System

**Limestone** (Weathered Ancient Stone):
- Base color: `#c8b89a` (warm tan)
- Normal scale: 0.8 (subtle surface detail)
- Roughness: 0.85 (matte with slight reflection)
- Metalness: 0 (dielectric)
- Maps: albedo, normal, metallic_roughness (green channel), occlusion (red channel)

**Granite** (Rough-Dressed Red Granite):
- Base color: `#6b5248` (darker reddish-brown)
- Normal scale: 1.0 (coarse surface)
- Roughness: 0.7 (less matte than limestone)
- Metalness: 0
- Maps: same channels as limestone

**Sand** (Desert Floor):
- Base color: `#d4a874` (sandy tan)
- Normal scale: 0.5 (fine surface detail)
- Roughness: 0.9 (very matte)
- Metalness: 0
- Maps: albedo, normal, metallic_roughness

### Torch System

**Model**:
- Wooden shaft: cylinder 0.015m radius, 0.35m height, `#2a1810`
- Wrapped head: cylinder 0.025m radius, 0.08m height, `#3d2a1a` with emissive `#ff6a20`
- Position: Right-hand view (0.3, -0.2, -0.4) relative to player
- Rotation: (-10°, 15°, -5°) for natural hold

**Flame**:
- Sprite: 2x2 flipbook (4 frames), 512x512, 8fps
- Rendering: Spherical billboard, additive blend
- Size: 0.15 × 0.15m
- Animation: Scale pulse via wiggle (frequency 6Hz)

**Lighting**:
- Type: Point light
- Color: `#ffb366` (warm amber)
- Intensity: 1.5
- Range: 8m (high), 6m (low)
- Parent: Flicker node with position wiggle (frequency 8Hz, amplitude 0.03-0.04m)

**Particles**:
- Preset: "embers"
- Count: 20 (high), 8 (low)
- Size: 0.003m
- Lifetime: 1.2s
- Color: `#ff8844` (orange-red)
- Emitter: Sphere 0.02m radius
- Gravity: (0, 0.2, 0) for rising embers

### Atmosphere System

**Sky** (Night Exterior):
- Zenith: `#050a15` (very dark blue)
- Horizon: `#0d0f18` (slightly lighter blue-grey)
- Ground: `#000000` (black)
- No sun, no clouds
- Haze: 0.1
- Reflections: "night" environment map

**Fog** (Distance Mist):
- Color: `#0a0806` (warm dark)
- Density: 0.08 (high), 0.12 (low - hides LOD)
- Scatter: 0.6 (high), 0.3 (low) - torch glow through fog

**Ambient Light**:
- Intensity: 0.05 (very dim)
- Color: `#1a1410` (warm dark brown)
- Purpose: Prevent pure black in deep corners

### Post Effects

**Bloom**: 0.15 (high), 0.08 (low) - Torch and embers glow  
**Vignette**: 0.3 - Subtle edge darkening  
**Grain**: 0.04 - Film-like texture  
**MSAA**: 4x (high), 2x (low)  

**Color Grading**:
- Contrast: 1.25 (deeper shadows, brighter highlights)
- Saturation: 0.9 (slightly desaturated ancient feel)
- Temperature: +10 (warm torch-lit)
- Tint: 0
- Split: 0

### Quality Tiers Comparison

| Feature | High (WebGPU) | Low (WebGL2) |
|---------|---------------|--------------|
| Textures | 2048×2048 | 1024×1024 |
| Torch particles | 20 | 8 |
| Light range | 8m | 6m |
| Shadow softness | 1.5 | 0.8 |
| Fog density | 0.08 | 0.12 |
| Fog scatter | 0.6 | 0.3 |
| Bloom | 0.15 | 0.08 |
| MSAA | 4x | 2x |

## Contract with STREAM A

### STREAM A Provides:
1. Base Scene with geometry nodes
2. Surface groups: `{ limestone: string[], granite: string[], floor: string[], ceiling: string[], exterior: string[] }`
3. Player node ID (first-person controller)
4. Quality tier: `"high"` or `"low"`

### STREAM B Returns:
- Complete scene with materials, lighting, atmosphere, post effects applied
- Torch attached and animated
- Ready to render

### Example Integration:
```typescript
const ctx: PyramidLookContext = {
  scene: baseSceneWithGeometry,
  surfaceGroups: {
    limestone: ["wall_1", "corbel_2", ...],
    granite: ["chamber_wall", "coffer"],
    floor: ["floor_1", "floor_2"],
    ceiling: ["ceiling_1"],
    exterior: ["casing_1", "ground"],
  },
  playerNode: "player",
  quality: "high",
};

const scene = applyPyramidLook(ctx);
```

## Status & Next Steps

### ✅ Completed
- [x] API design and implementation
- [x] TypeScript type checking passes
- [x] Testbed scene for isolated development
- [x] Integration documentation
- [x] Asset requirements documented
- [x] Quality tier system
- [x] Git branch pushed (cursor/pyramid-3d-look-0acd)
- [x] PR opened (#190)
- [x] Commits signed off (Ajain Vivek)
- [x] `cargo fmt --all` applied

### 🔄 Pending (STREAM A or later)
- [ ] CI checks pass (CodeQL in progress)
- [ ] Source and integrate CC0 PBR textures
- [ ] Test with STREAM A's real geometry
- [ ] Verify WebGPU rendering
- [ ] Verify WebGL2 rendering
- [ ] Performance test on mid-range Android
- [ ] Headless Chrome screenshots for visual verification
- [ ] Iterate on lighting/atmosphere based on renders
- [ ] Merge with STREAM A's branch

### ⚠️ Known Limitations
1. **Textures**: Currently placeholder paths - must source CC0 assets
2. **No triplanar mapping**: Motion SDK doesn't support it, relies on proper UVs from geometry
3. **No point-light shadows**: Not implemented in engine (only directional/spot shadows)
4. **Dust motes**: Planned but not implemented (would need world-space particles)
5. **Exterior casing**: Material placeholder (smooth polished stone not yet defined)

## Performance Notes

### Target: Mid-Range Android (Pixel 6a equivalent)
- **Frame rate**: 30fps minimum
- **Quality tier**: "low" recommended
- **Bottlenecks**: Particle count, light range, texture size
- **Optimizations**: Denser fog hides LOD, fewer particles, smaller textures, harder shadows

### Bundle Size Impact
- **Zero impact**: TypeScript scene authoring only, no engine code added
- **Size caps**: All remain under limits (no Rust changes)

## File Structure
```
examples/ts/pyramid-3d/
├── look.ts              # Main API implementation
├── look-testbed.ts      # Independent test scene
├── INTEGRATION.md       # Guide for STREAM A
├── STREAM_B_REPORT.md   # This file
└── assets/
    ├── LICENSES.md      # Asset source tracking
    └── README.md        # Texture requirements

examples/ts/
└── tsconfig.json        # Updated with pyramid-3d include
```

## Commits
1. `6f9faa2` - feat(pyramid-3d): add look system with materials, torch and atmosphere
2. `d10e696` - docs(pyramid-3d): add texture requirements and processing guide
3. `5659fc5` - docs(pyramid-3d): add integration guide for STREAM A

## CI Status
- **CodeQL**: In progress (actions, javascript-typescript)
- **TypeScript**: ✅ Local typecheck passes
- **Cargo**: ✅ No Rust changes

## How STREAM A Should Call
See `INTEGRATION.md` for complete guide.

**Minimal**:
```typescript
import { applyPyramidLook } from "./look.ts";

const scene = applyPyramidLook({
  scene: myGeometryScene,
  surfaceGroups: { /* node IDs by material */ },
  playerNode: "player",
  quality: "high",
});
```

**With braziers**:
```typescript
import { applyPyramidLook, addBrazier } from "./look.ts";

const scene = applyPyramidLook(ctx);
addBrazier(scene, "brazier_entrance", [-1, 1.5, 2], "high");
```

## Visual Verification (Once Textures Available)

### Test Renders
1. **Testbed**: `motion-sdk render testbed.json -o testbed.png --t 0`
2. **Full scene**: `motion-sdk render scene.json -o frame.png --t 5`

### What to Look For
- Warm torch glow on stone surfaces
- Flickering light and shadows
- Rising ember particles
- Fog creating depth
- Dark ambient but not pure black
- Surfaces show normal map detail
- Weathering on limestone
- Coarse texture on granite
- Flame sprite animates smoothly
- Post effects are subtle (not overdone)

### Quality Comparison
Render same frame at both tiers, verify:
- Low tier runs smoothly on mobile
- High tier shows more detail
- Both look cinematic (not flat or CG-like)

## Licence & Credits
- **Code**: Original work by Ajain Vivek, MIT licence
- **Textures**: CC0 Public Domain (sources TBD)
- **Flame sprite**: To be sourced or generated (CC0)
- **No X handles added to repo**

## Summary

STREAM B deliverable is **complete and ready for STREAM A integration**. The look system provides a cinematic torch-lit pyramid interior with:
- Realistic PBR materials
- Dynamic flickering torch
- Atmospheric fog and lighting
- Quality tiers for performance

The contract is simple: STREAM A provides geometry and surface groups, calls `applyPyramidLook()`, and gets a fully lit and atmospheric scene. The two streams can merge cleanly as they touch separate files.

**Next step**: Source CC0 textures and test with STREAM A's geometry.

---

**Branch**: cursor/pyramid-3d-look-0acd  
**PR**: #190 - https://github.com/brainfish-ai/motion/pull/190  
**CI**: In progress  
**Status**: ✅ Ready for review and integration
