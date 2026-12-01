"""The cast: original caricatures drawn as flat fills plus ink."""
import math
from ink import blob, rect, smooth_poly, arc, xf, mirror, R
from build import INK, FINE, feature

# Locked palette.
SKIN, SKIN_D, SKIN_L = "#f08c8c", "#c8606e", "#ffb9ad"
LILAC = "#e4d6f2"
CREAM = "#f7e8c6"
COBALT, PERI = "#2e48b0", "#8fa4ea"
RED, GOLD, GOLD_D = "#d6303c", "#f2b63a", "#b8792a"
HAIR = "#1d1214"
WHITE_H = "#f1ece4"
JADE, JADE_D = "#a9d3a5", "#6f9e7a"
LIPS = "#c2283a"
BLUSH = "#ff8f8a"
SICK = "#b9c98a"

@feature
def eyes(g, ex, y, w, h, kind, iris=HAIR, lash=0.05, gap=None, tilt=0, seed=1, white=LILAC):
    """A pair of small hooded eyes. kind: open, blink, shock, joy, angry, sad, smug, dazed."""
    for side in (-1, 1):
        cx = side * ex
        if kind == "blink":
            g.ink([(cx - w, y), (cx, y - h * 0.35), (cx + w, y)], lash, seed=seed + side, layer=3)
            continue
        if kind == "joy":
            g.ink([(cx - w, y - h * 0.2), (cx, y + h * 0.5), (cx + w, y - h * 0.2)], lash, seed=seed + side, layer=3)
            continue
        hh = h * (1.6 if kind == "shock" else 1.0)
        ww = w * (1.15 if kind == "shock" else 1.0)
        g.ellipse(cx, y, ww, hh, white, layer=1)
        if kind == "shock":
            g.circle(cx, y, w * 0.13, iris, layer=2)
            g.ink(arc(cx, y, ww * 1.02, hh * 1.05, 20, 160, 10), lash * 0.7, seed=seed + side, layer=3)
        else:
            pr = min(w, h) * 0.75
            if kind == "dazed":
                g.circle(cx, y, pr, "#e8467a", layer=2)
                g.circle(cx, y, pr * 0.45, "#ffd0e0", layer=2)
            else:
                g.circle(cx + side * 0.0, y - h * 0.1, pr, iris, layer=2)
                g.circle(cx + w * 0.25, y + h * 0.15, pr * 0.25, "#ffffff", layer=2)
            # Heavy upper lid: covers the top of the eye.
            lid = 0.55 if kind in ("open", "dazed") else 0.75 if kind in ("smug", "sad") else 0.6
            if kind == "angry":
                top = [(cx - ww * 1.1, y + hh * (0.9 if side < 0 else 0.1)), (cx + ww * 1.1, y + hh * (0.1 if side < 0 else 0.9))]
                lidp = [[cx - ww * 1.2, y + hh * 1.3], [cx + ww * 1.2, y + hh * 1.3]] + [[R(top[1][0]), R(top[1][1] - hh * 0.6)], [R(top[0][0]), R(top[0][1] - hh * 0.6)]]
                g.fill([lidp[0], lidp[3], lidp[2], lidp[1]], g_skin(g), layer=2)
                g.ink([(top[0][0], top[0][1] - hh * 0.6), (top[1][0], top[1][1] - hh * 0.6)], lash, seed=seed + side, layer=3)
            else:
                cut = y + hh * (1 - 2 * lid) * -1
                ly = y + hh - 2 * hh * lid
                tilt_s = (-side if kind == "sad" else 0) * hh * 0.4
                lidp = [[cx - ww * 1.25, y + hh * 1.3], [cx + ww * 1.25, y + hh * 1.3], [cx + ww * 1.25, ly - tilt_s], [cx - ww * 1.25, ly + tilt_s]]
                g.fill(lidp, g_skin(g), layer=2)
                g.ink([(cx - ww * 1.05, ly + tilt_s + hh * 0.05), (cx, ly + hh * 0.12), (cx + ww * 1.05, ly - tilt_s + hh * 0.05)], lash, seed=seed + side, layer=3)
            g.ink(arc(cx, y, ww, hh, 200, 340, 8), lash * 0.35, seed=seed + 7 + side, color=FINE, layer=3)

CUR = {"skin": SKIN}
def g_skin(g):
    return CUR["skin"]

MOUTH = {}

