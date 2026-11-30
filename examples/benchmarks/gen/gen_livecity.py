#!/usr/bin/env python3
"""Generate examples/benchmarks/live-city.json (checkpoint 2)."""
import json, sys, random, zlib, struct, base64, math
R = random.Random(42)

def png(w, h, px):  # px: rows of (r,g,b)
    raw = b"".join(b"\x00" + bytes(c for p in row for c in p) for row in px)
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")

def facade(frame, glass, lit, seed, cells=8, cw=8, ch=8, lit_p=0.2):
    r = random.Random(seed); n = cells * cw
    img = [[frame] * n for _ in range(cells * ch)]
    for cy in range(cells):
        for cx in range(cells):
            c = lit if r.random() < lit_p else tuple(min(255, max(0, g + r.randint(-10, 10))) for g in glass)
            for y in range(cy * ch + 1, cy * ch + ch - 2):
                for x in range(cx * cw + 1, cx * cw + cw - 1):
                    img[y][x] = c
    return "data:image/png;base64," + base64.b64encode(png(n, cells * ch, img)).decode()

textures = {
    "office": {"src": facade((150, 140, 128), (40, 58, 78), (255, 214, 150), 1)},
    "brick": {"src": facade((150, 78, 58), (34, 40, 48), (255, 200, 130), 2, lit_p=0.15)},
    "glass": {"src": facade((60, 70, 82), (70, 100, 130), (255, 220, 170), 3, cw=8, ch=6, lit_p=0.1)},
    "stone": {"src": facade((200, 180, 150), (48, 58, 70), (255, 210, 150), 4)},
}
# window cell = 4 m wide, 4 m tall: a texture tile (8 cells) is 32 m
def tower_mat(tex, w, h, rough=0.6, metal=0.1):
    return {"color": "#ffffff", "roughness": rough, "metalness": metal,
            "map": {"texture": tex, "repeat": [round(w / 32, 3), round(h / 32, 3)]},
            "emissive": "#ffffff", "emissive_intensity": 0.35, "emissive_map": {"texture": tex, "repeat": [round(w / 32, 3), round(h / 32, 3)]}}

CLASSES = {  # name: (texture, w, h, rough, metal)
    "c_low": ("brick", 16, 24, 0.8, 0.0),
    "c_mid": ("office", 20, 48, 0.6, 0.1),
    "c_tall": ("stone", 22, 80, 0.6, 0.1),
    "c_glass": ("glass", 18, 120, 0.15, 0.6),
}
materials = {k: tower_mat(t, w, h, r, m) for k, (t, w, h, r, m) in CLASSES.items()}
materials.update({
    "ground": {"color": "#4a4a4c", "roughness": 0.85, "surface": {"pattern": "noise", "color": "#3a3836", "scale": 3, "contrast": 0.3}},
    "sidewalk": {"color": "#9a948a", "roughness": 0.8},
    "line": {"color": "#d8d4c8", "roughness": 0.6},
    "roof": {"color": "#55524e", "roughness": 0.9},
    "sea": {"color": "#0d3440", "roughness": 0.2, "water": {"waves": 0.7, "scale": 7, "speed": 1.0, "reflect": 1.0}},
    "flood": {"color": "#2d4c4c", "roughness": 0.1, "metalness": 0.4},
    "foam": {"color": "#e8f0f0", "roughness": 0.7, "surface": {"pattern": "noise", "color": "#9ab8b8", "scale": 0.8, "contrast": 0.6, "bump": 0.8}},
    "hide": {"color": "#2a2826", "roughness": 0.75, "surface": {"pattern": "rock", "color": "#4a443e", "scale": 2.5, "contrast": 0.7, "bump": 1.0}},
    "hide_dark": {"color": "#141210", "roughness": 0.7, "surface": {"pattern": "rock", "color": "#2a2420", "scale": 1.5, "contrast": 0.6, "bump": 1.0}},
    "magma": {"color": "#ff5a10", "emissive": "#ff4a08", "emissive_intensity": 8},
    "eye": {"color": "#ffd040", "emissive": "#ffc020", "emissive_intensity": 14},
    "mech": {"color": "#8a8478", "roughness": 0.5, "metalness": 0.6, "surface": {"pattern": "rust", "color": "#6a4a30", "scale": 1.5, "contrast": 0.4, "bump": 0.4}},
    "mech_dark": {"color": "#2e3034", "roughness": 0.5, "metalness": 0.7},
    "core": {"color": "#bfefff", "emissive": "#9fe8ff", "emissive_intensity": 10},
    "beam": {"color": "#e8fbff", "emissive": "#c8f4ff", "emissive_intensity": 22},
    "paint": {"color": "#ffffff", "roughness": 0.35, "metalness": 0.4},
    "car_glass": {"color": "#0c1218", "roughness": 0.1, "metalness": 0.5},
    "tyre": {"color": "#111111", "roughness": 0.9},
    "boat": {"color": "#d82820", "roughness": 0.5},
    "boat_white": {"color": "#f0f0ea", "roughness": 0.5},
    "tree": {"color": "#3a6a2a", "roughness": 0.9},
    "trunk": {"color": "#4a3424", "roughness": 0.9},
    "person": {"color": "#ffffff", "roughness": 0.8},
    "headlight": {"color": "#ffffff", "emissive": "#fff2d8", "emissive_intensity": 4},
    "taillight": {"color": "#ff2010", "emissive": "#ff1a08", "emissive_intensity": 4},
})

