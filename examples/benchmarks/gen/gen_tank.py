#!/usr/bin/env python3
"""Generate examples/benchmarks/tank.json: an M1A2 Abrams in the desert (procedural model)."""
import json, sys
DUR = 17.0
FIRE = 5.4           # main gun fires
DRIVE = 7.6          # starts rolling forward (-z)
SPEED = 3.2

def box(s): return {"box": {"size": s}}
def rbox(s, r=0.06): return {"rounded_box": {"size": s, "radius": r}}
def cyl(r, h, seg=16): return {"cylinder": {"radius": r, "height": h, "segments": seg}}
N = {}
def part(name, parent, g, m, pos, rot=None, shadows=True, scale=None, **kw):
    t = {"position": pos}
    if rot: t["rotation"] = rot
    if scale: t["scale"] = scale
    d = {"parent": parent, "transform": t, "mesh": {"geometry": g, "material": m, **kw}}
    if not shadows: d["mesh"]["cast_shadows"] = False
    N[name] = d
def group(name, parent, pos, rot=None):
    t = {"position": pos}
    if rot: t["rotation"] = rot
    N[name] = {"transform": t} | ({"parent": parent} if parent else {})

camo = lambda base, blot: {"color": base, "roughness": 0.75, "metalness": 0.1,
                           "surface": {"pattern": "noise", "color": blot, "scale": 0.7, "contrast": 0.95, "bump": 0.25}}
materials = {
    "camo": camo("#4c5236", "#2a2a1e"),
    "camo_dark": camo("#3c4029", "#1e1f16"),
    "steel": {"color": "#3a3c34", "roughness": 0.55, "metalness": 0.6},
    "track": {"color": "#1e1d1b", "roughness": 0.9, "surface": {"pattern": "gravel", "color": "#3a3530", "scale": 0.05, "contrast": 0.6, "bump": 0.9}},
    "rubber": {"color": "#151515", "roughness": 0.9},
    "glass": {"color": "#10181c", "roughness": 0.08, "metalness": 0.7},
    "headlight": {"color": "#ffffff", "emissive": "#fff1d8", "emissive_intensity": 6},
    "flash": {"color": "#ffd080", "emissive": "#ffb040", "emissive_intensity": 40, "unlit": True},
    "sand": {"color": "#d9955a", "roughness": 0.95, "surface": {"pattern": "noise", "color": "#b8763e", "scale": 2.5, "contrast": 0.45, "bump": 0.5}},
    "rut": {"color": "#a8683a", "roughness": 0.95},
    "rock": {"color": "#9a7458", "roughness": 0.9, "surface": {"pattern": "rock", "color": "#6a4a38", "scale": 0.3, "bump": 0.9}},
    "brush": {"color": "#7a6448", "roughness": 1},
    "crate": {"color": "#8a8478", "roughness": 0.8, "surface": {"pattern": "stucco", "color": "#6a645a", "scale": 0.4, "contrast": 0.4}},
}

