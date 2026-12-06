#!/usr/bin/env python3
"""Image -> textured GLB with Microsoft TRELLIS (code MIT, weights MIT) on a public
Hugging Face Space, through gradio_client (`pip install gradio_client`). $0: it runs on the
Space's ZeroGPU; set HF_TOKEN to use your own account's quota. No GPU to rent or stop.

Backends:
  hf1  (default) trellis-community/TRELLIS: TRELLIS v1, microsoft/TRELLIS-image-large
  hf   microsoft/TRELLIS.2: TRELLIS.2-4B; asks for 360 s of ZeroGPU, which needs HF PRO

Mesh mode: MOTION_IMG2MESH_CMD="python3 backends/trellis-hf.py"
Usage: trellis-hf.py in.png out.glb [--backend hf1|hf] [--seed N] [--simplify 0.9] [--texture 2048]
"""
import argparse, os, shutil, sys, time
from gradio_client import Client, handle_file

ap = argparse.ArgumentParser()
ap.add_argument("inp"); ap.add_argument("out")
ap.add_argument("--backend", default=os.environ.get("IMG2MESH_BACKEND", "hf1"))
ap.add_argument("--seed", type=int, default=0)
ap.add_argument("--res", default="1024")
ap.add_argument("--decimate", type=int, default=200000)
ap.add_argument("--texture", type=int, default=2048)
ap.add_argument("--simplify", type=float, default=0.9, help="hf1: fraction of faces removed (Space default 0.95)")
a = ap.parse_args()
tok = os.environ.get("HF_TOKEN")  # read from env, never printed
t0 = time.time()
if a.backend == "hf":
    c = Client("microsoft/TRELLIS.2", token=tok, verbose=False)
    c.predict(api_name="/start_session")
    pre = c.predict(handle_file(a.inp), api_name="/preprocess_image")
    print(f"[img2mesh] preprocessed (bg removed) in {time.time()-t0:.0f}s", file=sys.stderr)
    glb = c.predict(handle_file(pre), a.seed, a.res, 7.5, 0.7, 12, 5.0, 7.5, 0.5, 12, 3.0,
                    1.0, 0.0, 12, 3.0, a.decimate, a.texture, api_name="/generate_glb")
elif a.backend == "hf1":
    c = Client("trellis-community/TRELLIS", token=tok, verbose=False)
    c.predict(api_name="/start_session")
    pre = c.predict(handle_file(a.inp), api_name="/preprocess_image")
    _, _, glb = c.predict(handle_file(pre), [], a.seed, 7.5, 12, 3.0, 12, "stochastic",
                          a.simplify, min(a.texture, 2048), api_name="/generate_and_extract_glb")
else:
    sys.exit(f"unknown backend {a.backend}")
if isinstance(glb, dict): glb = glb.get("path") or glb.get("value")
os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
shutil.copy(glb, a.out)
print(f"[img2mesh] {a.out} {os.path.getsize(a.out)} bytes in {time.time()-t0:.0f}s ({a.backend})", file=sys.stderr)
