"""Shape helpers: outlines, blobs and arcs (strokes are native brush lines; see build.py)."""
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
