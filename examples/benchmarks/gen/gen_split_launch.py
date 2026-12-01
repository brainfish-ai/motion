#!/usr/bin/env python3
"""Generate examples/benchmarks/split-launch.json: a 10.7 s flat 2D launch
video for an invented split-payments app, "halve" (Motion SDK 2D features:
gradients, vector shapes, layers, dynamic text, clips, shot transitions).
Beats follow a viral AI-generated Opus 5.5 launch video; brand, copy and art are original.
"""
import json, math, sys

BLUE = "#1a8cff"; NAVY = "#0b2545"; WHITE = "#ffffff"; LIME = "#b9f46c"
YELLOW = "#fff200"; PALE = "#fffbe0"; ORANGE = "#ff7a1a"; RED = "#ff3b47"
DUR = 10.7

nodes, tracks, materials, textures = {}, {}, {}, {}

def mat(name, color, **kw):
    materials[name] = {"color": color, "unlit": True, **kw}
    return name

def grad(name, src):
    textures[name] = {"src": src}
    materials[name] = {"color": WHITE, "unlit": True, "map": {"texture": name}}
    return name

for n, c in [("blue", BLUE), ("navy", NAVY), ("white", WHITE), ("lime", LIME), ("yellow", YELLOW),
             ("pale", PALE), ("orange", ORANGE), ("red", RED), ("grey", "#d5dbe3"), ("ink", "#111111"),
             ("black", "#000000"), ("pink", "#ff6fb5"), ("teal", "#3fd6c6"), ("green", "#46c96b"),
             ("gold", "#ffc83d"), ("sky_bar", "#7fd3ff"), ("soft", "#eef5ff")]:
    mat(n, c)
mat("cloud", WHITE, opacity=0.96)
grad("shard", "linear-gradient(180deg, #0a7cff, #2b9bff 45%, #ffffff00)")
grad("shard2", "linear-gradient(0deg, #0a7cff, #4aa8ff 50%, #ffffff00)")
grad("sky", "linear-gradient(180deg, #1f86d6, #5fb6ef 55%, #cfe9fb)")
grad("photo_a", "linear-gradient(135deg, #f6c28b, #d9785a 55%, #6b3b2a)")
grad("photo_b", "linear-gradient(160deg, #9ad1f5, #5a8fb8 50%, #2f3e52)")
grad("photo_c", "linear-gradient(120deg, #d6e6c3, #8fb37a 50%, #3f5a35)")
grad("photo_d", "linear-gradient(200deg, #f4e1c1, #c9a37a 50%, #6e5642)")
grad("screen", "linear-gradient(180deg, #2f9bff, #1a6fe0)")
grad("glow", "radial-gradient(#ffffffcc, #ffffff00 70%)")

def kf(target, prop, keys, easing="linear"):
    name = f"{target}_{prop}_{len(tracks)}"
    tracks[name] = {"target": target, "property": prop,
                    "keyframes": [dict(t=round(t, 4), value=v, easing=(e if e else easing)) for t, v, *rest in keys
                                  for e in [rest[0] if rest else None]]}

def show(target, a, b):
    """Visible only in [a, b)."""
    keys = []
    if a > 0:
        keys += [(0, 0.0), (a - 0.001, 0.0)]
    keys += [(a, 1.0)]
    if b < DUR:
        keys += [(b - 0.001, 1.0), (b, 0.0)]
    kf(target, "opacity", keys)

def node(nid, parent=None, pos=(0, 0), layer=0, rot=0, scale=1, **kw):
    n = {"transform": {"position": [pos[0], pos[1], 0]}}
    if rot:
        n["transform"]["rotation"] = [0, 0, rot]
    if scale != 1:
        s = scale if isinstance(scale, (list, tuple)) else [scale, scale, 1]
        n["transform"]["scale"] = list(s)
    if parent:
        n["parent"] = parent
    if layer:
        n["layer"] = layer
    n.update(kw)
    nodes[nid] = n
    return nid

def shape(nid, geo, material, **kw):
    return node(nid, mesh={"geometry": {"shape": geo}, "material": material,
                           "cast_shadows": False, "receive_shadows": False}, **kw)

def text(nid, content, size, material, font="space_grotesk", align="center", **kw):
    t = {"content": content, "size": size, "font": font, "material": material, "align": align}
    for k in ("dynamic", "animate_in", "letter_spacing"):
        if k in kw:
            t[k] = kw.pop(k)
    return node(nid, text=t, **kw)

