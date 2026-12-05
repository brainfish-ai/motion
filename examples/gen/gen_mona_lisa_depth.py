"""Bakes the Mona Lisa's head for gen_mona_lisa_painting.py: a height map, her
silhouette, and the landscape behind her head.

Runs once, offline, on the CPU:

1. Depth Anything V2 Small (Apache-2.0, ONNX export from
   onnx-community/depth-anything-v2-small on Hugging Face) estimates relative
   depth for a crop around her figure, which gives her silhouette against the
   landscape (where the head is cut free of the picture), and for a closer
   crop around her head (the roundness of her face and hair).
2. MediaPipe Face Landmarker (Apache-2.0) finds 478 face landmarks with
   relative depth. Their fine detail (the ridge of the nose, brow, cheekbones,
   lips and the dip of the eye sockets) sharpens the softer monocular depth.
3. Depth is in realistic proportion (her head is about 0.6 units wide, so its
   front stands about 0.4 in front of the hair at its outline), not a shallow
   relief: when the head turns, the far side foreshortens and the nose crosses
   the far cheek, as on a real head.
4. OpenCV's Telea inpainting (Apache-2.0) paints the landscape in where her
   head was, so when the head turns or tilts, the sky and hills behind it
   show instead of a stretched edge.

Outputs:
- examples/gen/mona_lisa_depth.png: 16-bit grayscale height map over the head
  region (box, step and scale in its PNG text chunks). Height is world units
  toward the viewer: 0 = the painting's plane.
- examples/gen/mona_lisa_silhouette.json5: her outline (world xy), closed
  straight across below the shoulders: inside it the painting follows the head.
- apps/docs/public/showcase/mona-lisa/backdrop.jpg: the landscape behind her
  head, with her head and hair inpainted away (box in BACKDROP below).

Usage (from the repo root; nothing here needs a GPU):
  python3 -m venv /tmp/ml && . /tmp/ml/bin/activate
  pip install onnxruntime huggingface_hub mediapipe numpy scipy pillow opencv-python-headless
  curl -LO https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
  python3 examples/gen/gen_mona_lisa_depth.py --landmarker face_landmarker.task
"""
import argparse, json, os
import numpy as np
from PIL import Image, PngImagePlugin
from scipy import ndimage
from scipy.interpolate import griddata

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SRC = os.path.join(ROOT, "apps/docs/public/showcase/mona-lisa/mona-lisa.jpg")
OUT = os.path.join(HERE, "mona_lisa_depth.png")
SIL = os.path.join(HERE, "mona_lisa_silhouette.json5")
BACK = os.path.join(ROOT, "apps/docs/public/showcase/mona-lisa/backdrop.jpg")

IMG_W, IMG_H = 3840, 5723  # all pixel numbers are in the original scan's space
PH = 3.0
PW = PH * IMG_W / IMG_H
PX = PH / IMG_H  # world units per image pixel
# The head region and the map's resolution.
BOX = (900, 450, 3140, 2850)  # x0, y0, x1, y1
STEP = 8  # image px per height-map texel
Z_MAX = 0.75  # height that maps to 65535

# The painting follows the head fully above Y_RIGID (her chin) and not at all
# below Y_FREE (her shoulders); the silhouette is closed straight across at
# Y_CLOSE. gen_mona_lisa_painting.py reads these from the silhouette file.
Y_RIGID, Y_FREE, Y_CLOSE = 2100.0, 2600.0, 2700.0

# How far things come forward, in world units (the painting is 3 units tall,
# her head with its hair about 0.6 wide).
FIGURE = 0.14   # her outline off the landscape (keeps the hair in front of it when the head turns)
ROUND = 0.26    # the middle of her face ahead of the outline of her hair
DETAIL = 0.035  # nose, brow, cheekbones, lips, eye sockets (landmarks): the nose tip ~0.1 in front of the eyes
# Steepest slope kept (degrees from facing the viewer): turned 10 degrees
# toward the viewer a 65 degree slope widens by 1.35x.
MAX_SLOPE, MAX_SLOPE_PASSES = 65.0, 60
# How much of the face's own relief is kept over a broad shell (texels of STEP px).
FACE_RELIEF, FACE_SHELL_SIGMA = 0.5, 10
# ...and nothing on the face steeper than this: a flank at 65° turned 12° toward
# the viewer shows 1.4x wider than painted (stretched); at 40° only 1.16x.
FACE_MAX_SLOPE = 40.0
# The landscape behind her head: box (original px) and the size it ships at.
BACKDROP = (1000, 450, 2950, 2750)
BACKDROP_SCALE = 0.25  # shipped px per original px (the sfumato landscape is soft)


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


