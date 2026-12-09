# PROVENANCE — Motion SDK VR panoramas

- Generated: 2026-12-09, ~22:30–22:40 AEDT (UTC+11), on the Grok Bot box.
- Image model: Google **Nano Banana 3** (`google/gemini-nano-banana-3`), via **Vercel AI Gateway** (team brainfish; credential = project motion-sdk-docs OIDC token from `vercel env pull`; routed to Google Vertex).
- Call: AI SDK `generateText` (`ai` + `@ai-sdk/gateway`), `providerOptions.google.responseFormat=[{type:'image', imageSize:'4K', aspectRatio:'21:9', mimeType:'image/png'}]`, thinkingLevel high. Script: `gen.mjs`.
  - The gateway rejects `imageSize:'8K'` ("Use an image size of 4K or smaller") and `aspectRatio:'2:1'` (invalid provider options). 21:9 at 4K is the widest/largest: **6122×2624** native.
  - The plain REST `/v1/chat/completions` path ignores size options (≈1K output), so the AI SDK path was used.
- Generations: 5 billed image generations (4 used + 1 rejected King's Chamber v2 retake) + 2 rejected-parameter requests (400, no image, no charge). Gateway reported `cost: 0` (billed against the team's gateway credit/allowance) with **market cost ≈ $1.05 total** ($0.17–0.25 each).

## File / scene mapping

| # | scene | source raw | colour | depth |
|---|---|---|---|---|
| 01 | Great Pyramid King's Chamber, torchlit, c. 2560 BCE (`kings_chamber`) | raw/kings_chamber_v1.png | out/panorama_color_01.jpg (+ .webp), out/panorama_preview_01_2048x1024.jpg | out/panorama_depth_01.png |
| 02 | Giza plateau at night under the Milky Way (`giza_night`) | raw/giza_night_v1.png | out/panorama_color_02.jpg (+ .webp), out/panorama_preview_02_2048x1024.jpg | out/panorama_depth_02.png |
| 03 | Misty bioluminescent rainforest canyon at dusk (`rainforest_canyon`) | raw/rainforest_canyon_v1.png | out/panorama_color_03.jpg (+ .webp), out/panorama_preview_03_2048x1024.jpg | out/panorama_depth_03.png |
| 04 | Quiet orbital observation deck above Earth (`orbital_deck`) | raw/orbital_deck_v1.png | out/panorama_color_04.jpg (+ .webp), out/panorama_preview_04_2048x1024.jpg | out/panorama_depth_04.png |

## Post-processing (`process.py`)

1. Resample 6122×2624 (21:9) → **5248×2624 (exact 2:1)**, Lanczos, horizontal squeeze ×0.857 only (the model composes the full 360° wrap inside its 21:9 frame, so the horizontal axis is treated as 360° and the vertical as 180°).
2. 0/360 seam fix: low-frequency per-row offset ramp (1% of width each side, vertically smoothed) + narrow mirrored cross-fade at the seam. Mean |col0−colW-1| went from 6–17 to 0.6–1.2 (normal adjacent-column diff 2–7).
3. Pole fix: top/bottom 4% of rows blended toward a circularly blurred row, converging to the row mean at the zenith/nadir.
4. Exports: JPG q90 (4:4:4) and WebP q90 at 5248×2624; 2048×1024 JPG preview.

## Depth

- Model: **Depth Anything V2 Small** (`depth-anything/Depth-Anything-V2-Small-hf`), **Apache-2.0** (commercial use OK; note the Base/Large/Giant V2 checkpoints are CC-BY-NC and were NOT used). HF transformers on CPU, 4 threads.
- Input: colour downsampled to 1428×714, circularly padded by 357 px each side (wrap-consistent), run as one image, cropped back, bicubic-upsampled to 5248×2624, same seam ramp applied.
- **Encoding: `panorama_depth_NN.png` = 16-bit grayscale (I;16), same resolution as colour (5248×2624). WHITE (65535) = FAR, BLACK (0) = NEAR, roughly linear in distance.**
  - Conversion: DA-V2 relative disparity `d` → normalised to [0,1] by 0.5/99.5 percentiles → `z = 1/(d+0.1)` → rescaled so `d=1` (nearest) → 0 and `d=0` (farthest/sky) → 1. Relative only (no metric scale); sky/space saturates at white.

## Prompts

Each prompt = scene paragraph + the common format block.

### Common format block

