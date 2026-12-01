#!/usr/bin/env python3
"""Build examples/svg-painter.json: the agent-drawn SVG in examples/svg/painter.svg,
inlined into an `svg` node and animated through its part ids (painter#arm-right ...)."""
import json, pathlib

here = pathlib.Path(__file__).resolve().parent.parent
svg = (here / "svg" / "painter.svg").read_text()

def key(t, v, easing=None):
    k = {"t": t, "value": v}
    if easing:
        k["easing"] = easing
    return k

def track(target, prop, keys, curve="smooth"):
    return {"target": target, "property": prop, "keyframes": keys, "curve": curve}

scene = {
    "version": "0.1",
    "meta": {"title": "SVG painter: an agent-drawn character, rigged by its SVG ids"},
    "canvas": {"width": 1080, "height": 1080, "fps": 30},
    "camera": {"projection": "orthographic", "ortho_height": 8, "position": [0, 0, 10], "target": [0, 0, 0]},
    "environment": {"background": {"solid": "#ffe6c7"}},
    "nodes": {
        "painter": {"svg": {"src": svg, "width": 8, "bones": {"brush": {"parent": "arm-right"}}}},
    },
    "timeline": {
        "duration": 3,
        "loop": "loop",
        "tracks": {
            "wave": track("painter#arm-right", "rotation",
                          [key(0, [0, 0, 0]), key(0.75, [0, 0, 22]), key(1.5, [0, 0, -8]), key(2.25, [0, 0, 22]), key(3, [0, 0, 0])]),
            "dab": track("painter#brush", "rotation",
                         [key(0, [0, 0, 0]), key(0.5, [0, 0, -18]), key(1, [0, 0, 8]), key(1.5, [0, 0, -18]), key(2, [0, 0, 8]), key(2.5, [0, 0, -12]), key(3, [0, 0, 0])]),
            "tilt": track("painter#head", "rotation",
                          [key(0, [0, 0, 0]), key(1, [0, 0, 7]), key(2, [0, 0, -5]), key(3, [0, 0, 0])]),
            "blink": track("painter#eyes", "scale",
                           [key(0, [1, 1, 1]), key(1.6, [1, 1, 1]), key(1.7, [1, 0.1, 1]), key(1.8, [1, 1, 1]), key(3, [1, 1, 1])], "linear"),
            "bob": track("painter#pip", "position",
                         [key(0, [0, 0, 0]), key(0.75, [0, 0.12, 0]), key(1.5, [0, 0, 0]), key(2.25, [0, 0.12, 0]), key(3, [0, 0, 0])]),
            "step": track("painter#leg-left", "rotation",
                          [key(0, [0, 0, 0]), key(0.75, [0, 0, -6]), key(1.5, [0, 0, 0]), key(2.25, [0, 0, -6]), key(3, [0, 0, 0])]),
            "sun": track("painter#sun", "scale",
                         [key(0, [1, 1, 1]), key(1.5, [1.08, 1.08, 1]), key(3, [1, 1, 1])]),
        },
    },
    "exports": {"square": {"preset": "x_1x1"}},
}
(here / "svg-painter.json").write_text(json.dumps(scene, indent=2) + "\n")
print("wrote examples/svg-painter.json")