@feature
def mouth(g, y, w, kind, seed=1, lips=None, teeth=True, beard=False):
    """Mouths: neutral, smile, grin, shock, angry, sad, disgust, smug, kiss, lick."""
    MOUTH["at"] = (y, w)
    lw = 0.03
    if kind == "neutral":
        g.ink([(-w, y), (0, y - 0.01), (w, y)], lw * 1.2, seed=seed, layer=3)
        if lips:
            g.fill(smooth_poly([[-w * 0.9, y], [0, y + w * 0.25], [w * 0.9, y], [0, y - w * 0.3]]), lips, layer=2)
    elif kind in ("smile", "smug"):
        k = 0.5 if kind == "smile" else 0.25
        pts = [(-w, y + w * k), (-w * 0.4, y - w * 0.15), (w * 0.4, y - w * 0.15), (w, y + w * k)]
        if kind == "smug":
            pts = [(-w * 0.8, y), (0, y - w * 0.12), (w, y + w * 0.35)]
        g.ink(pts, lw * 1.3, seed=seed, layer=3)
    elif kind in ("grin", "shock", "angry", "lick", "sad", "disgust"):
        if kind == "grin":
            P = [[-w, y + w * 0.2], [0, y + w * 0.05], [w, y + w * 0.2], [w * 0.6, y - w * 0.5], [0, y - w * 0.65], [-w * 0.6, y - w * 0.5]]
        elif kind == "shock":
            P = [[-w * 0.5, y], [0, y + w * 0.25], [w * 0.5, y], [w * 0.45, y - w * 0.9], [0, y - w * 1.1], [-w * 0.45, y - w * 0.9]]
        elif kind == "angry":
            P = [[-w, y - w * 0.05], [0, y + w * 0.1], [w, y - w * 0.05], [w * 0.8, y - w * 0.55], [0, y - w * 0.4], [-w * 0.8, y - w * 0.55]]
        elif kind == "sad":
            P = [[-w * 0.7, y - w * 0.3], [0, y + w * 0.05], [w * 0.7, y - w * 0.3], [0, y - w * 0.15]]
        elif kind == "disgust":
            P = [[-w, y - w * 0.2], [-w * 0.3, y + w * 0.15], [w * 0.4, y - w * 0.05], [w, y + w * 0.2], [w * 0.5, y - w * 0.35], [-w * 0.4, y - w * 0.45]]
        else:  # lick: open with tongue
            P = [[-w * 0.6, y], [0, y + w * 0.15], [w * 0.6, y], [w * 0.5, y - w * 0.6], [0, y - w * 0.7], [-w * 0.5, y - w * 0.6]]
        P = smooth_poly(P, 4)
        g.fill(P, "#4a0f14", layer=2)
        if teeth and kind in ("grin", "angry", "disgust"):
            top = max(p[1] for p in P)
            bot = min(p[1] for p in P)
            th = (top - bot) * 0.32
            g.fill([[-w * 0.85, top - 0.005], [w * 0.85, top - 0.005], [w * 0.7, top - th], [-w * 0.7, top - th]], "#fbf3e6", layer=3)
            if kind != "grin":
                g.fill([[-w * 0.7, bot + th * 0.9], [w * 0.7, bot + th * 0.9], [w * 0.5, bot + 0.01], [-w * 0.5, bot + 0.01]], "#fbf3e6", layer=3)
            for k in range(-3, 4):
                x = k * w * 0.22
                g.ink([(x, top - 0.005), (x, top - th)], 0.012, seed=seed + k, color=FINE, layer=4)
        if kind in ("shock", "lick", "grin"):
            g.ellipse(0, min(p[1] for p in P) + w * 0.18, w * 0.32, w * 0.16, "#d84a5e", layer=3)
        if kind == "lick":
            g.fill(smooth_poly([[-w * 0.25, y - w * 0.4], [w * 0.25, y - w * 0.4], [w * 0.28, y - w * 1.2], [0, y - w * 1.4], [-w * 0.28, y - w * 1.2]], 4), "#e0607a", layer=4)
        g.ink([(p[0], p[1]) for p in P] + [(P[0][0], P[0][1])], lw, seed=seed, layer=4, smooth=False, taper=(0.02, 0.02))
    elif kind == "kiss":
        g.fill(smooth_poly([[-w * 0.5, y], [0, y + w * 0.3], [w * 0.5, y], [0, y - w * 0.35]]), lips or LIPS, layer=2)

@feature
def brows(g, ex, y, w, kind, color=HAIR, thick=0.06, seed=1):
    for side in (-1, 1):
        cx = side * ex
        if kind == "angry":
            p = [(cx - side * w, y + 0.1), (cx + side * w * 0.2, y - 0.02), (cx + side * w, y - 0.1)]
            p = [(cx + side * w, y + 0.12), (cx, y + 0.02), (cx - side * w * 0.9, y - 0.12)]
        elif kind == "sad":
            p = [(cx + side * w, y - 0.08), (cx, y + 0.04), (cx - side * w * 0.9, y + 0.12)]
        elif kind == "shock":
            p = [(cx - w, y + 0.12), (cx, y + 0.22), (cx + w, y + 0.12)]
        elif kind == "smug":
            lift = 0.12 if side > 0 else 0.0
            p = [(cx - w, y + lift), (cx, y + 0.06 + lift), (cx + w, y + lift - 0.02)]
        else:
            p = [(cx - w, y), (cx, y + 0.06), (cx + w, y - 0.01)]
        g.ink(p, thick, seed=seed + side, color=color, layer=4, taper=(0.1, 0.5))