# --- tank (faces -z, origin on the ground under the hull centre) ------------
T = "tank"
N[T] = {"transform": {"position": [0, 0, 0]}}
H = "hull"
group(H, T, [0, 0, 0])
part("lower_hull", H, box([2.6, 0.75, 7.2]), "camo_dark", [0, 0.95, 0])
part("glacis", H, box([3.4, 0.12, 1.6]), "camo", [0, 1.32, -3.85], rot=[-14, 0, 0])
part("nose", H, box([3.0, 0.5, 0.3]), "camo_dark", [0, 0.92, -3.75], rot=[30, 0, 0])
part("deck", H, box([3.66, 0.18, 6.6]), "camo", [0, 1.5, 0.15])
part("engine_deck", H, box([3.0, 0.12, 2.2]), "camo_dark", [0, 1.62, 2.45])
part("grilles", H, box([2.2, 0.03, 0.08]), "steel", [0, 1.69, 1.7], instances={"array": {"count": 14, "step": [0, 0, 0.12]}})
part("exhaust", H, box([2.2, 0.55, 0.12]), "steel", [0, 1.25, 3.62])
for s, nm in ((-1, "l"), (1, "r")):
    x = s * 1.66
    part(f"skirt_{nm}", H, box([0.1, 0.78, 5.2]), "camo", [s * 1.86, 1.1, -0.9])
    part(f"skirt_rear_{nm}", H, box([0.06, 0.62, 2.0]), "camo_dark", [s * 1.84, 1.05, 2.6])
    part(f"skirt_seams_{nm}", H, box([0.02, 0.74, 0.04]), "camo_dark", [s * 1.92, 1.1, -3.3], instances={"array": {"count": 7, "step": [0, 0, 0.8]}})
    part(f"track_{nm}", H, box([0.66, 0.2, 7.4]), "track", [x, 0.1, 0])
    part(f"track_top_{nm}", H, box([0.66, 0.08, 6.6]), "track", [x, 1.02, 0])
    part(f"track_front_{nm}", H, box([0.66, 0.1, 0.95]), "track", [x, 0.6, -3.72], rot=[45, 0, 0])
    part(f"track_rear_{nm}", H, box([0.66, 0.1, 0.9]), "track", [x, 0.62, 3.75], rot=[-50, 0, 0])
    part(f"wheels_{nm}", H, cyl(0.38, 0.5, 18), "rubber", [x, 0.45, 0],
         instances={"list": [{"position": [0, 0, -2.75 + 0.92 * k], "rotation": [0, 0, 90]} for k in range(7)]})
    part(f"hubs_{nm}", H, cyl(0.16, 0.54, 10), "steel", [x, 0.45, 0],
         instances={"list": [{"position": [0, 0, -2.75 + 0.92 * k], "rotation": [0, 0, 90]} for k in range(7)]})
    part(f"sprocket_{nm}", H, cyl(0.42, 0.45, 14), "steel", [x, 0.62, 3.55], rot=[0, 0, 90])
    part(f"idler_{nm}", H, cyl(0.36, 0.45, 14), "steel", [x, 0.6, -3.55], rot=[0, 0, 90])
    part(f"headlight_{nm}", H, box([0.22, 0.14, 0.06]), "headlight", [s * 1.45, 1.62, -3.45], shadows=False)
    part(f"fender_box_{nm}", H, box([0.5, 0.35, 0.9]), "camo_dark", [s * 1.5, 1.75, 2.9])
part("driver_hatch", H, cyl(0.32, 0.08, 16), "camo_dark", [0, 1.62, -2.75])
part("driver_periscopes", H, box([0.12, 0.08, 0.06]), "glass", [0, 1.68, -3.05], instances={"array": {"count": 3, "step": [0.2, 0, 0], "start": [-0.2, 0, 0]}})

# turret: traverses about y, gun elevates about x at the trunnion
TU = "turret"
group(TU, H, [0, 1.6, 0.25])
part("turret_body", TU, rbox([3.3, 0.78, 3.6], 0.05), "camo", [0, 0.45, 0.2])
part("turret_cheek_l", TU, box([1.3, 0.72, 1.6]), "camo", [-0.95, 0.42, -1.85], rot=[0, 17, 0])
part("turret_cheek_r", TU, box([1.3, 0.72, 1.6]), "camo", [0.95, 0.42, -1.85], rot=[0, -17, 0])
part("turret_roof", TU, box([3.1, 0.06, 3.4]), "camo_dark", [0, 0.86, 0.1])
part("bustle", TU, box([2.8, 0.62, 1.1]), "camo", [0, 0.48, 2.55])
part("bustle_rack", TU, box([3.2, 0.06, 1.3]), "steel", [0, 0.95, 2.6])
part("rack_posts", TU, box([0.05, 0.5, 0.05]), "steel", [-1.55, 0.7, 2.0], instances={"list": [{"position": [x, 0, z]} for x in (0, 3.1) for z in (0, 0.6, 1.2)]})
part("rack_gear", TU, rbox([2.4, 0.42, 0.9], 0.15), "camo_dark", [0, 1.18, 2.6])
part("smoke_launchers", TU, cyl(0.07, 0.3, 8), "steel", [0, 0.75, -1.25],
     instances={"list": [{"position": [s * (1.55 + 0.02 * k), 0.06 * (k % 2), -0.18 * k], "rotation": [-60, 0, s * 20]} for s in (-1, 1) for k in range(6)]})
