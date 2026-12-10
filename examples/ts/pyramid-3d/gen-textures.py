#!/usr/bin/env python3
"""Procedural stone textures for the pyramid-3d example.

Writes albedo, normal (OpenGL, +Y green) and roughness (glTF packing: roughness
in green) JPEGs into apps/docs/public/showcase/pyramid-3d/:

- limestone_*: one dressed Tura limestone block face with a chamfered,
  mortared rim. Box faces map their UVs 0..1 across one block, so the joints
  land on the real block edges.
- granite_*: one polished Aswan red granite block face with a hairline joint.
- courses_*: weathered running-bond core masonry (4 courses x 3 blocks per
  tile) for the exterior faces, tiled with `repeat`.
- sand_*: wind ripples over fine grain.

Deterministic: fixed seeds, periodic FFT noise, so every tile is seamless.
Usage: python3 examples/ts/pyramid-3d/gen-textures.py   (needs numpy + Pillow)
"""
from pathlib import Path

import numpy as np
from PIL import Image

N = 1024
OUT = Path(__file__).resolve().parents[3] / "apps/docs/public/showcase/pyramid-3d"


def fbm(seed, beta=2.0, lo=1.0, hi=None, shape=(N, N)):
    """Periodic 1/f^beta noise normalised to 0..1 (seamless by construction)."""
    rng = np.random.default_rng(seed)
    h, w = shape
    fy = np.fft.fftfreq(h)[:, None] * h
    fx = np.fft.rfftfreq(w)[None, :] * w
    f = np.sqrt(fx * fx + fy * fy)
    amp = np.where(f < lo, 0.0, 1.0 / np.maximum(f, 1e-6) ** (beta / 2))
    if hi is not None:
        amp *= np.exp(-((f / hi) ** 2))
    spec = amp * (rng.normal(size=amp.shape) + 1j * rng.normal(size=amp.shape))
    n = np.fft.irfft2(spec, s=shape)
    n -= n.min()
    return n / max(n.max(), 1e-9)


def blur(a, r):
    """Periodic box-ish blur via FFT gaussian."""
    h, w = a.shape
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.rfftfreq(w)[None, :]
    g = np.exp(-2 * (np.pi * r) ** 2 * (fx * fx + fy * fy))
    return np.fft.irfft2(np.fft.rfft2(a) * g, s=a.shape)


def normal_map(height, strength):
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 0.5
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 0.5
    nx, ny, nz = -dx * strength, dy * strength, np.ones_like(height)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([nx / l, ny / l, nz / l], -1) * 0.5 + 0.5
    return rgb


def edge_distance(shape=(N, N)):
    """Distance in pixels to the nearest tile edge."""
    h, w = shape
    y = np.arange(h)[:, None]
    x = np.arange(w)[None, :]
    return np.minimum(np.minimum(x, w - 1 - x), np.minimum(y, h - 1 - y)).astype(float)


def save(name, rgb, quality=88):
    OUT.mkdir(parents=True, exist_ok=True)
    img = Image.fromarray(np.clip(rgb * 255 + 0.5, 0, 255).astype(np.uint8), "RGB")
    img.save(OUT / f"{name}_1k.jpg", quality=quality, optimize=True, progressive=True)


def roughness_rgb(r):
    return np.stack([np.ones_like(r), r, np.zeros_like(r)], -1)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def block_rim(d, mortar, chamfer, chips_seed, chip_amount):
    """Height of a dressed block face: 1 inside, rounding down to the mortar."""
    chips = fbm(chips_seed, beta=1.6, lo=4) - 0.5
    dd = d - chips * chip_amount
    face = smoothstep(mortar, mortar + chamfer, dd)
    return face, dd < mortar


