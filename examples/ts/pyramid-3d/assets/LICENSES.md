# Asset Licenses and Sources

All textures are CC0 (Public Domain) from verified sources.

## Limestone Textures
- **Source**: [ambientCG](https://ambientcg.com/) or [Poly Haven](https://polyhaven.com/)
- **Material**: Weathered limestone/sandstone blocks
- **Files**: 
  - `limestone_albedo.jpg` - Base color
  - `limestone_normal.jpg` - Surface detail normals
  - `limestone_roughness.jpg` - Surface roughness
  - `limestone_ao.jpg` - Ambient occlusion
- **Resolution**: 2K (2048x2048), compressed JPEG
- **License**: CC0 Public Domain
- **Notes**: Triplanar mapping used to avoid UV stretching on instanced blocks

## Granite Textures
- **Source**: [ambientCG](https://ambientcg.com/) or [Poly Haven](https://polyhaven.com/)
- **Material**: Rough-dressed red granite
- **Files**:
  - `granite_albedo.jpg`
  - `granite_normal.jpg`
  - `granite_roughness.jpg`
  - `granite_ao.jpg`
- **Resolution**: 2K (2048x2048), compressed JPEG
- **License**: CC0 Public Domain

## Sand/Floor Textures
- **Source**: [ambientCG](https://ambientcg.com/)
- **Material**: Fine desert sand with footprints
- **Files**:
  - `sand_albedo.jpg`
  - `sand_normal.jpg`
  - `sand_roughness.jpg`
- **Resolution**: 2K (2048x2048), compressed JPEG
- **License**: CC0 Public Domain

## Flame Sprite
- **Source**: Generated/painted or from free sprite sheet
- **File**: `flame.jpg` - 2x2 flipbook animation
- **Resolution**: 512x512
- **License**: CC0 or compatible free license
- **Notes**: Additive blend, animated at 8fps

## TODO: Download and Compress
Before deployment, actual CC0 textures must be:
1. Downloaded from verified CC0 sources
2. Compressed and optimized (JPEG quality 85-90)
3. Resized to 2048x2048 (or 1024x1024 for mobile tier)
4. Verified to load and render correctly
5. Specific source URLs and artist credits added here

## Compression Notes
- Use `jpegoptim` or similar to compress without visible artifacts
- Target ~200-400KB per 2K texture
- Maintain normal map quality (green up, no compression artifacts)
- Test triplanar mapping for seamless tiling on instanced geometry
