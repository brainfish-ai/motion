"""Writes examples/physics-demolition.json: rigid-body physics. A heavy ball
rolls into a pyramid of crates, and a wall shatters when a second ball hits
it. Usage: python3 gen_demolition.py [out.json]"""
import json, sys

out = sys.argv[1] if len(sys.argv) > 1 else "examples/physics-demolition.json"
N = {}
N["floor"] = {"transform": {"rotation": [-90, 0, 0]},
              "mesh": {"geometry": {"plane": {"size": [60, 60]}}, "material": "concrete"}}
# A pyramid of crates: 5 at the bottom, 1 on top.
k = 0
for row in range(5):
    for i in range(5 - row):
        x = (i - (4 - row) / 2) * 0.82
        N[f"crate{k}"] = {"transform": {"position": [x - 1.5, 0.4 + row * 0.8, 0]},
                          "mesh": {"geometry": {"rounded_box": {"size": [0.8, 0.8, 0.8], "radius": 0.04}},
                                   "material": "wood"},
                          "body": {"shape": {"box": {"size": [0.8, 0.8, 0.8]}}, "mass": 1, "friction": 0.7}}
        k += 1
N["ball"] = {"transform": {"position": [-9, 0.7, 0]},
             "mesh": {"geometry": {"sphere": {"radius": 0.7}}, "material": "steel"},
             "body": {"mass": 80, "velocity": [13, 0, 0], "start": 0.8, "bounce": 0.1, "friction": 0.3}}
N["wall"] = {"transform": {"position": [3.5, 1.25, -1.5]},
             "mesh": {"geometry": {"box": {"size": [3, 2.5, 0.35]}}, "material": "brick"},
             "shatter": {"start": 2.6, "pieces": [6, 5, 1], "speed": 4, "from": [0, 0.2, -0.6]}}
N["ball2"] = {"transform": {"position": [3.5, 1.4, -9]},
              "mesh": {"geometry": {"sphere": {"radius": 0.5}}, "material": "steel"},
              "body": {"mass": 20, "velocity": [0, 1.2, 14], "start": 2.05, "shape": {"sphere": {"radius": 0.5}}}}

scene = {
    "version": "0.1",
    "meta": {"title": "Demolition",
             "description": "Rigid-body physics: a steel ball bowls over a pyramid of crates, then a second ball smashes a brick wall into chunks (shatter). Simulated once on load, so every frame scrubs."},
    "canvas": {"width": 1920, "height": 1080, "fps": 30},
    "camera": {"position": [1, 3.2, 10], "target": [0.5, 1, -0.5], "fov": 40},
    "lighting": {"rig": "studio_soft", "rig_intensity": 1.0,
                 "shadows": {"softness": 1.5, "strength": 0.8}},
    "environment": {"background": {"linear_gradient": {"from": "#cfd8e3", "to": "#8d9db0", "angle": 0}},
                    "fog": {"color": "#b8c4d2", "density": 0.03}, "reflections": "studio"},
    "materials": {
        "concrete": {"color": "#9a9a96", "roughness": 0.9},
        "wood": {"color": "#b5814a", "roughness": 0.7, "surface": {"pattern": "noise", "color": "#8a5d33", "scale": 6, "contrast": 0.5}},
        "steel": {"preset": "chrome"} ,
        "brick": {"color": "#a5523a", "roughness": 0.85},
    },
    "nodes": N,
    "timeline": {"duration": 6, "loop": "once"},
}
json.dump(scene, open(out, "w"), indent=1)