EXPR = ["neutral", "blink", "shock", "joy", "angry", "smug", "sad", "dazed", "disgust", "lick", "talk"]

def face_parts(kind):
    """(eyes, brows, mouth) for an expression."""
    return {
        "neutral": ("open", "neutral", "neutral"),
        "blink": ("blink", "neutral", "neutral"),
        "shock": ("shock", "shock", "shock"),
        "joy": ("joy", "neutral", "grin"),
        "angry": ("angry", "angry", "angry"),
        "smug": ("smug", "smug", "smug"),
        "sad": ("sad", "sad", "sad"),
        "dazed": ("dazed", "shock", "smile"),
        "disgust": ("angry", "angry", "disgust"),
        "lick": ("blink", "sad", "lick"),
        "talk": ("open", "neutral", "shock"),
    }[kind]

# ---------------------------------------------------------------- heads
# Each head is drawn around (0, 0) with the chin near y = -1 and the crown
# near y = +1 (before hats). Layers inside a head: 0 back hair, 1 face,
# 2-4 features, 5+ front hair and hats.

def head_girl(g, kind):
    CUR["skin"] = SKIN
    s = 11
    # Back hair: a long dark mass to the shoulders.
    g.fill(smooth_poly([[-1.0, 0.6], [-0.95, 1.15], [0, 1.38], [0.95, 1.15], [1.0, 0.6], [1.12, -0.6], [1.2, -1.7], [0.95, -2.3], [0.6, -1.5], [-0.6, -1.5], [-0.95, -2.3], [-1.2, -1.7], [-1.12, -0.6]], 4), HAIR, layer=-2)
    for side in (-1, 1):
        g.ink([(side * 1.0, 0.2), (side * 1.08, -1.0), (side * 1.0, -2.0)], 0.02, seed=s + side, color="#4a3a48", layer=-1)
    g.fill(blob(0, -0.05, 0.82, 1.0, seed=s, chin=0.45, lump=0.015), SKIN)
    g.ink(arc(0, -0.05, 0.84, 1.0, 190, 350, 14), 0.035, seed=s, layer=4)
    # Neck.
    g.fill(rect(-0.25, -1.6, 0.25, -0.8), SKIN_D, layer=-1)
    ek, bk, mk = face_parts(kind)
    eyes(g, 0.34, 0.0, 0.2, 0.12, ek, seed=s)
    brows(g, 0.34, 0.3, 0.18, bk, thick=0.035, seed=s)
    # Nose and blush.
    g.ink([(0.02, -0.1), (-0.04, -0.3), (0.04, -0.33)], 0.025, seed=s + 3, color=FINE, layer=3)
    g.ellipse(-0.5, -0.32, 0.17, 0.1, BLUSH, layer=1)
    g.ellipse(0.5, -0.32, 0.17, 0.1, BLUSH, layer=1)
    if mk in ("neutral",):
        mouth(g, -0.55, 0.14, "kiss", seed=s, lips=LIPS)
    elif mk == "smile":
        mouth(g, -0.55, 0.15, "kiss", seed=s, lips=LIPS)
        g.ink([(-0.16, -0.5), (0, -0.56), (0.16, -0.5)], 0.02, seed=s, layer=4)
    else:
        mouth(g, -0.55, 0.15, mk, seed=s)
    # Bangs: a straight fringe with a few points.
    fr = [[-0.95, 0.75], [-0.98, 1.1], [-0.6, 1.35], [0, 1.42], [0.6, 1.35], [0.98, 1.1], [0.95, 0.75]]
    for k in range(9, -1, -1):
        x = -0.92 + k * 0.205
        fr.append([R(x + 0.1), 0.62 + (0.04 if k % 2 else 0)])
        fr.append([R(x), 0.5 + (0.05 if k % 3 == 0 else 0)])
    g.fill(fr, HAIR, layer=5)
    g.ink([(-0.5, 1.25), (-0.2, 1.33), (0.2, 1.35)], 0.025, seed=s, color="#4a3a48", layer=6)
    # Gold hairpin and earrings.
    g.fill([[0.55, 1.2], [1.05, 1.5], [1.08, 1.44], [0.58, 1.12]], GOLD, layer=6)
    g.circle(1.1, 1.5, 0.07, RED, layer=7)
    for side in (-1, 1):
        g.fill(rect(side * 0.86 - 0.02, -0.55, side * 0.86 + 0.02, -0.15), GOLD, layer=6)
        g.circle(side * 0.86, -0.58, 0.05, GOLD, layer=6)

