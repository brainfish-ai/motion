#!/usr/bin/env python3
"""Generate examples/benchmarks/snowplow.json (checkpoint 2)."""
import json, sys
SPEED = 9.0          # truck m/s along -z
DUR = 18.0
Z0 = 0.0             # truck centre at t=0
BLADE = -5.4         # blade z relative to truck centre
LANE = 2.0           # truck lane x (right lane)
END = -400.0

def box(s): return {"box": {"size": s}}
def rbox(s, r=0.12): return {"rounded_box": {"size": s, "radius": r}}
def cyl(r, h, seg=16): return {"cylinder": {"radius": r, "height": h, "segments": seg}}
def mesh(g, m, shadows=True, **kw):
    d = {"mesh": {"geometry": g, "material": m, **kw}}
    if not shadows: d["mesh"]["cast_shadows"] = False
    return d
def node(parent=None, pos=None, rot=None, scale=None, **body):
    d = {}
    if parent: d["parent"] = parent
    t = {}
    if pos: t["position"] = pos
    if rot: t["rotation"] = rot
    if scale: t["scale"] = scale
    if t: d["transform"] = t
    d.update(body)
    return d

materials = {
    "asphalt": {"color": "#0a0c0f", "roughness": 0.25, "water": {"waves": 0.12, "scale": 0.7, "speed": 0.0, "reflect": 0.85}},
    "snow": {"color": "#c4ccd8", "roughness": 0.85, "surface": {"pattern": "noise", "color": "#9aa4b4", "scale": 1.5, "contrast": 0.4, "bump": 0.5}},
    "fresh": {"color": "#d6dce6", "roughness": 0.8, "surface": {"pattern": "noise", "color": "#b0b8c6", "scale": 0.6, "contrast": 0.35, "bump": 0.6}},
    "slush": {"color": "#6a6258", "roughness": 0.6, "surface": {"pattern": "gravel", "color": "#a59a8c", "scale": 0.15, "contrast": 0.5, "bump": 0.6}},
    "paint_line": {"color": "#d8d8d0", "roughness": 0.5},
    "orange": {"color": "#ff6a0a", "roughness": 0.45, "metalness": 0.2},
    "hopper": {"color": "#ffb000", "roughness": 0.5, "metalness": 0.15},
    "chassis": {"color": "#7a1410", "roughness": 0.55, "metalness": 0.3},
    "dark": {"color": "#121417", "roughness": 0.6},
    "glass": {"color": "#05080c", "roughness": 0.08, "metalness": 0.6},
    "tyre": {"color": "#0c0c0c", "roughness": 0.9},
    "blade": {"color": "#f2c230", "roughness": 0.5, "metalness": 0.2},
    "white": {"color": "#e8e8e8", "roughness": 0.5},
    "red": {"color": "#c8141a", "roughness": 0.5},
    "headlight": {"color": "#ffffff", "emissive": "#fff4dc", "emissive_intensity": 9},
    "taillight": {"color": "#ff2010", "emissive": "#ff1a08", "emissive_intensity": 7},
    "beacon": {"color": "#ffa000", "emissive": "#ff9000", "emissive_intensity": 10},
    "spreader_glow": {"color": "#ffb040", "emissive": "#ff9a30", "emissive_intensity": 5},
    "lamp": {"color": "#fff0d0", "emissive": "#ffd9a0", "emissive_intensity": 12},
    "metal": {"color": "#8a9096", "roughness": 0.45, "metalness": 0.8},
    "pine": {"color": "#0b1a12", "roughness": 0.9},
    "pine_snow": {"color": "#aab4c2", "roughness": 0.85},
    "sign": {"color": "#e8e8e8", "roughness": 0.5, "emissive": "#ffffff", "emissive_intensity": 0.25},
    "sign_red": {"color": "#d01818", "roughness": 0.5, "emissive": "#ff2020", "emissive_intensity": 0.4},
}

