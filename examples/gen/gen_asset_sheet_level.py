"""Slice the Nano Banana 3 asset sheet for examples/ts/asset-sheet-level.ts.

  python3 examples/gen/gen_asset_sheet_level.py SHEET.jpg

The input is one generated 3:2 sheet, 3 columns by 2 rows of square cells on
flat chroma green (the prompt is in
apps/docs/public/showcase/asset-sheet-level/LICENSE.md):

  row 1: robot (side view), wooden crate face, metal crate face
  row 2: grass tile, tree, boulder

The script cuts the cells apart and writes:

- robot.png, tree.png, rock.png: keyed to alpha (with despill), cropped to
  the asset plus a margin, 256 colours. The scene shows them on billboards.
- crate_wood.jpg, crate_metal.jpg: the crate face cropped to its square (the
  bounding box of everything that is not green), used on every face of a box.
- grass.jpg: the grass cell's middle, mirrored 2 x 2 so it tiles without seams.

Writes them to apps/docs/public/showcase/asset-sheet-level/.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/asset-sheet-level"
COLS, ROWS = 3, 2
INSET = 10  # px trimmed off every cell edge (the faint cell borders)


def alpha_of(rgb: np.ndarray, lo: float = 25) -> np.ndarray:
    """1 on the asset, 0 on the key. `lo` is how far green may lead red and blue
    before a pixel starts to key out: high for green assets (leaves, moss)."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    a = np.clip(1 - (g - np.maximum(r, b) - lo) / 70, 0, 1)
    a[a < 0.04] = 0
    return a


def bbox(mask: np.ndarray, pad: int) -> tuple[int, int, int, int]:
    ys, xs = np.nonzero(mask)
    h, w = mask.shape
    return max(xs.min() - pad, 0), max(ys.min() - pad, 0), min(xs.max() + pad + 1, w), min(ys.max() + pad + 1, h)


sheet = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(np.float32)
h, w = sheet.shape[:2]
cw, ch = w // COLS, h // ROWS
cell = lambda c, r: sheet[r * ch + INSET:(r + 1) * ch - INSET, c * cw + INSET:(c + 1) * cw - INSET]
out.mkdir(parents=True, exist_ok=True)

for name, (c, r, lo) in {"robot": (0, 0, 25), "tree": (1, 1, 120), "rock": (2, 1, 120)}.items():
    rgb = cell(c, r)
    a = alpha_of(rgb, lo)
    g = np.where(a > 0.999, rgb[..., 1], np.minimum(rgb[..., 1], np.maximum(rgb[..., 0], rgb[..., 2]) + 4))
    rgba = np.dstack([rgb[..., 0], g, rgb[..., 2], a * 255]).astype(np.uint8)
    x0, y0, x1, y1 = bbox(a > 0.03, 8)
    Image.fromarray(rgba[y0:y1, x0:x1]).quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(out / f"{name}.png", optimize=True)

for name, (c, r) in {"crate_wood": (1, 0), "crate_metal": (2, 0)}.items():
    rgb = cell(c, r)
    x0, y0, x1, y1 = bbox(alpha_of(rgb) > 0.5, -8)  # 8 px inside the face's edge, so no green shows
    side = min(x1 - x0, y1 - y0)
    face = Image.fromarray(rgb[y0:y0 + side, x0:x0 + side].astype(np.uint8)).resize((512, 512), Image.LANCZOS)
    face.save(out / f"{name}.jpg", quality=84, optimize=True)

grass = cell(0, 1)
gh, gw = grass.shape[:2]
mid = Image.fromarray(grass[gh // 8:gh * 7 // 8, gw // 8:gw * 7 // 8].astype(np.uint8)).resize((256, 256), Image.LANCZOS)
tile = Image.new("RGB", (512, 512))
tile.paste(mid, (0, 0))
tile.paste(mid.transpose(Image.FLIP_LEFT_RIGHT), (256, 0))
tile.paste(mid.transpose(Image.FLIP_TOP_BOTTOM), (0, 256))
tile.paste(mid.transpose(Image.ROTATE_180), (256, 256))
tile.save(out / "grass.jpg", quality=84, optimize=True)

for f in sorted(out.glob("*.[pj][np]g")):
    im = Image.open(f)
    print(f"wrote {f.relative_to(root)} ({im.width} x {im.height}, {f.stat().st_size} bytes)")
