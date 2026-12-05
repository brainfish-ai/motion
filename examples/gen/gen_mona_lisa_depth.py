"""Bakes a height map for the Mona Lisa's head, for gen_mona_lisa_painting.py.

Runs once, offline, on the CPU:

1. Depth Anything V2 Small (Apache-2.0, ONNX export from
   onnx-community/depth-anything-v2-small on Hugging Face) estimates relative
   depth for the whole painting (to tell her figure from the landscape) and for
   a crop around her head (for the roundness of her face and hair).
2. MediaPipe Face Landmarker (Apache-2.0) finds 478 face landmarks with
   relative depth. Their fine detail (the ridge of the nose, brow, cheekbones,
   lips and the dip of the eye sockets) sharpens the softer monocular depth.
3. The result is cleaned up: clamped, smoothed edge-aware, and faded to zero
   well before the edge of the head region, so the sheet stays flat at the
   landscape, shoulders and frame.

Output: examples/gen/mona_lisa_depth.png, a 16-bit grayscale height map over
the head region (box and scale in its PNG text chunks). Height is world units
toward the viewer: 0 = the painting's plane.

Usage (from the repo root; nothing here needs a GPU):
  python3 -m venv /tmp/ml && . /tmp/ml/bin/activate
  pip install onnxruntime huggingface_hub mediapipe numpy scipy pillow
  curl -LO https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
  python3 examples/gen/gen_mona_lisa_depth.py --landmarker face_landmarker.task
"""
import argparse, os
import numpy as np
from PIL import Image, PngImagePlugin
from scipy import ndimage
from scipy.interpolate import griddata

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SRC = os.path.join(ROOT, "apps/docs/public/showcase/mona-lisa/mona-lisa.jpg")
OUT = os.path.join(HERE, "mona_lisa_depth.png")

IMG_W, IMG_H = 3840, 5723  # all pixel numbers are in the original scan's space
PH = 3.0
PX = PH / IMG_H  # world units per image pixel
# The head region (gen_mona_lisa_painting.py's FACE ellipse x FADE_OUT) and the map's resolution.
BOX = (1060, 590, 2430, 2716)  # x0, y0, x1, y1
STEP = 8  # image px per height-map texel
Z_MAX = 0.25  # height that maps to 65535

# How far things come forward, in world units (the painting is 3 units tall,
# her face about 0.35 wide). Kept shallow: a painted head, not a bust.
FIGURE = 0.035   # her figure (head, hair, shoulders) off the landscape
ROUND = 0.075    # the middle of her face ahead of the edge of her hair
DETAIL = 0.028   # nose, brow, cheekbones, lips, eye sockets (landmarks)