def head_king(g, kind):
    CUR["skin"] = SKIN
    s = 23
    # Long face with a pointed chin and hollow cheeks.
    face = smooth_poly([[-0.62, 0.8], [-0.66, 0.1], [-0.55, -0.6], [-0.25, -1.2], [0, -1.32], [0.25, -1.2], [0.55, -0.6], [0.66, 0.1], [0.62, 0.8], [0.3, 1.05], [-0.3, 1.05]], 4)
    g.fill(face, SKIN)
    g.ink([(-0.64, 0.4), (-0.6, -0.4), (-0.3, -1.1), (0, -1.3)], 0.035, seed=s, layer=4)
    g.ink([(0.64, 0.4), (0.6, -0.4), (0.3, -1.1), (0, -1.3)], 0.035, seed=s + 1, layer=4)
    # Ears.
    for side in (-1, 1):
        g.fill(blob(side * 0.7, 0.05, 0.12, 0.22, seed=s + side), SKIN, layer=-1)
        g.ink(arc(side * 0.7, 0.05, 0.12, 0.22, 90 - side * 90, 90 + side * 90, 6) if side < 0 else arc(0.7, 0.05, 0.12, 0.22, -90, 90, 6), 0.025, seed=s, layer=-1)
    g.fill(rect(-0.22, -1.9, 0.22, -1.0), SKIN_D, layer=-1)
    # Cheek shadows and nose.
    g.ellipse(-0.42, -0.35, 0.12, 0.09, "#f2a070", layer=1)
    g.ellipse(0.42, -0.35, 0.12, 0.09, "#f2a070", layer=1)
    g.ink([(0.0, 0.15), (-0.05, -0.35), (0.06, -0.42)], 0.03, seed=s + 2, layer=3)
    g.ink([(-0.32, -0.45), (-0.25, -0.75)], 0.018, seed=s + 3, color=FINE, layer=3)
    g.ink([(0.32, -0.45), (0.25, -0.75)], 0.018, seed=s + 4, color=FINE, layer=3)
    ek, bk, mk = face_parts(kind)
    eyes(g, 0.27, 0.15, 0.17, 0.07, ek, iris="#3b6fc4", seed=s)
    brows(g, 0.28, 0.36, 0.19, bk, thick=0.05, seed=s)
    # Forehead creases.
    for k, yy in enumerate((0.55, 0.65)):
        g.ink([(-0.18, yy), (0, yy + 0.02), (0.18, yy)], 0.015, seed=s + 10 + k, color=FINE, layer=3)
    mouth(g, -0.72, 0.2, mk if mk != "neutral" else "neutral", seed=s)
    # Thin drooping moustache and a goatee tuft.
    for side in (-1, 1):
        g.ink([(side * 0.05, -0.55), (side * 0.25, -0.6), (side * 0.38, -0.8)], 0.035, seed=s + side, layer=5, taper=(0.05, 0.9))
    g.fill([[-0.05, -1.05], [0.05, -1.05], [0.02, -1.45], [-0.02, -1.45]], HAIR, layer=5)
    # Hair cap, topknot and gold pin.
    g.fill(smooth_poly([[-0.66, 0.6], [-0.6, 1.0], [0, 1.18], [0.6, 1.0], [0.66, 0.6], [0.35, 0.92], [-0.35, 0.92]], 4), HAIR, layer=5)
    g.fill(blob(0, 1.35, 0.22, 0.22, seed=s), HAIR, layer=5)
    g.fill(rect(-0.85, 1.33, 0.85, 1.4), GOLD, layer=6)