# commander's station with the remote weapon, loader's hatch, sights, antennas
part("cupola", TU, cyl(0.45, 0.3, 18), "camo_dark", [0.75, 1.0, 0.45])
part("crows", TU, rbox([0.55, 0.42, 0.7], 0.06), "camo", [0.75, 1.38, 0.35])
part("crows_gun", TU, cyl(0.03, 1.3, 8), "steel", [0.75, 1.42, -0.55], rot=[90, 0, 0])
part("loader_hatch", TU, cyl(0.38, 0.08, 16), "camo_dark", [-0.8, 0.92, 0.5])
part("loader_mg", TU, cyl(0.025, 1.1, 8), "steel", [-0.8, 1.25, -0.3], rot=[90, 0, 0])
part("loader_shield", TU, box([0.6, 0.35, 0.05]), "camo_dark", [-0.8, 1.15, 0.1])
part("gps_sight", TU, box([0.45, 0.45, 0.45]), "camo_dark", [-0.25, 1.1, -1.05])
part("gps_glass", TU, box([0.32, 0.22, 0.04]), "glass", [-0.25, 1.12, -1.28])
part("citv", TU, cyl(0.2, 0.5, 12), "camo_dark", [-0.95, 1.15, -0.2])
part("citv_head", TU, box([0.42, 0.3, 0.36]), "camo_dark", [-0.95, 1.5, -0.2])
part("antennas", TU, cyl(0.012, 3.2, 5), "steel", [0, 2.45, 1.8], instances={"list": [{"position": [-1.3, 0, 0]}, {"position": [1.3, 0, 0]}]})
part("wind_sensor", TU, cyl(0.02, 0.6, 5), "steel", [0.2, 1.2, 1.4])
# gun
G = "gun"
group(G, TU, [0, 0.45, -2.3])
part("mantlet", G, box([1.05, 0.62, 0.7]), "camo_dark", [0, 0, 0])
part("barrel_sleeve", G, cyl(0.135, 3.0, 18), "camo_dark", [0, 0.02, -1.9], rot=[90, 0, 0])
part("barrel", G, cyl(0.1, 5.3, 18), "camo_dark", [0, 0.02, -2.9], rot=[90, 0, 0])
part("bore_evacuator", G, cyl(0.15, 0.45, 18), "camo_dark", [0, 0.02, -3.6], rot=[90, 0, 0])
part("muzzle", G, cyl(0.12, 0.2, 18), "steel", [0, 0.02, -5.5], rot=[90, 0, 0])
part("coax", G, cyl(0.03, 0.6, 8), "steel", [0.38, 0.08, -0.55], rot=[90, 0, 0])
part("muzzle_flash", G, {"sphere": {"radius": 0.6, "segments": 14}}, "flash", [0, 0.02, -6.1], shadows=False, scale=[0.001, 0.001, 0.001])
N["muzzle_smoke"] = {"parent": G, "transform": {"position": [0, 0.02, -6.0]}, "particles": {"preset": "smoke", "count": 240, "lifetime": 3.2, "speed": 4, "size": 0.8, "grow": 6,
                     "direction": [0, 0.15, -1], "spread": 35, "drag": 1.4, "emitter": "point", "trail": True, "colors": ["#c8b8a0", "#a89880", "#e0d0b8"]}}
N["blast_dust"] = {"parent": T, "transform": {"position": [0, 0.3, -5]}, "particles": {"preset": "spray", "count": 300, "lifetime": 2.6, "speed": 7, "size": 0.6, "grow": 6,
                   "emitter": {"box": {"size": [6, 0.4, 4]}}, "direction": [0, 0.5, -0.3], "spread": 70, "drag": 1.6, "gravity": [0, -1, 0], "trail": True, "colors": ["#d8a878", "#c89060", "#e8c098"]}}
N["track_dust"] = {"parent": T, "transform": {"position": [0, 0.3, 3.8]}, "particles": {"preset": "spray", "count": 500, "lifetime": 2.4, "speed": 1.5, "size": 0.5, "grow": 5,
                   "emitter": {"box": {"size": [3.6, 0.3, 0.6]}}, "direction": [0, 0.6, 1], "spread": 50, "drag": 1.0, "gravity": [0, 0.2, 0], "trail": True, "colors": ["#d8a878", "#c89868"]}}

# --- desert ----------------------------------------------------------------------
N["dunes"] = {"transform": {"position": [0, -0.4, -40]}, "mesh": {"geometry": {"terrain": {"size": [600, 600], "resolution": 220, "height": 4, "scale": 60,
              "flat": {"center": [0, 40], "radius": 40, "falloff": 60}, "seed": 4}}, "material": "sand", "cast_shadows": False}}
N["far_dunes"] = {"transform": {"position": [0, -2, -420]}, "mesh": {"geometry": {"terrain": {"size": [1600, 500], "resolution": 200, "height": 28, "scale": 120,
                  "flat": {"center": [0, 240], "radius": 200, "falloff": 120}, "seed": 8}}, "material": "sand", "cast_shadows": False}}
