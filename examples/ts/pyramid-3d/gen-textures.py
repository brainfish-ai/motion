#!/usr/bin/env python3
"""Procedural stone textures for the pyramid-3d example.

Writes albedo, normal (OpenGL, +Y green) and roughness (glTF packing: roughness
in green) JPEGs into apps/docs/public/showcase/pyramid-3d/:

- limestone_*: four rough nummulitic limestone block faces in a 2x2 atlas,
  each with chipped arrises and a thin joint. Box faces map their UVs 0..1
  across one block and each material variant picks a quadrant, so the joints
  land on the real block edges and neighbouring blocks differ.
- granite_*: one polished Aswan red granite block face with a hairline joint.
- courses_*: stepped, weathered core masonry (8 uneven courses of irregular
  blocks per tile) for the exterior faces, tiled with `repeat`.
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


def limestone_block(seed, n):
    """One rough nummulitic limestone block face, `n` pixels square."""
    shape = (n, n)
    d = edge_distance(shape)
    # Chipped arrises: a low-frequency wobble on the edge plus deeper spalls.
    wobble = (fbm(seed, beta=2.2, lo=2, shape=shape) - 0.5) * 12
    spall = smoothstep(0.62, 0.8, fbm(seed + 1, beta=2.0, lo=2, shape=shape)) * (1 - smoothstep(0, 46, d))
    dd = d - wobble - spall * 30
    is_joint = dd < 3
    face = smoothstep(3, 10, dd)
    undulation = fbm(seed + 2, beta=2.8, lo=1, shape=shape)
    bumps = fbm(seed + 3, beta=1.7, lo=5, shape=shape)
    grain = fbm(seed + 4, beta=0.5, lo=40, shape=shape)
    # Nummulite fossils weather out as small pits; softer beds as pockets.
    pits = smoothstep(0.7, 0.8, fbm(seed + 5, beta=0.3, lo=30, shape=shape))
    pockets = smoothstep(0.66, 0.82, fbm(seed + 6, beta=2.3, lo=3, shape=shape))
    yy, xx = np.mgrid[0:n, 0:n]
    angle = (seed % 5) * 0.35 + 0.4
    warp = fbm(seed + 7, beta=2.2, lo=2, shape=shape) * 30
    chisel = (0.5 + 0.5 * np.sin((xx * np.cos(angle) + yy * np.sin(angle) + warp) * (2 * np.pi / 11))) ** 3
    chisel *= smoothstep(0.35, 0.7, fbm(seed + 8, beta=2.0, lo=2, shape=shape))

    h = face * (0.62 + 0.3 * undulation + 0.12 * bumps + 0.05 * chisel - 0.28 * pits - 0.35 * pockets - 0.2 * spall)

    rng = np.random.default_rng(seed)
    # Pale buff Tura limestone: warm, but light enough that torchlight on
    # it reads as stone rather than terracotta.
    warm = np.array([0.89, 0.83, 0.71]) * (0.96 + 0.08 * rng.random())
    pale = np.array([0.95, 0.92, 0.84])
    stain = np.array([0.80, 0.68, 0.52])
    t = smoothstep(0.25, 0.75, fbm(seed + 9, beta=2.6, lo=1, shape=shape))[..., None]
    col = warm * (1 - t) + pale * t
    # Sedimentary bedding: faint wavy bands across the block.
    beds = fbm(seed + 11, beta=2.0, lo=1, shape=shape) * 60
    bedding = (0.5 + 0.5 * np.sin((yy + beds) * (2 * np.pi / (n / 3.7)))) * fbm(seed + 12, beta=2.4, lo=1, shape=shape)
    col *= 0.96 + 0.07 * bedding[..., None]
    iron = smoothstep(0.7, 0.9, fbm(seed + 10, beta=2.2, lo=2, shape=shape))[..., None]
    col = col * (1 - 0.7 * iron) + stain * 0.7 * iron
    col *= (0.8 + 0.28 * bumps[..., None]) * (0.93 + 0.1 * grain[..., None])
    col *= 1 - 0.3 * pits[..., None]
    col *= 1 - 0.3 * pockets[..., None] - 0.12 * spall[..., None]
    col *= 1 + 0.06 * chisel[..., None]
    col *= 0.72 + 0.28 * face[..., None]
    col = np.where(is_joint[..., None], np.array([0.22, 0.19, 0.16]) * (0.8 + 0.4 * grain[..., None]), col)
    r = np.clip(0.8 + 0.12 * grain + 0.08 * pits + 0.05 * pockets, 0, 1)
    return col, h, np.where(is_joint, 1.0, r)


def limestone():
    """Four different block faces in a 2x2 atlas: each limestone material
    variant maps one quadrant over a whole block face, so neighbours differ."""
    q = N // 2
    col = np.zeros((N, N, 3))
    h = np.zeros((N, N))
    r = np.zeros((N, N))
    for i in range(4):
        y, x = (i // 2) * q, (i % 2) * q
        c, hh, rr = limestone_block(101 + 17 * i, q)
        col[y:y + q, x:x + q], h[y:y + q, x:x + q], r[y:y + q, x:x + q] = c, hh, rr
    save("limestone_albedo", col)
    save("limestone_normal", normal_map(h, 7.0), quality=92)
    save("limestone_roughness", roughness_rgb(r))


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
    """Weathered core masonry with the casing gone: six courses of uneven
    height, each block a different length with joints that lean, broken
    corners and a rough, pitted face, every block its own shade of buff,
    cream or grey. The soft lower part of each course has eroded back, so
    each course's top is a lit lip over a shadowed foot. Wraps in both
    directions."""
    rng = np.random.default_rng(31)
    courses_n = 6
    heights = rng.uniform(0.8, 1.25, courses_n)
    rows = np.round(np.concatenate([[0], np.cumsum(heights / heights.sum())]) * N).astype(int)
    yy, xx = np.mgrid[0:N, 0:N].astype(float)
    d = np.full((N, N), 1e9)
    tint = np.zeros((N, N, 3))
    shade = np.ones((N, N))
    ledge = np.zeros((N, N))
    palette = np.array([
        [0.82, 0.74, 0.60],
        [0.76, 0.68, 0.55],
        [0.86, 0.80, 0.68],
        [0.70, 0.66, 0.60],
        [0.80, 0.70, 0.58],
    ])
    edge_noise = fbm(38, beta=1.6, lo=6)
    chip_noise = fbm(42, beta=1.2, lo=10)
    spall = np.zeros((N, N))
    for r in range(courses_n):
        y0, y1 = rows[r], rows[r + 1]
        ch = y1 - y0
        band = (yy >= y0) & (yy < y1)
        ledge = np.where(band, (yy - y0) / ch, ledge)
        start = rng.random() * N
        cuts = [start]
        while cuts[-1] + ch * 2.4 < start + N - ch * 0.9:
            cuts.append(cuts[-1] + ch * rng.uniform(0.9, 2.4))
        cuts = np.array(cuts)
        lean = rng.uniform(-0.18, 0.18, len(cuts)) * ch
        for i in range(len(cuts)):
            a = cuts[i]
            b = cuts[(i + 1) % len(cuts)] + (N if i == len(cuts) - 1 else 0)
            la, lb = lean[i], lean[(i + 1) % len(cuts)]
            # Joints lean: x of each side changes down the course.
            f = (yy - y0) / ch - 0.5
            xa = a + la * f
            xb = b + lb * f
            top = y0 + rng.uniform(0.0, 0.025) * ch
            bottom = y1 - 1
            bites = [
                ((xa if c % 2 == 0 else xb), (top if c < 2 else bottom), rng.uniform(0.08, 0.2) * ch)
                for c in rng.choice(4, size=rng.integers(1, 3), replace=False)
            ]
            colour = palette[rng.integers(len(palette))] * rng.uniform(0.88, 1.1)
            bright = rng.uniform(0.8, 1.15)
            for shift in (-N, 0, N):
                xw = xx + shift
                inside = band & (xw >= xa) & (xw < xb)
                if not inside.any():
                    continue
                dx = np.minimum(xw - xa, xb - xw)
                dy = np.minimum(yy - top, bottom - yy)
                sdf = np.minimum(dx, dy)
                # Spalled corners: a ragged, shallow scar rather than a hole.
                scar = np.zeros((N, N))
                for cxp, cyp, rad in bites:
                    ragged = rad * (0.7 + 0.6 * chip_noise)
                    scar = np.maximum(scar, smoothstep(1.0, 0.6, np.hypot(xw - cxp, yy - cyp) / ragged))
                d = np.where(inside, sdf, d)
                spall = np.where(inside, np.maximum(spall, scar), spall)
                tint = np.where(inside[..., None], colour, tint)
                shade = np.where(inside, bright, shade)
    # Weathering eats irregularly into the block edges.
    dd = d - (edge_noise - 0.5) * 14 - smoothstep(0.6, 0.85, fbm(37, beta=2.0, lo=3)) * 10
    is_gap = dd < 1.6
    face = smoothstep(1.6, 9, dd)
    rough = fbm(34, beta=1.4, lo=6)
    grit = fbm(39, beta=0.7, lo=30)
    pits = smoothstep(0.74, 0.88, fbm(36, beta=0.6, lo=40))
    scale_off = smoothstep(0.55, 0.75, fbm(40, beta=2.2, lo=4))
    # Image rows run down the face, so a course's top is where `ledge` is 0.
    top_lit = 1 - smoothstep(0.0, 0.14, ledge)
    foot = smoothstep(0.55, 1.0, ledge)
    h = face * (0.75 + 0.3 * rough + 0.06 * grit - 0.22 * pits - 0.3 * foot - 0.18 * scale_off - 0.35 * spall)

    col = tint * shade[..., None]
    col *= (0.8 + 0.3 * rough[..., None]) * (0.92 + 0.12 * grit[..., None]) * (1 - 0.35 * pits[..., None])
    col *= 1 - 0.25 * scale_off[..., None]
    col *= 1 - 0.3 * spall[..., None]
    col *= 0.72 + 0.28 * face[..., None]
    col *= 1 + 0.18 * top_lit[..., None] - 0.32 * foot[..., None]
    # Dust and run-off staining down the face.
    streak = fbm(41, beta=2.0, lo=2, shape=(N, N))
    streak = blur(np.repeat(streak[::16, :], 16, axis=0)[:N], 8)
    col *= 0.9 + 0.16 * streak[..., None]
    col = np.where(is_gap[..., None], np.array([0.30, 0.26, 0.21]) * (0.75 + 0.4 * grit[..., None]), col)
    save("courses_albedo", np.clip(col, 0, 1))
    save("courses_normal", normal_map(h, 8.0), quality=92)
    save("courses_roughness", roughness_rgb(np.where(is_gap, 1.0, 0.82 + 0.15 * rough)))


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