def head_conqueror(g, kind, sick=False):
    CUR["skin"] = SICK if sick else SKIN
    sk = CUR["skin"]
    s = 37
    # Wide round head with heavy jowls and a double chin.
    g.fill(blob(0, -0.05, 1.12, 0.98, seed=s, chin=-0.08, lump=0.02), sk)
    g.fill(blob(0, -0.95, 0.75, 0.32, seed=s + 1), sk, layer=1)
    g.ink(arc(0, -0.95, 0.72, 0.3, 200, 340, 10), 0.03, seed=s, layer=4)
    g.ink(arc(0, -0.05, 1.14, 0.98, 185, 355, 16), 0.04, seed=s + 2, layer=4)
    for side in (-1, 1):
        g.ink([(side * 0.55, -0.3), (side * 0.7, -0.6), (side * 0.62, -0.85)], 0.025, seed=s + side, color=FINE, layer=3)
    g.fill(rect(-0.4, -1.7, 0.4, -1.0), sk, layer=-1)
    ek, bk, mk = face_parts(kind)
    g.ellipse(-0.62, -0.25, 0.2, 0.13, "#ff7a86" if kind == "dazed" else BLUSH, layer=1)
    g.ellipse(0.62, -0.25, 0.2, 0.13, "#ff7a86" if kind == "dazed" else BLUSH, layer=1)
    eyes(g, 0.32, 0.08, 0.15, 0.08, ek, seed=s)
    # Eye bags.
    for side in (-1, 1):
        g.ink(arc(side * 0.32, -0.02, 0.15, 0.06, 200, 340, 6), 0.018, seed=s + 4 + side, color=FINE, layer=3)
    brows(g, 0.33, 0.3, 0.2, bk, thick=0.06, seed=s)
    # Bulb nose.
    g.fill(blob(0, -0.22, 0.17, 0.14, seed=s + 5), "#ff8f7f", layer=2)
    g.ink(arc(0, -0.22, 0.17, 0.14, 200, 340, 8), 0.025, seed=s, layer=3)
    mouth(g, -0.58, 0.24, mk, seed=s)
    # Moustache: two curled wings.
    for side in (-1, 1):
        g.fill(smooth_poly([[side * 0.05, -0.38], [side * 0.45, -0.42], [side * 0.62, -0.32], [side * 0.5, -0.5], [side * 0.1, -0.48]], 3), HAIR, layer=5)
    # Crown: a black board-topped hat with bead curtains.
    g.fill(rect(-0.75, 0.6, 0.75, 1.55), "#22161a", layer=5)
    g.fill(rect(-0.8, 0.6, 0.8, 0.72), GOLD, layer=6)
    g.fill([[-1.35, 1.55], [1.35, 1.55], [1.45, 1.7], [-1.45, 1.7]], "#22161a", layer=6)
    g.fill(rect(-1.4, 1.6, 1.4, 1.64), GOLD, layer=7)
    for k in range(-6, 7):
        x = k * 0.21
        g.ink([(x, 1.55), (x, 0.95 - abs(k) * 0.02)], 0.012, seed=s + k, color=GOLD_D, layer=7, taper=(0, 0))
        for j in range(5):
            g.circle(x, 1.45 - j * 0.11, 0.035, "#66b06a" if (j + k) % 2 else GOLD, layer=8)
    # Hair at the temples.
    for side in (-1, 1):
        g.fill(smooth_poly([[side * 0.75, 0.7], [side * 1.05, 0.5], [side * 1.12, 0.1], [side * 0.92, 0.45]], 3), HAIR, layer=5)

def head_general(g, kind):
    CUR["skin"] = "#e9867c"
    sk = CUR["skin"]
    s = 51
    g.fill(blob(0, 0, 0.85, 1.05, seed=s, chin=0.2, lump=0.035), sk)
    g.ink(arc(0, 0, 0.87, 1.05, 160, 380, 18), 0.035, seed=s, layer=4)
    g.fill(rect(-0.3, -1.7, 0.3, -0.9), sk, layer=-1)
    # Wrinkles: forehead, crow's feet and nose-to-jowl folds.
    for k, yy in enumerate((0.5, 0.6, 0.7)):
        g.ink([(-0.3, yy), (0, yy + 0.03), (0.3, yy)], 0.016, seed=s + k, color=FINE, layer=3)
    for side in (-1, 1):
        g.ink([(side * 0.18, -0.15), (side * 0.38, -0.5), (side * 0.42, -0.75)], 0.022, seed=s + 5 + side, color=FINE, layer=3)
        for j in range(3):
            g.ink([(side * 0.55, 0.12 - j * 0.07), (side * 0.68, 0.1 - j * 0.1)], 0.012, seed=s + 9 + j, color=FINE, layer=3)
    ek, bk, mk = face_parts(kind)
    eyes(g, 0.3, 0.12, 0.16, 0.07, ek, iris="#2b2c5a", seed=s)
    for side in (-1, 1):
        g.ink(arc(side * 0.3, 0.02, 0.16, 0.06, 200, 340, 6), 0.016, seed=s + 2 + side, color=FINE, layer=3)
    # Bushy white brows (barbed).
    for side in (-1, 1):
        lift = {"angry": -0.08, "shock": 0.12, "sad": 0.05}.get(bk, 0)
        inner = {"angry": -0.1, "sad": 0.1}.get(bk, 0)
        g.fill([[side * 0.08, 0.32 + inner], [side * 0.55, 0.38 + lift], [side * 0.62, 0.28 + lift], [side * 0.5, 0.3 + lift], [side * 0.45, 0.22 + lift], [side * 0.3, 0.27], [side * 0.22, 0.2 + inner]], WHITE_H, layer=5)
    g.ink([(0.02, 0.1), (-0.06, -0.35), (0.08, -0.4)], 0.03, seed=s, layer=3)
    # Big white beard and moustache, mouth cut out of it.
    beard = [[-0.75, -0.2], [-0.5, -0.45], [0, -0.42], [0.5, -0.45], [0.75, -0.2], [0.8, -0.8], [0.55, -1.4], [0.35, -1.25], [0.2, -1.75], [0, -1.55], [-0.2, -1.8], [-0.35, -1.3], [-0.55, -1.45], [-0.8, -0.8]]
    g.fill(beard, WHITE_H, layer=4)
    for k in range(7):
        x = -0.5 + k * 0.17
        g.ink([(x, -0.75), (x * 0.9, -1.2)], 0.014, seed=s + 20 + k, color="#b7aea6", layer=5)
    m = {"neutral": "neutral", "shock": "shock", "angry": "angry", "sad": "sad", "grin": "grin"}.get(mk, mk)
    mouth(g, -0.62, 0.22, m, seed=s)
    for side in (-1, 1):
        g.fill(smooth_poly([[side * 0.03, -0.42], [side * 0.45, -0.5], [side * 0.6, -0.75], [side * 0.35, -0.6], [side * 0.05, -0.55]], 3), "#ddd6cf", layer=5)
    # Swept-back white hair and topknot.
    g.fill(smooth_poly([[-0.88, 0.2], [-0.85, 0.8], [-0.4, 1.12], [0.4, 1.12], [0.85, 0.8], [0.88, 0.2], [0.6, 0.75], [0, 0.88], [-0.6, 0.75]], 4), WHITE_H, layer=5)
    for k in range(6):
        x = -0.5 + k * 0.2
        g.ink([(x, 0.85), (x * 1.1, 1.08)], 0.014, seed=s + 30 + k, color="#a89f98", layer=6)
    g.fill(blob(0, 1.25, 0.2, 0.18, seed=s), WHITE_H, layer=6)
    g.fill(rect(-0.05, 1.05, 0.05, 1.5), "#6b4a2a", layer=7)