N = {}
# --- road ----------------------------------------------------------------
L = 440.0
N["road"] = node(pos=[0, 0, -180], rot=[-90, 0, 0], **mesh({"plane": {"size": [9.0, L]}}, "asphalt", shadows=False))
for side in (-1, 1):
    N[f"shoulder_{'l' if side < 0 else 'r'}"] = node(pos=[side * 5.6, 0.03, -180], **mesh(box([2.2, 0.06, L]), "slush", shadows=False))
    N[f"edge_{'l' if side < 0 else 'r'}"] = node(pos=[side * 4.35, 0.012, -180], **mesh(box([0.15, 0.02, L]), "paint_line", shadows=False))
N["centre_dashes"] = node(pos=[0, 0.012, 20], **mesh(box([0.15, 0.02, 3.0]), "paint_line", shadows=False,
                          instances={"array": {"count": 50, "step": [0, 0, -9]}}))
# unplowed lane ahead of the truck, windrow behind it on the right shoulder
z_front0 = Z0 + BLADE
z_front1 = z_front0 - SPEED * DUR
def strip(z_a, z_b):  # centre, length between two z
    return (z_a + z_b) / 2, abs(z_a - z_b)
c0, l0 = strip(z_front0, END)
c1, l1 = strip(z_front1, END)
N["fresh_snow"] = node(pos=[LANE, 0.04, c0], scale=[1, 1, l0], **mesh(box([4.2, 0.08, 1.0]), "fresh", shadows=False))
w0c, w0l = strip(60.0, z_front0)
w1c, w1l = strip(60.0, z_front1)
N["windrow"] = node(pos=[4.9, 0.12, w0c], scale=[1, 1, w0l], **mesh(rbox([1.2, 0.35, 1.0], 0.15), "fresh", shadows=False))

# --- snowy banks, forest, guardrail, lamps --------------------------------
for side, name in ((-1, "bank_l"), (1, "bank_r")):
    N[name] = node(pos=[side * 62, -0.3, -180], **mesh({"terrain": {"size": [100, L], "resolution": 160, "height": 4.5, "scale": 28, "seed": 5 if side < 0 else 9}}, "snow", shadows=False))
    N[f"{name}_pines"] = node(parent=name, **mesh({"cone": {"radius": 1.6, "height": 7.0, "segments": 7}}, "pine",
        instances={"on_terrain": {"terrain": name, "count": 1100, "area": [84, L], "scale": [0.7, 1.6], "squash": 0.3, "clump": 0.55,
                   "max_slope": 40, "sink": -3.2, "colors": ["#ffffff", "#c8d0c8", "#8aa090"], "seed": 21 if side < 0 else 33}}))
    N[f"{name}_caps"] = node(parent=name, **mesh({"cone": {"radius": 0.9, "height": 3.2, "segments": 7}}, "pine_snow",
        instances={"on_terrain": {"terrain": name, "count": 1100, "area": [84, L], "scale": [0.7, 1.6], "squash": 0.3, "clump": 0.55,
                   "max_slope": 40, "sink": -6.4, "colors": ["#ffffff", "#d0d8e0"], "seed": 21 if side < 0 else 33}}))
# guardrail on the left (median side) and right
for side, nm in ((-1, "rail_l"), (1, "rail_r")):
    x = side * 7.0
    N[nm] = node(pos=[x, 0.75, -180], **mesh(box([0.08, 0.32, L]), "metal"))
    N[nm + "_posts"] = node(pos=[x + side * 0.12, 0.45, 40], **mesh(box([0.12, 0.9, 0.12]), "metal", instances={"array": {"count": 110, "step": [0, 0, -4]}}))
# streetlights on the left, every 36 m
N["lamp_poles"] = node(pos=[-7.8, 4.5, 20], **mesh(cyl(0.1, 9, 6), "metal", instances={"array": {"count": 12, "step": [0, 0, -36]}}))
N["lamp_arms"] = node(pos=[-6.4, 8.9, 20], **mesh(box([2.8, 0.1, 0.1]), "metal", instances={"array": {"count": 12, "step": [0, 0, -36]}}))
N["lamp_heads"] = node(pos=[-5.0, 8.8, 20], **mesh(box([0.7, 0.12, 0.35]), "lamp", shadows=False, instances={"array": {"count": 12, "step": [0, 0, -36]}}))
# warning sign (shot E)
N["sign_post"] = node(pos=[5.9, 1.1, -98], **mesh(cyl(0.05, 2.2, 6), "metal"))
N["sign"] = node(pos=[5.9, 2.4, -98], rot=[0, 0, 0], **mesh({"cylinder": {"radius": 0.55, "height": 0.04, "segments": 3}}, "sign_red"))
N["sign"]["transform"]["rotation"] = [90, 0, 0]
N["sign_face"] = node(pos=[5.9, 2.4, -97.97], rot=[90, 0, 0], **mesh({"cylinder": {"radius": 0.42, "height": 0.04, "segments": 3}}, "sign"))