def px2w(x, y):
    return [round((x / IMG_W - 0.5) * PW, 5), round((0.5 - y / IMG_H) * PH, 5)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--landmarker", required=True, help="MediaPipe face_landmarker.task")
    ap.add_argument("--debug", help="directory for debug images")
    a = ap.parse_args()
    import cv2
    import onnxruntime as ort
    from huggingface_hub import hf_hub_download
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision

    img = Image.open(SRC).convert("RGB")
    s = img.size[0] / IMG_W  # shipped jpg px per original px
    model = hf_hub_download("onnx-community/depth-anything-v2-small", "onnx/model.onnx")
    sess = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    cx, cy = 1745, 1560  # middle of her face

    # 1. Her silhouette, from a crop around her figure (shipped-jpg resolution).
    sb = (700, 300, 3140, 3300)
    scrop = img.crop(tuple(int(round(v * s)) for v in sb))
    sd = run_depth(sess, scrop, 1022)
    sh, sw = sd.shape
    SX, SY = np.meshgrid(np.arange(sw) / s + sb[0], np.arange(sh) / s + sb[1])
    face = np.hypot((SX - cx) / 300, (SY - cy) / 420) < 1
    land = (np.abs(SX - cx) > 700) & (SY < 1500)
    fg, bg = np.median(sd[face]), np.median(sd[land])
    sfig = np.clip((sd - bg) / (fg - bg), 0, 1)
    body = ndimage.binary_opening(sfig > 0.5, iterations=2)
    lab, _ = ndimage.label(body)
    body = lab == lab[int((cy - sb[1]) * s), int((cx - sb[0]) * s)]
    body = ndimage.binary_fill_holes(body)
    # Cut a little outside the hair: its soft painted edge (and a hair's width
    # of sky) goes with the head, so no dark fringe is left on the landscape.
    body = ndimage.binary_dilation(body, iterations=4)
    cut = body & (SY < Y_CLOSE)
    cs, _ = cv2.findContours(cut.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    c = max(cs, key=len)[:, 0, :].astype(np.float64)
    # Smooth the pixel staircase, then resample evenly (~12 original px apart).
    k = 3
    c = np.stack([ndimage.gaussian_filter1d(c[:, i], k, mode="wrap") for i in range(2)], 1)
    seg = np.hypot(*np.diff(np.vstack([c, c[:1]]), axis=0).T)
    t = np.concatenate([[0], np.cumsum(seg)])
    n = int(t[-1] / (12 * s))
    ti = np.linspace(0, t[-1], n, endpoint=False)
    cc = np.vstack([c, c[:1]])
    c = np.stack([np.interp(ti, t, cc[:, 0]), np.interp(ti, t, cc[:, 1])], 1)
    ox, oy = c[:, 0] / s + sb[0], c[:, 1] / s + sb[1]
    # The flat bottom: snap points near Y_CLOSE onto it.
    oy = np.where(oy > Y_CLOSE - 8, Y_CLOSE, oy)
    outline = [px2w(x, y) for x, y in zip(ox, oy)]
    with open(SIL, "w") as f:
        json.dump({"source": "examples/gen/gen_mona_lisa_depth.py", "rigid_y": px2w(0, Y_RIGID)[1], "free_y": px2w(0, Y_FREE)[1],
                   "outline": outline}, f, separators=(",", ":"))
        f.write("\n")

    # The map's texel centres, in original px.
    gx = np.arange(BOX[0], BOX[2] + 1, STEP, dtype=np.float64)
    gy = np.arange(BOX[1], BOX[3] + 1, STEP, dtype=np.float64)
    X, Y = np.meshgrid(gx, gy)

    def sample(arr, x0, y0, scale, order=1):
        """Bilinear sample of `arr` (pixels of an image whose (0,0) is original px (x0, y0) / scale) at X, Y."""
        return ndimage.map_coordinates(arr, [(Y - y0) * scale, (X - x0) * scale], order=order, mode="nearest")

    fig = np.clip(sample(body.astype(np.float64), sb[0], sb[1], s), 0, 1)

    # 2. Head roundness, from a closer crop: 0 at the outline of her hair, 1 at her face.
    cb = (1000, 450, 2850, 2850)
    crop = img.crop(tuple(int(round(v * s)) for v in cb))
    cd = run_depth(sess, crop, 812)
    C = sample(cd, cb[0], cb[1], s)
    inside = fig > 0.5
    rim = inside & ~ndimage.binary_erosion(inside, iterations=4) & (Y < 2000) & (X > cb[0]) & (X < cb[2]) & (Y > cb[1])
    faceg = np.hypot((X - cx) / 300, (Y - cy) / 420) < 1
    c0, c1 = np.median(C[rim]), np.percentile(C[faceg], 95)
    rnd = np.clip((C - c0) / (c1 - c0), 0, 1)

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
    # Landmark depth in world units (MediaPipe z is on the same scale as x).
    lz = L[:, 2] * PX
    lmz = griddata(L[:, :2], lz, (X, Y), method="linear")
    hull = ~np.isnan(lmz)
    lmz = np.where(hull, lmz, 0.0)
    # Where the face turns away (her right cheek, on the image's left) the mesh
    # folds over itself in 2D and the interpolation ripples: a median filter
    # removes that, and the detail is dropped where the depth still jumps.
    lmz = ndimage.median_filter(lmz, 7)
    gy_, gx_ = np.gradient(ndimage.gaussian_filter(lmz, 1) / (STEP * PX))
    calm = 1 - smoothstep(1.2, 2.5, np.hypot(gx_, gy_))
    # Keep the detail only: subtract a broad blur (the roundness comes from step 2).
    broad = ndimage.gaussian_filter(lmz, 9) / np.maximum(ndimage.gaussian_filter(hull.astype(float), 9), 1e-3)
    detail = (lmz - broad) * hull
    detail = ndimage.gaussian_filter(detail, 1.6)
    dist = ndimage.distance_transform_edt(hull)
    detail *= smoothstep(1, 8, dist) * ndimage.gaussian_filter(calm, 2)
    detail /= max(1e-6, np.percentile(np.abs(detail[hull]), 99))

    Z = FIGURE + ROUND * rnd + DETAIL * np.clip(detail, -1, 1)
    # Smooth within her figure, never across the silhouette; outside it, carry
    # the nearest value on, so vertices on the outline read the figure's depth.
    w = ndimage.gaussian_filter(inside.astype(float), 2.0)
    Z = ndimage.gaussian_filter(Z * inside, 2.0) / np.maximum(w, 1e-3)
    idx = ndimage.distance_transform_edt(~inside, return_distances=False, return_indices=True)
    Z = np.where(inside, Z, Z[idx[0], idx[1]])
    # Soften the face's own relief (nose, bridge, sockets, the ramp down to the
    # far eye) around a broad shell of the head. Monocular depth and landmarks
    # both exaggerate it on this 3/4 face: at full strength the far eye sat 0.11
    # behind the bridge of her nose, so as she turned, the nose slid across the
    # far eye and the bridge folded. Real faces are about half that.
    shell = ndimage.gaussian_filter(Z, FACE_SHELL_SIGMA)
    wf = 1 - smoothstep(0.85, 1.25, np.hypot((X - cx) / 330, (Y - 1500) / np.where(Y < 1500, 480, 520)))
    Z = shell + (Z - shell) * (1 - wf * (1 - FACE_RELIEF))
    # No cliffs: where the surface is steeper than real cheeks and hair are
    # (the jump from her face back to her hair, the sides of the nose), relax
    # it into a ramp, keeping the gentle parts (and the tip of the nose) as
    # they are. A steep face turned toward the viewer would stretch its texels.
    lim = MAX_SLOPE - wf * (MAX_SLOPE - FACE_MAX_SLOPE)
    for _ in range(MAX_SLOPE_PASSES):
        gyz, gxz = np.gradient(Z, STEP * PX)
        steep = smoothstep(np.tan(np.radians(lim - 12)), np.tan(np.radians(lim)), np.hypot(gxz, gyz))
        Zb = ndimage.gaussian_filter(Z, 1.5)
        Z = np.where(inside, Z + steep * (Zb - Z), Z)
    # Down the neck to the shoulders the figure settles back into the picture plane.
    Z *= 1 - smoothstep(Y_RIGID, Y_FREE, Y)
    Z = np.clip(Z, 0, Z_MAX)
    gyz, gxz = np.gradient(Z, STEP * PX)
    slope = np.degrees(np.arctan(np.hypot(gxz, gyz)))[inside & (Y < Y_RIGID)]
    fs = np.degrees(np.arctan(np.hypot(gxz, gyz)))[wf > 0.5]
    print(f"face slope p50 {np.percentile(fs, 50):.0f} p99 {np.percentile(fs, 99):.0f} max {fs.max():.0f} deg")
    info = PngImagePlugin.PngInfo()
    info.add_text("box", ",".join(map(str, BOX)))
    info.add_text("step", str(STEP))
    info.add_text("z_max", str(Z_MAX))
    info.add_text("source", "Depth Anything V2 Small (Apache-2.0) + MediaPipe Face Landmarker (Apache-2.0); examples/gen/gen_mona_lisa_depth.py")
    Image.fromarray(np.round(Z / Z_MAX * 65535).astype(np.uint16)).save(OUT, pnginfo=info, optimize=True)
    print(f"{Z.shape[1]}x{Z.shape[0]} height map, max {Z.max():.3f} world units, slope p95 {np.percentile(slope, 95):.0f} deg, "
          f"max {slope.max():.0f}; outline {len(outline)} points; wrote {OUT}, {SIL}")

    # 4. The landscape behind her head: inpaint the figure (grown a little, so
    # no hair fringe is left) inside the backdrop box.
    bw, bh = round((BACKDROP[2] - BACKDROP[0]) * BACKDROP_SCALE), round((BACKDROP[3] - BACKDROP[1]) * BACKDROP_SCALE)
    full = Image.open(SRC).convert("RGB")
    bimg = full.crop(tuple(int(round(v * s)) for v in BACKDROP)).resize((bw, bh), Image.LANCZOS)
    BX, BY = np.meshgrid((np.arange(bw) + 0.5) / BACKDROP_SCALE + BACKDROP[0], (np.arange(bh) + 0.5) / BACKDROP_SCALE + BACKDROP[1])
    m = ndimage.map_coordinates(body.astype(float), [(BY - sb[1]) * s, (BX - sb[0]) * s], order=1, mode="nearest") > 0.2
    m = ndimage.binary_dilation(m, iterations=5)
    src = np.asarray(bimg)
    arr = cv2.inpaint(np.ascontiguousarray(src[:, :, ::-1]), m.astype(np.uint8) * 255, 12, cv2.INPAINT_TELEA)[:, :, ::-1].astype(np.float64)
    # Telea alone smears; near the outline (all that is ever seen) mirror the
    # landscape across it instead, which keeps the painted texture (hills,
    # brushwork, craquelure) continuous at the edge.
    dist, (iy, ix) = ndimage.distance_transform_edt(m, return_indices=True)
    my, mx = 2 * iy - np.arange(bh)[:, None], 2 * ix - np.arange(bw)[None, :]
    ok = m & (my >= 0) & (my < bh) & (mx >= 0) & (mx < bw)
    ok[ok] = ~m[my[ok], mx[ok]]
    mir = src[np.clip(my, 0, bh - 1), np.clip(mx, 0, bw - 1)].astype(np.float64)
    near = (ok * (1 - smoothstep(0.06, 0.1, dist / BACKDROP_SCALE * PX)))[:, :, None]
    near = ndimage.gaussian_filter(near, (1.5, 1.5, 0))
    arr = arr * (1 - near) + mir * near
    # Deep inside the head nothing is ever seen: blur it so it costs no bytes.
    deep = ndimage.distance_transform_edt(m) * 1 / BACKDROP_SCALE * PX > 0.12
    soft = np.stack([ndimage.gaussian_filter(arr[:, :, i].astype(float), 6) for i in range(3)], 2)
    arr = np.where(deep[:, :, None], soft, arr).astype(np.uint8)
    Image.fromarray(arr).save(BACK, quality=82, optimize=True, progressive=True)
    print(f"backdrop {bw}x{bh}, {os.path.getsize(BACK)} bytes; wrote {BACK}")
    if a.debug:
        os.makedirs(a.debug, exist_ok=True)
        for name, arr2 in [("fig", fig), ("round", rnd), ("detail", detail * 0.5 + 0.5), ("height", Z / max(Z.max(), 1e-6))]:
            Image.fromarray(np.uint8(np.clip(arr2, 0, 1) * 255)).save(os.path.join(a.debug, f"{name}.png"))


if __name__ == "__main__":
    main()