Output format requirements (critical): a single full spherical 360x180 degree EQUIRECTANGULAR panorama, exactly 2:1 aspect ratio, as used for VR skyboxes and 360 photo viewers. Horizontal axis = 360 degrees of yaw, vertical axis = 180 degrees of pitch. The horizon / eye level sits exactly on the horizontal centre line of the image. The left edge and right edge must join seamlessly (continuous content wraps around). The top row is the zenith directly overhead and the bottom row is the nadir directly below, with the characteristic equirectangular stretching toward the top and bottom edges; straight lines above and below the horizon curve as in a real 360 camera capture. Not a normal wide-angle photo, not a fisheye, not a little-planet. Photorealistic, natural lighting, high detail, sharp. No text, no watermark, no logos, no borders, no people, no faces, no camera or tripod visible.

### 01 kings_chamber

Scene: standing in the centre of the King's Chamber deep inside the Great Pyramid of Giza as it was newly finished around 2560 BCE, at eye height 1.6 m. A rectangular room about 10.5 m long, 5.2 m wide and 5.8 m high, built entirely of huge, precisely fitted polished red-pink Aswan granite blocks with hairline joints; a flat ceiling of nine massive granite beams overhead. At the west end a lidless granite sarcophagus (coffer). A low dark doorway in one wall leads to the antechamber passage. Lit only by warm flickering oil torches in bronze wall brackets and a clay oil lamp on the floor: deep amber light pools, soft falloff into darkness in the corners, faint smoke haze and floating dust motes in the torch light, subtle soot stains above the torches. Quiet, monumental, archaeologically plausible. No hieroglyphs on the walls (the real chamber is undecorated).

### 02 giza_night

Scene: standing on the desert sand of the Giza plateau at night, eye height 1.6 m, in ancient times with no modern city lights, roads or buildings. The three great pyramids rise in one direction, their limestone faces faintly lit blue-silver by starlight; low dunes and scattered rocks in all other directions out to a flat dark horizon. Above, a breathtaking clear moonless sky: the Milky Way arcs across the whole sky dome through the zenith, thousands of crisp stars, faint airglow near the horizon. The ground below the horizon shows rippled sand with subtle starlit texture, darkest straight down. Natural astrophotography look, not over-saturated.

### 03 rainforest_canyon

Scene: standing on a mossy rock ledge at the bottom of a narrow, deep rainforest canyon at dusk, eye height 1.6 m. Sheer wet basalt walls covered in ferns, moss, hanging vines and giant tree roots rise on both sides; a slow shallow stream runs past along the canyon floor in both directions, curving out of view. Soft mist drifts through the canyon. Bioluminescent fungi, glowing moss and tiny glow-worm threads emit soft cyan-teal and green light on the rocks and roots, reflecting in the water. Overhead the canopy opens to a strip of deep violet-blue twilight sky. Fantastical but photoreal, cinematic, calm.

### 04 orbital_deck

Scene: standing in the middle of a quiet, empty circular orbital observation deck on a space station in low Earth orbit, eye height 1.6 m. Clean minimalist architecture: brushed white composite panels, soft warm indirect cove lighting, a few low lounge benches, a ring of floor-to-ceiling curved windows running all the way around at eye level and a large circular skylight in the ceiling. Through the lower windows the curved blue Earth with cloud swirls and a thin glowing atmosphere limb; through other windows and the skylight the black starfield and a distant Sun glare. Floor of matte dark panels with subtle reflections. Serene, realistic near-future design, no branding, no text, no screens with writing.

### Rejected retake: 01 kings_chamber v2 (raw/kings_chamber_v2.png, not used)

Scene: standing in the centre of the King's Chamber deep inside the Great Pyramid of Giza as it was newly finished around 2560 BCE, at eye height 1.6 m. A rectangular room about 10.5 m long, 5.2 m wide and 5.8 m high, built entirely of huge, precisely fitted, polished RED-PINK ASWAN GRANITE blocks (coarse speckled pink, black and grey crystals, NOT sandstone or limestone) with hairline joints laid in five even horizontal courses; a completely FLAT ceiling (no vaults, no arches) of nine massive granite beams spanning the short width; a smooth granite floor. At the west end a lidless granite sarcophagus (coffer). A low dark doorway in one wall leads to the antechamber passage. Lit only by warm flickering oil torches in bronze wall brackets and a clay oil lamp on the floor: deep amber light pools, soft falloff into darkness in the corners, faint smoke haze and floating dust motes in the torch light, subtle soot stains above the torches. Quiet, monumental, archaeologically plausible. No hieroglyphs on the walls (the real chamber is undecorated).

Still rendered beige limestone-like stone and placed a doorway across the 0/360 seam; v1 kept.

## Per-image processing records

See `work/*.json` (seam stats before/after, depth normalisation).