# --- the truck (faces -z) --------------------------------------------------
T = "truck"
N[T] = node(follow={"path": "road", "speed": SPEED, "orient": True, "end": "hold"})
def part(name, g, m, pos, rot=None, shadows=True, **kw):
    N[name] = node(parent=T, pos=pos, rot=rot, **mesh(g, m, shadows=shadows, **kw))
part("chassis", box([2.3, 0.45, 8.6]), "chassis", [0, 0.95, -0.2])
part("cab", rbox([2.5, 2.1, 2.3], 0.18), "orange", [0, 2.2, -3.05])
part("cab_roof", rbox([2.4, 0.3, 2.0], 0.1), "orange", [0, 3.35, -3.0])
part("windshield", box([2.2, 0.85, 0.06]), "glass", [0, 2.65, -4.21])
part("side_win_l", box([0.06, 0.7, 1.1]), "glass", [-1.26, 2.6, -3.3])
part("side_win_r", box([0.06, 0.7, 1.1]), "glass", [1.26, 2.6, -3.3])
part("grille", box([1.7, 0.7, 0.06]), "dark", [0, 1.65, -4.21])
part("bumper", box([2.5, 0.3, 0.25]), "dark", [0, 1.05, -4.3])
part("headlights", box([0.4, 0.18, 0.05]), "headlight", [0, 1.42, -4.25], shadows=False,
     instances={"list": [{"position": [-0.95, 0, 0]}, {"position": [0.95, 0, 0]}]})
part("roof_lamps", box([0.25, 0.12, 0.05]), "headlight", [0, 3.35, -4.03], shadows=False,
     instances={"list": [{"position": [-0.5, 0, 0]}, {"position": [0.5, 0, 0]}]})
part("beacons", {"sphere": {"radius": 0.17, "segments": 10}}, "beacon", [0, 3.6, -2.4], shadows=False,
     instances={"list": [{"position": [-0.9, 0, 0]}, {"position": [0.9, 0, 0]}]})
part("blade", box([3.3, 1.05, 0.18]), "blade", [0, 0.62, BLADE], rot=[0, -18, 0])
part("blade_edge", box([3.3, 0.12, 0.25]), "dark", [0, 0.1, BLADE - 0.05], rot=[0, -18, 0])
part("blade_arms", box([0.15, 0.15, 1.1]), "dark", [0, 0.8, -4.8], instances={"list": [{"position": [-0.7, 0, 0]}, {"position": [0.7, 0, 0]}]})
# hopper: lower body + flared upper bin + rim
part("hopper_low", box([2.3, 1.0, 4.8]), "hopper", [0, 1.75, 1.35])
part("hopper_bin", box([2.6, 1.0, 4.9]), "hopper", [0, 2.75, 1.35])
part("hopper_rim", box([2.7, 0.08, 5.0]), "hopper", [0, 3.27, 1.35])
part("hopper_slats", box([2.5, 0.06, 0.12]), "dark", [0, 3.3, -0.9], instances={"array": {"count": 10, "step": [0, 0, 0.5]}})
# rear chevrons: white plate, red slanted stripes
part("rear_plate", box([2.5, 1.0, 0.04]), "white", [0, 2.75, 3.82])
part("chevrons", box([0.18, 0.8, 0.03]), "red", [0, 2.75, 3.85],
     instances={"list": [{"position": [-1.05 + 0.42 * k, 0, 0], "rotation": [0, 0, 40 if k < 3 else -40]} for k in range(6)]})
part("taillights", box([0.32, 0.2, 0.05]), "taillight", [0, 1.05, 4.12], shadows=False,
     instances={"list": [{"position": [-1.0, 0, 0]}, {"position": [1.0, 0, 0]}]})
