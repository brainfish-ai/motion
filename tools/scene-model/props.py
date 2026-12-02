"""A library of original, primitive-built props for the scene-model dataset.

Every prop is a function `prop(b, pid, rng, parent=None, pos=(0,0,0), ry=0, **kw)`
that adds nodes to a `Builder` and returns a `Prop` with the facts the
description generator needs. Y is up, the ground is y=0, props face +z.
All shapes are Motion SDK primitives (box, rounded_box, sphere, cylinder, cone,
capsule, torus, icosahedron), so the gold scenes are exactly what an agent can
write with `@motion-sdk/scene` today.
"""
from __future__ import annotations
import math
from dataclasses import dataclass, field

COLORS = [
    ("red", "#c0392b"), ("crimson", "#a3162a"), ("orange", "#e67e22"), ("amber", "#f0a30a"),
    ("yellow", "#f1c40f"), ("lime", "#8bc34a"), ("green", "#2e8b57"), ("forest green", "#1f5f3a"),
    ("teal", "#14907f"), ("cyan", "#22b8cf"), ("sky blue", "#4aa3df"), ("blue", "#2b5fc4"),
    ("navy", "#1b2a5c"), ("purple", "#7b3fb5"), ("violet", "#9b59d0"), ("magenta", "#c2307f"),
    ("pink", "#e8789b"), ("white", "#f2f2ee"), ("silver", "#aeb4bb"), ("charcoal", "#33363b"),
    ("black", "#16171a"), ("brown", "#7a4a2a"), ("beige", "#cdb994"), ("cream", "#efe3c4"),
]
SKIN = [("light", "#f0c9a8"), ("fair", "#e8b894"), ("tan", "#c68c5e"), ("brown", "#8d5a3b"), ("dark", "#5a3a28")]
HAIR = [("black", "#1a1512"), ("brown", "#4a3020"), ("blonde", "#d9b25f"), ("red", "#9a3b1e"), ("grey", "#9a9a9a")]
WOODS = [("oak", "#b98a52"), ("walnut", "#6b4429"), ("pine", "#d8b27a"), ("cherry", "#8f3b25"), ("ebony", "#2b211c")]


def pick_color(rng):
    return rng.choice(COLORS)


@dataclass
class Prop:
    kind: str
    noun: str                      # "red sedan"
    id: str
    height: float = 1.0
    radius: float = 1.0            # horizontal footprint radius, for framing
    facts: dict = field(default_factory=dict)
    animatable: dict = field(default_factory=dict)  # name -> node id (e.g. blades)


class Builder:
    def __init__(self):
        self.nodes: dict = {}
        self.materials: dict = {}
        self.lights: dict = {}
        self.props: list[Prop] = []

    # -- materials ---------------------------------------------------------
    def mat(self, name, color=None, preset=None, **kw):
        m = {}
        if preset:
            m["preset"] = preset
        if color:
            m["color"] = color
        m.update({k: v for k, v in kw.items() if v is not None})
        self.materials[name] = m
        return name

    # -- nodes -------------------------------------------------------------
    def group(self, id, parent=None, pos=None, rot=None, scale=None):
        n = {}
        if parent:
            n["parent"] = parent
        t = _transform(pos, rot, scale)
        if t:
            n["transform"] = t
        self.nodes[id] = n
        return id

    def part(self, id, geom, material, parent=None, pos=None, rot=None, scale=None, shadows=True):
        n = {}
        if parent:
            n["parent"] = parent
        t = _transform(pos, rot, scale)
        if t:
            n["transform"] = t
        mesh = {"geometry": geom, "material": material}
        if not shadows:
            mesh["cast_shadows"] = False
        n["mesh"] = mesh
        self.nodes[id] = n
        return id

    def light(self, id, spec):
        self.lights[id] = spec


def _r(v, nd=3):
    return round(float(v), nd)


def _transform(pos, rot, scale):
    t = {}
    if pos is not None and any(abs(x) > 1e-9 for x in pos):
        t["position"] = [_r(x) for x in pos]
    if rot is not None and any(abs(x) > 1e-9 for x in rot):
        t["rotation"] = [_r(x, 1) for x in rot]
    if scale is not None and any(abs(x - 1) > 1e-9 for x in scale):
        t["scale"] = [_r(x) for x in scale]
    return t


# geometry shorthands ------------------------------------------------------
def box(x, y, z):
    return {"box": {"size": [_r(x), _r(y), _r(z)]}}


def rbox(x, y, z, r=0.05):
    return {"rounded_box": {"size": [_r(x), _r(y), _r(z)], "radius": _r(min(r, min(x, y, z) / 2 - 1e-3))}}


def sph(r, seg=None):
    g = {"radius": _r(r)}
    if seg:
        g["segments"] = seg
    return {"sphere": g}


def cyl(h, r, seg=None):
    g = {"height": _r(h), "radius": _r(r)}
    if seg:
        g["segments"] = seg
    return {"cylinder": g}


def cone(h, r, seg=None):
    g = {"height": _r(h), "radius": _r(r)}
    if seg:
        g["segments"] = seg
    return {"cone": g}


def cap(length, r):
    return {"capsule": {"length": _r(length), "radius": _r(r)}}


def torus(r, tube):
    return {"torus": {"radius": _r(r), "tube": _r(tube)}}


def ico(r, detail=0):
    g = {"radius": _r(r)}
    if detail:
        g["detail"] = detail
    return {"icosahedron": g}


def plane(x, y):
    return {"plane": {"size": [_r(x), _r(y)]}}


def _root(b, pid, parent, pos, ry):
    return b.group(pid, parent=parent, pos=pos, rot=(0, ry, 0))


# =========================================================================
# vehicles
# =========================================================================
CAR_KINDS = ["sedan", "hatchback", "suv", "pickup truck", "sports car", "taxi", "van", "city bus"]