def pop(target, t0, d=0.35, to=1.0, frm=0.0):
    kf(target, "scale", [(0, [frm, frm, 1]), (t0, [frm, frm, 1], "ease_out_back"), (t0 + d, [to, to, 1])])

def move(target, keys, easing="ease_out_cubic"):
    kf(target, "position", [(t, [x, y, z]) for t, (x, y, z) in keys], easing)

def bg(nid, material, a, b, layer=-20):
    shape(nid, {"rect": [24, 14]}, material, layer=layer)
    show(nid, a, b)

# ---------------------------------------------------------------- B1-B2: "splitting" + shards
node("b1", layer=0); show("b1", 0, 2.62)
node("shards", "b1", layer=1)
kf("shards", "rotation", [(0, [0, 0, -35]), (1.6, [0, 0, 140], "ease_in_out_cubic"), (2.6, [0, 0, 175])])
kf("shards", "scale", [(0, [1.25, 1.25, 1]), (0.25, [0.55, 0.55, 1], "ease_in_cubic"), (1.2, [0.7, 0.7, 1], "ease_in_expo"),
                        (1.7, [3.4, 3.4, 1]), (2.6, [3.8, 3.8, 1])], "ease_out_cubic")
for i, (a, m) in enumerate([(0, "shard"), (62, "shard2"), (118, "shard"), (200, "shard2"), (290, "shard")]):
    shape(f"shard{i}", {"polygon": [[-0.55, -4.2], [0.55, -4.2], [0.25, 4.0], [-0.3, 4.3]]}, m,
          parent="shards", rot=a, layer=i % 3)
    kf(f"shard{i}", "position", [(0, [0.4 * math.cos(a), 0.4 * math.sin(a), 0]),
                                  (1.6, [0, 0, 0], "ease_in_out_sine")])
bg("blue1", "blue", 1.72, 2.62, layer=-5)
node("word", "b1", layer=6)
kf("word", "scale", [(0, [1, 1, 1]), (0.45, [1, 1, 1], "ease_in_cubic"), (1.62, [2.6, 2.6, 1]), (1.85, [3.3, 3.3, 1])])
show("word", 0, 1.85)
text("split", "split", 0.95, "navy", parent="word", pos=(0, 0), align="right")
text("ting", "ting", 0.95, "navy", parent="word", pos=(0, 0), align="left")
move("split", [(0, (-6.5, -0.3, 0)), (0.42, (-0.06, -0.3, 0)), (1.2, (-0.03, -0.3, 0))], "ease_out_expo")
move("ting", [(0, (6.5, -0.3, 0)), (0.42, (0.1, -0.3, 0)), (1.2, (0.03, -0.3, 0))], "ease_out_expo")
text("never", "was never this easy", 0.5, "white", parent="b1", pos=(0, -0.15), layer=8,
     dynamic={"scramble": {"start": 1.78, "duration": 0.45, "charset": "abcdefghijklmnopqrstuvwxyz#%"}})
show("never", 1.78, 2.62)
for i, (x, y, c, al) in enumerate([(-9.0, 4.6, "$347$347", "left"), (9.0, -1.0, "%788%788", "right"),
                                   (-9.0, 3.4, "(81(81", "left"), (9.0, -4.6, "0110 0110", "right")]):
    text(f"tick{i}", c, 0.42, "white", font="jetbrains_mono", parent="b1", pos=(x, y), layer=8, align=al,
         dynamic={"scramble": {"start": 1.75, "duration": 0.0, "glitch": 0.6, "rate": 18,
                               "charset": "0123456789$%()"}})
    show(f"tick{i}", 1.75 + 0.05 * i, 2.62)
for i, (x, y) in enumerate([(-7.2, 2.9), (4.1, -1.6), (-3.3, -2.9), (6.8, 3.7), (2.2, 2.4)]):
    shape(f"px{i}", {"rect": [0.18, 0.18]}, "white", parent="b1", pos=(x, y), layer=9)
    show(f"px{i}", 1.8 + 0.09 * i, 2.1 + 0.11 * i)

# ---------------------------------------------------------------- B3-B4: $347
node("b3", layer=0); show("b3", 2.62, 4.42)
text("price", "$347", 4.6, "blue", parent="b3", pos=(0, -2.3), layer=4,
     dynamic={"counter": {"from": 0, "to": 347, "start": 2.62, "duration": 0.35, "prefix": "$",
                          "easing": "ease_out_expo"}})
