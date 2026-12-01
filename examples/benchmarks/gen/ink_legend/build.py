"""Node builder: groups of fills and brush strokes, written as scene or prefab nodes."""
import math, random, zlib
from ink import R

INK = "#170b08"
# Head drawing split: "all", "base" (no expression features) or "face" (features only).
MODE = {"part": "all", "feat": 0}

def feature(fn):
    def wrap(*a, **k):
        MODE["feat"] += 1
        try:
            return fn(*a, **k)
        finally:
            MODE["feat"] -= 1
    return wrap

def _keep():
    p = MODE["part"]
    return p == "all" or (p == "base") == (MODE["feat"] == 0)
FINE = "#4d140a"

# Fill materials: paper grain on big set pieces, watercolour wash on the rest,
# with the texture repeated so its grain stays about the same size on screen.
MATERIALS = set()

def wash(pts):
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    kind = "paper" if w * h > 24 else "wash"
    step = 6.0 if kind == "paper" else 3.0
    rep = lambda v: min(8, 1 << max(0, round(math.log2(max(v / step, 1)))))
    name = f"{kind}{rep(w)}x{rep(h)}"
    MATERIALS.add(name)
    return name

class G:
    """A group of nodes. Ids are local; `out` is the shared node dict."""
    def __init__(self, out, gid, parent=None, layer=0, pos=None, scale=None, rot=None, opacity=None, clip=None, mx=False):
        self.out, self.id, self.n, self.mx = out, gid, 0, mx
        node = {}
        if parent:
            node["parent"] = parent
        if layer:
            node["layer"] = layer
        t = {}
        if pos is not None:
            t["position"] = [R(v) for v in (list(pos) + [0, 0, 0])[:3]]
        if scale is not None:
            s = scale if isinstance(scale, (list, tuple)) else [scale, scale, 1]
            t["scale"] = [R(v) for v in (list(s) + [1])[:3]]
        if rot is not None:
            t["rotation"] = [0, 0, R(rot)]
        if t:
            node["transform"] = t
        if opacity is not None:
            node["opacity"] = opacity
        if clip:
            node["clip"] = clip
        out[gid] = node

    def _id(self, tag):
        self.n += 1
        return f"{self.id}_{tag}{self.n}"

    def m(self, pts):
        return [[-p[0], p[1]] for p in pts][::-1] if self.mx else pts

    def fill(self, pts, color, layer=0, tag="f"):
        if len(pts) < 3 or not _keep():
            return
        pts = self.m(pts)
        node = {"parent": self.id, "color": color, "mesh": {"geometry": {"shape": {"polygon": pts}}, "material": wash(pts)}}
        if layer:
            node["layer"] = layer
        self.out[self._id(tag)] = node

    def ink(self, pts, w=0.04, seed=None, color=INK, layer=0, taper=(0.15, 0.2), wobble=0.006, smooth=True, press=0.3):
        """A native brush stroke: tapered, pressure-varied, wobbling, bristle-textured."""
        if len(pts) < 2 or not _keep():
            return
        sd = seed if seed is not None else zlib.crc32(f"{self.id}/{self.n}".encode()) % 9973
        pts = [[R(p[0]), R(p[1])] for p in pts]
        if self.mx:
            pts = [[-p[0], p[1]] for p in pts]
        rng = random.Random(sd)
        shape = {"line": pts, "stroke": R(w)}
        if smooth and len(pts) > 2:
            shape["smooth"] = True
        if taper[0] or taper[1]:
            shape["taper"] = [R(taper[0]), R(taper[1])]
        if press:
            shape["pressure"] = [R(1 + press * rng.uniform(-1, 1)) for _ in range(3)]
        if wobble:
            shape["wobble"] = R(min(1.0, wobble * 40))
            shape["seed"] = sd
        node = {"parent": self.id, "color": color, "mesh": {"geometry": {"shape": shape}, "material": "ink"}}
        if layer:
            node["layer"] = layer
        self.out[self._id("i")] = node

    def circle(self, x, y, r, color, layer=0):
        if not _keep():
            return
        x = -x if self.mx else x
        node = {"parent": self.id, "color": color, "transform": {"position": [R(x), R(y), 0]},
                "mesh": {"geometry": {"shape": {"circle": R(r)}}, "material": wash([[x - r, y - r], [x + r, y + r]])}}
        if layer:
            node["layer"] = layer
        self.out[self._id("c")] = node

    def ellipse(self, x, y, rx, ry, color, layer=0, rot=0):
        if not _keep():
            return
        x, rot = (-x, -rot) if self.mx else (x, rot)
        node = {"parent": self.id, "color": color, "transform": {"position": [R(x), R(y), 0]},
                "mesh": {"geometry": {"shape": {"ellipse": [R(rx * 2), R(ry * 2)]}}, "material": wash([[x - rx, y - ry], [x + rx, y + ry]])}}
        if rot:
            node["transform"]["rotation"] = [0, 0, R(rot)]
        if layer:
            node["layer"] = layer
        self.out[self._id("e")] = node

    def sub(self, tag, layer=0, pos=None, rot=None, **kw):
        if self.mx:
            pos = None if pos is None else [-pos[0]] + list(pos[1:])
            rot = None if rot is None else -rot
        return G(self.out, f"{self.id}_{tag}", self.id, layer, pos=pos, rot=rot, mx=self.mx, **kw)
