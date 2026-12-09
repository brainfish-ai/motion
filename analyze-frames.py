#!/usr/bin/env python3
from PIL import Image
import numpy as np

def analyze_frame(path):
    img = Image.open(path)
    arr = np.array(img)
    mean = arr.mean()
    return mean, arr

def compute_diff(before_path, after_path):
    before_mean, before_arr = analyze_frame(before_path)
    after_mean, after_arr = analyze_frame(after_path)
    
    diff = np.abs(before_arr.astype(float) - after_arr.astype(float))
    mad = diff.mean()
    
    return before_mean, after_mean, mad

# Pip t=2
bm, am, mad = compute_diff("/opt/cursor/artifacts/pip-before-t2.png", "/opt/cursor/artifacts/pip-after-t2.png")
print(f"Pip t=2s:")
print(f"  Before mean: {bm:.2f}")
print(f"  After mean:  {am:.2f}")
print(f"  MAD:         {mad:.2f} (out of 255)")
print()

# Pip t=6
bm, am, mad = compute_diff("/opt/cursor/artifacts/pip-before-t6.png", "/opt/cursor/artifacts/pip-after-t6.png")
print(f"Pip t=6s:")
print(f"  Before mean: {bm:.2f}")
print(f"  After mean:  {am:.2f}")
print(f"  MAD:         {mad:.2f} (out of 255)")
print()

# Star t=2
bm, am, mad = compute_diff("/opt/cursor/artifacts/star-before-t2.png", "/opt/cursor/artifacts/star-after-t2.png")
print(f"Little Star t=2s:")
print(f"  Before mean: {bm:.2f}")
print(f"  After mean:  {am:.2f}")
print(f"  MAD:         {mad:.2f} (out of 255)")
print()

# Star t=6
bm, am, mad = compute_diff("/opt/cursor/artifacts/star-before-t6.png", "/opt/cursor/artifacts/star-after-t6.png")
print(f"Little Star t=6s:")
print(f"  Before mean: {bm:.2f}")
print(f"  After mean:  {am:.2f}")
print(f"  MAD:         {mad:.2f} (out of 255)")
print()

# Create zoomed crops of Pip's sweater and beanie showing knit pattern
after_img = Image.open("/opt/cursor/artifacts/pip-after-t2.png")
# Crop sweater region (center area) and zoom 2x
sweater_crop = after_img.crop((400, 250, 700, 450))
sweater_zoom = sweater_crop.resize((sweater_crop.width * 2, sweater_crop.height * 2), Image.NEAREST)
sweater_zoom.save("/opt/cursor/artifacts/pip-sweater-knit-2x.png")
print("✓ Saved pip-sweater-knit-2x.png")

# Crop beanie region (top) and zoom 2x
beanie_crop = after_img.crop((450, 60, 650, 180))
beanie_zoom = beanie_crop.resize((beanie_crop.width * 2, beanie_crop.height * 2), Image.NEAREST)
beanie_zoom.save("/opt/cursor/artifacts/pip-beanie-knit-2x.png")
print("✓ Saved pip-beanie-knit-2x.png")
