"""Generates the ink-legend benchmark scene."""
import json, math, sys
from ink import blob, rect, smooth_poly, arc, xf, R
from build import G, INK, FINE, MODE
import cast
from cast import *
import sets as S
import script

FPS = 24
DUR = 104.875  # 2517 frames at 24 fps

def snap(t):
    return round(t * FPS) / FPS
SPACING = 40.0
nodes, prefabs, tracks = {}, {}, {}

def track(target, prop, kfs, **kw):
    tracks[f"k{len(tracks)}"] = {"target": target, "property": prop, "keyframes": kfs, **kw}

def show(target, t0, t1, fade=0.0):
    """Opacity 1 on [t0, t1), 0 outside."""
    e = 0.002
    k = []
    if t0 > e:
        k += [{"t": 0, "value": 0}, {"t": R(t0 - e), "value": 0}]
    k.append({"t": R(max(0, t0)), "value": 1})
    if t1 < DUR:
        k += [{"t": R(t1 - e), "value": 1}, {"t": R(t1), "value": 0}]
    track(target, "opacity", k)

def prefab(name, draw):
    if name not in prefabs:
        tpl = {}
        draw(G(tpl, "p"))
        prefabs[name] = {"nodes": tpl}
    return name

def head_prefab(who, expr, sick=False, part="face"):
    """A head's expression features ("face") or everything else ("base")."""
    def draw(g):
        MODE["part"] = part
        try:
            if who == "conqueror":
                cast.head_conqueror(g, expr, sick=sick)
            else:
                cast.HEADS[who](g, expr)
        finally:
            MODE["part"] = "all"
    name = f"head_{who}{'_sick' if sick else ''}_" + (expr if part == "face" else "base")
    return prefab(name, draw)

def body_prefab(robe):
    return prefab(f"body_{robe}", lambda g: cast.body(g, robe))

def arm_prefab(robe, side, kind):
    return prefab(f"arm_{robe}_{'l' if side < 0 else 'r'}_{kind}", lambda g: cast.arm(g, robe, side, kind))

class Shot:
    def __init__(self, i, t0, t1):
        self.i, self.t0, self.t1 = i, t0, t1
        self.x = i * SPACING
        self.root = G(nodes, f"s{i}", pos=(self.x, 0))
        self.rig = self.root.sub("rig")
        self.n = 0

    def move(self, s0=1.0, s1=1.06, p0=(0, 0), p1=(0, 0), ease="ease_in_out_sine", pivot=(0, 0)):
        """Camera move as a rig transform: scale about `pivot` and pan."""
        def pos(s, p):
            return [R(-pivot[0] * (s - 1) + p[0]), R(-pivot[1] * (s - 1) + p[1]), 0]
        track(self.rig.id, "scale", [{"t": R(self.t0), "value": [s0, s0, 1], "easing": ease}, {"t": R(self.t1), "value": [s1, s1, 1]}])
        track(self.rig.id, "position", [{"t": R(self.t0), "value": pos(s0, p0), "easing": ease}, {"t": R(self.t1), "value": pos(s1, p1)}])

    def layer(self, tag, depth=0, drift=(0, 0), layer=0, pos=None, scale=None):
        """A parallax layer under the rig that drifts by `drift` over the shot."""
        g = self.rig.sub(tag, layer=layer, pos=pos, scale=scale)
        if drift != (0, 0):
            p = list(pos or (0, 0))
            track(g.id, "position", [{"t": R(self.t0), "value": [R(p[0]), R(p[1]), 0], "easing": "ease_in_out_sine"}, {"t": R(self.t1), "value": [R(p[0] + drift[0]), R(p[1] + drift[1]), 0]}])
        return g

    def actor(self, parent, who, x, y, s=1.0, exprs=(("neutral", 0),), pose="stand", robe=None, sick=False, flip=False, layer=100, blink=True, bob=0.04, tilt=None, head_only=False, nod=None):
        self.n += 1
        aid = f"{parent.id}_a{self.n}"
        a = G(nodes, aid, parent.id, layer, pos=(x, y), scale=[(-s if flip else s), s, 1])
        if not head_only:
            rb = robe or who
            nodes[f"{aid}_body"] = {"use": body_prefab(rb), "parent": aid}
            sx = cast.shoulder(rb)
            for side, ang in zip((-1, 1), cast.POSES[pose]):
                kind = "fist" if pose == "fist" and side < 0 else "point" if pose == "point" and side < 0 else "open"
                nodes[f"{aid}_arm{side + 1}"] = {"use": arm_prefab(rb, side, kind), "parent": aid,
                                                 "layer": 4 if pose in cast.FRONT else -1,
                                                 "transform": {"position": [R(side * sx), -0.5, 0], "rotation": [0, 0, ang]}}
        hd = G(nodes, f"{aid}_hd", aid, 20, pos=(0, 1.25 if not head_only else 0))
        nodes[f"{aid}_hb"] = {"use": head_prefab(who, "neutral", sick, part="base"), "parent": hd.id}
        # Expression timeline (shot-relative), with blinks added on calm faces.
        ex = [(e, self.t0 + t) for e, t in exprs]
        if blink:
            span = self.t1 - self.t0
            calm = {"neutral", "smug", "sad"}
            add = []
            for k, (e, t) in enumerate(ex):
                te = ex[k + 1][1] if k + 1 < len(ex) else self.t1
                if e in calm and te - t > 1.2:
                    add.append(("blink", t + (te - t) * 0.55, e))
            for b in add:
                ex.append(("blink", b[1]))
                ex.append((b[2], b[1] + 0.12))
            ex.sort(key=lambda v: v[1])
        kinds = []
        for e, _ in ex:
            if e not in kinds:
                kinds.append(e)
        for e in kinds:
            hid = f"{aid}_h_{e}"
            nodes[hid] = {"use": head_prefab(who, e, sick), "parent": hd.id}
            k = []
            for j, (e2, t) in enumerate(ex):
                on = 1 if e2 == e else 0
                if j == 0:
                    k.append({"t": 0, "value": on})
                else:
                    k += [{"t": R(t - 0.002), "value": k[-1]["value"]}, {"t": R(t), "value": on}]
            if any(v["value"] == 0 for v in k):
                track(hid, "opacity", k)
        # Breathing bob and head tilts.
        if bob:
            ks = []
            n = max(2, int((self.t1 - self.t0) / 0.9) + 1)
            for j in range(n + 1):
                t = self.t0 + (self.t1 - self.t0) * j / n
                ks.append({"t": R(t), "value": [0, R((1.25 if not head_only else 0) + bob * math.sin(j * 2.1)), 0]})
            track(hd.id, "position", ks, curve="smooth")
        if tilt:
            track(hd.id, "rotation", [{"t": R(self.t0 + t), "value": [0, 0, a_]} for t, a_ in tilt], spring={"stiffness": 180, "damping": 9})
        if nod:
            track(aid, "position", [{"t": R(self.t0 + t), "value": [R(x + dx), R(y + dy), 0]} for t, dx, dy in nod], spring={"stiffness": 160, "damping": 10})
        return a

