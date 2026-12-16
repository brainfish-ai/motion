#!/usr/bin/env python3
"""Offline build-time Auto-Rig + Bone Normalizer + Top-4 Weight Clamper (0 runtime bytes).

Uses pinned MIT / Apache-2.0 weights ONLY:
  - Model : jasongzy/Make-It-Animatable
    - Code    : MIT       (github.com/jasongzy/Make-It-Animatable @ edbe5b8ddda1cc4b45e54b8ccf383a264591de29)
    - Weights : Apache-2.0 (huggingface.co/jasongzy/Make-It-Animatable @ ca0daf6cb164f939e77bf32667513fc7558d5f98)
      - output/best/new/joints_coarse.pth  (neural 52-joint Mixamo skeleton localizer)
      - output/best/new/bw.pth             (neural per-vertex blend-weight predictor)

Runs locally on Apple Silicon MPS, CUDA, or CPU via pure-PyTorch shims for
`torch_cluster.fps` and `pytorch3d.transforms`.

Outputs a clean glTF 2.0 `.glb` with:
  - Motion SDK canonical humanoid bone names (`crates/motion-sdk-spec/src/humanoid.rs`)
  - Clamped top-4 normalized u8 skin weights (`JOINTS_0` / `WEIGHTS_0`, sum == 255)
  - Optional `--knight-parts` semantic segmentation + rapier/visor attachments +
    `HeroDuel` / `RedLunge` / `Clash` fencing clips for Look 136
  - `KHR_mesh_quantization` + `EXT_meshopt_compression` via `scripts/optimize-glb.mjs`
"""

from __future__ import annotations

import argparse
import json
import math
import os
import struct
import subprocess
import sys
import tempfile
import time
import types
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

os.environ.setdefault("USE_JAX", "0")
os.environ.setdefault("USE_FLAX", "0")
os.environ.setdefault("USE_TF", "0")
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

REPO_ROOT = Path(__file__).resolve().parent.parent
CACHE_ROOT = Path.home() / ".cache" / "motion-sdk-autorig"

MIA_PIN = {
    "hf_repo": "jasongzy/Make-It-Animatable",
    "hf_revision": "ca0daf6cb164f939e77bf32667513fc7558d5f98",
    "code_repo": "https://github.com/jasongzy/Make-It-Animatable.git",
    "code_revision": "edbe5b8ddda1cc4b45e54b8ccf383a264591de29",
    "code_license": "MIT",
    "weights_license": "Apache-2.0",
}

# Canonical Motion SDK humanoid bones (matches crates/motion-sdk-spec/src/humanoid.rs)
CORE_BONES: List[Tuple[str, Optional[str], str]] = [
    # (canonical_name, parent_canonical_name, mixamo_source_name)
    ("hips", None, "mixamorig:Hips"),
    ("spine", "hips", "mixamorig:Spine"),
    ("chest", "spine", "mixamorig:Spine1"),
    ("upper_chest", "chest", "mixamorig:Spine2"),
    ("neck", "upper_chest", "mixamorig:Neck"),
    ("head", "neck", "mixamorig:Head"),
    ("left_shoulder", "upper_chest", "mixamorig:LeftShoulder"),
    ("left_upper_arm", "left_shoulder", "mixamorig:LeftArm"),
    ("left_lower_arm", "left_upper_arm", "mixamorig:LeftForeArm"),
    ("left_hand", "left_lower_arm", "mixamorig:LeftHand"),
    ("right_shoulder", "upper_chest", "mixamorig:RightShoulder"),
    ("right_upper_arm", "right_shoulder", "mixamorig:RightArm"),
    ("right_lower_arm", "right_upper_arm", "mixamorig:RightForeArm"),
    ("right_hand", "right_lower_arm", "mixamorig:RightHand"),
    ("left_upper_leg", "hips", "mixamorig:LeftUpLeg"),
    ("left_lower_leg", "left_upper_leg", "mixamorig:LeftLeg"),
    ("left_foot", "left_lower_leg", "mixamorig:LeftFoot"),
    ("left_toes", "left_foot", "mixamorig:LeftToeBase"),
    ("right_upper_leg", "hips", "mixamorig:RightUpLeg"),
    ("right_lower_leg", "right_upper_leg", "mixamorig:RightLeg"),
    ("right_foot", "right_lower_leg", "mixamorig:RightFoot"),
    ("right_toes", "right_foot", "mixamorig:RightToeBase"),
]

CORE_IDX = {name: i for i, (name, _, _) in enumerate(CORE_BONES)}


