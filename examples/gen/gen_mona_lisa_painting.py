"""Writes the Mona Lisa demo's painting mesh and its head weights.

- apps/docs/public/showcase/mona-lisa/painting.glb: the painting as a flat
  sheet (3 units tall) with the two eye-socket openings
  (mona_lisa_sockets.json5) cut out. Unlike a plain quad it is tessellated
  around the head, so a procedural rig (`mesh.skin`) can turn the head.
- examples/ts/mona-lisa-head.ts: one weight per vertex (0 = stays with the
  painting, 1 = moves rigidly with the head bone) as base64 bytes, read by
  examples/ts/mona-lisa-eyes.ts.

The weight is 1 over her face (eyes, nose, mouth, so the eye openings and the
3D eyeballs behind them move together) and fades smoothly to 0 across her
hair, neck and the landscape around her, so a turn bends the painting
without a seam.

Her head is not flat: each vertex is pushed toward the viewer by the height
map in mona_lisa_depth.png (baked by gen_mona_lisa_depth.py), so when the head
bone turns, nods or tilts, her nose, cheeks, brow and hair move at different
rates, like a head in 3D. Around each eye opening the surface is levelled to
one depth so the eyeball sits just behind the whole rim. Every displaced vertex
is also pulled toward the camera axis by the perspective it gained, so at rest
the picture looks exactly as painted from the scene camera.

Usage: python3 examples/gen/gen_mona_lisa_painting.py   (needs numpy, scipy, pillow)
"""
import base64, json, math, os, struct
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import Delaunay

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
GLB = os.path.join(ROOT, "apps/docs/public/showcase/mona-lisa/painting.glb")
TS = os.path.join(ROOT, "examples/ts/mona-lisa-head.ts")
DEPTH = os.path.join(HERE, "mona_lisa_depth.png")
CAM_Z = 5.6  # the scene camera's distance (examples/ts/mona-lisa-eyes.ts)
EYES = {"l": (1568, 1323), "r": (1932, 1320)}  # eye centres, image px (as in the scene)

IMG_W, IMG_H = 3840, 5723  # original C2RMF scan, the space all pixel numbers use
PH = 3.0
PW = PH * IMG_W / IMG_H


def px2w(px, py):
    return np.stack([(np.asarray(px) / IMG_W - 0.5) * PW, (0.5 - np.asarray(py) / IMG_H) * PH], -1)


def w2px(p):
    return (p[..., 0] / PW + 0.5) * IMG_W, (0.5 - p[..., 1] / PH) * IMG_H


# Face core (weight 1) and the band where the weight fades to 0, in image px.
FACE = dict(cx=1745.0, cy=1560.0, ax=330.0, up=470.0, down=560.0)
FADE_OUT = 2.05  # weight reaches 0 at this multiple of the core ellipse


def head_weight(p):
    x, y = w2px(p)
    dx = (x - FACE["cx"]) / FACE["ax"]
    dy = (y - FACE["cy"]) / np.where(y < FACE["cy"], FACE["up"], FACE["down"])
    q = np.sqrt(dx * dx + dy * dy)
    t = np.clip((FADE_OUT - q) / (FADE_OUT - 1.0), 0.0, 1.0)
    return t * t * t * (t * (t * 6 - 15) + 10)  # smootherstep: no kink at either edge


def load_height():
    """Bilinear lookup into mona_lisa_depth.png: world xy -> height (world units, toward the viewer)."""
    im = Image.open(DEPTH)
    box = [float(v) for v in im.text["box"].split(",")]
    step, zmax = float(im.text["step"]), float(im.text["z_max"])
    H = np.asarray(im, np.float64) / 65535 * zmax

    def height(p):
        x, y = w2px(p)
        return ndimage.map_coordinates(H, [(y - box[1]) / step, (x - box[0]) / step], order=1, mode="constant", cval=0.0)

    return height


def in_poly(pts, poly):
    x, y = pts[:, 0], pts[:, 1]
    inside = np.zeros(len(pts), bool)
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        inside ^= ((yi > y) != (yj > y)) & (x < (xj - xi) * (y - yi) / (yj - yi + 1e-300) + xi)
        j = i
    return inside


