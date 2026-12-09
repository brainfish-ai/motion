#!/usr/bin/env python3
from PIL import Image
import numpy as np

def compute_diff(path1, path2):
    img1 = np.array(Image.open(path1))
    img2 = np.array(Image.open(path2))
    diff = np.abs(img1.astype(float) - img2.astype(float))
    return diff.mean()

# Pip frames at 6s, 9s, 12s
mad_6_9 = compute_diff("/opt/cursor/artifacts/pip-f6.png", "/opt/cursor/artifacts/pip-f9.png")
mad_9_12 = compute_diff("/opt/cursor/artifacts/pip-f9.png", "/opt/cursor/artifacts/pip-f12.png")
mad_6_12 = compute_diff("/opt/cursor/artifacts/pip-f6.png", "/opt/cursor/artifacts/pip-f12.png")

print(f"Pip frame differences (mean absolute difference out of 255):")
print(f"  6s vs 9s:  {mad_6_9:.2f}")
print(f"  9s vs 12s: {mad_9_12:.2f}")
print(f"  6s vs 12s: {mad_6_12:.2f}")

if mad_6_9 > 2 and mad_9_12 > 2 and mad_6_12 > 2:
    print("✓ Video shows real motion (all differences > 2)")
else:
    print("⚠ Frames are very similar - check if animation is playing")