def install_pure_pytorch_shims() -> None:
    """Provide pure-PyTorch shims for `torch_cluster` and `pytorch3d` on MPS/CPU."""
    import torch

    if "torch_cluster" not in sys.modules:
        tc = types.ModuleType("torch_cluster")

        def fps(
            src: torch.Tensor,
            batch: Optional[torch.Tensor] = None,
            ratio: float = 0.5,
            random_start: bool = True,
        ) -> torch.Tensor:
            """Vectorized farthest-point sampling matching torch_cluster.fps."""
            dev = src.device
            if batch is None:
                batch = torch.zeros(src.shape[0], dtype=torch.long, device=dev)
            uniq = torch.unique_consecutive(batch)
            out_indices = []
            for b in uniq:
                mask = batch == b
                idx_global = torch.nonzero(mask, as_tuple=False).squeeze(-1)
                pts = src[idx_global].float()
                n = pts.shape[0]
                m = max(1, int(math.ceil(n * float(ratio))))
                if m >= n:
                    out_indices.append(idx_global)
                    continue
                chosen = torch.empty(m, dtype=torch.long, device=dev)
                cur = int(torch.randint(0, n, (1,), device=dev).item()) if random_start else 0
                dists = torch.full((n,), float("inf"), device=dev, dtype=torch.float32)
                for k in range(m):
                    chosen[k] = cur
                    diff = pts - pts[cur].unsqueeze(0)
                    d2 = (diff * diff).sum(dim=-1)
                    dists = torch.minimum(dists, d2)
                    cur = int(torch.argmax(dists).item())
                out_indices.append(idx_global[chosen])
            return torch.cat(out_indices, dim=0)

        tc.fps = fps  # type: ignore[attr-defined]
        sys.modules["torch_cluster"] = tc

    if "pytorch3d" not in sys.modules:
        p3d = types.ModuleType("pytorch3d")
        p3dt = types.ModuleType("pytorch3d.transforms")

        class Transform3d:
            def __init__(self, matrix: Optional[torch.Tensor] = None, device=None, dtype=torch.float32):
                if matrix is None:
                    self._matrix = torch.eye(4, device=device, dtype=dtype).unsqueeze(0)
                else:
                    self._matrix = matrix.unsqueeze(0) if matrix.ndim == 2 else matrix

            def get_matrix(self) -> torch.Tensor:
                return self._matrix

            def compose(self, *others: "Transform3d") -> "Transform3d":
                m = self._matrix
                for o in others:
                    m = torch.bmm(m, o.get_matrix().to(m.device, m.dtype))
                return Transform3d(matrix=m)

            def inverse(self) -> "Transform3d":
                return Transform3d(matrix=torch.linalg.inv(self._matrix))

            def transform_points(self, points: torch.Tensor) -> torch.Tensor:
                squeeze = points.ndim == 2
                if squeeze:
                    points = points.unsqueeze(0)
                m = self._matrix.to(points.device, points.dtype)
                ones = torch.ones((*points.shape[:-1], 1), device=points.device, dtype=points.dtype)
                hom = torch.cat([points, ones], dim=-1)
                out = torch.bmm(hom, m)[..., :3]
                return out.squeeze(0) if squeeze else out

            def transform_normals(self, normals: torch.Tensor) -> torch.Tensor:
                squeeze = normals.ndim == 2
                if squeeze:
                    normals = normals.unsqueeze(0)
                m = self._matrix[:, :3, :3].to(normals.device, normals.dtype)
                out = torch.bmm(normals, m)
                return out.squeeze(0) if squeeze else out

        def Scale(x, y=None, z=None, device=None, dtype=torch.float32) -> Transform3d:
            if y is None:
                if torch.is_tensor(x) and x.ndim >= 1 and x.shape[-1] == 3:
                    s = x
                else:
                    s = torch.tensor([x, x, x], device=device, dtype=dtype)
            else:
                s = torch.tensor([x, y, z], device=device, dtype=dtype)
            if s.ndim == 1:
                s = s.unsqueeze(0)
            b = s.shape[0]
            m = torch.eye(4, device=s.device, dtype=s.dtype).unsqueeze(0).repeat(b, 1, 1)
            m[:, 0, 0] = s[:, 0]
            m[:, 1, 1] = s[:, 1]
            m[:, 2, 2] = s[:, 2]
            return Transform3d(matrix=m)

        def Translate(x, y=None, z=None, device=None, dtype=torch.float32) -> Transform3d:
            if y is None:
                t = x if torch.is_tensor(x) else torch.tensor(x, device=device, dtype=dtype)
            else:
                t = torch.tensor([x, y, z], device=device, dtype=dtype)
            if t.ndim == 1:
                t = t.unsqueeze(0)
            b = t.shape[0]
            m = torch.eye(4, device=t.device, dtype=t.dtype).unsqueeze(0).repeat(b, 1, 1)
            m[:, 3, :3] = t
            return Transform3d(matrix=m)

        def Rotate(R: torch.Tensor) -> Transform3d:
            if R.ndim == 2:
                R = R.unsqueeze(0)
            b = R.shape[0]
            m = torch.eye(4, device=R.device, dtype=R.dtype).unsqueeze(0).repeat(b, 1, 1)
            m[:, :3, :3] = R
            return Transform3d(matrix=m)

        def quaternion_to_matrix(q: torch.Tensor) -> torch.Tensor:
            r, i, j, k = torch.unbind(q, -1)
            two_s = 2.0 / (q * q).sum(-1).clamp(min=1e-8)
            o = torch.stack(
                (
                    1 - two_s * (j * j + k * k),
                    two_s * (i * j - k * r),
                    two_s * (i * k + j * r),
                    two_s * (i * j + k * r),
                    1 - two_s * (i * i + k * k),
                    two_s * (j * k - i * r),
                    two_s * (i * k - j * r),
                    two_s * (j * k + i * r),
                    1 - two_s * (i * i + j * j),
                ),
                -1,
            )
            return o.reshape(q.shape[:-1] + (3, 3))

        def quaternion_raw_multiply(a: torch.Tensor, b: torch.Tensor) -> torch.Tensor:
            aw, ax, ay, az = torch.unbind(a, -1)
            bw, bx, by, bz = torch.unbind(b, -1)
            return torch.stack(
                (
                    aw * bw - ax * bx - ay * by - az * bz,
                    aw * bx + ax * bw + ay * bz - az * by,
                    aw * by - ax * bz + ay * bw + az * bx,
                    aw * bz + ax * by - ay * bx + az * bw,
                ),
                dim=-1,
            )

        def quaternion_invert(q: torch.Tensor) -> torch.Tensor:
            s = torch.tensor([1.0, -1.0, -1.0, -1.0], device=q.device, dtype=q.dtype)
            return q * s

        def standardize_quaternion(q: torch.Tensor) -> torch.Tensor:
            return torch.where(q[..., 0:1] < 0, -q, q)

        p3dt.Transform3d = Transform3d  # type: ignore[attr-defined]
        p3dt.Scale = Scale  # type: ignore[attr-defined]
        p3dt.Translate = Translate  # type: ignore[attr-defined]
        p3dt.Rotate = Rotate  # type: ignore[attr-defined]
        p3dt.quaternion_to_matrix = quaternion_to_matrix  # type: ignore[attr-defined]
        p3dt.quaternion_raw_multiply = quaternion_raw_multiply  # type: ignore[attr-defined]
        p3dt.quaternion_invert = quaternion_invert  # type: ignore[attr-defined]
        p3dt.standardize_quaternion = standardize_quaternion  # type: ignore[attr-defined]
        p3d.transforms = p3dt  # type: ignore[attr-defined]
        sys.modules["pytorch3d"] = p3d
        sys.modules["pytorch3d.transforms"] = p3dt


def ensure_mia_assets() -> Tuple[Path, Path, Path]:
    from huggingface_hub import hf_hub_download

    code_dir = CACHE_ROOT / "code" / f"mia-{MIA_PIN['code_revision'][:12]}"
    if not (code_dir / ".git").exists():
        code_dir.parent.mkdir(parents=True, exist_ok=True)
        print(f"[autorig] cloning {MIA_PIN['code_repo']} @ {MIA_PIN['code_revision'][:12]} (MIT)...", flush=True)
        subprocess.run(["git", "clone", "--quiet", MIA_PIN["code_repo"], str(code_dir)], check=True)
        subprocess.run(["git", "-C", str(code_dir), "checkout", "--quiet", MIA_PIN["code_revision"]], check=True)

    wdir = CACHE_ROOT / "weights" / f"mia-{MIA_PIN['hf_revision'][:12]}"
    wdir.mkdir(parents=True, exist_ok=True)
    print(f"[autorig] fetching {MIA_PIN['hf_repo']} @ {MIA_PIN['hf_revision'][:12]} (Apache-2.0)...", flush=True)
    coarse_pth = Path(
        hf_hub_download(
            repo_id=MIA_PIN["hf_repo"],
            filename="output/best/new/joints_coarse.pth",
            revision=MIA_PIN["hf_revision"],
            local_dir=str(wdir),
        )
    )
    bw_pth = Path(
        hf_hub_download(
            repo_id=MIA_PIN["hf_repo"],
            filename="output/best/new/bw.pth",
            revision=MIA_PIN["hf_revision"],
            local_dir=str(wdir),
        )
    )
    return code_dir, coarse_pth, bw_pth


