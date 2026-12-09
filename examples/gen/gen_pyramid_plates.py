"""Turn the Nano Banana 3 pyramid plates into relightable depth meshes for
examples/ts/pyramid-torch-walk.ts.

  python3 examples/gen/gen_pyramid_plates.py NAME PHOTO.jpg DEPTH.jpg NORMAL.jpg Z_NEAR Z_FAR

The inputs are one generated 16:9 torch-lit plate and the depth map and
tangent-space normal map Nano Banana 3 drew from it (prompts in
apps/docs/public/showcase/pyramid-torch-walk/LICENSE.md). It combines the
depth lane and relit room pipelines:

1. Depth (as examples/gen/gen_depth_lane_mesh.py): the map is read as
   relative inverse depth, mapped to Z_NEAR..Z_FAR metres from a pinhole
   camera (FOV degrees vertical, at the origin looking down -z), and a
   GRID_X x GRID_Y grid is pushed out along its camera rays. Triangles across
   depth jumps bigger than MAX_JUMP are dropped.
2. Normals (after examples/gen/gen_relit_room_maps.py): the generated map
   holds camera-facing normals (red right, green up, blue towards the
   camera), which on relit room's flat plane are already tangent space. On a
   depth mesh they are not, so each pixel is turned into the mesh's own
   tangent frame (tangent along +u, bitangent up the image, normal from the
   smoothed depth surface) and renormalised. The torch light then picks out
   every joint and chisel mark.
3. The walk axis: the direction from the camera to the farthest part of the
   plate (the dark end of a passage), printed with the depth there. The
   scene walks along it, so the camera stays inside the passage.

Writes apps/docs/public/showcase/pyramid-torch-walk/{NAME.jpg,NAME_n.jpg,NAME.glb}.
"""
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

root = Path(__file__).resolve().parents[2]
out = root / "apps/docs/public/showcase/pyramid-torch-walk"
SIZE = (2048, 1152)
NORMAL_SIZE = (1536, 864)
GRID_X, GRID_Y = 160, 90
FOV = 50.0  # CAPTURE_FOV in examples/ts/pyramid-torch-walk.ts (a 24 mm lens on full frame is about 53 degrees)
ASPECT = 16 / 9
MAX_JUMP = 3.0


def disparity(path: str) -> np.ndarray:
    im = Image.open(path).convert("L")
    im = im.filter(ImageFilter.GaussianBlur(radius=im.width / 900))
    im = im.resize((GRID_X + 1, GRID_Y + 1), Image.BOX)
    d = np.asarray(im, np.float32) / 255
    # Stretch to the full range: image models rarely use pure black and white.
    lo, hi = np.percentile(d, 0.5), np.percentile(d, 99.5)
    return np.clip((d - lo) / max(1e-3, hi - lo), 0, 1)


def build(d: np.ndarray, z_near: float, z_far: float):
    ny, nx = d.shape
    uu, vv = np.meshgrid(np.linspace(0, 1, nx), np.linspace(0, 1, ny))
    z = 1 / (1 / z_far + d * (1 / z_near - 1 / z_far))
    t = math.tan(math.radians(FOV) / 2)
    pos = np.stack([(uu * 2 - 1) * t * ASPECT * z, (1 - vv * 2) * t * z, -z], -1).astype(np.float32)
    du, dv = np.gradient(pos, axis=1), np.gradient(pos, axis=0)
    nor = np.cross(dv, du)
    nor /= np.linalg.norm(nor, axis=-1, keepdims=True) + 1e-12
    nor[(nor * -pos).sum(-1) < 0] *= -1
    idx = np.arange(nx * ny).reshape(ny, nx)
    a, b, c, e = idx[:-1, :-1], idx[:-1, 1:], idx[1:, :-1], idx[1:, 1:]
    tris = np.concatenate([np.stack([a, c, b], -1).reshape(-1, 3), np.stack([b, c, e], -1).reshape(-1, 3)])
    zt = z.ravel()[tris]
    keep = zt.max(1) / zt.min(1) <= MAX_JUMP
    # Walk axis: the mean direction of the farthest 3 % of the grid.
    far = z >= np.percentile(z, 97)
    axis = pos[far].mean(0)
    uv = np.stack([uu, vv], -1).astype(np.float32)
    return pos.reshape(-1, 3), nor.reshape(-1, 3).astype(np.float32), uv.reshape(-1, 2), tris[keep], axis, float(z.min())


