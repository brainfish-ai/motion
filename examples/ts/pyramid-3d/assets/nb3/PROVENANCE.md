# PROVENANCE

**Pyramid 3D Torch-Walk Demo Assets**

Generated for the Motion SDK pyramid 3D example (examples/ts/pyramid-3d).

- Model: `google/gemini-nano-banana-3` (Gemini Nano Banana 3)
- Provider: Vercel AI Gateway (`https://ai-gateway.vercel.sh/v1/chat/completions`, modalities [image,text], image_config aspect_ratio/image_size). Gateway reported `is_byok: true`, cost 0 on gateway credits; upstream cost ~US$0.039 for a 1K image (probe), roughly US$0.04-0.07 per image, ~US$0.6-1.0 for the 15 generations.
- Date: 2026-12-09 (Australia/Sydney)
- Generated for: Motion SDK (brainfish-ai/motion) pyramid 3D example
- Note: requested `image_size` 2K was NOT honoured; images arrive ~1K native (1024 sq, 1344x756 for 16:9, 1408x704 for the 2:1 sky). Aspect mostly honoured (one 16:9 returned for a 1:1 request, regenerated; decal_soot came back 3:4 and is cropped).
- Total generations: 15 (1 probe at 1K [discarded] + 13 + 1 regeneration of soot_limestone, whose first result was 16:9).
- All images original; no text, logos or hieroglyph text requested or observed.
- Processing (process.py): centre-crop to square, half-offset cross-fade to guarantee tiling, derive normal (OpenGL, +Y up, 6-bit posterised), roughness, AO from albedo luminance; decals alpha-keyed from luminance vs border colour; sky edges cross-faded for horizontal wrap.

## Prompts

### tura_limestone  (aspect 1:1, requested 2K)

Seamless tileable albedo texture of a weathered Tura limestone block face, warm cream-tan, fine pitting, tiny shell flecks, subtle straight chisel tool marks, gentle colour variation. Orthographic straight-on top-down texture scan, perfectly flat even diffuse lighting, no baked shadows, no highlights, no vignette, no perspective, no depth of field, uniform exposure edge to edge, seamless tileable material texture filling the whole frame, no text, no logos, no borders.

### aswan_granite  (aspect 1:1, requested 2K)

Seamless tileable albedo texture of Aswan red-pink granite, polished but aged, dense speckled quartz and feldspar grain, fine micro-scratches, King's Chamber wall stone. Orthographic straight-on top-down texture scan, perfectly flat even diffuse lighting, no baked shadows, no highlights, no vignette, no perspective, no depth of field, uniform exposure edge to edge, seamless tileable material texture filling the whole frame, no text, no logos, no borders.

### core_limestone  (aspect 1:1, requested 2K)

Seamless tileable albedo texture of rough-dressed core limestone, darker grey-ochre, coarse irregular grain, chipped pits and rough chisel dressing. Orthographic straight-on top-down texture scan, perfectly flat even diffuse lighting, no baked shadows, no highlights, no vignette, no perspective, no depth of field, uniform exposure edge to edge, seamless tileable material texture filling the whole frame, no text, no logos, no borders.

### sandy_floor  (aspect 1:1, requested 2K)

Seamless tileable albedo texture of compacted sandy dusty floor with fine grit, tiny pebbles and limestone chips, warm tan. Orthographic straight-on top-down texture scan, perfectly flat even diffuse lighting, no baked shadows, no highlights, no vignette, no perspective, no depth of field, uniform exposure edge to edge, seamless tileable material texture filling the whole frame, no text, no logos, no borders.

### soot_limestone  (aspect 1:1, requested 2K)

Seamless tileable albedo texture of soot-stained cream limestone, grey-black smoke staining blotches drifting over pitted limestone, ancient torch-smoked stone. Orthographic straight-on top-down texture scan, perfectly flat even diffuse lighting, no baked shadows, no highlights, no vignette, no perspective, no depth of field, uniform exposure edge to edge, seamless tileable material texture filling the whole frame, no text, no logos, no borders.

