"""Key and pack the four Nano Banana 3 paper layers for examples/ts/paper-valley.ts.

  python3 examples/gen/gen_paper_valley_layers.py SKY.png HILLS.png CABIN.png FOREGROUND.png

The four inputs are the generated 16:9 layers, farthest first (the prompts are in
apps/docs/public/showcase/paper-valley/LICENSE.md). The sky is opaque and is
saved as a JPEG; the other three are on flat chroma green, which is keyed to
alpha (with despill). Every layer is downscaled to 2048 x 1152 (the engine's
largest texture size) and the keyed ones are quantised to 256 colours.
Writes apps/docs/public/showcase/paper-valley/{sky.jpg,hills.png,cabin.png,foreground.png}.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/paper-valley"
SIZE = (2048, 1152)


def key(rgb: np.ndarray, lo: float, span: float, spill: float) -> np.ndarray:
    """RGBA from RGB on chroma green: alpha falls as green dominates red and blue."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    dominance = g - np.maximum(r, b)
    alpha = np.clip(1 - (dominance - lo) / span, 0, 1)
    g = np.where(alpha > 0.999, g, np.minimum(g, np.maximum(r, b) + spill))
    return np.dstack([r, g, b, alpha * 255]).astype(np.uint8)


sky, *keyed = sys.argv[1:5]
out.mkdir(parents=True, exist_ok=True)
Image.open(sky).convert("RGB").resize(SIZE, Image.LANCZOS).save(out / "sky.jpg", quality=85, optimize=True, progressive=True)
for src, name in zip(keyed, ["hills", "cabin", "foreground"]):
    rgba = key(np.asarray(Image.open(src).convert("RGB")).astype(np.float32), 25, 70, 4)
    layer = Image.fromarray(rgba).resize(SIZE, Image.LANCZOS)
    layer.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(out / f"{name}.png", optimize=True)
for name in ["sky.jpg", "hills.png", "cabin.png", "foreground.png"]:
    print(f"wrote {(out / name).relative_to(root)} ({(out / name).stat().st_size} bytes)")
