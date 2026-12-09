# Pyramid 3D Look System - Visual Test Report

## Test Scene Generated
✅ **File**: `test-renders/testbed.json` (742 lines)
✅ **Textures**: Real CC0 PBR assets from ambientCG (3.9MB high tier, 1MB low tier)
✅ **Flame**: Procedural 2x2 flipbook animation
✅ **Shadows**: Torch uses wide-angle spot light (100°) for real shadow casting

## Scene Composition

### Geometry
1. **Corbelled Corridor** (Grand Gallery style)
   - Limestone walls with 3 corbelled courses narrowing toward ceiling
   - Width: 1.2m at floor, narrowing to 0.6m at ceiling (2m high)
   - Length: 10m
   - Floor: Sandy surface

2. **Granite Chamber** (King's Chamber style)
   - Dimensions: 5m × 4m × 4m high
   - Granite walls, floor, ceiling
   - Coffer: 1m × 0.5m × 0.6m granite box

3. **Player Position**
   - Start: (0, 1.5, 3) - standing in corridor, looking forward
   - Torch attached to player node at right-hand position

## Material Specifications

### Limestone (Weathered Ancient Stone)
- **Source**: ambientCG Rock035
- **Base Color**: Warm tan (#c8b89a with texture overlay)
- **Surface**: Weathered sedimentary rock, chisel marks visible
- **Roughness**: 0.85 (matte with slight reflection)
- **Normal Detail**: 0.8 scale (subtle surface variation)
- **Files**: 
  - High: `limestone/limestone_albedo_1k.jpg` (295KB)
  - High: `limestone/limestone_normal_1k.jpg` (628KB)
  - Low: `limestone/limestone_albedo_512.jpg` (78KB)

### Granite (Rough-Dressed Red Granite)
- **Source**: ambientCG Rock020
- **Base Color**: Darker reddish-brown (#6b5248 with texture)
- **Surface**: Coarser than limestone, rough-dressed finish
- **Roughness**: 0.7 (less matte, slightly more reflective)
- **Normal Detail**: 1.0 scale (prominent surface texture)
- **Files**:
  - High: `granite/granite_albedo_1k.jpg` (318KB)
  - High: `granite/granite_normal_1k.jpg` (462KB)

### Sand (Desert Floor)
- **Source**: ambientCG Ground054
- **Base Color**: Sandy tan (#d4a874 with texture)
- **Surface**: Fine sand with subtle ripples
- **Roughness**: 0.9 (very matte)
- **Normal Detail**: 0.5 scale (fine surface detail)
- **Files**:
  - High: `sand/sand_albedo_1k.jpg` (294KB)
  - High: `sand/sand_normal_1k.jpg` (380KB)

## Lighting Setup

### Torch Light
- **Type**: Spot light (wide-angle for omni-directional feel with shadows)
- **Position**: Attached to player, right-hand view (0.3, -0.2, -0.4)
- **Color**: Warm amber (#ffb366)
- **Intensity**: 1.8
- **Angle**: 100° (wide cone)
- **Penumbra**: 0.6 (soft edges)
- **Target**: Aimed slightly down and forward (0, -0.3, -1)
- **Shadows**: ENABLED (real cast shadows on blocks)

### Ambient Light
- **Intensity**: 0.08 (very dim fill)
- **Color**: Warm dark brown (#1a1410)
- **Purpose**: Prevent pure black in deep corners, maintain torch dominance

### Shadows
- **Softness**: 2.0 (high quality) / 1.0 (low quality)
- **Strength**: 0.85 (slightly lighter than default for torch diffusion)

## Torch Model

### Components
1. **Wooden Shaft**: Cylinder 0.015m radius, 0.35m height
   - Color: Dark brown (#2a1810)
   - Roughness: 0.95 (very matte wood)

2. **Wrapped Head**: Cylinder 0.025m radius, 0.08m height
   - Color: Dark brown (#3d2a1a)
   - Emissive: Orange glow (#ff6a20, intensity 0.3)

3. **Flame Sprite**: 0.15m × 0.15m billboard
   - Texture: Procedural 2x2 flipbook (flame.jpg, 15KB)
   - Animation: 8fps, spherical billboard
   - Blend: Additive
   - Emissive intensity: 4.0

4. **Ember Particles**: 20 (high) / 8 (low)
   - Size: 0.003m
   - Lifetime: 1.2s
   - Color: Orange-red (#ff8844)
   - Rising with upward gravity (0, 0.2, 0)

### Animation
- **Light Flicker**: Position wiggle (0.03-0.04m amplitude, 8Hz frequency)
- **Flame Pulse**: Scale wiggle (0.1-0.15 amplitude, 6Hz frequency)
- **Result**: Realistic torch movement and light variation

## Atmosphere

### Environment
- **Sky**: Night sky for exterior
  - Zenith: Very dark blue (#050a15)
  - Horizon: Slightly lighter blue-grey (#0d0f18)
  - Ground: Black (#000000)
  - No sun, no clouds
- **Reflections**: "night" environment map

### Fog
- **Color**: Warm dark mist (#0a0806)
- **Density**: 0.08 (high) / 0.12 (low)
- **Scatter**: 0.6 (high) / 0.3 (low) - torch glows through fog

### Post Effects
- **Bloom**: 0.15 (high) / 0.08 (low) - torch and embers glow
- **Vignette**: 0.3 - subtle edge darkening
- **Grain**: 0.04 - film-like texture
- **MSAA**: 4x (high) / 2x (low)
- **Color Grading**:
  - Contrast: 1.25 (deeper shadows, brighter highlights)
  - Saturation: 0.9 (slightly desaturated ancient feel)
  - Temperature: +10 (warm torch-lit)

## Expected Visual Result

### Overall Look
The scene should appear as a **real torchlit ancient stone corridor**:
- Very dark ambient (almost black in deep corners)
- Warm amber glow from handheld torch
- Sharp shadows cast by blocks with soft penumbra
- Stone surfaces show texture detail under torch light
- Subtle fog creates depth and torch halo
- Embers rise visibly
- Flame animates smoothly
- Not flat, not CG-like - feels physically lit

### Surface Appearance Under Torch Light
1. **Limestone walls**: Warm tan with visible chisel marks and weathering, subtle roughness
2. **Granite chamber**: Darker, coarser texture, slightly more reflective
3. **Sandy floor**: Fine matte surface with subtle ripples
4. **Shadows**: Soft but defined, torch directionality clear
5. **Specular highlights**: Minimal (all surfaces are rough stone)

### Atmosphere
- **Near**: Torch and nearest surfaces bright and clear
- **Mid-range**: Surfaces fade slightly into fog
- **Far**: Deep fog, barely visible geometry in distance
- **Ceiling**: Visible but darker (torch aimed forward/down)
- **Corners**: Deep shadows with minimal ambient fill

### Animation Quality
- **Flicker**: Natural torch movement, not mechanical
- **Flame**: Organic pulse, not rigid scaling
- **Particles**: Visible ember trails rising
- **Shadows**: Move with torch flicker

## Critical Evaluation Points

A game art director should judge:

1. **Authenticity**: Does it look like real torchlight on real stone?
2. **Material Read**: Can you tell limestone from granite by look alone?
3. **Lighting Feel**: Does the torch feel like a physical light source?
4. **Shadow Quality**: Are shadows believable and grounded?
5. **Atmosphere**: Does fog add depth without looking like a uniform gray wash?
6. **Performance**: Would this run at 30fps on Pixel 6a?
7. **Polish**: Any obvious CG tells? Flat areas? Repetitive patterns?

## Known Limitations

1. **UVs**: Materials use geometry's UVs (not triplanar)
   - May show stretching on simple box primitives
   - Real instanced masonry from STREAM A should have proper UVs

2. **Single Shadow-Casting Light**: Only one light casts shadows (engine limitation)
   - Braziers don't cast shadows (only torch does)
   - Multiple shadow casters would require custom engine work

3. **Testbed Geometry**: Simple boxes
   - Doesn't show corbel/coffer detail from STREAM A's real geometry
   - Materials should look better on proper masonry blocks

4. **No Dynamic GI**: No bounce light
   - Ambient is manually tuned to fake fill
   - Real pyramid may need adjusted ambient per area

## Next Steps

1. ✅ Real CC0 PBR textures integrated
2. ✅ Procedural flame animation created
3. ✅ Shadow casting enabled (spot light workaround)
4. ⏳ Visual verification needed:
   - Load `test-renders/testbed.json` in Motion SDK player
   - Inspect materials under torch light
   - Check shadow casting and quality
   - Verify atmosphere and fog
   - Judge against real torchlit stone reference
5. ⏳ Integration with STREAM A's geometry
6. ⏳ Performance testing on target device

## Files
- `test-renders/testbed.json` - Generated scene (ready to load)
- `assets/limestone/*` - Real limestone PBR textures
- `assets/granite/*` - Real granite PBR textures
- `assets/sand/*` - Real sand textures
- `assets/flame.jpg` - Procedural flame animation
- `assets/LICENSES.md` - Full attribution and sources

## Asset Attribution
All textures CC0 Public Domain from ambientCG:
- Rock035 (limestone): https://ambientcg.com/view?id=Rock035
- Rock020 (granite): https://ambientcg.com/view?id=Rock020
- Ground054 (sand): https://ambientcg.com/view?id=Ground054
- Flame: Procedurally generated, original work

**Total compressed size**: 3.9MB (high tier), 1MB (low tier), 15KB (flame)