def captions():
    shots = SHOTS
    for j, (t0, t1, text) in enumerate(script.chunks()):
        # The shot on screen at the chunk's start.
        si = max(k for k, s in enumerate(shots) if s.t0 <= t0 + 1e-6)
        sh = shots[si]
        t1 = min(t1, sh.t1)
        cid = f"cap{j}"
        nodes[cid] = {"parent": sh.root.id, "layer": 900, "transform": {"position": [0, -4.4, 0]},
                      "text": {"content": text, "font": "display_black", "size": 0.62, "material": "caption", "max_width": 9.6,
                               "stroke": {"color": INK, "width": 0.075}}}
        show(cid, t0, t1)
        track(cid, "color", [{"t": R(t0), "value": "#8a7a1a"}, {"t": R(t0 + 0.12), "value": "#ffe21a"}])

SHOTS = []

def build():
    import shots as P
    S.PREFAB = prefab
    for i, (t0, fn) in enumerate(P.PLAN):
        t1 = P.PLAN[i + 1][0] if i + 1 < len(P.PLAN) else DUR
        sh = Shot(i, snap(t0), snap(t1))
        SHOTS.append(sh)
    for sh, (_, fn) in zip(SHOTS, P.PLAN):
        fn(sh)
    captions()
    for tr in tracks.values():
        for k in tr["keyframes"]:
            k["t"] = min(k["t"], DUR)
    scene = {
        "version": "0.1",
        "meta": {"title": "ink-legend: hand-inked 2D history short (vertical)",
                 "description": "Recreation of a viral AI-generated hand-inked history short: the legend of Xi Shi told in 45 shots with original caricatures, variable-width ink, expression swaps, parallax pushes and outlined captions (104.85 s, 1080x1920)."},
        "canvas": {"width": 1080, "height": 1920, "fps": FPS},
        "camera": {"projection": "orthographic", "ortho_height": 19.2, "position": [0, 0, 10], "target": [0, 0, 0]},
        "environment": {"background": {"solid": "#170b08"}},
        "materials": {"flat": {"color": "#ffffff", "unlit": True}, "caption": {"color": "#ffe21a", "unlit": True}},
        "post": {"bloom": 0.25, "bloom_threshold": 0.9, "vignette": 0.35, "grain": 0.22, "chromatic_aberration": 0.12, "tone_mapping": "none"},
        "prefabs": prefabs,
        "nodes": nodes,
        "timeline": {"duration": DUR, "loop": "once", "tracks": tracks},
        "shots": [{"name": f"shot{sh.i}", "duration": round(sh.t1 - sh.t0, 6),
                   "camera": {"projection": "orthographic", "ortho_height": 19.2, "position": [sh.x, 0, 10], "target": [sh.x, 0, 0]}} for sh in SHOTS],
    }
    return scene
