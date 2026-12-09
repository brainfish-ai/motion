"""Key, split and crop the Nano Banana 3 character parts for examples/ts/layered-puppet.ts.

  python3 examples/gen/gen_layered_puppet_parts.py HAIR.jpg HEAD.jpg BODY.jpg ARMS.jpg

The inputs are four edits of one generated 3:4 character (the prompts are in
apps/docs/public/showcase/layered-puppet/LICENSE.md). Each edit keeps one part
on flat chroma green, on the same 1752 x 2336 canvas and in the same place, so
the parts stack back into the full character. The script keys each to alpha
(with despill), splits the arms image down the middle into the two arms, crops
every part to its bounding box plus a margin, and quantises it to 256 colours.

Writes apps/docs/public/showcase/layered-puppet/{hair,head,body,arm_r,arm_l}.png
and prints each part's crop box (left, top, right, bottom, canvas pixels),
which examples/ts/layered-puppet.ts uses as PARTS to place the planes.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/layered-puppet"
PAD = 12


def key(path: str) -> np.ndarray:
    """RGBA from RGB on chroma green: alpha falls as green dominates red and blue."""
    rgb = np.asarray(Image.open(path).convert("RGB")).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    alpha = np.clip(1 - (g - np.maximum(r, b) - 25) / 70, 0, 1)
    g = np.where(alpha > 0.999, g, np.minimum(g, np.maximum(r, b) + 4))
    alpha[alpha < 0.04] = 0
    return np.dstack([r, g, b, alpha * 255]).astype(np.uint8)


def save(name: str, rgba: np.ndarray) -> list[int]:
    ys, xs = np.nonzero(rgba[..., 3] > 8)
    h, w = rgba.shape[:2]
    box = [max(int(xs.min()) - PAD, 0), max(int(ys.min()) - PAD, 0), min(int(xs.max()) + PAD + 1, w), min(int(ys.max()) + PAD + 1, h)]
    part = Image.fromarray(rgba[box[1]:box[3], box[0]:box[2]])
    part.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(out / f"{name}.png", optimize=True)
    return box


hair, head, body, arms = sys.argv[1:5]
out.mkdir(parents=True, exist_ok=True)
boxes = {"hair": save("hair", key(hair)), "body": save("body", key(body))}
both = key(arms)
mid = both.shape[1] // 2
right, left = both.copy(), both.copy()
right[:, mid:, 3] = 0  # the character's right arm is on the viewer's left
left[:, :mid, 3] = 0
boxes["arm_r"] = save("arm_r", right)
boxes["arm_l"] = save("arm_l", left)
boxes["head"] = save("head", key(head))
print(json.dumps({"canvas": list(both.shape[1::-1]), **boxes}))
for name in boxes:
    print(f"wrote {(out / f'{name}.png').relative_to(root)} ({(out / f'{name}.png').stat().st_size} bytes)")
