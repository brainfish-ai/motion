"""Writes examples/physics-flood.json: simulated water. A reservoir at the top
of a street gives way; the wave runs between the buildings, lifts the crates
and barrels and carries them off. Usage: python3 gen_flood.py [out.json]"""
import json, random, sys

out = sys.argv[1] if len(sys.argv) > 1 else "examples/physics-flood.json"
rnd = random.Random(7)
N = {}
N["ground"] = {"transform": {"rotation": [-90, 0, 0]},
               "mesh": {"geometry": {"plane": {"size": [80, 80]}}, "material": "tarmac"}}
# Buildings both sides of a 7 m street running along x.
k = 0
for side in (-1, 1):
    x = -31.0
    while x < 18:
        w = rnd.uniform(3.0, 5.0)
        h = rnd.uniform(3.5, 8.0)
        d = rnd.uniform(4.0, 6.0)
        N[f"bldg{k}"] = {"transform": {"position": [x + w / 2, h / 2, side * (3.5 + d / 2)],
                                       "scale": [round(w - 0.3, 3), round(h, 3), round(d, 3)]},
                         "mesh": {"geometry": {"box": {"size": [1, 1, 1]}},
                                  "material": rnd.choice(["plaster", "brick", "stone"])},
                         "body": {"type": "static"}}
        k += 1
        x += w
# The dam: a concrete wall holding the reservoir until it bursts.
N["dam"] = {"transform": {"position": [-12.3, 2.3, 0]},
            "mesh": {"geometry": {"box": {"size": [0.5, 4.6, 7]}}, "material": "concrete"},
            "shatter": {"start": 0.6, "pieces": [1, 4, 6], "speed": 3, "from": [-0.4, -0.6, 0]}}
# Things in the street that float off.
spots = [(-3.0, -1.6)]  # the van's
for i in range(12):
    while True:
        x, z = rnd.uniform(-9, 9), rnd.uniform(-2.6, 2.6)
        if all((x - a) ** 2 + (z - b) ** 2 > 1.6 ** 2 for a, b in spots) and abs(z - (-1.6)) + abs(x + 3) > 3:
            break
    spots.append((x, z))
    if i % 3 == 0:
        N[f"barrel{i}"] = {"transform": {"position": [x, 0.45, z]},
                           "mesh": {"geometry": {"cylinder": {"radius": 0.3, "height": 0.9}}, "material": "barrel"},
                           "body": {"buoyancy": 1.5}}
    else:
        s = rnd.uniform(0.6, 0.9)
        N[f"crate{i}"] = {"transform": {"position": [x, s / 2, z], "rotation": [0, rnd.uniform(0, 90), 0],
                                        "scale": [round(s, 3)] * 3},
                          "mesh": {"geometry": {"rounded_box": {"size": [1, 1, 1], "radius": 0.04}}, "material": "wood"},
                          "body": {"shape": {"box": {"size": [1, 1, 1]}}, "buoyancy": 1.2}}
N["van"] = {"transform": {"position": [-3, 0.9, -1.6], "rotation": [0, 8, 0]},
            "mesh": {"geometry": {"rounded_box": {"size": [4.2, 1.8, 1.9], "radius": 0.15}}, "material": "van"},
            "body": {"shape": {"box": {"size": [4.2, 1.8, 1.9]}}, "mass": 6, "buoyancy": 0.7}}
N["water"] = {"transform": {"position": [-6, 0, 0]},
              "flood": {"size": [50, 7.4], "cells": 150, "material": "flood",
                        "fill": [{"from": [-25, -3.7], "to": [-6.6, 3.7], "height": 4.2}]}}

scene = {
    "version": "0.1",
    "meta": {"title": "Flash flood",
             "description": "Simulated water: a reservoir bursts through its wall and the wave runs down a street, lifting crates, barrels and a van and carrying them along. Water and bodies are simulated together once on load, so every frame scrubs."},
    "canvas": {"width": 1920, "height": 1080, "fps": 30},
    "camera": {"position": [11, 1.8, 1.2], "target": [-12, 1.6, -0.3], "fov": 44},
    "shots": [
        {"duration": 3.0, "camera": {"position": [11, 1.8, 1.2], "target": [-12, 1.6, -0.3], "fov": 44},
         "to": {"position": [12, 2.6, 1.0], "target": [-8, 0.8, -0.2], "fov": 46}, "easing": "ease_in_out_sine"},
        {"duration": 6.0, "camera": {"position": [12, 2.6, 1.0], "target": [-8, 0.8, -0.2], "fov": 46},
         "to": {"position": [15, 9, 0.3], "target": [2, 0, 0], "fov": 50}, "easing": "ease_in_out_sine"}
    ],
    "lighting": {"rig": "three_point", "rig_intensity": 1.0,
                 "lights": {"sun": {"directional": {"direction": [0.5, -0.8, 0.35], "color": "#ffe2c0", "intensity": 2.2, "cast_shadows": True}}},
                 "shadows": {"softness": 1.2, "strength": 0.75}},
    "environment": {"background": {"linear_gradient": {"from": "#b7c3cf", "to": "#5d6a7a", "angle": 0}},
                    "fog": {"color": "#a9b4c0", "density": 0.025}, "reflections": "studio"},
    "materials": {
        "tarmac": {"color": "#3d3d40", "roughness": 0.85},
        "concrete": {"color": "#a7a39a", "roughness": 0.9},
        "plaster": {"color": "#d9c7a8", "roughness": 0.9},
        "brick": {"color": "#9c4f38", "roughness": 0.85},
        "stone": {"color": "#8e8a82", "roughness": 0.9},
        "wood": {"color": "#b5814a", "roughness": 0.7},
        "barrel": {"color": "#c23b22", "roughness": 0.5, "metalness": 0.3},
        "van": {"color": "#e8e4dc", "roughness": 0.35, "metalness": 0.2},
        "flood": {"color": "#5a4a32", "roughness": 0.12,
                  "water": {"waves": 0.5, "scale": 2.5, "speed": 2, "reflect": 0.45}},
    },
    "nodes": N,
    "timeline": {"duration": 9, "loop": "once"},
}
json.dump(scene, open(out, "w"), indent=1)