show("price", 2.62, 3.0)
kf("price", "position", [(2.62, [1.2, -2.3, 0]), (3.0, [-0.4, -2.3, 0])], "ease_out_cubic")
bg("yel", "yellow", 3.0, 3.22, layer=-4)
bg("paleb", "pale", 3.22, 3.62, layer=-4)
for i, ch in enumerate("$347"):
    x0, x1 = (i - 1.5) * 2.6, (i - 1.5) * 3.5
    text(f"dig{i}", ch, 2.0, "blue", parent="b3", pos=(x1, -1.0), layer=4)
    move(f"dig{i}", [(3.0, (x0, -1.0, 0)), (3.3, (x1, -1.0, 0)), (4.42, (x1 * 1.05, -1.0, 0))], "ease_out_expo")
    show(f"dig{i}", 3.0, 4.42)
chips = [(-3.5, 1.45, 3.75), (1.8, 1.45, 3.82), (-1.7, -1.9, 3.9), (3.6, -1.9, 3.98), (-5.4, -1.9, 4.05)]
for i, (x, y, t0) in enumerate(chips):
    c = node(f"chip{i}", "b3", pos=(x, y), layer=10, scale=1.5)
    shape(f"chipbg{i}", {"rect": [1.75, 0.5], "radius": 0.25}, "lime", parent=c)
    shape(f"chipav{i}", {"circle": 0.18}, ["pink", "teal", "gold", "orange", "green"][i], parent=c,
          pos=(-0.6, 0), layer=1)
    text(f"chipt{i}", "$87.00", 0.2, "navy", font="inter_bold", parent=c, pos=(0.15, -0.1), layer=1)
    pop(c, t0, 0.3, 1.5)
shape("cursor", {"polygon": [[0, 0], [0, -0.75], [0.2, -0.56], [0.36, -0.88], [0.48, -0.82], [0.32, -0.5], [0.58, -0.5]]},
      "ink", parent="b3", layer=14)
shape("cursor_in", {"polygon": [[0.06, -0.12], [0.06, -0.6], [0.21, -0.45], [0.37, -0.76], [0.41, -0.74], [0.26, -0.43], [0.45, -0.43]]},
      "white", parent="cursor", layer=1)
move("cursor", [(3.6, (7.5, -4.5, 0)), (4.05, (4.0, -1.75, 0)), (4.42, (3.9, -1.7, 0))], "ease_out_cubic")
kf("cursor", "scale", [(0, [1.4, 1.4, 1]), (4.08, [1.4, 1.4, 1]), (4.14, [1.1, 1.1, 1]), (4.22, [1.4, 1.4, 1])])
show("cursor", 3.6, 4.42)
shape("ring", {"circle": 0.45, "stroke": 0.06}, "lime", parent="b3", pos=(4.0, -1.75), layer=13)
kf("ring", "scale", [(4.1, [0.2, 0.2, 1]), (4.42, [1.6, 1.6, 1])], "ease_out_cubic")
show("ring", 4.1, 4.42)

# ---------------------------------------------------------------- B5: sky, cards, "skip the math"
node("b5", layer=0); show("b5", 4.42, 5.82)
bg("skybg", "sky", 4.42, 5.82, layer=-6)
for i, (x, y, r) in enumerate([(-8, -4.6, 2.2), (-5.2, -5.0, 1.8), (-2.3, -5.3, 2.0), (1.0, -5.0, 2.3), (4.4, -4.9, 1.9),
                               (7.6, -4.6, 2.3), (-6.5, 4.9, 1.6), (6.9, 5.1, 1.7), (9.6, 3.8, 1.2)]):
    shape(f"cloud{i}", {"circle": r}, "cloud", parent="b5", pos=(x, y), layer=1)
    move(f"cloud{i}", [(4.42, (x, y, 0)), (5.82, (x + (0.5 if i % 2 else -0.4), y, 0))], "linear")
cards = [("photo_a", -4.4, 1.3, 2.4, 1.7, -6), ("photo_b", 4.2, -0.6, 2.2, 1.6, 5), ("photo_c", -3.6, -1.6, 1.8, 1.3, 4),
         ("photo_d", 5.0, 2.2, 1.6, 1.2, -4)]