part("rear_bar", box([2.4, 0.25, 0.2]), "dark", [0, 0.85, 4.05])
part("spreader", cyl(0.35, 0.18, 16), "dark", [0, 0.6, 4.4])
part("spreader_lamp", {"sphere": {"radius": 0.12, "segments": 8}}, "spreader_glow", [0, 0.85, 4.45], shadows=False)
wheels = [{"position": [s * 1.2, 0, z], "rotation": [0, 0, 90]} for s in (-1, 1) for z in (-3.0, 0.9, 2.5)]
part("wheels", cyl(0.56, 0.5, 18), "tyre", [0, 0.56, 0], instances={"list": wheels})
# salt spray thrown back and sideways from the spinner, and snow off the blade
N["salt"] = node(parent=T, pos=[0, 0.5, 4.5], particles={"preset": "spray", "count": 700, "lifetime": 0.9, "speed": 5, "size": 0.05,
                 "direction": [0, -0.2, 1], "spread": 70, "drag": 1.5, "gravity": [0, -6, 0], "colors": ["#ffd8a0", "#fff2dc", "#ff9a40"], "glow": 2.5, "trail": True, "emitter": "point"})
N["plow_spray"] = node(parent=T, pos=[2.1, 0.5, BLADE + 0.3], particles={"preset": "spray", "count": 700, "lifetime": 1.1, "speed": 4.5, "size": 0.12,
                 "direction": [1, 0.7, 0.2], "spread": 30, "drag": 1.2, "gravity": [0, -7, 0], "grow": 0.35, "colors": ["#e8eef8", "#c8d0dc"], "trail": True, "emitter": "point"})
# falling snow around the truck, left behind in the world as it drives
N["snowfall"] = node(parent=T, pos=[0, 14, -8], particles={"preset": "snow", "count": 9000, "lifetime": 2.4, "speed": 0.6, "size": 0.03, "stretch": 0.03,
                 "gravity": [0.8, -7, 0], "drag": 1.0, "emitter": {"box": {"size": [46, 4, 70]}}, "trail": True, "colors": ["#ffffff", "#dfe8f4"]})

# --- lights ---------------------------------------------------------------
lights = {
    "night": {"ambient": {"color": "#33405a", "intensity": 0.35}},
    "moon": {"directional": {"color": "#8fa4cc", "intensity": 0.25, "direction": [0.3, -0.8, 0.5], "cast_shadows": True}},
}
# lights riding on the truck: two headlight spots, the amber beacons, the spinner glow
lights["head_l"] = {"spot": {"color": "#fff1d8", "intensity": 90, "position": [-0.95, 1.42, -4.4], "target": [-1.6, 0, -26], "angle": 24, "penumbra": 0.5, "parent": T}}
lights["head_r"] = {"spot": {"color": "#fff1d8", "intensity": 90, "position": [0.95, 1.42, -4.4], "target": [1.8, 0, -26], "angle": 24, "penumbra": 0.5, "parent": T}}
lights["beacon"] = {"point": {"color": "#ff9a20", "intensity": 14, "position": [0, 3.9, -2.4], "range": 16, "parent": T}}
lights["spinner"] = {"point": {"color": "#ffb060", "intensity": 6, "position": [0, 0.9, 4.8], "range": 8, "parent": T}}
# lamps near where the shots are (truck centre z = -SPEED*t)
for k, i in enumerate([0, 1, 2]):
    z = 20 - 36 * i
    lights[f"lamp{k}"] = {"point": {"color": "#ffcf94", "intensity": 55, "position": [-5.0, 8.4, z], "range": 26}}