def limestone():
    d = edge_distance()
    face, is_mortar = block_rim(d, mortar=14, chamfer=26, chips_seed=11, chip_amount=26)
    mottle = fbm(1, beta=2.6, lo=1)
    detail = fbm(2, beta=1.4, lo=8)
    pits_n = fbm(3, beta=0.6, lo=60)
    pits = smoothstep(0.74, 0.86, pits_n)
    # Chisel striations running diagonally across the face.
    yy, xx = np.mgrid[0:N, 0:N]
    warp = fbm(4, beta=2.2, lo=2) * 40
    chisel = 0.5 + 0.5 * np.sin((xx * 0.7 + yy * 0.7 + warp) * (2 * np.pi / 18))
    chisel *= fbm(5, beta=2.0, lo=2)
    veins = smoothstep(0.495, 0.5, fbm(6, beta=2.4, lo=2)) * smoothstep(0.505, 0.5, fbm(6, beta=2.4, lo=2))

    h = face * (0.75 + 0.22 * detail + 0.10 * chisel - 0.45 * pits) + is_mortar * 0.05 * detail

    base = np.array([0.80, 0.73, 0.60])
    cool = np.array([0.70, 0.67, 0.60])
    t = mottle[..., None]
    col = base * (1 - t) + cool * t
    col *= (0.86 + 0.18 * detail[..., None]) * (1 - 0.35 * pits[..., None])
    col *= 1 - 0.12 * veins[..., None]
    grime = 1 - 0.35 * (1 - smoothstep(0, 70, d))[..., None] * fbm(7, beta=2, lo=2)[..., None]
    col *= grime
    mortar_col = np.array([0.62, 0.55, 0.50]) * (0.8 + 0.3 * detail[..., None])
    rim_shadow = 0.55 + 0.45 * face[..., None]
    col = np.where(is_mortar[..., None], mortar_col, col * rim_shadow)
    save("limestone_albedo", col)
    save("limestone_normal", normal_map(h, 9.0), quality=92)
    r = np.clip(0.82 + 0.12 * detail + 0.06 * pits, 0, 1)
    save("limestone_roughness", roughness_rgb(np.where(is_mortar, 0.97, r)))


