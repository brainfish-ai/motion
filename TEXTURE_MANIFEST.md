# Texture Manifest for Premium Demos

This document specifies texture requirements for "Pip says hi" and "Pip and the Little Star" demos, with CC0/procedural fallbacks until the Nano Banana 3 asset pack arrives.

## Pip Says Hi

### Character Textures
- **knit** (hat & sweater): Knitted wool texture
  - Target: NB3 knit wool seamless PBR
  - Fallback: Procedural noise pattern (already in materials)
  - Repeat: [8, 8] for hat, [6, 6] for sweater
  - Channels: Base color, normal map

- **denim** (pants): Denim fabric texture  
  - Target: NB3 denim seamless PBR
  - Fallback: Procedural noise pattern (already in materials)
  - Repeat: [5, 5]
  - Channels: Base color, normal map

- **vinyl** (shoes): Glossy rubber/vinyl texture
  - Target: NB3 rubber seamless PBR
  - Fallback: Procedural with clearcoat (already in materials)
  - Repeat: [4, 4]
  - Channels: Base color, roughness map

- **skin**: Soft peach fuzz texture
  - Target: NB3 canvas/peach fuzz PBR
  - Fallback: Existing sheen setup
  - Repeat: [1, 1]
  - Channels: Normal map (subtle)

### Environment Textures
- **plinth**: Stone/concrete base texture
  - Target: NB3 stone path seamless PBR
  - Fallback: Solid color with high roughness
  - Repeat: [4, 4]
  - Channels: Base color, normal map, roughness map

- **backdrop**: Studio backdrop texture
  - Target: NB3 studio backdrop
  - Fallback: Current gradient
  - Channels: Base color

## Pip and the Little Star

### Character Textures
- **fox_fur**: Fox fur normal map (ALREADY PROVIDED: fur-normal.jpg)
  - Current: /showcase/fox/fur-normal.jpg
  - Enhancement: NB3 fox fur enhanced normal map
  - Scale: 0.6
  - Channels: Normal map

- **fox materials**: Enhanced with procedural surface patterns
  - Current: Procedural noise patterns already defined
  - Enhancement: None needed, procedural is premium

- **pack** (backpack): Canvas/fabric texture
  - Target: NB3 canvas seamless PBR
  - Fallback: Current sheen setup
  - Repeat: [2, 2]
  - Channels: Base color, normal map

### Environment Textures  
- **lawn** (grass ground): Grass texture
  - Target: NB3 grass seamless PBR
  - Fallback: Current sheen setup with green
  - Repeat: [12, 12]
  - Channels: Base color, normal map, alpha (for grass cards)

- **stone** (stepping stones): Stone path texture
  - Target: NB3 stone path seamless PBR
  - Fallback: Current sheen setup
  - Repeat: [1, 1] per stone
  - Channels: Base color, normal map, roughness map

- **plaster** (school walls): Stucco/plaster texture
  - Target: NB3 stucco seamless PBR
  - Fallback: Current solid color
  - Repeat: [3, 3]
  - Channels: Base color, normal map

- **brick** (school details): Brick texture
  - Target: NB3 brick seamless PBR (or use stucco)
  - Fallback: Current solid color
  - Repeat: [2, 2]
  - Channels: Base color, normal map

- **door** (school door): Painted wood texture
  - Target: NB3 painted wood PBR
  - Fallback: Current clearcoat setup
  - Repeat: [1, 2]
  - Channels: Base color, normal map

- **tree bark**: Tree bark texture
  - Target: NB3 bark seamless PBR
  - Fallback: Procedural in storybook sets
  - Channels: Base color, normal map

- **leaf/flower**: Foliage alpha cards
  - Target: NB3 leaf/flower alpha cards
  - Fallback: Current instanced simple geometry
  - Channels: Base color + alpha

### Sky/Environment
- **sky panorama**: Painted sky backdrop (21:9)
  - Target: NB3 painted 21:9 sky panorama
  - Fallback: Current procedural sky system (already premium)
  - Usage: Optional environment map enhancement

### Particle FX
- **star sparkle**: Star burst flipbook
  - Target: NB3 sparkle flipbook
  - Fallback: Current procedural particles (already good)
  - Channels: Alpha flipbook

## Implementation Priority

1. **High Priority** (visible impact):
   - lawn (grass cards)
   - plaster (walls, large surface area)
   - fox_fur enhancement (character hero)
   - stone (stepping stones)

2. **Medium Priority** (nice-to-have):
   - knit/denim/vinyl (Pip character)
   - door, bark (scene details)
   - plinth (Pip backdrop)

3. **Low Priority** (optional enhancements):
   - sky panorama (procedural already good)
   - particle flipbooks (procedural already good)

## Fallback Strategy

All materials are currently set up with either:
1. Procedural surface patterns (`surface` field with noise)
2. High-quality PBR values (sheen, clearcoat, roughness)
3. Existing texture references (fox fur normal map)

Scenes will render well without NB3 assets but will gain:
- More tactile surface detail
- Better light interaction
- More visual richness and depth

when NB3 textures are integrated.

## License

All NB3 assets will be documented in `PROVENANCE.md` as CC0 or procedurally generated.
