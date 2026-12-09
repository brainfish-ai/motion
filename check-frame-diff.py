#!/usr/bin/env python3
from PIL import Image
import numpy as np

def compute_diff(path1, path2):
    img1 = np.array(Image.open(path1))
    img2 = np.array(Image.open(path2))
    diff = np.abs(img1.astype(float) - img2.astype(float))
    return diff.mean()

# Pip frames
mad_2_5 = compute_diff("/opt/cursor/artifacts/pip-frame-2s.png", "/opt/cursor/artifacts/pip-frame-5s.png")
mad_5_8 = compute_diff("/opt/cursor/artifacts/pip-frame-5s.png", "/opt/cursor/artifacts/pip-frame-8s.png")
mad_2_8 = compute_diff("/opt/cursor/artifacts/pip-frame-2s.png", "/opt/cursor/artifacts/pip-frame-8s.png")

print(f"Pip MAD (mean absolute difference):")
print(f"  2s vs 5s: {mad_2_5:.2f}")
print(f"  5s vs 8s: {mad_5_8:.2f}")
print(f"  2s vs 8s: {mad_2_8:.2f}")

if mad_2_5 > 1 and mad_5_8 > 1 and mad_2_8 > 1:
    print("✓ Frames show real motion (all diffs > 1)")
else:
    print("✗ Frames appear static or nearly identical")
