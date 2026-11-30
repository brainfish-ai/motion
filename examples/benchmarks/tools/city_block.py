#!/usr/bin/env python3
"""Generate examples/benchmarks/city-block.json.

Recreates the Three.js "3D city block" artifact from @bilawalsidhu's post
(x.com/bilawalsidhu/status/1896682628050514362): a four-way intersection
with box buildings, window grids, traffic lights, cars, a bus and
pedestrians, cut into the same five camera shots at 24 fps.
"""
import json
import re
import sys

FPS = 24
DUR = 320 / FPS  # 13.333 s, same as the original
CUTS = [0, 65, 129, 216, 269, 320]  # shot boundaries in frames (scene detection)


def r(v):
    return [round(x, 3) for x in v] if isinstance(v, (list, tuple)) else round(v, 3)


materials = {
    "asphalt": {"color": "#262626", "roughness": 0.95, "metalness": 0},
    "sidewalk": {"color": "#9a9a9a", "roughness": 0.95, "metalness": 0},
    "paint": {"color": "#f2f2f2", "roughness": 0.8, "metalness": 0},
    "window": {"color": "#6f6aae", "roughness": 0.4, "metalness": 0},
    "pole": {"color": "#3a3a3a", "roughness": 0.7, "metalness": 0.2},
    "signal": {"color": "#1c1c1c", "roughness": 0.6, "metalness": 0},
    "red_on": {"color": "#ff3030", "emissive": "#ff2020", "emissive_intensity": 2},
    "green_on": {"color": "#30ff60", "emissive": "#20ff50", "emissive_intensity": 2},
    "headlight": {"color": "#fff6c0", "emissive": "#fff2a0", "emissive_intensity": 2.5},
    "glass": {"color": "#1d2633", "roughness": 0.2, "metalness": 0.3},
}
nodes = {}
tracks = {}


def mat(name, color):
    if name not in materials:
        materials[name] = {"color": color, "roughness": 0.9, "metalness": 0}
    return name


def box(id_, size, pos, material, parent=None, shadows=True, rot=None):
    n = {"transform": {"position": r(pos)}, "mesh": {"geometry": {"box": {"size": r(size)}}, "material": material}}
    if rot:
        n["transform"]["rotation"] = r(rot)
    if not shadows:
        n["mesh"]["cast_shadows"] = False
    if parent:
        n["parent"] = parent
    nodes[id_] = n
    return n


def linear(id_, prop, keys):
    tracks[id_] = {
        "target": id_.split("_")[0],
        "property": prop,
        "keyframes": [{"t": r(t), "value": r(v), "easing": "linear"} for t, v in keys],
    }


# --- ground, roads, markings ------------------------------------------------
box("asphalt", [240, 0.1, 240], [0, -0.05, 0], "asphalt", shadows=False)
for sx in (-1, 1):
    for sz in (-1, 1):
        box(f"walk_{sx}{sz}".replace("-", "m"), [110, 0.3, 110], [sx * 60, 0.15, sz * 60], "sidewalk", shadows=False)
# centre dashes and edge lines on both roads
dash = [{"position": r([0, 0, z])} for z in range(-110, 111, 6) if abs(z) > 8]
nodes["dash_ns"] = {"transform": {"position": [0, 0.02, 0]},
                    "mesh": {"geometry": {"box": {"size": [0.25, 0.02, 2.6]}}, "material": "paint",
                             "cast_shadows": False, "instances": {"list": dash}}}
nodes["dash_ew"] = {"transform": {"position": [0, 0.02, 0], "rotation": [0, 90, 0]},
                    "mesh": {"geometry": {"box": {"size": [0.25, 0.02, 2.6]}}, "material": "paint",
                             "cast_shadows": False, "instances": {"list": dash}}}
for axis in ("ns", "ew"):
    for side in (-1, 1):
        for half in (-1, 1):
            off = side * 4.4
            c = half * 58
            if axis == "ns":
                box(f"edge_{axis}_{side}_{half}".replace("-", "m"), [0.2, 0.02, 100], [off, 0.02, c], "paint", shadows=False)
            else:
                box(f"edge_{axis}_{side}_{half}".replace("-", "m"), [100, 0.02, 0.2], [c, 0.02, off], "paint", shadows=False)
