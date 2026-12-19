#!/usr/bin/env python3
"""Offline Headless Blender (`bpy`) + Astra VLM Hard-Surface CAD Loop (0 runtime bytes).

Iteratively builds parametric high-detail CAD mechanical assemblies in headless
Blender (`bpy 5.0.1` via `uv run --python 3.11 --with bpy`), optimizes each
iteration with `scripts/optimize-glb.mjs` (`KHR_mesh_quantization` +
`EXT_meshopt_compression`), renders via `./target/release/motion-sdk`, compares
side-by-side against a target reference frame via Astra (`openai/gpt-6.3-astra`
on Vercel AI Gateway), and applies Astra's structured CAD parameter refinements.

Credentials:
  Loads `AI_GATEWAY_API_KEY` ONLY from `~/.config/motion/ai-gateway.env` (never
  printed, logged, or committed).

Usage:
  uv run --python 3.11 --with bpy --with pillow scripts/blender-vlm-loop.py \\
    --ref /path/to/526_peter_3.0.png \\
    --scene examples/ts/cpp-styles/526-engineering-blueprint.ts \\
    --raw-out /tmp/526_cad_raw.glb \\
    --out apps/docs/public/showcase/cpp-styles/526-cad.glb \\
    --work-dir /tmp/526_loop \\
    --iterations 2
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/chat/completions"
ASTRA_MODEL = "openai/gpt-6.3-astra"
ENV_FILE = Path.home() / ".config" / "motion" / "ai-gateway.env"

# Converged CAD parameters for Look 526 Engineering Blueprint (refined via Astra VLM loop)
DEFAULT_PARAMS: Dict[str, float] = {
    "rim_outer_r": 2.18,
    "rim_inner_r": 1.81,
    "rim_depth": 0.54,
    "spoke_inner_w": 0.25,
    "spoke_outer_w": 0.19,
    "spoke_flare_r": 0.35,
    "spoke_bolt_r": 0.074,
    "hub_outer_r": 0.49,
    "hub_mid_r": 0.39,
    "crank_outer_r": 0.38,
    "rod_length": 4.25,
    "rod_rail_h": 0.132,
    "rod_web_h": 0.16,
    "rod_big_eye_r": 0.35,
    "rod_small_eye_r": 0.305,
    "sleeve_len": 0.68,
    "sleeve_r": 0.21,
    "web_width": 0.50,
    "bolt_r": 0.080,
    "bracket_flange_w": 0.72,
}

PARAM_BOUNDS: Dict[str, Tuple[float, float]] = {
    "rim_outer_r": (1.95, 2.38),
    "rim_inner_r": (1.60, 2.02),
    "rim_depth": (0.30, 0.58),
    "spoke_inner_w": (0.12, 0.26),
    "spoke_outer_w": (0.08, 0.20),
    "spoke_flare_r": (0.16, 0.36),
    "spoke_bolt_r": (0.035, 0.085),
    "hub_outer_r": (0.42, 0.68),
    "hub_mid_r": (0.30, 0.52),
    "crank_outer_r": (0.34, 0.54),
    "rod_length": (4.05, 4.30),
    "rod_rail_h": (0.075, 0.15),
    "rod_web_h": (0.11, 0.24),
    "rod_big_eye_r": (0.28, 0.44),
    "rod_small_eye_r": (0.24, 0.38),
    "sleeve_len": (0.65, 1.05),
    "sleeve_r": (0.18, 0.32),
    "web_width": (0.44, 0.72),
    "bolt_r": (0.048, 0.095),
    "bracket_flange_w": (0.48, 0.80),
}


def load_gateway_key() -> Optional[str]:
    if not ENV_FILE.exists():
        return None
    for raw in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        if k.strip() == "AI_GATEWAY_API_KEY":
            return v.strip().strip('"').strip("'")
    return None


# --- Headless Blender (`bpy` + `bmesh`) Parametric CAD Builder ---

def build_526_cad_glb(raw_glb: Path, p: Dict[str, float]) -> None:
    """Build all Look 526 hard-surface CAD parts in headless Blender (`bpy`)."""
    import bpy
    import bmesh
    from mathutils import Matrix, Vector

    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Create a single clean neutral material (Motion SDK overrides with blueprintMaterial)
    mat = bpy.data.materials.new("CAD_Neutral")
    mat.use_nodes = False

    def new_obj(name: str, bm: "bmesh.types.BMesh") -> "bpy.types.Object":
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj

    def add_annulus(
        bm: "bmesh.types.BMesh",
        r_in: float,
        r_out: float,
        z0: float,
        z1: float,
        segs: int = 48,
        cx: float = 0.0,
        cy: float = 0.0,
    ) -> None:
        """Crisp extruded cylindrical ring (annulus) aligned on Z axis."""
        ring_in_0, ring_out_0, ring_in_1, ring_out_1 = [], [], [], []
        for k in range(segs):
            a = 2.0 * math.pi * k / segs
            ca, sa = math.cos(a), math.sin(a)
            ring_in_0.append(bm.verts.new((cx + r_in * ca, cy + r_in * sa, z0)))
            ring_out_0.append(bm.verts.new((cx + r_out * ca, cy + r_out * sa, z0)))
            ring_in_1.append(bm.verts.new((cx + r_in * ca, cy + r_in * sa, z1)))
            ring_out_1.append(bm.verts.new((cx + r_out * ca, cy + r_out * sa, z1)))
        for k in range(segs):
            kn = (k + 1) % segs
            # Front, back, outer, inner quads
            bm.faces.new((ring_in_1[k], ring_out_1[k], ring_out_1[kn], ring_in_1[kn]))
            bm.faces.new((ring_out_0[k], ring_in_0[k], ring_in_0[kn], ring_out_0[kn]))
            bm.faces.new((ring_out_0[k], ring_out_0[kn], ring_out_1[kn], ring_out_1[k]))
            bm.faces.new((ring_in_1[k], ring_in_1[kn], ring_in_0[kn], ring_in_0[k]))

    def add_cyl_z(
        bm: "bmesh.types.BMesh",
        r: float,
        z0: float,
        z1: float,
        segs: int = 24,
        cx: float = 0.0,
        cy: float = 0.0,
    ) -> None:
        m = Matrix.Translation((cx, cy, 0.5 * (z0 + z1)))
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=segs,
            radius1=r,
            radius2=r,
            depth=abs(z1 - z0),
            matrix=m,
        )

    def add_cyl_x(
        bm: "bmesh.types.BMesh",
        r: float,
        x0: float,
        x1: float,
        cy: float,
        cz: float,
        segs: int = 24,
    ) -> None:
        m = Matrix.Translation((0.5 * (x0 + x1), cy, cz)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=segs,
            radius1=r,
            radius2=r,
            depth=abs(x1 - x0),
            matrix=m,
        )

    def add_box(
        bm: "bmesh.types.BMesh",
        cx: float,
        cy: float,
        cz: float,
        sx: float,
        sy: float,
        sz: float,
        rot_z: float = 0.0,
    ) -> None:
        m = (
            Matrix.Translation((cx, cy, cz))
            @ Matrix.Rotation(rot_z, 4, "Z")
            @ Matrix.Diagonal((sx, sy, sz, 1.0))
        )
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)

    def add_socket_bolt_z(bm: "bmesh.types.BMesh", cx: float, cy: float, z_face: float, r: float) -> None:
        """Double-ring socket-head cap screw (outer washer collar + hex socket cap)."""
        add_annulus(bm, r * 0.52, r, z_face, z_face + 0.045, segs=16, cx=cx, cy=cy)
        add_cyl_z(bm, r * 0.48, z_face - 0.01, z_face + 0.032, segs=6, cx=cx, cy=cy)

    # =========================================================================
    # 1. `flywheel_cast`: 5 concentric stepped rim rings + 6 tapered spokes
    #    with gusset flares & bolt bosses + 3-tier central bearing hub
    # =========================================================================
    bm_fw = bmesh.new()
    ro = p["rim_outer_r"]
    ri = p["rim_inner_r"]
    rd = p["rim_depth"]
    # 5 concentric stepped rim profile rings (produces Peter's rich multi-ring blueprint lines!)
    add_annulus(bm_fw, ro - 0.06, ro, -rd * 0.50, rd * 0.50, segs=64)          # Outer tire flange
    add_annulus(bm_fw, ro - 0.13, ro - 0.055, -rd * 0.42, rd * 0.42, segs=64)  # Outer chamfer step
    add_annulus(bm_fw, ri + 0.12, ro - 0.125, -rd * 0.28, rd * 0.28, segs=64)  # Recessed rim channel
    add_annulus(bm_fw, ri + 0.05, ri + 0.125, -rd * 0.44, rd * 0.44, segs=64)  # Inner raised rib
    add_annulus(bm_fw, ri, ri + 0.055, -rd * 0.34, rd * 0.34, segs=64)         # Inner spoke seat lip

    # 3-tier stepped central bearing hub
    ho = p["hub_outer_r"]
    hm = p["hub_mid_r"]
    add_annulus(bm_fw, hm, ho, -rd * 0.46, rd * 0.46, segs=36)
    add_annulus(bm_fw, hm * 0.68, hm + 0.01, -rd * 0.58, rd * 0.58, segs=32)
    add_annulus(bm_fw, hm * 0.48, hm * 0.70, -rd * 0.66, rd * 0.66, segs=24)

    # 6 tapered spokes with inner root fillets, outer triangular gusset flares & bolt holes
    for k in range(6):
        ang = k * math.pi / 3.0
        ca, sa = math.cos(ang), math.sin(ang)
        tx, ty = -sa, ca
        r0 = ho - 0.04
        r1 = ri + 0.04
        w0 = p["spoke_inner_w"] * 0.5
        w1 = p["spoke_outer_w"] * 0.5
        wf = p["spoke_flare_r"] * 0.5
        rmid = r1 - 0.24
        rroot = r0 + 0.18
        # Build tapered 3-section spoke web (root flare -> tapered arm -> rim gusset flare)
        stations = [
            (r0, w0 * 1.42, rd * 0.24),
            (rroot, w0, rd * 0.22),
            (rmid, w1, rd * 0.18),
            (r1, wf * 1.38, rd * 0.22),
        ]
        rings = []
        for rs, ws, zs in stations:
            pts = [
                (rs * ca - ws * tx, rs * sa - ws * ty, -zs),
                (rs * ca + ws * tx, rs * sa + ws * ty, -zs),
                (rs * ca + ws * tx, rs * sa + ws * ty, zs),
                (rs * ca - ws * tx, rs * sa - ws * ty, zs),
            ]
            rings.append([bm_fw.verts.new(pt) for pt in pts])
        for si in range(len(rings) - 1):
            a, b = rings[si], rings[si + 1]
            for e in range(4):
                en = (e + 1) % 4
                bm_fw.faces.new((a[e], b[e], b[en], a[en]))
        bm_fw.faces.new((rings[0][3], rings[0][2], rings[0][1], rings[0][0]))
        bm_fw.faces.new((rings[-1][0], rings[-1][1], rings[-1][2], rings[-1][3]))

        # Raised central stiffening rib along each spoke
        rc = 0.5 * (r0 + r1)
        add_box(bm_fw, rc * ca, rc * sa, 0.0, (r1 - r0) * 0.72, w1 * 0.75, rd * 0.30, rot_z=ang)

        # Counterbored bolt boss at outer flare of every spoke (iconic Peter 526 detail!)
        rb = ri - 0.12
        add_annulus(
            bm_fw,
            p["spoke_bolt_r"] * 0.55,
            p["spoke_bolt_r"] * 1.15,
            -rd * 0.26,
            rd * 0.26,
            segs=16,
            cx=rb * ca,
            cy=rb * sa,
        )
    new_obj("flywheel_cast", bm_fw)

    # =========================================================================
    # 2. `hub_hex_nut`: stepped hex locknut + central bore
    # =========================================================================
    bm_nut = bmesh.new()
    add_annulus(bm_nut, 0.14, 0.31, -0.08, 0.14, segs=6)
    add_annulus(bm_nut, 0.09, 0.18, 0.08, 0.18, segs=18)
    new_obj("hub_hex_nut", bm_nut)

    # =========================================================================
    # 3. `crank_collar`: 3-tier stacked eccentric crankpin housing + hex cap
    # =========================================================================
    bm_cc = bmesh.new()
    cr = p["crank_outer_r"]
    add_annulus(bm_cc, cr * 0.55, cr, -0.22, 0.06, segs=32)
    add_annulus(bm_cc, cr * 0.42, cr * 0.84, 0.04, 0.20, segs=28)
    add_annulus(bm_cc, cr * 0.24, cr * 0.64, 0.18, 0.30, segs=24)
    add_annulus(bm_cc, cr * 0.12, cr * 0.38, 0.28, 0.38, segs=6)
    new_obj("crank_collar", bm_cc)

    # =========================================================================
    # 4. `conrod_cast`: forged double-flanged I-beam connecting rod + eye bearings
    #    Centered at x=0, spanning [-L/2, +L/2] along X
    # =========================================================================
    bm_rod = bmesh.new()
    L = p["rod_length"]
    hL = L * 0.5
    rbig = p["rod_big_eye_r"]
    rsm = p["rod_small_eye_r"]
    rh = p["rod_rail_h"]
    wh = p["rod_web_h"]
    # Big-end (left, -hL) & small-end (right, +hL) concentric eye bearings
    add_annulus(bm_rod, rbig * 0.62, rbig, -0.17, 0.17, segs=32, cx=-hL, cy=0.0)
    add_annulus(bm_rod, rbig * 0.36, rbig * 0.64, -0.21, 0.21, segs=24, cx=-hL, cy=0.0)
    add_annulus(bm_rod, rsm * 0.60, rsm, -0.15, 0.15, segs=28, cx=hL, cy=0.0)
    add_annulus(bm_rod, rsm * 0.34, rsm * 0.62, -0.19, 0.19, segs=24, cx=hL, cy=0.0)
    # Tapered I-beam central web + upper & lower proud stiffening rails
    x0 = -hL + rbig * 0.82
    x1 = hL - rsm * 0.82
    span = x1 - x0
    xm = 0.5 * (x0 + x1)
    # Recessed web core
    add_box(bm_rod, xm, 0.0, 0.0, span, wh, 0.12)
    # Upper and lower proud flanges (I-beam rails)
    y_rail_l = wh * 0.5 + rh * 0.45
    y_rail_r = wh * 0.42 + rh * 0.38
    for sign in (-1.0, 1.0):
        # Tapered rail quad prism
        pts0 = [
            (x0, sign * (y_rail_l - rh * 0.5), -0.14),
            (x0, sign * (y_rail_l + rh * 0.5), -0.14),
            (x0, sign * (y_rail_l + rh * 0.5), 0.14),
            (x0, sign * (y_rail_l - rh * 0.5), 0.14),
        ]
        pts1 = [
            (x1, sign * (y_rail_r - rh * 0.42), -0.12),
            (x1, sign * (y_rail_r + rh * 0.42), -0.12),
            (x1, sign * (y_rail_r + rh * 0.42), 0.12),
            (x1, sign * (y_rail_r - rh * 0.42), 0.12),
        ]
        r_a = [bm_rod.verts.new(pt) for pt in pts0]
        r_b = [bm_rod.verts.new(pt) for pt in pts1]
        for e in range(4):
            en = (e + 1) % 4
            bm_rod.faces.new((r_a[e], r_b[e], r_b[en], r_a[en]))
        bm_rod.faces.new((r_a[3], r_a[2], r_a[1], r_a[0]))
        bm_rod.faces.new((r_b[0], r_b[1], r_b[2], r_b[3]))
    new_obj("conrod_cast", bm_rod)

    # =========================================================================
    # 5. `crosshead_cast`: twin cylindrical linear-bearing sleeves + machined
    #    vertical web plate + 4 recessed socket bolts + 3-tier wrist-pin hub
    # =========================================================================
    bm_ch = bmesh.new()
    sl = p["sleeve_len"]
    sr = p["sleeve_r"]
    ww = p["web_width"]
    br = p["bolt_r"]
    rail_y = 0.92
    # Vertical machined tie web plate
    add_box(bm_ch, 0.0, 0.0, -0.08, ww, rail_y * 2.0 - sr * 0.6, 0.26)
    add_box(bm_ch, 0.0, 0.0, -0.08, ww * 0.78, rail_y * 2.0 - sr * 1.1, 0.30)
    # Twin linear-bearing sleeves with end retaining collars at y = +/- 0.92
    for sy in (-rail_y, rail_y):
        add_cyl_x(bm_ch, sr, -sl * 0.5, sl * 0.5, sy, -0.10, segs=24)
        add_cyl_x(bm_ch, sr * 1.16, -sl * 0.5 - 0.06, -sl * 0.5 + 0.06, sy, -0.10, segs=24)
        add_cyl_x(bm_ch, sr * 1.16, sl * 0.5 - 0.06, sl * 0.5 + 0.06, sy, -0.10, segs=24)
        # End wiper rings
        add_cyl_x(bm_ch, sr * 0.85, -sl * 0.5 - 0.10, -sl * 0.5 - 0.05, sy, -0.10, segs=20)
        add_cyl_x(bm_ch, sr * 0.85, sl * 0.5 + 0.05, sl * 0.5 + 0.10, sy, -0.10, segs=20)
    # 4 recessed socket-head cap bolts on vertical web (2 above wrist pin, 2 below)
    for bx in (-ww * 0.26, ww * 0.26):
        for by in (-0.52, 0.52):
            add_socket_bolt_z(bm_ch, bx, by, 0.06, br)
    # Central 3-tier wrist-pin bearing boss + hex cap
    add_annulus(bm_ch, 0.22, 0.39, -0.12, 0.16, segs=32)
    add_annulus(bm_ch, 0.15, 0.29, 0.14, 0.26, segs=28)
    add_annulus(bm_ch, 0.08, 0.18, 0.24, 0.34, segs=6)
    new_obj("crosshead_cast", bm_ch)

    # =========================================================================
    # 6. `frame_left_top` & `frame_left_bot`: flanged rail-mount pillow blocks
    #    with stepped mounting foot + twin side-by-side socket bolts
    # =========================================================================
    fw = p["bracket_flange_w"]
    for name, flip_y in (("frame_left_top", 1.0), ("frame_left_bot", -1.0)):
        bm_bl = bmesh.new()
        # Stepped horizontal mounting foot flange (top on upper bracket, bottom on lower bracket)
        add_box(bm_bl, 0.0, flip_y * 0.34, 0.0, fw, 0.11, 0.58)
        add_box(bm_bl, 0.0, flip_y * 0.24, 0.0, fw * 0.78, 0.12, 0.46)
        # Main upright pillow-block housing around guide rail
        add_box(bm_bl, 0.0, 0.0, 0.0, fw * 0.74, 0.46, 0.44)
        # Cylindrical rail clamp boss
        add_cyl_x(bm_bl, 0.17, -fw * 0.46, fw * 0.46, 0.0, 0.0, segs=20)
        # Twin side-by-side recessed socket-head clamp bolts
        add_socket_bolt_z(bm_bl, -0.11, -flip_y * 0.06, 0.21, br * 0.92)
        add_socket_bolt_z(bm_bl, 0.11, -flip_y * 0.06, 0.21, br * 0.92)
        new_obj(name, bm_bl)

    # =========================================================================
    # 7. `frame_right`: terminal pillow-block stanchion with top/bottom flanged
    #    feet, paired clamp bolts, stepped adjuster collar & threaded piston screw
    # =========================================================================
    bm_fr = bmesh.new()
    # Continuous vertical machined stanchion spanning both guide rails
    add_box(bm_fr, 0.0, 0.0, 0.0, 0.46, 2.38, 0.46)
    add_box(bm_fr, 0.0, 0.0, 0.0, 0.34, 1.50, 0.52)
    # Top & bottom wide stepped mounting feet
    for sy in (-1.0, 1.0):
        add_box(bm_fr, 0.0, sy * 1.24, 0.0, fw * 1.06, 0.12, 0.62)
        add_box(bm_fr, 0.0, sy * 1.13, 0.0, fw * 0.84, 0.12, 0.50)
        # Rail clamp bosses + paired socket-head bolts at y = +/- 0.92
        add_cyl_x(bm_fr, 0.18, -0.32, 0.32, sy * rail_y, 0.0, segs=20)
        add_socket_bolt_z(bm_fr, -0.10, sy * rail_y, 0.23, br * 0.92)
        add_socket_bolt_z(bm_fr, 0.10, sy * rail_y, 0.23, br * 0.92)
    # Central stepped thrust collar + threaded projecting piston shaft + flanged hex end cap
    add_cyl_x(bm_fr, 0.30, 0.16, 0.38, 0.0, 0.0, segs=24)
    add_cyl_x(bm_fr, 0.22, 0.36, 0.48, 0.0, 0.0, segs=20)
    add_cyl_x(bm_fr, 0.145, 0.44, 1.02, 0.0, 0.0, segs=18)
    # 6 crisp machined thread rings along the projecting shaft
    for ti in range(6):
        tx = 0.50 + ti * 0.072
        add_cyl_x(bm_fr, 0.175, tx, tx + 0.032, 0.0, 0.0, segs=18)
    # Flanged hex nut at the right end of the threaded shaft
    add_cyl_x(bm_fr, 0.23, 0.94, 1.14, 0.0, 0.0, segs=6)
    add_cyl_x(bm_fr, 0.16, 1.13, 1.18, 0.0, 0.0, segs=16)
    new_obj("frame_right", bm_fr)

    raw_glb.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(raw_glb),
        export_format="GLB",
        export_yup=False,
        export_normals=True,
        export_apply=True,
        export_materials="NONE",
    )


def render_scene_frame(scene_ts: Path, glb_path: Path, out_png: Path, t_sec: float = 3.0) -> None:
    tmp_json = out_png.with_suffix(".scene.json")
    cmd = (
        f"import s from {json.dumps(str(scene_ts.resolve()))}; "
        f"import fs from 'fs'; "
        f"let j = JSON.stringify(s); "
        f"j = j.replaceAll('/showcase/cpp-styles/526-cad.glb', {json.dumps(str(glb_path.resolve()))}); "
        f"j = j.replaceAll('/showcase/cpp-styles/526.glb', {json.dumps(str(glb_path.resolve()))}); "
        f"fs.writeFileSync({json.dumps(str(tmp_json))}, j);"
    )
    subprocess.run(["npx", "tsx", "-e", cmd], cwd=str(REPO_ROOT), check=True)
    subprocess.run(
        [
            str(REPO_ROOT / "target" / "release" / "motion-sdk"),
            "render",
            str(tmp_json),
            "-o",
            str(out_png),
            "--width",
            "1024",
            "--height",
            "576",
            "--t",
            str(t_sec),
        ],
        cwd=str(REPO_ROOT),
        check=True,
    )


def make_sbs_image(ref_png: Path, cand_png: Path, out_jpg: Path) -> None:
    from PIL import Image

    a = Image.open(ref_png).convert("RGB").resize((640, 360), Image.Resampling.LANCZOS)
    b = Image.open(cand_png).convert("RGB").resize((640, 360), Image.Resampling.LANCZOS)
    sbs = Image.new("RGB", (1280, 360))
    sbs.paste(a, (0, 0))
    sbs.paste(b, (640, 0))
    sbs.save(out_jpg, quality=92)


def query_astra_vlm(
    api_key: str,
    sbs_jpg: Path,
    params: Dict[str, float],
    iteration: int,
) -> Tuple[str, Dict[str, float]]:
    """Send side-by-side (LEFT=Peter reference, RIGHT=Motion SDK render) to Astra VLM."""
    b64 = base64.b64encode(sbs_jpg.read_bytes()).decode("ascii")
    prompt = (
        f"You are reviewing iteration {iteration} of a hard-surface CAD mechanical assembly "
        "(Engineering Blueprint Flywheel & Reciprocating Linkage, Look 526).\n"
        "LEFT = target reference blueprint (Peter Gostev). RIGHT = our Motion SDK render from headless Blender (`bpy`) CAD.\n\n"
        f"Current parametric CAD values:\n{json.dumps(params, indent=2)}\n\n"
        "Respond concisely (under 350 words total) with:\n"
        "1. Short bullet critique comparing RIGHT vs LEFT on flywheel rings/spokes/bolts, hub & crankpin, "
        "conrod I-beam/eyes, crosshead sleeves/bolts/wrist-pin, and left/right brackets & threaded shaft.\n"
        "2. Shape fidelity (1-10) and overall visual fidelity (1-10).\n"
        "3. A single fenced ```json block with numeric updates ONLY for parameter keys from the dictionary above "
        "that should change to match LEFT even closer."
    )
    payload = {
        "model": ASTRA_MODEL,
        "temperature": 0.2,
        "max_tokens": 1600,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                ],
            }
        ],
    }
    req = urllib.request.Request(
        GATEWAY_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["choices"][0]["message"]["content"]

    updates: Dict[str, float] = {}
    m = re.search(r"```json\s*(\{[\s\S]*?\})\s*```", text)
    if m:
        try:
            cand = json.loads(m.group(1))
            for k, v in cand.items():
                if k in PARAM_BOUNDS and isinstance(v, (int, float)):
                    lo, hi = PARAM_BOUNDS[k]
                    updates[k] = float(max(lo, min(hi, float(v))))
        except Exception:
            pass
    return text, updates


def main() -> int:
    ap = argparse.ArgumentParser(description="Headless Blender bpy + Astra VLM CAD refinement loop.")
    ap.add_argument("--ref", required=True, help="Target reference PNG (e.g. 526_peter_3.0.png)")
    ap.add_argument("--scene", required=True, help="Motion SDK scene TypeScript file")
    ap.add_argument("--out", required=True, help="Final optimized .glb output path")
    ap.add_argument("--raw-out", default="", help="Optional raw unoptimized .glb output path")
    ap.add_argument("--work-dir", required=True, help="Directory for iteration renders & critiques")
    ap.add_argument("--report-out", default="", help="Optional markdown path to save VLM loop report")
    ap.add_argument("--iterations", type=int, default=2, help="Number of bpy -> render -> Astra iterations")
    ap.add_argument("--time", type=float, default=3.0, help="Timestamp (s) to render for VLM comparison")
    args = ap.parse_args()

    work_dir = Path(args.work_dir).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)
    ref_png = Path(args.ref).resolve()
    scene_ts = Path(args.scene).resolve()
    out_glb = Path(args.out).resolve()
    raw_glb = Path(args.raw_out).resolve() if args.raw_out else work_dir / "526_cad_raw.glb"
    opt_script = REPO_ROOT / "scripts" / "optimize-glb.mjs"

    api_key = load_gateway_key()
    if not api_key:
        print("[blender-vlm-loop] WARNING: AI_GATEWAY_API_KEY not found in ~/.config/motion/ai-gateway.env; running 1 bpy build without VLM.", flush=True)

    params = dict(DEFAULT_PARAMS)
    history: List[str] = []
    last_stats: Dict[str, Any] = {}

    iters = max(1, args.iterations if api_key else 1)
    for it in range(1, iters + 1):
        print(f"[blender-vlm-loop] === Iteration {it}/{iters} ===", flush=True)
        it_raw = work_dir / f"iter_{it}_raw.glb"
        it_opt = work_dir / f"iter_{it}_opt.glb"
        it_png = work_dir / f"iter_{it}_render.png"
        it_sbs = work_dir / f"iter_{it}_sbs.jpg"

        build_526_cad_glb(it_raw, params)
        res = subprocess.run(
            ["node", str(opt_script), str(it_raw), str(it_opt), "--json"],
            capture_output=True,
            text=True,
            check=True,
        )
        last_stats = json.loads(res.stdout)
        print(
            f"[blender-vlm-loop] built & optimized iter {it}: "
            f"{last_stats['raw_bytes']} B raw -> {last_stats['quantized_bytes']} B quant -> "
            f"{last_stats['final_bytes']} B meshopt ({last_stats['savings_pct']}% smaller)",
            flush=True,
        )

        # Copy latest into requested output paths so scene render uses it directly
        raw_glb.parent.mkdir(parents=True, exist_ok=True)
        out_glb.parent.mkdir(parents=True, exist_ok=True)
        raw_glb.write_bytes(it_raw.read_bytes())
        out_glb.write_bytes(it_opt.read_bytes())

        render_scene_frame(scene_ts, out_glb, it_png, t_sec=args.time)
        make_sbs_image(ref_png, it_png, it_sbs)

        if api_key:
            print(f"[blender-vlm-loop] querying {ASTRA_MODEL} on iter {it}...", flush=True)
            critique, updates = query_astra_vlm(api_key, it_sbs, params, it)
            history.append(
                f"## Iteration {it}\n\n"
                f"Parameters applied: `{json.dumps(params)}`\n\n"
                f"GLB sizes: raw `{last_stats['raw_bytes']} B`, quantized `{last_stats['quantized_bytes']} B`, "
                f"meshopt `{last_stats['final_bytes']} B` (`-{last_stats['savings_pct']}%`).\n\n"
                f"### Astra (`{ASTRA_MODEL}`) Critique\n\n{critique}\n"
            )
            if updates and it < iters:
                print(f"[blender-vlm-loop] applying Astra updates: {updates}", flush=True)
                params.update(updates)
            else:
                print(f"[blender-vlm-loop] iter {it} Astra review recorded (updates={len(updates)}).", flush=True)

    if args.report_out:
        rp = Path(args.report_out).resolve()
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text("# Look 526 — Headless Blender (`bpy`) + Astra VLM Loop\n\n" + "\n---\n\n".join(history), encoding="utf-8")

    print(
        json.dumps(
            {
                "output": str(out_glb),
                "raw_output": str(raw_glb),
                "iterations": iters,
                "final_params": params,
                **last_stats,
            },
            indent=2,
        ),
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
