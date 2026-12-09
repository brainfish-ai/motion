---
name: motion-sdk-ai-textures
description: Generate photoreal PBR textures (seamless tileable albedo, normal, roughness, AO, height maps), skybox panoramas, decals and concept frames for Motion SDK scenes using Google's Gemini Nano Banana 3 image model. Use when you need surface detail on real 3D geometry, not flat 2.5D backdrops.
---

# AI-Generated Textures for Motion SDK

Generate photoreal surface detail for 3D geometry with Google's Nano Banana 3 image model. This covers seamless tileable textures, PBR maps, skyboxes, decals and art-direction frames.

## When to Use It

- **Photoreal surface detail** on actual geometry: brick walls, wood floors, metal panels, fabric, concrete.
- **Not for 2.5D backdrops** that the camera walks into — use modelled geometry and real textures on it.
- **Quick iteration** on material looks before sourcing final assets.
- **Custom surfaces** that don't exist in stock libraries (branded materials, unique finishes).

## Access

Via **Vercel AI Gateway** (default, recommended) or **OpenRouter** (fallback). The helper script `gen_texture.py` calls AI Gateway by default.

### Vercel AI Gateway (default)

```bash
export AI_GATEWAY_API_KEY="..."  # or run: npx vercel env pull
python gen_texture.py output.png "seamless brick texture, red clay, weathered"
```

Endpoint: `https://ai-gateway.vercel.sh/v1/chat/completions`  
Model: `google/gemini-nano-banana-3`  
Auth: `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN` from `vercel env pull`  
Response: PNG images in `choices[0].message.images[]` as base64 data URIs

**Image sizes:**
- `1024x1024` (default, 1K textures)
- `2048x2048` (2K, hero assets)
- `512x512` (mobile tier)

### OpenRouter (fallback)

```bash
export OPENROUTER_API_KEY="sk-or-v1-..."
python gen_texture.py output.jpg "seamless brick texture" --provider openrouter
```

Endpoint: `https://openrouter.ai/api/v1/chat/completions`  
Response: JPEG bytes in data URIs (convert to PNG for alpha)  
Supports `--aspect` ratio (e.g. `1:1`, `16:9`, `2:1`)

**Never print or commit API keys.** Read from environment variables only.

## Recipe 1: Seamless Tileable Albedo

The base colour map, no lighting baked in. Tiling textures repeat across geometry without visible seams.

### Prompt Template

```
Seamless tileable [material] texture, [color/finish], orthographic view, 
flat even lighting, no shadows, no highlights, no perspective, no text, 
no logos, tileable edges
```

### Examples

```bash
# Red brick wall
python gen_texture.py brick_albedo.png \
  "Seamless tileable red brick texture, weathered clay, orthographic, flat lighting, no shadows, tileable edges" \
  --size 2048x2048

# Polished wood floor
python gen_texture.py wood_albedo.png \
  "Seamless tileable oak wood floor, medium brown, clean grain, orthographic, flat lighting, no shadows, tileable edges" \
  --size 2048x2048

# Concrete
python gen_texture.py concrete_albedo.png \
  "Seamless tileable concrete texture, light gray, subtle variation, orthographic, flat lighting, no shadows, tileable edges" \
  --size 1024x1024
```

### Verify Tiling

**Offset-by-half check:** Open in an image editor, offset by 50% in both U and V. Visible seams? The texture doesn't tile. Fix seams with clone stamp or a seam-removal tool, or regenerate with a stronger "tileable edges" prompt.

```python
# Quick check with PIL
from PIL import Image
img = Image.open("texture.jpg")
w, h = img.size
# Offset by half
offset = img.crop((w//2, h//2, w, h))
top_left = img.crop((0, 0, w//2, h//2))
top_right = img.crop((w//2, 0, w, h//2))
bottom_left = img.crop((0, h//2, w//2, h))
# Reassemble offset
new = Image.new("RGB", (w, h))
new.paste(offset, (0, 0))
new.paste(top_right, (w//2, 0))
new.paste(bottom_left, (0, h//2))
new.paste(top_left, (w//2, h//2))
new.save("texture_offset_check.jpg")
# Open texture_offset_check.jpg; visible seams = not tileable
```

## Recipe 2: Deriving Normal, Roughness, AO and Height Maps

PBR materials need more than albedo. Derive additional maps from the generated albedo or prompt for them separately.

### Normal Map (Tangent-Space, OpenGL +Y)

Convert albedo to heightmap, then to normal map. Use a tool like `imagemagick` or a Python script:

