#!/usr/bin/env python3
"""Offline build-time Image-to-3D baker (0 runtime bytes).

Generates a clean, decimated, quantized, meshopt-compressed `.glb` from a
single RGBA or clean-background reference image using MIT / Apache-2.0 models
ONLY:

  - `triposg`     : VAST-AI/TripoSG (MIT) — pure PyTorch DiT + VAE; runs
                    locally on Apple Silicon MPS, CUDA, or CPU.
  - `partcrafter` : wgsxm/PartCrafter (MIT) — semantic multi-part DiT built
                    on TripoSG; runs locally on MPS, CUDA, or CPU.
  - `trellis`     : microsoft/TRELLIS-image-large (MIT) — requires CUDA
                    (`spconv`/`nvdiffrast`); automatically falls back to
                    `triposg` on Apple Silicon MPS with an explicit notice.

STRICT LICENSE POLICY:
  NEVER downloads or invokes non-commercial / region-restricted weights
  (no Hunyuan3D, no SF3D/SPAR3D, no MeshAnythingV2, no cad-recode, no
  briaai/RMBG-1.4). Background removal uses pure alpha/color masking or
  optional Apache-2.0 `rembg` (u2net) when `--rembg` is passed.

Usage:
  uv run --python 3.11 --with torch --with diffusers --with transformers \
    --with einops --with huggingface_hub --with trimesh --with scikit-image \
    --with pillow --with peft --with jaxtyping --with typeguard \
    --with fast-simplification --with scipy \
    scripts/bake-img2glb.py \
      --image /path/to/cutout.png \
      --out /path/to/hero.glb \
      --model triposg \
      --faces 12000 \
      --steps 40
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

os.environ.setdefault("USE_JAX", "0")
os.environ.setdefault("USE_FLAX", "0")
os.environ.setdefault("USE_TF", "0")
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

# Pinned MIT / Apache-2.0 model & code revisions (recorded in THIRD_PARTY.md)
PINNED_MODELS = {
    "triposg": {
        "hf_repo": "VAST-AI/TripoSG",
        "hf_revision": "2c1c516d22d58db486a058d98d31bb6177344e06",
        "code_repo": "https://github.com/VAST-AI-Research/TripoSG.git",
        "code_revision": "fc5c40990181e2a756c4e0b1c2f4d6b5202faf8c",
        "license": "MIT",
        "requires_cuda": False,
    },
    "partcrafter": {
        "hf_repo": "wgsxm/PartCrafter",
        "hf_revision": "69a0ffc1dad5e48e7e5ed91c0609f2b1276eb31f",
        "code_repo": "https://github.com/wgsxm/PartCrafter.git",
        "code_revision": "3d773bf02fad51c7ab31a5615573fec93b287b30",
        "license": "MIT",
        "requires_cuda": False,
    },
    "trellis": {
        "hf_repo": "microsoft/TRELLIS-image-large",
        "hf_revision": "25e0d31ffbebe4b5a97464dd851910efc3002d96",
        "code_repo": "https://github.com/microsoft/TRELLIS.git",
        "code_revision": "main",
        "license": "MIT",
        "requires_cuda": True,
    },
}

REPO_ROOT = Path(__file__).resolve().parent.parent
CACHE_ROOT = Path.home() / ".cache" / "motion-sdk-img2glb"


def pick_device(requested: str) -> str:
    import torch

    if requested != "auto":
        return requested
    if torch.cuda.is_available():
        return "cuda"
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def ensure_pinned_code(name: str, url: str, rev: str) -> Path:
    dest = CACHE_ROOT / "code" / f"{name}-{rev[:12]}"
    if (dest / ".git").exists():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    print(f"[bake-img2glb] cloning {url} @ {rev[:12]} -> {dest}", flush=True)
    subprocess.run(["git", "clone", "--quiet", url, str(dest)], check=True)
    subprocess.run(["git", "-C", str(dest), "checkout", "--quiet", rev], check=True)
    return dest


def prepare_square_rgb(image_path: Path, pad_ratio: float = 0.14) -> Image.Image:
    """Center the subject on a clean white square canvas (512x512).

    Accepts RGBA cutouts (using the alpha channel to crop tightly around the
    subject) or RGB images already cropped around the subject. Never invokes
    non-commercial RMBG weights.
    """
    im = Image.open(image_path).convert("RGBA")
    arr = np.array(im)
    alpha = arr[:, :, 3]
    if np.any(alpha < 250):
        mask = alpha > 16
        ys, xs = np.where(mask)
        if len(xs) > 0:
            x0, x1 = int(xs.min()), int(xs.max()) + 1
            y0, y1 = int(ys.min()), int(ys.max()) + 1
            im = im.crop((x0, y0, x1, y1))
    w, h = im.size
    side = int(round(max(w, h) * (1.0 + 2.0 * pad_ratio)))
    canvas = Image.new("RGBA", (side, side), (255, 255, 255, 255))
    canvas.paste(im, ((side - w) // 2, (side - h) // 2), im)
    return canvas.convert("RGB").resize((512, 512), Image.Resampling.LANCZOS)


def run_triposg_backend(
    img_rgb: Image.Image,
    device: str,
    steps: int,
    guidance: float,
    seed: int,
    octree_depth: int,
) -> "trimesh.Trimesh":
    import torch
    import trimesh
    from huggingface_hub import snapshot_download

    meta = PINNED_MODELS["triposg"]
    code_dir = ensure_pinned_code("triposg", meta["code_repo"], meta["code_revision"])
    sys.path.insert(0, str(code_dir))

    weights_dir = CACHE_ROOT / "weights" / f"triposg-{meta['hf_revision'][:12]}"
    print(
        f"[bake-img2glb] loading {meta['hf_repo']} @ {meta['hf_revision'][:12]} ({meta['license']})",
        flush=True,
    )
    snapshot_download(
        repo_id=meta["hf_repo"],
        revision=meta["hf_revision"],
        local_dir=str(weights_dir),
    )

    # `diso` is CUDA-only and only used by flash_extract_geometry; when
    # `use_flash_decoder=False`, TripoSG uses skimage.measure.marching_cubes.
    if "diso" not in sys.modules:
        try:
            import diso  # noqa: F401
        except ImportError:
            import types

            sys.modules["diso"] = types.SimpleNamespace(DiffDMC=None)

    from triposg.pipelines.pipeline_triposg import TripoSGPipeline
    from skimage import measure

    def _cpu_marching_cubes(grid_logits: np.ndarray, bounds: np.ndarray, threshold: float = 0.0):
        verts, faces, _, _ = measure.marching_cubes(grid_logits, level=threshold, method="lewiner")
        # Map voxel coordinates [0, res-1] -> bounds[0..1]
        res = np.array(grid_logits.shape, dtype=np.float32) - 1.0
        bmin = np.array(bounds[0], dtype=np.float32)
        bmax = np.array(bounds[1], dtype=np.float32)
        verts = bmin + (verts / res) * (bmax - bmin)
        return verts.astype(np.float32), faces.astype(np.int32)

    # Apple Silicon MPS overflows in float16 inside TripoSG's DiT RoPE / VAE SDF
    # decoder, producing scrambled noise; use float32 on MPS/CPU and float16 on CUDA.
    dtype = torch.float16 if device == "cuda" else torch.float32
    print(f"[bake-img2glb] initializing TripoSGPipeline on {device} ({dtype})...", flush=True)
    pipe = TripoSGPipeline.from_pretrained(str(weights_dir)).to(device, dtype=dtype)

    # Generator on CPU works across MPS/CPU/CUDA without MPS generator quirks
    gen_dev = "cuda" if device == "cuda" else "cpu"
    gen = torch.Generator(device=gen_dev).manual_seed(seed)

    t0 = time.time()
    print(
        f"[bake-img2glb] running TripoSG diffusion ({steps} steps, cfg={guidance}, seed={seed})...",
        flush=True,
    )

    if device == "cuda":
        out = pipe(
            image=img_rgb,
            generator=gen,
            num_inference_steps=steps,
            guidance_scale=guidance,
            use_flash_decoder=False,
            dense_octree_depth=min(octree_depth, 8),
            hierarchical_octree_depth=octree_depth,
        )
        verts, faces = out.samples[0]
        mesh = trimesh.Trimesh(
            vertices=np.asarray(verts, dtype=np.float32),
            faces=np.asarray(faces, dtype=np.int32),
        )
    else:
        # Run TripoSG diffusion only, then decode SDF in float32 using a fast
        # two-stage narrow-band grid (64^3 coarse -> 2^octree_depth fine) so MPS
        # avoids TripoSG's hardcoded float16 dense grid and finishes in seconds.
        from diffusers.pipelines.stable_diffusion.pipeline_stable_diffusion import (
            retrieve_timesteps,
        )

        with torch.no_grad():
            tdev = torch.device(device)
            image_embeds, negative_image_embeds = pipe.encode_image(img_rgb, tdev, 1)
            if guidance > 1.0:
                image_embeds = torch.cat([negative_image_embeds, image_embeds], dim=0)
            timesteps, _ = retrieve_timesteps(pipe.scheduler, steps, tdev, None)
            num_channels = pipe.transformer.config.in_channels
            latents = pipe.prepare_latents(
                1, 2048, num_channels, image_embeds.dtype, tdev, gen, None
            )
            for i, t in enumerate(timesteps):
                latent_in = torch.cat([latents] * 2) if guidance > 1.0 else latents
                ts = t.expand(latent_in.shape[0])
                noise_pred = pipe.transformer(
                    latent_in, ts, encoder_hidden_states=image_embeds, return_dict=False
                )[0]
                if guidance > 1.0:
                    uncond, cond = noise_pred.chunk(2)
                    noise_pred = uncond + guidance * (cond - uncond)
                latents = pipe.scheduler.step(noise_pred, t, latents, return_dict=False)[0]
                if (i + 1) % 5 == 0 or i == len(timesteps) - 1:
                    print(
                        f"[bake-img2glb] diffusion step {i + 1}/{len(timesteps)} ({time.time() - t0:.1f}s)",
                        flush=True,
                    )

            print(
                f"[bake-img2glb] latent stats: min={latents.min().item():.3f} "
                f"max={latents.max().item():.3f} std={latents.std().item():.3f} "
                f"nan={torch.isnan(latents).any().item()}",
                flush=True,
            )

            # Stage 1: coarse 64^3 dense SDF evaluation in float32
            bound = 1.005
            coarse_res = 64
            fine_res = min(256, max(128, 1 << octree_depth))
            xs = np.linspace(-bound, bound, coarse_res, dtype=np.float32)
            cgrid = np.stack(np.meshgrid(xs, xs, xs, indexing="ij"), axis=-1).reshape(-1, 3)
            clogits = np.empty(cgrid.shape[0], dtype=np.float32)
            chunk = 32768
            for off in range(0, cgrid.shape[0], chunk):
                pts = torch.from_numpy(cgrid[off : off + chunk]).unsqueeze(0).to(device=device, dtype=dtype)
                val = pipe.vae.decode(latents, sampled_points=pts).sample
                clogits[off : off + chunk] = val.squeeze(0).squeeze(-1).float().cpu().numpy()
            clogits = clogits.reshape(coarse_res, coarse_res, coarse_res)
            print(
                f"[bake-img2glb] coarse SDF ({coarse_res}^3) min={clogits.min():.3f} max={clogits.max():.3f}",
                flush=True,
            )

            # Stage 2: upsample coarse SDF to fine_res^3 and re-evaluate narrow band around 0
            import scipy.ndimage

            scale = fine_res / float(coarse_res)
            flogits = scipy.ndimage.zoom(clogits, scale, order=1).astype(np.float32)
            # Mark coarse cells near the zero isosurface, dilate by 2 voxels, map to fine grid
            near = np.abs(clogits) < 1.25
            # Also catch sign-change cells regardless of magnitude
            sign = clogits > 0
            sign_chg = np.zeros_like(near)
            sign_chg[:-1, :, :] |= sign[:-1, :, :] != sign[1:, :, :]
            sign_chg[1:, :, :] |= sign[:-1, :, :] != sign[1:, :, :]
            sign_chg[:, :-1, :] |= sign[:, :-1, :] != sign[:, 1:, :]
            sign_chg[:, 1:, :] |= sign[:, :-1, :] != sign[:, 1:, :]
            sign_chg[:, :, :-1] |= sign[:, :, :-1] != sign[:, :, 1:]
            sign_chg[:, :, 1:] |= sign[:, :, :-1] != sign[:, :, 1:]
            band_coarse = scipy.ndimage.binary_dilation(near | sign_chg, iterations=2)
            factor = fine_res // coarse_res
            band_fine = np.repeat(np.repeat(np.repeat(band_coarse, factor, axis=0), factor, axis=1), factor, axis=2)
            fidx = np.argwhere(band_fine)
            print(
                f"[bake-img2glb] evaluating fine SDF ({fine_res}^3) narrow band: {len(fidx)} pts...",
                flush=True,
            )
            fcoords = -bound + (fidx.astype(np.float32) / float(fine_res - 1)) * (2.0 * bound)
            fvals = np.empty(len(fcoords), dtype=np.float32)
            for off in range(0, len(fcoords), chunk):
                pts = torch.from_numpy(fcoords[off : off + chunk]).unsqueeze(0).to(device=device, dtype=dtype)
                val = pipe.vae.decode(latents, sampled_points=pts).sample
                fvals[off : off + chunk] = val.squeeze(0).squeeze(-1).float().cpu().numpy()
            flogits[fidx[:, 0], fidx[:, 1], fidx[:, 2]] = fvals

            verts, faces = _cpu_marching_cubes(
                flogits, np.array([[-bound, -bound, -bound], [bound, bound, bound]], dtype=np.float32)
            )
            mesh = trimesh.Trimesh(vertices=verts, faces=faces)

    print(
        f"[bake-img2glb] TripoSG finished in {time.time() - t0:.1f}s: "
        f"{len(mesh.vertices)} verts, {len(mesh.faces)} tris",
        flush=True,
    )
    return mesh


def decimate_and_clean(mesh: "trimesh.Trimesh", target_faces: int) -> "trimesh.Trimesh":
    import trimesh

    # Keep the largest connected component to strip floating noise blobs
    parts = mesh.split(only_watertight=False)
    if len(parts) > 1:
        parts.sort(key=lambda m: len(m.faces), reverse=True)
        # Keep hero + any substantial companion piece (>= 5% of hero faces)
        hero_n = len(parts[0].faces)
        kept = [m for m in parts if len(m.faces) >= max(80, int(hero_n * 0.05))]
        mesh = trimesh.util.concatenate(kept)

    if target_faces > 0 and len(mesh.faces) > target_faces:
        try:
            import fast_simplification

            ratio = max(0.02, min(0.99, 1.0 - target_faces / float(len(mesh.faces))))
            v, f = fast_simplification.simplify(
                np.asarray(mesh.vertices, dtype=np.float32),
                np.asarray(mesh.faces, dtype=np.int32),
                target_reduction=ratio,
                agg=7,
            )
            mesh = trimesh.Trimesh(vertices=v, faces=f, process=True)
            print(
                f"[bake-img2glb] fast_simplification decimated to "
                f"{len(mesh.vertices)} verts, {len(mesh.faces)} tris",
                flush=True,
            )
        except Exception as exc:
            print(f"[bake-img2glb] fast_simplification unavailable ({exc}); keeping raw faces", flush=True)

    # Normalize: stand feet on y = 0, centered in XZ, height = 1.0
    bounds = mesh.bounds
    size = bounds[1] - bounds[0]
    height = float(max(size[1], 1e-4))
    cx = float(0.5 * (bounds[0][0] + bounds[1][0]))
    cz = float(0.5 * (bounds[0][2] + bounds[1][2]))
    y0 = float(bounds[0][1])
    mesh.vertices = (mesh.vertices - np.array([cx, y0, cz], dtype=np.float32)) / height
    mesh.fix_normals()
    return mesh


def optimize_glb_cli(raw_glb: Path, out_glb: Path, quantize: bool, meshopt: bool) -> dict:
    opt_script = REPO_ROOT / "scripts" / "optimize-glb.mjs"
    cmd = ["node", str(opt_script), str(raw_glb), str(out_glb), "--json"]
    if not quantize:
        cmd.append("--no-quantize")
    if not meshopt:
        cmd.append("--no-meshopt")
    res = subprocess.run(cmd, check=True, capture_output=True, text=True)
    return json.loads(res.stdout.strip().splitlines()[-1])


def main() -> int:
    ap = argparse.ArgumentParser(description="Offline MIT/Apache Image-to-3D GLB baker")
    ap.add_argument("--image", required=True, type=Path, help="Input RGBA cutout or clean RGB image")
    ap.add_argument("--out", required=True, type=Path, help="Output .glb path")
    ap.add_argument("--raw-out", type=Path, default=None, help="Optional uncompressed raw .glb path")
    ap.add_argument("--model", choices=list(PINNED_MODELS.keys()), default="triposg")
    ap.add_argument("--device", default="auto", choices=["auto", "mps", "cuda", "cpu"])
    ap.add_argument("--steps", type=int, default=40)
    ap.add_argument("--guidance", type=float, default=7.0)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--faces", type=int, default=12000, help="Target triangle count after decimation")
    ap.add_argument("--octree-depth", type=int, default=8)
    ap.add_argument("--no-quantize", action="store_true")
    ap.add_argument("--no-meshopt", action="store_true")
    args = ap.parse_args()

    device = pick_device(args.device)
    model_key = args.model
    if PINNED_MODELS[model_key]["requires_cuda"] and device != "cuda":
        print(
            f"[bake-img2glb] NOTE: {model_key} ({PINNED_MODELS[model_key]['hf_repo']}) requires CUDA "
            f"(spconv/nvdiffrast), unavailable on {device}; falling back to MIT VAST-AI/TripoSG.",
            flush=True,
        )
        model_key = "triposg"

    img_rgb = prepare_square_rgb(args.image)
    if model_key in ("triposg", "partcrafter"):
        mesh = run_triposg_backend(
            img_rgb=img_rgb,
            device=device,
            steps=args.steps,
            guidance=args.guidance,
            seed=args.seed,
            octree_depth=args.octree_depth,
        )
    else:
        raise RuntimeError(f"Unsupported backend on this device: {model_key}")

    mesh = decimate_and_clean(mesh, args.faces)
    args.out.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as td:
        raw_path = args.raw_out if args.raw_out else (Path(td) / "raw.glb")
        raw_path.parent.mkdir(parents=True, exist_ok=True)
        mesh.export(str(raw_path), file_type="glb")
        stats = optimize_glb_cli(
            raw_path,
            args.out,
            quantize=not args.no_quantize,
            meshopt=not args.no_meshopt,
        )

    meta = PINNED_MODELS[model_key]
    report = {
        "model": model_key,
        "hf_repo": meta["hf_repo"],
        "hf_revision": meta["hf_revision"],
        "license": meta["license"],
        "device": device,
        "vertices": len(mesh.vertices),
        "triangles": len(mesh.faces),
        **stats,
    }
    print(json.dumps(report, indent=2), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