def car(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, kind=None, color=None, lights_on=False):
    kind = kind or rng.choice(CAR_KINDS)
    cname, chex = color or (("yellow", "#f1c40f") if kind == "taxi" else pick_color(rng))
    L, W, wr = 4.4, 1.8, 0.34
    body_h, cab_h, cab_len, cab_z = 0.55, 0.5, L * 0.5, -0.2
    if kind == "hatchback":
        L, cab_len, cab_z = 3.8, 2.3, -0.3
    elif kind == "suv":
        L, W, wr, body_h, cab_h, cab_len, cab_z = 4.7, 1.95, 0.4, 0.75, 0.62, 3.0, -0.3
    elif kind == "pickup truck":
        L, W, wr, body_h, cab_h, cab_len, cab_z = 5.2, 2.0, 0.42, 0.75, 0.6, 1.7, 0.8
    elif kind == "sports car":
        L, W, wr, body_h, cab_h, cab_len, cab_z = 4.3, 1.9, 0.33, 0.42, 0.38, 1.9, -0.25
    elif kind == "van":
        L, W, wr, body_h, cab_h, cab_len, cab_z = 4.9, 1.95, 0.37, 0.8, 0.75, 4.1, -0.3
    elif kind == "city bus":
        L, W, wr, body_h, cab_h, cab_len, cab_z = 10.5, 2.5, 0.5, 1.5, 0.9, 10.0, 0.0
    root = _root(b, pid, parent, pos, ry)
    paint = b.mat(f"{pid}_paint", chex, preset="glossy_plastic", roughness=0.28, metalness=0.35, clearcoat=0.6)
    glass = b.mat(f"{pid}_glass", "#1d2833", roughness=0.1, metalness=0.4)
    trim = b.mat(f"{pid}_trim", "#1b1c20", roughness=0.7)
    tire = b.mat(f"{pid}_tire", "#0f0f10", roughness=0.9)
    rim = b.mat(f"{pid}_rim", preset="chrome")
    headl = b.mat(f"{pid}_head", "#fff3c4", emissive="#fff3c4", emissive_intensity=2.5 if lights_on else 0.6)
    taill = b.mat(f"{pid}_tail", "#ff2a2a", emissive="#ff2a2a", emissive_intensity=2.0 if lights_on else 0.5)
    ride = wr * 0.9
    b.part(f"{pid}_body", rbox(W, body_h, L, 0.12), paint, root, (0, ride + body_h / 2, 0))
    top = ride + body_h
    if kind == "pickup truck":
        b.part(f"{pid}_bed", box(W - 0.2, 0.08, 2.0), trim, root, (0, top + 0.02, -1.4))
        b.part(f"{pid}_bedwall_l", box(0.08, 0.35, 2.0), paint, root, (-W / 2 + 0.1, top + 0.2, -1.4))
        b.part(f"{pid}_bedwall_r", box(0.08, 0.35, 2.0), paint, root, (W / 2 - 0.1, top + 0.2, -1.4))
        b.part(f"{pid}_tailgate", box(W - 0.2, 0.35, 0.08), paint, root, (0, top + 0.2, -2.4))
    b.part(f"{pid}_cabin", rbox(W - 0.25, cab_h, cab_len, 0.18), glass, root, (0, top + cab_h / 2 - 0.02, cab_z))
    b.part(f"{pid}_roof", rbox(W - 0.2, 0.07, cab_len - 0.3, 0.03), paint, root, (0, top + cab_h + 0.0, cab_z))
    if kind == "city bus":
        for i in range(5):
            b.part(f"{pid}_pillar{i}", box(W - 0.15, cab_h, 0.12), paint, root, (0, top + cab_h / 2, -4 + i * 2))
    if kind == "taxi":
        b.part(f"{pid}_sign", box(0.6, 0.16, 0.25), b.mat(f"{pid}_signm", "#fff6c2", emissive="#fff6c2", emissive_intensity=1.5, unlit=True), root, (0, top + cab_h + 0.12, cab_z))
    for s in (-1, 1):
        b.part(f"{pid}_head{'l' if s < 0 else 'r'}", box(0.4, 0.14, 0.06), headl, root, (s * (W / 2 - 0.35), ride + body_h * 0.7, L / 2 + 0.01), shadows=False)
        b.part(f"{pid}_tail{'l' if s < 0 else 'r'}", box(0.4, 0.12, 0.06), taill, root, (s * (W / 2 - 0.3), ride + body_h * 0.7, -L / 2 - 0.01), shadows=False)
    b.part(f"{pid}_bumper_f", box(W - 0.05, 0.16, 0.14), trim, root, (0, ride + 0.12, L / 2))
    b.part(f"{pid}_bumper_r", box(W - 0.05, 0.16, 0.14), trim, root, (0, ride + 0.12, -L / 2))
    wz = L / 2 - wr * 1.9 if kind != "city bus" else 3.2
    for sx in (-1, 1):
        for sz in (-1, 1):
            wid = f"{pid}_wheel_{'l' if sx < 0 else 'r'}{'f' if sz > 0 else 'b'}"
            b.part(wid, cyl(0.26, wr, 24), tire, root, (sx * (W / 2 - 0.05), wr, sz * wz), (0, 0, 90))
            b.part(wid + "_hub", cyl(0.27, wr * 0.55, 16), rim, root, (sx * (W / 2 - 0.045), wr, sz * wz), (0, 0, 90), shadows=False)
    if lights_on:
        for s in (-1, 1):
            b.light(f"{pid}_beam{'l' if s < 0 else 'r'}", {"spot": {"position": [s * 0.6, 0.8, 2.0], "parent": root, "target": [s * 0.6, 0.0, 8.0], "angle": 35, "intensity": 30, "color": "#fff0c0"}})
    return Prop("car", f"{cname} {kind}", pid, height=top + cab_h, radius=L / 2, facts={"color": cname, "kind": kind, "length": L})


# =========================================================================
# people
# =========================================================================
POSES = ["standing", "walking", "waving", "sitting", "arms crossed", "running"]
OUTFITS = ["t-shirt and jeans", "hoodie and trousers", "suit", "dress", "jacket and shorts"]


def human(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, pose=None, seat_h=0.0, height=None):
    pose = pose or rng.choice(POSES)
    h = height or rng.uniform(1.55, 1.92)
    skin_n, skin_h = rng.choice(SKIN)
    shirt_n, shirt_h = pick_color(rng)
    pants_n, pants_h = rng.choice([("navy", "#1f2a44"), ("black", "#1c1c1f"), ("khaki", "#b9a77a"), ("blue", "#3b5b8c"), ("grey", "#5d6169")])
    hair_n, hair_h = rng.choice(HAIR)
    outfit = rng.choice(OUTFITS)
    root = _root(b, pid, parent, pos, ry)
    skin = b.mat(f"{pid}_skin", skin_h, roughness=0.6)
    shirt = b.mat(f"{pid}_shirt", shirt_h, roughness=0.8)
    pants = b.mat(f"{pid}_pants", pants_h, roughness=0.85)
    hair = b.mat(f"{pid}_hair", hair_h, roughness=0.7)
    shoe = b.mat(f"{pid}_shoe", "#1a1a1d", roughness=0.6)
    sit = pose == "sitting"
    hip = 0.52 * h if not sit else seat_h + 0.09 * h
    if sit:
        hip = seat_h + 0.07 * h
    thigh, shin = 0.245 * h, 0.245 * h
    leg_r = 0.055 * h
    # legs
    swing = {"walking": 24, "running": 40}.get(pose, 0)
    for i, s in enumerate((-1, 1)):
        side = "l" if s < 0 else "r"
        a = swing * (1 if s < 0 else -1)
        if sit:
            hipg = b.group(f"{pid}_hip_{side}", root, (s * 0.085 * h, hip, 0), (-90, 0, 0))
            b.part(f"{pid}_thigh_{side}", cap(thigh - 2 * leg_r, leg_r), pants, hipg, (0, -thigh / 2, 0))
            knee = b.group(f"{pid}_knee_{side}", root, (s * 0.085 * h, hip - leg_r * 0.2, thigh), None)
            b.part(f"{pid}_shin_{side}", cap(shin - 2 * leg_r, leg_r * 0.9), pants, knee, (0, -shin / 2, 0))
            b.part(f"{pid}_foot_{side}", rbox(0.09 * h, 0.04 * h, 0.15 * h, 0.01), shoe, knee, (0, -shin - 0.01, 0.04 * h))
        else:
            hipg = b.group(f"{pid}_hip_{side}", root, (s * 0.085 * h, hip, 0), (a, 0, 0))
            b.part(f"{pid}_thigh_{side}", cap(thigh - 2 * leg_r, leg_r), pants, hipg, (0, -thigh / 2, 0))
            bend = -abs(a) * 1.1 if a > 0 else 0
            knee = b.group(f"{pid}_knee_{side}", hipg, (0, -thigh, 0), (bend, 0, 0))
            b.part(f"{pid}_shin_{side}", cap(shin - 2 * leg_r, leg_r * 0.9), pants, knee, (0, -shin / 2, 0))
            b.part(f"{pid}_foot_{side}", rbox(0.09 * h, 0.045 * h, 0.16 * h, 0.012), shoe, knee, (0, -shin - 0.005, 0.04 * h))
    # torso
    tw, td = 0.25 * h, 0.13 * h
    pelvis_h = 0.1 * h
    b.part(f"{pid}_pelvis", rbox(tw * 0.95, pelvis_h, td, 0.03), pants, root, (0, hip + 0.02 * h, 0))
    torso_h = 0.3 * h
    ty = hip + pelvis_h / 2 + torso_h / 2 - 0.005 * h
    lean = {"running": (12, 0, 0), "sitting": (0, 0, 0)}.get(pose, (0, 0, 0))
    torso = b.group(f"{pid}_torso", root, (0, ty - torso_h / 2, 0), lean)
    b.part(f"{pid}_chest", rbox(tw, torso_h, td, 0.045 * h), shirt, torso, (0, torso_h / 2, 0))
    if outfit == "suit":
        b.part(f"{pid}_tie", box(0.02 * h, 0.2 * h, 0.006 * h), b.mat(f"{pid}_tiem", "#8c1c1c"), torso, (0, torso_h * 0.6, td / 2 + 0.003 * h))
    if outfit == "hoodie and trousers":
        b.part(f"{pid}_hood", torus(0.055 * h, 0.022 * h), shirt, torso, (0, torso_h + 0.005 * h, -0.01 * h))
    if outfit == "dress":
        b.part(f"{pid}_skirt", cone(0.3 * h, 0.17 * h, 20), shirt, root, (0, hip - 0.04 * h, 0))
    # neck + head
    b.part(f"{pid}_neck", cyl(0.05 * h, 0.03 * h, 12), skin, torso, (0, torso_h + 0.015 * h, 0))
    hr = 0.065 * h
    head = b.group(f"{pid}_head", torso, (0, torso_h + 0.03 * h + hr, 0.005 * h), (0, 0, 0))
    b.part(f"{pid}_skull", sph(hr * 0.95), skin, head, scale=(0.9, 1.08, 0.95))
    b.part(f"{pid}_hair", sph(hr * 1.0), hair, head, (0, hr * 0.15, -hr * 0.12), scale=(0.95, 0.9, 0.95))
    b.part(f"{pid}_nose", sph(hr * 0.12), skin, head, (0, -hr * 0.05, hr * 0.92))
    for s in (-1, 1):
        b.part(f"{pid}_eye_{'l' if s < 0 else 'r'}", sph(hr * 0.1), b.mat(f"{pid}_eye", "#15151a", roughness=0.3), head, (s * hr * 0.33, hr * 0.12, hr * 0.84))
    # arms
    arm_r = 0.042 * h
    up, lo = 0.17 * h, 0.15 * h
    for s in (-1, 1):
        side = "l" if s < 0 else "r"
        sx = s * (tw / 2 + arm_r * 0.9)
        if pose == "waving" and s > 0:
            rot, elbow = (0, 0, 150), (0, 0, -35)
        elif pose == "arms crossed":
            rot, elbow = (35, 0, -s * 20), (-110, 0, 0)
        elif pose in ("walking", "running"):
            a = (swing if s > 0 else -swing) * 1.0
            rot, elbow = (a, 0, -s * 4), (-(25 if pose == "walking" else 70), 0, 0)
        elif sit:
            rot, elbow = (-30, 0, -s * 6), (-60, 0, 0)
        else:
            rot, elbow = (0, 0, -s * 5), (-8, 0, 0)
        # rotation z positive swings the hanging arm toward -x for s>0 mirror handled below
        sh = b.group(f"{pid}_shoulder_{side}", torso, (sx, torso_h - 0.045 * h, 0), rot if not (pose == "waving" and s > 0) else (0, 0, 150))
        b.part(f"{pid}_upperarm_{side}", cap(up - 2 * arm_r, arm_r), shirt if outfit != "jacket and shorts" else shirt, sh, (0, -up / 2, 0))
        el = b.group(f"{pid}_elbow_{side}", sh, (0, -up, 0), elbow)
        b.part(f"{pid}_forearm_{side}", cap(lo - 2 * arm_r * 0.9, arm_r * 0.9), skin if outfit in ("t-shirt and jeans", "dress", "jacket and shorts") else shirt, el, (0, -lo / 2, 0))
        b.part(f"{pid}_hand_{side}", sph(arm_r * 1.0), skin, el, (0, -lo - arm_r * 0.5, 0))
    art = "an" if shirt_n[0] in "aeiou" else "a"
    return Prop("human", f"{pose} person in {art} {shirt_n} {outfit.split(' and ')[0]}", pid, height=h, radius=0.5,
                facts={"pose": pose, "shirt": shirt_n, "outfit": outfit, "skin": skin_n, "hair": hair_n, "height": round(h, 2)})