N = {}
def box(s): return {"box": {"size": s}}

# --- land, sea, avenue ----------------------------------------------------
N["land"] = {"transform": {"position": [0, -0.05, -160], "rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [900, 460]}}, "material": "ground", "cast_shadows": False}}
N["quay"] = {"transform": {"position": [0, -1.0, 70]}, "mesh": {"geometry": box([900, 2.0, 2.0]), "material": "sidewalk", "cast_shadows": False}}
N["sea"] = {"transform": {"position": [0, -1.2, 800], "rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [3000, 1460]}}, "material": "sea", "cast_shadows": False}}
for side in (-1, 1):
    N[f"walk_{'w' if side < 0 else 'e'}"] = {"transform": {"position": [side * 12, 0.08, -130]}, "mesh": {"geometry": box([6, 0.16, 400]), "material": "sidewalk", "cast_shadows": False}}
N["avenue_dashes"] = {"transform": {"position": [0, 0.01, 60]}, "mesh": {"geometry": box([0.2, 0.02, 3]), "material": "line", "cast_shadows": False, "instances": {"array": {"count": 60, "step": [0, 0, -7]}}}}

# --- towers -----------------------------------------------------------------
towers = []
for ix in range(-6, 7):
    for iz in range(0, 13):
        x, z = ix * 34, 44 - iz * 34
        if ix == 0:          # the avenue
            continue
        if math.hypot(x + 90, z + 40) < 34:  # room for the mech
            continue
        if abs(ix) == 1 and iz in (1, 2):  # a little plaza by the harbour end of the avenue
            continue
        downtown = math.exp(-((x / 120) ** 2 + ((z + 150) / 120) ** 2))
        r = R.random()
        if r < 0.2 + 0.5 * downtown:
            cls = "c_glass" if R.random() < 0.5 + 0.3 * downtown else "c_tall"
        elif r < 0.6:
            cls = "c_mid"
        else:
            cls = "c_low"
        _, w, h, _, _ = CLASSES[cls]
        sy = round(R.uniform(0.75, 1.25) * (1 + 0.6 * downtown if cls in ("c_glass", "c_tall") else 1), 2)
        jx, jz = R.uniform(-3, 3), R.uniform(-3, 3)
        if abs(ix) == 1:  # keep the avenue frontage straight
            jx = 0
        towers.append({"x": round(x + jx, 1), "z": round(z + jz, 1), "w": w, "h": h, "sy": sy, "m": cls, "ry": R.choice([0, 0, 90])})
prefabs = {
    "tower": {"params": {"x": 0, "z": 0, "w": 20, "h": 40, "sy": 1, "m": "c_mid", "ry": 0},
              "root": {"transform": {"position": "=[x, 0, z]", "rotation": "=[0, ry, 0]", "scale": "=[1, sy, 1]"}},
              "nodes": {"body": {"transform": {"position": "=[0, h / 2, 0]"}, "mesh": {"geometry": {"box": {"size": "=[w, h, w]"}}, "material": "=m"}},
                        "roof": {"transform": {"position": "=[0, h + 0.4, 0]"}, "mesh": {"geometry": {"box": {"size": "=[w - 1, 0.8, w - 1]"}}, "material": "roof"}}}},
    "car": {"params": {"c": "#c03028", "route": "north", "off": 0, "spd": 9},
            "root": {"follow": {"path": "=route", "speed": "=spd", "offset": "=off", "orient": True, "end": "wrap", "gap": 4}},
            "nodes": {"body": {"transform": {"position": [0, 0.75, 0]}, "mesh": {"geometry": {"rounded_box": {"size": [1.9, 0.8, 4.4], "radius": 0.2}}, "material": "paint"}, "color": "=c"},
                      "cab": {"transform": {"position": [0, 1.4, 0.3]}, "mesh": {"geometry": {"rounded_box": {"size": [1.7, 0.6, 2.2], "radius": 0.2}}, "material": "car_glass"}},
                      "lights_f": {"transform": {"position": [0, 0.8, -2.22]}, "mesh": {"geometry": box([1.5, 0.15, 0.05]), "material": "headlight", "cast_shadows": False}},
                      "lights_r": {"transform": {"position": [0, 0.85, 2.22]}, "mesh": {"geometry": box([1.5, 0.15, 0.05]), "material": "taillight", "cast_shadows": False}},
                      "wheels": {"transform": {"position": [0, 0.35, 0]}, "mesh": {"geometry": {"cylinder": {"radius": 0.35, "height": 2.0, "segments": 10}}, "material": "tyre",
                                 "instances": {"list": [{"position": [0, 0, -1.4], "rotation": [0, 0, 90]}, {"position": [0, 0, 1.4], "rotation": [0, 0, 90]}]}}}}},
    "boat": {"params": {"x": 0, "z": 200, "ry": 0, "s": 1},
             "root": {"transform": {"position": "=[x, -1.0, z]", "rotation": "=[0, ry, 0]", "scale": "=[s, s, s]"}},
             "nodes": {"hull": {"mesh": {"geometry": box([3, 1.2, 9]), "material": "boat"}},
                       "deck": {"transform": {"position": [0, 1.1, 1]}, "mesh": {"geometry": box([2.4, 1.2, 3.5]), "material": "boat_white"}}}},
}
N["towers"] = {"use": "tower", "repeat": {"each": towers}}
boats = [{"x": round(R.uniform(-220, 220), 1), "z": round(R.uniform(110, 420), 1), "ry": R.randint(0, 359), "s": round(R.uniform(0.8, 1.6), 2)} for _ in range(22)]
N["boats"] = {"use": "boat", "repeat": {"each": boats}}
cols = ["#c03028", "#e8e4dc", "#1e2a3a", "#d8b030", "#3a5a8a", "#8a8a8a", "#202020", "#6a1e1e"]
N["cars_n"] = {"use": "car", "repeat": {"each": [{"route": "north", "off": 14 * k + R.uniform(0, 6), "c": cols[k % len(cols)], "spd": round(R.uniform(7, 10), 1)} for k in range(18)]}}
N["cars_s"] = {"use": "car", "repeat": {"each": [{"route": "south", "off": 15 * k + R.uniform(0, 6), "c": cols[(k + 3) % len(cols)], "spd": round(R.uniform(7, 10), 1)} for k in range(18)]}}
# street trees and pedestrians on the avenue sidewalks
N["tree_trunks"] = {"transform": {"position": [0, 1.5, 50]}, "mesh": {"geometry": {"cylinder": {"radius": 0.18, "height": 3, "segments": 6}}, "material": "trunk",
                    "instances": {"list": [{"position": [s * 10.5, 0, -12 * k]} for s in (-1, 1) for k in range(30)]}}}
N["tree_crowns"] = {"transform": {"position": [0, 4.2, 50]}, "mesh": {"geometry": {"icosahedron": {"radius": 1.8}}, "material": "tree",
                    "instances": {"list": [{"position": [s * 10.5, 0, -12 * k], "scale": [1, 0.9, 1], "color": R.choice(["#ffffff", "#c8d8a0", "#a0c080"])} for s in (-1, 1) for k in range(30)]}}}
N["walkers_w"] = {"mesh": {"geometry": {"capsule": {"radius": 0.25, "length": 1.2}}, "material": "person",
                  "instances": {"path": {"path": "walk_w", "count": 60, "speed": 1.4, "speed_jitter": 0.3, "spread": 2.0, "orient": True,
                                "colors": ["#d06030", "#3050a0", "#e0e0d0", "#303030", "#a03040", "#60a060"]}}}}
N["walkers_e"] = {"mesh": {"geometry": {"capsule": {"radius": 0.25, "length": 1.2}}, "material": "person",
                  "instances": {"path": {"path": "walk_e", "count": 60, "speed": 1.4, "speed_jitter": 0.3, "spread": 2.0, "orient": True,
                                "colors": ["#d06030", "#3050a0", "#e0e0d0", "#303030", "#a03040", "#60a060"]}}}}

# --- the kaiju ----------------------------------------------------------------
K = "kaiju"
N[K] = {"transform": {"position": [30, -95, 230], "rotation": [0, 200, 0]}}
def kp(name, g, m, pos, rot=None, scale=None, **kw):
    t = {"position": pos}
    if rot: t["rotation"] = rot
    if scale: t["scale"] = scale
    N[name] = {"parent": K, "transform": t, "mesh": {"geometry": g, "material": m, **kw}}
kp("k_torso", {"sphere": {"radius": 1, "segments": 24}}, "hide", [0, 48, 0], scale=[16, 26, 13])
kp("k_belly", {"sphere": {"radius": 1, "segments": 20}}, "hide_dark", [0, 34, -4], scale=[12, 14, 9])
kp("k_neck", {"sphere": {"radius": 1, "segments": 16}}, "hide", [0, 72, -6], scale=[9, 9, 9])
kp("k_head", {"rounded_box": {"size": [11, 8, 16], "radius": 2.5}}, "hide", [0, 80, -12], rot=[-12, 0, 0])
kp("k_jaw", {"rounded_box": {"size": [9, 3, 12], "radius": 1.2}}, "hide_dark", [0, 75.5, -14], rot=[8, 0, 0])
kp("k_eyes", {"sphere": {"radius": 0.9, "segments": 10}}, "eye", [0, 82, -19.6], cast_shadows=False,
   instances={"list": [{"position": [-3.2, 0, 0]}, {"position": [3.2, 0, 0]}]})
kp("k_core", {"torus": {"radius": 4.5, "tube": 0.9}}, "magma", [0, 52, -12.5], cast_shadows=False)
kp("k_spines", {"cone": {"radius": 2.2, "height": 9, "segments": 6}}, "hide_dark", [0, 0, 0],
   instances={"list": [{"position": [0, 40 + 6.5 * k, 10 + 2.5 * math.sin(k / 2)], "rotation": [-35 + 4 * k, 0, 0], "scale": [1 - 0.06 * k] * 3} for k in range(8)]})
kp("k_glow_spines", {"cone": {"radius": 0.8, "height": 6, "segments": 6}}, "magma", [0, 0, 0], cast_shadows=False,
   instances={"list": [{"position": [0, 42 + 6.5 * k, 12 + 2.5 * math.sin(k / 2)], "rotation": [-35 + 4 * k, 0, 0], "scale": [1 - 0.06 * k] * 3} for k in range(8)]})
for s, nm in ((-1, "l"), (1, "r")):
    kp(f"k_arm_{nm}", {"capsule": {"radius": 3.5, "length": 26}}, "hide", [s * 19, 52, -6], rot=[-40, 0, s * 25])
    kp(f"k_claw_{nm}", {"cone": {"radius": 3.5, "height": 8, "segments": 6}}, "hide_dark", [s * 25, 38, -22], rot=[-120, 0, 0])
    kp(f"k_leg_{nm}", {"capsule": {"radius": 6, "length": 22}}, "hide", [s * 10, 16, 2])
kp("k_tail", {"cone": {"radius": 7, "height": 50, "segments": 10}}, "hide", [0, 18, 30], rot=[-70, 0, 0])
# water streaming off it as it rises, spray where it breaks the surface, smoke later
N["k_runoff"] = {"parent": K, "transform": {"position": [0, 60, -2]}, "particles": {"preset": "spray", "count": 2500, "lifetime": 2.2, "speed": 2, "size": 0.9,
                 "emitter": {"box": {"size": [30, 30, 22]}}, "gravity": [0, -14, 0], "drag": 0.3, "grow": 1.6, "colors": ["#e8f4f8", "#b8d8e0"], "trail": True}}
N["surf"] = {"transform": {"position": [30, 0, 230]}, "particles": {"preset": "spray", "count": 3000, "lifetime": 2.5, "speed": 12, "size": 2.2,
             "emitter": {"sphere": {"radius": 20}}, "direction": [0, 1, 0], "spread": 55, "gravity": [0, -9, 0], "drag": 0.4, "grow": 5, "colors": ["#f4fafc", "#cfe4ea"]}}
N["smoke"] = {"transform": {"position": [18, 6, 40]}, "particles": {"preset": "smoke", "count": 220, "lifetime": 6, "speed": 3, "size": 5, "grow": 13,
              "emitter": {"box": {"size": [50, 4, 50]}}, "direction": [0.3, 1, 0], "spread": 25, "colors": ["#6a6460", "#8a8278", "#4a4644"]}}
N["debris"] = {"transform": {"position": [8, 40, -40]}, "particles": {"preset": "sparks", "count": 600, "lifetime": 2.5, "speed": 16, "size": 0.5,
               "emitter": {"sphere": {"radius": 8}}, "gravity": [0, -12, 0], "drag": 0.2, "colors": ["#8a8278", "#6a645c", "#ffb060"], "glow": 1.2}}

# --- the mech ---------------------------------------------------------------
M = "mech"
N[M] = {"transform": {"position": [-90, 0, -40], "rotation": [0, -107.6, 0]}}
def mp(name, g, m, pos, rot=None, **kw):
    t = {"position": pos}
    if rot: t["rotation"] = rot
    N[name] = {"parent": M, "transform": t, "mesh": {"geometry": g, "material": m, **kw}}
mp("m_hips", box([16, 8, 10]), "mech_dark", [0, 34, 0])
mp("m_torso", box([24, 22, 14]), "mech", [0, 52, 0])
mp("m_chest", box([18, 10, 2]), "mech_dark", [0, 56, -7.5])
mp("m_core", {"cylinder": {"radius": 3, "height": 1.2, "segments": 20}}, "core", [0, 55, -8.6], rot=[90, 0, 0], cast_shadows=False)
mp("m_head", box([8, 6, 8]), "mech", [0, 67, -1])
mp("m_visor", box([6, 1.2, 0.4]), "core", [0, 67.5, -5.1], cast_shadows=False)
mp("m_shoulders", box([8, 8, 10]), "mech_dark", [0, 60, 0], instances={"list": [{"position": [-16, 0, 0]}, {"position": [16, 0, 0]}]})
mp("m_arm_l", box([6, 24, 6]), "mech", [-18, 46, 0], rot=[0, 0, -8])
mp("m_arm_r", box([6, 6, 26]), "mech", [16, 58, -14])
mp("m_cannon", {"cylinder": {"radius": 2.2, "height": 8, "segments": 16}}, "mech_dark", [16, 58, -30], rot=[90, 0, 0])
mp("m_legs", box([7, 32, 8]), "mech", [0, 16, 0], instances={"list": [{"position": [-6, 0, 0]}, {"position": [6, 0, 0]}]})
mp("m_feet", box([9, 3, 13]), "mech_dark", [0, 1.5, -2], instances={"list": [{"position": [-6, 0, 0]}, {"position": [6, 0, 0]}]})
mp("m_beam", {"cylinder": {"radius": 1.2, "height": 66, "segments": 12}}, "beam", [16, 58, -67], rot=[90, 0, 0], cast_shadows=False)
mp("m_beam_halo", {"cylinder": {"radius": 2.6, "height": 66, "segments": 12}}, "core", [16, 58, -67], rot=[90, 0, 0], cast_shadows=False)
N["impact"] = {"parent": M, "transform": {"position": [16, 58, -100]}, "particles": {"preset": "sparks", "count": 900, "lifetime": 1.0, "speed": 22, "size": 0.25,
               "emitter": "point", "direction": [0, 0.3, 1], "spread": 80, "gravity": [0, -15, 0], "drag": 1.0, "glow": 6, "colors": ["#c8f4ff", "#ffffff", "#ffd080"]}}

# --- timeline: the kaiju rises (5-10), wades in; the flood front; beam on ----
DUR = 30.0
def kf(t, v, e=None):
    d = {"t": t, "value": v}
    if e: d["easing"] = e
    return d
tracks = {
    "kaiju_rise": {"target": K, "property": "position", "keyframes": [kf(0, [30, -95, 230]), kf(5.2, [30, -95, 230], "ease_out_cubic"), kf(10, [30, -14, 220], "linear"),
                    kf(15, [20, -8, 120], "linear"), kf(20, [12, -2, 10], "linear"), kf(25, [10, 0, -20])]},
    "flood_front": {"target": "flood", "property": "position", "keyframes": [kf(0, [0, -2, 160]), kf(9.98, [0, -2, 160]), kf(10, [0, 0.35, 160], "ease_out_quad"), kf(15, [0, 0.35, 50]), kf(15.1, [0, -2, 50])]},
    "flood_wall": {"target": "flood_wall", "property": "position", "keyframes": [kf(0, [0, -4, 60]), kf(9.98, [0, -4, 60]), kf(10, [0, 0.8, 60], "ease_out_quad"), kf(15, [0, 0.8, -50]), kf(15.1, [0, -4, -50])]},
    "surf_on": {"target": "surf", "property": "opacity", "keyframes": [kf(0, 0), kf(5.4, 0, "ease_out_quad"), kf(6.5, 1), kf(10, 1)]},
    "runoff_on": {"target": "k_runoff", "property": "opacity", "keyframes": [kf(0, 0), kf(6, 0, "ease_out_quad"), kf(7, 1), kf(13, 1, "ease_in_quad"), kf(16, 0)]},
    "smoke_on": {"target": "smoke", "property": "opacity", "keyframes": [kf(0, 0), kf(14, 0, "ease_out_quad"), kf(17, 0.8), kf(30, 0.8)]},
    "beam_on": {"target": "m_beam", "property": "opacity", "keyframes": [kf(0, 0), kf(21.0, 0, "ease_out_quad"), kf(21.3, 1), kf(25, 1)]},
    "halo_on": {"target": "m_beam_halo", "property": "opacity", "keyframes": [kf(0, 0), kf(21.0, 0, "ease_out_quad"), kf(21.3, 0.35), kf(25, 0.35)]},
    "impact_on": {"target": "impact", "property": "opacity", "keyframes": [kf(0, 0), kf(21.1, 0, "ease_out_quad"), kf(21.4, 1), kf(25, 1)]},
}
# the flood (shot 3): a sheet of water charging up the avenue from the harbour end toward the camera
N["flood"] = {"transform": {"position": [0, -2, 160]}, "mesh": {"geometry": box([18, 0.5, 200]), "material": "flood", "cast_shadows": False}}
N["flood_wall"] = {"transform": {"position": [0, -4, 60]}, "mesh": {"geometry": {"rounded_box": {"size": [19, 2.6, 4], "radius": 1.2}}, "material": "foam", "cast_shadows": False}}
N["flood_spray"] = {"parent": "flood_wall", "particles": {"preset": "spray", "count": 2500, "lifetime": 1.4, "speed": 7, "size": 0.5,
                    "emitter": {"box": {"size": [18, 1, 3]}}, "direction": [0, 1, -0.8], "spread": 35, "gravity": [0, -9, 0], "drag": 0.5, "grow": 2.5,
                    "colors": ["#f4fafc", "#c8dede"], "trail": True}}

paths = {
    "north": {"polyline": {"points": [[-4.5, 0, 66], [-4.5, 0, -330]]}},
    "south": {"polyline": {"points": [[4.5, 0, -330], [4.5, 0, 66]]}},
    "walk_w": {"polyline": {"points": [[-12, 0.16, 60], [-12, 0.16, -320], [-13.5, 0.16, -320], [-13.5, 0.16, 60]], "closed": True}},
    "walk_e": {"polyline": {"points": [[12, 0.16, 60], [12, 0.16, -320], [13.5, 0.16, -320], [13.5, 0.16, 60]], "closed": True}},
}

shots = [
    # 1 rooftop over the city, sun low over the harbour
    {"name": "rooftop", "duration": 5, "camera": {"position": [-6, 72, -175], "target": [0, 18, 60], "fov": 50},
     "to": {"position": [-4, 70, -150], "target": [0, 16, 70]}, "easing": "ease_in_out_sine"},
    # 2 harbour: boats in the glitter, then it breaks the surface
    {"name": "harbour", "duration": 5, "camera": {"position": [-30, 9, 85], "target": [30, 20, 230], "fov": 42},
     "to": {"position": [-26, 10, 92], "target": [30, 40, 230]}},
    # 3 the flood charges up the avenue
    {"name": "flood", "duration": 5, "camera": {"position": [-3, 2.2, -60], "target": [0, 4, 40], "fov": 55},
     "to": {"position": [-3, 3.5, -58]}},
    # 4 low angle up at it among the towers, smoke and falling debris
    {"name": "among the towers", "duration": 5, "camera": {"position": [-3, 2.0, -70], "target": [16, 48, 60], "fov": 58},
     "to": {"position": [-2, 2.0, -62], "target": [14, 50, 30]}},
    # 5 the mech fires
    {"name": "beam", "duration": 5, "camera": {"position": [-35, 70, 95], "target": [-42, 45, -30], "fov": 55},
     "to": {"position": [-50, 68, 100]}},
    # 6 street level: traffic and people, as if nothing happened
    {"name": "street", "duration": 5, "camera": {"position": [9, 1.7, -205], "target": [-2, 3, -150], "fov": 50},
     "to": {"position": [9, 1.7, -201]}},
]

scene = {
    "version": "0.1",
    "meta": {"title": "Benchmark: live city (@RezAIT00, Claude Opus 5.6 one-shot)",
             "description": "Recreation of x.com/RezAIT00/status/2125584762710466881 in six beats (30 s at 30 fps): a golden-hour harbour city, a kaiju rising out of the sea, a flood charging up the avenue, the creature among the towers, a mech firing its beam, and traffic carrying on at street level."},
    "seed": 11,
    "canvas": {"width": 1920, "height": 1080, "fps": 30},
    "camera": {"fov": 50, "near": 0.2, "far": 3000},
    "shots": shots,
    "lighting": {"rig": None, "lights": {
        "sky": {"ambient": {"color": "#9ab4d8", "intensity": 0.7}},
        "sun": {"directional": {"color": "#ffc890", "intensity": 2.4, "direction": [-0.25, -0.32, -0.91], "cast_shadows": True}}},
        "shadows": {"softness": 2.0, "strength": 0.55}},
    "environment": {"background": {"sky": {"zenith": "#4a78b8", "horizon": "#f2c49a", "sun": {"azimuth": 165, "elevation": 14}, "clouds": {"coverage": 0.35}, "haze": 0.5}},
                    "fog": {"density": 0.0012}, "reflections": "sunset"},
    "post": {"bloom": 0.6, "bloom_radius": 0.6, "vignette": 0.25, "grain": 0.03, "tone_mapping": "agx", "msaa": 4,
             "grade": {"contrast": 1.06, "saturation": 1.08, "temperature": 0.12, "highlights": "#ffe0b8", "split": 0.2}},
    "textures": textures,
    "materials": materials,
    "prefabs": prefabs,
    "paths": paths,
    "nodes": N,
    "timeline": {"duration": DUR, "loop": "once", "tracks": tracks},
    "exports": {"x": {"preset": "x_16x9", "fps": 30, "duration": DUR, "seamless_loop": False},
                "poster": {"preset": "x_image", "frame_time": 8.5}},
}
json.dump(scene, open(sys.argv[1], "w"), indent=1)
