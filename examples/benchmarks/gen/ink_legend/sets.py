"""Sets: sky, back, middle and foreground layers drawn into a group (screen 10.8 x 19.2 around 0)."""
import math, random
from ink import blob, rect, smooth_poly, arc, xf, jitter, R
from build import INK, FINE
from cast import *

W, H = 10.8, 19.2
X0, X1, Y0, Y1 = -7.5, 7.5, -12.5, 12.5  # drawn wider than the frame for moves

def sky(g, top, bottom, layer=-50):
    """Two-tone sky with a soft band between."""
    n = 6
    for k in range(n):
        t = k / (n - 1)
        c = mix(top, bottom, t)
        y0 = Y1 - (Y1 - Y0) * k / n
        y1 = Y1 - (Y1 - Y0) * (k + 1) / n
        g.fill(rect(X0, y1 - 0.05, X1, y0), c, layer=layer)

def mix(a, b, t):
    ca = [int(a[i:i + 2], 16) for i in (1, 3, 5)]
    cb = [int(b[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{int(x + (y - x) * t):02x}" for x, y in zip(ca, cb))

def pillar(g, x, y0, y1, w, col, shade, layer=0, seed=1):
    g.fill(rect(x - w / 2, y0, x + w / 2, y1), col, layer=layer)
    g.fill(rect(x + w * 0.1, y0, x + w / 2, y1), shade, layer=layer + 1)
    g.fill(rect(x - w * 0.7, y1 - 0.4, x + w * 0.7, y1), GOLD, layer=layer + 2)
    g.fill(rect(x - w * 0.65, y0, x + w * 0.65, y0 + 0.35), GOLD_D, layer=layer + 2)
    g.ink([(x - w / 2, y0), (x - w / 2, y1)], 0.04, seed=seed, layer=layer + 3)
    g.ink([(x + w / 2, y0), (x + w / 2, y1)], 0.04, seed=seed + 1, layer=layer + 3)

def lantern(g, x, y, s=1.0, layer=0, seed=1):
    l = g.sub(f"lan{seed}", layer=layer, pos=(x, y), scale=s)
    l.ink([(0, 0.6), (0, 2.5)], 0.03, seed=seed)
    l.fill(blob(0, 0, 0.55, 0.7, seed=seed), "#e8433f", layer=1)
    l.fill(blob(-0.12, 0.1, 0.2, 0.35, seed=seed + 1), "#ff9a6a", layer=2)
    l.fill(rect(-0.3, 0.6, 0.3, 0.75), GOLD, layer=2)
    l.fill(rect(-0.3, -0.75, 0.3, -0.6), GOLD, layer=2)
    for k in range(3):
        l.ink([(-0.1 + k * 0.1, -0.75), (-0.1 + k * 0.1, -1.3)], 0.025, seed=seed + k, color=GOLD_D, layer=2)
    l.ink(arc(0, 0, 0.55, 0.7, 0, 360, 16), 0.035, seed=seed, layer=3)
    return l

def palace_hall(g, seed=1, night=False):
    sky(g, "#4a1a2a", "#b8323c")
    wall = "#a8262f" if not night else "#5a1a35"
    g.fill(rect(X0, -4, X1, Y1), wall, layer=-40)
    # Receding pillars on both sides.
    for k in range(5):
        s = 1 - k * 0.17
        for side in (-1, 1):
            x = side * (4.6 - k * 0.85)
            pillar(g, x, -4 + k * 0.6, 9 - k * 1.3, 1.1 * s, "#c8303a", "#8e1d28", layer=-30 + k * -2, seed=seed + k * 3 + side)
    # Floor with gold seams.
    g.fill(rect(X0, Y0, X1, -4), "#5c1820", layer=-35)
    for k in range(8):
        y = -4.4 - k * k * 0.12
        g.ink([(X0, y), (X1, y)], 0.03, seed=seed + k, color=GOLD_D, layer=-34, taper=(0, 0))
    for k in range(-6, 7):
        g.ink([(k * 0.4, -4), (k * 2.0, Y0)], 0.025, seed=seed + 20 + k, color="#7a2028", layer=-34, taper=(0, 0))
    # Light shafts.
    for k in range(3):
        x = -2 + k * 2.2
        g.fill([[x, 9], [x + 0.8, 9], [x + 2.6, -8], [x + 1.2, -8]], "#e86a5a", layer=-29)

def soldier_sil(sg, col):
    sg.fill(smooth_poly([[-0.55, 0], [0.55, 0], [0.7, -2.6], [-0.7, -2.6]], 2), col)
    sg.fill(blob(0, 0.5, 0.42, 0.48, seed=2), col)
    sg.fill(smooth_poly([[-0.5, 0.55], [0, 1.05], [0.5, 0.55]], 2), "#2a2440", layer=1)
    sg.fill([[-0.06, 1.0], [0.06, 1.0], [0, 1.4]], RED, layer=1)
    sg.fill(rect(0.62, -2.4, 0.7, 2.4), "#4a3626", layer=1)
    sg.fill([[0.56, 2.4], [0.76, 2.4], [0.66, 2.9]], "#c9c9d6", layer=1)

PREFAB = None  # set by the generator: PREFAB(name, draw) -> name

def army(g, rows=5, seed=1, y0=-2.0, dusk=True):
    """Ranks of helmeted soldier silhouettes with spears (one prefab per rank colour)."""
    rng = random.Random(seed)
    for r in range(rows):
        s = 0.45 + r * 0.22
        y = y0 - r * 1.6
        col = mix("#3a2f55", "#1d1830", r / max(1, rows - 1))
        name = PREFAB("soldier_" + col[1:], lambda p, c=col: soldier_sil(p, c))
        n = int(12 / s)
        for k in range(n + 1):
            x = X0 + k * s * 1.25 + (0.3 * s if r % 2 else 0) + rng.uniform(-0.05, 0.05)
            g.out[f"{g.id}_s{r}_{k}"] = {"use": name, "parent": g.id, "layer": r * 3,
                                         "transform": {"position": [R(x), R(y), 0], "scale": [R(s), R(s), 1]}}

def throne_room(g, seed=3):
    sky(g, "#6a1424", "#c0303a")
    g.fill(rect(X0, -5, X1, Y1), "#b52a33", layer=-40)
    # Hanging curtains, gold trimmed.
    for side in (-1, 1):
        g.fill(smooth_poly([[side * 7.5, 12], [side * 3.2, 12], [side * 3.6, 6], [side * 4.5, 2], [side * 7.5, 0]], 3), "#7c1422", layer=-30)
        g.ink([(side * 3.2, 12), (side * 3.6, 6), (side * 4.5, 2)], 0.05, seed=seed + side, color=GOLD, layer=-29)
    # Throne back with a gold sun disc.
    g.fill(smooth_poly([[-3.4, -3], [-3.6, 4.5], [-2.2, 6.2], [0, 6.8], [2.2, 6.2], [3.6, 4.5], [3.4, -3]], 3), GOLD, layer=-25)
    g.fill(smooth_poly([[-2.8, -3], [-3.0, 4.0], [0, 6.0], [3.0, 4.0], [2.8, -3]], 3), "#d23a2c", layer=-24)
    g.circle(0, 3.4, 1.4, GOLD, layer=-23)
    g.circle(0, 3.4, 1.0, "#e0702a", layer=-22)
    for k in range(12):
        a = k * 30
        g.ink([(math.cos(math.radians(a)) * 1.5, 3.4 + math.sin(math.radians(a)) * 1.5), (math.cos(math.radians(a)) * 2.1, 3.4 + math.sin(math.radians(a)) * 2.1)], 0.06, seed=seed + k, color=GOLD, layer=-23)
    # Steps.
    for k in range(4):
        y = -5 - k * 0.9
        g.fill(rect(-4.5 - k * 0.8, y - 0.9, 4.5 + k * 0.8, y), mix("#8e1d28", "#4c1018", k / 3), layer=-20 + k)
        g.ink([(-4.5 - k * 0.8, y), (4.5 + k * 0.8, y)], 0.04, seed=seed + k, color=GOLD, layer=-19 + k)
    g.fill(rect(X0, Y0, X1, -8.6), "#3c0c14", layer=-21)

def dark_court(g, seed=5, warm=False):
    sky(g, "#14183a", "#2e3a7a" if not warm else "#7a2a3a")
    for k in range(5):
        x = -6 + k * 3
        g.fill(rect(x - 0.6, -2, x + 0.6, 10), "#1a1e44", layer=-30)
        g.fill([[x - 0.6, 10], [x + 0.6, 10], [x + 0.6, 3], [x, 2.4], [x - 0.6, 3]], RED if k % 2 else "#a8262f", layer=-29)
    g.fill(rect(X0, Y0, X1, -2), "#0f1230", layer=-28)

def sickroom(g, seed=7):
    sky(g, "#2c3474", "#5866b8")
    g.fill(rect(X0, -3, X1, Y1), "#3a4488", layer=-40)
    # Warm shaft from a window.
    g.fill([[2.0, 12], [5.0, 12], [1.5, -10], [-2.5, -10]], "#d4846e", layer=-35)
    # Bed with canopy posts and cream quilt.
    g.fill(rect(-5.5, -6.5, 5.5, -2.5), "#6b2a2a", layer=-20)
    g.fill(smooth_poly([[-5.2, -2.6], [5.2, -2.6], [5.4, -4.2], [-5.4, -4.2]], 2), CREAM, layer=-19)
    for k in range(6):
        g.ink([(-4.8 + k * 1.9, -2.8), (-4.6 + k * 1.9, -4.0)], 0.02, seed=seed + k, color="#c9b28a", layer=-18)
    for side in (-1, 1):
        g.fill(rect(side * 5.5 - 0.25, -6.5, side * 5.5 + 0.25, 8), "#4a1a1a", layer=-17)
    g.fill(rect(-5.75, 7.6, 5.75, 8.2), "#4a1a1a", layer=-17)
    g.fill(rect(X0, Y0, X1, -6.5), "#232a5c", layer=-21)

def hut(g, seed=9, night=True):
    """Bare wooden room: plank wall, moonlight shaft."""
    sky(g, "#1a2050", "#2e3a7a")
    for k in range(26):
        y = -12 + k * 0.95
        c = "#5a2a2c" if k % 2 else "#6a3030"
        g.fill(rect(X0, y, X1, y + 0.95), c, layer=-40)
        g.ink([(X0, y), (X1, y)], 0.03, seed=seed + k, color=INK, layer=-39, taper=(0, 0))
        for j in range(4):
            x = -6 + ((k * 37 + j * 53) % 120) / 10
            g.ink([(x, y + 0.3), (x + 0.5, y + 0.35)], 0.015, seed=seed + k * 5 + j, color="#3a1a1c", layer=-39)
    # Salmon light, cobalt shadow split by a hard diagonal.
    g.fill([[-7.5, 12.5], [1.5, 12.5], [-7.5, -3]], "#e07a6a", layer=-38)

def stick_bed(g, seed=11):
    for k in range(11):
        y = -5.2 - k * 0.12
        g.fill(rect(-4.5 + (k % 3) * 0.1, y - 0.12, 4.6 - (k % 2) * 0.2, y), "#7a5634" if k % 2 else "#94693e", layer=-10 + k % 2)
        g.ink([(-4.4, y - 0.06), (4.4, y - 0.05)], 0.018, seed=seed + k, color=INK, layer=-8)
    for side in (-1, 1):
        g.fill(rect(side * 4.2 - 0.15, -7.5, side * 4.2 + 0.15, -5.0), "#4a3020", layer=-11)

def river(g, seed=13):
    sky(g, "#b8d4f2", "#e8eefa")
    # Hills.
    g.fill(smooth_poly([[X0, 0], [-4, 2.5], [-1, 1.2], [2, 3.2], [5, 1.5], [X1, 2.2], [X1, -2], [X0, -2]], 4), "#9bb7d8", layer=-38)
    g.fill(smooth_poly([[X0, -1], [-3, 0.5], [1, -0.5], [4, 1.0], [X1, -0.2], [X1, -3], [X0, -3]], 4), "#7fa0c8", layer=-37)
    # Water in bands.
    for k in range(8):
        y = -3 - k * 1.2
        g.fill(rect(X0, y - 1.2, X1, y), mix("#6f93d8", "#3d5fb8", k / 7), layer=-36)
    # Willow on the left: trunk and hanging strands.
    g.fill(smooth_poly([[-6.5, -4], [-5.6, -4], [-5.4, 4], [-4.2, 9], [-5.0, 9.2], [-6.2, 4]], 3), "#4a3a2a", layer=-20)
    for k in range(16):
        x = -7 + k * 0.45
        top = 10 - abs(k - 7) * 0.25
        g.ink([(x, top), (x + 0.15, top - 3), (x + 0.05, top - 6.5)], 0.05, seed=seed + k, color="#5f9a5a" if k % 2 else "#7fb874", layer=-19)
    # Flat stones at the bank.
    for k in range(4):
        g.fill(blob(-1 + k * 1.9, -6.6 - (k % 2) * 0.4, 1.1, 0.35, seed=seed + k), "#8a8aa6", layer=-15)
        g.ink(arc(-1 + k * 1.9, -6.6 - (k % 2) * 0.4, 1.1, 0.35, 10, 170, 8), 0.025, seed=seed + k, layer=-14)

def underwater(g, seed=15):
    sky(g, "#5b7fd0", "#1d2f78")
    for k in range(5):
        x = -5 + k * 2.6
        g.fill([[x, 12.5], [x + 0.9, 12.5], [x + 3.5, -8], [x + 2.2, -8]], "#7d9be0", layer=-45)
    for k in range(9):
        g.fill(blob(-6.5 + k * 1.7, -9.5 - (k % 2) * 0.5, 1.2, 0.7, seed=seed + k), mix("#2c3878", "#3e4c98", (k % 3) / 2), layer=-40 + k % 2)
    for k in range(6):
        x = -6 + k * 2.5
        g.ink([(x, -9), (x + 0.4, -6.5), (x - 0.2, -4.5)], 0.08, seed=seed + k, color="#3b8a6a", layer=-41)

def fish_art(f):
    f.fill(smooth_poly([[-1.2, 0], [-0.4, 0.6], [0.6, 0.45], [1.1, 0], [0.6, -0.45], [-0.4, -0.55]], 4), "#b9c6ea")
    f.fill([[-1.1, 0], [-1.8, 0.55], [-1.6, 0], [-1.8, -0.55]], "#f08a5a", layer=1)
    f.fill([[-0.2, 0.5], [0.2, 0.95], [0.4, 0.45]], "#f08a5a", layer=1)
    f.fill(smooth_poly([[-0.4, -0.55], [0.6, -0.45], [1.1, 0], [0.6, -0.1], [-0.5, -0.2]], 3), "#ef8a52", layer=1)
    f.circle(0.65, 0.12, 0.26, "#ffd23a", layer=2)
    f.circle(0.68, 0.12, 0.1, INK, layer=3)
    f.ellipse(1.0, -0.12, 0.08, 0.12, "#4a0f14", layer=2)
    for k in range(6):
        f.ink(arc(-0.5 + k * 0.22, 0.05, 0.12, 0.15, 270, 450, 4), 0.015, seed=k, color="#6a76a8", layer=2)
    f.ink(smooth_poly([[-1.2, 0], [-0.4, 0.6], [0.6, 0.45], [1.1, 0], [0.6, -0.45], [-0.4, -0.55]], 3) + [[-1.2, 0]], 0.03, seed=9, layer=3)

def fish(g, x, y, s=1.0, seed=1, layer=0, dir=1):
    """A goggle-eyed fish (prefab), facing right (dir 1) or left (-1)."""
    def draw(p):
        p.mx = dir < 0
        fish_art(p)
    name = PREFAB(f"fish_{'l' if dir < 0 else 'r'}", draw)
    fid = f"{g.id}_fish{seed}"
    g.out[fid] = {"use": name, "parent": g.id, "layer": layer, "transform": {"position": [R(x), R(y), 0], "scale": [R(s), R(s), 1]}}
    class H: pass
    h = H(); h.id = fid
    return h

def training_hall(g, seed=17):
    sky(g, "#c8b8e8", "#e8dcf4")
    for k in range(6):
        x = -6.3 + k * 2.5
        g.fill(rect(x, -3, x + 2.3, 10), "#f2e8f6" if k % 2 else "#e6d6f0", layer=-40)
        for j in range(5):
            g.ink([(x, -3 + j * 2.6), (x + 2.3, -3 + j * 2.6)], 0.025, seed=seed + k * 5 + j, color="#8e7aa8", layer=-39, taper=(0, 0))
        g.ink([(x, -3), (x, 10)], 0.04, seed=seed + k, color="#6a4a3a", layer=-39, taper=(0, 0))
    g.fill([[0, 10], [3, 10], [5, -9], [0.5, -9]], "#fff4d8", layer=-38)
    g.fill(rect(X0, Y0, X1, -3), "#b98a5a", layer=-37)
    for k in range(10):
        g.ink([(X0, -3.5 - k * 0.9), (X1, -3.5 - k * 0.9)], 0.025, seed=seed + k, color="#8a5a3a", layer=-36, taper=(0, 0))

def rain_garden(g, seed=19):
    sky(g, "#121a44", "#2a3a80")
    g.circle(3.5, 7.5, 1.6, "#3a4a9a", layer=-45)
    g.circle(3.5, 7.5, 1.1, "#f2e6cf", layer=-44)
    for k in range(5):
        g.fill(blob(-6 + k * 3, -1.5, 2.2, 1.5, seed=seed + k), "#1a2a5a", layer=-40)
    g.fill(rect(X0, Y0, X1, -2), "#141c48", layer=-41)

def jar_hall(g, seed=21):
    sky(g, "#5a1a2a", "#a8303a")
    g.fill(rect(X0, -1.0, X1, Y1), "#b5323a", layer=-40)
    for k in range(4):
        pillar(g, -5.4 + k * 3.6, -1.0, 11, 0.8, "#c8303a", "#8e1d28", layer=-30, seed=seed + k)
    # Floor boards (cutaway) and jars beneath.
    g.fill(rect(X0, -1.6, X1, -1.0), "#8a5a34", layer=-25)
    g.ink([(X0, -1.0), (X1, -1.0)], 0.05, seed=seed, layer=-24, taper=(0, 0))
    g.ink([(X0, -1.6), (X1, -1.6)], 0.05, seed=seed + 1, layer=-24, taper=(0, 0))
    g.fill(rect(X0, Y0, X1, -1.6), "#2a1420", layer=-26)
    for r in range(2):
        for k in range(6):
            x = -6.2 + k * 2.5 + (1.25 if r else 0)
            y = -3.6 - r * 3.6
            jg = g.sub(f"jar{r}_{k}", layer=-23 + r, pos=(x, y))
            jg.fill(smooth_poly([[-0.5, 1.7], [0.5, 1.7], [0.6, 1.4], [1.15, 0.6], [1.2, -0.6], [0.8, -1.5], [-0.8, -1.5], [-1.2, -0.6], [-1.15, 0.6], [-0.6, 1.4]], 3), "#9a5a3a")
            jg.fill(smooth_poly([[0.2, 1.4], [0.6, 1.4], [1.15, 0.6], [1.2, -0.6], [0.8, -1.5], [0.3, -1.5], [0.7, -0.4]], 3), "#6a3a2a", layer=1)
            jg.fill(rect(-1.1, 0.2, 1.1, 0.4), GOLD_D, layer=2)
            jg.ink(smooth_poly([[-0.5, 1.7], [0.5, 1.7], [0.6, 1.4], [1.15, 0.6], [1.2, -0.6], [0.8, -1.5], [-0.8, -1.5], [-1.2, -0.6], [-1.15, 0.6], [-0.6, 1.4]], 3) + [[-0.5, 1.7]], 0.035, seed=seed + k, layer=3)

def city_gate(g, seed=23, fire=False):
    sky(g, "#e89a7a" if not fire else "#5a1a20", "#f6d6b8" if not fire else "#d8502a")
    if fire:
        for k in range(7):
            g.fill(blob(-6 + k * 2, 6 + (k % 2), 2.0, 1.4, seed=seed + k), "#3a2028", layer=-45)
    # Wall with crenellations and a gate tower.
    g.fill(rect(X0, -6, X1, 2.5), "#8a6a6a", layer=-30)
    for k in range(16):
        x = X0 + k * 1.0
        g.fill(rect(x, 2.5, x + 0.55, 3.1), "#8a6a6a", layer=-30)
    for row in range(8):
        y = -5.6 + row * 1.0
        for k in range(9):
            x = X0 + k * 1.8 + (0.9 if row % 2 else 0)
            g.ink([(x, y), (x + 1.6, y + 0.02)], 0.02, seed=seed + row * 9 + k, color="#5a3e40", layer=-29, taper=(0.1, 0.1))
    g.fill(rect(-3.2, -6, 3.2, 6.5), "#7a5656", layer=-28)
    g.fill(smooth_poly([[-4.2, 6.5], [4.2, 6.5], [3.4, 8.2], [-3.4, 8.2]], 2), "#3a2a30", layer=-27)
    g.fill([[-4.6, 8.0], [4.6, 8.0], [0, 9.6]], "#2a1e24", layer=-26)
    g.fill(rect(-3.0, 6.5, 3.0, 8.0), "#b83030", layer=-27)
    # Gate arch.
    g.fill(smooth_poly([[-1.8, -6], [-1.8, -0.5], [-1.2, 0.8], [0, 1.3], [1.2, 0.8], [1.8, -0.5], [1.8, -6]], 3), "#24141a" if not fire else "#ff9a3a", layer=-25)
    g.ink(smooth_poly([[-1.8, -6], [-1.8, -0.5], [-1.2, 0.8], [0, 1.3], [1.2, 0.8], [1.8, -0.5], [1.8, -6]], 3, closed=False), 0.06, seed=seed, layer=-24)
    # Flags.
    for side in (-1, 1):
        fl = g.sub(f"flag{side + 1}", layer=-26, pos=(side * 3.6, 8.2))
        fl.fill(rect(-0.05, 0, 0.05, 3), "#3a2a20")
        fl.fill([[0.05, 3], [1.6 * side if side > 0 else -1.6, 2.6], [0.05, 2.0]], RED, layer=1)
    g.fill(rect(X0, Y0, X1, -6), "#6a5050" if not fire else "#3a1a1a", layer=-31)

def flames(g, x, y, s=1.0, seed=1, layer=0):
    f = g.sub(f"fl{seed}", layer=layer, pos=(x, y), scale=s)
    f.fill(smooth_poly([[-1, 0], [-0.8, 1.2], [-0.3, 1.0], [0, 2.6], [0.4, 1.3], [0.8, 1.8], [1, 0]], 3), "#e8502a")
    f.fill(smooth_poly([[-0.6, 0], [-0.4, 0.9], [0, 1.7], [0.3, 0.9], [0.6, 0]], 3), "#ffb03a", layer=1)
    f.fill(smooth_poly([[-0.3, 0], [0, 0.9], [0.3, 0]], 3), "#fff0a0", layer=2)
    return f

def lake(g, seed=25, mist=True, night=False):
    sky(g, "#a8b8e8" if not night else "#2a3470", "#e8e0f0" if not night else "#6a5a9a")
    for k, (yy, c) in enumerate(((2.5, "#8a9ad0"), (1.2, "#6f80c0"), (0.2, "#5a6ab0"))):
        g.fill(smooth_poly([[X0, yy - 1], [-5, yy + 2.5 - k * 0.5], [-2, yy + 0.8], [1, yy + 3.2 - k], [4, yy + 1], [X1, yy + 2], [X1, yy - 2], [X0, yy - 2]], 4), c, layer=-40 + k)
    for k in range(9):
        y = -1 - k * 1.3
        g.fill(rect(X0, y - 1.3, X1, y), mix("#7d90d8", "#33489a", k / 8), layer=-36)
    if mist:
        for k in range(4):
            g.fill(blob(-4 + k * 3, -0.5 - k * 0.6, 3.5, 0.5, seed=seed + k, lump=0.08), "#eef0fa", layer=-33)

def boat(g, x, y, s=1.0, layer=0, seed=1):
    b = g.sub("boat", layer=layer, pos=(x, y), scale=s)
    b.fill(smooth_poly([[-3.5, 0.6], [3.8, 0.9], [3.0, -0.3], [-2.8, -0.4]], 3), "#6a4a30")
    b.fill(smooth_poly([[-3.2, 0.3], [3.4, 0.55], [2.9, -0.1], [-2.7, -0.2]], 3), "#4a3020", layer=1)
    b.ink([(-3.5, 0.6), (0, 0.85), (3.8, 0.9)], 0.05, seed=seed, layer=2)
    return b

def reeds(g, x0, x1, y, n=14, seed=1, layer=0, col="#2a3a5a"):
    rng = random.Random(seed)
    for k in range(n):
        x = x0 + (x1 - x0) * k / n
        h = rng.uniform(1.5, 3.5)
        g.ink([(x, y), (x + rng.uniform(-0.3, 0.3), y + h)], 0.07, seed=seed + k, color=col, layer=layer, taper=(0.0, 0.8))
