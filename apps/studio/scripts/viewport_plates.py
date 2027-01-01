#!/usr/bin/env python3
"""Cuts the viewport's knob and base layers out of the sample render.

Needs numpy and ffmpeg. Rerun after replacing public/assets/hero-lamp.jpg and
update the rectangles in src/components/viewport/plates.ts to match.
"""

import pathlib
import subprocess

import numpy as np

ASSETS = pathlib.Path(__file__).resolve().parent.parent / "public" / "assets"
WIDTH, HEIGHT = 1280, 720

KNOB_RECT = (846, 232, 66, 84)
# Traced on an 8x enlargement whose top-left corner is at (820, 220).
KNOB_OUTLINE = [
    (820 + x / 8, 220 + y / 8)
    for x, y in [
        (268, 372), (300, 318), (340, 272), (380, 242), (430, 227), (520, 232), (588, 244), (642, 278),
        (677, 338), (692, 400), (690, 470), (667, 532), (622, 587), (562, 614), (500, 617), (420, 602),
        (358, 586), (308, 546), (272, 482), (258, 420),
    ]
]
STEM_RIGHT_EDGE = 874
SEAM_COLUMN = 843

BASE_RECT = (612, 455, 360, 190)
# Traced on an enlargement showing the 360px crop 1024px wide.
BASE_OUTLINE = [
    (610 + x * 360 / 1024, 455 + y * 360 / 1024)
    for x, y in [
        (38, 185), (44, 158), (80, 132), (140, 102), (230, 72), (350, 52), (470, 44), (600, 47), (720, 60),
        (822, 88), (902, 123), (948, 158), (954, 186), (954, 332), (942, 364), (902, 404), (822, 439),
        (722, 466), (600, 484), (480, 490), (350, 482), (228, 459), (138, 424), (68, 384), (38, 348),
    ]
]
# The foot of the stem, which passes in front of the base.
STEM_FOOT = [(823.5, 440), (875, 440), (875, 500), (871, 504), (861, 506.5), (849, 507.5), (837, 506.5), (827, 504), (823.5, 500)]


def load():
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(ASSETS / "hero-lamp.jpg"), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True,
        capture_output=True,
    ).stdout
    return np.frombuffer(raw, np.uint8).reshape(HEIGHT, WIDTH, 3).astype(np.float64)


def save(name, rgb, alpha):
    rgba = np.dstack([rgb, alpha * 255]).round().clip(0, 255).astype(np.uint8)
    h, w = alpha.shape
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{w}x{h}", "-i", "-",
         "-frames:v", "1", str(ASSETS / name)],
        input=rgba.tobytes(),
        check=True,
    )


def coverage(rect, outline, samples=4):
    """Fraction of each pixel in `rect` that lies inside `outline`."""
    x0, y0, w, h = rect
    offsets = (np.arange(samples) + 0.5) / samples
    xs = (x0 + np.arange(w)[:, None] + offsets[None, :]).ravel()
    ys = (y0 + np.arange(h)[:, None] + offsets[None, :]).ravel()
    gx, gy = np.meshgrid(xs, ys)
    inside = np.zeros(gx.shape, bool)
    for (ax, ay), (bx, by) in zip(outline, outline[1:] + outline[:1]):
        if ay != by:
            inside ^= ((ay > gy) != (by > gy)) & (gx < (bx - ax) * (gy - ay) / (by - ay) + ax)
    return inside.reshape(h, samples, w, samples).mean(axis=(1, 3))


def spread(mask, radius, pick):
    padded = np.pad(mask, radius, mode="edge")
    size = 2 * radius + 1
    windows = np.lib.stride_tricks.sliding_window_view(padded, (size, size))
    return pick(windows, axis=(2, 3))


def clean_plate(image):
    """Rebuilds what the knob hides: the stem and backdrop are both uniform top to bottom."""
    x0, y0, w, h = KNOB_RECT
    top, bottom = y0 + 2, y0 + h - 2
    t = np.clip((np.arange(y0, y0 + h) - top) / (bottom - top), 0, 1)[:, None, None]

    def between(columns):
        return image[top, columns][None] * (1 - t) + image[bottom, columns][None] * t

    columns = np.arange(x0, x0 + w)
    plate = between(columns)
    seam = image[y0 : y0 + h, SEAM_COLUMN : SEAM_COLUMN + 1] - between(np.array([SEAM_COLUMN]))
    plate += seam * (columns < STEM_RIGHT_EDGE)[None, :, None]

    backdrop = columns >= STEM_RIGHT_EDGE
    grain = image[y0 : y0 + h, x0 + 70 : x0 + 70 + w]
    grain = grain - grain.mean(axis=0, keepdims=True)
    plate[:, backdrop] += grain[:, backdrop] * 0.8

    removal = spread(coverage(KNOB_RECT, KNOB_OUTLINE), 7, np.max)
    return plate, spread(removal, 3, np.mean)


def base_alpha(image):
    x0, y0, w, h = BASE_RECT
    luminance = image[y0 : y0 + h, x0 : x0 + w] @ np.array([0.2126, 0.7152, 0.0722])
    # Averaging first keeps the stone's dark pores opaque while the stem and backdrop drop out.
    bright = np.clip((spread(luminance, 2, np.median) - 70) / 24, 0, 1)
    # The trace runs just inside the stone, so grow it and let the luminance find the true edge.
    outline = spread(coverage(BASE_RECT, BASE_OUTLINE), 3, np.max)
    return np.minimum(outline, bright) * (1 - coverage(BASE_RECT, STEM_FOOT))


def crop(image, rect):
    x0, y0, w, h = rect
    return image[y0 : y0 + h, x0 : x0 + w]


def main():
    image = load()
    plate, plate_alpha = clean_plate(image)
    save("lamp-knob-plate.png", plate, plate_alpha)
    save("lamp-knob.png", crop(image, KNOB_RECT), coverage(KNOB_RECT, KNOB_OUTLINE))
    save("lamp-base.png", crop(image, BASE_RECT), base_alpha(image))


if __name__ == "__main__":
    main()
