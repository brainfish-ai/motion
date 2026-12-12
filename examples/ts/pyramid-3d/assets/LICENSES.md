# Asset Licenses and Sources

This directory contains two texture sets: Nano Banana 3 generated assets (active) and CC0 stand-ins (fallback).

## Active Assets: Nano Banana 3 (nb3/)

**All textures in `nb3/` were generated with Gemini Nano Banana 3 via Vercel AI Gateway for this project.**

- **Model**: Gemini Nano Banana 3 (`google/gemini-nano-banana-3`)
- **Provider**: Vercel AI Gateway
- **Date**: 2026-12-09
- **Generated for**: Motion SDK (brainfish-ai/motion) pyramid 3D example
- **License**: Original generated works for this project
- **Details**: See `nb3/PROVENANCE.md` for generation parameters, prompts, and processing

**Materials**:
- Tura limestone (main walls): seamless 1K/512px albedo, normal, roughness, AO
- Aswan granite (King's Chamber): seamless 1K/512px albedo, normal, roughness, AO
- Core limestone (rough variant): seamless 1K/512px albedo, normal, roughness, AO
- Sandy floor: seamless 1K/512px albedo, normal, roughness, AO
- Soot limestone (darkened): seamless 1K/512px albedo, normal, roughness, AO

**Extras**:
- Decals: soot plume, cracks, chisel marks (RGBA alpha-masked)
- Sky: night panorama (1312×704) + tileable stars (1K)
- Concept frames: 3 art direction references (1344×756)

---

## Fallback Assets: CC0 from ambientCG

The following CC0 textures serve as fallback when `DEFAULT_MANIFEST` is active in `texture-manifest.ts`.

## Limestone Textures (Rock035)
- **Source**: https://ambientcg.com/view?id=Rock035
- **Material**: Weathered sedimentary rock, suitable for ancient limestone blocks
- **License**: CC0 1.0 Universal (CC0 1.0) Public Domain Dedication
- **Files** (processed from 1K source):
  - `limestone/limestone_albedo_1k.jpg` (295KB) - Base color
  - `limestone/limestone_albedo_512.jpg` (78KB) - Base color (low tier)
  - `limestone/limestone_normal_1k.jpg` (628KB) - OpenGL normal map
  - `limestone/limestone_normal_512.jpg` (151KB) - OpenGL normal map (low tier)
  - `limestone/limestone_roughness_1k.jpg` (216KB) - Roughness in GREEN channel
  - `limestone/limestone_roughness_512.jpg` (59KB) - Roughness in GREEN channel (low tier)
  - `limestone/limestone_ao_1k.jpg` (104KB) - Ambient occlusion in RED channel
  - `limestone/limestone_ao_512.jpg` (29KB) - Ambient occlusion in RED channel (low tier)
- **Processing**: Resized from 1K source, packed roughness into green channel, AO into red channel, JPEG quality 88-90
- **Attribution**: Textures by ambientCG (CC0 Public Domain) - https://ambientcg.com

## Granite Textures (Rock020)
- **Source**: https://ambientcg.com/view?id=Rock020
- **Material**: Rough granite surface, suitable for King's Chamber
- **License**: CC0 1.0 Universal (CC0 1.0) Public Domain Dedication
- **Files** (processed from 1K source):
  - `granite/granite_albedo_1k.jpg` (318KB)
  - `granite/granite_albedo_512.jpg` (83KB)
  - `granite/granite_normal_1k.jpg` (462KB)
  - `granite/granite_normal_512.jpg` (121KB)
  - `granite/granite_roughness_1k.jpg` (128KB)
  - `granite/granite_roughness_512.jpg` (34KB)
  - `granite/granite_ao_1k.jpg` (98KB)
  - `granite/granite_ao_512.jpg` (33KB)
- **Processing**: Same as limestone
- **Attribution**: Textures by ambientCG (CC0 Public Domain) - https://ambientcg.com

## Sand Textures (Ground054)
- **Source**: https://ambientcg.com/view?id=Ground054
- **Material**: Fine sand ground with subtle detail
- **License**: CC0 1.0 Universal (CC0 1.0) Public Domain Dedication
- **Files** (processed from 1K source):
  - `sand/sand_albedo_1k.jpg` (294KB)
  - `sand/sand_albedo_512.jpg` (52KB)
  - `sand/sand_normal_1k.jpg` (380KB)
  - `sand/sand_normal_512.jpg` (86KB)
  - `sand/sand_roughness_1k.jpg` (77KB)
  - `sand/sand_roughness_512.jpg` (21KB)
- **Processing**: Same as limestone (no AO map for sand)
- **Attribution**: Textures by ambientCG (CC0 Public Domain) - https://ambientcg.com

## Flame Sprite
- **Source**: Procedurally generated with Python/PIL
- **File**: `flame.jpg` (15KB) - 2x2 flipbook animation (4 frames)
- **Resolution**: 512x512 total, 256x256 per frame
- **License**: Original work, CC0 Public Domain
- **Notes**: Additive blend, animated at 8fps, procedural noise-based fire
- **Attribution**: Generated for this project

## Total Asset Size
- **High tier (1K)**: ~3.9MB total
- **Low tier (512)**: ~1.0MB total
- **Flame**: 15KB (shared)

## Technical Notes
- All textures use OpenGL normal map convention (+Y green up)
- Roughness packed into GREEN channel of metallic/roughness maps
- Ambient occlusion packed into RED channel
- JPEG compression optimized for quality vs size
- All textures tile seamlessly