def run_depth(sess, img, width):
    """Depth Anything V2: relative inverse depth (bigger = nearer), resized back to the image."""
    w, h = img.size
    W = width // 14 * 14
    H = max(14, int(round(h * W / w / 14)) * 14)
    x = np.asarray(img.convert("RGB").resize((W, H), Image.BICUBIC), np.float32) / 255
    x = (x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    d = sess.run(None, {sess.get_inputs()[0].name: x.transpose(2, 0, 1)[None].astype(np.float32)})[0][0]
    return np.asarray(Image.fromarray(d.astype(np.float32)).resize((w, h), Image.BICUBIC))


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--landmarker", required=True, help="MediaPipe face_landmarker.task")
    ap.add_argument("--debug", help="directory for debug images")
    a = ap.parse_args()
    import onnxruntime as ort
    from huggingface_hub import hf_hub_download
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision

    img = Image.open(SRC).convert("RGB")
    s = img.size[0] / IMG_W  # shipped jpg px per original px
    model = hf_hub_download("onnx-community/depth-anything-v2-small", "onnx/model.onnx")
    sess = ort.InferenceSession(model, providers=["CPUExecutionProvider"])

    # The map's texel centres, in original px.
    gx = np.arange(BOX[0], BOX[2] + 1, STEP, dtype=np.float64)
    gy = np.arange(BOX[1], BOX[3] + 1, STEP, dtype=np.float64)
    X, Y = np.meshgrid(gx, gy)

    def sample(arr, x0, y0, scale):
        """Bilinear sample of `arr` (pixels of an image whose (0,0) is original px (x0, y0) / scale) at X, Y."""
        return ndimage.map_coordinates(arr, [(Y - y0) * scale, (X - x0) * scale], order=1, mode="nearest")

    # 1. Figure vs landscape, from the whole painting.
    full = run_depth(sess, img, 518)
    D = sample(full, 0, 0, s)
    # Face core and a ring of landscape beside her head, in original px.
    cx, cy = 1745, 1560
    face = (np.hypot((X - cx) / 300, (Y - cy) / 420) < 1)
    land = ((np.abs(X - cx) > 620) & (Y < 1500)) | ((np.abs(X - cx) > 640) & (Y < 1800))
    fg, bg = np.median(D[face]), np.median(D[land])
    fig = np.clip((D - bg) / (fg - bg), 0, 1)
    fig = smoothstep(0.25, 0.75, fig)  # crisp but anti-aliased silhouette (hair against the sky)

    # 2. Head roundness, from a closer crop.
    cb = (1745 - 760, 1560 - 1050, 1745 + 760, 1560 + 1250)
    crop = img.crop(tuple(int(round(v * s)) for v in cb))
    cd = run_depth(sess, crop, 700)
    C = sample(cd, cb[0], cb[1], s)
    hair_edge = fig > 0.5
    rim = hair_edge & ~ndimage.binary_erosion(hair_edge, iterations=4)
    c0, c1 = np.median(C[rim & (Y < 2000)]), np.percentile(C[face], 95)
    rnd = np.clip((C - c0) / (c1 - c0), 0, 1) * fig

    # 3. Face detail from landmarks: their depth relative to a smooth fit (what the
    # monocular map blurs away). MediaPipe z: smaller = nearer, in units of the crop width.
    opts = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=a.landmarker), num_faces=1)
    det = vision.FaceLandmarker.create_from_options(opts)
    res = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(crop))))
    det.close()
    if not res.face_landmarks:
        raise SystemExit("no face found")
    cw, ch = crop.size
    L = np.array([[p.x * cw / s + cb[0], p.y * ch / s + cb[1], -p.z * cw / s] for p in res.face_landmarks[0][:468]])  # the 10 iris points are left out: the eyes are real 3D eyeballs
    # Landmark depth in original px -> 0..1 over the face (nose tip 1).
    lz = (L[:, 2] - L[:, 2].min()) / np.ptp(L[:, 2])
    lmz = griddata(L[:, :2], lz, (X, Y), method="linear")
    inside = ~np.isnan(lmz)
    lmz = np.where(inside, lmz, 0.0)
    # Where the face turns away (her right cheek, on the image's left) the mesh
    # folds over itself in 2D and the interpolation ripples: a median filter
    # removes that, and the detail is dropped where the depth still jumps.
    lmz = ndimage.median_filter(lmz, 7)
    gy_, gx_ = np.gradient(ndimage.gaussian_filter(lmz, 1))
    calm = 1 - smoothstep(0.008, 0.02, np.hypot(gx_, gy_))
    # Keep the detail only: subtract a broad blur (the roundness comes from step 2).
    broad = ndimage.gaussian_filter(lmz, 9) / np.maximum(ndimage.gaussian_filter(inside.astype(float), 9), 1e-3)
    detail = (lmz - broad) * inside
    detail = ndimage.gaussian_filter(detail, 1.6)
    # Fade the detail out toward the landmark hull's edge (jaw line, hairline).
    dist = ndimage.distance_transform_edt(inside)
    detail *= smoothstep(1, 8, dist) * ndimage.gaussian_filter(calm, 2)
    detail /= max(1e-6, np.percentile(np.abs(detail[inside]), 99))

    Z = FIGURE * fig + ROUND * rnd + DETAIL * np.clip(detail, -1, 1)
    # Edge-aware smoothing: blur within the figure, never across the silhouette.
    w = ndimage.gaussian_filter(fig, 2.0)
    Z = ndimage.gaussian_filter(Z * fig, 2.0) / np.maximum(w, 1e-3) * fig
    # Flat (0) toward the edge of the head region, so the sheet meets the rest of the painting.
    q = np.hypot((X - cx) / 330, (Y - cy) / np.where(Y < cy, 470, 560))
    Z *= 1 - smoothstep(1.55, 1.95, q)
    Z = np.clip(Z, 0, Z_MAX)

    info = PngImagePlugin.PngInfo()
    info.add_text("box", ",".join(map(str, BOX)))
    info.add_text("step", str(STEP))
    info.add_text("z_max", str(Z_MAX))
    info.add_text("source", "Depth Anything V2 Small (Apache-2.0) + MediaPipe Face Landmarker (Apache-2.0); examples/gen/gen_mona_lisa_depth.py")
    Image.fromarray(np.round(Z / Z_MAX * 65535).astype(np.uint16)).save(OUT, pnginfo=info, optimize=True)
    print(f"{Z.shape[1]}x{Z.shape[0]} height map, max {Z.max():.3f} world units; wrote {OUT}")
    if a.debug:
        os.makedirs(a.debug, exist_ok=True)
        for name, arr in [("fig", fig), ("round", rnd), ("detail", detail * 0.5 + 0.5), ("height", Z / max(Z.max(), 1e-6))]:
            Image.fromarray(np.uint8(np.clip(arr, 0, 1) * 255)).save(os.path.join(a.debug, f"{name}.png"))


if __name__ == "__main__":
    main()