def main():
    sockets = json.load(open(os.path.join(HERE, "mona_lisa_sockets.json5")))
    verts, tris = [], []

    def add(pts):
        base = sum(len(v) for v in verts)
        verts.append(np.asarray(pts, float))
        return base

    # Around each opening: rings from the almond out to an ellipse, joined as
    # quad strips (so the opening's outline is kept exactly).
    outer_rings = []
    for side in ("l", "r"):
        hole = np.asarray(sockets[side], float)
        c = hole.mean(0)
        ang = np.arctan2(hole[:, 1] - c[1], hole[:, 0] - c[0])
        ell = c + np.stack([0.078 * np.cos(ang), 0.046 * np.sin(ang)], 1)
        rings = [hole + (ell - hole) * s for s in (0.0, 0.3, 0.62, 1.0)]
        n = len(hole)
        bases = [add(r) for r in rings]
        for a, b in zip(bases, bases[1:]):
            for i in range(n):
                i2 = (i + 1) % n
                tris += [[a + i, b + i, b + i2], [a + i, b + i2, a + i2]]
        outer_rings.append(rings[-1])

    # Everything else: Delaunay over a grid (finer around the head) and the
    # outer rings; triangles inside the rings are dropped.
    def grid(x0, x1, y0, y1, step):
        nx = max(1, round((x1 - x0) / step))
        ny = max(1, round((y1 - y0) / step))
        gx, gy = np.meshgrid(np.linspace(x0, x1, nx + 1), np.linspace(y0, y1, ny + 1))
        return np.stack([gx.ravel(), gy.ravel()], 1)

    coarse = grid(-PW / 2, PW / 2, -PH / 2, PH / 2, 0.125)
    hb = px2w([FACE["cx"] - FACE["ax"] * FADE_OUT, FACE["cx"] + FACE["ax"] * FADE_OUT],
              [FACE["cy"] - FACE["up"] * FADE_OUT, FACE["cy"] + FACE["down"] * FADE_OUT])
    fine = grid(max(hb[0, 0], -PW / 2), min(hb[1, 0], PW / 2), max(hb[1, 1], -PH / 2), min(hb[0, 1], PH / 2), 0.024)
    fine_box = (fine[:, 0].min() - 1e-6, fine[:, 0].max() + 1e-6, fine[:, 1].min() - 1e-6, fine[:, 1].max() + 1e-6)
    keep = ~((coarse[:, 0] > fine_box[0]) & (coarse[:, 0] < fine_box[1]) & (coarse[:, 1] > fine_box[2]) & (coarse[:, 1] < fine_box[3]))
    free = np.concatenate([coarse[keep], fine])
    # Keep grid points clear of the rings.
    for r in outer_rings:
        c = r.mean(0)
        big = c + (r - c) * 1.25
        free = free[~in_poly(free, big)]
    ring_pts = np.concatenate(outer_rings)
    pts = np.concatenate([free, ring_pts])
    tri = Delaunay(pts).simplices
    cent = pts[tri].mean(1)
    drop = np.zeros(len(tri), bool)
    for r in outer_rings:
        drop |= in_poly(cent, r)
    tri = tri[~drop]
    # Ring points were added to `verts` already; map Delaunay ring indices to them.
    base_free = add(free)
    ring_offsets = []
    off = 0
    for side_i in range(2):
        ring_offsets.append(sum(len(v) for v in verts[: 4 * side_i + 3]))
    n = len(outer_rings[0])

    def remap(i):
        if i < len(free):
            return base_free + i
        k = i - len(free)
        side_i, j = divmod(k, n)
        return ring_offsets[side_i] + j

    for t in tri:
        tris.append([remap(i) for i in t])

    P = np.concatenate(verts)
    T = np.asarray(tris, np.int64)
    # Counter-clockwise (front faces +z).
    a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
    cross = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    T[cross < 0] = T[cross < 0][:, [0, 2, 1]]
    area = np.abs(cross).sum() / 2
    holes = sum(abs(np.sum(h[:, 0] * np.roll(h[:, 1], -1) - np.roll(h[:, 0], -1) * h[:, 1])) / 2 for h in (np.asarray(sockets[s]) for s in "lr"))
    assert abs(area - (PW * PH - holes)) < 1e-6, (area, PW * PH - holes)

    w = head_weight(P)
    # Depth: the height map, levelled around each eye opening to the depth at the eye.
    height = load_height()
    Z = height(P)
    eye_depth = {}
    for side_i, side in enumerate(("l", "r")):
        c = px2w(*EYES[side])
        d = float(height(c[None])[0])
        eye_depth[side] = round(d, 4)
        q = np.hypot((P[:, 0] - c[0]) / 0.078, (P[:, 1] - c[1]) / 0.046)
        t = np.clip((q - 1.0) / 0.8, 0, 1)
        level = 1 - t * t * (3 - 2 * t)
        Z = Z * (1 - level) + d * level
    # Rings (the opening itself and its quad strips) sit exactly at the eye depth.
    for side_i, side in enumerate(("l", "r")):
        lo = sum(len(v) for v in verts[: 4 * side_i])
        Z[lo : lo + 4 * n] = eye_depth[side]
    # Perspective: a vertex brought forward by z is drawn bigger by CAM_Z / (CAM_Z - z); pull it in to match.
    k_persp = (CAM_Z - Z) / CAM_Z
    P3 = np.concatenate([P * k_persp[:, None], Z[:, None]], 1)
    write_glb(P3, T, uv_from=P)
    q8 = np.round(w * 255).astype(np.uint8)
    b64 = base64.b64encode(q8.tobytes()).decode()
    with open(TS, "w") as f:
        f.write(
            "// GENERATED by examples/gen/gen_mona_lisa_painting.py: do not edit.\n"
            "/**\n"
            " * How much each vertex of `painting.glb` follows her head (0..255 per vertex,\n"
            " * in file order): 255 over the face, fading to 0 across the hair, neck and\n"
            " * landscape. Used as `skin.weights` blending the `painting_anchor` and `head` bones.\n"
            " */\n"
            f"export const HEAD_VERTEX_COUNT = {len(P)};\n"
            f'export const HEAD_WEIGHTS_BASE64 =\n  "{b64}";\n'
            "/**\n"
            " * How far the painted surface comes toward the viewer at each eye opening\n"
            " * (world units), from mona_lisa_depth.png: the eyeballs, lids and catchlights\n"
            " * move forward by this much (and in by the matching perspective).\n"
            " */\n"
            f"export const EYE_DEPTH = {{ l: {eye_depth['l']}, r: {eye_depth['r']} }} as const;\n"
            f"/** The camera distance the painting's perspective correction assumes. */\n"
            f"export const DEPTH_CAMERA_Z = {CAM_Z};\n"
        )
    print(f"{len(P)} vertices, {len(T)} triangles, {int((q8 > 0).sum())} follow the head, depth up to {Z.max():.3f} (eyes {eye_depth}); wrote {GLB} and {TS}")


