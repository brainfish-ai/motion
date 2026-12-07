# Procedural, tileable fur-strand normal map for the fox (HAND-AUTHORED generator; no source images).
# python3 examples/ts/fox-fur-normal.py   # writes apps/docs/public/showcase/fox/fur-normal.jpg (MIT OR Apache-2.0)
import numpy as np
from PIL import Image
N = 512
rng = np.random.default_rng(7)
h = np.zeros((N, N), np.float32)
yy, xx = np.mgrid[0:N, 0:N]
# Thousands of short soft strands, mostly running down (v), with a little sway; wrapped so it tiles.
for _ in range(9000):
    x0, y0 = rng.uniform(0, N, 2)
    L = rng.uniform(18, 42)
    ang = np.pi / 2 + rng.normal(0, 0.28)
    w = rng.uniform(1.2, 2.4)
    amp = rng.uniform(0.5, 1.0)
    dx, dy = np.cos(ang), np.sin(ang)
    # Bounding box with wrap
    r = int(L + 4)
    xs = (np.arange(int(x0) - r, int(x0) + r)) % N
    ys = (np.arange(int(y0) - r, int(y0) + r)) % N
    gx, gy = np.meshgrid(np.arange(-r, r) + (int(x0) - x0), np.arange(-r, r) + (int(y0) - y0))
    t = np.clip(gx * dx + gy * dy, 0, L)
    px, py = gx - dx * t, gy - dy * t
    d = np.hypot(px, py)
    prof = np.exp(-(d / w) ** 2) * amp * (1 - t / L) ** 0.6
    h[np.ix_(ys, xs)] = np.maximum(h[np.ix_(ys, xs)], prof)
# Soften a touch, tileably.
for _ in range(2):
    h = (h + np.roll(h, 1, 0) + np.roll(h, -1, 0) + np.roll(h, 1, 1) + np.roll(h, -1, 1)) / 5
s = 3.0
gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * s
gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * s
n = np.stack([-gx, gy, np.ones_like(h)], -1)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
img = ((n * 0.5 + 0.5) * 255).astype(np.uint8)
from pathlib import Path
Image.fromarray(img).save(Path(__file__).resolve().parents[2] / "apps/docs/public/showcase/fox/fur-normal.jpg", quality=90)