def head_trainer(g, kind):
    CUR["skin"] = SKIN
    s = 67
    g.fill(smooth_poly([[-0.62, 0.7], [-0.64, 0.0], [-0.5, -0.6], [-0.2, -1.05], [0, -1.12], [0.2, -1.05], [0.5, -0.6], [0.64, 0.0], [0.62, 0.7], [0, 1.05]], 4), SKIN)
    g.ink([(-0.63, 0.3), (-0.55, -0.5), (-0.2, -1.0), (0, -1.1)], 0.03, seed=s, layer=4)
    g.ink([(0.63, 0.3), (0.55, -0.5), (0.2, -1.0), (0, -1.1)], 0.03, seed=s + 1, layer=4)
    g.fill(rect(-0.2, -1.8, 0.2, -0.9), SKIN_D, layer=-1)
    ek, bk, mk = face_parts(kind)
    eyes(g, 0.27, 0.1, 0.16, 0.07, ek, seed=s)
    brows(g, 0.27, 0.3, 0.17, bk, thick=0.04, seed=s)
    g.ink([(0.0, 0.05), (-0.04, -0.3), (0.05, -0.34)], 0.025, seed=s, color=FINE, layer=3)
    if kind in ("joy", "dazed"):
        g.ellipse(-0.4, -0.3, 0.14, 0.08, BLUSH, layer=1)
        g.ellipse(0.4, -0.3, 0.14, 0.08, BLUSH, layer=1)
    mouth(g, -0.6, 0.16, mk if mk != "grin" else "smile", seed=s)
    # Long loose hair with a small topknot, strands framing the face.
    g.fill(smooth_poly([[-0.7, 0.5], [-0.68, 1.0], [0, 1.2], [0.68, 1.0], [0.7, 0.5], [0.85, -1.4], [0.6, -1.6], [0.55, -0.2], [0.3, 0.85], [-0.3, 0.85], [-0.55, -0.2], [-0.6, -1.6], [-0.85, -1.4]], 4), HAIR, layer=5)
    g.fill(blob(0, 1.3, 0.16, 0.16, seed=s), HAIR, layer=5)
    g.fill(rect(-0.03, 1.15, 0.03, 1.6), JADE_D, layer=6)

def head_soldier(g, kind):
    CUR["skin"] = "#e27f7a"
    s = 79
    g.fill(blob(0, 0, 0.7, 0.85, seed=s, chin=0.2), "#e27f7a")
    ek, bk, mk = face_parts(kind)
    eyes(g, 0.24, 0.05, 0.12, 0.05, ek, seed=s)
    brows(g, 0.24, 0.2, 0.14, "angry" if kind == "neutral" else bk, thick=0.04, seed=s)
    mouth(g, -0.45, 0.14, mk, seed=s)
    # Helmet with a crest.
    g.fill(smooth_poly([[-0.8, 0.2], [-0.75, 0.75], [0, 1.05], [0.75, 0.75], [0.8, 0.2], [0.55, 0.35], [-0.55, 0.35]], 4), "#3a3f63", layer=5)
    g.fill([[-0.08, 1.0], [0.08, 1.0], [0.0, 1.45]], RED, layer=6)

HEADS = {"girl": head_girl, "king": head_king, "conqueror": head_conqueror, "general": head_general, "trainer": head_trainer, "soldier": head_soldier}

# ---------------------------------------------------------------- bodies
ROBES = {
    "girl": ("#ef6f9a", "#c94a78", GOLD, CREAM),
    "king": ("#2c3a2e", "#1b241d", CREAM, JADE),
    "king_poor": ("#7c6a58", "#5a4a3c", "#cdbb9a", "#9c8a70"),
    "conqueror": (RED, "#a01f2c", GOLD, GOLD),
    "general": ("#2f3d6e", "#1f2a52", "#c8cde0", "#8f99c4"),
    "trainer": (JADE, JADE_D, CREAM, "#d9efd2"),
    "soldier": ("#3a3f63", "#262a45", "#8a8fb0", RED),
}

