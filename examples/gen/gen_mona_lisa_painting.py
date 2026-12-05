"""Writes the Mona Lisa demo's painting meshes and her head weights.

- apps/docs/public/showcase/mona-lisa/painting-head.glb: her head, hair and
  neck, cut free of the picture along her outline (mona_lisa_silhouette.json5),
  with the two eye-socket openings (mona_lisa_sockets.json5) cut out, finely
  tessellated and pushed toward the viewer by the height map in
  mona_lisa_depth.png (both baked by gen_mona_lisa_depth.py).
- apps/docs/public/showcase/mona-lisa/painting.glb: the rest of the painting
  (landscape, body), flat, meeting the head along the outline.
- examples/ts/mona-lisa-head.ts: one weight per head vertex (0 = stays with
  the painting, 1 = moves rigidly with the head bone) as base64 bytes, and
  the depths the scene needs, read by examples/ts/mona-lisa-eyes.ts.

The weight is 1 above her chin (face, hair and the outline against the sky,
so the whole head turns as one solid thing, with the eye openings and the 3D
eyeballs behind them) and fades to 0 down her neck and hair to the
shoulders, where the head mesh meets the still painting without a seam.
Along the outline above the shoulders the head is free: when it turns, the
landscape behind it (backdrop.jpg, in the scene) shows instead of a stretch.

Depth is in realistic proportion, so as the head bone turns, nods or tilts,
the far side of her face foreshortens and her nose crosses her far cheek, as
on a real head. Around each eye opening the surface is levelled to one depth
so the eyeball sits just behind the whole rim. Every displaced vertex is also
pulled toward the camera axis by the perspective it gained, so at rest the
picture looks exactly as painted from the scene camera.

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
GLB_HEAD = os.path.join(ROOT, "apps/docs/public/showcase/mona-lisa/painting-head.glb")
DEPTH = os.path.join(HERE, "mona_lisa_depth.png")
SILHOUETTE = os.path.join(HERE, "mona_lisa_silhouette.json5")
FINE, COARSE = 0.02, 0.125  # triangle sizes over the head and the rest of the painting
CAM_Z = 5.6  # the scene camera's distance (examples/ts/mona-lisa-eyes.ts)
EYES = {"l": (1568, 1323), "r": (1932, 1320)}  # eye centres, image px (as in the scene)
# Around each eye opening the surface is held at the eye's depth out to this
# ellipse (world units), then blends back over LEVEL_BLEND of its radius.
LEVEL_RX, LEVEL_RY, LEVEL_BLEND = 0.062, 0.034, 0.6

IMG_W, IMG_H = 3840, 5723  # original C2RMF scan, the space all pixel numbers use
PH = 3.0
PW = PH * IMG_W / IMG_H


def px2w(px, py):
    return np.stack([(np.asarray(px) / IMG_W - 0.5) * PW, (0.5 - np.asarray(py) / IMG_H) * PH], -1)


def w2px(p):
    return (p[..., 0] / PW + 0.5) * IMG_W, (0.5 - p[..., 1] / PH) * IMG_H


def smootherstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * t * (t * (t * 6 - 15) + 10)  # no kink at either edge


def load_height():
    """Bilinear lookup into mona_lisa_depth.png: world xy -> height (world units, toward the viewer)."""
    im = Image.open(DEPTH)
    box = [float(v) for v in im.text["box"].split(",")]
    step, zmax = float(im.text["step"]), float(im.text["z_max"])
    H = np.asarray(im, np.float64) / 65535 * zmax

    def height(p):
        x, y = w2px(p)
        return ndimage.map_coordinates(H, [(y - box[1]) / step, (x - box[0]) / step], order=1, mode="nearest")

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


def dist_to_poly(pts, poly):
    """Distance from each point to a closed polyline."""
    a, b = poly, np.roll(poly, -1, 0)
    d = np.full(len(pts), np.inf)
    for i in range(0, len(a), 64):
        aa, bb = a[i:i + 64][None], b[i:i + 64][None]
        ab = bb - aa
        t = np.clip(((pts[:, None] - aa) * ab).sum(-1) / np.maximum((ab * ab).sum(-1), 1e-12), 0, 1)
        q = aa + t[..., None] * ab
        d = np.minimum(d, np.hypot(*(pts[:, None] - q).transpose(2, 0, 1)).min(1))
    return d


def grid(x0, x1, y0, y1, step):
    nx = max(1, round((x1 - x0) / step))
    ny = max(1, round((y1 - y0) / step))
    gx, gy = np.meshgrid(np.linspace(x0, x1, nx + 1), np.linspace(y0, y1, ny + 1))
    return np.stack([gx.ravel(), gy.ravel()], 1)


def poly_area(h):
    return abs(np.sum(h[:, 0] * np.roll(h[:, 1], -1) - np.roll(h[:, 0], -1) * h[:, 1])) / 2


def orient(P, T):
    """Counter-clockwise (front faces +z); returns T and the total area."""
    a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
    cross = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    T = T.copy()
    T[cross < 0] = T[cross < 0][:, [0, 2, 1]]
    return T, np.abs(cross).sum() / 2


def compact(P, T):
    """Only the vertices `T` uses, renumbered."""
    used = np.unique(T)
    remap = np.full(len(P), -1)
    remap[used] = np.arange(len(used))
    return P[used], remap[T], used


def main():
    sockets = json.load(open(os.path.join(HERE, "mona_lisa_sockets.json5")))
    sil = json.load(open(SILHOUETTE))
    outline = np.asarray(sil["outline"], float)
    rigid_y, free_y = sil["rigid_y"], sil["free_y"]

    # --- The head: her figure inside the outline. Rings around each eye
    # opening (quad strips, so the opening's outline is kept exactly), then
    # Delaunay over a fine grid, the outline and the outer rings.
    verts, tris = [], []

    def add(pts):
        base = sum(len(v) for v in verts)
        verts.append(np.asarray(pts, float))
        return base

    outer_rings = []
    for side in ("l", "r"):
        hole = np.asarray(sockets[side], float)
        c = hole.mean(0)
        ang = np.arctan2(hole[:, 1] - c[1], hole[:, 0] - c[0])
        ell = c + np.stack([LEVEL_RX * np.cos(ang), LEVEL_RY * np.sin(ang)], 1)
        margin = np.hypot(*(ell - c).T) / np.maximum(np.hypot(*(hole - c).T), 1e-9)
        assert margin.min() > 1.1, f"socket {side}: levelled ring too tight ({margin.min():.2f})"
        rings = [hole + (ell - hole) * s for s in (0.0, 0.3, 0.62, 1.0)]
        n = len(hole)
        bases = [add(r) for r in rings]
        for a, b in zip(bases, bases[1:]):
            for i in range(n):
                i2 = (i + 1) % n
                tris += [[a + i, b + i, b + i2], [a + i, b + i2, a + i2]]
        outer_rings.append(rings[-1])
    n = len(outer_rings[0])
    lo, hi = outline.min(0), outline.max(0)
    fine = grid(lo[0], hi[0], lo[1], hi[1], FINE)
    fine = fine[in_poly(fine, outline) & (dist_to_poly(fine, outline) > 0.5 * FINE)]
    for r in outer_rings:
        c = r.mean(0)
        fine = fine[~in_poly(fine, c + (r - c) * 1.25)]
    pts = np.concatenate([fine, outline, *outer_rings])
    tri = Delaunay(pts).simplices
    cent = pts[tri].mean(1)
    keep = in_poly(cent, outline)
    for r in outer_rings:
        keep &= ~in_poly(cent, r)
    base_free = add(np.concatenate([fine, outline]))
    nfree = len(fine) + len(outline)
    ring_offsets = [sum(len(v) for v in verts[: 4 * k + 3]) for k in range(2)]

    def remap(i):
        if i < nfree:
            return base_free + i
        side_i, j = divmod(i - nfree, n)
        return ring_offsets[side_i] + j

    tris += [[remap(i) for i in t] for t in tri[keep]]
    HP = np.concatenate(verts)
    HT, head_area = orient(HP, np.asarray(tris, np.int64))
    HP, HT, _ = compact(HP, HT)  # (rings come first and are all used: their indices are unchanged)
    holes = sum(poly_area(np.asarray(sockets[s])) for s in "lr")
    assert abs(head_area - (poly_area(outline) - holes)) < 1e-3, (head_area, poly_area(outline) - holes)

    # How much each head vertex follows the head bone: all of it above her
    # chin (face, hair, the outline against the sky), fading down her neck and
    # hair to nothing at the shoulders.
    w = smootherstep(free_y, rigid_y, HP[:, 1])  # world y is up: 1 above rigid_y, 0 below free_y
    # Depth: the height map, levelled around each eye opening to the depth at the eye.
    height = load_height()
    Z = height(HP)
    eye_depth = {}
    for side in ("l", "r"):
        c = px2w(*EYES[side])
        d = float(height(c[None])[0])
        eye_depth[side] = round(d, 4)
        # Just the opening and its rim: wider, the two levels met across the
        # bridge of her nose and creased it (one eye sits deeper than the other).
        q = np.hypot((HP[:, 0] - c[0]) / LEVEL_RX, (HP[:, 1] - c[1]) / LEVEL_RY)
        t = np.clip((q - 1.0) / LEVEL_BLEND, 0, 1)
        level = 1 - t * t * (3 - 2 * t)
        Z = Z * (1 - level) + d * level
    for side_i, side in enumerate(("l", "r")):
        Z[4 * n * side_i : 4 * n * (side_i + 1)] = eye_depth[side]
    # Perspective: a vertex brought forward by z is drawn bigger by CAM_Z / (CAM_Z - z); pull it in to match.
    k_persp = (CAM_Z - Z) / CAM_Z
    write_glb(GLB_HEAD, np.concatenate([HP * k_persp[:, None], Z[:, None]], 1), HT, uv_from=HP)

    # --- The rest of the painting (landscape, her body), flat and still: a
    # coarse grid outside the outline, meeting the head along it.
    coarse = grid(-PW / 2, PW / 2, -PH / 2, PH / 2, COARSE)
    coarse = coarse[~in_poly(coarse, outline) & (dist_to_poly(coarse, outline) > 0.35 * COARSE)]
    # Between the outline and the coarse grid, a ring of medium points keeps the triangles sane.
    mid = grid(lo[0] - 0.1, hi[0] + 0.1, lo[1] - 0.1, hi[1] + 0.1, 0.04)
    md = dist_to_poly(mid, outline)
    mid = mid[~in_poly(mid, outline) & (md > 0.02) & (md < 0.09)]
    border = np.concatenate([grid(-PW / 2, PW / 2, -PH / 2, -PH / 2, COARSE / 2), grid(-PW / 2, PW / 2, PH / 2, PH / 2, COARSE / 2),
                             grid(-PW / 2, -PW / 2, -PH / 2, PH / 2, COARSE / 2), grid(PW / 2, PW / 2, -PH / 2, PH / 2, COARSE / 2)])
    rest = np.unique(np.round(np.concatenate([coarse, mid, border]), 9), axis=0)
    rest = rest[~in_poly(rest, outline)]
    rp = np.concatenate([rest, outline])
    rt = Delaunay(rp).simplices
    rt = rt[~in_poly(rp[rt].mean(1), outline)]
    RT, rest_area = orient(rp, rt)
    RP, RT, _ = compact(rp, RT)
    assert abs(rest_area - (PW * PH - poly_area(outline))) < 1e-3, (rest_area, PW * PH - poly_area(outline))
    write_glb(GLB, np.concatenate([RP, np.zeros((len(RP), 1))], 1), RT, uv_from=RP)

    outline_depth = round(float(np.median(height(outline[outline[:, 1] > rigid_y]))), 4)
    q8 = np.round(w * 255).astype(np.uint8)
    b64 = base64.b64encode(q8.tobytes()).decode()
    with open(TS, "w") as f:
        f.write(
            "// GENERATED by examples/gen/gen_mona_lisa_painting.py: do not edit.\n"
            "/**\n"
            " * How much each vertex of `painting-head.glb` follows her head (0..255 per\n"
            " * vertex, in file order): 255 above her chin, fading to 0 down her neck and\n"
            " * hair to the shoulders. Used as `skin.weights` blending the\n"
            " * `painting_anchor` and `head` bones.\n"
            " */\n"
            f"export const HEAD_VERTEX_COUNT = {len(HP)};\n"
            f'export const HEAD_WEIGHTS_BASE64 =\n  "{b64}";\n'
            "/**\n"
            " * How far the painted surface comes toward the viewer at each eye opening\n"
            " * (world units), from mona_lisa_depth.png: the eyeballs, lids and catchlights\n"
            " * move forward by this much (and in by the matching perspective).\n"
            " */\n"
            f"export const EYE_DEPTH = {{ l: {eye_depth['l']}, r: {eye_depth['r']} }} as const;\n"
            "/** How far her outline (the edge of her hair) stands in front of the landscape. */\n"
            f"export const OUTLINE_DEPTH = {outline_depth};\n"
            f"/** The camera distance the painting's perspective correction assumes. */\n"
            f"export const DEPTH_CAMERA_Z = {CAM_Z};\n"
        )
    print(f"head {len(HP)} vertices, {len(HT)} triangles, depth up to {Z.max():.3f} (eyes {eye_depth}); "
          f"rest {len(RP)} vertices, {len(RT)} triangles; wrote {GLB_HEAD}, {GLB} and {TS}")


def write_glb(path, P3, T, uv_from):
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
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(blob), 0x004E4942) + blob)


if __name__ == "__main__":
    main()