def write_glb(P3, T, uv_from):
    n = len(P3)
    pos = P3.astype(np.float32)
    nor = np.zeros((n, 3), np.float32)
    nor[:, 2] = 1  # unlit: normals are not used for shading
    uv = np.stack([uv_from[:, 0] / PW + 0.5, 0.5 - uv_from[:, 1] / PH], 1).astype(np.float32)
    idx = T.astype(np.uint16 if n < 65536 else np.uint32).ravel()

    def pad(b, fill=b"\0"):
        return b + fill * ((4 - len(b) % 4) % 4)

    parts = [pos.tobytes(), nor.tobytes(), uv.tobytes(), idx.tobytes()]
    blob, offs = b"", []
    for p in parts:
        offs.append(len(blob))
        blob += pad(p)
    views = [{"buffer": 0, "byteOffset": o, "byteLength": len(p), "target": 34963 if i == 3 else 34962} for i, (o, p) in enumerate(zip(offs, parts))]
    acc = [
        {"bufferView": 0, "componentType": 5126, "count": n, "type": "VEC3", "min": pos.min(0).tolist(), "max": pos.max(0).tolist()},
        {"bufferView": 1, "componentType": 5126, "count": n, "type": "VEC3"},
        {"bufferView": 2, "componentType": 5126, "count": n, "type": "VEC2"},
        {"bufferView": 3, "componentType": 5123 if idx.dtype == np.uint16 else 5125, "count": len(idx), "type": "SCALAR"},
    ]
    doc = {
        "asset": {"version": "2.0", "generator": "examples/gen/gen_mona_lisa_painting.py"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "painting", "mesh": 0}],
        "meshes": [{"name": "painting", "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2}, "indices": 3, "mode": 4}]}],
        "accessors": acc,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }
    js = pad(json.dumps(doc, separators=(",", ":")).encode(), b" ")
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(GLB, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(blob), 0x004E4942) + blob)


if __name__ == "__main__":
    main()
