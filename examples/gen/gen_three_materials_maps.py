"""Pack the Nano Banana 3 material maps for examples/ts/three-materials.ts.

  python3 examples/gen/gen_three_materials_maps.py SRC_DIR

SRC_DIR holds, for each material (copper, leather, crate), the generated
colour texture `<m>.jpg` and the normal map `<m>_n.jpg` and roughness map
`<m>_r.jpg` that Nano Banana 3 drew from it (the prompts are in
apps/docs/public/showcase/three-materials/LICENSE.md). Each is downscaled to
1024 x 1024 and saved as:

- <m>.jpg: the colour (albedo) map.
- <m>_normal.jpg: the normal map, renormalised per pixel so every texel is a
  unit vector with z >= 0 (image models drift off unit length).
- <m>_mr.jpg: a glTF metallicRoughness texture: roughness in green, metalness
  in blue. Leather and wood have no metal. For the copper the metal mask is
  derived here from the colour map: bare copper is metal, the green verdigris
  (where green leads red) is not.

Writes them to apps/docs/public/showcase/three-materials/.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/three-materials"
SIZE = (1024, 1024)
MATERIALS = ["copper", "leather", "crate"]


def load(path: Path, mode: str) -> Image.Image:
    return Image.open(path).convert(mode).resize(SIZE, Image.LANCZOS)


src = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
for m in MATERIALS:
    colour = load(src / f"{m}.jpg", "RGB")
    colour.save(out / f"{m}.jpg", quality=80, optimize=True, progressive=True)

    n = np.asarray(load(src / f"{m}_n.jpg", "RGB")).astype(np.float32) / 127.5 - 1
    n[..., 2] = np.maximum(n[..., 2], 0.05)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    Image.fromarray(np.clip((n + 1) * 127.5, 0, 255).astype(np.uint8)).save(out / f"{m}_normal.jpg", quality=82, optimize=True)

    packed = np.zeros((SIZE[1], SIZE[0], 3), np.uint8)
    packed[..., 1] = np.asarray(load(src / f"{m}_r.jpg", "L"))
    if m == "copper":
        c = np.asarray(colour).astype(np.float32)
        patina = np.clip((c[..., 1] - c[..., 0] + 10) / 30, 0, 1)
        packed[..., 2] = ((1 - patina) * 255).astype(np.uint8)
    Image.fromarray(packed).save(out / f"{m}_mr.jpg", quality=82, optimize=True)

for f in sorted(out.glob("*.jpg")):
    print(f"wrote {f.relative_to(root)} ({f.stat().st_size} bytes)")