def hand(g, x, y, r, rot, shade=False, fist=False, point=False, seed=1):
    h = g.sub(f"hand{seed}", layer=2, pos=(x, y), rot=rot)
    col = SKIN_D if shade else SKIN
    if fist:
        h.fill(blob(0, 0, r, r * 0.85, seed=seed), col)
        for k in range(3):
            h.ink([(-r * 0.6 + k * r * 0.45, r * 0.2), (-r * 0.6 + k * r * 0.45, -r * 0.3)], 0.02, seed=seed + k, color=FINE, layer=1)
    else:
        h.fill(blob(0, 0, r * 0.75, r, seed=seed), col)
        if point:
            h.fill(rect(-r * 0.15, 0, r * 0.15, r * 2.1), col)
            h.ink([(-r * 0.16, r * 0.4), (-r * 0.16, r * 2.05), (r * 0.16, r * 2.05)], 0.02, seed=seed, layer=1, smooth=False)
        else:
            for k in range(4):
                x0 = -r * 0.5 + k * r * 0.33
                h.ink([(x0, r * 0.2), (x0, r * 0.95)], 0.018, seed=seed + k, color=FINE, layer=1)
    h.ink(arc(0, 0, r * 0.8, r, 200, 340, 8), 0.025, seed=seed, layer=1)
    return h