def run_mia_inference(
    mesh: "trimesh.Trimesh",
    device_str: str,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Run MIT Make-It-Animatable neural joint & blend-weight prediction.

    Returns:
      - `joints_world`: (22, 3) float32 joint positions in input mesh space
      - `tails_world`:  (22, 3) float32 bone tail positions in input mesh space
      - `weights_22`:   (V, 22) float32 per-vertex blend weights over CORE_BONES
    """
    import torch

    install_pure_pytorch_shims()
    code_dir, coarse_pth, bw_pth = ensure_mia_assets()
    sys.path.insert(0, str(code_dir))

    # Avoid importing Blender (`bpy`) or Mixamo template FBX when running pure PCAE inference
    if "util.dataset_mixamo" not in sys.modules:
        from dataclasses import dataclass

        @dataclass
        class _Joint:
            name: str
            index: int
            parent: Optional[int] = None

        dm = types.ModuleType("util.dataset_mixamo")
        dm.__file__ = __file__
        dm.Joint = _Joint  # type: ignore[attr-defined]
        sys.modules["util.dataset_mixamo"] = dm

    from model import PCAE

    # Standard 52 Mixamo joints in exact MIA order (from util/dataset_mixamo.py)
    MIXAMO_JOINTS = (
        "mixamorig:Hips",
        "mixamorig:Spine",
        "mixamorig:Spine1",
        "mixamorig:Spine2",
        "mixamorig:Neck",
        "mixamorig:Head",
        "mixamorig:LeftShoulder",
        "mixamorig:LeftArm",
        "mixamorig:LeftForeArm",
        "mixamorig:LeftHand",
        "mixamorig:LeftHandThumb1",
        "mixamorig:LeftHandThumb2",
        "mixamorig:LeftHandThumb3",
        "mixamorig:LeftHandIndex1",
        "mixamorig:LeftHandIndex2",
        "mixamorig:LeftHandIndex3",
        "mixamorig:LeftHandMiddle1",
        "mixamorig:LeftHandMiddle2",
        "mixamorig:LeftHandMiddle3",
        "mixamorig:LeftHandRing1",
        "mixamorig:LeftHandRing2",
        "mixamorig:LeftHandRing3",
        "mixamorig:LeftHandPinky1",
        "mixamorig:LeftHandPinky2",
        "mixamorig:LeftHandPinky3",
        "mixamorig:RightShoulder",
        "mixamorig:RightArm",
        "mixamorig:RightForeArm",
        "mixamorig:RightHand",
        "mixamorig:RightHandThumb1",
        "mixamorig:RightHandThumb2",
        "mixamorig:RightHandThumb3",
        "mixamorig:RightHandIndex1",
        "mixamorig:RightHandIndex2",
        "mixamorig:RightHandIndex3",
        "mixamorig:RightHandMiddle1",
        "mixamorig:RightHandMiddle2",
        "mixamorig:RightHandMiddle3",
        "mixamorig:RightHandRing1",
        "mixamorig:RightHandRing2",
        "mixamorig:RightHandRing3",
        "mixamorig:RightHandPinky1",
        "mixamorig:RightHandPinky2",
        "mixamorig:RightHandPinky3",
        "mixamorig:LeftUpLeg",
        "mixamorig:LeftLeg",
        "mixamorig:LeftFoot",
        "mixamorig:LeftToeBase",
        "mixamorig:RightUpLeg",
        "mixamorig:RightLeg",
        "mixamorig:RightFoot",
        "mixamorig:RightToeBase",
    )
    mix_idx = {name: i for i, name in enumerate(MIXAMO_JOINTS)}
    J_NUM = len(MIXAMO_JOINTS)
    N = 32768

    # Normalize vertices to MIA's [-1, 1] unit cube (preserving aspect ratio)
    verts_np = np.asarray(mesh.vertices, dtype=np.float32)
    bmin = verts_np.min(axis=0)
    bmax = verts_np.max(axis=0)
    center = 0.5 * (bmin + bmax)
    half_extent = float(np.max(bmax - bmin)) * 0.5
    if half_extent < 1e-6:
        half_extent = 1.0
    scale_to_mia = 0.9 / half_extent  # slight margin inside [-1, 1] matching MIA

    def to_mia(p: np.ndarray) -> np.ndarray:
        return (p - center) * scale_to_mia

    def from_mia(p: np.ndarray) -> np.ndarray:
        return p / scale_to_mia + center

    rng = np.random.default_rng(42)
    pts_surf, _ = mesh.sample(N, return_index=True)
    pts_norm = to_mia(np.asarray(pts_surf, dtype=np.float32))
    verts_norm = to_mia(verts_np)

    device = torch.device(device_str)
    t0 = time.time()
    print(f"[autorig] running MIA joints_coarse on {device}...", flush=True)
    model_coarse = PCAE(
        N=N,
        input_normal=False,
        deterministic=True,
        output_dim=J_NUM,
        predict_bw=False,
        predict_joints=True,
        predict_joints_tail=True,
    )
    model_coarse.load(str(coarse_pth))
    model_coarse.to(device).eval()

    with torch.no_grad():
        pts_t = torch.from_numpy(pts_norm).unsqueeze(0).to(device)
        out_j = model_coarse(pts_t).joints.squeeze(0).float().cpu().numpy()  # (52, 6)
    joints_52_mia = out_j[:, :3]
    tails_52_mia = out_j[:, 3:6]
    del model_coarse

    # Resample 50% points near predicted hands to match model_bw's hierarchical_ratio=0.5
    lh_pos = tails_52_mia[mix_idx["mixamorig:LeftHand"]]
    rh_pos = tails_52_mia[mix_idx["mixamorig:RightHand"]]
    n_hand = N // 2
    n_body = N - n_hand
    body_pts = pts_norm[:n_body]
    # Pick closest surface points around each hand
    d_lh = np.linalg.norm(pts_norm - lh_pos[None, :], axis=1)
    d_rh = np.linalg.norm(pts_norm - rh_pos[None, :], axis=1)
    k_each = n_hand // 2
    idx_lh = np.argpartition(d_lh, min(k_each, len(d_lh) - 1))[:k_each]
    idx_rh = np.argpartition(d_rh, min(k_each, len(d_rh) - 1))[: n_hand - k_each]
    pts_hier = np.concatenate([body_pts, pts_norm[idx_lh], pts_norm[idx_rh]], axis=0).astype(np.float32)

    print(f"[autorig] running MIA bw predictor on {device} ({len(verts_norm)} verts)...", flush=True)
    model_bw = PCAE(
        N=N,
        input_normal=False,
        deterministic=True,
        hierarchical_ratio=0.5,
        output_dim=J_NUM,
    )
    model_bw.load(str(bw_pth))
    model_bw.to(device).eval()

    # Query vertex weights in chunks so MPS memory stays tiny
    bw_52 = np.zeros((len(verts_norm), J_NUM), dtype=np.float32)
    with torch.no_grad():
        pts_h_t = torch.from_numpy(pts_hier).unsqueeze(0).to(device)
        chunk = 8192
        for off in range(0, len(verts_norm), chunk):
            v_t = torch.from_numpy(verts_norm[off : off + chunk]).unsqueeze(0).to(device)
            w_t = model_bw(pts_h_t, v_t).bw.squeeze(0)
            # Softmax / normalize probabilities
            w_np = torch.softmax(w_t, dim=-1).float().cpu().numpy() if (w_t.min() < 0 or w_t.sum(dim=-1).mean() > 1.5) else w_t.float().cpu().numpy()
            bw_52[off : off + chunk] = w_np
    del model_bw
    print(f"[autorig] MIA inference finished in {time.time() - t0:.1f}s", flush=True)

    # Fold 52 Mixamo bones -> 22 canonical Motion SDK humanoid bones
    joints_22 = np.zeros((len(CORE_BONES), 3), dtype=np.float32)
    tails_22 = np.zeros((len(CORE_BONES), 3), dtype=np.float32)
    weights_22 = np.zeros((len(verts_norm), len(CORE_BONES)), dtype=np.float32)

    for ci, (_, _, mix_name) in enumerate(CORE_BONES):
        mi = mix_idx[mix_name]
        joints_22[ci] = from_mia(joints_52_mia[mi])
        tails_22[ci] = from_mia(tails_52_mia[mi])
        weights_22[:, ci] = bw_52[:, mi]

    # Fold finger bone weights cleanly into left_hand / right_hand
    for mi, mname in enumerate(MIXAMO_JOINTS):
        if "LeftHand" in mname and mname != "mixamorig:LeftHand":
            weights_22[:, CORE_IDX["left_hand"]] += bw_52[:, mi]
        elif "RightHand" in mname and mname != "mixamorig:RightHand":
            weights_22[:, CORE_IDX["right_hand"]] += bw_52[:, mi]

    # Smooth weights slightly across mesh edges (2 Laplacian passes) for clean cel folds
    edges = mesh.edges_unique
    if len(edges) > 0:
        for _ in range(2):
            acc = weights_22.copy()
            cnt = np.ones((len(verts_norm), 1), dtype=np.float32)
            np.add.at(acc, edges[:, 0], 0.35 * weights_22[edges[:, 1]])
            np.add.at(acc, edges[:, 1], 0.35 * weights_22[edges[:, 0]])
            np.add.at(cnt, edges[:, 0], 0.35)
            np.add.at(cnt, edges[:, 1], 0.35)
            weights_22 = acc / cnt

    # Enforce positive normalized sums
    weights_22 = np.clip(weights_22, 0.0, None)
    s = weights_22.sum(axis=1, keepdims=True)
    zero_mask = (s[:, 0] < 1e-6)
    if np.any(zero_mask):
        # Fallback to nearest joint for any degenerate isolated vertex
        d = np.linalg.norm(verts_np[zero_mask, None, :] - joints_22[None, :, :], axis=2)
        nearest = np.argmin(d, axis=1)
        weights_22[zero_mask, nearest] = 1.0
        s = weights_22.sum(axis=1, keepdims=True)
    weights_22 /= s
    return joints_22, tails_22, weights_22


def clamp_top4_u8(weights: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Clamp per-vertex skin weights to top-4 bones as normalized u8 (sum == 255)."""
    n = weights.shape[0]
    j_out = np.zeros((n, 4), dtype=np.uint8)
    w_out = np.zeros((n, 4), dtype=np.uint8)
    top4 = np.argsort(-weights, axis=1)[:, :4]
    top4_w = np.take_along_axis(weights, top4, axis=1)
    top4_w = np.clip(top4_w, 0.0, None)
    row_sum = top4_w.sum(axis=1, keepdims=True)
    row_sum[row_sum < 1e-8] = 1.0
    top4_w /= row_sum

    # Quantize to u8 summing strictly to 255
    q = np.floor(top4_w * 255.0 + 0.5).astype(np.int32)
    diff = 255 - q.sum(axis=1)
    q[:, 0] = np.clip(q[:, 0] + diff, 0, 255)
    # Zero out bone index where weight is 0
    top4[q == 0] = 0
    j_out[:] = top4.astype(np.uint8)
    w_out[:] = q.astype(np.uint8)
    return j_out, w_out


# --- Clean geometric attachment helpers (rapier, visor slit, ear bosses) ---

def make_cylinder(p0: np.ndarray, p1: np.ndarray, r0: float, r1: float, segs: int = 12) -> Tuple[np.ndarray, np.ndarray]:
    axis = p1 - p0
    length = float(np.linalg.norm(axis))
    if length < 1e-6:
        axis = np.array([0.0, 1.0, 0.0], dtype=np.float32)
    else:
        axis = axis / length
    ref = np.array([1.0, 0.0, 0.0], dtype=np.float32) if abs(axis[0]) < 0.8 else np.array([0.0, 1.0, 0.0], dtype=np.float32)
    u = np.cross(axis, ref)
    u /= np.linalg.norm(u)
    v = np.cross(axis, u)
    verts = []
    for k in range(segs):
        a = 2.0 * math.pi * k / segs
        d = math.cos(a) * u + math.sin(a) * v
        verts.append(p0 + r0 * d)
        verts.append(p1 + r1 * d)
    c0 = len(verts)
    verts.append(p0.copy())
    c1 = len(verts)
    verts.append(p1.copy())
    faces = []
    for k in range(segs):
        kn = (k + 1) % segs
        a0, b0 = 2 * k, 2 * k + 1
        a1, b1 = 2 * kn, 2 * kn + 1
        faces.append([a0, a1, b1])
        faces.append([a0, b1, b0])
        faces.append([c0, a1, a0])
        faces.append([c1, b0, b1])
    return np.asarray(verts, dtype=np.float32), np.asarray(faces, dtype=np.int32)


def make_uv_sphere(center: np.ndarray, radii: Tuple[float, float, float], stacks: int = 8, slices: int = 14) -> Tuple[np.ndarray, np.ndarray]:
    rx, ry, rz = radii
    verts = []
    for i in range(stacks + 1):
        phi = math.pi * i / stacks
        sp, cp = math.sin(phi), math.cos(phi)
        for j in range(slices):
            th = 2.0 * math.pi * j / slices
            verts.append(center + np.array([rx * sp * math.cos(th), ry * cp, rz * sp * math.sin(th)], dtype=np.float32))
    faces = []
    for i in range(stacks):
        for j in range(slices):
            jn = (j + 1) % slices
            a = i * slices + j
            b = i * slices + jn
            c = (i + 1) * slices + jn
            d = (i + 1) * slices + j
            if i > 0:
                faces.append([a, b, c])
            if i < stacks - 1:
                faces.append([a, c, d])
    return np.asarray(verts, dtype=np.float32), np.asarray(faces, dtype=np.int32)


def make_box(center: np.ndarray, size: Tuple[float, float, float]) -> Tuple[np.ndarray, np.ndarray]:
    hx, hy, hz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    v = np.array(
        [
            [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
            [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
        ],
        dtype=np.float32,
    ) + center[None, :]
    f = np.array(
        [
            [0, 2, 1], [0, 3, 2],
            [4, 5, 6], [4, 6, 7],
            [0, 1, 5], [0, 5, 4],
            [2, 3, 7], [2, 7, 6],
            [1, 2, 6], [1, 6, 5],
            [0, 4, 7], [0, 7, 3],
        ],
        dtype=np.int32,
    )
    return v, f


def compute_vertex_normals(verts: np.ndarray, faces: np.ndarray) -> np.ndarray:
    n = np.zeros_like(verts, dtype=np.float32)
    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    np.add.at(n, faces[:, 0], fn)
    np.add.at(n, faces[:, 1], fn)
    np.add.at(n, faces[:, 2], fn)
    l = np.linalg.norm(n, axis=1, keepdims=True)
    l[l < 1e-8] = 1.0
    return (n / l).astype(np.float32)


def segment_knight_parts(
    mesh: "trimesh.Trimesh",
    joints: np.ndarray,
    tails: np.ndarray,
    weights: np.ndarray,
) -> Dict[str, Tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """Segment the MIA-rigged TripoSG knight into Look 136's 7 semantic cel submeshes.

    Returns dict of `part_name -> (verts, faces, weights_22)`.
    """
    verts = np.asarray(mesh.vertices, dtype=np.float32)
    faces = np.asarray(mesh.faces, dtype=np.int32)
    fc = verts[faces].mean(axis=1)  # face centroids
    fw = weights[faces].mean(axis=1)  # (F, 22) face weights

    head_pos = joints[CORE_IDX["head"]]
    neck_pos = joints[CORE_IDX["neck"]]
    hips_pos = joints[CORE_IDX["hips"]]
    chest_pos = joints[CORE_IDX["chest"]]
    rhand_pos = joints[CORE_IDX["right_hand"]]
    rfore_pos = joints[CORE_IDX["right_lower_arm"]]
    lknee_pos = joints[CORE_IDX["left_lower_leg"]]
    rknee_pos = joints[CORE_IDX["right_lower_leg"]]
    lfoot_pos = joints[CORE_IDX["left_foot"]]
    rfoot_pos = joints[CORE_IDX["right_foot"]]

    # Head-weighted region bounds for precise plume / crest / visor separation
    w_head = fw[:, CORE_IDX["head"]] + fw[:, CORE_IDX["neck"]]
    w_legs_up = fw[:, CORE_IDX["left_upper_leg"]] + fw[:, CORE_IDX["right_upper_leg"]] + fw[:, CORE_IDX["hips"]]
    w_legs_lo = fw[:, CORE_IDX["left_lower_leg"]] + fw[:, CORE_IDX["right_lower_leg"]]
    w_feet = fw[:, CORE_IDX["left_foot"]] + fw[:, CORE_IDX["right_foot"]] + fw[:, CORE_IDX["left_toes"]] + fw[:, CORE_IDX["right_toes"]]
    w_arms = (
        fw[:, CORE_IDX["left_upper_arm"]]
        + fw[:, CORE_IDX["left_lower_arm"]]
        + fw[:, CORE_IDX["left_hand"]]
        + fw[:, CORE_IDX["right_upper_arm"]]
        + fw[:, CORE_IDX["right_lower_arm"]]
        + fw[:, CORE_IDX["right_hand"]]
    )

    head_mask = (w_head > 0.42) & (fc[:, 1] > neck_pos[1] - 0.04)
    head_fc = fc[head_mask] if np.any(head_mask) else fc[fc[:, 1] > verts[:, 1].max() * 0.65]
    helm_z_center = float(np.median(head_fc[:, 2]))
    helm_y_center = float(np.median(head_fc[:, 1]))
    helm_z_front = float(np.percentile(head_fc[:, 2], 92))
    helm_z_back = float(np.percentile(head_fc[:, 2], 12))
    helm_y_top = float(np.percentile(head_fc[:, 1], 95))
    helm_x_half = float(np.percentile(np.abs(head_fc[:, 0] - head_pos[0]), 88))

    # Classify each face into semantic Look 136 material slot
    labels = np.full(len(faces), 0, dtype=np.int32)
    # 0=armor_plate, 1=armor_secondary, 2=gold_trim, 3=plume, 4=cape_cloth, 5=visor_glow, 6=rapier_blade

    # 1. Flowing rear plume (entire sculpted plume behind helmet dome) + crimson neck scarf
    plume_mask = (
        (fc[:, 1] > helm_y_center - 0.04)
        & (fc[:, 2] < helm_z_center - 0.11)
    ) | (
        (fc[:, 1] > helm_y_top - 0.04)
        & (fc[:, 2] < helm_z_center - 0.02)
    )
    scarf_mask = (
        (np.abs(fc[:, 1] - (neck_pos[1] + 0.02)) < 0.055)
        & (np.linalg.norm(fc[:, [0, 2]] - neck_pos[[0, 2]], axis=1) < 0.21)
        & (w_arms < 0.35)
    )
    labels[plume_mask | scarf_mask] = 3

    # 2. Gold trim: helmet center crest ridge, waist belt buckle ring, skirt bottom hem
    crest_mask = (
        head_mask
        & (~plume_mask)
        & (np.abs(fc[:, 0] - head_pos[0]) < 0.036)
        & ((fc[:, 1] > helm_y_center + 0.11) | (fc[:, 2] > helm_z_front - 0.045))
    )
    belt_mask = (
        (np.abs(fc[:, 1] - (hips_pos[1] + 0.065)) < 0.038)
        & (w_arms < 0.3)
    )
    knee_y = 0.5 * (lknee_pos[1] + rknee_pos[1])
    # 3. Armor secondary (cobalt navy): entire flared tasset skirt, cylindrical lower greaves, inner sleeves
    skirt_mask = (
        (fc[:, 1] < hips_pos[1] + 0.035)
        & (fc[:, 1] > knee_y - 0.14)
        & (fc[:, 2] < hips_pos[2] + 0.14)
        & (w_arms < 0.45)
        & (labels == 0)
    )
    skirt_hem_mask = (
        (fc[:, 1] < hips_pos[1] - 0.10)
        & (fc[:, 1] > knee_y - 0.16)
        & (fc[:, 2] < hips_pos[2] - 0.08)
        & (w_arms < 0.45)
        & ((fc[:, 1] - (knee_y - 0.14)) < 0.055)
    )
    labels[skirt_mask] = 1
    labels[crest_mask | belt_mask | skirt_hem_mask] = 2

    greaves_mask = (
        (w_legs_lo > 0.40)
        & (fc[:, 1] < knee_y - 0.06)
        & (fc[:, 1] > min(lfoot_pos[1], rfoot_pos[1]) + 0.05)
        & (labels == 0)
    )
    under_sleeve_mask = (
        (fw[:, CORE_IDX["left_upper_arm"]] + fw[:, CORE_IDX["right_upper_arm"]] > 0.52)
        & (fc[:, 1] < chest_pos[1] + 0.11)
        & (labels == 0)
    )
    labels[greaves_mask | under_sleeve_mask] = 1

    # 4. Cape / rear waist sash ribbon (furthest trailing tip behind hips)
    sash_mask = (
        (fc[:, 1] < hips_pos[1] + 0.03)
        & (fc[:, 1] > knee_y - 0.06)
        & (fc[:, 2] < hips_pos[2] - 0.42)
        & (labels == 1)
    )
    labels[sash_mask] = 4

    # 5. Recessed front visor band on helmet face
    visor_face_mask = (
        head_mask
        & (fc[:, 2] > helm_z_front - 0.045)
        & (np.abs(fc[:, 1] - (helm_y_center + 0.015)) < 0.022)
        & (np.abs(fc[:, 0] - head_pos[0]) < helm_x_half * 0.72)
    )
    labels[visor_face_mask] = 5

    # Majority-vote face-adjacency smoothing (3 passes) so anime cel boundaries are razor-clean
    adj = mesh.face_adjacency
    if len(adj) > 0:
        for _ in range(3):
            counts = np.zeros((len(faces), 7), dtype=np.int32)
            counts[np.arange(len(faces)), labels] += 1
            np.add.at(counts, adj[:, 0], np.eye(7, dtype=np.int32)[labels[adj[:, 1]]])
            np.add.at(counts, adj[:, 1], np.eye(7, dtype=np.int32)[labels[adj[:, 0]]])
            # Keep narrow visor/gold accents intact while smoothing broad armor/plume/skirt regions
            keep = (labels == 5) | (labels == 2)
            smoothed = np.argmax(counts, axis=1).astype(np.int32)
            labels = np.where(keep, labels, smoothed)

    slot_names = [
        "armor_plate",
        "armor_secondary",
        "gold_trim",
        "plume",
        "cape_cloth",
        "visor_glow",
        "rapier_blade",
    ]

    parts: Dict[str, Tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
    for si, name in enumerate(slot_names):
        sel = np.where(labels == si)[0]
        if len(sel) == 0:
            parts[name] = (
                np.zeros((0, 3), dtype=np.float32),
                np.zeros((0, 3), dtype=np.int32),
                np.zeros((0, len(CORE_BONES)), dtype=np.float32),
            )
            continue
        sub_f = faces[sel]
        uniq_v, inv = np.unique(sub_f.reshape(-1), return_inverse=True)
        sub_v = verts[uniq_v].copy()
        sub_w = weights[uniq_v].copy()
        sub_f_local = inv.reshape(-1, 3).astype(np.int32)
        parts[name] = (sub_v, sub_f_local, sub_w)

    def append_rigid(part_name: str, av: np.ndarray, af: np.ndarray, bone_name: str) -> None:
        v0, f0, w0 = parts[part_name]
        aw = np.zeros((len(av), len(CORE_BONES)), dtype=np.float32)
        aw[:, CORE_IDX[bone_name]] = 1.0
        if len(v0) == 0:
            parts[part_name] = (av, af, aw)
        else:
            parts[part_name] = (
                np.concatenate([v0, av], axis=0),
                np.concatenate([f0, af + len(v0)], axis=0),
                np.concatenate([w0, aw], axis=0),
            )

    # Crisp gold helmet ear bosses + recessed glowing visor bar flush with front face
    for side in (-1.0, 1.0):
        eb_v, eb_f = make_uv_sphere(
            np.array([head_pos[0] + side * (helm_x_half * 0.88), helm_y_center + 0.015, helm_z_center + 0.02], dtype=np.float32),
            (0.036, 0.044, 0.044),
        )
        append_rigid("gold_trim", eb_v, eb_f, "head")
    vis_v, vis_f = make_box(
        np.array([head_pos[0], helm_y_center + 0.015, helm_z_front - 0.032], dtype=np.float32),
        (helm_x_half * 1.12, 0.024, 0.042),
    )
    append_rigid("visor_glow", vis_v, vis_f, "head")

    # Pick the FORWARD hand (+Z) for the fencing rapier (matches Peter's front guard hand!)
    lhand_pos = joints[CORE_IDX["left_hand"]]
    sword_bone = "left_hand" if lhand_pos[2] >= rhand_pos[2] else "right_hand"
    hand_anchor = joints[CORE_IDX[sword_bone]].copy()
    sh_verts = verts[weights[:, CORE_IDX[sword_bone]] > 0.35]
    if len(sh_verts) > 5:
        # Anchor near the leading tip of the forward gauntlet
        hand_anchor = sh_verts.mean(axis=0) + np.array([0.0, 0.01, 0.04], dtype=np.float32)
    # Forward-upward rapier direction matching Peter's ~72 deg steep fencing guard!
    blade_dir = np.array([0.04, 0.94, 0.34], dtype=np.float32)
    blade_dir /= np.linalg.norm(blade_dir)

    # Pommel, grip & flared gold saucer cup-hilt (`gold_trim`)
    pom_v, pom_f = make_uv_sphere(hand_anchor - blade_dir * 0.13, (0.032, 0.032, 0.032))
    grip_v, grip_f = make_cylinder(hand_anchor - blade_dir * 0.12, hand_anchor + blade_dir * 0.04, 0.022, 0.024, 10)
    cup_v, cup_f = make_cylinder(hand_anchor + blade_dir * 0.04, hand_anchor + blade_dir * 0.12, 0.145, 0.042, 18)
    ring_v, ring_f = make_cylinder(hand_anchor + blade_dir * 0.025, hand_anchor + blade_dir * 0.052, 0.152, 0.148, 18)
    append_rigid("gold_trim", pom_v, pom_f, sword_bone)
    append_rigid("gold_trim", grip_v, grip_f, sword_bone)
    append_rigid("gold_trim", cup_v, cup_f, sword_bone)
    append_rigid("gold_trim", ring_v, ring_f, sword_bone)

    # Long slender tapered glowing rapier blade (`rapier_blade`)
    blade_v, blade_f = make_cylinder(hand_anchor + blade_dir * 0.11, hand_anchor + blade_dir * 1.32, 0.024, 0.005, 8)
    append_rigid("rapier_blade", blade_v, blade_f, sword_bone)

    # Ensure `cape_cloth` always has geometry (subtle rear waist ribbon on hips if sparse)
    if len(parts["cape_cloth"][0]) < 12:
        sash_v, sash_f = make_cylinder(
            hips_pos + np.array([0.0, 0.0, -0.16], dtype=np.float32),
            hips_pos + np.array([0.0, -0.10, -0.58], dtype=np.float32),
            0.055,
            0.018,
            8,
        )
        append_rigid("cape_cloth", sash_v, sash_f, "hips")

    return parts, sword_bone


def euler_xyz_to_quat(rx_deg: float, ry_deg: float, rz_deg: float) -> List[float]:
    rx, ry, rz = math.radians(rx_deg) * 0.5, math.radians(ry_deg) * 0.5, math.radians(rz_deg) * 0.5
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    qx = sx * cy * cz + cx * sy * sz
    qy = cx * sy * cz - sx * cy * sz
    qz = cx * cy * sz + sx * sy * cz
    qw = cx * cy * cz - sx * sy * sz
    n = math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
    return [qx / n, qy / n, qz / n, qw / n]


def build_fencing_clips(sword_bone: str = "left_hand") -> Dict[str, Dict[str, List[Tuple[float, List[float]]]]]:
    """Smooth relative-delta fencing clips for the TripoSG rest-lunge knight.

    Drives whichever arm holds the fencing rapier (`sword_bone`: `left_hand` or
    `right_hand`) so:
      - t=1.5s : poised fencing guard & glide
      - t=3.0s : deep forward lunge & blade clash
      - t=4.5s : dramatic overhead rapier flourish (body leans back, sword arm high!)
    """
    q = euler_xyz_to_quat
    ident = [0.0, 0.0, 0.0, 1.0]
    sw_up = "left_upper_arm" if sword_bone == "left_hand" else "right_upper_arm"
    sw_lo = "left_lower_arm" if sword_bone == "left_hand" else "right_lower_arm"
    sw_hd = sword_bone
    off_up = "right_upper_arm" if sword_bone == "left_hand" else "left_upper_arm"

    # In glTF +Z forward, +Y up, negative X rotation pitches a +Z forward arm UPWARD (+Y)!
    hero_duel = {
        "hips": [
            (0.0, q(0, 0, 0)),
            (1.5, q(2, 0, 0)),
            (3.0, q(10, -4, 0)),
            (4.5, q(-14, 8, 2)),
            (6.0, q(0, 0, 0)),
        ],
        "spine": [
            (0.0, ident),
            (1.5, q(2, 0, 0)),
            (3.0, q(10, -6, 0)),
            (4.5, q(-14, 6, 3)),
            (6.0, ident),
        ],
        "chest": [
            (0.0, ident),
            (1.5, q(2, 3, 0)),
            (3.0, q(8, -8, 0)),
            (4.5, q(-10, 8, 3)),
            (6.0, ident),
        ],
        "head": [
            (0.0, ident),
            (1.5, q(-2, 0, 0)),
            (3.0, q(-8, 4, 0)),
            (4.5, q(12, -6, -3)),
            (6.0, ident),
        ],
        sw_up: [
            (0.0, q(0, 0, 0)),
            (1.5, q(-4, 0, 0)),
            (3.0, q(-16, -6, 0)),
            (4.5, q(-24, 4, 4)),
            (6.0, q(0, 0, 0)),
        ],
        sw_lo: [
            (0.0, ident),
            (1.5, q(-4, 0, 0)),
            (3.0, q(6, 0, 0)),
            (4.5, q(-10, 0, 2)),
            (6.0, ident),
        ],
        sw_hd: [
            (0.0, ident),
            (1.5, ident),
            (3.0, q(10, 0, 0)),
            (4.5, q(82, 0, 0)),  # counter-rotates accumulated spine+arm pitch so blade points steeply up-left!
            (6.0, ident),
        ],
        off_up: [
            (0.0, ident),
            (1.5, q(2, 0, 0)),
            (3.0, q(14, 6, -6)),
            (4.5, q(26, -8, -10)),
            (6.0, ident),
        ],
        "left_upper_leg": [
            (0.0, ident),
            (1.5, q(2, 0, 0)),
            (3.0, q(-8, 0, 0)),
            (4.5, q(10, 0, 0)),
            (6.0, ident),
        ],
        "right_upper_leg": [
            (0.0, ident),
            (1.5, q(-2, 0, 0)),
            (3.0, q(10, 0, 0)),
            (4.5, q(-8, 0, 0)),
            (6.0, ident),
        ],
    }

    red_lunge = {
        "hips": [
            (0.0, q(4, 0, 0)),
            (1.5, q(8, 0, 0)),
            (3.0, q(16, -6, 0)),
            (4.5, q(6, 0, 0)),
            (6.0, q(4, 0, 0)),
        ],
        "spine": [
            (0.0, q(4, 0, 0)),
            (1.5, q(6, -3, 0)),
            (3.0, q(12, -8, 0)),
            (4.5, q(4, 0, 0)),
            (6.0, q(4, 0, 0)),
        ],
        "head": [
            (0.0, q(-4, 0, 0)),
            (1.5, q(-6, 3, 0)),
            (3.0, q(-12, 6, 0)),
            (4.5, q(-4, 0, 0)),
            (6.0, q(-4, 0, 0)),
        ],
        sw_up: [
            (0.0, q(-4, 0, 0)),
            (1.5, q(-8, -3, 0)),
            (3.0, q(-20, -6, 0)),
            (4.5, q(-6, 0, 0)),
            (6.0, q(-4, 0, 0)),
        ],
        off_up: [
            (0.0, ident),
            (1.5, q(6, 0, -4)),
            (3.0, q(16, 6, -10)),
            (4.5, q(4, 0, 0)),
            (6.0, ident),
        ],
    }

    clash = {
        "hips": [
            (0.0, q(6, 0, 0)),
            (1.5, q(10, -4, 0)),
            (3.0, q(14, -6, 0)),
            (4.5, q(6, 0, 0)),
            (6.0, q(6, 0, 0)),
        ],
        "spine": [
            (0.0, q(6, 0, 0)),
            (1.5, q(8, -4, 0)),
            (3.0, q(12, -8, 0)),
            (4.5, q(6, 0, 0)),
            (6.0, q(6, 0, 0)),
        ],
        "head": [
            (0.0, q(-6, 0, 0)),
            (1.5, q(-8, 4, 0)),
            (3.0, q(-12, 6, 0)),
            (4.5, q(-6, 0, 0)),
            (6.0, q(-6, 0, 0)),
        ],
        sw_up: [
            (0.0, q(-10, -4, 0)),
            (1.5, q(-16, -6, 0)),
            (3.0, q(-22, -8, 0)),
            (4.5, q(-10, -4, 0)),
            (6.0, q(-10, -4, 0)),
        ],
    }

    return {"HeroDuel": hero_duel, "RedLunge": red_lunge, "Clash": clash}


def write_skinned_glb(
    out_path: Path,
    parts: Dict[str, Tuple[np.ndarray, np.ndarray, np.ndarray]],
    joints: np.ndarray,
    clips: Dict[str, Dict[str, List[Tuple[float, List[float]]]]],
) -> None:
    """Serialize multi-part skinned humanoid mesh + canonical skeleton + clips to glTF 2.0 `.glb`."""
    bin_chunks: List[bytes] = []
    buffer_views: List[dict] = []
    accessors: List[dict] = []

    def add_bv(raw: bytes, target: Optional[int] = None) -> int:
        cur = sum(len(c) for c in bin_chunks)
        pad = (4 - (cur % 4)) % 4
        if pad:
            bin_chunks.append(b"\x00" * pad)
            cur += pad
        bv: dict = {"buffer": 0, "byteOffset": cur, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        bin_chunks.append(raw)
        idx = len(buffer_views)
        buffer_views.append(bv)
        return idx

    def add_acc(
        arr: np.ndarray,
        comp_type: int,
        acc_type: str,
        target: Optional[int] = None,
        normalized: bool = False,
        include_minmax: bool = False,
    ) -> int:
        raw = np.ascontiguousarray(arr).tobytes()
        bv = add_bv(raw, target=target)
        acc: dict = {
            "bufferView": bv,
            "componentType": comp_type,
            "count": int(arr.shape[0]),
            "type": acc_type,
        }
        if normalized:
            acc["normalized"] = True
        if include_minmax and arr.shape[0] > 0:
            if arr.ndim == 1:
                acc["min"] = [float(arr.min())]
                acc["max"] = [float(arr.max())]
            else:
                acc["min"] = [float(x) for x in arr.min(axis=0)]
                acc["max"] = [float(x) for x in arr.max(axis=0)]
        idx = len(accessors)
        accessors.append(acc)
        return idx

    # Build joint nodes (indices 0 .. len(CORE_BONES)-1)
    nodes: List[dict] = []
    children_map: Dict[int, List[int]] = {i: [] for i in range(len(CORE_BONES))}
    for i, (name, parent_name, _) in enumerate(CORE_BONES):
        if parent_name is not None:
            children_map[CORE_IDX[parent_name]].append(i)

    for i, (name, parent_name, _) in enumerate(CORE_BONES):
        if parent_name is None:
            rel = joints[i]
        else:
            rel = joints[i] - joints[CORE_IDX[parent_name]]
        nd: dict = {
            "name": name,
            "translation": [float(rel[0]), float(rel[1]), float(rel[2])],
        }
        if children_map[i]:
            nd["children"] = children_map[i]
        nodes.append(nd)

    # Inverse bind matrices (column-major 4x4 translation by -joints[i])
    ibm = np.zeros((len(CORE_BONES), 16), dtype=np.float32)
    for i in range(len(CORE_BONES)):
        m = np.eye(4, dtype=np.float32)
        m[0, 3] = -joints[i, 0]
        m[1, 3] = -joints[i, 1]
        m[2, 3] = -joints[i, 2]
        ibm[i] = m.T.reshape(16)  # glTF MAT4 is column-major
    ibm_acc = add_acc(ibm, 5126, "MAT4")

    skins = [
        {
            "name": "HumanoidSkin",
            "inverseBindMatrices": ibm_acc,
            "skeleton": 0,
            "joints": list(range(len(CORE_BONES))),
        }
    ]

    meshes: List[dict] = []
    scene_roots = [0]  # hips root

    for part_name, (v, f, w) in parts.items():
        if len(v) == 0 or len(f) == 0:
            continue
        nrm = compute_vertex_normals(v, f)
        j_u8, w_u8 = clamp_top4_u8(w)
        # Validate every vertex's top-4 weights sum to 255
        assert int(w_u8.sum(axis=1).min()) == 255 and int(w_u8.sum(axis=1).max()) == 255

        pos_acc = add_acc(v.astype(np.float32), 5126, "VEC3", target=34962, include_minmax=True)
        nrm_acc = add_acc(nrm.astype(np.float32), 5126, "VEC3", target=34962)
        jnt_acc = add_acc(j_u8, 5121, "VEC4", target=34962)
        wgt_acc = add_acc(w_u8, 5121, "VEC4", target=34962, normalized=True)
        idx_arr = f.reshape(-1).astype(np.uint16 if len(v) < 65535 else np.uint32)
        idx_comp = 5123 if idx_arr.dtype == np.uint16 else 5125
        idx_acc = add_acc(idx_arr, idx_comp, "SCALAR", target=34963)

        mi = len(meshes)
        meshes.append(
            {
                "name": part_name,
                "primitives": [
                    {
                        "attributes": {
                            "POSITION": pos_acc,
                            "NORMAL": nrm_acc,
                            "JOINTS_0": jnt_acc,
                            "WEIGHTS_0": wgt_acc,
                        },
                        "indices": idx_acc,
                    }
                ],
            }
        )
        ni = len(nodes)
        nodes.append({"name": part_name, "mesh": mi, "skin": 0})
        scene_roots.append(ni)

    # Encode animation clips
    animations: List[dict] = []
    for clip_name, bone_tracks in clips.items():
        samplers: List[dict] = []
        channels: List[dict] = []
        for bone_name, keys in bone_tracks.items():
            if bone_name not in CORE_IDX:
                continue
            ts = np.array([k[0] for k in keys], dtype=np.float32)
            qs = np.array([k[1] for k in keys], dtype=np.float32)
            in_acc = add_acc(ts, 5126, "SCALAR", include_minmax=True)
            out_acc = add_acc(qs, 5126, "VEC4")
            si = len(samplers)
            samplers.append({"input": in_acc, "output": out_acc, "interpolation": "LINEAR"})
            channels.append({"sampler": si, "target": {"node": CORE_IDX[bone_name], "path": "rotation"}})
        animations.append({"name": clip_name, "samplers": samplers, "channels": channels})

    bin_blob = b"".join(bin_chunks)
    pad = (4 - (len(bin_blob) % 4)) % 4
    if pad:
        bin_blob += b"\x00" * pad

    doc = {
        "asset": {
            "version": "2.0",
            "generator": "motion-sdk scripts/autorig-glb.py (jasongzy/Make-It-Animatable MIT/Apache-2.0)",
        },
        "scene": 0,
        "scenes": [{"name": "Scene", "nodes": scene_roots}],
        "nodes": nodes,
        "meshes": meshes,
        "skins": skins,
        "animations": animations,
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }

    json_bytes = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    jpad = (4 - (len(json_bytes) % 4)) % 4
    if jpad:
        json_bytes += b" " * jpad

    total = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)
    header = struct.pack("<III", 0x46546C67, 2, total)
    jchunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bchunk = struct.pack("<II", len(bin_blob), 0x004E4942) + bin_blob
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(header + jchunk + bchunk)


def main() -> int:
    ap = argparse.ArgumentParser(description="Auto-rig a humanoid GLB using MIT/Apache-2.0 Make-It-Animatable.")
    ap.add_argument("--in", dest="inp", required=True, help="Input static mesh (.glb)")
    ap.add_argument("--out", required=True, help="Output optimized skinned .glb path")
    ap.add_argument("--raw-out", default="", help="Optional raw unoptimized skinned .glb path")
    ap.add_argument("--device", default="auto", choices=["auto", "mps", "cuda", "cpu"])
    ap.add_argument("--height", type=float, default=1.65, help="Normalized character height in meters")
    ap.add_argument("--yaw", type=float, default=90.0, help="Pre-rotation around Y in degrees to align +Z forward")
    ap.add_argument("--knight-parts", action="store_true", help="Segment Look 136 knight parts + rapier + fencing clips")
    ap.add_argument("--no-optimize", action="store_true", help="Skip KHR_mesh_quantization + EXT_meshopt_compression")
    args = ap.parse_args()

    import torch
    import trimesh

    dev = args.device
    if dev == "auto":
        if torch.cuda.is_available():
            dev = "cuda"
        elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            dev = "mps"
        else:
            dev = "cpu"

    loaded = trimesh.load(args.inp, force="mesh")
    if isinstance(loaded, trimesh.Scene):
        loaded = trimesh.util.concatenate(list(loaded.geometry.values()))
    mesh = loaded.copy()

    # Align canonical +Z forward, feet on y = 0, exact target height
    if abs(args.yaw) > 1e-4:
        rad = math.radians(args.yaw)
        c, s = math.cos(rad), math.sin(rad)
        rot = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], dtype=np.float32)
        mesh.vertices = (np.asarray(mesh.vertices, dtype=np.float32) @ rot.T).astype(np.float32)

    v = np.asarray(mesh.vertices, dtype=np.float32)
    bmin = v.min(axis=0)
    bmax = v.max(axis=0)
    h = max(float(bmax[1] - bmin[1]), 1e-5)
    sc = args.height / h
    v[:, 0] = (v[:, 0] - 0.5 * (bmin[0] + bmax[0])) * sc
    v[:, 2] = (v[:, 2] - 0.5 * (bmin[2] + bmax[2])) * sc
    v[:, 1] = (v[:, 1] - bmin[1]) * sc
    mesh.vertices = v

    joints, tails, weights = run_mia_inference(mesh, dev)

    if args.knight_parts:
        parts, sword_bone = segment_knight_parts(mesh, joints, tails, weights)
        clips = build_fencing_clips(sword_bone)
    else:
        parts = {"character": (np.asarray(mesh.vertices, dtype=np.float32), np.asarray(mesh.faces, dtype=np.int32), weights)}
        clips = {}

    out_path = Path(args.out).resolve()
    raw_path = Path(args.raw_out).resolve() if args.raw_out else Path(tempfile.mktemp(suffix="-rig-raw.glb"))
    write_skinned_glb(raw_path, parts, joints, clips)
    raw_bytes = raw_path.stat().st_size
    print(
        f"[autorig] wrote skinned GLB ({len(parts)} parts, {len(CORE_BONES)} canonical humanoid bones, "
        f"{len(clips)} clips, {raw_bytes} B raw)",
        flush=True,
    )

    if args.no_optimize:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(raw_path.read_bytes())
        stats = {"raw_bytes": raw_bytes, "quantized_bytes": raw_bytes, "final_bytes": raw_bytes}
    else:
        opt_script = REPO_ROOT / "scripts" / "optimize-glb.mjs"
        res = subprocess.run(
            ["node", str(opt_script), str(raw_path), str(out_path), "--json"],
            capture_output=True,
            text=True,
            check=True,
        )
        stats = json.loads(res.stdout)

    summary = {
        "model": "make-it-animatable",
        "hf_repo": MIA_PIN["hf_repo"],
        "hf_revision": MIA_PIN["hf_revision"],
        "code_license": MIA_PIN["code_license"],
        "weights_license": MIA_PIN["weights_license"],
        "device": dev,
        "bones": len(CORE_BONES),
        "parts": {k: {"verts": len(pv[0]), "tris": len(pv[1])} for k, pv in parts.items()},
        "clips": list(clips.keys()),
        **stats,
    }
    print(json.dumps(summary, indent=2), flush=True)
    if not args.raw_out and raw_path.exists():
        raw_path.unlink()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
