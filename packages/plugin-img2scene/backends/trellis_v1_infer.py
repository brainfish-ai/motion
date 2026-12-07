#!/usr/bin/env python3
"""Runs on the GPU box (see trellis-ssh.sh): TRELLIS v1 (microsoft/TRELLIS-image-large, MIT) image -> textured GLB.
Usage: trellis_v1_infer.py in.png[,view2.png,...] out.glb [--seed N ...] [--mode stochastic|multidiffusion] [--simplify 0.9] [--texture 2048]
Several comma-separated images use run_multi_image (extra views of the same subject; order free).
Several --seed values reuse the loaded pipeline and write out.seedN.glb each."""
import argparse, os, time
os.environ.setdefault("ATTN_BACKEND", "xformers")
os.environ.setdefault("SPCONV_ALGO", "native")
from PIL import Image
import torch
from trellis.pipelines import TrellisImageTo3DPipeline
from trellis.utils import postprocessing_utils

ap = argparse.ArgumentParser()
ap.add_argument("inp"); ap.add_argument("out")
ap.add_argument("--seed", type=int, action="append")
ap.add_argument("--mode", default="stochastic", choices=["stochastic", "multidiffusion"])
ap.add_argument("--simplify", type=float, default=0.9)
ap.add_argument("--texture", type=int, default=2048)
a = ap.parse_args()
seeds = a.seed or [0]
t0 = time.time()
pipe = TrellisImageTo3DPipeline.from_pretrained("microsoft/TRELLIS-image-large"); pipe.cuda()
print(f"[brev] pipeline loaded in {time.time()-t0:.0f}s", flush=True)
imgs = [Image.open(p) for p in a.inp.split(",")]
print(f"[brev] {len(imgs)} input view(s)", flush=True)
for s in seeds:
    t1 = time.time()
    kw = dict(seed=s, formats=["gaussian", "mesh"],
              sparse_structure_sampler_params={"steps": 25, "cfg_strength": 7.5},
              slat_sampler_params={"steps": 25, "cfg_strength": 3.0})
    o = pipe.run(imgs[0], **kw) if len(imgs) == 1 else pipe.run_multi_image(imgs, mode=a.mode, **kw)
    glb = postprocessing_utils.to_glb(o["gaussian"][0], o["mesh"][0], simplify=a.simplify, texture_size=a.texture, verbose=False)
    out = a.out if len(seeds) == 1 else a.out[:-4] + f".seed{s}.glb"
    glb.export(out)
    print(f"[brev] seed {s}: {out} {os.path.getsize(out)} bytes in {time.time()-t1:.0f}s", flush=True)
    torch.cuda.empty_cache()