for i, (m, x, y, w, h, rot) in enumerate(cards):
    c = node(f"card{i}", "b5", pos=(x, y), rot=rot, layer=4, clip={"rect": [w, h], "radius": 0.14})
    shape(f"cardimg{i}", {"rect": [w * 1.3, h * 1.3]}, m, parent=c)
    shape(f"cardsun{i}", {"circle": 0.35}, "glow", parent=c, pos=(w * 0.3, h * 0.25), layer=1)
    move(f"cardsun{i}", [(4.42, (w * 0.3, h * 0.25, 0)), (5.82, (-w * 0.2, h * 0.1, 0))], "linear")
    shape(f"cardedge{i}", {"rect": [w, h], "radius": 0.14, "stroke": 0.07}, "white", parent=c, layer=2)
    pop(c, 4.45 + 0.08 * i, 0.4)
phone = node("phone", "b5", pos=(-0.2, 0.6), rot=-8, layer=6)
shape("phonebody", {"rect": [1.35, 2.5], "radius": 0.2}, "white", parent=phone)
shape("phonescreen", {"rect": [1.15, 2.2], "radius": 0.12}, "screen", parent=phone, layer=1)
shape("phonebar", {"rect": [0.8, 0.12], "radius": 0.06}, "white", parent=phone, pos=(0, 0.4), layer=2)
shape("phonebtn", {"rect": [0.8, 0.28], "radius": 0.14}, "lime", parent=phone, pos=(0, -0.6), layer=2)
kf(phone, "position", [(4.42, [-0.2, -6, 0]), (4.8, [-0.2, 0.6, 0], "ease_out_back"), (5.82, [-0.1, 0.8, 0])], "ease_out_back")
for i, w in enumerate(["skip", "the"]):
    text(f"skip{i}", w, 0.8, "navy", parent="b5", pos=(1.3, 0.9 - 1.05 * i), layer=8, align="left",
         animate_in={"preset": "fade_up", "start": 4.5 + 0.08 * i, "stagger": 0.03})
text("skipw", "math", 0.8, "navy", parent="b5", pos=(1.3, -1.2), layer=8, align="left",
     animate_in={"preset": "fade_up", "start": 4.66, "stagger": 0.03},
     dynamic={"swap": {"words": ["math", "hassle"], "start": 4.42, "every": 0.68}})
for i, (s, x, y) in enumerate([("4 people", -7.6, 2.9), ("$347.00 split", 6.6, -2.6), ("paid", -6.2, -0.4)]):
    text(f"tag{i}", s, 0.16, "white", font="inter_bold", parent="b5", pos=(x, y), layer=9)
    show(f"tag{i}", 4.6 + 0.1 * i, 5.82)

# ---------------------------------------------------------------- logo + B6
def logo(prefix, parent, pos, size, layer):
    g = node(prefix, parent, pos=pos, layer=layer, scale=size)
    shape(prefix + "_bg", {"rect": [1, 1], "radius": 0.28}, "blue", parent=g)
    shape(prefix + "_l", {"polygon": [[-0.06, -0.3], [-0.06, 0.3], [-0.3, 0.0]], "radius": 0.04}, "white", parent=g, layer=1)
    shape(prefix + "_ll", {"bezier": [[-0.06, 0.3], [-0.22, 0.3], [-0.32, 0.16], [-0.32, 0.0], [-0.32, -0.16], [-0.22, -0.3], [-0.06, -0.3]]},
          "white", parent=g, layer=1)
    shape(prefix + "_r", {"bezier": [[0.06, -0.3], [0.22, -0.3], [0.32, -0.16], [0.32, 0.0], [0.32, 0.16], [0.22, 0.3], [0.06, 0.3]]},
          "white", parent=g, layer=1)
    return g

node("b6", layer=0); show("b6", 5.82, 6.32)
logo("logo1", "b6", (0, 0), 0.9, 4)
kf("logo1", "scale", [(5.82, [0.5, 0.5, 1]), (6.05, [0.9, 0.9, 1], "ease_out_back"), (6.32, [0.95, 0.95, 1])], "ease_out_back")

