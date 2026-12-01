#!/usr/bin/env python3
"""Generate examples/benchmarks/ink-legend.json: a 104.9 s vertical (1080x1920,
24 fps) hand-inked 2D history short, the legend of Xi Shi in 45 shots.

Beats and pacing follow a viral AI-generated history short; the caricatures,
sets, ink and caption wording are original. Everything is drawn with `shape`
geometry: native brush strokes (taper, pressure, wobble, bristle texture),
paper and watercolour fills, sleeves and legs skinned to 2D bone rigs
(gestures, walk cycles, the gall lick), morphing mouths for speech, whip pans
between scenes, prefabs (colour variants folded into prefab params), node
`layer` order and outlined captions (`text.stroke`). The audio track is a
silent placeholder. Output is deterministic.

Modules (in ink_legend/): ink.py (stroke geometry), build.py (shape groups),
cast.py (heads, faces, robes, arms), sets.py (backgrounds), script.py (caption
lines and timings), shots.py (the 45 shots), gen.py (scene assembly).

    python3 examples/benchmarks/gen/gen_ink_legend.py [out.json]
"""
import json, os, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "ink_legend"))
import gen  # noqa: E402

out = sys.argv[1] if len(sys.argv) > 1 else "examples/benchmarks/ink-legend.json"
scene = gen.build()
with open(out, "w") as f:
    json.dump(scene, f, separators=(",", ":"))
print(out, len(gen.nodes), "nodes", len(gen.prefabs), "prefabs", len(gen.tracks), "tracks")