```python
# Grayscale heightmap from albedo (luminance)
from PIL import Image
import numpy as np

img = Image.open("brick_albedo.jpg").convert("L")  # grayscale
img.save("brick_height.jpg")

# Generate normal map from height (simple Sobel filter)
def height_to_normal(height_array, strength=1.0):
    """Convert heightmap to tangent-space normal map (OpenGL +Y)."""
    h, w = height_array.shape
    # Sobel filters
    dx = np.zeros_like(height_array, dtype=np.float32)
    dy = np.zeros_like(height_array, dtype=np.float32)
    
    dx[:, :-1] = height_array[:, 1:] - height_array[:, :-1]
    dy[:-1, :] = height_array[1:, :] - height_array[:-1, :]
    
    # Normalize
    dx *= strength
    dy *= strength
    
    # Normal vector (x, y, z) where z is up
    normal = np.zeros((h, w, 3), dtype=np.float32)
    normal[:, :, 0] = -dx  # X (red)
    normal[:, :, 1] = dy   # Y (green), OpenGL convention
    normal[:, :, 2] = 1.0  # Z (blue), pointing out
    
    # Normalize to unit length
    length = np.sqrt(normal[:, :, 0]**2 + normal[:, :, 1]**2 + normal[:, :, 2]**2)
    normal[:, :, 0] /= length
    normal[:, :, 1] /= length
    normal[:, :, 2] /= length
    
    # Remap from [-1, 1] to [0, 255]
    normal_img = ((normal + 1.0) * 0.5 * 255).astype(np.uint8)
    return Image.fromarray(normal_img, mode="RGB")

height = np.array(Image.open("brick_height.jpg"), dtype=np.float32) / 255.0
normal_map = height_to_normal(height, strength=2.0)
normal_map.save("brick_normal.png")  # save as PNG for lossless
```

**Or prompt directly** for a normal map style:

```bash
python gen_texture.py brick_normal.png \
  "Tangent-space normal map of red brick, blue-purple tones, embossed grooves, tileable" \
  --size 2048x2048
```

### Roughness Map (Grayscale)

White = rough (1.0), black = smooth (0.0). Prompt or derive from albedo variance:

```bash
python gen_texture.py brick_roughness.png \
  "Roughness map for weathered brick, grayscale, white=rough grout, gray=smooth clay, tileable" \
  --size 2048x2048
```

Or derive programmatically: high-frequency detail in albedo → rougher.

### Ambient Occlusion (AO) Map

White = exposed, black = occluded. Prompt for it:

```bash
python gen_texture.py brick_ao.png \
  "Ambient occlusion map for brick wall, grayscale, dark crevices between bricks, light faces, tileable" \
  --size 2048x2048
```

### Height Map (Displacement)

Already derived above (grayscale luminance from albedo). Can also prompt:

```bash
python gen_texture.py brick_height.png \
  "Height map for brick wall, grayscale, raised bricks white, recessed grout black, tileable" \
  --size 2048x2048
```

## Recipe 3: Skybox / Equirectangular Panorama

360° backgrounds for environments. With OpenRouter, use `--aspect 2:1` for equirect:

```bash
python gen_texture.py skybox.png \
  "Equirectangular panorama, golden hour sky, wispy clouds, warm horizon, no ground" \
  --provider openrouter --aspect 2:1 --size 2048x2048
```

Or distant backdrops (mountain range, city skyline) on a plane:

```bash
python gen_texture.py mountains.png \
  "Distant mountain range panorama, snow peaks, blue haze, wide landscape" \
  --size 2048x2048
```

### 360° Equirectangular Panoramas for VR

For immersive VR experiences, generate high-resolution 2:1 equirect panoramas with the horizon centered and seamless horizontal wrap.

**Requirements:**
- **2:1 aspect ratio** (width = 2× height): full 360° horizontal, 180° vertical
- **Horizon centered** vertically (at height/2) for proper head-level view
- **Seamless wrap**: left and right edges must match (verify with offset check)
- **Largest size**: Generate at `2048x2048` or higher for VR headset resolution

```bash
# Generate VR panorama
python gen_texture.py vr_skybox.png \
  "Equirectangular 360 panorama, tropical beach at sunset, palm trees, ocean, seamless wrap, horizon centered" \
  --provider openrouter --aspect 2:1 --size 2048x2048
```

**Stereo depth with monocular depth estimation:**

For stereo 3D (left/right eye parallax), generate a depth map from the panorama using a commercially licensed model like **Depth Anything V2 Small** (Apache 2.0 license):