# ---------------------------------------------------------------- B7: pill grid
node("b7", layer=0, scale=1.9); show("b7", 6.32, 6.92)
labels = ["$ € £ ¥", ">", "$ € £ ¥", "fast", "$ € £ ¥", ">", "simple", "$ € £ ¥", "secure", ">"]
for r in range(7):
    y = 3.9 - r * 1.3
    row = node(f"row{r}", "b7", pos=(0, y), layer=2)
    d = 1 if r % 2 else -1
    move(row, [(6.32, (-1.5 * d, y, 0)), (6.92, (1.5 * d, y, 0))], "linear")
    x = -12.0 + (r % 3) * 0.6
    k = 0
    while x < 12.5:
        lab = labels[(r * 3 + k) % len(labels)]
        if lab in ("fast", "simple", "secure") and r not in (2, 3, 4):
            lab = "$ € £ ¥"
        w = 0.9 if lab == ">" else (2.4 if lab in ("fast", "simple", "secure") else 2.0)
        p = node(f"pill{r}_{k}", row, pos=(x + w / 2, 0), layer=1)
        shape(f"pillbg{r}_{k}", {"rect": [w, 0.95], "radius": 0.475}, "blue", parent=p)
        text(f"pillt{r}_{k}", lab, 0.3 if lab in ("fast", "simple", "secure") else 0.22, "white",
             font="inter_bold", parent=p, pos=(0, -0.13), layer=1)
        x += w + 0.22
        k += 1

# ---------------------------------------------------------------- B8: photo strips
node("b8", layer=0); show("b8", 6.92, 7.42)
bg("b8bg", "blue", 6.92, 7.42, layer=-6)
for i, (m, y) in enumerate([("photo_b", 2.7), ("photo_d", -0.2), ("photo_a", -3.1)]):
    strip = node(f"strip{i}", "b8", pos=(0, y), layer=2, clip={"rect": [17.5, 2.6], "radius": 0.2})
    shape(f"stripimg{i}", {"rect": [24, 3.2]}, m, parent=strip)
    for j in range(5):
        shape(f"win{i}_{j}", {"rect": [1.0, 1.4], "radius": 0.08}, "soft", parent=strip, pos=(-8 + j * 4 + i, 0.1), layer=1)
    d = -1 if i % 2 else 1
    move(strip, [(6.92, (2.0 * d, y, 0)), (7.42, (-0.8 * d, y, 0))], "ease_out_cubic")
logo("logo2", "b8", (0, -0.2), 1.3, 10)
pop("logo2", 7.0, 0.3, 1.3)

# ---------------------------------------------------------------- B9: UI cards on blue
node("b9", layer=0, scale=1.7); show("b9", 7.42, 8.42)
bg("b9bg", "blue", 7.42, 8.42, layer=-6)
text("social", "Payments made social", 0.48, "white", parent="b9", pos=(0, 0.1), layer=8,
     animate_in={"preset": "fade_up", "start": 7.5, "stagger": 0.02})

def card(cid, pos, w, h, t0):
    c = node(cid, "b9", pos=pos, layer=4)
    shape(cid + "_bg", {"rect": [w, h], "radius": 0.22}, "white", parent=c)
    kf(cid, "position", [(7.42, [pos[0], pos[1] - 6, 0]), (t0, [pos[0], pos[1] - 6, 0], "ease_out_back"),
                         (t0 + 0.4, [pos[0], pos[1], 0])])
    return c

c = card("budget", (-3.3, 1.6), 3.4, 1.9, 7.45)
text("budget_t", "Budget", 0.28, "navy", font="inter_bold", parent=c, pos=(-1.4, 0.45), layer=1, align="left")
shape("budget_m", {"circle": 0.22}, "grey", parent=c, pos=(-1.2, -0.35), layer=1)
shape("budget_mm", {"rect": [0.2, 0.05]}, "white", parent=c, pos=(-1.2, -0.35), layer=2)
text("budget_n", "135", 0.55, "navy", font="inter_bold", parent=c, pos=(0, -0.62), layer=1,
     dynamic={"counter": {"from": 32, "to": 135, "start": 7.5, "duration": 0.9, "easing": "linear"}})
shape("budget_p", {"circle": 0.22}, "red", parent=c, pos=(1.2, -0.35), layer=1)
shape("budget_p1", {"rect": [0.2, 0.05]}, "white", parent=c, pos=(1.2, -0.35), layer=2)
shape("budget_p2", {"rect": [0.05, 0.2]}, "white", parent=c, pos=(1.2, -0.35), layer=2)