def to_tangent(n: np.ndarray, depth: str, z_near: float, z_far: float) -> np.ndarray:
    """Camera-space normals -> the depth mesh's tangent space, per pixel."""
    h, w = n.shape[:2]
    im = Image.open(depth).convert("L").filter(ImageFilter.GaussianBlur(radius=6)).resize((w, h), Image.BILINEAR)
    d = np.asarray(im, np.float32) / 255
    lo, hi = np.percentile(d, 0.5), np.percentile(d, 99.5)
    d = np.clip((d - lo) / max(1e-3, hi - lo), 0, 1)
    z = 1 / (1 / z_far + d * (1 / z_near - 1 / z_far))
    uu, vv = np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, h))
    t = math.tan(math.radians(FOV) / 2)
    pos = np.stack([(uu * 2 - 1) * t * ASPECT * z, (1 - vv * 2) * t * z, -z], -1)
    tan = np.gradient(pos, axis=1)  # along +u (image right)
    bit = -np.gradient(pos, axis=0)  # up the image
    nrm = np.cross(tan, bit)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True) + 1e-9
    nrm[(nrm * -pos).sum(-1) < 0] *= -1
    # Gram-Schmidt so the frame is orthonormal.
    tan -= nrm * (tan * nrm).sum(-1, keepdims=True)
    tan /= np.linalg.norm(tan, axis=-1, keepdims=True) + 1e-9
    bit = np.cross(nrm, tan)
    return np.stack([(n * tan).sum(-1), (n * bit).sum(-1), (n * nrm).sum(-1)], -1)


def write_glb(path: Path, name: str, pos, nor, uv, tris):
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
        "asset": {"version": "2.0", "generator": "examples/gen/gen_pyramid_plates.py"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": name, "mesh": 0}],
        "meshes": [{"name": name, "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2}, "indices": 3, "mode": 4}]}],
        "accessors": acc,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }
    js = pad(json.dumps(doc, separators=(",", ":")).encode(), b" ")
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(blob), 0x004E4942) + blob)


name, photo, depth, normal = sys.argv[1:5]
z_near, z_far = float(sys.argv[5]), float(sys.argv[6])
out.mkdir(parents=True, exist_ok=True)
Image.open(photo).convert("RGB").resize(SIZE, Image.LANCZOS).save(out / f"{name}.jpg", quality=80, optimize=True, progressive=True)
n = np.asarray(Image.open(normal).convert("RGB").resize(NORMAL_SIZE, Image.LANCZOS)).astype(np.float32) / 127.5 - 1
n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-6
n = to_tangent(n, depth, z_near, z_far)
n[..., 2] = np.maximum(n[..., 2], 0.05)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
Image.fromarray(np.clip((n + 1) * 127.5, 0, 255).astype(np.uint8)).save(out / f"{name}_n.jpg", quality=80, optimize=True)
pos, nor, uv, tris, axis, nearest = build(disparity(depth), z_near, z_far)
write_glb(out / f"{name}.glb", name, pos, nor, uv, tris)
dist = float(np.linalg.norm(axis))
print(json.dumps({"name": name, "axis": [round(float(v) / dist, 4) for v in axis], "far": round(dist, 2), "nearest": round(nearest, 2), "vertices": len(pos), "triangles": len(tris)}))
for f in [f"{name}.jpg", f"{name}_n.jpg", f"{name}.glb"]:
    print(f"wrote {(out / f).relative_to(root)} ({(out / f).stat().st_size} bytes)")
