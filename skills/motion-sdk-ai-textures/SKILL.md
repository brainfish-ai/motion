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
python gen_texture.py output.jpg "seamless brick texture, red clay, weathered"
```

Endpoint: `https://ai-gateway.vercel.sh/v1/chat/completions`  
Model: `google/gemini-nano-banana-3`  
Auth: `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN` from `vercel env pull`  
Response: Images in `choices[0].message.images[]` as base64 data URIs (typically JPEG)

### OpenRouter (fallback)

```bash
export OPENROUTER_API_KEY="sk-or-v1-..."
python gen_texture.py output.jpg "seamless brick texture" --provider openrouter
```

Endpoint: `https://openrouter.ai/api/v1/chat/completions`  
Response: Images as base64 data URIs (typically JPEG)

### Common Options (Both Providers)

Both providers use the same OpenAI-compatible request shape:

**Image sizes:**
- `1K` (default, ~1024×1024)
- `2K` (~2048×2048, though native output may be ~1K; upscale if needed)
- `4K` (max size, ~4096×4096 or less depending on aspect)

**Aspect ratios:**
- `1:1` (square, default)
- `16:9` (landscape)
- `21:9` (ultrawide, for panoramas)
- `4:3`, `3:2`, etc.

**Note:** `2:1` aspect ratio and `8K` size are **NOT supported** by Vercel AI Gateway (instant error). For 2:1 equirect panoramas, use `--panorama` mode (see Recipe 3).

The API occasionally returns a different aspect ratio than requested. The script validates dimensions and retries up to 2 times.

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
python gen_texture.py brick_albedo.jpg \
  "Seamless tileable red brick texture, weathered clay, orthographic, flat lighting, no shadows, tileable edges" \
  --size 2K --aspect 1:1

# Polished wood floor
python gen_texture.py wood_albedo.jpg \
  "Seamless tileable oak wood floor, medium brown, clean grain, orthographic, flat lighting, no shadows, tileable edges" \
  --size 2K --aspect 1:1

# Concrete
python gen_texture.py concrete_albedo.jpg \
  "Seamless tileable concrete texture, light gray, subtle variation, orthographic, flat lighting, no shadows, tileable edges" \
  --size 1K --aspect 1:1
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
python gen_texture.py brick_normal.jpg \
  "Tangent-space normal map of red brick, blue-purple tones, embossed grooves, tileable" \
  --size 2K --aspect 1:1
```

### Roughness Map (Grayscale)

White = rough (1.0), black = smooth (0.0). Prompt or derive from albedo variance:

```bash
python gen_texture.py brick_roughness.jpg \
  "Roughness map for weathered brick, grayscale, white=rough grout, gray=smooth clay, tileable" \
  --size 2K --aspect 1:1
```

Or derive programmatically: high-frequency detail in albedo → rougher.

### Ambient Occlusion (AO) Map

White = exposed, black = occluded. Prompt for it:

```bash
python gen_texture.py brick_ao.jpg \
  "Ambient occlusion map for brick wall, grayscale, dark crevices between bricks, light faces, tileable" \
  --size 2K --aspect 1:1
```

### Height Map (Displacement)

Already derived above (grayscale luminance from albedo). Can also prompt:

```bash
python gen_texture.py brick_height.jpg \
  "Height map for brick wall, grayscale, raised bricks white, recessed grout black, tileable" \
  --size 2K --aspect 1:1
```

## Recipe 3: Skybox / Equirectangular Panorama

360° backgrounds for environments.

**Standard landscapes** (not full 360°):

```bash
python gen_texture.py mountains.jpg \
  "Distant mountain range panorama, snow peaks, blue haze, wide landscape" \
  --aspect 16:9 --size 2K
