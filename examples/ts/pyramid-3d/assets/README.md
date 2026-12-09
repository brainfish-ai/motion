# Pyramid 3D Assets

## Placeholder Status

The current textures are PLACEHOLDER SOLID COLORS for development only. These must be replaced with actual CC0 PBR texture sets before deployment.

## Required CC0 Textures

### Limestone (Weathered Ancient Stone)
- **Resolution**: 2048x2048 (2K) for high quality, 1024x1024 for low
- **Maps needed**:
  - `limestone_albedo.jpg` - Warm tan/beige base color (RGB, sRGB)
  - `limestone_normal.jpg` - Surface detail normals (RGB, Linear, OpenGL +Y green)
  - `limestone_roughness.jpg` - Roughness in GREEN channel (Linear, packed as metallic/roughness)
  - `limestone_ao.jpg` - Ambient occlusion in RED channel (Linear)
- **Recommended sources**:
  - ambientCG: Search for "limestone", "sandstone", "rock" with weathering
  - Poly Haven: Search for ancient stone textures
- **Look**: Weathered blocks with chisel marks, slight erosion, warm desert tone

### Granite (Rough-Dressed Red Granite)
- **Resolution**: 2048x2048 (2K) for high quality, 1024x1024 for low
- **Maps needed**:
  - `granite_albedo.jpg`
  - `granite_normal.jpg`
  - `granite_roughness.jpg` (GREEN channel)
  - `granite_ao.jpg` (RED channel)
- **Recommended sources**:
  - ambientCG: Search for "granite" or "rock rough"
  - Poly Haven: Red/pink granite textures
- **Look**: Coarser than limestone, darker reddish tone, rough-dressed surface

### Sand (Desert Floor)
- **Resolution**: 2048x2048 (2K) for high quality, 1024x1024 for low
- **Maps needed**:
  - `sand_albedo.jpg`
  - `sand_normal.jpg`
  - `sand_roughness.jpg` (GREEN channel)
- **Recommended sources**:
  - ambientCG: "sand", "ground sand"
  - Poly Haven: Fine desert sand textures
- **Look**: Fine sand with subtle ripples or footprints

### Flame Sprite
- **Resolution**: 512x512
- **Format**: 2x2 flipbook animation (4 frames total)
- **Maps needed**:
  - `flame.jpg` - Additive flame sprite sheet
- **Recommended sources**:
  - Hand-painted or generated sprite
  - Or: Extract from CC0 fire VFX pack
- **Look**: Warm orange/yellow flame, animated, works well with additive blend

## Processing Steps

1. **Download** textures from verified CC0 sources (ambientCG.com, polyhaven.com)
2. **Verify** license is CC0 Public Domain
3. **Resize** to target resolution (2K for high, 1K for low)
4. **Pack** roughness into GREEN channel of metallic/roughness map (blue channel can be 0)
5. **Pack** AO into RED channel
6. **Compress** as JPEG quality 85-90
7. **Optimize** with jpegoptim or similar
8. **Test** in-engine for seamless tiling and correct colors
9. **Document** exact source URL and artist credit in LICENSES.md

## Target File Sizes (JPEG compressed)
- 2K albedo/normal: ~300-500KB each
- 2K roughness/AO: ~200-300KB each (single channel, compresses well)
- 1K textures: ~100-150KB each
- Flame sprite: ~50-80KB

## Important Notes
- Normal maps MUST have green pointing up (+Y OpenGL convention)
- Roughness goes in GREEN channel (glTF packed format)
- AO goes in RED channel
- All textures should tile seamlessly
- Test with instanced blocks to verify no obvious repetition
- Consider subtle per-instance color variation in materials
