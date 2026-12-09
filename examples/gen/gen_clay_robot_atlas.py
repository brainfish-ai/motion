"""Slice a Nano Banana 3 turnaround sheet into the angle-flipbook atlas for
examples/ts/clay-robot-turnaround.ts.

  python3 examples/gen/gen_clay_robot_atlas.py SHEET.png

SHEET is the generated 4 x 2 turnaround sheet on a flat chroma green background
(the prompt is in apps/docs/public/showcase/clay-robot-turnaround/LICENSE.md).
The green is keyed to alpha (with despill), each view is cropped to its
silhouette, all eight are scaled by one factor so they keep the same size, and
each is centred on a common baseline in a 512 x 512 cell. The 2048 x 1024 atlas
is quantised to 256 colours to keep the download small.
Writes apps/docs/public/showcase/clay-robot-turnaround/turnaround.png.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/clay-robot-turnaround/turnaround.png"
CELL, COLS, ROWS = 512, 4, 2


def key(rgb: np.ndarray, lo: float, span: float, spill: float) -> np.ndarray:
    """RGBA from RGB on chroma green: alpha falls as green dominates red and blue."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    dominance = g - np.maximum(r, b)
    alpha = np.clip(1 - (dominance - lo) / span, 0, 1)
    g = np.where(alpha > 0.999, g, np.minimum(g, np.maximum(r, b) + spill))
    return np.dstack([r, g, b, alpha * 255]).astype(np.uint8)


sheet = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(np.float32)
rgba = key(sheet, 30, 60, 8)
h, w = rgba.shape[:2]
cw, ch = w // COLS, h // ROWS
cells, boxes = [], []
for i in range(COLS * ROWS):
    cell = rgba[(i // COLS) * ch:(i // COLS + 1) * ch, (i % COLS) * cw:(i % COLS + 1) * cw]
    ys, xs = np.where(cell[..., 3] > 128)
    boxes.append((xs.min(), ys.min(), xs.max(), ys.max()))
    cells.append(cell)
scale = 0.92 * CELL / max(b[3] - b[1] for b in boxes)
atlas = Image.new("RGBA", (CELL * COLS, CELL * ROWS), (0, 0, 0, 0))
for i, (cell, (x0, y0, x1, y1)) in enumerate(zip(cells, boxes)):
    view = Image.fromarray(cell).crop((x0, y0, x1 + 1, y1 + 1))
    view = view.resize((max(1, round(view.width * scale)), max(1, round(view.height * scale))), Image.LANCZOS)
    atlas.alpha_composite(view, ((i % COLS) * CELL + CELL // 2 - view.width // 2, (i // COLS) * CELL + CELL - 12 - view.height))
out.parent.mkdir(parents=True, exist_ok=True)
atlas.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(out, optimize=True)
print(f"wrote {out.relative_to(root)} ({out.stat().st_size} bytes)")
