"""Ink and shape helpers: everything becomes filled polygons (no strokes)."""
import math, random

def R(v):
    return round(v, 2)

def catmull(pts, n=6, closed=False):
    """Catmull-Rom through pts, n samples per segment."""
    if len(pts) < 3:
        return list(pts)
    P = list(pts)
    if closed:
        P = [P[-1]] + P + [P[0], P[1]]
    else:
        P = [P[0]] + P + [P[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(2)))
    if not closed:
        out.append(P[-2])
    return out

def noise1(rng, n):
    """Smooth 1D noise sampler built from a few sines."""
    ph = [rng.uniform(0, 6.283) for _ in range(3)]
    fr = [rng.uniform(1.5, 3.0), rng.uniform(4, 7), rng.uniform(9, 14)]
    am = [0.6, 0.3, 0.1]
    return lambda t: sum(a * math.sin(f * t * 6.283 / 4 + p) for a, f, p in zip(am, fr, ph))

def ink(pts, w=0.04, seed=1, taper=(0.15, 0.2), wobble=0.006, smooth=True, press=0.3):
    """A pen stroke through pts as a filled, variable-width polygon with tapered ends."""
    rng = random.Random(seed)
    path = catmull(pts) if smooth and len(pts) > 2 else list(pts)
    # Resample to even spacing.
    L = [0.0]
    for a, b in zip(path, path[1:]):
        L.append(L[-1] + math.dist(a, b))
    tot = L[-1] or 1e-6
    n = max(4, min(24, int(tot / 0.12) + 4))
    res = []
    j = 0
    for k in range(n + 1):
        s = tot * k / n
        while j < len(L) - 2 and L[j + 1] < s:
            j += 1
        seg = (L[j + 1] - L[j]) or 1e-6
        u = (s - L[j]) / seg
        a, b = path[j], path[j + 1]
        res.append((a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u))
    nz = noise1(rng, n)
    wz = noise1(rng, n)
    left, right = [], []
    for k, p in enumerate(res):
        t = k / n
        a = res[max(0, k - 1)]
        b = res[min(n, k + 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        d = math.hypot(dx, dy) or 1e-6
        nx, ny = -dy / d, dx / d
        ta = min(1.0, t / taper[0]) if taper[0] > 0 else 1.0
        tb = min(1.0, (1 - t) / taper[1]) if taper[1] > 0 else 1.0
        prof = math.sin(min(ta, tb) * math.pi / 2) ** 0.8
        ww = w * 0.5 * max(0.08, prof) * (1 + press * wz(t))
        off = wobble * nz(t)
        cx, cy = p[0] + nx * off, p[1] + ny * off
        left.append((cx + nx * ww, cy + ny * ww))
        right.append((cx - nx * ww, cy - ny * ww))
    poly = left + right[::-1]
    return [[R(x), R(y)] for x, y in poly]

def blob(cx, cy, rx, ry, seed=1, lump=0.025, n=28, chin=0.0, top=0.0, rot=0.0):
    """A lumpy ellipse. chin > 0 narrows the bottom, top > 0 narrows the top."""
    rng = random.Random(seed)
    ph = [rng.uniform(0, 6.283) for _ in range(3)]
    pts = []
    for k in range(n):
        a = k / n * 6.283
        r = 1 + lump * (math.sin(3 * a + ph[0]) + 0.6 * math.sin(5 * a + ph[1]) + 0.3 * math.sin(9 * a + ph[2]))
        x, y = math.cos(a) * rx * r, math.sin(a) * ry * r
        if y < 0:
            x *= 1 - chin * (-y / ry) ** 1.6
        else:
            x *= 1 - top * (y / ry) ** 2
        c, s = math.cos(rot), math.sin(rot)
        pts.append([R(cx + x * c - y * s), R(cy + x * s + y * c)])
    return pts

def jitter(pts, amt=0.008, seed=1):
    rng = random.Random(seed)
    return [[R(x + rng.uniform(-amt, amt)), R(y + rng.uniform(-amt, amt))] for x, y in pts]

def rect(x0, y0, x1, y1):
    return [[R(x0), R(y0)], [R(x1), R(y0)], [R(x1), R(y1)], [R(x0), R(y1)]]

def smooth_poly(pts, n=5, closed=True):
    return [[R(x), R(y)] for x, y in catmull(pts, n, closed)]

def arc(cx, cy, rx, ry, a0, a1, n=12):
    return [(cx + math.cos(math.radians(a0 + (a1 - a0) * k / n)) * rx, cy + math.sin(math.radians(a0 + (a1 - a0) * k / n)) * ry) for k in range(n + 1)]

def xf(pts, dx=0, dy=0, sx=1, sy=1, rot=0):
    c, s = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    return [[R(dx + (x * sx) * c - (y * sy) * s), R(dy + (x * sx) * s + (y * sy) * c)] for x, y in pts]

def mirror(pts):
    return [[R(-x), y] for x, y in pts]

def area(p):
    return 0.5 * sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))
