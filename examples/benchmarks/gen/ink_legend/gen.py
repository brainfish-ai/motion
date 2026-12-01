"""Generates the ink-legend benchmark scene."""
import json, math, sys
from ink import blob, rect, smooth_poly, arc, xf, R
from build import G, INK, FINE, MODE, wash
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
        self.lift = 0.0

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

    def actor(self, parent, who, x, y, s=1.0, exprs=(("neutral", 0),), pose="stand", robe=None, sick=False, flip=False, layer=100, blink=True, bob=0.04, tilt=None, head_only=False, nod=None,
              gest=(), walk=0.0, talk=(), legs=False, lift=True, arm_front=4):
        """A character. `gest`: (t, side, shoulder, elbow) arm poses in degrees
        (side -1 is the actor's right arm); `walk`: step period in seconds
        (arms swing, legs step); `talk`: (t0, t1) windows where the mouth
        morphs through speech shapes."""
        # Close-ups sit with the head just above the frame centre.
        if lift and s >= 2.2 and not head_only and parent is self.rig:
            self.lift = R(0.4 - (y + 1.25 * s))
            y += self.lift
            if nod:
                nod = tuple((t, dx, dy) for t, dx, dy in nod)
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
                                                 "layer": arm_front if any(g_[1] == side and abs(g_[2]) > 45 for g_ in gest) else 4 if pose in cast.FRONT else -1,
                                                 "transform": {"position": [R(side * sx), -0.5, 0], "rotation": [0, 0, ang]}}
            if legs or walk:
                rb = robe or who
                nodes[f"{aid}_legs"] = {"use": prefab(f"legs_{rb}", lambda g: cast.legs(g, rb)), "parent": aid}
            arm_tracks(self, aid, pose, gest, walk, legs or walk)
        hd = G(nodes, f"{aid}_hd", aid, 20, pos=(0, 1.25 if not head_only else 0))
        nodes[f"{aid}_hb"] = {"use": head_prefab(who, "neutral", sick, part="base"), "parent": hd.id}
        if talk:
            mouth_y, mouth_w = mouth_spot(who, sick)
            mid = prefab(f"talk_{who}", lambda g: cast.talk_mouth(g, mouth_y, mouth_w))
            nodes[f"{aid}_talk"] = {"use": mid, "parent": hd.id}
            talk_track(self, f"{aid}_talk.p_talk1", talk)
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

def mouth_spot(who, sick=False):
    """Where a head draws its mouth (head-local y, half width)."""
    scratch = {}
    cast.MOUTH.clear()
    if who == "conqueror":
        cast.head_conqueror(G(scratch, "x"), "neutral", sick=sick)
    else:
        cast.HEADS[who](G(scratch, "x"), "neutral")
    return cast.MOUTH.get("at", (-0.55, 0.22))

def talk_track(sh, target, windows):
    """Syllable-paced mouth shapes inside each (t0, t1) window (shot-relative)."""
    import random
    rng = random.Random(len(tracks))
    k = [{"t": 0, "value": 0}]
    for t0, t1 in windows:
        t, a = sh.t0 + t0, sh.t0 + t1
        k.append({"t": R(t), "value": 0})
        while t + 0.16 < a:
            t += rng.uniform(0.11, 0.2)
            k.append({"t": R(t), "value": R(rng.choice((1, 1, 2, 3, 0.3, 1.6, 2.5)))})
        k.append({"t": R(a), "value": 0})
    track(target, "morph", k)

def arm_tracks(sh, aid, pose, gest, walk, legs):
    """Bone tracks for gestures and walk cycles on an actor's rigged arms/legs."""
    by = {}
    for t, side, a_sh, a_el in gest:
        by.setdefault(side, []).append((t, a_sh, a_el))
    for side, keys in by.items():
        base = f"{aid}_arm{side + 1}"
        keys = [(0, 0, 0)] + sorted(keys) if keys[0][0] > 0 else sorted(keys)
        sp = {"stiffness": 170, "damping": 12}
        track(f"{base}.sh", "rotation", [{"t": R(sh.t0 + t), "value": [0, 0, R(a)]} for t, a, _ in keys], spring=sp)
        track(f"{base}.el", "rotation", [{"t": R(sh.t0 + t), "value": [0, 0, R(e)]} for t, _, e in keys], spring=sp)
    if walk:
        n = max(2, int((sh.t1 - sh.t0) / walk))
        for side in (-1, 1):
            if side in by:
                continue
            base = f"{aid}_arm{side + 1}"
            ks = [{"t": R(sh.t0 + j * walk), "value": [0, 0, R(14 * side * (1 if j % 2 else -1))]} for j in range(n + 1)]
            track(f"{base}.sh", "rotation", ks, curve="smooth")
            track(f"{base}.el", "rotation", [{"t": R(sh.t0 + j * walk), "value": [0, 0, R(side * (12 if j % 2 else 4))]} for j in range(n + 1)], curve="smooth")
        if legs:
            for k in (0, 1):
                ph = 1 if k else -1
                track(f"{aid}_legs.hip{k}", "rotation", [{"t": R(sh.t0 + j * walk), "value": [0, 0, R(18 * ph * (1 if j % 2 else -1))]} for j in range(n + 1)], curve="smooth")
                track(f"{aid}_legs.knee{k}", "rotation", [{"t": R(sh.t0 + j * walk + walk * 0.5), "value": [0, 0, R(-30 if (j + k) % 2 else -4)]} for j in range(n + 1)], curve="smooth")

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