N["rocks"] = {"parent": "dunes", "mesh": {"geometry": {"icosahedron": {"radius": 1}}, "material": "rock",
              "instances": {"on_terrain": {"terrain": "dunes", "count": 500, "area": [160, 200], "scale": [0.08, 0.5], "squash": 0.5, "tilt": 30, "sink": 0.1, "clump": 0.6,
                            "exclude": [{"center": [0, 40], "radius": 9}], "colors": ["#ffffff", "#c8b0a0"]}}}}
N["brush"] = {"parent": "dunes", "mesh": {"geometry": {"cone": {"radius": 0.03, "height": 1, "segments": 5}}, "material": "brush",
              "instances": {"on_terrain": {"terrain": "dunes", "count": 5000, "area": [160, 200], "scale": [0.3, 0.8], "squash": 0.4, "tilt": 55, "clump": 0.95,
                            "exclude": [{"center": [0, 40], "radius": 9}], "colors": ["#ffffff", "#c8a880"]}}}}
# old tread ruts in the sand and a few supply crates
N["ruts"] = {"transform": {"position": [0, -0.37, -30]}, "mesh": {"geometry": box([0.62, 0.02, 80]), "material": "rut", "cast_shadows": False,
             "instances": {"list": [{"position": [-1.66, 0, 0]}, {"position": [1.66, 0, 0]}, {"position": [6.5, 0, 10], "rotation": [0, 12, 0]}, {"position": [9.8, 0, 10], "rotation": [0, 12, 0]}]}}}
N["crates"] = {"transform": {"position": [-26, 0.4, -18]}, "mesh": {"geometry": box([2.4, 1.2, 1.4]), "material": "crate",
               "instances": {"list": [{"position": [0, 0, 0]}, {"position": [2.6, 0, 0.3], "rotation": [0, 8, 0]}, {"position": [1.3, 1.2, 0.1], "rotation": [0, -5, 0]},
                                      {"position": [44, 0, -30], "rotation": [0, 30, 0]}, {"position": [46.5, 0, -29], "rotation": [0, 25, 0]}]}}}

def kf(t, v, e=None):
    d = {"t": t, "value": v}
    if e: d["easing"] = e
    return d
tracks = {
    "flash": {"target": "muzzle_flash", "property": "scale", "keyframes": [kf(0, [0.001] * 3), kf(FIRE, [0.001] * 3, "ease_out_quad"), kf(FIRE + 0.04, [1.1, 1.1, 2.0], "ease_in_quad"), kf(FIRE + 0.16, [0.001] * 3)]},
    "recoil": {"target": "gun", "property": "position", "keyframes": [kf(0, [0, 0.45, -2.3]), kf(FIRE, [0, 0.45, -2.3], "ease_out_cubic"), kf(FIRE + 0.08, [0, 0.45, -1.7], "ease_in_out_sine"), kf(FIRE + 0.7, [0, 0.45, -2.3])]},
    "rock": {"target": "hull", "property": "rotation", "keyframes": [kf(0, [0, 0, 0]), kf(FIRE, [0, 0, 0], "ease_out_quad"), kf(FIRE + 0.12, [-2.2, 0, 0], "ease_in_out_sine"), kf(FIRE + 0.9, [0, 0, 0])]},
    "smoke_on": {"target": "muzzle_smoke", "property": "opacity", "keyframes": [kf(0, 0), kf(FIRE, 0, "ease_out_quad"), kf(FIRE + 0.1, 1), kf(FIRE + 0.6, 1, "ease_in_quad"), kf(FIRE + 3.4, 0)]},
    "dust_on": {"target": "blast_dust", "property": "opacity", "keyframes": [kf(0, 0), kf(FIRE, 0, "ease_out_quad"), kf(FIRE + 0.15, 0.6), kf(FIRE + 0.5, 0.6, "ease_in_quad"), kf(FIRE + 3.0, 0)]},
    "tracks_on": {"target": "track_dust", "property": "opacity", "keyframes": [kf(0, 0), kf(DRIVE, 0, "ease_in_out_sine"), kf(DRIVE + 1.2, 0.8)]},
    "drive": {"target": T, "property": "position", "keyframes": [kf(0, [0, 0, 0]), kf(DRIVE, [0, 0, 0], "ease_in_quad"), kf(DRIVE + 2, [0, 0, -SPEED]), kf(DUR, [0, 0, -SPEED * (DUR - DRIVE - 1)], None)]},
    "traverse": {"target": TU, "property": "rotation", "keyframes": [kf(0, [0, 0, 0]), kf(1.0, [0, 0, 0], "ease_in_out_sine"), kf(4.6, [0, 0, 0]), kf(11.6, [0, 0, 0], "ease_in_out_sine"), kf(13.4, [0, -28, 0], "ease_in_out_sine"), kf(15.0, [0, 0, 0])]},
    "elevate": {"target": G, "property": "rotation", "keyframes": [kf(0, [0, 0, 0]), kf(2.5, [0, 0, 0], "ease_in_out_sine"), kf(4.6, [4, 0, 0]), kf(FIRE + 1, [4, 0, 0], "ease_in_out_sine"), kf(FIRE + 2.5, [0, 0, 0])]},
}
tracks["drive"]["keyframes"][2]["easing"] = "linear"