c = card("inst", (3.0, 1.75), 3.6, 1.5, 7.55)
text("inst_t", "4 more installments", 0.14, "navy", font="inter_bold", parent=c, pos=(0, 0.4), layer=1)
text("inst_n", "$320", 0.4, "navy", font="inter_bold", parent=c, pos=(-1.5, -0.25), layer=1, align="left",
     dynamic={"counter": {"from": 56, "to": 320, "start": 7.55, "duration": 0.85, "prefix": "$", "easing": "linear"}})
shape("inst_line", {"rect": [1.8, 0.08], "radius": 0.04}, "grey", parent=c, pos=(0.6, -0.1), layer=1)
shape("inst_fill", {"rect": [1.8, 0.08], "radius": 0.04}, "orange", parent=c, pos=(0.6, -0.1), layer=2,
      clip={"rect": [1.8, 0.3], "offset": [0, 0]})
shape("inst_dot", {"circle": 0.15}, "orange", parent=c, pos=(-0.3, -0.1), layer=3)
move("inst_dot", [(7.55, (-0.3, -0.1, 0)), (8.42, (1.4, -0.1, 0))], "linear")
move("inst_fill", [(7.55, (-1.2, -0.1, 0)), (8.42, (0.5, -0.1, 0))], "linear")

c = card("splitc", (-3.4, -1.5), 3.2, 1.8, 7.65)
text("split_t", "Split the bill", 0.24, "navy", font="inter_bold", parent=c, pos=(-1.3, 0.42), layer=1, align="left")
for i, (ini, m) in enumerate([("rk", "green"), ("ss", "pink"), ("cr", "sky_bar")]):
    a = shape(f"sp{i}", {"circle": 0.36}, m, parent=c, pos=(-0.9 + 0.9 * i, -0.32), layer=1)
    text(f"spt{i}", ini, 0.2, "navy", font="inter_bold", parent=a, pos=(0, -0.09), layer=1)
    pop(a, 7.9 + 0.08 * i, 0.3)

c = card("eat", (3.3, -1.6), 3.2, 2.2, 7.75)
text("eat_t", "Eating", 0.26, "navy", font="inter_bold", parent=c, pos=(-1.3, 0.62), layer=1, align="left")
for i, (v, m) in enumerate([(50, "gold"), (30, "pink"), (20, "sky_bar")]):
    y = 0.15 - 0.45 * i
    bar = shape(f"bar{i}", {"rect": [2.6 * v / 50, 0.34], "radius": 0.06}, m, parent=c, pos=(-1.3, y), layer=1)
    kf(bar, "scale", [(7.95, [0, 1, 1]), (8.35, [1, 1, 1])], "ease_out_cubic")
    text(f"bart{i}", str(v), 0.15, "navy", font="inter_bold", parent=c, pos=(-1.15, y - 0.07), layer=2, align="left")
nodes["bar0"]["mesh"]["geometry"]["shape"]["rect"][0] = 2.6
for i in range(3):
    w = nodes[f"bar{i}"]["mesh"]["geometry"]["shape"]["rect"][0]
    # bars grow from their left end: shift the shape so x=0 is its left edge
    nodes[f"bar{i}"]["mesh"]["geometry"]["shape"] = {"polygon": [[0, -0.17], [w, -0.17], [w, 0.17], [0, 0.17]], "radius": 0.06}
face = shape("face", {"circle": 0.8}, "photo_d", parent="b9", pos=(-2.2, 0.5), layer=6)
pop(face, 8.0, 0.3)

# ---------------------------------------------------------------- B10: avatar chain
node("b10", layer=0); show("b10", 8.42, 9.22)
swing = node("swing", "b10", pos=(0, 7.5), layer=2)
kf("swing", "rotation", [(8.42, [0, 0, -50]), (9.0, [0, 0, 8], "ease_out_back"), (9.22, [0, 0, 4])], "ease_out_back")
cols = ["photo_a", "photo_b", "photo_c", "photo_d", "pink", "teal", "gold", "orange", "green", "photo_a", "photo_b"]
for i, m in enumerate(cols):
    a = math.radians(-35 + i * 7)
    x, y = 8.5 * math.sin(a), -8.5 * math.cos(a)
    av = shape(f"av{i}", {"circle": 0.5}, m, parent="swing", pos=(x, y), layer=1)
    shape(f"avr{i}", {"circle": 0.5, "stroke": 0.07}, "white", parent=av, layer=1)
    pop(av, 8.45 + 0.03 * i, 0.25)