```

### 360° Equirect Panoramas for VR (Panorama Mode)

For immersive VR experiences, use **`--panorama` mode** which generates a 2:1 equirect with proper seam blending and pole softening.

**Why panorama mode?** Vercel AI Gateway **refuses** `aspect_ratio: 2:1` and `image_size: 8K` (instant error). Panorama mode works around this by:
1. Requesting `21:9` at `4K` (returns ~6122×2624)
2. Squeezing width to exactly 2× height (e.g., 5248×2624 or 4096×2048)
3. Blending the wrap seam (left/right edges match seamlessly)
4. Softening top/bottom ~4% (poles are malformed by the model)

```bash
# Generate VR-ready 2:1 equirect panorama
python gen_texture.py vr_skybox.jpg \
  "Equirectangular 360 panorama, tropical beach at sunset, palm trees, ocean, seamless wrap, horizon centered" \
  --panorama
```

**Requires:** `pip install Pillow` for image processing.

**Output:** Seamless 2:1 equirect (e.g., 5248×2624 or 4096×2048) ready for VR headsets.

### Stereo Depth for VR (Left/Right Eye Parallax)

For stereo 3D, generate a depth map using **Depth Anything V2 Small** (Apache 2.0 license):

```python
# Generate depth map with Depth Anything V2 Small
# pip install depth-anything-v2 torch torchvision
from depth_anything_v2.dpt import DepthAnythingV2
from PIL import Image
import torch
import numpy as np

# Load model
device = 'cuda' if torch.cuda.is_available() else 'cpu'
model = DepthAnythingV2(encoder='vits', features=64, out_channels=[48, 96, 192, 384])
model.load_state_dict(torch.load('depth_anything_v2_vits.pth', map_location=device))
model = model.to(device).eval()

# Load panorama and downscale for depth inference
pano = Image.open('vr_skybox.jpg')
w, h = pano.size

# Run depth at ~1428x714 (faster, then upscale)
inference_w, inference_h = 1428, 714
pano_small = pano.resize((inference_w, inference_h), Image.Resampling.LANCZOS)

# Infer depth
depth = model.infer_image(np.array(pano_small))  # returns [H, W] normalized depth

# Upscale depth back to panorama size
depth_img = Image.fromarray(depth).resize((w, h), Image.Resampling.LANCZOS)

# IMPORTANT: Depth Anything V2 returns WHITE = FAR, BLACK = NEAR
# Clamp sky (top 20%) to maximum distance (white)
depth_arr = np.array(depth_img)
sky_height = int(h * 0.2)
depth_arr[:sky_height, :] = 255  # Force sky to max distance
depth_img = Image.fromarray(depth_arr)

depth_img.save('vr_skybox_depth.png')
```

**Key points:**
- **White = far, black = near** (inverse of some depth models)
- Run inference at ~1428×714, then upscale to panorama resolution
- Clamp sky (top 20%) to white (max distance) to avoid depth artifacts
- Use depth to generate left/right eye views with horizontal offset proportional to depth

**Generate stereo views:**

```python
# Simple horizontal offset for stereo (IPD ~64mm at arm's length)
baseline_px = int(w * 0.01)  # ~1% of width as baseline

left_view = pano.copy()
right_view = pano.copy()

# For each pixel, shift left/right based on depth
for y in range(h):
    for x in range(w):
        d = depth_arr[y, x] / 255.0  # 0 = near, 1 = far
        offset = int(baseline_px * (1 - d))  # Near objects shift more
        
        # Left eye: shift right
        left_x = (x + offset) % w
        left_view.putpixel((x, y), pano.getpixel((left_x, y)))
        
        # Right eye: shift left
        right_x = (x - offset) % w
        right_view.putpixel((x, y), pano.getpixel((right_x, y)))

left_view.save('vr_skybox_left.jpg')
right_view.save('vr_skybox_right.jpg')
```

**Testing VR panoramas:**
- Load into a VR viewer or Motion SDK with an equirect background
- Check for visible seams at 0°/360° (panorama mode blends them)
- Verify horizon sits at viewer eye level when looking straight ahead
- Confirm depth parallax feels natural (not inverted or exaggerated)
- Sky should have minimal depth (clamped to white/far)

## Recipe 4: Decals with Alpha

Decals layer onto surfaces: soot, cracks, signs, graffiti. Need alpha channel.

1. **Generate with transparent background** (white bg for now, we'll mask):

```bash
python gen_texture.py soot_color.jpg \
  "Black soot mark, irregular organic shape, isolated on white background" \
  --size 1K --aspect 1:1