# =========================================================================
# furniture and interiors
# =========================================================================
def chair(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, wood=None):
    wn, wh = wood or rng.choice(WOODS)
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    w = b.mat(f"{pid}_wood", wh, roughness=0.6)
    cushion = b.mat(f"{pid}_cushion", ch, preset="velvet")
    sh, sw = 0.45, 0.46
    b.part(f"{pid}_seat", rbox(sw, 0.05, sw, 0.015), w, root, (0, sh, 0))
    b.part(f"{pid}_cushion", rbox(sw - 0.04, 0.06, sw - 0.04, 0.025), cushion, root, (0, sh + 0.05, 0))
    for sx in (-1, 1):
        for sz in (-1, 1):
            b.part(f"{pid}_leg_{sx}_{sz}", box(0.045, sh, 0.045), w, root, (sx * (sw / 2 - 0.03), sh / 2, sz * (sw / 2 - 0.03)))
    b.part(f"{pid}_back", rbox(sw, 0.5, 0.04, 0.012), w, root, (0, sh + 0.28, -sw / 2 + 0.02))
    return Prop("chair", f"{wn} chair with a {cn} cushion", pid, height=0.95, radius=0.35, facts={"wood": wn, "cushion": cn, "seat_h": sh + 0.08})


def table(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, round_top=None):
    wn, wh = rng.choice(WOODS)
    round_top = rng.random() < 0.4 if round_top is None else round_top
    root = _root(b, pid, parent, pos, ry)
    w = b.mat(f"{pid}_wood", wh, roughness=0.5)
    th = rng.choice([0.72, 0.75, 0.78])
    if round_top:
        r = rng.uniform(0.55, 0.85)
        b.part(f"{pid}_top", cyl(0.05, r, 40), w, root, (0, th, 0))
        b.part(f"{pid}_stem", cyl(th, 0.07, 16), w, root, (0, th / 2, 0))
        b.part(f"{pid}_foot", cyl(0.04, 0.3, 24), w, root, (0, 0.02, 0))
        rad = r
    else:
        tw, td = rng.uniform(1.2, 2.0), rng.uniform(0.7, 1.0)
        b.part(f"{pid}_top", rbox(tw, 0.06, td, 0.02), w, root, (0, th, 0))
        for sx in (-1, 1):
            for sz in (-1, 1):
                b.part(f"{pid}_leg_{sx}_{sz}", box(0.07, th, 0.07), w, root, (sx * (tw / 2 - 0.08), th / 2, sz * (td / 2 - 0.08)))
        rad = tw / 2
    return Prop("table", f"{wn} {'round ' if round_top else ''}table", pid, height=th + 0.05, radius=rad, facts={"wood": wn, "round": round_top, "top_h": th + 0.03})