text("wm0", "halve", 0.38, "blue", font="inter_bold", parent="b10", pos=(0, -0.2), layer=4,
     animate_in={"preset": "fade_up", "start": 8.75, "stagger": 0.03})

# ---------------------------------------------------------------- B11: end card
node("b11", layer=0); show("b11", 9.22, DUR)
logo("logo3", "b11", (-1.55, 0.02), 0.85, 4)
pop("logo3", 9.25, 0.35, 0.85)
text("wm", "halve", 0.62, "blue", font="inter_bold", parent="b11", pos=(0.45, -0.32), layer=4,
     animate_in={"preset": "fade_up", "start": 9.3, "stagger": 0.04})
text("tagline", "split anything, instantly", 0.18, "navy", font="inter", parent="b11", pos=(0.0, -1.1), layer=4,
     animate_in={"preset": "fade_up", "start": 9.55, "stagger": 0.012})
bg("endblack", "black", 10.52, DUR, layer=60)


# The beats were first laid out on rough timings; this piecewise-linear map
# moves them onto the reference's measured beat times (old -> new seconds).
ANCHORS = [(0, 0), (1.85, 1.1), (2.62, 1.9), (3.0, 2.4), (3.6, 2.8), (4.42, 3.9), (5.82, 5.55), (6.32, 6.18),
           (6.92, 7.0), (7.42, 7.55), (8.42, 8.75), (9.22, 9.05), (10.52, 10.62), (DUR, DUR)]

def remap(t):
    for (a, x), (b, y) in zip(ANCHORS, ANCHORS[1:]):
        if t <= b:
            return x + (t - a) * (y - x) / (b - a)
    return t

def slope(t):
    for (a, x), (b, y) in zip(ANCHORS, ANCHORS[1:]):
        if t <= b:
            return (y - x) / (b - a)
    return 1.0

def retime():
    for tr in tracks.values():
        for k in tr["keyframes"]:
            k["t"] = round(remap(k["t"]), 4)
    for n in nodes.values():
        t = n.get("text")
        if not t:
            continue
        for d in (t.get("dynamic") or {}).values():
            k = slope(d["start"])
            for f in ("duration", "every"):
                if f in d:
                    d[f] = round(d[f] * k, 4)
            d["start"] = round(remap(d["start"]), 4)
        if "animate_in" in t:
            t["animate_in"]["start"] = round(remap(t["animate_in"]["start"]), 4)

retime()

cam = {"projection": "orthographic", "position": [0, 0, 50], "target": [0, 0, 0], "ortho_height": 10.8,
       "near": 1, "far": 200}
CUTS = [3.0, 5.82, 6.32, 6.92, 9.22]
_tr = [None, None, {"flash": {"color": WHITE, "duration": 0.3}},
       {"wipe": {"color": BLUE, "duration": 0.24}}, {"wipe": {"color": WHITE, "duration": 0.2, "angle": 90}},
       {"flash": {"color": WHITE, "duration": 0.2}}]
_names = ["splitting", "price", "logo", "pills", "social", "end"]
_frames = [0] + [round(remap(c) * 60) for c in CUTS] + [round(DUR * 60)]
shots = []
for i, name in enumerate(_names):
    sh = {"name": name, "duration": (_frames[i + 1] - _frames[i]) / 60, "camera": {}}
    if _tr[i]:
        sh["transition"] = _tr[i]
    shots.append(sh)
scene = {
    "version": "0.1",
    "meta": {"title": "split-launch: flat 2D launch video for an invented split-payments app (halve)", "description": "Recreation of a viral AI-generated Opus 5.5 launch video for a payments app: phone UI, split-the-bill counters, word swaps, masks and flash/wipe cuts (10.7 s at 60 fps). Invented brand, copy and art."},
    "seed": 7,
    "canvas": {"width": 1920, "height": 1080, "fps": 60},
    "camera": cam,
    "shots": shots,
    "environment": {"background": {"solid": WHITE}, "reflections": "none"},
    "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 4},
    "textures": textures,
    "materials": materials,
    "nodes": nodes,
    "timeline": {"duration": DUR, "loop": "once", "tracks": tracks},
}
out = sys.argv[1] if len(sys.argv) > 1 else "examples/benchmarks/split-launch.json"
json.dump(scene, open(out, "w"), indent=1)
print(out, len(nodes), "nodes", len(tracks), "tracks")