def body(g, who, pose="stand", seed=5, sleeve=1.0):
    """A robed torso from the neck (0, 0) down. Arms are sub-groups so poses rotate them."""
    base, dark, trim, inner = ROBES[who]
    wide = {"conqueror": 1.5, "general": 1.35, "girl": 1.05}.get(who, 1.15)
    g.fill(smooth_poly([[-0.5 * wide, 0.0], [0.5 * wide, 0.0], [1.15 * wide, -0.6], [1.35 * wide, -4.2], [-1.35 * wide, -4.2], [-1.15 * wide, -0.6]], 3), base)
    # Two-tone shadow on one side, a hard diagonal edge.
    g.fill([[0.2 * wide, -0.3], [1.15 * wide, -0.6], [1.35 * wide, -4.2], [0.6 * wide, -4.2]], dark, layer=1)
    # Crossed collar.
    g.fill([[-0.45 * wide, 0.0], [-0.15, 0.0], [0.45 * wide, -1.5], [0.2 * wide, -1.6]], trim, layer=2)
    g.fill([[0.45 * wide, 0.0], [0.15, 0.0], [-0.1 * wide, -1.0], [-0.3 * wide, -0.85]], trim, layer=2)
    g.fill([[-0.15, 0.0], [0.15, 0.0], [0.0, -0.55]], inner, layer=1)
    g.fill(rect(-1.3 * wide, -2.0, 1.3 * wide, -2.3), trim, layer=2)
    g.ink([(-1.12 * wide, -0.6), (-1.3 * wide, -2.5), (-1.35 * wide, -4.1)], 0.04, seed=seed, layer=3)
    g.ink([(1.12 * wide, -0.6), (1.3 * wide, -2.5), (1.35 * wide, -4.1)], 0.04, seed=seed + 1, layer=3)
    # Pattern: little medallions / scales.
    if who in ("girl", "conqueror"):
        for k in range(10):
            x = -1.0 * wide + (k % 5) * 0.5 * wide
            y = -2.8 - (k // 5) * 0.7
            g.circle(x, y, 0.13, trim, layer=2)
            g.circle(x, y, 0.06, dark if who == "girl" else "#7c1520", layer=3)
    if who in ("general", "soldier"):
        for row in range(5):
            for k in range(6):
                x = -1.1 * wide + k * 0.42 * wide + (0.2 if row % 2 else 0)
                g.ink(arc(x, -0.9 - row * 0.32, 0.18, 0.1, 190, 350, 5), 0.02, seed=seed + row * 7 + k, color=trim, layer=2)

POSES = {"stand": (8, -8), "point": (-100, -8), "fist": (-150, -8), "hold": (40, -40), "cover": (150, -150),
         "bow": (35, -35), "row": (60, 20), "shrug": (-60, 60), "wave": (-130, -8), "kneel": (40, -40), "offer": (70, -10)}
FRONT = ("cover", "hold", "bow", "offer")

def shoulder(who):
    wide = {"conqueror": 1.5, "general": 1.35, "girl": 1.05}.get(who, 1.15)
    return 1.05 * wide

def arm(g, who, side, hand_kind="open", seed=5, sleeve=1.0):
    """A rigged sleeve and hand hanging from the shoulder (0, 0).

    Bones: `sh` (shoulder) -> `el` (elbow) -> `wr` (wrist). The sleeve is a
    wide brush line skinned to them so it bends smoothly at the elbow; the
    cuff and hand ride the wrist bone.
    """
    from build import G
    base, dark, trim, inner = ROBES[who]
    L = 2.2 * sleeve
    out = g.out
    out["sh"] = {}
    out["el"] = {"parent": "sh", "transform": {"position": [0, R(-L * 0.5), 0]}}
    out["wr"] = {"parent": "el", "transform": {"position": [0, R(-L * 0.5), 0]}}
    bones = {"bones": ["sh", "el", "wr"]}
    axis = [[0, 0.2], [0, R(-L * 0.25)], [0, R(-L * 0.5)], [0, R(-L * 0.75)], [0, R(-L - 0.1)]]
    def limb(tag, pts, w, color, layer, mat, **brush):
        shape = {"line": pts, "stroke": R(w), "smooth": True, **brush}
        node = {"color": color, "mesh": {"geometry": {"shape": shape}, "material": mat, "skin": bones}}
        if layer:
            node["layer"] = layer
        out[tag] = node
    limb("sleeve", axis, 0.82, base, 0, "wash1x1", pressure=[0.78, 0.95, 1.1])
    limb("shade", [[R(x + 0.2), y] for x, y in axis], 0.36, dark, 1, "wash1x1", pressure=[0.6, 1.0, 1.15])
    for k, dx in enumerate((-0.37, 0.37)):
        limb(f"edge{k}", [[R(x + dx * (1 + 0.15 * i / 4)), y] for i, (x, y) in enumerate(axis)], 0.035, INK, 3, "ink",
             taper=[0.05, 0.1], wobble=0.25, seed=seed + side + 3 * k)
    w = G(out, "wrg", parent="wr", layer=2)
    w.fill(rect(-0.47, -0.2, 0.47, 0.1), trim)
    hand(w, 0.0, -0.45, 0.28, 180, shade=side > 0, fist=hand_kind == "fist", point=hand_kind == "point", seed=seed + 10 + side)

def character(g, who, expr="neutral", pose="stand", robe=None, sick=False, head_scale=1.0):
    """Body plus head; returns the head group (for tilts)."""
    b = g.sub("body", layer=0)
    body(b, robe or who, pose)
    hd = g.sub("head", layer=20, pos=(0, 1.25 * head_scale), scale=head_scale)
    if who == "conqueror":
        head_conqueror(hd, expr, sick=sick)
    else:
        HEADS[who](hd, expr)
    return hd


def talk_mouth(g, y, w, lips=None):
    """A speaking mouth: one dark shape whose `morph` outlines run shut,
    open "ah", round "oh" and wide "ee". Animate the node's `morph`."""
    def ring(top, bot, half, k=12):
        pts = []
        for i in range(k):
            a = i / k * 2 * math.pi
            c, sn = math.cos(a), math.sin(a)
            yy = top * sn if sn > 0 else bot * sn
            pts.append([R(half * c), R(y + yy)])
        return pts
    shut = ring(0.012, 0.012, w)
    ah = ring(w * 0.18, w * 0.75, w * 0.8)
    oh = ring(w * 0.3, w * 0.55, w * 0.45)
    ee = ring(w * 0.12, w * 0.35, w * 1.05)
    g.out[g._id("talk")] = {"parent": g.id, "layer": 6, "color": "#4a0f14",
                            "mesh": {"geometry": {"shape": {"polygon": shut, "smooth": True, "morph": [ah, oh, ee]}}, "material": "wash1x1"}}
    return f"{g.id}_talk{g.n}"

def legs(g, who, seed=7):
    """Two rigged legs under the robe hem: `hip{k}` -> `knee{k}` -> `ankle{k}`."""
    from build import G
    wide = {"conqueror": 1.5, "general": 1.35, "girl": 1.05}.get(who, 1.15)
    out = g.out
    for k, side in enumerate((-1, 1)):
        hip, knee, ankle = f"hip{k}", f"knee{k}", f"ankle{k}"
        out[hip] = {"transform": {"position": [R(side * 0.45 * wide), -3.7, 0]}}
        out[knee] = {"parent": hip, "transform": {"position": [0, -0.8, 0]}}
        out[ankle] = {"parent": knee, "transform": {"position": [0, -0.8, 0]}}
        x = side * 0.45 * wide
        out[f"leg{k}"] = {"layer": -2, "color": "#2a1d1a",
                          "mesh": {"geometry": {"shape": {"line": [[R(x), -3.6], [R(x), -4.5], [R(x), -5.35]], "stroke": 0.36, "smooth": True,
                                                          "pressure": [1.1, 0.9]}},
                                   "material": "wash1x1", "skin": {"bones": [hip, knee, ankle]}}}
        f = G(out, f"foot{k}", parent=ankle, layer=-1)
        f.fill(blob(side * 0.12, -0.08, 0.34, 0.16, seed=seed + k), "#1d1214")