# crosswalk stripes on the four approaches
stripes = [{"position": r([x, 0, 0])} for x in [-3.6 + 1.2 * i for i in range(7)]]
for i, (pos, rot) in enumerate([([0, 0.02, 6.6], 0), ([0, 0.02, -6.6], 0), ([6.6, 0.02, 0], 90), ([-6.6, 0.02, 0], 90)]):
    nodes[f"crosswalk_{i}"] = {"transform": {"position": pos, "rotation": [0, rot, 0]},
                               "mesh": {"geometry": {"box": {"size": [0.6, 0.02, 2.4]}}, "material": "paint",
                                        "cast_shadows": False, "instances": {"list": stripes}}}

# --- buildings with window grids -----------------------------------------
B = [  # cx, cz, w, d, h, colour
    (-15, 15, 14, 12, 11, "#b24c4a"), (15, 15, 12, 14, 15, "#6e906d"),
    (-15, -15, 14, 14, 19, "#c6a67a"), (15, -15, 12, 12, 23, "#8b9cb2"),
    (-15, 34, 12, 12, 17, "#a06d50"), (15, 35, 12, 12, 21, "#bba47f"),
    (-35, 15, 12, 12, 22, "#7f8fa6"), (35, 15, 12, 12, 13, "#c08a5c"),
    (-35, -15, 12, 12, 14, "#9e5653"), (35, -15, 12, 12, 18, "#75926f"),
    (-15, -35, 12, 12, 24, "#a7b0b8"), (15, -35, 12, 12, 16, "#b65d4f"),
    (-15, 54, 12, 12, 26, "#8d7f6c"), (15, 55, 12, 12, 12, "#6f8aa0"),
    (-15, -55, 12, 12, 15, "#c2a07a"), (15, -55, 12, 12, 27, "#887a9a"),
    (-55, 15, 12, 12, 16, "#a9937a"), (55, -15, 12, 12, 24, "#93a07b"),
]
for i, (cx, cz, w, d, h, col) in enumerate(B):
    bid = f"bldg{i}"
    box(bid, [w, h, d], [cx, h / 2 + 0.3, cz], mat(f"facade{i}", col))
    rows = int((h - 3) // 3.6)
    for f, (ox, oz, ry, span) in enumerate([(0, d / 2, 0, w), (0, -d / 2, 180, w), (w / 2, 0, 90, d), (-w / 2, 0, -90, d)]):
        cols = int((span - 2) // 3.2)
        nodes[f"{bid}_win{f}"] = {
            "parent": bid,
            "transform": {"position": r([ox * 1.0, 0.6, oz * 1.0]), "rotation": [0, ry, 0]},
            "mesh": {"geometry": {"box": {"size": [1.4, 1.8, 0.12]}}, "material": "window", "cast_shadows": False,
                     "instances": {"grid": {"count": [cols, rows, 1], "spacing": [3.2, 3.6, 1]}}},
        }

# --- traffic lights and street lamps -------------------------------------
for i, (x, z, ry) in enumerate([(6.3, 6.3, 0), (-6.3, -6.3, 180), (6.3, -6.3, 90), (-6.3, 6.3, 270)]):
    pid = f"signal{i}"
    nodes[pid] = {"transform": {"position": [x, 0.3, z], "rotation": [0, ry, 0]}}
    nodes[f"{pid}_pole"] = {"parent": pid, "transform": {"position": [0, 3.5, 0]},
                            "mesh": {"geometry": {"cylinder": {"radius": 0.14, "height": 7}}, "material": "pole"}}
    box(f"{pid}_arm", [0.18, 0.18, 4.5], [0, 6.8, -2.2], "pole", parent=pid)
    box(f"{pid}_head", [0.7, 1.9, 0.6], [0, 5.9, -4.2], "signal", parent=pid)
    box(f"{pid}_lamp", [0.4, 0.4, 0.1], [0, 6.4 if i % 2 else 5.4, -3.86], "red_on" if i % 2 else "green_on", parent=pid, shadows=False)
for i, (x, z) in enumerate([(-6, 22), (6, 40), (-6, -24), (6, -20), (22, 6), (-22, -6), (28, -6), (-28, 6)]):
    nodes[f"lamp{i}"] = {"transform": {"position": [x, 2.8, z]},
                         "mesh": {"geometry": {"cylinder": {"radius": 0.1, "height": 5}}, "material": "pole"}}
    box(f"lamp{i}_head", [0.5, 0.3, 0.5], [0, 2.6, 0], "headlight", parent=f"lamp{i}", shadows=False)

# --- traffic ----------------------------------------------------------------
CAR_COLS = ["#f2c230", "#d23a33", "#2a5bd7", "#5b2a86", "#e67e22", "#2e9e5b", "#f2c230", "#c7c7c7", "#d23a33"]


def car(cid, col, axis, lane, direction, speed, t_cross):
    """Car driving straight through the intersection, crossing x/z = 0 at t_cross."""
    nodes[cid] = {"transform": {"position": [0, 0, 0], "scale": [0.7, 0.7, 0.7]}}
    box(f"{cid}_body", [2.0, 0.9, 4.2], [0, 0.75, 0], mat(f"paint_{cid}", col), parent=cid)
    box(f"{cid}_cab", [1.8, 0.75, 2.2], [0, 1.55, 0.3], "glass", parent=cid)
    box(f"{cid}_cabroof", [1.82, 0.12, 2.0], [0, 1.95, 0.3], f"paint_{cid}", parent=cid)
    for sx in (-0.65, 0.65):
        box(f"{cid}_hl{'l' if sx < 0 else 'r'}", [0.4, 0.25, 0.08], [sx, 0.85, -2.12], "headlight", parent=cid, shadows=False)
    ry = {("ns", -1): 0, ("ns", 1): 180, ("ew", -1): 90, ("ew", 1): -90}[(axis, direction)]
    nodes[cid]["transform"]["rotation"] = [0, ry, 0]

    def at(t):
        s = direction * speed * (t - t_cross)
        return [lane, 0.3, s] if axis == "ns" else [s, 0.3, lane]

    linear(f"{cid}_move", "position", [(0, at(0)), (DUR, at(DUR))])


cars = [  # axis, lane, direction (+1 = towards +axis), speed, crossing time
    ("ns", -2.4, 1, 9, 1.2), ("ns", 2.4, -1, 8, 3.4), ("ew", 2.4, 1, 9, 2.3), ("ew", -2.4, -1, 10, 6.9),
    ("ns", -2.4, 1, 9, 5.9), ("ew", 2.4, 1, 8, 8.0), ("ns", 2.4, -1, 9, 9.6), ("ew", -2.4, -1, 9, 11.0),
    ("ns", -2.4, 1, 8, 12.6),
]
for i, c in enumerate(cars):
    car(f"car{i}", CAR_COLS[i], *c)

# The bus the shot-2 camera follows: north-bound lane, heading towards -z.
nodes["bus"] = {"transform": {"position": [2.4, 0.3, 56]}}
box("bus_body", [2.7, 3.0, 10], [0, 1.9, 0], mat("bus_paint", "#0f3d8f"), parent="bus")
box("bus_band", [2.74, 0.9, 9.2], [0, 2.4, -0.2], "glass", parent="bus")
for sx in (-0.9, 0.9):
    box(f"bus_tail{'l' if sx < 0 else 'r'}", [0.45, 0.25, 0.08], [sx, 0.9, 5.02], "headlight", parent="bus", shadows=False)
BUS_V = 5.5
linear("bus_move", "position", [(0, [2.4, 0.3, 50]), (DUR, [2.4, 0.3, 50 - BUS_V * DUR])])

# Pedestrians strolling along the sidewalks.
PED = ["#2e9e5b", "#2a5bd7", "#2e9e5b", "#7a3db8", "#2e9e5b", "#2a5bd7", "#d23a33", "#2e9e5b", "#2a5bd7", "#2e9e5b"]
for i, col in enumerate(PED):
    side = 1 if i % 2 else -1
    if i % 4 < 2:  # walk along the north-south sidewalks
        x = side * (6.2 + (i % 3) * 0.6)
        z0 = -30 + i * 6
        a, b = [x, 1.05, z0], [x, 1.05, z0 + side * 1.3 * DUR]
    else:
        z = side * (6.2 + (i % 3) * 0.6)
        x0 = -28 + i * 5
        a, b = [x0, 1.05, z], [x0 - side * 1.3 * DUR, 1.05, z]
    nodes[f"ped{i}"] = {"transform": {"position": r(a)},
                        "mesh": {"geometry": {"capsule": {"radius": 0.28, "length": 0.9}}, "material": mat(f"shirt{i}", col)}}
    linear(f"ped{i}_walk", "position", [(0, a), (DUR, b)])


# --- camera: five shots with hard cuts ------------------------------------
def bus_z(t):
    return 50 - BUS_V * t


shots = [  # (position at start, end), (look_at at start, end)
    (([-22, 38, 34], [-18, 36, 30]), ([0, 0, 8], [1, 0, 6])),                       # high oblique over the blocks
    (None, None),                                                                   # chase the bus (computed)
    (([-8, 16, -27], [-7.5, 15.5, -25]), ([3, 0, 6], [3.5, 0, 6])),             # corner view of the crossing
    (([1.2, 2.0, 34], [1.2, 2.0, 27]), ([0.5, 3.5, -40], [0.5, 3.5, -47])),          # street level down the avenue
    (([0, 66, 0.01], [0, 58, 0.01]), ([0, 0, 0], [0, 0, 0])),                       # top-down over the intersection
]
pos_keys, look_keys = [], []
for s, shot in enumerate(shots):
    t0, t1 = CUTS[s] / FPS, (CUTS[s + 1] - 1) / FPS
    if shot[0] is None:
        (p0, p1) = ([3.6, 5.0, bus_z(t0) + 13], [3.6, 5.0, bus_z(t1) + 13])
        (l0, l1) = ([2.0, 1.2, bus_z(t0) - 14], [2.0, 1.2, bus_z(t1) - 14])
    else:
        (p0, p1), (l0, l1) = shot
    pos_keys += [(t0, p0), (t1, p1)]
    look_keys += [(t0, l0), (t1, l1)]
tracks["cam_pos"] = {"target": "$camera", "property": "position",
                     "keyframes": [{"t": r(t), "value": r(v), "easing": "linear"} for t, v in pos_keys]}
tracks["cam_look"] = {"target": "$camera", "property": "look_at",
                      "keyframes": [{"t": r(t), "value": r(v), "easing": "linear"} for t, v in look_keys]}

scene = {
    "version": "0.1",
    "meta": {
        "title": "Benchmark: 3D city block (@bilawalsidhu, Claude 3.7 artifact)",
        "description": "Recreation of the Three.js city-block artifact from x.com/bilawalsidhu/status/1896682628050514362: "
                       "a four-way intersection with box buildings, window grids, traffic lights, cars, a bus and "
                       "pedestrians, cut into the original's five camera shots (13.3 s at 24 fps).",
    },
    "seed": 7,
    "canvas": {"width": 1920, "height": 1080, "fps": FPS},
    "camera": {"position": pos_keys[0][1], "target": look_keys[0][1], "fov": 55, "far": 400},
    "lighting": {"rig": None, "lights": {
        "sky": {"ambient": {"color": "#dfe9f5", "intensity": 0.55}},
        "sun": {"directional": {"direction": [-0.45, -1.0, -0.35], "intensity": 2.2, "color": "#fff6e8", "cast_shadows": True}},
    }},
    "environment": {"background": {"solid": "#87ceeb"}, "reflections": "none",
                    "fog": {"color": "#bfdcef", "density": 0.004}},
    "materials": materials,
    "nodes": nodes,
    "post": {"bloom": 0.15, "vignette": 0, "tone_mapping": "neutral", "msaa": 4},
    "timeline": {"duration": r(DUR), "loop": "once", "tracks": tracks},
    "exports": {
        "x": {"preset": "x_16x9", "fps": FPS, "duration": r(DUR), "seamless_loop": False},
        "poster": {"preset": "x_image", "frame_time": 6.5},
    },
}
text = json.dumps(scene, indent=2)
# keep number arrays (positions, sizes, colours of keys) on one line
text = re.sub(r"\[\s*(-?[\d.]+(?:,\s*-?[\d.]+)*)\s*\]", lambda m: "[" + ", ".join(m.group(1).split()).replace(",,", ",") + "]", text)
(sys.stdout if len(sys.argv) < 2 else open(sys.argv[1], "w")).write(text + "\n")