# --- shots ----------------------------------------------------------------
def at(t): return Z0 - SPEED * t
shots = [
    {"name": "rear three-quarter", "duration": 2.0, "follow": T, "camera": {"position": [-5.5, 6.5, 13], "target": [0.5, 1.2, -6], "fov": 46},
     "to": {"position": [-4.5, 6.0, 11.5]}},
    {"name": "front three-quarter", "duration": 2.0, "follow": T, "camera": {"position": [-4.2, 1.6, -12], "target": [0.3, 1.8, 0], "fov": 42},
     "to": {"position": [-4.6, 1.4, -10]}},
    {"name": "wide over the rail", "duration": 4.0, "follow": T, "easing": "linear", "camera": {"position": [-11, 16, -30 - 18], "target": [0, 1, -2], "fov": 30},
     "to": {"position": [-11, 16, -30 + 18]}},
    {"name": "low past the sign", "duration": 3.5, "follow": T, "camera": {"position": [3.9, 1.0, 9.5], "target": [-0.8, 1.6, -2], "fov": 50},
     "to": {"position": [4.4, 1.2, 8.0]}},
    {"name": "high rear close", "duration": 3.5, "follow": T, "camera": {"position": [-2.5, 7.5, 10.5], "target": [0.5, 0.5, -1], "fov": 48},
     "to": {"position": [-1.5, 8.0, 12.5]}},
    {"name": "driving away", "duration": 3.0, "follow": T, "easing": "linear", "camera": {"position": [0.5, 1.4, 12], "target": [0, 1.6, -4], "fov": 40},
     "to": {"position": [0.5, 1.6, 12 + SPEED * 3.0], "target": [0, 1.4, -4]}},
]
assert abs(sum(s["duration"] for s in shots) - DUR) < 1e-6

tracks = [
    {"target": "fresh_snow", "property": "position", "keyframes": [{"t": 0, "value": [LANE, 0.04, c0]}, {"t": DUR, "value": [LANE, 0.04, c1], "easing": "linear"}]},
    {"target": "fresh_snow", "property": "scale", "keyframes": [{"t": 0, "value": [1, 1, l0]}, {"t": DUR, "value": [1, 1, l1], "easing": "linear"}]},
    {"target": "windrow", "property": "position", "keyframes": [{"t": 0, "value": [4.9, 0.12, w0c]}, {"t": DUR, "value": [4.9, 0.12, w1c], "easing": "linear"}]},
    {"target": "windrow", "property": "scale", "keyframes": [{"t": 0, "value": [1, 1, w0l]}, {"t": DUR, "value": [1, 1, w1l], "easing": "linear"}]},
]
def lin(tr):
    tr["keyframes"][0]["easing"] = "linear"
    tr["keyframes"][1].pop("easing", None)
    return tr
timeline = {"duration": DUR, "loop": "once", "tracks": {f'{tr["target"]}_{tr["property"]}': lin(tr) for tr in tracks}}

scene = {
    "version": "0.1",
    "meta": {"title": "Benchmark: snowplow (@pr0mptcat, Claude Opus 5.6 Three.js artifact)",
             "description": "Recreation of x.com/pr0mptcat/status/2127084673738133825: a snowplow clears a dark forest highway in falling snow, leaving wet, salted asphalt behind it. Six chase shots with hard cuts (18 s at 30 fps)."},
    "seed": 7,
    "canvas": {"width": 1920, "height": 1080, "fps": 30},
    "camera": {"fov": 45, "near": 0.1, "far": 1500},
    "shots": shots,
    "lighting": {"rig": None, "lights": lights, "shadows": {"softness": 2.0, "strength": 0.45}},
    "environment": {"background": {"sky": {"zenith": "#020306", "horizon": "#151a24", "ground": "#05060a", "sun": None, "clouds": None, "haze": 0.3,
                    "glow": {"color": "#ff9a50", "intensity": 0.35, "azimuth": 0, "width": 90, "height": 6}}},
                    "fog": {"color": "#10141c", "density": 0.012, "scatter": 1.0}, "reflections": "none"},
    "post": {"bloom": 0.8, "bloom_radius": 0.65, "mist": 0.3, "vignette": 0.35, "grain": 0.05, "tone_mapping": "agx", "msaa": 4,
             "grade": {"contrast": 1.1, "saturation": 1.05, "temperature": 0.05, "shadows": "#0c1420", "highlights": "#ffd8a8", "split": 0.3}},
    "paths": {"road": {"polyline": {"points": [[LANE, 0, Z0], [LANE, 0, -380]]}}},
    "materials": materials,
    "nodes": N,
    "timeline": timeline,
    "exports": {"x": {"preset": "x_16x9", "fps": 30, "duration": DUR, "seamless_loop": False},
                "poster": {"preset": "x_image", "frame_time": 12.5}},
}
json.dump(scene, open(sys.argv[1], "w"), indent=1)