def sofa(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    f = b.mat(f"{pid}_fabric", ch, preset="velvet")
    leg = b.mat(f"{pid}_leg", "#2a2018", roughness=0.5)
    w = rng.uniform(1.8, 2.4)
    b.part(f"{pid}_base", rbox(w, 0.35, 0.9, 0.08), f, root, (0, 0.3, 0))
    b.part(f"{pid}_back", rbox(w, 0.55, 0.22, 0.09), f, root, (0, 0.72, -0.34))
    for sx in (-1, 1):
        b.part(f"{pid}_arm_{sx}", rbox(0.2, 0.5, 0.9, 0.08), f, root, (sx * (w / 2 - 0.1), 0.52, 0))
    n = 2 if w < 2.1 else 3
    for i in range(n):
        x = -w / 2 + 0.2 + (w - 0.4) * (i + 0.5) / n
        b.part(f"{pid}_seat{i}", rbox((w - 0.4) / n - 0.03, 0.14, 0.66, 0.05), f, root, (x, 0.54, 0.08))
    for sx in (-1, 1):
        for sz in (-1, 1):
            b.part(f"{pid}_foot_{sx}_{sz}", cyl(0.12, 0.04, 8), leg, root, (sx * (w / 2 - 0.12), 0.06, sz * 0.35))
    return Prop("sofa", f"{cn} {n}-seat sofa", pid, height=0.95, radius=w / 2, facts={"color": cn, "seats": n})


def bed(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    wn, wh = rng.choice(WOODS)
    root = _root(b, pid, parent, pos, ry)
    wood = b.mat(f"{pid}_wood", wh, roughness=0.55)
    sheet = b.mat(f"{pid}_sheet", ch, roughness=0.9)
    pillow = b.mat(f"{pid}_pillow", "#f4f1ea", roughness=0.9)
    b.part(f"{pid}_frame", rbox(1.6, 0.25, 2.1, 0.03), wood, root, (0, 0.25, 0))
    b.part(f"{pid}_mattress", rbox(1.5, 0.22, 2.0, 0.08), pillow, root, (0, 0.46, 0.0))
    b.part(f"{pid}_duvet", rbox(1.55, 0.14, 1.35, 0.06), sheet, root, (0, 0.6, 0.3))
    b.part(f"{pid}_headboard", rbox(1.7, 0.9, 0.08, 0.02), wood, root, (0, 0.7, -1.06))
    for sx in (-1, 1):
        b.part(f"{pid}_pillow_{sx}", rbox(0.55, 0.12, 0.35, 0.05), pillow, root, (sx * 0.38, 0.62, -0.78))
    return Prop("bed", f"{wn} bed with a {cn} duvet", pid, height=1.15, radius=1.1, facts={"duvet": cn, "wood": wn})


def bookshelf(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    wn, wh = rng.choice(WOODS)
    root = _root(b, pid, parent, pos, ry)
    wood = b.mat(f"{pid}_wood", wh, roughness=0.6)
    rows = rng.choice([3, 4, 5])
    h, w, d = 0.38 * rows + 0.1, 1.0, 0.32
    for sx in (-1, 1):
        b.part(f"{pid}_side_{sx}", box(0.04, h, d), wood, root, (sx * (w / 2), h / 2, 0))
    b.part(f"{pid}_back", box(w, h, 0.02), wood, root, (0, h / 2, -d / 2))
    for r in range(rows + 1):
        b.part(f"{pid}_shelf{r}", box(w, 0.04, d), wood, root, (0, 0.02 + r * 0.38, 0))
    k = 0
    for r in range(rows):
        x = -w / 2 + 0.08
        while x < w / 2 - 0.1 and rng.random() < 0.92:
            bw = rng.uniform(0.035, 0.07)
            bh = rng.uniform(0.22, 0.33)
            bn, bc = pick_color(rng)
            bm = f"{pid}_bk{k % 6}"
            if bm not in b.materials:
                b.mat(bm, bc, roughness=0.8)
            b.part(f"{pid}_book{k}", box(bw, bh, 0.22), bm, root, (x + bw / 2, 0.04 + r * 0.38 + bh / 2 + 0.02, 0.0))
            x += bw + 0.005
            k += 1
    return Prop("bookshelf", f"{wn} bookshelf with {rows} shelves of books", pid, height=h, radius=0.55, facts={"rows": rows})


def desk(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    wn, wh = rng.choice(WOODS)
    root = _root(b, pid, parent, pos, ry)
    wood = b.mat(f"{pid}_wood", wh, roughness=0.5)
    dark = b.mat(f"{pid}_dark", "#202226", roughness=0.4)
    screen = b.mat(f"{pid}_screen", "#7fb4ff", emissive="#5a9bff", emissive_intensity=1.2, unlit=True)
    b.part(f"{pid}_top", rbox(1.5, 0.05, 0.75, 0.015), wood, root, (0, 0.74, 0))
    for sx in (-1, 1):
        b.part(f"{pid}_leg_{sx}", box(0.05, 0.72, 0.65), wood, root, (sx * 0.7, 0.36, 0))
    b.part(f"{pid}_monitor", rbox(0.62, 0.38, 0.03, 0.01), dark, root, (0, 1.12, -0.18))
    b.part(f"{pid}_screen", box(0.57, 0.33, 0.005), screen, root, (0, 1.12, -0.16), shadows=False)
    b.part(f"{pid}_stand", box(0.06, 0.18, 0.03), dark, root, (0, 0.88, -0.2))
    b.part(f"{pid}_kb", rbox(0.42, 0.015, 0.14, 0.005), dark, root, (0, 0.775, 0.1))
    return Prop("desk", f"{wn} desk with a monitor and keyboard", pid, height=1.35, radius=0.8, facts={"wood": wn})


def floor_lamp(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, lit=True):
    cn, ch = rng.choice([("warm white", "#ffe2b0"), ("cream", "#f3e6c8"), ("pink", "#f0b0c4"), ("blue", "#a8c8f0")])
    root = _root(b, pid, parent, pos, ry)
    metal = b.mat(f"{pid}_metal", preset="brushed_metal", color="#2c2c30")
    shade = b.mat(f"{pid}_shade", ch, emissive=ch, emissive_intensity=1.0 if lit else 0.0, roughness=0.9)
    h = rng.uniform(1.4, 1.8)
    b.part(f"{pid}_base", cyl(0.04, 0.2, 24), metal, root, (0, 0.02, 0))
    b.part(f"{pid}_pole", cyl(h, 0.018, 12), metal, root, (0, h / 2, 0))
    b.part(f"{pid}_shade", cone(0.34, 0.24, 24), shade, root, (0, h + 0.1, 0), scale=(1, 1, 1))
    if lit:
        b.light(f"{pid}_glow", {"point": {"position": [0, h + 0.05, 0], "parent": root, "intensity": 6, "color": ch, "range": 8}})
    return Prop("floor lamp", f"{cn} floor lamp", pid, height=h + 0.3, radius=0.25, facts={"shade": cn, "lit": lit})


def desk_lamp(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    paint = b.mat(f"{pid}_paint", ch, preset="glossy_plastic")
    bulb = b.mat(f"{pid}_bulb", "#fff0c8", emissive="#ffd890", emissive_intensity=2.0, unlit=True)
    b.part(f"{pid}_base", cyl(0.03, 0.12, 24), paint, root, (0, 0.015, 0))
    low = b.group(f"{pid}_arm1", root, (0, 0.03, 0), (0, 0, -20))
    b.part(f"{pid}_low", cyl(0.32, 0.012, 10), paint, low, (0, 0.16, 0))
    joint = b.group(f"{pid}_joint", low, (0, 0.32, 0), (0, 0, 70))
    b.part(f"{pid}_up", cyl(0.3, 0.012, 10), paint, joint, (0, 0.15, 0))
    head = b.group(f"{pid}_head", joint, (0, 0.3, 0), (0, 0, 70))
    b.part(f"{pid}_hood", cone(0.16, 0.1, 20), paint, head, (0, 0.04, 0), (180, 0, 0))
    b.part(f"{pid}_bulb", sph(0.035), bulb, head, (0, -0.02, 0), shadows=False)
    return Prop("desk lamp", f"{cn} articulated desk lamp", pid, height=0.55, radius=0.3, facts={"color": cn})


def plant_pot(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = rng.choice([("terracotta", "#b5603a"), ("white", "#eeeae2"), ("charcoal", "#33363b"), ("blue", "#3a6fb5")])
    root = _root(b, pid, parent, pos, ry)
    pot = b.mat(f"{pid}_pot", ch, preset="ceramic")
    leaf = b.mat(f"{pid}_leaf", "#2f8f46", roughness=0.7)
    soil = b.mat(f"{pid}_soil", "#3a2a1c", roughness=1.0)
    b.part(f"{pid}_pot", cyl(0.3, 0.2, 28), pot, root, (0, 0.15, 0))
    b.part(f"{pid}_rim", torus(0.2, 0.03), pot, root, (0, 0.3, 0))
    b.part(f"{pid}_soil", cyl(0.02, 0.19, 20), soil, root, (0, 0.3, 0))
    n = rng.randint(5, 9)
    for i in range(n):
        a = i * 360 / n
        tilt = rng.uniform(15, 40)
        g = b.group(f"{pid}_stem{i}", root, (0, 0.3, 0), (0, a, tilt))
        b.part(f"{pid}_leafb{i}", sph(0.14), leaf, g, (0, 0.28, 0), scale=(0.35, 1.5, 0.12))
    return Prop("plant", f"{cn} potted plant", pid, height=0.8, radius=0.3, facts={"pot": cn, "leaves": n})


def mug(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    g = b.mat(f"{pid}_glaze", ch, preset="ceramic")
    cof = b.mat(f"{pid}_coffee", "#3a2415", roughness=0.2)
    r, h = rng.uniform(0.04, 0.05), rng.uniform(0.08, 0.1)
    b.part(f"{pid}_body", cyl(h, r, 40), g, root, (0, h / 2, 0))
    b.part(f"{pid}_rim", torus(r - 0.002, 0.004), g, root, (0, h, 0))
    b.part(f"{pid}_coffee", cyl(0.004, r - 0.006, 32), cof, root, (0, h - 0.012, 0))
    b.part(f"{pid}_handle", torus(r * 0.55, 0.008), g, root, (r + 0.01, h / 2, 0), (90, 0, 0))
    return Prop("mug", f"{cn} ceramic mug of coffee", pid, height=h, radius=r + 0.04, facts={"color": cn})


def teapot(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    g = b.mat(f"{pid}_glaze", ch, preset="ceramic")
    b.part(f"{pid}_body", sph(0.12), g, root, (0, 0.11, 0), scale=(1, 0.85, 1))
    b.part(f"{pid}_lid", sph(0.05), g, root, (0, 0.22, 0), scale=(1, 0.6, 1))
    b.part(f"{pid}_knob", sph(0.014), g, root, (0, 0.255, 0))
    b.part(f"{pid}_spout", cone(0.16, 0.025, 14), g, root, (0.17, 0.15, 0), (0, 0, -55))
    b.part(f"{pid}_handle", torus(0.06, 0.012), g, root, (-0.15, 0.12, 0), (90, 0, 0))
    return Prop("teapot", f"{cn} ceramic teapot", pid, height=0.27, radius=0.22, facts={"color": cn})


def bottle(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = rng.choice([("green", "#2b8a4a"), ("amber", "#a8661c"), ("clear", "#cfe8ef"), ("blue", "#2a62b8")])
    root = _root(b, pid, parent, pos, ry)
    glass = b.mat(f"{pid}_glass", ch, preset="glass")
    cap_m = b.mat(f"{pid}_cap", "#d8d8dc", preset="chrome")
    h = rng.uniform(0.22, 0.3)
    b.part(f"{pid}_body", cyl(h, 0.04, 28), glass, root, (0, h / 2, 0))
    b.part(f"{pid}_shoulder", cone(0.06, 0.04, 28), glass, root, (0, h + 0.03, 0))
    b.part(f"{pid}_neck", cyl(0.08, 0.016, 16), glass, root, (0, h + 0.09, 0))
    b.part(f"{pid}_cap", cyl(0.02, 0.019, 16), cap_m, root, (0, h + 0.14, 0))
    return Prop("bottle", f"{cn} glass bottle", pid, height=h + 0.15, radius=0.05, facts={"glass": cn})


def vase(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    g = b.mat(f"{pid}_glaze", ch, preset="ceramic")
    b.part(f"{pid}_belly", sph(0.14), g, root, (0, 0.16, 0), scale=(1, 1.15, 1))
    b.part(f"{pid}_neck", cyl(0.14, 0.05, 24), g, root, (0, 0.37, 0))
    b.part(f"{pid}_lip", torus(0.055, 0.012), g, root, (0, 0.44, 0))
    stem = b.mat(f"{pid}_stem", "#2f7a3c")
    fl = pick_color(rng)
    petal = b.mat(f"{pid}_petal", fl[1], roughness=0.7)
    for i in range(3):
        a = (i - 1) * 14
        gg = b.group(f"{pid}_flower{i}", root, (0, 0.42, 0), (0, 0, a))
        b.part(f"{pid}_fstem{i}", cyl(0.4, 0.006, 8), stem, gg, (0, 0.2, 0))
        b.part(f"{pid}_bloom{i}", sph(0.045), petal, gg, (0, 0.42, 0), scale=(1, 0.7, 1))
    return Prop("vase", f"{cn} ceramic vase with {fl[0]} flowers", pid, height=0.9, radius=0.25, facts={"color": cn, "flowers": fl[0]})


def cupcake(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = rng.choice([("pink", "#f2a0c0"), ("white", "#f6f1e8"), ("chocolate", "#5a3320"), ("mint", "#a8e0c8")])
    root = _root(b, pid, parent, pos, ry)
    wrap = b.mat(f"{pid}_wrap", "#c8964f", roughness=0.8)
    icing = b.mat(f"{pid}_icing", ch, roughness=0.5)
    cherry = b.mat(f"{pid}_cherry", "#c0182b", preset="glossy_plastic")
    b.part(f"{pid}_wrap", cone(0.06, 0.04, 20), wrap, root, (0, 0.03, 0), (180, 0, 0))
    for i, (y, r) in enumerate([(0.07, 0.045), (0.1, 0.034), (0.125, 0.022)]):
        b.part(f"{pid}_ice{i}", sph(r), icing, root, (0, y, 0), scale=(1, 0.8, 1))
    b.part(f"{pid}_cherry", sph(0.014), cherry, root, (0, 0.15, 0))
    return Prop("cupcake", f"{cn} frosted cupcake with a cherry", pid, height=0.17, radius=0.05, facts={"icing": cn})


# =========================================================================
# outdoors
# =========================================================================
def tree(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, kind=None):
    kind = kind or rng.choice(["pine", "oak", "birch", "palm", "cherry blossom"])
    root = _root(b, pid, parent, pos, ry)
    h = rng.uniform(3.5, 6.5)
    trunk_c = {"birch": "#e9e4d8", "palm": "#8a6a3d", "cherry blossom": "#4a3226"}.get(kind, "#6b4a2b")
    trunk = b.mat(f"{pid}_trunk", trunk_c, roughness=0.95)
    if kind == "pine":
        leaf = b.mat(f"{pid}_leaf", rng.choice(["#1f5f3a", "#25693f", "#2d7a46"]), roughness=0.9)
        b.part(f"{pid}_trunk", cyl(h * 0.3, 0.14, 8), trunk, root, (0, h * 0.15, 0))
        for i in range(4):
            s = 1 - i * 0.2
            b.part(f"{pid}_tier{i}", cone(h * 0.32, 1.1 * s, 10), leaf, root, (0, h * (0.3 + i * 0.18), 0))
    elif kind == "palm":
        leaf = b.mat(f"{pid}_leaf", "#3a9a4a", roughness=0.8)
        b.part(f"{pid}_trunk", cyl(h, 0.12, 10), trunk, root, (0, h / 2, 0), (0, 0, 4))
        for i in range(7):
            g = b.group(f"{pid}_frond{i}", root, (0.12, h, 0), (0, i * 360 / 7, 55))
            b.part(f"{pid}_fronds{i}", sph(0.5), leaf, g, (0, 0.55, 0), scale=(0.18, 1.0, 0.04))
    else:
        lc = {"birch": "#8cc04a", "cherry blossom": "#f3b4cc"}.get(kind, rng.choice(["#2f8f3f", "#3a9a46", "#4aa04a"]))
        leaf = b.mat(f"{pid}_leaf", lc, roughness=0.9)
        b.part(f"{pid}_trunk", cyl(h * 0.55, 0.16, 10), trunk, root, (0, h * 0.275, 0))
        for i, (x, y, z, r) in enumerate([(0, 0.7, 0, 1.4), (0.8, 0.62, 0.2, 1.0), (-0.7, 0.6, -0.3, 1.0), (0.1, 0.9, 0.5, 0.9)]):
            b.part(f"{pid}_crown{i}", ico(r, 1), leaf, root, (x, h * y, z))
    return Prop("tree", f"{kind} tree", pid, height=h, radius=1.4, facts={"kind": kind, "height": round(h, 1)})


def house(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    wall_n, wall_h = rng.choice([("cream", "#efe3c4"), ("white", "#f2f2ee"), ("brick red", "#a8452f"), ("sage green", "#9db89a"), ("blue", "#8fb0d6"), ("yellow", "#f0d878")])
    roof_n, roof_h = rng.choice([("dark red", "#7a2a22"), ("slate grey", "#4a4f58"), ("brown", "#5a3a28"), ("teal", "#1f6a68")])
    root = _root(b, pid, parent, pos, ry)
    wall = b.mat(f"{pid}_wall", wall_h, roughness=0.9)
    roof = b.mat(f"{pid}_roof", roof_h, roughness=0.8)
    door = b.mat(f"{pid}_door", "#5a3524", roughness=0.7)
    win = b.mat(f"{pid}_win", "#ffe9a8", emissive="#ffd877", emissive_intensity=0.8)
    w, d, h = rng.uniform(4.5, 6.5), rng.uniform(4.0, 5.5), rng.uniform(2.6, 3.4)
    b.part(f"{pid}_walls", box(w, h, d), wall, root, (0, h / 2, 0))
    rh = rng.uniform(1.6, 2.4)
    b.part(f"{pid}_roof", cone(rh, max(w, d) * 0.72, 4), roof, root, (0, h + rh / 2, 0), (0, 45, 0), scale=(w / max(w, d), 1, d / max(w, d)))
    b.part(f"{pid}_door", box(0.9, 1.8, 0.1), door, root, (0, 0.9, d / 2 + 0.03))
    for sx in (-1, 1):
        b.part(f"{pid}_window_{sx}", box(0.9, 0.9, 0.08), win, root, (sx * w * 0.28, h * 0.58, d / 2 + 0.03))
        b.part(f"{pid}_frame_{sx}", box(1.05, 1.05, 0.05), door, root, (sx * w * 0.28, h * 0.58, d / 2 + 0.01))
    b.part(f"{pid}_chimney", box(0.6, 1.4, 0.6), b.mat(f"{pid}_brick", "#8a3f2c", roughness=0.9), root, (w * 0.25, h + rh * 0.6, -d * 0.1))
    return Prop("house", f"{wall_n} house with a {roof_n} roof", pid, height=h + rh, radius=max(w, d) / 2, facts={"wall": wall_n, "roof": roof_n})


def skyscraper(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = rng.choice([("glass blue", "#5d86a6"), ("grey", "#7d838c"), ("sandstone", "#c2a77c"), ("graphite", "#3c4048")])
    root = _root(b, pid, parent, pos, ry)
    body = b.mat(f"{pid}_body", ch, preset="glossy_plastic", roughness=0.25, metalness=0.4)
    win = b.mat(f"{pid}_win", "#ffd98a", emissive="#ffc860", emissive_intensity=1.1, unlit=True)
    w, d, h = rng.uniform(3, 5), rng.uniform(3, 5), rng.uniform(10, 24)
    tiers = rng.choice([1, 2, 3])
    y = 0.0
    for t in range(tiers):
        th = h / tiers
        s = 1 - t * 0.22
        b.part(f"{pid}_tier{t}", box(w * s, th, d * s), body, root, (0, y + th / 2, 0))
        rows = int(th // 1.6)
        for r in range(rows):
            for c in (-1, 0, 1):
                if rng.random() < 0.4:
                    b.part(f"{pid}_w{t}_{r}_{c}", box(w * s * 0.22, 0.7, 0.05), win, root, (c * w * s * 0.3, y + 0.9 + r * 1.6, d * s / 2 + 0.03), shadows=False)
        y += th
    b.part(f"{pid}_antenna", cyl(2.0, 0.05, 6), body, root, (0, y + 1.0, 0))
    return Prop("skyscraper", f"{cn} skyscraper", pid, height=h + 2, radius=max(w, d) / 2, facts={"tiers": tiers, "color": cn, "height": round(h)})


def street_lamp(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, lit=True):
    root = _root(b, pid, parent, pos, ry)
    metal = b.mat(f"{pid}_metal", "#2a2d33", roughness=0.5, metalness=0.6)
    bulb = b.mat(f"{pid}_bulb", "#ffe2a8", emissive="#ffd080", emissive_intensity=3.0 if lit else 0.2, unlit=True)
    h = rng.uniform(4.2, 5.5)
    b.part(f"{pid}_base", cyl(0.5, 0.14, 12), metal, root, (0, 0.25, 0))
    b.part(f"{pid}_pole", cyl(h, 0.06, 12), metal, root, (0, h / 2, 0))
    b.part(f"{pid}_arm", box(0.9, 0.06, 0.06), metal, root, (0.4, h, 0))
    b.part(f"{pid}_housing", rbox(0.4, 0.12, 0.2, 0.04), metal, root, (0.8, h - 0.02, 0))
    b.part(f"{pid}_bulb", box(0.32, 0.04, 0.14), bulb, root, (0.8, h - 0.1, 0), shadows=False)
    if lit:
        b.light(f"{pid}_light", {"spot": {"position": [0.8, h - 0.15, 0], "parent": root, "target": [0.8, 0, 0], "angle": 55, "penumbra": 0.6, "intensity": 220, "color": "#ffd9a0", "cast_shadows": True}})
    return Prop("street lamp", "street lamp" + (" glowing warm" if lit else ""), pid, height=h + 0.2, radius=0.6, facts={"lit": lit})


def bench(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    wn, wh = rng.choice(WOODS)
    root = _root(b, pid, parent, pos, ry)
    wood = b.mat(f"{pid}_wood", wh, roughness=0.7)
    iron = b.mat(f"{pid}_iron", "#25272c", roughness=0.5, metalness=0.7)
    w = 1.7
    for i in range(4):
        b.part(f"{pid}_slat{i}", box(w, 0.04, 0.1), wood, root, (0, 0.45, -0.15 + i * 0.12))
    for i in range(3):
        b.part(f"{pid}_back{i}", box(w, 0.1, 0.03), wood, root, (0, 0.65 + i * 0.14, -0.27), (-10, 0, 0))
    for sx in (-1, 1):
        b.part(f"{pid}_leg_{sx}", box(0.05, 0.45, 0.5), iron, root, (sx * (w / 2 - 0.1), 0.225, -0.05))
        b.part(f"{pid}_arm_{sx}", box(0.05, 0.05, 0.5), iron, root, (sx * (w / 2 - 0.1), 0.65, -0.05))
    return Prop("bench", f"{wn} park bench", pid, height=0.95, radius=0.9, facts={"wood": wn, "seat_h": 0.47})


def rock(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    cn, ch = rng.choice([("grey", "#7d7f84"), ("sandstone", "#b59470"), ("dark", "#44464b")])
    m = b.mat(f"{pid}_rock", ch, preset="rock", roughness=0.95)
    r = rng.uniform(0.4, 1.1)
    b.part(f"{pid}_main", ico(r, 1), m, root, (0, r * 0.55, 0), (rng.uniform(0, 40), rng.uniform(0, 90), 0), scale=(1.2, 0.8, 1))
    b.part(f"{pid}_small", ico(r * 0.5, 1), m, root, (r * 0.9, r * 0.25, r * 0.3), (0, 30, 0), scale=(1, 0.7, 1))
    return Prop("rock", f"{cn} boulder", pid, height=r * 1.2, radius=r * 1.3, facts={"color": cn})


def snowman(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    snow = b.mat(f"{pid}_snow", "#f6f8fb", roughness=0.9)
    coal = b.mat(f"{pid}_coal", "#141416", roughness=0.8)
    carrot = b.mat(f"{pid}_carrot", "#f07f1a", roughness=0.6)
    scarf = b.mat(f"{pid}_scarf", ch, roughness=0.9)
    b.part(f"{pid}_bottom", sph(0.5), snow, root, (0, 0.5, 0))
    b.part(f"{pid}_middle", sph(0.36), snow, root, (0, 1.2, 0))
    b.part(f"{pid}_head", sph(0.25), snow, root, (0, 1.75, 0))
    b.part(f"{pid}_nose", cone(0.2, 0.035, 10), carrot, root, (0, 1.75, 0.3), (90, 0, 0))
    for s in (-1, 1):
        b.part(f"{pid}_eye_{s}", sph(0.03), coal, root, (s * 0.09, 1.82, 0.22))
        b.part(f"{pid}_arm_{s}", cyl(0.7, 0.015, 6), b.mat(f"{pid}_twig", "#5a3a22"), root, (s * 0.55, 1.3, 0), (0, 0, s * -60))
    for i in range(3):
        b.part(f"{pid}_button{i}", sph(0.03), coal, root, (0, 1.35 - i * 0.14, 0.34))
    b.part(f"{pid}_scarf", torus(0.26, 0.06), scarf, root, (0, 1.5, 0))
    b.part(f"{pid}_hat_brim", cyl(0.03, 0.26, 20), coal, root, (0, 1.97, 0))
    b.part(f"{pid}_hat", cyl(0.25, 0.16, 20), coal, root, (0, 2.1, 0))
    return Prop("snowman", f"snowman with a {cn} scarf", pid, height=2.3, radius=0.6, facts={"scarf": cn})


def windmill(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = rng.choice([("white", "#f2f2ee"), ("cream", "#efe3c4"), ("red", "#b5402f")])
    root = _root(b, pid, parent, pos, ry)
    wall = b.mat(f"{pid}_wall", ch, roughness=0.85)
    roof = b.mat(f"{pid}_roof", "#5a3a28", roughness=0.8)
    wood = b.mat(f"{pid}_blade", "#c9a46a", roughness=0.7)
    h = rng.uniform(4.5, 6.0)
    b.part(f"{pid}_tower", cone(h, 1.5, 24), wall, root, (0, h / 2, 0), scale=(1, 1, 1))
    b.part(f"{pid}_roof", cone(1.1, 0.9, 24), roof, root, (0, h + 0.4, 0))
    b.part(f"{pid}_door", box(0.7, 1.2, 0.1), roof, root, (0, 0.6, 1.4))
    hub = b.group(f"{pid}_rotor", root, (0, h * 0.82, 1.0))
    b.part(f"{pid}_hub", sph(0.22), roof, hub)
    for i in range(4):
        g = b.group(f"{pid}_arm{i}", hub, (0, 0, 0.1), (0, 0, i * 90))
        b.part(f"{pid}_spar{i}", box(0.12, 3.2, 0.06), wood, g, (0, 1.8, 0))
        b.part(f"{pid}_sail{i}", box(0.7, 2.0, 0.03), b.mat(f"{pid}_sailm", "#e8dcc0", roughness=0.9), g, (0.4, 2.0, 0.03))
    return Prop("windmill", f"{cn} windmill", pid, height=h + 1.2, radius=2.0, facts={"color": cn}, animatable={"blades": f"{pid}_rotor"})


def lighthouse(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    white = b.mat(f"{pid}_white", "#f2f0ea", roughness=0.8)
    stripe = b.mat(f"{pid}_stripe", ch, roughness=0.7)
    glass = b.mat(f"{pid}_lamp", "#fff2b8", emissive="#ffe27a", emissive_intensity=3.0, unlit=True)
    for i in range(5):
        r0 = 1.3 - i * 0.12
        b.part(f"{pid}_seg{i}", cyl(1.3, r0, 28), stripe if i % 2 == 0 else white, root, (0, 0.65 + i * 1.3, 0))
    b.part(f"{pid}_deck", cyl(0.12, 1.0, 28), white, root, (0, 6.55, 0))
    b.part(f"{pid}_lamp", cyl(0.7, 0.5, 20), glass, root, (0, 6.95, 0), shadows=False)
    b.part(f"{pid}_cap", cone(0.7, 0.62, 24), stripe, root, (0, 7.65, 0))
    b.light(f"{pid}_beam", {"point": {"position": [0, 6.95, 0], "parent": root, "intensity": 40, "color": "#ffe9a0", "range": 25}})
    return Prop("lighthouse", f"{cn}-striped lighthouse", pid, height=8.0, radius=1.4, facts={"stripe": cn})


def barrel_stack(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    wood = b.mat(f"{pid}_wood", "#8b5a2b", roughness=0.8)
    band = b.mat(f"{pid}_band", "#2c2c30", roughness=0.4, metalness=0.8)
    n = rng.choice([1, 2, 3])
    k = 0
    for i in range(n):
        x = (i - (n - 1) / 2) * 0.9
        b.part(f"{pid}_barrel{i}", cyl(0.9, 0.38, 24), wood, root, (x, 0.45, 0))
        for j, y in enumerate((0.2, 0.7)):
            b.part(f"{pid}_band{i}_{j}", torus(0.385, 0.02), band, root, (x, y, 0))
    if n == 3:
        b.part(f"{pid}_top", cyl(0.9, 0.38, 24), wood, root, (0, 1.35, 0))
    return Prop("barrels", "stack of wooden barrels", pid, height=0.9 if n < 3 else 1.8, radius=0.45 * n, facts={"count": n})


def crates(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    wood = b.mat(f"{pid}_wood", "#b08850", roughness=0.85)
    dark = b.mat(f"{pid}_strap", "#6b4a2a", roughness=0.85)
    n = rng.choice([2, 3, 4])
    spots = [(0, 0), (1.05, 0), (0.5, 1), (-0.5, 1.0)][:n]
    for i, (x, lvl) in enumerate(spots):
        y = 0.4 + (0.8 * (1 if lvl else 0))
        b.part(f"{pid}_crate{i}", box(0.8, 0.8, 0.8), wood, root, (x, y, 0), (0, rng.uniform(-8, 8), 0))
        b.part(f"{pid}_strapa{i}", box(0.84, 0.1, 0.84), dark, root, (x, y, 0))
    return Prop("crates", "pile of wooden crates", pid, height=1.6 if n > 2 else 0.8, radius=1.0, facts={"count": n})


def traffic_cone(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    o = b.mat(f"{pid}_orange", "#ff6a13", roughness=0.5)
    w = b.mat(f"{pid}_white", "#f4f4f4", roughness=0.5)
    b.part(f"{pid}_base", box(0.4, 0.04, 0.4), o, root, (0, 0.02, 0))
    b.part(f"{pid}_cone", cone(0.7, 0.16, 20), o, root, (0, 0.39, 0))
    b.part(f"{pid}_stripe", cyl(0.1, 0.1, 20), w, root, (0, 0.36, 0))
    return Prop("traffic cone", "orange traffic cone", pid, height=0.75, radius=0.2)


def hydrant(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = rng.choice([("red", "#c0302a"), ("yellow", "#e8c020")])
    root = _root(b, pid, parent, pos, ry)
    m = b.mat(f"{pid}_paint", ch, preset="glossy_plastic")
    b.part(f"{pid}_base", cyl(0.1, 0.17, 20), m, root, (0, 0.05, 0))
    b.part(f"{pid}_body", cyl(0.55, 0.13, 20), m, root, (0, 0.38, 0))
    b.part(f"{pid}_dome", sph(0.13), m, root, (0, 0.66, 0))
    b.part(f"{pid}_nozzle", cyl(0.3, 0.05, 12), m, root, (0, 0.42, 0), (0, 0, 90))
    b.part(f"{pid}_cap", cyl(0.06, 0.07, 12), m, root, (0, 0.8, 0))
    return Prop("fire hydrant", f"{cn} fire hydrant", pid, height=0.85, radius=0.3, facts={"color": cn})


# =========================================================================
# characters, sci-fi and toys
# =========================================================================
def robot(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    body = b.mat(f"{pid}_body", ch, preset="glossy_plastic")
    metal = b.mat(f"{pid}_metal", preset="brushed_metal", color="#8a9099")
    eye_c = rng.choice([("cyan", "#4af0ff"), ("green", "#60ff90"), ("orange", "#ffa040")])
    eye = b.mat(f"{pid}_eye", eye_c[1], emissive=eye_c[1], emissive_intensity=3.0, unlit=True)
    b.part(f"{pid}_torso", rbox(0.8, 0.9, 0.5, 0.12), body, root, (0, 1.1, 0))
    b.part(f"{pid}_chest", rbox(0.4, 0.3, 0.02, 0.02), metal, root, (0, 1.15, 0.26))
    head = b.group(f"{pid}_head", root, (0, 1.8, 0))
    b.part(f"{pid}_skull", rbox(0.6, 0.45, 0.45, 0.1), body, head)
    for s in (-1, 1):
        b.part(f"{pid}_eye_{s}", sph(0.07), eye, head, (s * 0.15, 0.02, 0.22), shadows=False)
        b.part(f"{pid}_ear_{s}", cyl(0.1, 0.08, 12), metal, head, (s * 0.33, 0, 0), (0, 0, 90))
        b.part(f"{pid}_arm_{s}", cap(0.5, 0.09), metal, root, (s * 0.6, 1.15, 0))
        b.part(f"{pid}_hand_{s}", sph(0.11), body, root, (s * 0.6, 0.72, 0))
        b.part(f"{pid}_leg_{s}", cyl(0.55, 0.12, 14), metal, root, (s * 0.22, 0.38, 0))
        b.part(f"{pid}_foot_{s}", rbox(0.28, 0.12, 0.42, 0.04), body, root, (s * 0.22, 0.06, 0.06))
    b.part(f"{pid}_antenna", cyl(0.25, 0.015, 8), metal, head, (0, 0.34, 0))
    b.part(f"{pid}_tip", sph(0.045), eye, head, (0, 0.5, 0), shadows=False)
    return Prop("robot", f"{cn} friendly robot with {eye_c[0]} eyes", pid, height=2.2, radius=0.7, facts={"color": cn, "eyes": eye_c[0]})


def rocket(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = pick_color(rng)
    root = _root(b, pid, parent, pos, ry)
    hull = b.mat(f"{pid}_hull", "#eceef2", preset="glossy_plastic")
    acc = b.mat(f"{pid}_accent", ch, preset="glossy_plastic")
    glass = b.mat(f"{pid}_glass", "#6fc0ff", preset="glass")
    flame = b.mat(f"{pid}_flame", "#ff9a30", emissive="#ff7a10", emissive_intensity=3.0, unlit=True)
    h = rng.uniform(3.2, 4.4)
    b.part(f"{pid}_body", cyl(h, 0.5, 32), hull, root, (0, h / 2 + 0.4, 0))
    b.part(f"{pid}_nose", cone(1.3, 0.5, 32), acc, root, (0, h + 0.4 + 0.65, 0))
    b.part(f"{pid}_window", sph(0.2), glass, root, (0, h * 0.65 + 0.4, 0.45), scale=(1, 1, 0.5))
    b.part(f"{pid}_ring", torus(0.2, 0.04), acc, root, (0, h * 0.65 + 0.4, 0.46), (90, 0, 0), scale=(1, 1, 1))
    for i in range(3):
        a = i * 120
        g = b.group(f"{pid}_fin{i}", root, (0, 0.9, 0), (0, a, 0))
        b.part(f"{pid}_finb{i}", box(0.06, 1.2, 0.8), acc, g, (0, 0, 0.55), (-12, 0, 0))
    b.part(f"{pid}_nozzle", cone(0.4, 0.3, 24), b.mat(f"{pid}_metal", preset="brushed_metal"), root, (0, 0.2, 0), (180, 0, 0))
    b.part(f"{pid}_flame", cone(0.9, 0.22, 16), flame, root, (0, -0.4, 0), (180, 0, 0), shadows=False)
    return Prop("rocket", f"{cn}-finned rocket", pid, height=h + 1.8, radius=1.0, facts={"accent": cn})


def ufo(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    hull = b.mat(f"{pid}_hull", preset="chrome")
    dome = b.mat(f"{pid}_dome", "#7fffd4", preset="glass", opacity=0.6)
    lc = rng.choice([("green", "#60ff90"), ("magenta", "#ff40c0"), ("cyan", "#40e0ff")])
    lamp = b.mat(f"{pid}_lamp", lc[1], emissive=lc[1], emissive_intensity=3.0, unlit=True)
    b.part(f"{pid}_disc", sph(1.6), hull, root, (0, 2.0, 0), scale=(1, 0.22, 1))
    b.part(f"{pid}_dome", sph(0.8), dome, root, (0, 2.3, 0), scale=(1, 0.9, 1))
    for i in range(8):
        a = math.radians(i * 45)
        b.part(f"{pid}_lamp{i}", sph(0.09), lamp, root, (1.35 * math.cos(a), 1.95, 1.35 * math.sin(a)), shadows=False)
    return Prop("ufo", f"chrome flying saucer with {lc[0]} lights", pid, height=3.0, radius=1.6, facts={"lights": lc[0]})


def planet(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0, ring=None):
    cn, ch = rng.choice([("orange", "#d9822b"), ("blue", "#3b6fd0"), ("red", "#b5402f"), ("teal", "#2a9d8f"), ("lavender", "#a58bd0")])
    ring = rng.random() < 0.5 if ring is None else ring
    root = _root(b, pid, parent, pos, ry)
    m = b.mat(f"{pid}_surface", ch, roughness=0.9)
    r = rng.uniform(1.0, 1.8)
    b.part(f"{pid}_sphere", sph(r, 64), m, root, (0, r, 0))
    if ring:
        rm = b.mat(f"{pid}_ring", "#e8d8b0", roughness=0.8)
        b.part(f"{pid}_ring", torus(r * 1.7, r * 0.05), rm, root, (0, r, 0), (20, 0, 15), scale=(1, 0.25, 1))
        b.part(f"{pid}_ring2", torus(r * 1.45, r * 0.04), b.mat(f"{pid}_ring2m", "#b89c70", roughness=0.8), root, (0, r, 0), (20, 0, 15), scale=(1, 0.25, 1))
    return Prop("planet", f"{cn} planet" + (" with rings" if ring else ""), pid, height=2 * r, radius=r * (1.8 if ring else 1.0), facts={"color": cn, "ring": ring})


def trophy(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    gold = b.mat(f"{pid}_gold", preset="gold")
    base = b.mat(f"{pid}_base", "#2a2a2e", roughness=0.4)
    b.part(f"{pid}_base", rbox(0.4, 0.1, 0.4, 0.02), base, root, (0, 0.05, 0))
    b.part(f"{pid}_stem", cyl(0.3, 0.04, 16), gold, root, (0, 0.25, 0))
    b.part(f"{pid}_knot", sph(0.07), gold, root, (0, 0.4, 0))
    b.part(f"{pid}_cup", cyl(0.3, 0.17, 28), gold, root, (0, 0.6, 0), scale=(1, 1, 1))
    b.part(f"{pid}_bowl", sph(0.17), gold, root, (0, 0.45, 0), scale=(1, 0.8, 1))
    for s in (-1, 1):
        b.part(f"{pid}_handle_{s}", torus(0.09, 0.015), gold, root, (s * 0.2, 0.62, 0), (90, 0, 0))
    return Prop("trophy", "golden trophy cup", pid, height=0.8, radius=0.25)


def balloons(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    n = rng.randint(3, 5)
    names = []
    str_m = b.mat(f"{pid}_string", "#dddddd", roughness=0.5)
    for i in range(n):
        cn, ch = pick_color(rng)
        names.append(cn)
        m = b.mat(f"{pid}_b{i}", ch, preset="glossy_plastic", roughness=0.15)
        x, z = rng.uniform(-0.5, 0.5), rng.uniform(-0.4, 0.4)
        h = rng.uniform(1.8, 2.6)
        b.part(f"{pid}_balloon{i}", sph(0.32), m, root, (x, h, z), scale=(1, 1.2, 1))
        b.part(f"{pid}_knot{i}", cone(0.08, 0.04, 8), m, root, (x, h - 0.43, z), (180, 0, 0))
        b.part(f"{pid}_line{i}", cyl(h - 0.4, 0.004, 4), str_m, root, (x / 2, (h - 0.4) / 2, z / 2), (0, 0, 0))
    return Prop("balloons", f"bunch of {' and '.join(sorted(set(names))[:2])} balloons", pid, height=3.0, radius=0.7, facts={"count": n})


def mushroom(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    cn, ch = rng.choice([("red", "#c8281e"), ("orange", "#e0701a"), ("brown", "#8a5a36")])
    root = _root(b, pid, parent, pos, ry)
    cap_m = b.mat(f"{pid}_cap", ch, roughness=0.5)
    st = b.mat(f"{pid}_stem", "#f1e8d4", roughness=0.8)
    dot = b.mat(f"{pid}_dot", "#fbf7ee", roughness=0.6)
    s = rng.uniform(0.8, 1.6)
    b.part(f"{pid}_stem", cyl(0.5 * s, 0.12 * s, 16), st, root, (0, 0.25 * s, 0))
    b.part(f"{pid}_cap", sph(0.4 * s), cap_m, root, (0, 0.5 * s, 0), scale=(1, 0.6, 1))
    if cn == "red":
        for i, (x, z) in enumerate([(0.2, 0.15), (-0.15, 0.22), (0.05, -0.28), (-0.25, -0.1)]):
            b.part(f"{pid}_dot{i}", sph(0.05 * s), dot, root, (x * s, 0.7 * s - (x * x + z * z) * 0.6 * s, z * s))
    return Prop("mushroom", f"{cn} mushroom", pid, height=0.8 * s, radius=0.4 * s, facts={"color": cn})


def cactus(b, pid, rng, parent=None, pos=(0, 0, 0), ry=0):
    root = _root(b, pid, parent, pos, ry)
    g = b.mat(f"{pid}_green", rng.choice(["#3a8a4a", "#4a9a52", "#2f7a46"]), roughness=0.8)
    pot = b.mat(f"{pid}_pot", "#b5603a", roughness=0.9)
    h = rng.uniform(0.8, 1.6)
    b.part(f"{pid}_pot", cyl(0.2, 0.22, 20), pot, root, (0, 0.1, 0))
    b.part(f"{pid}_trunk", cap(h, 0.16), g, root, (0, 0.2 + h / 2 + 0.16, 0))
    for s in (-1, 1):
        y = 0.2 + h * rng.uniform(0.4, 0.6)
        b.part(f"{pid}_armh_{s}", cap(0.2, 0.08), g, root, (s * 0.26, y, 0), (0, 0, 90))
        b.part(f"{pid}_arm_{s}", cap(rng.uniform(0.25, 0.4), 0.08), g, root, (s * 0.38, y + 0.2, 0))
    return Prop("cactus", "potted cactus", pid, height=h + 0.6, radius=0.4)


PROPS = {
    "car": (car, 5), "human": (human, 6), "chair": (chair, 2), "table": (table, 2), "sofa": (sofa, 2), "bed": (bed, 1),
    "bookshelf": (bookshelf, 1), "desk": (desk, 1), "floor_lamp": (floor_lamp, 2), "desk_lamp": (desk_lamp, 1),
    "plant_pot": (plant_pot, 1), "mug": (mug, 1), "teapot": (teapot, 1), "bottle": (bottle, 1), "vase": (vase, 1),
    "cupcake": (cupcake, 1), "tree": (tree, 3), "house": (house, 3), "skyscraper": (skyscraper, 2),
    "street_lamp": (street_lamp, 1), "bench": (bench, 1), "rock": (rock, 1), "snowman": (snowman, 1),
    "windmill": (windmill, 1), "lighthouse": (lighthouse, 1), "barrel_stack": (barrel_stack, 1), "crates": (crates, 1),
    "traffic_cone": (traffic_cone, 1), "hydrant": (hydrant, 1), "robot": (robot, 2), "rocket": (rocket, 2),
    "ufo": (ufo, 1), "planet": (planet, 1), "trophy": (trophy, 1), "balloons": (balloons, 1), "mushroom": (mushroom, 1),
    "cactus": (cactus, 1),
}
