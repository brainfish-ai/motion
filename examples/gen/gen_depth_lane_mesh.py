"""Turn the Nano Banana 3 lane photo and its depth map into a mesh for examples/ts/depth-lane.ts.

  python3 examples/gen/gen_depth_lane_mesh.py LANE.jpg DEPTH.jpg

The inputs are the generated 16:9 photo and the greyscale depth map Nano Banana
3 drew from it (white near, black far; the prompts are in
apps/docs/public/showcase/depth-lane/LICENSE.md). The script:

1. Reads the depth map as relative inverse depth (disparity) and maps it to a
   distance from the camera between Z_NEAR and Z_FAR, after a light blur that
   hides JPEG noise.
2. Builds a GRID_X x GRID_Y grid and pushes every vertex out along its own
   camera ray (a pinhole camera with a FOV-degree vertical field of view at the
   origin, looking down -z) to that distance. Seen from the origin, the mesh
   lines up with the photo exactly; seen from anywhere else, it has depth.
3. Keeps the triangles across depth jumps (the edge of a flower pot against
   the lane behind it), so near things stretch a little instead of leaving
   holes when the camera moves; only triangles spanning a jump bigger than
   MAX_JUMP (none in this picture) are dropped.
4. Writes per-vertex normals from the displaced surface, so the scene's lights
   shade it, and the photo as the colour map.

Writes apps/docs/public/showcase/depth-lane/{lane.jpg,lane.glb}.
"""
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/depth-lane"
SIZE = (2048, 1152)
GRID_X, GRID_Y = 192, 108
FOV = 40.0  # CAPTURE_FOV in examples/ts/depth-lane.ts
ASPECT = 16 / 9
Z_NEAR, Z_FAR = 4.5, 30.0
MAX_JUMP = 2.5  # far / near distance ratio inside one triangle (only the sky edge)


def disparity(path: str) -> np.ndarray:
    """Depth map -> 0..1 disparity on the (GRID_Y + 1) x (GRID_X + 1) vertex grid."""
    im = Image.open(path).convert("L")
    im = im.filter(ImageFilter.GaussianBlur(radius=im.width / 1200))
    im = im.resize((GRID_X + 1, GRID_Y + 1), Image.BOX)
    return np.asarray(im, np.float32) / 255


def build(d: np.ndarray):
    ny, nx = d.shape
    u = np.linspace(0, 1, nx)
    v = np.linspace(0, 1, ny)
    uu, vv = np.meshgrid(u, v)
    # Distance along -z from disparity: 1/z is linear in the map value.
    inv = 1 / Z_FAR + d * (1 / Z_NEAR - 1 / Z_FAR)
    z = 1 / inv
    t = math.tan(math.radians(FOV) / 2)
    x = (uu * 2 - 1) * t * ASPECT * z
    y = (1 - vv * 2) * t * z
    pos = np.stack([x, y, -z], -1).astype(np.float32)

    # Normals from the displaced grid (central differences), facing the camera.
    du = np.gradient(pos, axis=1)
    dv = np.gradient(pos, axis=0)
    nor = np.cross(dv, du)
    nor /= np.linalg.norm(nor, axis=-1, keepdims=True) + 1e-12
    flip = (nor * -pos).sum(-1) < 0
    nor[flip] *= -1

    idx = np.arange(nx * ny).reshape(ny, nx)
    a, b, c, e = idx[:-1, :-1], idx[:-1, 1:], idx[1:, :-1], idx[1:, 1:]
    tris = np.concatenate([np.stack([a, c, b], -1).reshape(-1, 3), np.stack([b, c, e], -1).reshape(-1, 3)])
    zt = z.ravel()[tris]
    keep = zt.max(1) / zt.min(1) <= MAX_JUMP
    uv = np.stack([uu, vv], -1).astype(np.float32)
    return pos.reshape(-1, 3), nor.reshape(-1, 3).astype(np.float32), uv.reshape(-1, 2), tris[keep], (~keep).sum()


def write_glb(path: Path, pos, nor, uv, tris):
    idx = tris.astype(np.uint16 if len(pos) < 65536 else np.uint32).ravel()

    def pad(b, fill=b"\0"):
        return b + fill * ((4 - len(b) % 4) % 4)

    parts = [pos.tobytes(), nor.tobytes(), uv.tobytes(), idx.tobytes()]
    blob, offs = b"", []
    for p in parts:
        offs.append(len(blob))
        blob += pad(p)
    views = [{"buffer": 0, "byteOffset": o, "byteLength": len(p), "target": 34963 if i == 3 else 34962} for i, (o, p) in enumerate(zip(offs, parts))]
    acc = [
        {"bufferView": 0, "componentType": 5126, "count": len(pos), "type": "VEC3", "min": pos.min(0).tolist(), "max": pos.max(0).tolist()},
        {"bufferView": 1, "componentType": 5126, "count": len(pos), "type": "VEC3"},
        {"bufferView": 2, "componentType": 5126, "count": len(pos), "type": "VEC2"},
        {"bufferView": 3, "componentType": 5123 if idx.dtype == np.uint16 else 5125, "count": len(idx), "type": "SCALAR"},
    ]
    doc = {
        "asset": {"version": "2.0", "generator": "examples/gen/gen_depth_lane_mesh.py"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "lane", "mesh": 0}],
        "meshes": [{"name": "lane", "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2}, "indices": 3, "mode": 4}]}],
        "accessors": acc,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }
    js = pad(json.dumps(doc, separators=(",", ":")).encode(), b" ")
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(blob), 0x004E4942) + blob)


photo, depth = sys.argv[1:3]
out.mkdir(parents=True, exist_ok=True)
Image.open(photo).convert("RGB").resize(SIZE, Image.LANCZOS).save(out / "lane.jpg", quality=78, optimize=True, progressive=True)
pos, nor, uv, tris, dropped = build(disparity(depth))
write_glb(out / "lane.glb", pos, nor, uv, tris)
print(f"{len(pos)} vertices, {len(tris)} triangles ({dropped} dropped at depth jumps)")
for name in ["lane.jpg", "lane.glb"]:
    print(f"wrote {(out / name).relative_to(root)} ({(out / name).stat().st_size} bytes)")
