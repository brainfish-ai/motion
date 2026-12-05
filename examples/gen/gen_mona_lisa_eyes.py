"""Writes the Mona Lisa demo's eyeball textures (apps/docs/public/showcase/mona-lisa/eye-l.jpg, eye-r.jpg).

Each eyeball is a sphere (radius EYE_R, as in examples/ts/mona-lisa-eyes.ts)
behind an almond-shaped opening in the painting (mona_lisa_sockets.json5).
Its texture is equirectangular (the scene's `sphere` UVs). The front carries
the painted eye, projected straight on, so at rest it lines up with the
painting. Around the painted eye, the parts of the ball that roll into view
when she looks aside continue her eye (the dull ochre white beside the iris,
the shadow under the lids), darkening a little toward the back, rather than
showing skin colour, so a turned eye still reads as an eye.

Usage (from the repo root): python3 examples/gen/gen_mona_lisa_eyes.py
(needs numpy, scipy, pillow; reads the shipped mona-lisa.jpg)
"""
import json, os
import numpy as np
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SRC = os.path.join(ROOT, "apps/docs/public/showcase/mona-lisa/mona-lisa.jpg")
OUT = os.path.join(ROOT, "apps/docs/public/showcase/mona-lisa/eye-{}.jpg")
IMG_W, IMG_H = 3840, 5723  # pixel numbers are in the original scan's space
PH = 3.0
PW = PH * IMG_W / IMG_H
EYES = {"l": (1568, 1323), "r": (1932, 1320)}  # eye centres, as in the scene
EYE_R = 0.06
N = 1024
# The painted eye is kept out to this multiple of the opening (the opening's
# own edge never shows more), the white is read from just inside it.
KEEP, READ = 1.0, 0.72


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def main():
    img = Image.open(SRC).convert("RGB")
    s = img.size[0] / IMG_W
    A = np.asarray(img, np.float64)
    soft = np.stack([ndimage.gaussian_filter(A[:, :, i], 2.5) for i in range(3)], 2)
    sockets = json.load(open(os.path.join(HERE, "mona_lisa_sockets.json5")))

    def sample(arr, px, py):
        return np.stack([ndimage.map_coordinates(arr[:, :, i], [py * s, px * s], order=1, mode="nearest") for i in range(3)], -1)

    for side, (cx, cy) in EYES.items():
        o = np.asarray(sockets[side])
        ox, oy = (o[:, 0] / PW + 0.5) * IMG_W, (0.5 - o[:, 1] / PH) * IMG_H
        sx, sy = (ox.min() + ox.max()) / 2, (oy.min() + oy.max()) / 2
        a_l, a_r, b_u, b_l = sx - ox.min(), ox.max() - sx, sy - oy.min(), oy.max() - sy
        ex, ey = (cx / IMG_W - 0.5) * PW, (0.5 - cy / IMG_H) * PH
        u = (np.arange(N) + 0.5) / N
        U, V = np.meshgrid(u, u)
        th, ph = U * 2 * np.pi, V * np.pi
        nx, ny, nz = -np.cos(th) * np.sin(ph), np.cos(ph), np.sin(th) * np.sin(ph)
        px = (ex + EYE_R * nx) / PW * IMG_W + IMG_W / 2
        py = (0.5 - (ey + EYE_R * ny) / PH) * IMG_H
        dx, dy = px - sx, py - sy
        a = np.where(dx > 0, a_r, a_l)
        b = np.where(dy > 0, b_l, b_u)
        r = np.sqrt((dx / a) ** 2 + np.abs(dy / b) ** (2 / 1.3))
        painted = sample(A, px, py)
        # Beyond the painted eye: the eye's own colour from just inside the
        # opening in the same direction, softened, shaded toward the back.
        k = READ / np.maximum(r, READ)
        white = sample(soft, sx + dx * k, sy + dy * k)
        white *= (1 - 0.22 * smoothstep(1.2, 3.0, r))[..., None]
        t = smoothstep(KEEP - 0.12, KEEP + 0.1, r)
        # The back of the ball (never seen through the opening) mirrors the front.
        out = painted * (1 - t[..., None]) + white * t[..., None]
        Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(OUT.format(side), quality=90, optimize=True)
        print(f"wrote {OUT.format(side)}")


if __name__ == "__main__":
    main()