```python
# Generate depth map with Depth Anything V2 Small
# pip install depth-anything-v2
from depth_anything_v2 import DepthAnythingV2
from PIL import Image
import torch

model = DepthAnythingV2(encoder='vits')  # Small variant
model.load_state_dict(torch.load('depth_anything_v2_vits.pth'))
model.eval()

pano = Image.open('vr_skybox.png')
depth = model.infer_image(pano)  # returns normalized depth map
Image.fromarray(depth).save('vr_skybox_depth.png')
```

The depth map estimates distance per pixel (white = near, black = far). Use it to generate left/right eye views with horizontal offset proportional to depth, creating stereoscopic parallax for VR headsets.

**Testing VR panoramas:**
- Load into a VR viewer or Motion SDK with an equirect background
- Check for visible seams at 0°/360°
- Verify horizon sits at viewer eye level when looking straight ahead
- Confirm depth parallax feels natural (not inverted or exaggerated)

## Recipe 4: Decals with Alpha

Decals layer onto surfaces: soot, cracks, signs, graffiti. Need alpha channel.

1. **Generate with transparent background** (white bg for now, we'll mask):

```bash
python gen_texture.py soot_color.png \
  "Black soot mark, irregular organic shape, isolated on white background" \
  --size 1024x1024
```

2. **Create alpha mask:** Threshold the background to white, invert.

```python
from PIL import Image
img = Image.open("soot_color.png").convert("RGB")
# Threshold: white background -> transparent
alpha = img.convert("L").point(lambda x: 0 if x > 240 else 255)
img.putalpha(alpha)
img.save("soot.png")
```

3. **Use in material:**

```jsonc
{
  "textures": {
    "soot": {"src": "soot.png"}
  },
  "materials": {
    "soot_decal": {
      "preset": "matte_clay",
      "color": "#2a2a2a",
      "map": {"texture": "soot"},
      "alpha_cutoff": 0.5,
      "unlit": true
    }
  }
}
```

## Recipe 5: Concept / Art-Direction Frames

Not for final geometry, but to align the look: mood boards, lighting ref, palette.

```bash
python gen_texture.py concept_cyberpunk.png \
  "Cyberpunk city alley at night, neon signs, wet pavement, moody lighting, high detail" \
  --size 2048x2048
```

Show to stakeholders, extract palette, match lighting and materials to it.

## Recipe 6: Consistency Across a Set (Reference Images)

Generate multiple textures that share a look by passing a reference image.

```bash
# First texture (brick wall)
python gen_texture.py brick_wall.png \
  "Seamless tileable red brick, weathered, tileable edges" --size 2048x2048

# Second texture (matching pavement), use brick as reference
python gen_texture.py pavement.png \
  "Seamless tileable concrete pavement, same weathered red-brown tone, tileable edges" \
  --ref brick_wall.png --size 2048x2048
```

The model matches palette and weathering from the reference.

## Post-Processing

Before using in Motion SDK:

1. **Resize to power-of-two:** 512, 1024, 2048. Use 1K for most surfaces, 2K for hero close-ups, 512 for mobile.

```bash
# ImageMagick
convert texture.jpg -resize 1024x1024 texture_1k.jpg
```

2. **Compression format:**
   - **JPEG** for albedo/color maps (lossy OK, smaller).
   - **PNG** for normal, roughness, AO, alpha (lossless, avoid JPEG artifacts).

3. **Size budget:** A 2K texture is ~2-5 MB JPEG, ~8-12 MB PNG. Mobile scenes: keep total texture memory under 50 MB.

## Wiring into Motion SDK Materials

```jsonc
{
  "textures": {
    "brick_albedo": {"src": "brick_albedo_1k.jpg", "size": 1024},
    "brick_normal": {"src": "brick_normal_1k.png", "size": 1024},
    "brick_roughness": {"src": "brick_roughness_1k.jpg", "size": 1024}
  },
  "materials": {
    "brick_wall": {
      "preset": "matte_clay",
      "color": "#b04020",
      "map": {"texture": "brick_albedo", "repeat": [4, 4]},
      "normal_map": {"texture": "brick_normal", "repeat": [4, 4]},
      "normal_scale": 1.5,
      "roughness": 0.8,
      "metalness": 0.0
    }
  },
  "nodes": {
    "wall": {
      "mesh": {
        "geometry": {"box": {"size": [10, 5, 0.3]}},
        "material": "brick_wall"
      }
    }
  }
}
```

**Key fields:**
- `map`: albedo/color texture.
- `normal_map`: tangent-space normal (OpenGL +Y).
- `normal_scale`: bump strength (0 = flat, 1 = as baked, 2+ = exaggerated).
- `metallic_roughness_map`: packed glTF map (green = roughness, blue = metalness).
- `occlusion_map`: AO, read with second UV set (falls back to first).
- `repeat`: tiles the texture (e.g. `[4, 4]` = 4 tiles across each axis).

## Licensing & Provenance

- **Original prompts only.** No copyrighted characters, trademarked logos, or celebrity likenesses.
- **Record provenance** next to assets:

```jsonc
{
  "_meta": {
    "brick_wall": {
      "generated_with": "google/gemini-nano-banana-3",
      "prompt": "Seamless tileable red brick, weathered, tileable edges",
      "date": "2026-12-09",
      "license": "original-prompt-generated"
    }
  }
}
```

Store `_meta` in a sidecar JSON or in the scene file itself (validation ignores unknown top-level keys prefixed with `_`).

## Common Pitfalls

1. **Baked lighting:** Shadows or highlights burned into the albedo make the texture look wrong under different lights. Always prompt for "flat even lighting, no shadows, no highlights."

2. **Visible repetition:** Even tileable textures repeat visibly. Fix:
   - Mix with procedural `surface` noise.
   - Use larger `repeat` values so the pattern is less obvious.
   - Overlay a second detail texture at a different scale.

3. **Inconsistent scale:** A brick texture at `repeat: [4, 4]` on a 10-unit wall means each tile is 2.5 units wide. If your bricks are 0.2m in reality, make sure the wall's world size matches (or the bricks look huge). Keep scale consistent across your set.

4. **Generated text artifacts:** The model sometimes adds fake text or logos. Prompt "no text, no logos" and crop or inpaint them out.

5. **Seams not tiling:** Always verify with the offset-by-half check. Regenerate or fix seams manually if needed.

6. **Wrong normal-map convention:** Motion SDK uses OpenGL +Y (green channel points up). DirectX is -Y. Flip green if you source maps elsewhere.

7. **JPEG artifacts on normal maps:** Always save normal, roughness, AO as PNG. JPEG compression creates visible artifacts.

## Worked Example: Sci-Fi Panel Wall

Generate a metallic panel texture set, wire it into a scene, verify tiling.

```bash
# 1. Albedo
python gen_texture.py panel_albedo.png \
  "Seamless tileable sci-fi metal panel, dark gray, panel lines, orthographic, flat lighting, no shadows, tileable edges" \
  --size 2048x2048

# 2. Normal map (derive or generate)
python gen_texture.py panel_normal.png \
  "Tangent-space normal map, sci-fi panel embossed grooves, blue-purple, tileable" \
  --size 2048x2048

# 3. Roughness (matte panels, shiny trim)
python gen_texture.py panel_roughness.png \
  "Roughness map, sci-fi panel, gray matte body, white shiny panel lines, tileable" \
  --size 2048x2048

# Resize to 1K if needed
convert panel_albedo.png -resize 1024x1024 panel_albedo_1k.png
convert panel_normal.png -resize 1024x1024 panel_normal_1k.png
convert panel_roughness.png -resize 1024x1024 panel_roughness_1k.png
```

**Scene:**

```json
{
  "textures": {
    "panel_albedo": {"src": "panel_albedo_1k.jpg", "size": 1024},
    "panel_normal": {"src": "panel_normal_1k.png", "size": 1024},
    "panel_roughness": {"src": "panel_roughness_1k.png", "size": 1024}
  },
  "materials": {
    "scifi_panel": {
      "preset": "brushed_metal",
      "color": "#3a3a3a",
      "map": {"texture": "panel_albedo", "repeat": [2, 2]},
      "normal_map": {"texture": "panel_normal", "repeat": [2, 2]},
      "normal_scale": 2.0,
      "roughness": 0.6,
      "metalness": 1.0
    }
  },
  "nodes": {
    "panel_wall": {
      "mesh": {
        "geometry": {"box": {"size": [8, 4, 0.2]}},
        "material": "scifi_panel"
      }
    }
  },
  "camera": {"position": [0, 2, 10], "target": [0, 2, 0], "fov": 35},
  "lighting": {"rig": "studio_soft"}
}
```

Render a still:

```bash
motion-sdk render scene.json -t 1 -o panel_wall.png
```

Open `panel_wall.png`. Check tiling (do you see seam lines?), bump strength (is the normal map visible?), and roughness (shiny trim vs matte body).

## Docs

- [Materials](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/materials.mdx)
- [Textures](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/textures.mdx)
- Load `motion-sdk-look-dev` for lighting and material presets
- Load `motion-sdk-scene-authoring` for scene structure
