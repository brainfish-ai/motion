#!/usr/bin/env python3
from PIL import Image
import numpy as np

def compute_diff(path1, path2):
    img1 = np.array(Image.open(path1))
    img2 = np.array(Image.open(path2))
    diff = np.abs(img1.astype(float) - img2.astype(float))
    return diff.mean()

# Check frames at 10s, 12s, 14s
mad_10_12 = compute_diff("/opt/cursor/artifacts/pip-check-f10.png", "/opt/cursor/artifacts/pip-check-f12.png")
mad_12_14 = compute_diff("/opt/cursor/artifacts/pip-check-f12.png", "/opt/cursor/artifacts/pip-check-f14.png")
mad_10_14 = compute_diff("/opt/cursor/artifacts/pip-check-f10.png", "/opt/cursor/artifacts/pip-check-f14.png")

print(f"Pip video frame differences (mean absolute difference / 255):")
print(f"  10s vs 12s: {mad_10_12:.2f}")
print(f"  12s vs 14s: {mad_12_14:.2f}")
print(f"  10s vs 14s: {mad_10_14:.2f}")

if mad_10_12 > 1 and mad_12_14 > 1 and mad_10_14 > 1:
    print("✓ Video shows real motion (all differences > 1)")
else:
    print("✗ Frames appear nearly identical")
