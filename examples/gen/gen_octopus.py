"""Writes examples/rig-octopus.json: an octopus whose eight tentacles are
capsules bent by procedural rigs (`mesh.skin`), each a chain of four bone
nodes swaying out of phase on smooth curves. Usage: python3 gen_octopus.py [out.json]"""
import json, math, sys

out = sys.argv[1] if len(sys.argv) > 1 else "examples/rig-octopus.json"
DUR, ARMS, BONES, SEG = 4.0, 8, 4, 0.55
N, T = {}, {}

N["body"] = {"transform": {"position": [0, 2.3, 0], "scale": [1, 1.15, 1]},
             "mesh": {"geometry": {"sphere": {"radius": 0.8}}, "material": "skin"}}
for side in (-1, 1):
    N[f"eye_{side}"] = {"parent": "body", "transform": {"position": [0.32 * side, 0.1, 0.68]},
                        "mesh": {"geometry": {"sphere": {"radius": 0.14}}, "material": "eye"}}
    N[f"pupil_{side}"] = {"parent": f"eye_{side}", "transform": {"position": [0, 0, 0.1]},
                          "mesh": {"geometry": {"sphere": {"radius": 0.07}}, "material": "pupil"}}
N["sand"] = {"transform": {"rotation": [-90, 0, 0]},
             "mesh": {"geometry": {"plane": {"size": [40, 40]}}, "material": "sand"}}

for a in range(ARMS):
    yaw = a * 360 / ARMS + 22.5
    root = f"arm{a}"
    # Roots sit on a ring under the body, tipped outward, curling back down.
    N[root] = {"parent": "body", "transform": {"position": [0.55 * math.sin(math.radians(yaw)), -0.55,
               0.55 * math.cos(math.radians(yaw))], "rotation": [0, yaw, 0], "scale": [1, 1 / 1.15, 1]}}
    parent = root
    bones = []
    for b in range(BONES):
        bid = f"arm{a}_b{b}"
        rot = [-62, 0, 0] if b == 0 else [12, 0, 0]
        N[bid] = {"parent": parent, "transform": {"position": [0, 0 if b == 0 else -SEG, 0], "rotation": rot}}
        bones.append(bid)
        parent = bid
        # Sway: each bone curls back and forth, later bones lag behind.
        amp = 8 + 6 * b
        # Four keys a loop on a smooth curve (the first and last match, so
        # it loops seamlessly).
        keys = []
        for k in range(5):
            phase = 2 * math.pi * (k / 4) - b * 0.9 - a * 0.8
            v = [rot[0] + amp * math.sin(phase), 6 * math.cos(phase), 0]
            keys.append({"t": k * DUR / 4, "value": [round(x, 2) for x in v]})
        T[f"sway_{a}_{b}"] = {"target": bid, "property": "rotation", "curve": "smooth",
                              "keyframes": keys}
    N[f"tentacle{a}"] = {"parent": f"arm{a}_b0",
                         "transform": {"position": [0, -SEG * BONES / 2 + 0.1, 0]},
                         "mesh": {"geometry": {"capsule": {"radius": 0.13, "length": SEG * BONES}},
                                  "material": "skin", "skin": {"bones": bones}}}

T["bob"] = {"target": "body", "property": "position", "keyframes": [
    {"t": 0, "value": [0, 2.3, 0], "easing": "ease_in_out_sine"},
    {"t": DUR / 2, "value": [0, 2.55, 0], "easing": "ease_in_out_sine"},
    {"t": DUR, "value": [0, 2.3, 0]}]}

scene = {
    "version": "0.1",
    "meta": {"title": "Rigged octopus",
             "description": "Procedural rigs: eight capsule tentacles, each bent by a chain of four bone nodes that sway out of phase while the body bobs. A seamless 4 s loop."},
    "canvas": {"width": 1920, "height": 1080, "fps": 30},
    "camera": {"position": [0, 2.4, 7.5], "target": [0, 1.5, 0], "fov": 40},
    "lighting": {"rig": "studio_soft", "rig_intensity": 1.1},
    "environment": {"background": {"linear_gradient": {"from": "#0b3a52", "to": "#06202f", "angle": 0}},
                    "fog": {"color": "#0a3348", "density": 0.05}, "reflections": "studio"},
    "materials": {
        "skin": {"color": "#d0583a", "roughness": 0.45, "surface": {"pattern": "noise", "color": "#a8402c", "scale": 3, "contrast": 0.6}},
        "eye": {"color": "#f4efe4", "roughness": 0.2},
        "pupil": {"color": "#101010", "roughness": 0.1},
        "sand": {"color": "#c9b48a", "roughness": 0.95},
    },
    "nodes": N,
    "timeline": {"duration": DUR, "tracks": T},
}
json.dump(scene, open(out, "w"), indent=1)
