#!/usr/bin/env bash
# Mesh mode backend: self-hosted TRELLIS v1 on your own GPU box over SSH (tested on a Brev
# RTX A6000 48 GB). Usage, as MOTION_IMG2MESH_CMD:
#   TRELLIS_HOST=my-gpu-box backends/trellis-ssh.sh in.png out.glb [--seed N ...]
# The box needs TRELLIS (github.com/microsoft/TRELLIS) installed at ~/TRELLIS in a conda env
# (TRELLIS_ENV, default trellis) with xformers, spconv, kaolin, nvdiffrast and mip-splatting's
# diff-gaussian-rasterization. Licences: TRELLIS code and microsoft/TRELLIS-image-large weights
# are MIT, but nvdiffrast (NVIDIA Source Code License) and diff-gaussian-rasterization (Inria/MPII)
# are non-commercial. Check them before you serve meshes commercially.
# This script never creates or stops the box: stop it yourself so it doesn't bill.
set -euo pipefail
[ $# -ge 2 ] || { sed -n 2,11p "$0"; exit 2; }
in="$1"; out="$2"; shift 2
host="${TRELLIS_HOST:?set TRELLIS_HOST to an SSH host}"; env="${TRELLIS_ENV:-trellis}"
here="$(cd "$(dirname "$0")" && pwd)"
O=(-o BatchMode=yes -o ConnectTimeout=20)
job="img2mesh-$$"
ssh "${O[@]}" -T "$host" "mkdir -p ~/jobs/$job"
scp -q "${O[@]}" "$in" "$here/trellis_v1_infer.py" "$host:jobs/$job/"
ssh "${O[@]}" -T "$host" "source ~/miniconda3/etc/profile.d/conda.sh && conda activate $env && cd ~/TRELLIS && PYTHONPATH=~/TRELLIS python ~/jobs/$job/trellis_v1_infer.py ~/jobs/$job/$(basename "$in") ~/jobs/$job/out.glb $*" >&2
mkdir -p "$(dirname "$out")"
if ssh "${O[@]}" -T "$host" "ls ~/jobs/$job/out.seed*.glb" >/dev/null 2>&1; then
  for f in $(ssh "${O[@]}" -T "$host" "cd ~/jobs/$job && ls out.seed*.glb"); do scp -q "${O[@]}" "$host:jobs/$job/$f" "${out%.glb}.${f#out.}"; done
  cp "$(ls "${out%.glb}".seed*.glb | head -1)" "$out"
else
  scp -q "${O[@]}" "$host:jobs/$job/out.glb" "$out"
fi
ssh "${O[@]}" -T "$host" "rm -rf ~/jobs/$job"
