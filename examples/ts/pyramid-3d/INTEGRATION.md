# Pyramid 3D Look System - Integration Guide for STREAM A

## Overview

This document describes how STREAM A (geometry/controls) should integrate with STREAM B's look system.

## Contract

### Input (from STREAM A)

STREAM A provides:
1. Base scene with geometry nodes
2. Surface groups: arrays of node IDs tagged by material type
3. Player/camera node ID for torch attachment
4. Quality tier selection

### Output (from STREAM B)

STREAM B's `applyPyramidLook()` applies:
1. PBR materials to all surfaces
2. Handheld torch (model, light, particles, animation)
3. Atmosphere (fog, sky, post effects)

## API Usage

```typescript
import { applyPyramidLook, addBrazier, type PyramidLookContext } from "./look.ts";

// 1. Build your base scene with geometry
const baseScene: Scene = defineScene({
  nodes: {
    // Your instanced masonry blocks, passages, chambers, etc.
    // Tag them or track IDs by material type
  },
  timeline: { duration: 60 },
});

// 2. Create context with surface groups
const ctx: PyramidLookContext = {
  scene: baseScene,
  surfaceGroups: {
    limestone: ["wall_descend_1", "corbel_gallery_1", ...], // Weathered limestone
    granite: ["wall_chamber_1", "coffer", ...],              // Rough granite
    floor: ["floor_descend", "floor_gallery", ...],          // Sandy floors
    ceiling: ["ceiling_gallery", ...],                       // Ceiling surfaces
    exterior: ["casing_block_1", ...],                       // Night exterior
  },
  playerNode: "player", // Your first-person controller node
  quality: detectQuality(), // "high" or "low" based on device
};

// 3. Apply look
const scene = applyPyramidLook(ctx);

// 4. Optional: Add wall braziers for static lighting
addBrazier(scene, "brazier_entrance", [-1, 1.5, 2], ctx.quality);
addBrazier(scene, "brazier_chamber", [0, 2, -8], ctx.quality);

export default scene;
```

## Surface Groups

### Limestone (Weathered Ancient Stone)
- **Use for**: Corridor walls, corbelled courses, general masonry
- **Look**: Warm tan/beige, weathered chisel marks, slight erosion
- **Material**: PBR with normal/roughness/AO

### Granite (Rough-Dressed)
- **Use for**: King's Chamber walls/ceiling, Antechamber, coffer
- **Look**: Darker reddish-brown, coarser surface, rough-dressed
- **Material**: PBR with normal/roughness/AO

### Floor
- **Use for**: Passage floors, chamber floors
- **Look**: Fine desert sand, subtle ripples
- **Material**: PBR with normal/roughness

### Ceiling
- **Use for**: Corridor ceilings, chamber ceilings
- **Look**: Currently uses same material as walls (limestone or granite)
- **Material**: Can be specialized if needed

### Exterior
- **Use for**: Polished casing stones, ground plane
- **Look**: Night sky background, smooth polished stone
- **Material**: Reflective casing (not yet implemented - placeholder)

## Torch Behavior

The torch is automatically:
- Attached to `playerNode` as a child
- Positioned in right-hand view (0.3, -0.2, -0.4) relative to camera
- Animated with flicker (position jitter + flame pulse)
- Lit with warm point light (range 6-8m)
- Emitting rising ember particles

**No additional work needed** - just provide the player node ID.

## Quality Tiers

### High (WebGPU / Desktop)
- 2K textures (2048x2048)
- 20 torch particles
- 8m light range
- Soft shadows (softness 1.5)
- More fog scatter (0.6) for torch glow

### Low (WebGL2 / Mobile)
- 1K textures (1024x1024)
- 8 torch particles
- 6m light range
- Harder shadows (softness 0.8)
- Denser fog (0.12 vs 0.08) to hide LOD
- Less scatter (0.3) for performance

**Recommendation**: Detect based on device capabilities and user preference.

## Texture Assets

### Current Status
Texture paths are **placeholders**. See `assets/README.md` for requirements.

### Required CC0 Textures
You must provide or source:
- Limestone: albedo, normal, roughness (green channel), AO (red channel)
- Granite: albedo, normal, roughness (green channel), AO (red channel)
- Sand: albedo, normal, roughness (green channel)
- Flame sprite: 512x512, 2x2 flipbook animation

### Serving
Textures must be accessible at `/examples/pyramid-3d/assets/*.jpg`. Update `ASSETS` path in `look.ts` if serving from a different location (e.g., `/showcase/pyramid-3d/assets/`).

## Geometry Requirements

### UVs
All geometry nodes should have proper UVs for texture mapping. The materials do NOT use triplanar mapping (not available in Motion SDK).

### Instancing
Instanced blocks work fine - the per-instance variation is minimal (materials use solid colors as base with texture overlay).

### Normals
Provide vertex normals for smooth shading. Normal maps add surface detail on top.

## Testing

### Testbed
Run `look-testbed.ts` independently to verify the look system without geometry:
```bash
node examples/ts/pyramid-3d/look-testbed.ts > testbed.json
motion-sdk render testbed.json -o testbed.png --t 0
```

### Full Integration
Once geometry is ready:
```bash
node examples/ts/pyramid-3d/pyramid-3d-world.ts > scene.json
motion-sdk render scene.json -o frame.png --t 5
```

Verify:
- Torch appears in view
- Surfaces have correct materials
- Lighting is warm and flickering
- Fog creates depth
- Post effects are subtle

### Performance
Test on mid-range Android (Pixel 6a or similar):
- Target 30fps minimum
- Use "low" quality tier
- Monitor particle count and light range

## Common Issues

### Textures Not Loading
- Check asset paths match your serving location
- Verify CORS headers if served from different domain
- Confirm files exist and are valid JPEG

### Torch Not Visible
- Check `playerNode` ID is correct
- Verify parent hierarchy doesn't hide it
- Look for the flame sprite and particles

### Dark/Bright
- Adjust `lighting.lights.ambient.intensity` (default 0.05)
- Tune torch light intensity/range
- Check post.grade.contrast (default 1.25)

### Performance Issues
- Switch to "low" quality tier
- Reduce particle counts
- Smaller texture sizes
- Disable bloom on low-end devices

## Merge Strategy

STREAM B branch: `cursor/pyramid-3d-look-0acd`
STREAM A branch: `feat/pyramid-3d-world` (assumed)

**Recommendation**: STREAM A merges from STREAM B when ready, as the look system is non-blocking and self-contained. Test the merge locally first to ensure no conflicts.

## Contact

Questions or issues? Check:
1. `examples/ts/pyramid-3d/look.ts` - Implementation
2. `examples/ts/pyramid-3d/look-testbed.ts` - Test scene
3. `examples/ts/pyramid-3d/assets/README.md` - Texture requirements
4. This file - Integration guide

## Final Notes

- No engine modifications required
- All features use existing Motion SDK APIs
- TypeScript type-safe with full hover docs
- Commits signed off as Ajain Vivek
- Ready for STREAM A integration