lights = {
    "sky": {"ambient": {"color": "#c8d4ec", "intensity": 0.55}},
    "sun": {"directional": {"color": "#fff0d8", "intensity": 3.0, "direction": [0.55, -0.62, 0.55], "cast_shadows": True}},
    "head_l": {"spot": {"color": "#fff1d8", "intensity": 30, "position": [-1.45, 1.62, -3.6], "target": [-2, 0, -20], "angle": 26, "penumbra": 0.6, "parent": T}},
    "head_r": {"spot": {"color": "#fff1d8", "intensity": 30, "position": [1.45, 1.62, -3.6], "target": [2, 0, -20], "angle": 26, "penumbra": 0.6, "parent": T}},
}
shots = [
    {"name": "turntable", "duration": 5, "camera": {"position": [-9, 3.4, -10], "target": [0, 1.5, 0], "fov": 40},
     "move": {"preset": "orbit", "duration": 8, "easing": "linear"}},
    {"name": "fire", "duration": 3, "camera": {"position": [-11, 2.0, -14], "target": [0, 1.8, -2], "fov": 42},
     "to": {"position": [-10, 2.2, -13]}},
    {"name": "rolling", "duration": 1, "follow": T, "camera": {"position": [15, 2.6, -2], "target": [0, 1.3, 0], "fov": 38},
     "to": {"position": [15, 2.6, -1]}},
    {"name": "turret close-up", "duration": 3, "follow": T, "camera": {"position": [-4.6, 4.6, -5.2], "target": [0, 2.2, 0.4], "fov": 42},
     "to": {"position": [-3.6, 4.1, -3.8], "target": [0, 2.2, 0.8]}},
    {"name": "head-on", "duration": 3, "follow": T, "camera": {"position": [0.8, 1.5, -15], "target": [0, 1.7, 0], "fov": 36},
     "to": {"position": [0.6, 1.3, -12]}},
    {"name": "hero", "duration": 2, "follow": T, "camera": {"position": [6.5, 1.0, -7.5], "target": [0, 1.7, 0], "fov": 44},
     "to": {"position": [5.8, 1.1, -6.8]}},
]
assert abs(sum(s["duration"] for s in shots) - DUR) < 1e-6

scene = {
    "version": "0.1",
    "meta": {"title": "Benchmark: Abrams tank (@vib3coded, Claude Opus 5.6 Three.js artifact)",
             "description": "Recreation of x.com/vib3coded/status/2125313222488252689: a procedural M1A2 Abrams in the desert. Turntable orbit, the main gun firing (flash, recoil, smoke and blast dust), rolling out with a dust trail, and close-ups (17 s at 30 fps)."},
    "seed": 3,
    "canvas": {"width": 1920, "height": 1080, "fps": 30},
    "camera": {"fov": 40, "near": 0.1, "far": 2000},
    "shots": shots,
    "lighting": {"rig": None, "lights": lights, "shadows": {"softness": 1.5, "strength": 0.7}},
    "environment": {"background": {"sky": {"zenith": "#7fa6d8", "horizon": "#f0dcc0", "sun": {"azimuth": -140, "elevation": 38}, "clouds": None, "haze": 0.6}},
                    "fog": {"density": 0.0025}, "reflections": "sunset"},
    "post": {"bloom": 0.4, "vignette": 0.25, "grain": 0.03, "tone_mapping": "agx", "msaa": 4,
             "grade": {"contrast": 1.08, "saturation": 1.12, "temperature": 0.1, "highlights": "#fff0d8", "split": 0.15}},
    "materials": materials,
    "nodes": N,
    "timeline": {"duration": DUR, "loop": "once", "tracks": tracks},
    "exports": {"x": {"preset": "x_16x9", "fps": 30, "duration": DUR, "seamless_loop": False},
                "poster": {"preset": "x_image", "frame_time": 10.5}},
}
json.dump(scene, open(sys.argv[1], "w"), indent=1)