# Whip pans on the story's scene changes. Shots sit SPACING apart, so a
# 0.6 frame-height swing streaks the set edge into the gap between them.
WHIPS = {1, 8, 12, 18, 23, 28, 37, 40, 43}

def shot_spec(sh):
    spec = {"name": f"shot{sh.i}", "duration": round(sh.t1 - sh.t0, 6),
            "camera": {"projection": "orthographic", "ortho_height": 19.2, "position": [sh.x, 0, 10], "target": [sh.x, 0, 0]}}
    if sh.i in WHIPS:
        spec["transition"] = {"whip": {"duration": 0.32, "angle": 0, "distance": 0.6}}
    return spec

def fold_variants(prefabs, users):
    """Prefabs that differ only in colours become one prefab with colour
    params (`"color": "=c0"`); placements pass their colours as `params`."""
    import re
    hexc = re.compile(r"^#[0-9a-fA-F]{6}$")
    def colours(v, out):
        if isinstance(v, dict):
            for x in v.values():
                colours(x, out)
        elif isinstance(v, list):
            for x in v:
                colours(x, out)
        elif isinstance(v, str) and hexc.match(v):
            out.append(v)
        return out
    def skeleton(v):
        return re.sub(r'"#[0-9a-fA-F]{6}"', '"#"', json.dumps(v, sort_keys=True))
    groups = {}
    for name in sorted(prefabs):
        groups.setdefault(skeleton(prefabs[name]), []).append(name)
    renames = {}
    for names in groups.values():
        if len(names) < 2:
            continue
        cols = {n: colours(prefabs[n], []) for n in names}
        base = names[0]
        diff = [k for k in range(len(cols[base])) if len({cols[n][k] for n in names}) > 1]
        # One param per distinct colour tuple position, shared where a colour
        # changes the same way everywhere.
        keyof = {k: tuple(cols[n][k] for n in names) for k in diff}
        pid = {}
        for k in diff:
            pid.setdefault(keyof[k], f"c{len(pid)}")
        it = iter(range(10 ** 9))
        def sub(v):
            if isinstance(v, dict):
                return {a: sub(b) for a, b in v.items()}
            if isinstance(v, list):
                return [sub(b) for b in v]
            if isinstance(v, str) and hexc.match(v):
                k = next(it)
                return "=" + pid[keyof[k]] if k in keyof else v
            return v
        tpl = sub(prefabs[base])
        tpl["params"] = {p_: cols[base][diff[[keyof[k] for k in diff].index(t)]] for t, p_ in pid.items()}
        prefabs[base] = tpl
        for n in names[1:]:
            renames[n] = (base, {p_: t[names.index(n)] for t, p_ in pid.items()})
            del prefabs[n]
    for node in users:
        u = node.get("use")
        if u in renames:
            node["use"], params = renames[u]
            node["params"] = params
    return len(renames)

def materials():
    import re
    from build import MATERIALS
    MATERIALS.add("wash1x1")
    mats = {"caption": {"color": "#ffe21a", "unlit": True},
            "ink": {"color": "#ffffff", "unlit": True, "map": {"texture": "dry"}}}
    for name in sorted(MATERIALS):
        kind, nx, ny = re.fullmatch(r"([a-z]+)(\d+)x(\d+)", name).groups()
        mats[name] = {"color": "#ffffff", "unlit": True, "map": {"texture": kind, "repeat": [int(nx), int(ny)]}}
    return mats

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
    folded = fold_variants(prefabs, list(nodes.values()) + [n for p_ in prefabs.values() for n in p_["nodes"].values()])
    print("folded", folded, "prefab variants into colour params", file=sys.stderr)
    for tr in tracks.values():
        for k in tr["keyframes"]:
            k["t"] = min(k["t"], DUR)
    scene = {
        "version": "0.1",
        "meta": {"title": "ink-legend: hand-inked 2D history short (vertical)",
                 "description": "Recreation of a viral AI-generated hand-inked history short: the legend of Xi Shi told in 45 shots with original caricatures, brush ink on paper and watercolour, bone-rigged arms and legs, morphing mouths, whip pans, expression swaps, parallax pushes and outlined captions (104.85 s, 1080x1920)."},
        "canvas": {"width": 1080, "height": 1920, "fps": FPS},
        "camera": {"projection": "orthographic", "ortho_height": 19.2, "position": [0, 0, 10], "target": [0, 0, 0]},
        "environment": {"background": {"solid": "#170b08"}},
        "textures": {"paper": {"src": "paper(0.35)"}, "wash": {"src": "watercolor(0.3)"}, "dry": {"src": "bristle(0.35)"}},
        "materials": materials(),
        "post": {"bloom": 0.25, "bloom_threshold": 0.9, "vignette": 0.35, "grain": 0.22, "chromatic_aberration": 0.12, "tone_mapping": "none"},
        "prefabs": prefabs,
        "nodes": nodes,
        "timeline": {"duration": DUR, "loop": "once", "tracks": tracks},
        "shots": [shot_spec(sh) for sh in SHOTS],
        # The narration isn't shipped: a silent placeholder track keeps the
        # export's audio stream; swap in your own voiceover WAV.
        "audio": [{"src": "silence"}],
    }
    return scene