```

2. **Create alpha mask:** Threshold the background to white, invert, save as PNG.

```python
from PIL import Image
img = Image.open("soot_color.jpg").convert("RGB")
# Threshold: white background -> transparent
alpha = img.convert("L").point(lambda x: 0 if x > 240 else 255)
img.putalpha(alpha)
img.save("soot.png")  # Save as PNG for alpha channel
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
python gen_texture.py concept_cyberpunk.jpg \
  "Cyberpunk city alley at night, neon signs, wet pavement, moody lighting, high detail" \
  --aspect 16:9 --size 2K
```

Show to stakeholders, extract palette, match lighting and materials to it.

## Recipe 6: Consistency Across a Set (Reference Images)

Generate multiple textures that share a look by passing a reference image.

```bash
# First texture (brick wall)
python gen_texture.py brick_wall.jpg \
  "Seamless tileable red brick, weathered, tileable edges" --size 2K --aspect 1:1

# Second texture (matching pavement), use brick as reference
python gen_texture.py pavement.jpg \
  "Seamless tileable concrete pavement, same weathered red-brown tone, tileable edges" \
  --ref brick_wall.jpg --size 2K --aspect 1:1
```

The model matches palette and weathering from the reference.

## Post-Processing

Before using in Motion SDK:

1. **Upscale if needed:** Native output may be ~1K even when requesting `2K`. Upscale to power-of-two sizes (512, 1024, 2048) using ImageMagick or similar. Use 1K for most surfaces, 2K for hero close-ups, 512 for mobile.

```bash
# ImageMagick: upscale to 2K
convert texture.jpg -resize 2048x2048 texture_2k.jpg
```

2. **Compression format:**
   - Generated images are typically **JPEG**. Keep JPEG for albedo/color maps (smaller).
   - Convert to **PNG** for normal, roughness, AO, alpha maps (lossless, avoid JPEG artifacts).

```bash
# Convert JPEG to PNG for normal maps
convert brick_normal.jpg brick_normal.png
```

3. **Size budget:** A 2K texture is ~2-5 MB JPEG, ~8-12 MB PNG. Mobile scenes: keep total texture memory under 50 MB.

## Wiring into Motion SDK Materials

```jsonc
{
  "textures": {
    "brick_albedo": {"src": "brick_albedo.jpg", "size": 1024},
    "brick_normal": {"src": "brick_normal.png", "size": 1024},
    "brick_roughness": {"src": "brick_roughness.png", "size": 1024}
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

7. **JPEG artifacts on normal maps:** Generated images are typically JPEG. Convert normal, roughness, AO maps to PNG before use. JPEG compression creates visible artifacts in these grayscale/normal maps.

## Worked Example: Sci-Fi Panel Wall

Generate a metallic panel texture set, wire it into a scene, verify tiling.

```bash
# 1. Albedo
python gen_texture.py panel_albedo.jpg \
  "Seamless tileable sci-fi metal panel, dark gray, panel lines, orthographic, flat lighting, no shadows, tileable edges" \
  --size 2K --aspect 1:1

# 2. Normal map (derive or generate)
python gen_texture.py panel_normal.jpg \
  "Tangent-space normal map, sci-fi panel embossed grooves, blue-purple, tileable" \
  --size 2K --aspect 1:1

# 3. Roughness (matte panels, shiny trim)
python gen_texture.py panel_roughness.jpg \
  "Roughness map, sci-fi panel, gray matte body, white shiny panel lines, tileable" \
  --size 2K --aspect 1:1

# Upscale to full 2K and convert maps to PNG
convert panel_albedo.jpg -resize 2048x2048 panel_albedo_2k.jpg
convert panel_normal.jpg -resize 2048x2048 panel_normal_2k.png
convert panel_roughness.jpg -resize 2048x2048 panel_roughness_2k.png
```

**Scene:**

```json
{
  "textures": {
    "panel_albedo": {"src": "panel_albedo_2k.jpg", "size": 2048},
    "panel_normal": {"src": "panel_normal_2k.png", "size": 2048},
    "panel_roughness": {"src": "panel_roughness_2k.png", "size": 2048}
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
