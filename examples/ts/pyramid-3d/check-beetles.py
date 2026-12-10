#!/usr/bin/env python3
"""Check that the pyramid-3d beetles are on screen, easy to see and scuttling.

    python3 check-beetles.py BIN SCENE OUT_DIR [--zones 15,32]

For each zone time the camera is frozen where it is at that moment, then six
frames 0.3 s apart are rendered three ways: as authored, without the beetles,
and with the beetles held still (their tracks removed). Pixels that differ
from the beetle-free frame at the same moment are the beetles (and their
shadows): rendering is deterministic, so torch flicker and embers cancel out
exactly. Between consecutive frames the beetle mask has
to change by at least MIN_MOTION (changed pixels over the pixels covered in
either frame). The held-still render is the negative control: the same
measure must call it motionless, or the check itself is broken.

Moving is not enough: a black beetle on a black floor moves too. In every
frame at least MIN_BEETLES beetles must each cover MIN_AREA pixels that stand
clearly apart from the floor, with a mean luminance step of at least
MIN_CONTRAST against the floor they hide (the beetle-free frame at the same
pixels), so they read as beetles in a still.

Writes a report to OUT_DIR/beetles.txt, the authored frames as
OUT_DIR/beetle<zone>_<k>.png and exits non-zero on failure.
"""
import copy
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

WIDTH, HEIGHT = 960, 540
FRAMES, STEP = 6, 0.3
THRESHOLD = 0.5 / 255
MIN_PIXELS = 80
MIN_MOTION = 0.25
MAX_STILL = 0.08
# Visibility, at WIDTH x HEIGHT: a pixel belongs to a seen beetle when its
# luminance (display-encoded, 0..1) differs from the floor by VISIBLE.
VISIBLE = 4 / 255
MIN_BEETLES = 2
MIN_AREA = 150
MIN_CONTRAST = 0.04
CAMERA = ("$camera", "player")
LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def value_at(keys, t):
    if t <= keys[0]["t"]:
        return keys[0]["value"]
    for a, b in zip(keys, keys[1:]):
        if a["t"] <= t <= b["t"]:
            u = (t - a["t"]) / ((b["t"] - a["t"]) or 1)
            return [x + (y - x) * u for x, y in zip(a["value"], b["value"])]
    return keys[-1]["value"]


def frozen(scene, t):
    s = copy.deepcopy(scene)
    for tr in s["timeline"]["tracks"].values():
        if tr["target"] in CAMERA:
            tr["keyframes"] = [{"t": 0, "value": value_at(tr["keyframes"], t)}]
    return s


def without_beetles(scene):
    s = copy.deepcopy(scene)
    s["nodes"] = {k: v for k, v in s["nodes"].items() if not k.startswith("beetle_")}
    s["timeline"]["tracks"] = {k: v for k, v in s["timeline"]["tracks"].items() if not v["target"].startswith("beetle_")}
    return s


def held_still(scene):
    s = copy.deepcopy(scene)
    s["timeline"]["tracks"] = {k: v for k, v in s["timeline"]["tracks"].items() if not v["target"].startswith("beetle_")}
    return s


def render(binary, path, t):
    subprocess.run(
        [binary, "render", str(path), "--t", f"{t:.3f}", "--width", str(WIDTH), "--height", str(HEIGHT), "-o", str(path.with_suffix(".png"))],
        check=True,
        capture_output=True,
    )
    return np.asarray(Image.open(path.with_suffix(".png")).convert("RGB"), dtype=np.float32) / 255


def masks(frames, empty):
    return [np.abs(f - e).max(axis=2) > THRESHOLD for f, e in zip(frames, empty)]


def motion(ms):
    out = []
    for a, b in zip(ms, ms[1:]):
        union = (a | b).sum()
        out.append(float((a ^ b).sum() / union) if union else 0.0)
    return out


def blobs(mask):
    """8-connected regions of `mask` as lists of (y, x) pixel arrays."""
    seen = np.zeros(mask.shape, bool)
    h, w = mask.shape
    out = []
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        seen[y0, x0] = True
        stack, pixels = [(y0, x0)], []
        while stack:
            y, x = stack.pop()
            pixels.append((y, x))
            for yy in range(max(y - 1, 0), min(y + 2, h)):
                for xx in range(max(x - 1, 0), min(x + 2, w)):
                    if mask[yy, xx] and not seen[yy, xx]:
                        seen[yy, xx] = True
                        stack.append((yy, xx))
        out.append(tuple(np.array(pixels).T))
    return out


def readable(frame, empty):
    """(area, contrast) of each beetle that reads in a still, largest first."""
    a, e = frame @ LUMA, empty @ LUMA
    step = np.abs(a - e)
    found = []
    for px in blobs(step > VISIBLE):
        area, contrast = len(px[0]), float(step[px].mean())
        if area >= MIN_AREA and contrast >= MIN_CONTRAST:
            found.append((area, round(contrast, 3)))
    return sorted(found, reverse=True)


def main():
    args = sys.argv[1:]
    zones = [15.0, 32.0]
    if "--zones" in args:
        i = args.index("--zones")
        zones = [float(z) for z in args[i + 1].split(",")]
        del args[i : i + 2]
    binary, scene_path, out = args[0], Path(args[1]), Path(args[2])
    out.mkdir(parents=True, exist_ok=True)
    scene = json.loads(scene_path.read_text())
    report, failed = [], False
    for zone in zones:
        base = frozen(scene, zone)
        variants = {"authored": base, "empty": without_beetles(base), "still": held_still(base)}
        frames = {}
        for name, s in variants.items():
            # Next to the scene so relative texture paths still resolve.
            path = scene_path.parent / f"_beetle_{name}.json"
            path.write_text(json.dumps(s))
            frames[name] = [render(binary, path, zone + k * STEP) for k in range(FRAMES)]
            path.unlink()
            path.with_suffix(".png").unlink()
        for k, f in enumerate(frames["authored"]):
            Image.fromarray((f * 255).round().astype(np.uint8)).save(out / f"beetle{zone:g}_{k}.png")
        moving = masks(frames["authored"], frames["empty"])
        still = masks(frames["still"], frames["empty"])
        pixels = [int(m.sum()) for m in moving]
        move, rest = motion(moving), motion(still)
        seen = [readable(f, e) for f, e in zip(frames["authored"], frames["empty"])]
        visible = min(pixels) >= MIN_PIXELS
        legible = min(len(s) for s in seen) >= MIN_BEETLES
        moves = min(move) >= MIN_MOTION
        control = max(rest) <= MAX_STILL
        ok = visible and legible and moves and control
        failed |= not ok
        report.append(f"beetles t{zone:g}: {'PASS' if ok else 'FAIL'}")
        report.append(f"  beetle pixels per frame: {pixels} (need >= {MIN_PIXELS})")
        report.append(
            f"  readable beetles per frame: {[len(s) for s in seen]} (need >= {MIN_BEETLES} with area >= {MIN_AREA} px"
            f" and mean luminance step >= {MIN_CONTRAST} vs the floor)"
        )
        for k, s in enumerate(seen):
            report.append(f"    frame {k}: (area px, step) {s}")
        report.append(f"  motion between frames: {[round(m, 3) for m in move]} (need >= {MIN_MOTION})")
        report.append(f"  held-still control: {[round(m, 3) for m in rest]} (must stay <= {MAX_STILL})")
    text = "\n".join(report)
    print(text)
    (out / "beetles.txt").write_text(text + "\n")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
