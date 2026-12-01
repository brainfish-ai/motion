"""Node builder: groups of flat polygons, written as scene or prefab nodes."""
import math, zlib
from ink import ink as _ink, R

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
        node = {"parent": self.id, "color": color, "mesh": {"geometry": {"shape": {"polygon": pts}}, "material": "flat"}}
        if layer:
            node["layer"] = layer
        self.out[self._id(tag)] = node

    def ink(self, pts, w=0.04, seed=None, color=INK, layer=0, **kw):
        if len(pts) < 2:
            return
        sd = seed if seed is not None else zlib.crc32(f"{self.id}/{self.n}".encode()) % 9973
        pts = [tuple(p) for p in pts]
        if len(pts) > 6 and math.dist(pts[0], pts[-1]) < 1e-3:
            # A closed loop would fill solid: draw it as two overlapping strokes.
            h = len(pts) // 2
            self.fill(_ink(pts[: h + 2], w, sd, **kw), color, layer, "i")
            self.fill(_ink(pts[h:], w, sd + 1, **kw), color, layer, "i")
            return
        self.fill(_ink(pts, w, sd, **kw), color, layer, "i")

    def circle(self, x, y, r, color, layer=0):
        if not _keep():
            return
        x = -x if self.mx else x
        node = {"parent": self.id, "color": color, "transform": {"position": [R(x), R(y), 0]},
                "mesh": {"geometry": {"shape": {"circle": R(r)}}, "material": "flat"}}
        if layer:
            node["layer"] = layer
        self.out[self._id("c")] = node

    def ellipse(self, x, y, rx, ry, color, layer=0, rot=0):
        if not _keep():
            return
        x, rot = (-x, -rot) if self.mx else (x, rot)
        node = {"parent": self.id, "color": color, "transform": {"position": [R(x), R(y), 0]},
                "mesh": {"geometry": {"shape": {"ellipse": [R(rx * 2), R(ry * 2)]}}, "material": "flat"}}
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