### decal_soot  (aspect 1:1, requested 2K)

A single torch soot plume stain: dark black-brown smoke smudge fanning upward and fading softly at the edges, centred. Black soot on a flat plain white background. Isolated on a perfectly flat plain solid background, orthographic straight-on, flat even lighting, no text, no logos, no hieroglyphs, no border. 

### decal_cracks  (aspect 1:1, requested 2K)

A network of fine hairline cracks and one larger fracture in stone, drawn as dark brown-black cracks only, centred, on a flat plain white background. Isolated on a perfectly flat plain solid background, orthographic straight-on, flat even lighting, no text, no logos, no hieroglyphs, no border. 

### decal_chisel  (aspect 1:1, requested 2K)

A patch of chisel marks and tool gouges, dark grey-brown scratches and small chipped dents, centred, on a flat plain white background. Isolated on a perfectly flat plain solid background, orthographic straight-on, flat even lighting, no text, no logos, no hieroglyphs, no border. 

### sky_pano  (aspect 21:9, requested 2K)

Equirectangular-style night sky panorama over the Giza desert, dense Milky Way band, thousands of crisp stars, faint dark dunes silhouette along the bottom horizon, deep blue-black, no moon, no glare, no text. Very wide, left and right edges continue seamlessly.

### stars_tile  (aspect 1:1, requested 2K)

Seamless tileable star field on pure black: thousands of tiny crisp white and faintly blue-yellow stars of varied brightness, no nebula, no text, no planets. Orthographic straight-on top-down texture scan, perfectly flat even diffuse lighting, no baked shadows, no highlights, no vignette, no perspective, no depth of field, uniform exposure edge to edge, seamless tileable material texture filling the whole frame, no text, no logos, no borders.

### concept_descending  (aspect 16:9, requested 2K)

Cinematic art-direction concept frame, photoreal, original, no text, no logos, no people, no hieroglyph text. Narrow square-cut descending passage inside the Great Pyramid, steep 26 degree slope, lit only by a handheld flaming torch, warm orange flicker on cream limestone blocks, deep darkness ahead, dust motes, first-person view.

### concept_gallery  (aspect 16:9, requested 2K)

Cinematic art-direction concept frame, photoreal, original, no text, no logos, no people, no hieroglyph text. The Grand Gallery of the Great Pyramid, corbelled limestone vault stepping inward seven courses high, long ascending ramp with side slots, lit by a torch, warm flicker, deep shadows, first-person view.

### concept_kings  (aspect 16:9, requested 2K)

Cinematic art-direction concept frame, photoreal, original, no text, no logos, no people, no hieroglyph text. The King's Chamber of the Great Pyramid: flat-ceilinged room of polished red granite blocks, an empty lidless granite sarcophagus coffer, lit by a torch, warm flickering light, dust in air, first-person view.

### soot_limestone regen

Same prompt as above; first result `raw/soot_limestone_v1_169.jpg` was 16:9 instead of 1:1 so it was regenerated.

## Layout

```
tex/1k/<name>_{albedo.jpg,normal.png,roughness.jpg,ao.jpg}   albedo+normal 1024, roughness/AO 512
tex/512/<name>_...                                            albedo+normal 512, roughness/AO 256 (low tier)
decals/decal_{soot,cracks,chisel}.png                         640 RGBA, soot-coloured, alpha keyed
sky/sky_pano_night.jpg (1312x704, 2:1-ish, wraps) , sky/stars_tile_1k.jpg
concept/concept_{descending,gallery,kings}.jpg                1344x756 art direction frames
preview/<name>_3x3.jpg, <name>_halfoffset.jpg                 seamlessness proofs
contact_sheet.png   raw/ (originals)   prompts.py run_gen.py nbgw.py process.py contact.py
```