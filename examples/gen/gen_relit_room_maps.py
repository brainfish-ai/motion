"""Pack the three Nano Banana 3 images for examples/ts/relit-room.ts.

  python3 examples/gen/gen_relit_room_maps.py ROOM.jpg NORMAL.jpg ROUGHNESS.jpg

The inputs are the generated 16:9 room photo, the tangent-space normal map and
the greyscale roughness map Nano Banana 3 drew from that photo (the prompts are
in apps/docs/public/showcase/relit-room/LICENSE.md). Each is downscaled to
2048 x 1152 (the engine's largest texture size for this scene) and saved as:

- room.jpg: the colour (albedo) map.
- normal.jpg: the normal map, renormalised per pixel so every texel is a unit
  vector with z >= 0 (image models drift off unit length).
- roughness.jpg: a glTF metallicRoughness texture: the roughness in green, red
  and blue black (no metal; the scene sets metalness 0).

Writes apps/docs/public/showcase/relit-room/{room.jpg,normal.jpg,roughness.jpg}.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/relit-room"
SIZE = (2048, 1152)


def load(path: str, mode: str) -> Image.Image:
    return Image.open(path).convert(mode).resize(SIZE, Image.LANCZOS)


room, normal, rough = sys.argv[1:4]
out.mkdir(parents=True, exist_ok=True)
load(room, "RGB").save(out / "room.jpg", quality=76, optimize=True, progressive=True)

n = np.asarray(load(normal, "RGB")).astype(np.float32) / 127.5 - 1
n[..., 2] = np.maximum(n[..., 2], 0.05)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
Image.fromarray(np.clip((n + 1) * 127.5, 0, 255).astype(np.uint8)).save(out / "normal.jpg", quality=80, optimize=True)

g = np.asarray(load(rough, "L"))
packed = np.zeros((*g.shape, 3), np.uint8)
packed[..., 1] = g
Image.fromarray(packed).save(out / "roughness.jpg", quality=80, optimize=True)

for name in ["room.jpg", "normal.jpg", "roughness.jpg"]:
    print(f"wrote {(out / name).relative_to(root)} ({(out / name).stat().st_size} bytes)")