def voronoi_cells(seed, cell):
    """Jittered-grid Voronoi: per-pixel cell id hash and distance to border."""
    rng = np.random.default_rng(seed)
    g = N // cell
    pts = (np.arange(g)[:, None, None] * 0 + np.stack(np.meshgrid(np.arange(g), np.arange(g), indexing="ij"), -1) + rng.random((g, g, 2))) * cell
    ids = rng.random((g, g))
    yy, xx = np.mgrid[0:N, 0:N].astype(float)
    cy, cx = (yy // cell).astype(int), (xx // cell).astype(int)
    best = np.full((N, N), 1e9)
    second = np.full((N, N), 1e9)
    bid = np.zeros((N, N))
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            ny, nx = (cy + oy) % g, (cx + ox) % g
            py = pts[ny, nx, 0] + (cy + oy - ny) * cell
            px = pts[ny, nx, 1] + (cx + ox - nx) * cell
            dist = np.hypot(yy - py, xx - px)
            closer = dist < best
            second = np.where(closer, best, np.minimum(second, dist))
            bid = np.where(closer, ids[ny, nx], bid)
            best = np.where(closer, dist, best)
    return bid, second - best


def granite():
    d = edge_distance()
    face, is_joint = block_rim(d, mortar=4, chamfer=10, chips_seed=21, chip_amount=6)
    big, border = voronoi_cells(22, 14)
    small, _ = voronoi_cells(23, 6)
    cloud = fbm(24, beta=2.4, lo=1)
    feldspar = np.array([0.62, 0.30, 0.25])
    feldspar2 = np.array([0.72, 0.42, 0.36])
    quartz = np.array([0.50, 0.48, 0.47])
    # Biotite and hornblende. Values are sRGB-encoded: 0.24 is about 5%
    # linear albedo, as dark as real dark minerals get.
    mafic = np.array([0.25, 0.23, 0.22])
    plag = np.array([0.78, 0.70, 0.66])
    k = big[..., None]
    col = np.where(k < 0.45, feldspar, np.where(k < 0.62, feldspar2, np.where(k < 0.80, quartz, np.where(k < 0.93, mafic, plag))))
    s = small[..., None]
    col = np.where(s > 0.88, mafic, col)
    col = np.where((s > 0.80) & (s <= 0.88), quartz, col)
    col *= 0.85 + 0.3 * cloud[..., None]
    col *= (0.75 + 0.25 * smoothstep(0, 1.5, border))[..., None]
    col = np.where(is_joint[..., None], np.array([0.2, 0.17, 0.16]), col * (0.6 + 0.4 * face[..., None]))
    save("granite_albedo", np.maximum(col, 0.2))
    h = face * (0.97 + 0.03 * smoothstep(0, 1.5, border))
    save("granite_normal", normal_map(h, 6.0), quality=92)
    r = 0.32 + 0.12 * fbm(25, beta=2, lo=2) + 0.18 * (big > 0.62) * (big < 0.80)
    save("granite_roughness", roughness_rgb(np.where(is_joint, 0.9, r)))


def courses():
    rows, rng = 4, np.random.default_rng(31)
    ch = N // rows
    yy, xx = np.mgrid[0:N, 0:N]
    d = np.full((N, N), 1e9)
    tint = np.zeros((N, N))
    for r in range(rows):
        # Three blocks per course, joints wrapped so the tile repeats.
        cuts = np.sort((rng.random(3) * 0.18 + np.array([0.0, 1 / 3, 2 / 3]) + r * 0.17) % 1.0) * N
        y0, y1 = r * ch, (r + 1) * ch
        band = (yy >= y0) & (yy < y1)
        dy = np.minimum(yy - y0, y1 - 1 - yy)
        for i in range(3):
            a, b = cuts[i], cuts[(i + 1) % 3] + (N if i == 2 else 0)
            xw = np.where(xx < a, xx + N, xx)
            inside = band & (xw >= a) & (xw < b)
            dx = np.minimum(xw - a, b - 1 - xw)
            d = np.where(inside, np.minimum(dx, dy), d)
            tint = np.where(inside, rng.random(), tint)
    face, is_mortar = block_rim(d, mortar=10, chamfer=46, chips_seed=32, chip_amount=40)
    mottle = fbm(33, beta=2.4, lo=1)
    detail = fbm(34, beta=1.3, lo=8)
    erosion = fbm(35, beta=1.8, lo=3)
    pits = smoothstep(0.78, 0.9, fbm(36, beta=0.8, lo=40))
    h = face * (0.8 + 0.12 * erosion + 0.06 * detail - 0.2 * pits)
    base = np.array([0.78, 0.69, 0.54])
    alt = np.array([0.66, 0.60, 0.50])
    t = np.clip(0.5 * mottle + 0.5 * tint, 0, 1)[..., None]
    col = base * (1 - t) + alt * t
    col *= (0.82 + 0.25 * detail[..., None]) * (1 - 0.3 * pits[..., None])
    col *= (0.55 + 0.45 * face[..., None])
    col = np.where(is_mortar[..., None], np.array([0.22, 0.19, 0.16]) * (0.7 + 0.5 * detail[..., None]), col)
    save("courses_albedo", col)
    save("courses_normal", normal_map(h, 7.0), quality=92)
    save("courses_roughness", roughness_rgb(np.where(is_mortar, 1.0, 0.85 + 0.12 * detail)))


def sand():
    yy, xx = np.mgrid[0:N, 0:N]
    warp = fbm(41, beta=2.6, lo=1) * 60
    ripples = 0.5 + 0.5 * np.sin((yy + warp) * (2 * np.pi / (N / 16)))
    ripples = ripples ** 1.6
    grain = fbm(42, beta=0.3, lo=100)
    drift = fbm(43, beta=2.6, lo=1)
    h = 0.6 * ripples * (0.6 + 0.4 * drift) + 0.08 * grain
    base = np.array([0.76, 0.60, 0.41])
    light = np.array([0.84, 0.70, 0.50])
    t = (0.5 * drift + 0.3 * ripples)[..., None]
    col = base * (1 - t) + light * t
    col *= 0.9 + 0.2 * grain[..., None]
    save("sand_albedo", col)
    save("sand_normal", normal_map(blur(h, 1.0), 5.0), quality=92)
    save("sand_roughness", roughness_rgb(0.9 + 0.08 * grain))


if __name__ == "__main__":
    limestone()
    granite()
    courses()
    sand()
    for p in sorted(OUT.glob("*_1k.jpg")):
        print(f"{p.name}: {p.stat().st_size // 1024} KiB")
