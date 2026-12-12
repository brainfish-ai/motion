#!/usr/bin/env python3
# gen_scene.py
# ASTRA 6.3 — miniature launch film, Seven Wonders final photography.
#
# Usage:
#     python3 gen_scene.py OUT_SCENE.json
#
# Python 3, standard library only.

import json
import math
import random
import sys
from pathlib import Path


# ===========================================================================
# Constants
# ===========================================================================

FPS = 30
FRAME_COUNT = 606
DURATION = FRAME_COUNT / FPS
BEAT = 0.48387
DOWNBEAT = 0.484
SEED = 630124
EPS = 0.001
BLUE = "#0066FF"
PI = math.pi
TAU = 2.0 * PI

rng = random.Random(SEED)

nodes = {}
materials = {}
textures = {}
tracks = {}
shots = {}
shot_list = []

WORLD_END = 18.4


# ===========================================================================
# Mathematics and time
# ===========================================================================

def beat(k):
    return round(DOWNBEAT + k * BEAT, 6)


def music(t):
    return (t - DOWNBEAT) / BEAT


def frame_at(t):
    return int(math.floor(t * FPS + 0.5))


def cut_at(k):
    return frame_at(beat(k))


def clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))


def mix(a, b, u):
    return a + (b - a) * u


def smooth(u):
    u = clamp(u)
    return u * u * (3.0 - 2.0 * u)


def ramp(x, a, b):
    return smooth((x - a) / (b - a))


def pulse(x, center, radius):
    q = abs(x - center) / radius
    if q >= 1.0:
        return 0.0
    return 0.5 + 0.5 * math.cos(PI * q)


def curve(x, points):
    if x <= points[0][0]:
        return points[0][1]
    for (a, va), (b, vb) in zip(points, points[1:]):
        if x <= b:
            return mix(va, vb, smooth((x - a) / (b - a)))
    return points[-1][1]


def radians(x):
    return math.radians(x)


def degrees(x):
    return math.degrees(x)


def clean(value):
    if isinstance(value, (tuple, list)):
        return [clean(x) for x in value]
    if isinstance(value, float):
        n = round(value, 6)
        return 0.0 if n == 0.0 else n
    return value


def add(a, b):
    return [a[i] + b[i] for i in range(3)]


def mul(a, s):
    return [v * s for v in a]


def uniform(s):
    s = max(EPS, s)
    return [s, s, s]


def positive_scale(s):
    return [max(EPS, float(x)) for x in s]


def clock(start, end, hz=24, extra=()):
    result = {round(start, 6), round(end, 6)}
    lo = math.ceil(start * hz - 1e-8)
    hi = math.floor(end * hz + 1e-8)

    for i in range(lo, hi + 1):
        result.add(round(i / hz, 6))

    for t in extra:
        if start <= t <= end:
            result.add(round(t, 6))

    return sorted(result)


def beat_clock(start, end, hz=24, extra=()):
    return clock(
        max(0.0, beat(start)),
        min(DURATION, beat(end)),
        hz,
        [beat(k) for k in extra],
    )


# ===========================================================================
# Scene construction
# ===========================================================================

def material(name, preset, color, **kwargs):
    assert name not in materials
    definition = {"preset": preset, "color": color}
    definition.update(kwargs)
    materials[name] = definition
    return name


def group(name, parent=None, p=(0, 0, 0), r=(0, 0, 0), s=(1, 1, 1)):
    assert name not in nodes, name

    item = {
        "transform": {
            "position": clean(p),
            "rotation": clean(r),
            "scale": clean(positive_scale(s)),
        }
    }

    if parent is not None:
        assert parent in nodes, parent
        item["parent"] = parent

    nodes[name] = item
    return name


def mesh(name, geometry, mat, parent=None, p=(0, 0, 0),
         r=(0, 0, 0), s=(1, 1, 1), cast=True, receive=True):
    assert mat in materials, mat
    group(name, parent, p, r, s)

    nodes[name]["mesh"] = {
        "geometry": geometry,
        "material": mat,
        "cast_shadows": cast,
        "receive_shadows": receive,
    }

    return name


def rb(name, parent, p, size, radius, mat,
       r=(0, 0, 0), cast=True, receive=True):
    radius = min(radius, min(size) * 0.499)

    return mesh(
        name,
        {"rounded_box": {"size": clean(size), "radius": clean(radius)}},
        mat, parent, p, r, cast=cast, receive=receive,
    )


def box(name, parent, p, size, mat, r=(0, 0, 0),
        cast=True, receive=True):
    return mesh(
        name,
        {"box": {"size": clean(size)}},
        mat, parent, p, r, cast=cast, receive=receive,
    )


def ball(name, parent, p, radius, mat, s=(1, 1, 1),
         segments=32, cast=True, receive=True):
    return mesh(
        name,
        {"sphere": {"radius": radius, "segments": segments}},
        mat, parent, p, s=s, cast=cast, receive=receive,
    )


def cyl(name, parent, p, radius, height, mat, r=(0, 0, 0),
        segments=36, cast=True, receive=True):
    return mesh(
        name,
        {
            "cylinder": {
                "radius": radius,
                "height": height,
                "segments": segments,
            }
        },
        mat, parent, p, r, cast=cast, receive=receive,
    )


def capsule(name, parent, p, radius, length, mat,
            r=(0, 0, 0), cast=True, receive=True):
    return mesh(
        name,
        {"capsule": {"radius": radius, "length": max(EPS, length)}},
        mat, parent, p, r, cast=cast, receive=receive,
    )


def cone(name, parent, p, radius, height, mat, r=(0, 0, 0)):
    return mesh(
        name,
        {
            "cone": {
                "radius": radius,
                "height": height,
                "segments": 32,
            }
        },
        mat, parent, p, r, cast=False, receive=False,
    )


def text(name, parent, content, p, size, depth, mat,
         font="display_black", align="center", spacing=0.0,
         r=(0, 0, 0)):
    assert mat in materials, mat

    group(name, parent, p, r)

    nodes[name]["text"] = {
        "content": content,
        "font": font,
        "size": size,
        "depth": depth,
        "align": align,
        "letter_spacing": spacing,
        "material": mat,
    }

    return name


def svg(name, parent, source, width, p=(0, 0, 0), r=(0, 0, 0)):
    assert source.startswith("<svg")
    assert source.endswith("</svg>")
    assert width > 0

    group(name, parent, p, r)

    # Native unlit vector artwork. The parent carries any dimensional
    # construction; the artwork itself retains its original proportions.
    nodes[name]["svg"] = {
        "src": source,
        "width": clean(width),
        "anchor": [0.5, 0.5],
    }

    return name


def set_opacity(name, value):
    nodes[name]["opacity"] = clean(clamp(value))


def track(target, prop, entries):
    assert target in nodes, target

    identifier = target + "__" + prop
    assert identifier not in tracks, identifier

    frames = []

    for entry in entries:
        t = round(float(entry[0]), 6)
        value = entry[1]
        easing = entry[2] if len(entry) > 2 else "linear"

        if not 0.0 <= t <= DURATION:
            continue

        if prop == "scale":
            value = positive_scale(value)
        elif prop == "opacity":
            value = clamp(value)

        frame = {
            "t": t,
            "value": clean(value),
            "easing": easing,
        }

        if frames and t == frames[-1]["t"]:
            frames[-1] = frame
        else:
            if frames:
                assert t > frames[-1]["t"], (target, prop, t)
            frames.append(frame)

    assert frames, identifier

    tracks[identifier] = {
        "target": target,
        "property": prop,
        "keyframes": frames,
    }

    if prop in ("position", "rotation", "scale"):
        nodes[target]["transform"][prop] = frames[0]["value"]
    elif prop == "opacity":
        nodes[target]["opacity"] = frames[0]["value"]


def sampled(target, prop, sample_times, fn):
    track(target, prop, [(t, fn(music(t))) for t in sample_times])


def beat_track(target, prop, entries):
    result = []

    for entry in entries:
        k = entry[0]
        value = entry[1]
        easing = entry[2] if len(entry) > 2 else "ease_in_out_sine"
        result.append((beat(k), value, easing))

    track(target, prop, result)


# ===========================================================================
# Native vector artwork
# ===========================================================================

OPENAI_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" '
    'viewBox="1.68 1.75 16.65 16.5">'
    '<path fill="#000000" d="M11.248 18.25q-.825 0-1.568-.314a4.3 4.3 0 0 1-1.32-.874 4 4 0 0 1-1.304.214 4 4 0 0 1-2.046-.544 4.27 4.27 0 0 1-1.518-1.485 4 4 0 0 1-.56-2.095q0-.48.131-1.04A4.4 4.4 0 0 1 2.04 10.71a4.07 4.07 0 0 1 .017-3.4 4.2 4.2 0 0 1 1.056-1.418 3.8 3.8 0 0 1 1.6-.842 3.9 3.9 0 0 1 .76-1.683q.593-.759 1.451-1.188a4.04 4.04 0 0 1 1.832-.429q.825 0 1.567.313.742.314 1.32.875a4 4 0 0 1 1.304-.215q1.106 0 2.046.545a4.14 4.14 0 0 1 1.501 1.485q.578.941.578 2.095 0 .48-.132 1.04.66.61 1.023 1.419.363.792.363 1.666 0 .892-.38 1.717a4.3 4.3 0 0 1-1.072 1.435 3.8 3.8 0 0 1-1.584.825 3.8 3.8 0 0 1-.775 1.683 4.06 4.06 0 0 1-1.436 1.188 4.04 4.04 0 0 1-1.832.429m-4.076-2.062q.825 0 1.435-.347l3.103-1.782a.36.36 0 0 0 .164-.313v-1.42L7.881 14.62a.67.67 0 0 1-.726 0l-3.118-1.798a.5.5 0 0 1-.017.115v.198q0 .841.396 1.551.413.693 1.139 1.089a3.2 3.2 0 0 0 1.617.412m.165-2.69a.4.4 0 0 0 .181.05q.083 0 .165-.05l1.238-.71-3.977-2.31a.7.7 0 0 1-.363-.643v-3.58q-.825.362-1.32 1.122a2.9 2.9 0 0 0-.495 1.65q0 .809.413 1.55.412.743 1.072 1.123zm3.91 3.663q.875 0 1.585-.396a2.96 2.96 0 0 0 1.534-2.64v-3.564a.32.32 0 0 0-.165-.297l-1.254-.726v4.604a.7.7 0 0 1-.363.643l-3.119 1.799a3 3 0 0 0 1.783.577m.627-6.039V8.878L10.01 7.822 8.129 8.878v2.244l1.881 1.056zM7.057 5.859a.7.7 0 0 1 .363-.644l3.119-1.798a3 3 0 0 0-1.782-.578q-.874 0-1.584.396A2.96 2.96 0 0 0 6.05 4.324a3.07 3.07 0 0 0-.396 1.551v3.547q0 .199.165.314l1.237.726zm8.383 7.887q.825-.364 1.303-1.123.495-.758.495-1.65a3.15 3.15 0 0 0-.412-1.55q-.413-.743-1.073-1.123l-3.086-1.782q-.099-.065-.181-.049a.3.3 0 0 0-.165.05l-1.238.692 3.993 2.327a.6.6 0 0 1 .264.264.64.64 0 0 1 .1.363zm-3.317-8.382a.63.63 0 0 1 .726 0l3.135 1.831v-.297q0-.792-.396-1.501a2.86 2.86 0 0 0-1.105-1.155q-.71-.43-1.65-.43-.825 0-1.436.347L8.294 5.941a.36.36 0 0 0-.165.314v1.418z"/>'
    '</svg>'
)

MOTION_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" '
    'role="img" aria-label="Motion SDK">'
    '<path fill="#8C8C8C" d="M2 16 L17 7 V25 Z"/>'
    '<circle fill="#171717" cx="20.5" cy="16" r="8.5"/>'
    '</svg>'
)

# The original spark occupies the central 24 units of a 48-unit insert.
# The outer annulus is the final printed gold keyline of the enamel face.
# It is a real solid-fill element, distinct from the gradient artwork.
# Its inner edge is clear of all four tips of the original spark.
GEMINI_SVG = (
    '<svg role="img" viewBox="-12 -12 48 48" '
    'xmlns="http://www.w3.org/2000/svg">'
    '<path fill="#E8B64F" fill-rule="evenodd" '
    'd="M-12 12 A24 24 0 1 0 36 12 A24 24 0 1 0 -12 12 Z '
    'M-11.60 12 A23.60 23.60 0 1 1 35.60 12 '
    'A23.60 23.60 0 1 1 -11.60 12 Z"/>'
    '<defs>'
    '<linearGradient id="geminiBlue" x1="0%" y1="0%" x2="88%" y2="100%">'
    '<stop offset="0%" stop-color="#1C69FF"/>'
    '<stop offset="38%" stop-color="#1C69FF"/>'
    '<stop offset="78%" stop-color="#4796E3"/>'
    '<stop offset="100%" stop-color="#9177C7"/>'
    '</linearGradient>'
    '</defs>'
    '<g transform="translate(0 -6.227848)">'
    '<path fill="url(#geminiBlue)" d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81"/>'
    '</g>'
    '</svg>'
)

ANTHROPIC_SVG = (
    '<svg role="img" viewBox="0 0 24 24" '
    'xmlns="http://www.w3.org/2000/svg">'
    '<path fill="#141413" d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z"/>'
    '</svg>'
)

DEEPSEEK_SVG = (
    '<svg role="img" viewBox="0 0 24 24" '
    'xmlns="http://www.w3.org/2000/svg">'
    '<path fill="#FFFFFF" d="M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45"/>'
    '</svg>'
)

# The authentic M is a seven-column grid with five occupied rows.
# The empty rows above and below preserve the original 24-unit viewBox
# proportions. One grid unit is exactly 24 / 7 original artwork units.
#
# Independent rectangular cells keep the two feet separate. No compound
# polygon crosses the negative spaces and no gradient interpolation is
# required between the five flat printed colours.

MISTRAL_GRID = (
    ("#FFD800", "0100010"),
    ("#FFAF00", "0110110"),
    ("#FF8205", "0111110"),
    ("#FA500F", "0101010"),
    ("#E10500", "1110111"),
)


def mistral_artwork():
    parts = [
        '<svg role="img" viewBox="0 0 7 7" '
        'xmlns="http://www.w3.org/2000/svg">',
    ]

    for row, (colour, cells) in enumerate(MISTRAL_GRID, 1):
        assert len(cells) == 7

        for column, occupied in enumerate(cells):
            if occupied == "1":
                parts.append(
                    '<rect x="%d" y="%d" width="1" height="1" fill="%s"/>'
                    % (column, row, colour)
                )

    parts.append('</svg>')
    return "".join(parts)


MISTRAL_SVG = mistral_artwork()


# ===========================================================================
# Material library
# ===========================================================================

# The whites have deliberately different tonal values. The helmet is the
# brightest large lit surface; the ground plane is cooler and more diffuse.

material(
    "porcelain", "ceramic", "#EAF0F7",
    roughness=0.215, metalness=0.035,
    clearcoat=0.65, clearcoat_roughness=0.12, specular=0.62,
)

material(
    "pearl", "ceramic", "#CAD9EC",
    roughness=0.275, metalness=0.045,
    clearcoat=0.48, clearcoat_roughness=0.17,
)

material(
    "tile_white", "ceramic", "#DCE8F5",
    roughness=0.355, metalness=0.025,
    clearcoat=0.32, clearcoat_roughness=0.22,
)

material(
    "tile_edge", "ceramic", "#AFC6E0",
    roughness=0.34, clearcoat=0.28,
)

material(
    "cobalt", "brushed_metal", "#003CB8",
    metalness=0.66, roughness=0.26,
    clearcoat=0.23, clearcoat_roughness=0.16,
    specular=0.43,
)

material(
    "blue_enamel", "ceramic", "#004AC7",
    metalness=0.30, roughness=0.235,
    clearcoat=0.35, clearcoat_roughness=0.15,
    specular=0.44,
)

material(
    "ink_blue", "brushed_metal", "#00245F",
    metalness=0.58, roughness=0.285,
    clearcoat=0.22,
)

material(
    "gasket", "matte_clay", "#101E30",
    roughness=0.46, metalness=0.22,
)

material(
    "mechanism", "brushed_metal", "#2C4058",
    metalness=0.79, roughness=0.285,
)

material(
    "visor", "glossy_plastic", "#030A14",
    roughness=0.105, metalness=0.26,
    clearcoat=0.89, clearcoat_roughness=0.06,
    specular=0.68,
)

material(
    "visor_rim", "brushed_metal", "#15263D",
    metalness=0.78, roughness=0.20,
    clearcoat=0.39,
)

material(
    "brass", "gold", "#ED9E18",
    metalness=0.91, roughness=0.225,
    clearcoat=0.21,
)

material(
    "champagne", "gold", "#FFD16A",
    metalness=0.85, roughness=0.185,
    clearcoat=0.28,
)

material(
    "sculpture_gold", "gold", "#F2C14E",
    metalness=1.0, roughness=0.165,
    clearcoat=0.24, clearcoat_roughness=0.095,
    specular=0.78,
    emissive="#FFDC60", emissive_intensity=0.42,
)

# The small opening numerals are seen almost straight-on. Their dedicated
# warmer gold finish keeps the face luminous without changing the larger
# reflective sculpture on the summit.
material(
    "badge_gold", "gold", "#FFD064",
    metalness=0.88, roughness=0.195,
    clearcoat=0.25, clearcoat_roughness=0.11,
    specular=0.74,
    emissive="#FFD15A", emissive_intensity=0.71,
)

material(
    "coin_recess", "gold", "#AD5709",
    metalness=0.78, roughness=0.32,
)

# Lit rims frame colour-stable enamel inserts. The recessed faces remain
# legible as their polished metal surrounds catch the moving studio key.
material("coin_milk", "ceramic", "#FFFEFA", unlit=True)
material("coin_ivory", "ceramic", "#F0EEE6", unlit=True)
material("coin_ocean", "ceramic", "#4D6BFE", unlit=True)
material("coin_onyx", "ceramic", "#171717", unlit=True)
material("coin_ink", "matte_clay", "#141413", unlit=True)
material("coin_chalk", "matte_clay", "#FFFFFF", unlit=True)

material(
    "badge_porcelain", "ceramic", "#FFFFFF",
    roughness=0.29, metalness=0.015,
    clearcoat=0.36, clearcoat_roughness=0.17,
)

material(
    "chrome", "chrome", "#D9E8F8",
    metalness=0.98, roughness=0.155,
)

material(
    "eye_light", "glossy_plastic", "#45E3FF",
    roughness=0.20, emissive="#0BCCFF",
    emissive_intensity=2.15, clearcoat=0.27,
)

material(
    "signal_light", "ceramic", "#86E6FF",
    roughness=0.21, emissive="#1AC8FF",
    emissive_intensity=1.7,
)

material(
    "jet_blue", "glossy_plastic", "#008ADF",
    emissive="#008BFF", emissive_intensity=1.85,
    roughness=0.21, double_sided=True,
)

material(
    "jet_aqua", "glossy_plastic", "#33DDFF",
    emissive="#20C9FF", emissive_intensity=2.0,
    roughness=0.20, double_sided=True,
)

material(
    "jet_core", "ceramic", "#D9FAFF",
    emissive="#82E7FF", emissive_intensity=2.3,
    roughness=0.16, double_sided=True,
)

material(
    "cloud", "matte_clay", "#E8F1FA",
    roughness=0.86, sheen=0.095,
    sheen_color="#CDDEEF",
)

material(
    "cloud_shadow", "matte_clay", "#C2D9EE",
    roughness=0.89, sheen=0.065,
)

material(
    "confetti_white", "ceramic", "#F5FAFF",
    roughness=0.31, clearcoat=0.29,
)

# Soft contact layers are ordinary flattened geometry. They do not cast
# secondary shadows, and never follow the pilot into open air.
material("contact_soft", "matte_clay", "#304A70", unlit=True)
material("contact_dense", "matte_clay", "#10233D", unlit=True)

# The paper has its own white radiance reserve. No studio light is needed
# to make the editorial background white.
material(
    "card_white", "matte_clay", "#FFFFFF",
    unlit=True, emissive="#FFFFFF", emissive_intensity=1.0,
)

material("card_black", "matte_clay", "#000000", unlit=True)
material("card_grey", "matte_clay", "#303030", unlit=True)


# ===========================================================================
# Photographic scenery library
# ===========================================================================

# The seven photographs share a native 1344 x 756 composition. Each is
# loaded once and may be reused by independently positioned scenery
# planes without duplicating the source texture.

WONDER_FILES = {
    1: "1_great_wall.jpg",
    2: "2_petra.jpg",
    3: "3_colosseum.jpg",
    4: "4_chichen_itza.jpg",
    5: "5_machu_picchu.jpg",
    6: "6_taj_mahal.jpg",
    7: "7_christ_redeemer.jpg",
}

WONDER_NAMES = {
    1: "great_wall",
    2: "petra",
    3: "colosseum",
    4: "chichen_itza",
    5: "machu_picchu",
    6: "taj_mahal",
    7: "rio",
}

PHOTO_ASPECT = 1344.0 / 756.0
PHOTO_BASE_HEIGHT = 90.0
PHOTO_BASE_WIDTH = PHOTO_BASE_HEIGHT * PHOTO_ASPECT

for wonder_id, filename in WONDER_FILES.items():
    texture_id = "nb3_" + WONDER_NAMES[wonder_id]

    textures[texture_id] = {
        "src": "nb3_wonders/" + filename,
        "size": 2048,
    }

    material(
        "photo_" + WONDER_NAMES[wonder_id],
        "matte_clay", "#FFFFFF",
        unlit=True,
        map={"texture": texture_id},
    )

# Every photographic surface uses one of the seven shared materials.
# No additional atmospheric sheet, colour wash or photographic overlay
# is required. The source photography supplies its own aerial perspective.


# ===========================================================================
# Runway and flight geography
# ===========================================================================

RUN_START = 2.55
RUN_STOP = 4.05
RUN_LENGTH = 1.62

STEP_A_X = 6.18
STEP_B_X = 9.92
PAD_X = 13.70
PAD_Y = 1.16

LAUNCH = 10.84
APOGEE = 13.76
FLIGHT_SPEED = 1.52
BRAKE = 26.0
LANDING = 28.0

END_X = PAD_X + FLIGHT_SPEED * (BRAKE - LAUNCH + 1.0)
END_Y = 4.02
END_CENTER = END_X + 2.04
NUMBER_X = END_X + 4.48

SURFACES = {
    "harbour": (0.0, 0.021, 6.7, 0.0),
    "step_a": (0.43, 0.068, 5.35, 0.8),
    "step_b": (0.83, 0.060, 5.9, 2.3),
    "spring": (PAD_Y, 0.041, 6.2, 1.65),
    "summit": (END_Y, 0.030, 7.9, 0.25),
}

JUMPS = [
    (4.32, 6.0, RUN_LENGTH, STEP_A_X, 0.0, 0.24, 1.53),
    (6.40, 8.0, STEP_A_X, STEP_B_X, 0.24, -0.29, 1.57),
    (8.39, 10.0, STEP_B_X, PAD_X, -0.29, 0.0, 1.49),
]

# Lab, pickup beat, owning shot, nominal camera azimuth at contact.
# Each approach and its complete collection pop live inside one shot.
LAB_RUN = (
    ("Gemini", 7, 3, 3.5),
    ("Anthropic", 13, 6, -23.3),
    ("DeepSeek", 16, 7, -13.0),
    ("Mistral", 20, 8, 30.0),
)

coin_beats = [entry[1] for entry in LAB_RUN]

COIN_APPROACH = 1.86
COIN_SETTLE = 0.28
COIN_POP = 0.30

COIN_ART = {
    # Artwork, enamel, lettering, SVG width, optical centre, type size.
    # Gemini's expanded insert retains a 0.790 m spark inside its border.
    "Gemini": (
        GEMINI_SVG, "coin_milk", "coin_ink", 1.580, 0.000, 0.226,
    ),
    "Anthropic": (
        ANTHROPIC_SVG, "coin_ivory", "coin_ink", 0.895, 0.195, 0.180,
    ),
    "DeepSeek": (
        DEEPSEEK_SVG, "coin_ocean", "coin_chalk", 0.930, 0.205, 0.173,
    ),
    "Mistral": (
        MISTRAL_SVG, "coin_onyx", "coin_chalk", 0.915, 0.195, 0.214,
    ),
}

COIN_LABEL_Y = {
    "Gemini": -0.366,
    "Anthropic": -0.340,
    "DeepSeek": -0.325,
    "Mistral": -0.354,
}

# The ascent is the widest collecting shot. Give its longer word a
# larger physical disc rather than condensing or stretching its type.
COIN_SIZE = {
    "Gemini": 1.000,
    "Anthropic": 1.115,
    "DeepSeek": 1.000,
    "Mistral": 1.000,
}


def surface(name, b):
    h, amplitude, period, phase = SURFACES[name]
    t = DOWNBEAT + BEAT * b
    return h + amplitude * math.sin(TAU * t / period + phase)


def compression(b):
    return curve(b, [
        (-2, 0.0),
        (JUMPS[-1][1], 0.0),
        (10.18, -0.205),
        (10.37, -0.158),
        (10.60, -0.273),
        (10.84, 0.132),
        (11.08, -0.061),
        (11.32, 0.033),
        (11.57, -0.015),
        (11.86, 0.0),
    ])


def pad_top(b):
    return surface("spring", b) + compression(b)


def runway_progress(b):
    u = clamp((b - RUN_START) / (RUN_STOP - RUN_START))
    return 0.67 * u + 0.33 * smooth(u)


def jump_height(i, b):
    a, end, x0, x1, z0, z1, height = JUMPS[i]

    u = clamp((b - a) / (end - a))
    origin = ("harbour", "step_a", "step_b")[i]
    destination = ("step_a", "step_b", "spring")[i]

    y0 = surface(origin, a)
    y1 = (
        pad_top(end)
        if destination == "spring"
        else surface(destination, end)
    )

    return mix(y0, y1, u) + 4.0 * height * u * (1.0 - u)


def flight_x(b):
    if b <= BRAKE:
        return PAD_X + FLIGHT_SPEED * (b - LAUNCH)

    u = clamp((b - BRAKE) / (LANDING - BRAKE))

    return (
        PAD_X
        + FLIGHT_SPEED * (BRAKE - LAUNCH)
        + FLIGHT_SPEED * 2.0 * (u - 0.5 * u * u)
    )


def flight_y(b):
    if b <= APOGEE:
        u = clamp((b - LAUNCH) / (APOGEE - LAUNCH))
        return mix(pad_top(LAUNCH), 6.43, 1.0 - (1.0 - u) ** 2)

    if b < 24.0:
        return curve(b, [
            (APOGEE, 6.43),
            (15.4, 6.17),
            (16.8, 6.54),
            (18.35, 6.13),
            (20.0, 6.63),
            (21.5, 6.31),
            (22.75, 6.53),
            (24.0, 6.19),
        ])

    u = clamp((b - 24.0) / 4.0)
    end = surface("summit", LANDING)

    return (
        mix(6.19, end, 0.23 * u + 0.77 * u * u)
        + 0.105 * math.sin(PI * u)
    )


def flight_z(b):
    return curve(b, [
        (LAUNCH, 0.0),
        (13.8, -0.55),
        (17.0, 0.86),
        (19.2, 0.30),
        (22.65, -1.08),
        (25.0, -0.48),
        (28.0, 0.0),
    ])


def path(b):
    if b < JUMPS[0][0]:
        return [
            RUN_LENGTH * runway_progress(b),
            surface("harbour", b),
            0.0,
        ]

    for i, jump in enumerate(JUMPS):
        a, end, x0, x1, z0, z1, height = jump

        if b < a:
            return [
                x0,
                surface(("harbour", "step_a", "step_b")[i], b),
                z0,
            ]

        if a <= b < end:
            u = (b - a) / (end - a)

            return [
                mix(x0, x1, u),
                jump_height(i, b),
                mix(z0, z1, smooth(u)),
            ]

    if b < LAUNCH:
        return [PAD_X, pad_top(b), 0.0]

    if b < LANDING:
        return [flight_x(b), flight_y(b), flight_z(b)]

    return [END_X, surface("summit", b), 0.0]


def hop_state(b):
    for i, jump in enumerate(JUMPS):
        a, end = jump[:2]
        if a < b < end:
            u = (b - a) / (end - a)
            return i, u, math.sin(PI * u)

    return -1, 0.0, 0.0


# ===========================================================================
# Floating ceramic architecture
# ===========================================================================

drift_clock = clock(0.0, WORLD_END, 12)


def island_root(name, x, z, kind):
    group(name, p=(x, SURFACES[kind][0], z))

    sampled(
        name, "position", drift_clock,
        lambda b: [x, surface(kind, b), z],
    )

    return name


def lower_hull(name, parent, width, depth, top=-0.24):
    rb(
        name + "_blue_band", parent,
        (0, top - 0.087, 0),
        (width - 0.05, 0.174, depth - 0.05),
        0.084, "cobalt",
    )

    rb(
        name + "_gold_line", parent,
        (0, top - 0.198, 0),
        (width - 0.12, 0.048, depth - 0.12),
        0.023, "champagne",
    )

    rb(
        name + "_hull", parent,
        (0, top - 0.406, 0),
        (width - 0.21, 0.368, depth - 0.21),
        0.172, "tile_edge",
    )

    rb(
        name + "_keel", parent,
        (0, top - 0.668, 0),
        (width * 0.74, 0.156, depth * 0.74),
        0.076, "ink_blue",
    )

    rb(
        name + "_under_panel", parent,
        (0, top - 0.774, 0),
        (width * 0.54, 0.056, depth * 0.54),
        0.027, "pearl",
    )


def deck(name, parent, width, depth, pieces):
    gap = 0.023
    available = width - (len(pieces) - 1) * gap
    total = sum(pieces)
    x = -width * 0.5

    for i, part in enumerate(pieces):
        w = available * part / total

        rb(
            name + "_tile_%02d" % i, parent,
            (x + w * 0.5, -0.12, 0),
            (w, 0.24, depth),
            0.109, "tile_white",
        )

        x += w + gap


def front_index(name, parent, depth, width=0.82):
    z = (depth - 0.21) * 0.5

    rb(
        name + "_socket", parent,
        (0, -0.635, z + 0.016),
        (width, 0.148, 0.037),
        0.017, "ink_blue",
    )

    for i in range(3):
        rb(
            name + "_index_%02d" % i, parent,
            ((i - 1) * width * 0.24, -0.635, z + 0.039),
            (width * 0.13, 0.051, 0.012),
            0.005,
            "champagne" if i == 2 else "porcelain",
            cast=False,
        )


def eyelet(name, parent, x, z):
    cyl(
        name + "_rim", parent,
        (x, 0.008, z),
        0.091, 0.016, "brass",
        segments=28, cast=False,
    )

    cyl(
        name + "_core", parent,
        (x, 0.019, z),
        0.047, 0.006, "pearl",
        segments=24, cast=False,
    )


def contact_oval(name, parent, x, z, sx, sz, opacity,
                 dense=False, level=0.003):
    mat = "contact_dense" if dense else "contact_soft"

    item = cyl(
        name, parent, (x, level, z),
        1.0, 0.002, mat,
        segments=40, cast=False, receive=False,
    )

    nodes[item]["transform"]["scale"] = clean([sx, 1.0, sz])
    set_opacity(item, opacity)

    return item


# Opening island. The broad centre tile carries the pilot and the runway.
# The 6.3 enamel plaque is an actual miniature object on its own shoe.

HARBOUR_CENTER = 0.34

harbour = island_root("harbour", HARBOUR_CENTER, 0.0, "harbour")

lower_hull("harbour", harbour, 5.94, 4.32)
deck("harbour", harbour, 5.94, 4.32, [1.01, 3.61, 1.32])
front_index("harbour", harbour, 4.32, 1.04)

for side in (-1, 1):
    for fore in (-1, 1):
        eyelet(
            "harbour_bolt_%s_%s" % (side, fore),
            harbour, side * 2.61, fore * 1.83,
        )

    rb(
        "harbour_inlay_%s" % side, harbour,
        (side * 2.25, 0.008, 0.18),
        (0.098, 0.016, 1.63),
        0.007, "cobalt", cast=False,
    )

for i in range(3):
    rb(
        "harbour_lane_%02d" % i, harbour,
        (0.1 + i * 0.23, 0.007, -1.63),
        (0.122, 0.014, 0.30),
        0.006, "brass" if i == 2 else "cobalt",
        (0, 24, 0), cast=False,
    )

badge = group(
    "harbour_number_badge", harbour,
    (1.74, 0, -1.31), (0, 13, 0),
)

contact_oval(
    "badge_foot_shadow", badge,
    0.085, -0.045, 1.115, 0.435, 0.245,
)

rb(
    "badge_foot", badge, (0, 0.067, 0),
    (1.93, 0.134, 0.58), 0.063, "ink_blue",
)

rb(
    "badge_foot_gold", badge, (0, 0.151, 0),
    (1.83, 0.034, 0.51), 0.016, "champagne",
)

rb(
    "badge_backplate", badge, (0, 0.660, -0.025),
    (1.78, 0.984, 0.263), 0.126, "cobalt",
)

rb(
    "badge_face", badge, (0, 0.664, 0.115),
    (1.644, 0.856, 0.045), 0.022, "ink_blue",
)

text(
    "badge_numerals", badge, "6.3",
    (0, 0.668, 0.154), 0.632, 0.084,
    "badge_gold", "display_black", "center", -0.035,
)


# A circular porcelain crown shares the plaque's mounting shoe.
# Its centre is in the clear right-hand field of the opening composition.
# It inherits the island drift, but never the puppet's squash or heading.

rb(
    "badge_crown_saddle", badge, (0, 1.235, -0.058),
    (0.540, 0.310, 0.190), 0.085, "cobalt",
)

rb(
    "badge_crown_saddle_trim", badge, (0, 1.184, 0.045),
    (0.425, 0.062, 0.032), 0.015, "champagne",
    cast=False,
)

crown = group(
    "harbour_openai_crown", badge,
    (0, 1.987, -0.018),
)

cyl(
    "badge_crown_back", crown, (0, 0, -0.056),
    0.787, 0.179, "cobalt",
    (90, 0, 0), segments=64,
)

cyl(
    "badge_crown_gilt", crown, (0, 0, 0.048),
    0.774, 0.052, "champagne",
    (90, 0, 0), segments=64,
)

cyl(
    "badge_crown_seal", crown, (0, 0, 0.079),
    0.738, 0.022, "ink_blue",
    (90, 0, 0), segments=64,
)

cyl(
    "badge_crown_ceramic", crown, (0, 0, 0.102),
    0.720, 0.038, "badge_porcelain",
    (90, 0, 0), segments=64,
)

# A thin white enamel insert inside the lit porcelain lip keeps the black
# blossom crisp in the thumbnail, including the small negative spaces.
cyl(
    "badge_crown_enamel", crown, (0, 0, 0.124),
    0.689, 0.010, "coin_milk",
    (90, 0, 0), segments=64, cast=False, receive=False,
)

opening_blossom = svg(
    "harbour_openai_blossom", crown,
    OPENAI_SVG, 1.095, (0, 0, 0.135),
)

# The miniature sign retires into its mounting point as the pilot
# leaves the harbour. The first pickup then has a clean field instead
# of a second partly cropped circular emblem at the left frame edge.
# Uniform scale preserves the geometry of the blossom and the numerals.
beat_track(badge, "scale", [
    (4.30, uniform(1.0), "linear"),
    (4.43, uniform(1.025), "ease_out_quad"),
    (4.99, uniform(EPS), "ease_in_cubic"),
])

beat_track(badge, "opacity", [
    (4.30, 1.0, "linear"),
    (4.83, 1.0, "linear"),
    (4.99, 0.0, "ease_in_cubic"),
])


# Two intervening tile islands.

step_a = island_root("step_a", STEP_A_X, 0.24, "step_a")
step_b = island_root("step_b", STEP_B_X, -0.29, "step_b")

for index, platform in enumerate((step_a, step_b)):
    w = 2.50 if index == 0 else 2.40
    d = 2.43 if index == 0 else 2.34

    lower_hull(platform, platform, w, d)
    deck(platform, platform, w, d, [1.0])
    front_index(platform, platform, d, 0.65)

    for sign in (-1, 1):
        rb(
            platform + "_lane_%s" % sign,
            platform, (sign * 0.917, 0.008, 0),
            (0.093, 0.016, 1.29),
            0.007, "blue_enamel", cast=False,
        )

        eyelet(
            platform + "_rivet_%s" % sign,
            platform, sign * 0.917, 0.88,
        )


# ===========================================================================
# Spring assembly
# ===========================================================================

spring = island_root("spring_island", PAD_X, 0.0, "spring")

rb(
    "spring_housing", spring, (0, -1.094, 0),
    (3.24, 0.42, 3.12), 0.202, "tile_white",
)

rb(
    "spring_housing_band", spring, (0, -1.392, 0),
    (3.09, 0.176, 2.98), 0.085, "cobalt",
)

rb(
    "spring_housing_keel", spring, (0, -1.607, 0),
    (2.62, 0.254, 2.51), 0.122, "pearl",
)

rb(
    "spring_gilt_foot", spring, (0, -1.775, 0),
    (2.01, 0.082, 1.92), 0.039, "brass",
)

cyl(
    "spring_well", spring, (0, -0.845, 0),
    1.19, 0.078, "ink_blue", segments=48,
)

cyl(
    "spring_lower_bearing", spring, (0, -0.777, 0),
    0.98, 0.058, "chrome", segments=40,
)

spring_clock = clock(
    0.0, WORLD_END, 30,
    [beat(k) for k in (
        JUMPS[-1][1], 10.18, 10.37, 10.60, 10.84,
        11.08, 11.32, 11.57, 11.86,
    )],
)

piston = group("spring_piston", spring)

sampled(
    piston, "position", spring_clock,
    lambda b: [0, compression(b), 0],
)

# The top is a continuous circular surface. The cylinder layers stop at
# exactly y=0, the same contact plane used by the animated shoe soles.

cyl(
    "spring_cap_face", piston, (0, -0.038, 0),
    1.245, 0.076, "blue_enamel", segments=48,
)

cyl(
    "spring_cap_body", piston, (0, -0.153, 0),
    1.265, 0.154, "cobalt", segments=48,
)

cyl(
    "spring_cap_gold", piston, (0, -0.258, 0),
    1.237, 0.056, "champagne", segments=48,
)

cyl(
    "spring_cap_under", piston, (0, -0.312, 0),
    1.124, 0.052, "ink_blue", segments=48,
)

# A dotted porcelain perimeter replaces the upright hoops in the first pass.
# All dots are outside the boot contact area.

for i in range(12):
    a = TAU * i / 12.0

    cyl(
        "spring_perimeter_%02d" % i, piston,
        (1.062 * math.cos(a), 0.006, 1.062 * math.sin(a)),
        0.037 if i % 3 else 0.056, 0.012,
        "champagne" if i % 3 == 0 else "porcelain",
        segments=24, cast=False,
    )

# Telescoping chrome spindle and three broad spring flanges.

shaft = cyl(
    "spring_sliding_shaft", spring, (0, -0.54, 0),
    0.393, 1.0, "chrome", segments=36,
)

sampled(
    shaft, "position", spring_clock,
    lambda b: [0, (-0.749 - 0.338 + compression(b)) * 0.5, 0],
)

sampled(
    shaft, "scale", spring_clock,
    lambda b: [1, 0.411 + compression(b), 1],
)

for i in range(3):
    flange = cyl(
        "spring_flange_%02d" % i, spring,
        (0, -0.5, 0), 0.795, 0.043,
        "brass" if i != 1 else "chrome",
        segments=40,
    )

    f = (i + 1.0) / 4.0

    sampled(
        flange, "position", spring_clock,
        lambda b, f=f: [
            0, mix(-0.748, -0.338 + compression(b), f), 0,
        ],
    )

for sx in (-1, 1):
    for sz in (-1, 1):
        cyl(
            "spring_fastener_%s_%s" % (sx, sz), spring,
            (sx * 1.286, -0.866, sz * 1.225),
            0.075, 0.036, "brass", segments=24,
        )


# ===========================================================================
# Summit and sculptural numerals
# ===========================================================================

SUMMIT_W = 9.68
SUMMIT_D = 4.48

summit = island_root("summit", END_CENTER, 0.0, "summit")

lower_hull("summit", summit, SUMMIT_W, SUMMIT_D)

deck(
    "summit", summit, SUMMIT_W, SUMMIT_D,
    [1.22, 3.69, 4.77],
)

front_index("summit", summit, SUMMIT_D, 1.19)

for sx in (-1, 1):
    for sz in (-1, 1):
        eyelet(
            "summit_bolt_%s_%s" % (sx, sz),
            summit, sx * 4.49, sz * 1.90,
        )

for i in range(3):
    rb(
        "summit_runway_%02d" % i, summit,
        (-4.08 + 0.245 * i, 0.007, -1.52),
        (0.134, 0.014, 0.34),
        0.006,
        "brass" if i == 2 else "cobalt",
        (0, 24, 0), cast=False,
    )

# A set of shallow corner markers replaces the oversized landing hoop.

for sx in (-1, 1):
    for sz in (-1, 1):
        rb(
            "landing_mark_%s_%s" % (sx, sz), summit,
            (END_X - END_CENTER + sx * 1.08, 0.006, sz * 0.94),
            (0.285, 0.012, 0.057), 0.005,
            "champagne", (0, sx * sz * 34, 0), cast=False,
        )

plinth = group(
    "number_plinth", summit,
    (NUMBER_X - END_CENTER, 0, -0.56),
)

# Broad lateral occlusion beneath the ceramic foundation.
# Both layers remain entirely inside the summit deck.
contact_oval(
    "plinth_contact", plinth,
    0.025, -0.055, 2.385, 1.155, 0.235,
    level=0.003,
)

plinth_shadow_core = rb(
    "plinth_contact_core", plinth,
    (0.018, 0.0055, -0.035),
    (4.748, 0.003, 2.025),
    0.0014, "contact_dense",
    cast=False, receive=False,
)

set_opacity(plinth_shadow_core, 0.175)

rb(
    "plinth_lower", plinth, (0, 0.092, 0),
    (4.63, 0.184, 1.88), 0.089, "pearl",
)

rb(
    "plinth_gold_line", plinth, (0, 0.208, 0),
    (4.49, 0.048, 1.76), 0.023, "brass",
)

rb(
    "plinth_main", plinth, (0, 0.357, 0),
    (4.42, 0.25, 1.69), 0.12, "porcelain",
)

rb(
    "plinth_cobalt_shoe", plinth, (0, 0.528, 0),
    (4.30, 0.092, 1.48), 0.044, "cobalt",
)

rb(
    "plinth_dark_reveal", plinth, (0, 0.593, 0),
    (4.23, 0.038, 1.31), 0.018, "ink_blue",
)

# A small turn reveals the polished extrusion even in the final
# near-frontal lock-up. The mounting shoe remains square to the island.
number_mount = group(
    "number_mount", plinth,
    (0, 0, -0.045), (0, -5.0, 0),
)

text(
    "sculpture_6_3", number_mount, "6.3",
    (0, 1.574, 0),
    1.925, 0.48, "sculpture_gold",
    "display_black", "center", -0.035,
)

# The upper surface of the dark mounting shoe is y=0.612.
# Localized occlusion connects each gold form to that surface.
for label, x, width, depth in (
    ("six", -1.215, 0.685, 0.308),
    ("point", 0.005, 0.286, 0.265),
    ("three", 1.205, 0.655, 0.308),
):
    contact_oval(
        "numeral_contact_" + label,
        number_mount,
        x + 0.036, 0.045,
        width, depth, 0.345,
        dense=True, level=0.615,
    )

for side in (-1, 1):
    cyl(
        "plinth_pin_%s" % side, plinth,
        (side * 1.94, 0.355, 0.853),
        0.046, 0.018, "champagne",
        (90, 0, 0), segments=24,
    )


# ===========================================================================
# Astra — articulated pilot
# ===========================================================================

pilot = group("astra_path")
weight = group("astra_weight", pilot)
facing = group("astra_heading", weight)

pelvis = group("astra_pelvis", facing, (0, 0.65, 0))
spine = group("astra_spine", pelvis)
head = group("astra_head", spine, (0, 0.774, 0))

# White pressure shell, dark pressure seal, and cobalt waist.

rb(
    "torso_pressure_shell", spine, (0, 0.286, -0.006),
    (0.87, 0.725, 0.626), 0.276, "gasket",
)

rb(
    "torso_ceramic_front", spine, (0, 0.344, 0.048),
    (0.908, 0.685, 0.604), 0.27, "porcelain",
)

rb(
    "torso_waist", spine, (0, 0.022, 0),
    (0.779, 0.148, 0.558), 0.071, "cobalt",
)

rb(
    "torso_waist_trim", spine, (0, 0.106, 0.012),
    (0.749, 0.032, 0.524), 0.015, "champagne",
)

cyl(
    "neck_bearing", spine, (0, 0.700, 0),
    0.296, 0.126, "mechanism",
)

cyl(
    "neck_seal", spine, (0, 0.755, 0),
    0.335, 0.054, "chrome",
)

rb(
    "chest_instrument", spine, (0, 0.331, 0.348),
    (0.40, 0.213, 0.051), 0.025, "cobalt",
)

rb(
    "chest_instrument_inner", spine, (0, 0.334, 0.376),
    (0.294, 0.107, 0.016), 0.007, "ink_blue",
)

for i in range(3):
    rb(
        "chest_contact_%02d" % i, spine,
        ((i - 1) * 0.079, 0.333, 0.390),
        (0.037, 0.059, 0.012), 0.005,
        "champagne" if i < 2 else "signal_light",
        cast=False,
    )


# Helmet and lens.

rb(
    "helmet_shell", head, (0, 0.550, -0.018),
    (1.896, 1.277, 1.344), 0.443, "porcelain",
)

rb(
    "helmet_rear_panel", head, (0, 0.548, -0.405),
    (1.659, 1.049, 0.652), 0.319, "pearl",
)

rb(
    "helmet_lens_carrier", head, (0, 0.528, 0.300),
    (1.831, 1.076, 0.794), 0.362, "visor_rim",
)

rb(
    "helmet_lens", head, (0, 0.532, 0.346),
    (1.766, 1.008, 0.802), 0.349, "visor",
)

rb(
    "helmet_chin_lock", head, (0, -0.015, 0.501),
    (0.257, 0.086, 0.149), 0.041, "brass",
)

rb(
    "helmet_chin_inset", head, (0, -0.019, 0.578),
    (0.112, 0.025, 0.010), 0.004,
    "ink_blue", cast=False,
)

# Concentric machined discs create a flush side pod without any gold
# geometry projecting outward past the ear.

for side, tag in ((-1, "L"), (1, "R")):
    ear = group(
        "ear_" + tag, head,
        (side * 0.923, 0.541, -0.060),
    )

    cyl(
        "ear_bearing_" + tag, ear,
        (side * 0.014, 0, 0),
        0.373, 0.119, "gasket", (0, 0, 90),
    )

    cyl(
        "ear_bezel_" + tag, ear,
        (side * 0.092, 0, 0),
        0.342, 0.091, "cobalt", (0, 0, 90),
    )

    cyl(
        "ear_gold_seat_" + tag, ear,
        (side * 0.152, 0, 0),
        0.257, 0.030, "brass", (0, 0, 90),
    )

    cyl(
        "ear_porcelain_" + tag, ear,
        (side * 0.181, 0, 0),
        0.221, 0.028, "porcelain", (0, 0, 90),
    )

    cyl(
        "ear_button_" + tag, ear,
        (side * 0.205, 0, 0),
        0.099, 0.022, "ink_blue",
        (0, 0, 90), segments=28,
    )

    cyl(
        "ear_button_gold_" + tag, ear,
        (side * 0.219, 0, 0),
        0.045, 0.012, "champagne",
        (0, 0, 90), segments=24,
    )


# ===========================================================================
# Eyes — fixed visor surface mount, separate gaze and expression pivots
# ===========================================================================

# The glass front is z = 0.346 + 0.802 / 2 = 0.747.
# Its vertical centre is y = 0.532.
#
# Never animate the absolute mount. The animated node below it is a
# relative gaze offset, so it cannot lose the lens-centre offset.

LENS_FRONT = 0.747
EYE_MOUNT_Y = 0.576

eye_mount = group(
    "visor_eye_mount", head,
    (0, EYE_MOUNT_Y, LENS_FRONT + 0.012),
)

gaze = group("astra_gaze_offset", eye_mount)

eye_nodes = []
happy_nodes = []

for side, tag in ((-1, "L"), (1, "R")):
    anchor = group(
        "eye_anchor_" + tag, gaze,
        (side * 0.327, 0, 0),
    )

    # Compress the depth of the optical elements into the glass.
    # The front remains visible from both portrait and three-quarter angles.

    lens_plane = group(
        "eye_optical_plane_" + tag, anchor,
        s=(1.0, 1.0, 0.23),
    )

    opened = group("eye_open_" + tag, lens_plane)

    happy = group(
        "eye_happy_" + tag, lens_plane,
        s=(EPS, EPS, EPS),
    )

    eye_nodes.append(opened)
    happy_nodes.append(happy)

    capsule(
        "eye_pupil_" + tag, opened,
        (0, 0.0, 0.023),
        0.087, 0.173, "eye_light",
        cast=False, receive=False,
    )

    for branch in (-1, 1):
        capsule(
            "eye_smile_%s_%s" % (tag, branch), happy,
            (branch * 0.071, 0.005, 0.026),
            0.044, 0.198, "eye_light",
            (0, 0, branch * 44),
            cast=False, receive=False,
        )


# Antenna.

cyl(
    "antenna_mount", head, (-0.352, 1.178, -0.088),
    0.122, 0.078, "cobalt", segments=32,
)

cyl(
    "antenna_lock", head, (-0.352, 1.226, -0.088),
    0.085, 0.034, "brass", segments=28,
)

antenna = group(
    "antenna_hinge", head,
    (-0.352, 1.243, -0.088),
)

capsule(
    "antenna_stalk", antenna, (0, 0.148, 0),
    0.025, 0.268, "chrome",
)

cyl(
    "antenna_collar", antenna, (0, 0.273, 0),
    0.058, 0.071, "champagne", segments=28,
)

ball(
    "antenna_beacon", antenna, (0, 0.348, 0),
    0.098, "signal_light", segments=32,
)


# ===========================================================================
# Arm and leg mechanisms
# ===========================================================================

limbs = {}

for side, tag in ((-1, "L"), (1, "R")):
    shoulder = group(
        "shoulder_" + tag, spine,
        (side * 0.514, 0.480, 0.001),
    )

    upper = group("upper_arm_" + tag, shoulder)
    elbow = group("elbow_" + tag, upper, (0, -0.373, 0))
    hand = group("wrist_" + tag, elbow, (0, -0.340, 0.012))

    ball(
        "shoulder_ball_" + tag, shoulder,
        (0, 0, 0), 0.154, "mechanism",
    )

    capsule(
        "upper_sleeve_" + tag, upper,
        (0, -0.172, 0), 0.132, 0.170, "pearl",
    )

    cyl(
        "upper_band_" + tag, upper,
        (0, -0.278, 0), 0.137, 0.081, "cobalt",
    )

    ball(
        "elbow_ball_" + tag, elbow,
        (0, 0, 0), 0.117, "gasket",
    )

    cyl(
        "elbow_pin_" + tag, elbow,
        (side * 0.104, 0, 0), 0.060, 0.035,
        "brass", (0, 0, 90), segments=24,
    )

    capsule(
        "forearm_shell_" + tag, elbow,
        (0, -0.148, 0), 0.133, 0.136, "porcelain",
    )

    cyl(
        "gauntlet_" + tag, elbow,
        (0, -0.236, 0), 0.147, 0.100, "blue_enamel",
    )

    cyl(
        "gauntlet_trim_" + tag, elbow,
        (0, -0.297, 0), 0.140, 0.022, "champagne",
    )

    rb(
        "mitten_" + tag, hand, (0, -0.048, 0.012),
        (0.306, 0.282, 0.324), 0.135, "porcelain",
    )

    ball(
        "thumb_" + tag, hand,
        (-side * 0.117, -0.012, 0.114),
        0.078, "pearl", segments=24,
    )

    hip = group(
        "hip_" + tag, pelvis,
        (side * 0.246, 0, 0),
    )

    knee = group("knee_" + tag, hip, (0, -0.250, 0))
    ankle = group("ankle_" + tag, knee, (0, -0.250, 0))

    ball(
        "hip_bearing_" + tag, hip,
        (0, 0, 0), 0.139, "gasket",
    )

    capsule(
        "thigh_" + tag, hip,
        (0, -0.112, 0), 0.123, 0.097, "cobalt",
    )

    ball(
        "knee_joint_" + tag, knee,
        (0, 0, 0), 0.126, "mechanism",
    )

    cyl(
        "knee_pin_" + tag, knee,
        (side * 0.115, 0, 0), 0.070, 0.034,
        "champagne", (0, 0, 90), segments=24,
    )

    capsule(
        "shin_" + tag, knee,
        (0, -0.123, 0), 0.133, 0.098, "pearl",
    )

    cyl(
        "boot_cuff_" + tag, knee,
        (0, -0.195, 0), 0.155, 0.083, "blue_enamel",
    )

    # At zero joint rotation:
    # pelvis 0.650 - thigh 0.250 - shin 0.250 - sole 0.150 = 0.

    rb(
        "boot_sole_" + tag, ankle,
        (0, -0.102, 0.063),
        (0.438, 0.096, 0.662), 0.046, "ink_blue",
    )

    rb(
        "boot_welt_" + tag, ankle,
        (0, -0.038, 0.063),
        (0.446, 0.032, 0.659), 0.015, "cobalt",
    )

    rb(
        "boot_toe_" + tag, ankle,
        (0, 0.073, 0.063),
        (0.430, 0.190, 0.635), 0.094, "porcelain",
    )

    rb(
        "boot_heel_" + tag, ankle,
        (0, 0.096, -0.144),
        (0.386, 0.183, 0.222), 0.089, "pearl",
    )

    rb(
        "boot_toe_tag_" + tag, ankle,
        (0, 0.061, 0.384),
        (0.164, 0.042, 0.016),
        0.007, "champagne", cast=False,
    )

    limbs[side] = {
        "shoulder": shoulder,
        "upper": upper,
        "elbow": elbow,
        "hand": hand,
        "hip": hip,
        "knee": knee,
        "ankle": ankle,
    }


# ===========================================================================
# Twin swept-back jetpack
# ===========================================================================

pack = group("flight_pack", spine, (0, 0.338, -0.418))

rb(
    "pack_backbone", pack, (0, 0.012, -0.058),
    (0.832, 0.704, 0.337), 0.153, "ink_blue",
)

rb(
    "pack_door", pack, (0, 0.028, -0.228),
    (0.491, 0.461, 0.096), 0.046, "pearl",
)

rb(
    "pack_indicator", pack, (0, 0.045, -0.281),
    (0.239, 0.055, 0.014), 0.006,
    "signal_light", cast=False,
)

jets = []

for side, tag in ((-1, "L"), (1, "R")):
    engine = group(
        "engine_" + tag, pack,
        (side * 0.342, 0, -0.153),
    )

    capsule(
        "engine_tank_" + tag, engine,
        (0, 0.015, 0), 0.166, 0.346, "porcelain",
    )

    cyl(
        "engine_band_" + tag, engine,
        (0, -0.093, 0), 0.177, 0.104, "cobalt",
    )

    cyl(
        "engine_neck_" + tag, engine,
        (0, -0.246, 0), 0.149, 0.125, "mechanism",
    )

    nozzle = group(
        "engine_vector_" + tag, engine,
        (0, -0.299, 0), (21, 0, side * 5),
    )

    cyl(
        "engine_nozzle_" + tag, nozzle,
        (0, -0.045, 0), 0.188, 0.090, "chrome",
    )

    cyl(
        "engine_lip_" + tag, nozzle,
        (0, -0.105, 0), 0.182, 0.030, "brass",
    )

    cyl(
        "engine_aperture_" + tag, nozzle,
        (0, -0.127, 0), 0.145, 0.014,
        "visor", segments=28,
    )

    flame = group(
        "engine_thrust_" + tag, nozzle,
        (0, -0.135, 0), s=(EPS, EPS, EPS),
    )

    # Successive stages make a visible continuous silhouette even when
    # the view is nearly edge-on to the two engines.

    ball(
        "engine_ignition_" + tag, flame,
        (0, -0.165, 0), 0.132, "jet_core",
        s=(1, 1.65, 1), segments=28,
        cast=False, receive=False,
    )

    cone(
        "engine_white_plume_" + tag, flame,
        (0, -0.468, 0),
        0.142, 0.572, "jet_core", (180, 0, 0),
    )

    cone(
        "engine_aqua_plume_" + tag, flame,
        (0, -0.883, 0),
        0.126, 0.823, "jet_aqua", (180, 0, 0),
    )

    cone(
        "engine_blue_tip_" + tag, flame,
        (0, -1.222, 0),
        0.082, 0.660, "jet_blue", (180, 0, 0),
    )

    jets.append((side, flame))


# ===========================================================================
# Character movement
# ===========================================================================

motion_events = [
    0, 1, 2, 2.55, 4.05, 4.18, 4.32, 4.44, 5,
    6, 6.12, 6.25, 6.40, 6.52, 7,
    8, 8.12, 8.26, 8.39, 8.53, 9,
    10, 10.18, 10.37, 10.60, 10.84, 11.0,
    11.32, 12, 13.76, 14, 16, 18, 20,
    22, 24, 26, 27.7, 28, 28.13, 28.42,
    29, 30, 30.55, 30.85, 31, 32, 34, 36,
]

for pickup in coin_beats:
    motion_events.extend([
        pickup - 0.74, pickup - 0.13,
        pickup, pickup + 0.24, pickup + 0.82,
    ])

motion_events = sorted(set(motion_events))

motion_clock = clock(
    0.0, WORLD_END, 30,
    [beat(k) for k in motion_events],
)

pose_clock = clock(
    0.0, WORLD_END, 24,
    [beat(k) for k in motion_events],
)

sampled(pilot, "position", motion_clock, path)


def weight_y(b):
    sy = 1.0 + 0.007 * math.sin(TAU * (b + 0.58) / 3.8)

    sy -= 0.055 * pulse(b, 2.45, 0.265)

    if RUN_START < b < RUN_STOP:
        u = (b - RUN_START) / (RUN_STOP - RUN_START)
        sy += 0.014 * math.sin(8.0 * PI * u) ** 2

    for a, end, *_ in JUMPS:
        sy -= 0.159 * pulse(b, a - 0.135, 0.157)
        sy += 0.119 * pulse(b, a + 0.078, 0.161)
        sy -= 0.029 * pulse(b, mix(a, end, 0.55), 0.38)
        sy += 0.044 * pulse(b, end - 0.105, 0.138)
        sy -= 0.153 * pulse(b, end + 0.097, 0.155)

    sy -= 0.128 * pulse(b, 10.60, 0.209)
    sy += 0.143 * pulse(b, 10.951, 0.226)
    sy -= 0.029 * pulse(b, 11.35, 0.25)

    sy += 0.053 * pulse(b, 27.82, 0.26)
    sy -= 0.179 * pulse(b, 28.115, 0.205)
    sy += 0.052 * pulse(b, 28.43, 0.219)
    sy -= 0.023 * pulse(b, 28.76, 0.24)

    sy -= 0.066 * pulse(b, 30.31, 0.29)
    sy += 0.054 * pulse(b, 30.85, 0.28)
    sy += 0.011 * pulse(b, 33.05, 0.31)

    return max(0.80, sy)


def body_scale(b):
    sy = weight_y(b)
    radial = 1.0 / math.sqrt(sy)
    return [radial, sy, radial]


def heading(b):
    return curve(b, [
        (-1.1, 11), (0.35, 9), (1.65, 7), (2.20, 22),
        (2.55, 81), (3.40, 89), (4.25, 76),
        (5.25, 65), (6.13, 74), (7.22, 69),
        (8.19, 78), (9.20, 68), (10.19, 69),
        (10.77, 59), (12.95, 60), (14.30, 64),
        (16.9, 54), (18.4, 58), (20.1, 51),
        (21.8, 43), (23.3, 59), (24.4, 69),
        (26.4, 57), (27.6, 29), (28.32, 15),
        (29.38, 24), (30.4, 15), (31.5, 9),
        (32.8, 6), (34.22, 11), (35.6, 5),
        (36.5, 5),
    ])


sampled(weight, "scale", motion_clock, body_scale)

sampled(
    facing, "rotation", pose_clock,
    lambda b: [0, heading(b), 0],
)


# Analytic two-link walking system.
#
# The foot targets below are measured in the direction of travel. A foot
# that is not swinging remains stationary in runway space.

def walk_feet(b):
    q = runway_progress(b) * 4.0
    stride = RUN_LENGTH / 4.0
    root_x = q * stride

    left = 0.0
    right = 0.0
    lift_l = 0.0
    lift_r = 0.0

    if q < 0.5:
        u = q / 0.5
        left = stride * smooth(u)
        lift_l = 0.11 * math.sin(PI * u)

    elif q < 1.5:
        u = q - 0.5
        left = stride
        right = 2.0 * stride * smooth(u)
        lift_r = 0.153 * math.sin(PI * u)

    elif q < 2.5:
        u = q - 1.5
        left = stride * (1.0 + 2.0 * smooth(u))
        right = 2.0 * stride
        lift_l = 0.153 * math.sin(PI * u)

    elif q < 3.5:
        u = q - 2.5
        left = 3.0 * stride
        right = stride * (2.0 + 2.0 * smooth(u))
        lift_r = 0.153 * math.sin(PI * u)

    else:
        u = (q - 3.5) / 0.5
        left = stride * (3.0 + smooth(u))
        right = 4.0 * stride
        lift_l = 0.11 * math.sin(PI * u)

    support = min(
        math.sqrt(max(0.0001, 0.25 - (left - root_x) ** 2)) + lift_l,
        math.sqrt(max(0.0001, 0.25 - (right - root_x) ** 2)) + lift_r,
    )

    return {
        -1: (left - root_x, lift_l),
        1: (right - root_x, lift_r),
    }, support


def pelvis_position(b):
    if RUN_START < b < RUN_STOP:
        _, height = walk_feet(b)
        return [0, 0.15 + height, 0]

    return [0, 0.65, 0]


sampled(pelvis, "position", motion_clock, pelvis_position)


def leg_angles(b, side):
    thigh = 0.0
    shin = 0.0
    ankle = 0.0

    if RUN_START < b < RUN_STOP:
        feet, support = walk_feet(b)
        z, lift = feet[side]

        dy = support - lift
        length = min(0.5, math.hypot(dy, z))

        bend = degrees(math.acos(clamp(length / 0.5, -1.0, 1.0)))
        center = -degrees(math.atan2(z, dy))

        thigh = center - bend
        shin = 2.0 * bend
        ankle = -thigh - shin

    j, u, air = hop_state(b)

    if j >= 0:
        lead = side * (-1 if j % 2 else 1)

        thigh = air * (-25 + lead * 36 * math.cos(u * PI * 0.72))
        shin = air * (37 + 12 * math.sin(PI * u))
        ankle = -0.79 * (thigh + shin) + 12 * air

    fly = ramp(b, LAUNCH, 11.40) * (1.0 - ramp(b, 27.12, 27.93))

    if fly > 0.0:
        cycle = math.sin(TAU * (b - 11.4) / 3.8 + side * 0.72)

        thigh += fly * (11 + side * 12 + 8 * cycle)
        shin += fly * (28 + 11 * side * cycle)
        ankle += fly * (-18 + 6 * math.cos(b * 2.1))

    return thigh, shin, ankle


for side in (-1, 1):
    for index, member in enumerate(("hip", "knee", "ankle")):
        sampled(
            limbs[side][member], "rotation", motion_clock,
            lambda b, side=side, index=index: [
                leg_angles(b, side)[index], 0, 0,
            ],
        )


def spine_pose(b):
    lean = curve(b, [
        (-1, -2), (0.7, -3), (1.8, 1), (2.6, 9),
        (3.6, 12), (4.20, 18), (4.52, 8),
        (5.85, 12), (6.35, 17), (6.82, 8),
        (8.18, 14), (8.54, 8), (9.70, 11),
        (10.21, 15), (10.61, 18), (10.98, -6),
        (12.65, -2), (14.20, 9), (16.78, 13),
        (18.35, 11), (20.2, 14), (22.1, 9),
        (23.65, 13), (25.80, 11), (27.30, 0),
        (28.13, 16), (28.58, -3), (29.66, 0),
        (30.31, 7), (30.85, -5), (31.84, -2),
        (33.50, -4), (35.9, -2),
    ])

    roll = curve(b, [
        (-1, -2), (0.9, 2), (2, 1), (4, 0),
        (5, -6), (6, 1), (7, 5), (8, 0),
        (9, -5), (10, 1), (11.2, -4),
        (13.5, 5), (15.75, -10), (17.5, -5),
        (19.8, 10), (21.5, 4), (23.25, -7),
        (25.1, -5), (27.65, 0), (28.28, 3),
        (29.8, -2), (31.0, -5), (33.6, 3),
        (35.8, -2),
    ])

    if RUN_START < b < RUN_STOP:
        roll += 2.7 * math.sin(
            8 * PI * (b - RUN_START) / (RUN_STOP - RUN_START)
        )

    return [lean, 0, roll]


sampled(spine, "rotation", pose_clock, spine_pose)


def head_pose(b):
    pitch = curve(b, [
        (-1, 2), (0.35, -1), (1.2, 3), (2, -1),
        (2.75, -7), (4.15, -5), (4.72, -10),
        (5.79, 0), (6.32, -6), (7.1, -10),
        (7.8, 0), (8.35, -6), (9.02, -10),
        (9.85, 2), (10.55, -12), (11.3, -11),
        (12.9, -3), (14.9, -8), (17.65, -11),
        (19.55, -11), (21.4, -8), (22.2, -12),
        (23.55, -5), (24.42, 3), (26.64, 4),
        (27.83, 6), (28.25, -5), (28.95, -1),
        (29.5, -5), (30.31, 3), (30.85, -6),
        (31.85, -3), (33.0, -5), (34.45, -2),
        (35.9, -4),
    ])

    yaw = curve(b, [
        (-1, 7), (-0.1, 4), (0.8, 0), (1.9, -8),
        (2.4, -16), (2.8, -40), (3.75, -42),
        (4.5, -28), (5.55, -25), (6.25, -31),
        (7.35, -23), (8.15, -32), (9.15, -21),
        (10.30, -31), (11.22, -22), (13.72, -33),
        (15.21, -34), (16.5, -29), (18.0, -35),
        (19.16, -29), (20.12, -26), (21.50, -23),
        (22.2, -34), (23.06, -14), (24, -10),
        (25.23, -3), (26.14, -12), (27.75, -19),
        (28.5, -6), (29.35, 17), (30.13, 9),
        (30.85, 12), (31.86, 13), (32.4, 0),
        (33.18, 4), (34.40, -8), (35.7, -5),
    ])

    roll = curve(b, [
        (-1, -3), (0.62, 4), (1.48, -5), (2.05, -2),
        (3.22, 3), (4.55, -3), (5.6, 4), (7, -3),
        (9.1, 3), (10.6, -3), (12.5, 5), (15.8, 5),
        (18.3, -3), (20.5, -6), (22.5, 6), (24, 2),
        (26.5, -4), (28.2, 4), (29.45, -4),
        (30.7, 5), (31.7, -6), (33.4, -3),
        (34.8, 5), (36, -3),
    ])

    return [pitch, yaw, roll]


sampled(head, "rotation", pose_clock, head_pose)


def catch_angle(b, view_yaw):
    # Turn the extended mitten towards the clear side of the frame.
    # The small forward bias keeps the fingers visible at contact.
    return heading(b) - view_yaw + 15.0


def catch_amount(b, pickup):
    return (
        ramp(b, pickup - 0.74, pickup - 0.13)
        * (1.0 - ramp(b, pickup + 0.24, pickup + 0.82))
    )


def arm_pose(b, side):
    spread = 20.0
    swing = -10.0
    elbow_z = 8.0
    elbow_x = -15.0
    wrist = 0.0

    if b < RUN_START:
        if side < 0:
            # The greeting hand is on the side opposite the plaque.
            # Start on the high, open part of the greeting. The first
            # still should read as a wave before any frames have played.
            spread = curve(b, [
                (-1.1, 89), (-0.86, 88), (-0.35, 70),
                (0.22, 84), (0.9, 77), (1.44, 83),
                (2.1, 41), (RUN_START, 19),
            ])

            elbow_z = curve(b, [
                (-1.1, 48), (-0.86, 46), (-0.3, 27),
                (0.22, 42), (0.67, 23), (1.08, 45),
                (1.54, 23), (2.1, 9), (RUN_START, 5),
            ])

            swing = curve(b, [
                (-1.1, -12), (0.7, -15),
                (1.55, -10), (RUN_START, 13),
            ])

            elbow_x = -13
            wrist = 11 * math.sin(TAU * (b - 0.1) / 0.86)

        else:
            spread = curve(b, [
                (-1.1, 22), (0.65, 29),
                (1.65, 22), (RUN_START, 15),
            ])

            swing = -16
            elbow_z = -4
            elbow_x = -29

    if RUN_START <= b < 4.32:
        u = clamp((b - RUN_START) / (RUN_STOP - RUN_START))

        swing = side * 41 * math.sin(4 * PI * u) + 15
        swing += 25 * pulse(b, 4.18, 0.19)

        spread = 16 + 12 * pulse(b, 4.17, 0.25)
        elbow_x = -28 - 12 * math.sin(4 * PI * u) ** 2
        elbow_z = 5

    if 4.32 <= b < 10.0:
        j, u, air = hop_state(b)

        if j >= 0:
            phase = side * (-1 if j % 2 else 1)

            swing = 26 - 39 * air + phase * 27 * math.cos(PI * u)
            spread = 28 + air * (30 + side * 8)
            elbow_z = 9 + air * 10
            elbow_x = -15 - air * 19

        else:
            swing = 36
            spread = 22
            elbow_x = -30

    if 10.0 <= b < 11.60:
        spread = curve(b, [
            (10, 30), (10.22, 22), (10.61, 19),
            (10.98, 78), (11.60, 65),
        ])

        swing = curve(b, [
            (10, 20), (10.6, 47),
            (10.95, -13), (11.60, -4),
        ])

        elbow_z = curve(b, [
            (10, 12), (10.61, 5),
            (11.12, 23), (11.60, 15),
        ])

        elbow_x = -19

    if 11.60 <= b < 27.9:
        spread = curve(b, [
            (11.6, 65), (13.7, 73), (15.4, 61),
            (17.2, 69), (19.2, 51), (21.3, 64),
            (23.4, 51), (25.6, 72), (27.25, 56),
            (27.9, 30),
        ])

        spread += side * 8 * math.sin(TAU * (b - 12.3) / 5.4)

        swing = 7 + side * 12 * math.sin(TAU * (b - 13.2) / 6.5)
        elbow_z = 12 + 7 * math.sin(TAU * (b - 11.4) / 3.8 + side)
        elbow_x = -15 - 8 * side * math.cos(TAU * b / 5.8)
        wrist = side * 10 * math.sin(b * 1.6)

    if b >= 27.9:
        spread = curve(b, [
            (27.9, 30), (28.14, 47), (28.63, 24),
            (29.3, 18), (30.12, 26), (30.33, 20),
            (30.85, 90), (31.23, 86), (31.68, 91),
            (32.60, 85), (33.44, 90), (34.30, 86),
            (35.3, 91), (36.1, 88),
        ])

        elbow_z = curve(b, [
            (27.9, 6), (28.16, 17), (28.85, 6),
            (30.30, 9), (30.85, 35), (31.3, 31),
            (32.15, 38), (33.22, 30),
            (34.22, 40), (35.25, 33), (36.1, 35),
        ])

        swing = curve(b, [
            (27.9, 10), (28.19, 36), (28.95, -17),
            (29.33, -25), (30.31, 22), (30.85, -10),
            (31.7, -7), (36.1, -11),
        ])

        elbow_x = curve(b, [
            (27.9, -20), (28.23, -23), (29.32, -36),
            (30.32, -21), (31.12, -10), (36.1, -12),
        ])

        wrist = (
            9 * math.sin(TAU * (b - 30.9) / 1.56)
            * ramp(b, 30.5, 31.1)
        )

        if side < 0:
            spread -= 4 * ramp(b, 30.5, 31.0)

    shoulder_yaw = 0.0

    # The original flight and jump poses remain untouched outside these
    # four short right-arm reaches. The greeting uses the opposite arm.
    if side > 0:
        for lab, pickup, shot_number, view_yaw in LAB_RUN:
            reach = catch_amount(b, pickup)

            if reach <= 0.0:
                continue

            shoulder_yaw = -catch_angle(b, view_yaw) * reach
            swing = mix(swing, 0.0, reach)
            spread = mix(spread, 90.0, reach)
            elbow_x = mix(elbow_x, 0.0, reach)
            elbow_z = mix(elbow_z, 0.0, reach)
            wrist = mix(wrist, 0.0, reach)
            break

    return (
        [swing, shoulder_yaw, 0],
        [0, 0, side * spread],
        [elbow_x, 0, side * elbow_z],
        [0, 0, side * wrist],
    )


for side in (-1, 1):
    for j, member in enumerate(("shoulder", "upper", "elbow", "hand")):
        sampled(
            limbs[side][member], "rotation", pose_clock,
            lambda b, side=side, j=j: arm_pose(b, side)[j],
        )


# ===========================================================================
# Antenna overlap, gaze and expressions
# ===========================================================================

def antenna_rotation(b):
    pitch = 4.0 + 3.7 * math.sin(TAU * (b - 0.2) / 2.6)
    roll = 11.0 + 3.0 * math.sin(TAU * (b + 0.1) / 3.05)

    for center, amplitude in (
        (0.30, 6), (2.52, 9), (4.31, -17),
        (6.02, 22), (6.41, -14), (8.04, 21),
        (8.39, -14), (10.03, 23), (10.84, -28),
        (13.9, 10), (18.0, 9), (23.4, -10),
        (28.04, 28), (30.83, -20), (33.5, 9),
    ):
        dt = b - center

        if 0 <= dt < 2.3:
            impulse = (
                amplitude * math.exp(-2.6 * dt)
                * math.sin(11.0 * dt)
            )

            pitch += impulse
            roll += impulse * 0.53

    pitch += 15 * ramp(b, 12, 14) * (1 - ramp(b, 25, 28))

    return [pitch, 0, roll]


sampled(antenna, "rotation", motion_clock, antenna_rotation)

blink_centers = [
    0.29, 2.24, 5.87, 8.16, 10.49, 13.68,
    17.31, 21.45, 23.54, 27.67, 29.67, 30.39,
]

blink_extra = []

for center in blink_centers:
    blink_extra.extend(
        beat(center + x)
        for x in (-0.13, -0.04, 0, 0.08, 0.17)
    )

eye_clock = clock(
    0.0, WORLD_END, 24,
    blink_extra + [
        beat(30.45), beat(30.55), beat(30.68), beat(30.82),
    ],
)


def blink_value(b):
    value = 1.0

    for c in blink_centers:
        if c - 0.14 < b < c + 0.18:
            value = min(value, curve(b, [
                (c - 0.14, 1.0),
                (c - 0.035, 0.115),
                (c + 0.025, 0.115),
                (c + 0.18, 1.0),
            ]))

    return value


def open_eye_scale(b):
    normal = 1.0 - ramp(b, 30.45, 30.59)
    value = blink_value(b)

    return positive_scale([
        normal * (1.0 + 0.09 * (1.0 - value)),
        normal * value,
        normal,
    ])


def happy_eye_scale(b):
    q = ramp(b, 30.53, 30.75)
    return uniform(q * (1.0 + 0.085 * pulse(b, 30.82, 0.15)))


for opened, happy in zip(eye_nodes, happy_nodes):
    sampled(opened, "scale", eye_clock, open_eye_scale)
    sampled(happy, "scale", eye_clock, happy_eye_scale)


def gaze_offset(b):
    x = curve(b, [
        (-1, 0.013), (0.5, -0.012),
        (2.1, 0.006), (2.4, 0.042),
        (4.1, 0.033), (6.2, 0.035),
        (9.8, 0.037), (10.55, 0.012),
        (12.0, 0.010), (15.55, 0.036),
        (18.55, -0.010), (20.4, 0.029),
        (21.72, -0.034), (22.72, -0.026),
        (23.15, 0.047), (25.7, 0.039),
        (27.7, 0.009), (29.25, 0.043),
        (30.1, -0.012), (30.70, 0.0),
    ])

    y = curve(b, [
        (-1, 0.0), (0.5, 0.016),
        (2.35, 0.012), (4.1, 0.021),
        (5.7, -0.020), (8.2, 0.015),
        (9.77, -0.025), (10.55, 0.034),
        (12.82, 0.025), (14.4, -0.006),
        (18.1, 0.016), (21.1, 0.009),
        (23.56, -0.023), (27.7, -0.028),
        (28.7, 0.0), (30.0, 0.010), (30.8, 0.0),
    ])

    return [x, y, 0.0]


sampled(gaze, "position", pose_clock, gaze_offset)


# ===========================================================================
# Thruster ignition and power modulation
# ===========================================================================

def jet_scale(b, side):
    power = curve(b, [
        (-1, 0.0),
        (11.03, 0.0),
        (11.25, 0.18),
        (11.54, 0.64),
        (11.86, 1.0),
        (12.38, 1.13),
        (13.75, 1.02),
        (15.25, 1.08),
        (16.35, 1.17),
        (18.45, 1.00),
        (20.12, 1.15),
        (22.45, 0.98),
        (24.42, 1.04),
        (25.6, 0.84),
        (26.27, 0.90),
        (26.75, 0.51),
        (27.23, 0.0),
        (28.0, 0.0),
    ])

    oscillation = (
        1.0
        + 0.060 * math.sin(21.0 * b + side * 0.79)
        + 0.027 * math.sin(33.0 * b)
    )

    width = math.sqrt(power)

    return positive_scale([
        width,
        power * oscillation,
        width,
    ])


jet_clock = beat_clock(
    10.82, 28.0, 30,
    [11.03, 11.25, 11.54, 11.86, 26.75, 27.23],
)

for side, flame in jets:
    sampled(
        flame, "scale", jet_clock,
        lambda b, side=side: jet_scale(b, side),
    )


# ===========================================================================
# Contact shading
# ===========================================================================

# A pair of local soft shadows follows each support foot. They are confined
# to the contact phase, fade during the first centimetres of takeoff and
# disappear before the foot travels off the platform.

contact_root = group("astra_contact_root")


def support_shadow_position(b):
    # Keep the contact geometry on its receiving surface throughout
    # the takeoff and touchdown fades, never suspended in open air.
    for i, jump in enumerate(JUMPS):
        a, end, x0, x1, z0, z1, _ = jump

        if a < b < end:
            if b < (a + end) * 0.5:
                support = ("harbour", "step_a", "step_b")[i]
                return [x0, surface(support, b), z0]

            if i == 2:
                return [x1, pad_top(b), z1]

            support = ("step_a", "step_b")[i]
            return [x1, surface(support, b), z1]

    if LAUNCH < b < LANDING:
        if b < (LAUNCH + LANDING) * 0.5:
            return [PAD_X, pad_top(b), 0.0]

        return [END_X, surface("summit", b), 0.0]

    return path(b)


sampled(
    contact_root, "position", motion_clock,
    support_shadow_position,
)

sampled(
    contact_root, "rotation", pose_clock,
    lambda b: [0, heading(b), 0],
)


def contact_amount(b):
    strength = 1.0

    for a, end, *_ in JUMPS:
        if a <= b <= end:
            departure = 1.0 - ramp(b, a, a + 0.115)
            approach = ramp(b, end - 0.115, end)
            strength = max(departure, approach)

    if LAUNCH <= b <= LANDING:
        departure = 1.0 - ramp(b, LAUNCH, LAUNCH + 0.11)
        approach = ramp(b, LANDING - 0.17, LANDING)
        strength = max(departure, approach)

    return strength


# A very soft shared shadow joins the two individual boot shadows.
# Its wider penumbra reads at the shallow opening camera angle.
body_contact = contact_oval(
    "astra_body_contact", contact_root,
    0.025, 0.025, 0.765, 0.605, 0.15,
    level=0.002,
)

sampled(
    body_contact, "opacity", motion_clock,
    lambda b: 0.15 * contact_amount(b),
)


def body_contact_scale(b):
    amount = contact_amount(b)
    radial = 1.0 / math.sqrt(weight_y(b))
    footprint = radial * (0.58 + 0.42 * amount)

    return [
        0.765 * footprint,
        1.0,
        0.605 * footprint,
    ]


sampled(
    body_contact, "scale", motion_clock,
    body_contact_scale,
)


def contact_position(b, side):
    z = 0.063

    if RUN_START < b < RUN_STOP:
        feet, _ = walk_feet(b)
        z += feet[side][0]

    radial = 1.0 / math.sqrt(weight_y(b))

    return [side * 0.246 * radial, 0.0, z * radial]


def foot_amount(b, side):
    amount = contact_amount(b)

    if RUN_START < b < RUN_STOP:
        feet, _ = walk_feet(b)
        amount *= 1.0 - ramp(feet[side][1], 0.005, 0.115)

    return amount


for side, tag in ((-1, "L"), (1, "R")):
    pivot = group("foot_contact_" + tag, contact_root)

    sampled(
        pivot, "position", motion_clock,
        lambda b, side=side: contact_position(b, side),
    )

    soft = contact_oval(
        "boot_soft_shadow_" + tag, pivot,
        0.036, -0.032, 0.380, 0.505, 0.235,
        level=0.005,
    )

    dense = contact_oval(
        "boot_dense_shadow_" + tag, pivot,
        0.012, 0.004, 0.281, 0.404, 0.415,
        dense=True, level=0.008,
    )

    sampled(
        soft, "opacity", motion_clock,
        lambda b, side=side: 0.235 * foot_amount(b, side),
    )

    sampled(
        dense, "opacity", motion_clock,
        lambda b, side=side: 0.415 * foot_amount(b, side),
    )


# ===========================================================================
# Four beat-synchronized enamel collectibles
# ===========================================================================

coin_nodes = {}
COIN_RADIUS = 0.880


def make_coin_body(index, lab):
    artwork, enamel, ink, mark_width, mark_y, label_size = COIN_ART[lab]

    name = "coin_%02d_%s" % (index, lab.lower())

    root = group(
        name, p=(0, 0, 0), s=uniform(EPS),
    )

    # Separate the camera's horizontal bearing from its elevation.
    # A nested pitch pivot avoids the diagonal baseline introduced by
    # combining substantial yaw and pitch on a single Euler transform.
    coin = group(name + "_face_mount", root)

    # The principal blank, two annular reveals and the enamel insert share
    # a single axis. Each successive front plane clears its predecessor.
    cyl(
        name + "_blank", coin, (0, 0, 0),
        COIN_RADIUS, 0.154, "brass",
        (90, 0, 0), segments=64,
    )

    cyl(
        name + "_back_rim", coin, (0, 0, -0.084),
        0.849, 0.034, "champagne",
        (90, 0, 0), segments=64,
    )

    cyl(
        name + "_back_well", coin, (0, 0, -0.103),
        0.790, 0.016, "coin_recess",
        (90, 0, 0), segments=64,
    )

    cyl(
        name + "_front_rim", coin, (0, 0, 0.085),
        0.856, 0.036, "champagne",
        (90, 0, 0), segments=64,
    )

    cyl(
        name + "_front_recess", coin, (0, 0, 0.107),
        0.818, 0.018, "coin_recess",
        (90, 0, 0), segments=64,
    )

    cyl(
        name + "_inner_bead", coin, (0, 0, 0.118),
        0.805, 0.012, "champagne",
        (90, 0, 0), segments=64,
    )

    # The insert's front surface is at local z = 0.136.
    cyl(
        name + "_enamel", coin, (0, 0, 0.129),
        0.787, 0.014, enamel,
        (90, 0, 0), segments=64,
        cast=False, receive=False,
    )

    mark = svg(
        name + "_mark", coin,
        artwork, mark_width, (0, mark_y, 0.143),
    )

    label = text(
        name + "_label", coin, lab,
        (0, COIN_LABEL_Y[lab], 0.145), label_size, 0.003,
        ink, "inter_bold", "center", -0.003,
    )

    coin_nodes[lab] = {
        "root": root,
        "mount": coin,
        "mark": mark,
        "label": label,
    }

    return root


def extended_mitten(b, view_yaw):
    # Forward kinematics for the fully extended collection pose.
    # This uses the same lengths and pivots as the articulated arm.
    a = radians(catch_angle(b, view_yaw))

    arm_length = 0.373 + 0.340 + 0.048
    glove_depth = 0.012 + 0.012

    x = 0.514 + arm_length * math.cos(a) - glove_depth * math.sin(a)
    y = 0.480
    z = 0.001 + arm_length * math.sin(a) + glove_depth * math.cos(a)

    lean, _, bank = spine_pose(b)
    roll = radians(bank)
    pitch = radians(lean)

    x, y = (
        x * math.cos(roll) - y * math.sin(roll),
        x * math.sin(roll) + y * math.cos(roll),
    )

    y, z = (
        y * math.cos(pitch) - z * math.sin(pitch),
        y * math.sin(pitch) + z * math.cos(pitch),
    )

    y += pelvis_position(b)[1]

    h = radians(heading(b))

    x, z = (
        x * math.cos(h) + z * math.sin(h),
        -x * math.sin(h) + z * math.cos(h),
    )

    radial, vertical, _ = body_scale(b)

    return add(path(b), [
        x * radial, y * vertical, z * radial,
    ])


def camera_at(shot_number, t):
    # One shared camera evaluator for printed collectibles and scenery.
    # Position and target are evaluated independently so that a moving
    # target, a changing lens and a travelling eye all remain supported.
    shot_item = shot_list[shot_number - 1]

    stations = (
        [shot_item["camera"]]
        + shot_item.get("via", [])
    )

    if "to" in shot_item:
        stations.append(shot_item["to"])

    start = cut_frames[shot_number - 1] / FPS
    u = clamp((t - start) / shot_item["duration"])

    easing = shot_item["easing"]

    if easing == "ease_in_out_sine":
        u = 0.5 - 0.5 * math.cos(PI * u)
    else:
        assert easing == "linear", easing

    if len(stations) == 1:
        first = second = stations[0]
        blend = 0.0
    else:
        segment = u * (len(stations) - 1)
        index = min(len(stations) - 2, int(segment))
        blend = segment - index

        first = stations[index]
        second = stations[index + 1]

    def interpolated(key):
        return [
            mix(a, b, blend)
            for a, b in zip(first[key], second[key])
        ]

    eye = interpolated("position")
    target = interpolated("target")
    fov = mix(first["fov"], second["fov"], blend)

    dx = eye[0] - target[0]
    dy = eye[1] - target[1]
    dz = eye[2] - target[2]

    azimuth = math.atan2(dx, dz)
    elevation = math.atan2(dy, math.hypot(dx, dz))

    return eye, azimuth, elevation, fov


def pickup_view(shot_number, t):
    # The collecting shots retain their original linear station travel.
    assert shot_list[shot_number - 1]["easing"] == "linear"

    _, azimuth, elevation, _ = camera_at(shot_number, t)

    return azimuth, elevation


def animate_coin(lab, pickup, shot_number, view_yaw):
    root = coin_nodes[lab]["root"]
    mount = coin_nodes[lab]["mount"]
    size = COIN_SIZE[lab]
    radius = COIN_RADIUS * size

    appearance = pickup - COIN_APPROACH
    settled = appearance + COIN_SETTLE
    finish = pickup + COIN_POP

    sample_times = beat_clock(
        appearance, finish, 30,
        [
            appearance, settled,
            pickup - 0.74, pickup - 0.54, pickup - 0.13,
            pickup, pickup + 0.055, pickup + 0.16, finish,
        ],
    )

    positions = []
    bearings = []
    face_angles = []

    for t in sample_times:
        b = music(t)

        azimuth, elevation = pickup_view(shot_number, t)

        right = [
            math.cos(azimuth), 0.0, -math.sin(azimuth),
        ]

        forward = [
            math.sin(azimuth), 0.0, math.cos(azimuth),
        ]

        approach = ramp(b, appearance, pickup)
        attraction = ramp(b, pickup - 0.54, pickup)
        captured = ramp(b, pickup + 0.025, finish)

        # Begin well clear of the helmet. The floating trajectory keeps
        # the printed face in the right-hand field during the read.
        # Reserve an equal silhouette gap for the larger ascent coin.
        # The last pickup starts a little closer to the pilot so that
        # the disc never needs to enter through the edge of the frame.
        initial_lead = 2.74 if lab == "Mistral" else 3.02
        lead = mix(initial_lead, 2.27, approach)
        lead += radius - COIN_RADIUS
        depth = mix(0.54, 0.32, approach)

        origin = path(b)

        centre = add(
            add(origin, mul(right, lead)),
            mul(forward, depth),
        )

        # A little independent altitude prevents the disc from feeling
        # rigidly attached to the pilot during the jump and the launch.
        altitude = mix(origin[1], path(pickup)[1], 0.33)

        centre[1] = (
            altitude + mix(1.63, 1.40, approach)
            + 0.072 * math.sin(TAU * (b - pickup) / 1.69)
        )

        glove = extended_mitten(b, view_yaw)

        # At the downbeat the leading edge meets the outstretched glove.
        # Only after that contact does the shrinking object pull inward.
        tangent = add(
            glove,
            mul(right, radius + 0.066),
        )

        tangent = add(tangent, mul(forward, 0.105))
        tangent[1] += 0.075

        centre = [
            mix(centre[j], tangent[j], attraction)
            for j in range(3)
        ]

        destination = add(glove, mul(forward, 0.145))
        destination[1] += 0.155

        centre = [
            mix(centre[j], destination[j], captured)
            for j in range(3)
        ]

        centre[1] += 0.121 * math.sin(PI * captured)

        # Keep the printed plane parallel to the camera's image plane
        # rather than aiming each disc back towards the lens centre.
        # This is particularly important near the edge of a wide shot.
        #
        # The small independent yaw catches light along the metal edge.
        # No continuous roll is added to the typography.
        phase = TAU * (b - pickup) / 2.18
        wobble = 1.0 - 0.90 * attraction

        yaw = degrees(azimuth) + 4.25 * wobble * math.cos(phase)
        pitch = -degrees(elevation) + 1.45 * wobble * math.sin(phase)
        roll = 0.42 * wobble * math.sin(phase + 0.45)

        positions.append((t, centre))
        bearings.append((t, [0, yaw, 0]))
        face_angles.append((t, [pitch, 0, roll]))

    track(root, "position", positions)
    track(root, "rotation", bearings)
    track(mount, "rotation", face_angles)

    # No advance shrink or spin: the word and mark remain full size
    # through the entire readable approach, right up to the music cue.
    beat_track(root, "scale", [
        (appearance - 0.08, uniform(EPS), "linear"),
        (appearance, uniform(EPS), "linear"),
        (appearance + 0.19, uniform(size * 1.045), "ease_out_cubic"),
        (settled, uniform(size), "ease_in_out_sine"),
        (pickup, uniform(size), "linear"),
        (pickup + 0.055, uniform(size * 1.085), "ease_out_quad"),
        (finish, uniform(EPS), "ease_in_cubic"),
    ])

    beat_track(root, "opacity", [
        (appearance - 0.08, 0.0, "linear"),
        (appearance, 0.0, "linear"),
        (appearance + 0.075, 1.0, "ease_out_cubic"),
        (pickup + 0.17, 1.0, "linear"),
        (finish, 0.0, "ease_in_cubic"),
    ])


for index, (lab, pickup, shot_number, view_yaw) in enumerate(LAB_RUN, 1):
    make_coin_body(index, lab)


# ===========================================================================
# Airspace: soft clay cloud banks and distant islands
# ===========================================================================

def cloud_bank(index, x, y, z, size, phase, count=4):
    name = "cloud_%02d" % index

    group(
        name, p=(x, y, z),
        s=uniform(size),
    )

    forms = [
        (-0.13, -0.075, 0.0, 0.94, (1.64, 0.46, 0.83)),
        (-0.68, 0.13, -0.02, 0.77, (1.00, 0.86, 0.95)),
        (0.17, 0.38, -0.04, 0.95, (1.00, 0.93, 1.00)),
        (0.94, 0.135, 0.01, 0.64, (1.05, 0.95, 0.93)),
        (-1.21, 0.02, 0.03, 0.52, (1.01, 0.88, 0.94)),
    ]

    for j, (dx, dy, dz, radius, shape) in enumerate(forms[:count]):
        ball(
            name + "_puff_%02d" % j, name,
            (dx, dy, dz), radius,
            "cloud_shadow" if j == 0 else "cloud",
            s=shape, segments=28,
            cast=False,
        )

    cc = clock(0.0, WORLD_END, 6)

    def motion(b):
        t = DOWNBEAT + b * BEAT

        return [
            x + 0.30 * math.sin(t * 0.29 + phase) + 0.019 * t,
            y + (0.078 + 0.024 * size) * math.sin(t * 0.68 + phase),
            z + 0.15 * math.cos(t * 0.31 + phase),
        ]

    sampled(name, "position", cc, motion)


# Retain the handmade clay cloud silhouettes as a near layer.
# The highest travelling banks are smaller and higher than the landmark
# rooflines. The photographs supply their own natural distant clouds.

cloud_layout = [
    (-11.3, 0.84, -8.6, 0.96, 0.3, 4),
    (-3.6, -2.18, -7.4, 1.09, 2.2, 4),
    (6.2, -1.48, -11.6, 0.92, 1.1, 4),
    (8.4, -2.34, -7.8, 1.20, 3.1, 5),
    (13.1, 3.43, -13.2, 1.15, 1.9, 4),
    (16.2, 0.21, -8.9, 1.16, 4.5, 4),
    (17.7, 12.48, -15.2, 0.84, 0.4, 4),
    (20.4, 2.90, -8.3, 1.04, 1.7, 4),
    (24.2, 12.84, -14.8, 0.82, 4.3, 5),
    (25.0, 1.80, -6.3, 0.94, 5.1, 4),
    (29.6, 12.32, -12.8, 0.76, 0.75, 4),
    (30.9, 2.34, -9.7, 1.04, 2.1, 4),
    (34.5, 1.22, -6.6, 1.06, 3.8, 4),
    (35.8, 11.85, -15.5, 0.82, 4.9, 4),
    (40.8, 2.67, -10.5, 1.04, 1.8, 4),
    (46.8, 10.95, -12.7, 0.78, 3.5, 4),
    (49.5, 1.67, -7.3, 1.33, 1.2, 4),
]

for i, entry in enumerate(cloud_layout):
    cloud_bank(i + 1, *entry)


satellites = [
    (-5.10, -1.86, -5.05, 0.74, 0.12),
    (5.12, -2.02, -5.65, 0.67, 0.66),
    (10.45, -1.54, -7.12, 0.80, 1.42),
    (16.32, 2.16, -6.91, 0.63, 2.1),
    (20.71, 1.14, -5.47, 0.83, 2.71),
    (25.10, 3.24, -7.91, 0.59, 3.37),
    (28.82, 1.19, -6.40, 0.77, 4.2),
    (33.91, 3.10, -7.51, 0.60, 4.84),
    (44.79, 1.68, -6.67, 0.83, 5.3),
]

for i, (x, y, z, size, phase) in enumerate(satellites):
    name = "satellite_%02d" % (i + 1)

    group(
        name, p=(x, y, z),
        r=(0, 18 + 13 * i, 0), s=uniform(size),
    )

    rb(
        name + "_top", name, (0, 0, 0),
        (1.41, 0.31, 1.37), 0.151,
        "tile_white", cast=False,
    )

    rb(
        name + "_middle", name, (0, -0.215, 0),
        (1.33, 0.12, 1.29), 0.058,
        "cobalt", cast=False,
    )

    rb(
        name + "_bottom", name, (0, -0.371, 0),
        (1.13, 0.192, 1.09), 0.092,
        "tile_edge", cast=False,
    )

    sampled(
        name, "position", drift_clock,
        lambda b, x=x, y=y, z=z, phase=phase: [
            x + 0.13 * math.sin(0.43 * b + phase),
            y + 0.15 * math.sin(0.57 * b + phase),
            z + 0.08 * math.cos(0.37 * b + phase),
        ],
    )

    sampled(
        name, "rotation", drift_clock,
        lambda b, i=i, phase=phase: [
            1.7 * math.sin(0.29 * b + phase),
            18 + 13 * i + 3.7 * math.sin(0.21 * b + phase),
            1.4 * math.cos(0.31 * b + phase),
        ],
    )


# ===========================================================================
# Victory — stamped geometric confetti
# ===========================================================================

paper_palette = [
    "cobalt",
    "blue_enamel",
    "confetti_white",
    "brass",
    "champagne",
    "blue_enamel",
    "confetti_white",
]

# Each wave has a slightly different ballistic character.
# Time, count, minimum vertical speed, maximum vertical speed.

paper_waves = [
    (29.37, 19, 6.8, 8.1),
    (30.47, 24, 6.4, 8.0),
    (31.87, 22, 6.0, 7.6),
    (33.10, 19, 5.6, 7.1),
]

paper_index = 0

for wave_index, (base_beat, count, vy_min, vy_max) in enumerate(paper_waves):
    for local_index in range(count):
        paper_index += 1

        name = "paper_%03d" % paper_index
        side = -1 if local_index % 2 == 0 else 1

        spawn_beat = base_beat + rng.uniform(-0.08, 0.23)
        spawn = beat(spawn_beat)

        if side < 0:
            x0 = END_X - rng.uniform(1.62, 2.35)
            vx = rng.uniform(-0.77, 3.18)
        else:
            # Some right-hand cannons sit in the gap behind the pilot,
            # the remainder frame the far edge of the sculpture.
            if local_index % 4 == 1:
                x0 = END_X + rng.uniform(1.50, 2.23)
                vx = rng.uniform(-1.60, 2.27)
            else:
                x0 = END_X + rng.uniform(5.68, 6.47)
                vx = rng.uniform(-3.64, 0.75)

        y0 = surface("summit", spawn_beat) + rng.uniform(0.11, 0.33)
        z0 = rng.uniform(-2.80, -2.37)

        vy = rng.uniform(vy_min, vy_max)
        vz = rng.uniform(-0.94, -0.18)
        gravity = rng.uniform(7.4, 9.0)

        flutter = rng.uniform(3.25, 6.5)
        phase = rng.uniform(0, TAU)

        rot0 = [rng.uniform(-120, 120) for _ in range(3)]
        spin = [rng.uniform(-365, 365) for _ in range(3)]

        lifetime = 2.0 * vy / gravity + 0.24
        finish = min(WORLD_END, spawn + lifetime)

        if finish <= spawn:
            continue

        color = paper_palette[
            (paper_index + wave_index) % len(paper_palette)
        ]

        size = rng.uniform(0.84, 1.29)

        if paper_index % 4 == 0:
            cyl(
                name, None, (x0, y0, z0),
                0.098 * size, 0.030 * size,
                color, segments=24, cast=False,
            )
        elif paper_index % 5 == 0:
            rb(
                name, None, (x0, y0, z0),
                (0.176 * size, 0.176 * size, 0.034 * size),
                0.016 * size, color, cast=False,
            )
        else:
            rb(
                name, None, (x0, y0, z0),
                (0.137 * size, 0.278 * size, 0.032 * size),
                0.015 * size, color, cast=False,
            )

        paper_clock = clock(
            spawn, finish, 18,
            [spawn + 0.085, spawn + vy / gravity],
        )

        positions = []
        rotations = []
        scales = [(0.0, uniform(EPS))]

        for t in paper_clock:
            age = t - spawn

            drift_x = 0.14 * (
                math.sin(phase + flutter * age) - math.sin(phase)
            )

            drift_z = 0.09 * (
                math.cos(phase + flutter * age) - math.cos(phase)
            )

            px = x0 + vx * age + drift_x
            py = y0 + vy * age - 0.5 * gravity * age * age
            pz = z0 + vz * age + drift_z

            positions.append((t, [px, py, pz]))

            rotations.append((t, [
                rot0[0] + spin[0] * age + 24 * math.sin(flutter * age),
                rot0[1] + spin[1] * age,
                rot0[2] + spin[2] * age
                + 29 * math.sin(phase + 5.4 * age),
            ]))

            amount = ramp(age, 0.0, 0.085)

            if age > 0.5:
                amount *= ramp(py, END_Y - 0.55, END_Y + 0.02)

            if spawn + lifetime < WORLD_END:
                amount *= 1.0 - ramp(
                    age, lifetime - 0.18, lifetime,
                )

            scales.append((t, uniform(amount)))

        track(name, "position", positions)
        track(name, "rotation", rotations)
        track(name, "scale", scales)


# ===========================================================================
# Swiss end card
# ===========================================================================

card = group("end_slate", p=(600, 0, 0))

mesh(
    "end_slate_paper",
    {"plane": {"size": [90.0, 55.0]}},
    "card_white", card, p=(0, 0, -0.40),
    cast=False, receive=False,
)

# With the fixed card camera the visible sheet is approximately
# 20.96 x 11.79 metres. A common left edge and generous outer margins
# organize the lockup, headline, credit and lower information line.

CARD_LEFT = -8.20
CARD_RIGHT = 8.20
CARD_LOCKUP_Y = 3.585
CARD_INK_Z = 0.025

card_entries = {}

# Top register: two authentic marks, optically aligned with their names.
# The Motion artwork has more intrinsic whitespace in its viewBox, so its
# nominal width is larger without changing the proportions of either mark.

card_openai = svg(
    "end_slate_openai_mark", card,
    OPENAI_SVG, 1.045,
    (CARD_LEFT + 0.5225, CARD_LOCKUP_Y, CARD_INK_Z),
)

card_openai_word = text(
    "end_slate_openai_word", card, "OpenAI",
    (-6.865, CARD_LOCKUP_Y, CARD_INK_Z),
    0.680, 0.0, "card_black",
    "inter_bold", "left", -0.009,
)

card_cross = text(
    "end_slate_cross", card, "x",
    (-2.765, CARD_LOCKUP_Y + 0.018, CARD_INK_Z),
    0.480, 0.0, "card_grey",
    "inter", "center", 0.0,
)

card_motion = svg(
    "end_slate_motion_mark", card,
    MOTION_SVG, 1.405,
    (-1.530, CARD_LOCKUP_Y, CARD_INK_Z),
)

card_motion_word = text(
    "end_slate_motion_word", card, "Motion SDK",
    (-0.635, CARD_LOCKUP_Y, CARD_INK_Z),
    0.680, 0.0, "card_black",
    "inter_bold", "left", -0.009,
)

# Editorial hierarchy. The headline is intentionally the largest object
# on the sheet; the lower register is separated by one fine black rule.

title = text(
    "end_slate_title", card,
    "GPT-6.3 ASTRA",
    (CARD_LEFT - 0.025, 0.925, CARD_INK_Z),
    1.510, 0.0, "card_black",
    "display_black", "left", -0.031,
)

credit = text(
    "end_slate_credit", card,
    "Made with GPT-6.3 Astra + Motion SDK",
    (CARD_LEFT, -1.105, CARD_INK_Z),
    0.550, 0.0, "card_grey",
    "inter", "left", -0.006,
)

rule = box(
    "end_slate_rule", card,
    (0, -2.620, 0.012),
    (CARD_RIGHT - CARD_LEFT, 0.026, 0.012),
    "card_black", cast=False, receive=False,
)

url = text(
    "end_slate_url", card,
    "motionsdk.dev",
    (CARD_LEFT, -3.705, CARD_INK_Z),
    0.465, 0.0, "card_black",
    "jetbrains_mono", "left", 0.005,
)


def slate_entry(name, start, end, rise):
    assert 36.0 <= start < end <= 38.0

    resting = list(nodes[name]["transform"]["position"])
    lowered = list(resting)
    lowered[1] -= rise

    card_entries[name] = {
        "start": start,
        "end": end,
        "resting": resting,
    }

    # Sample the reveal explicitly. The ink reaches useful contrast
    # early, then the last few pixels of travel settle quietly.
    # This avoids a prolonged near-white intermediate headline.
    opacity_keys = [(beat(35.8), 0.0, "linear")]
    position_keys = []

    for fraction in (0.0, 0.16, 0.32, 0.50, 0.70, 0.86, 1.0):
        t = beat(mix(start, end, fraction))

        movement = 1.0 - (1.0 - fraction) ** 3
        ink = 1.0 - (1.0 - fraction) ** 3.6

        position = [
            mix(lowered[j], resting[j], movement)
            for j in range(3)
        ]

        opacity_keys.append((t, ink, "linear"))
        position_keys.append((t, position, "linear"))

    opacity_keys.append((DURATION, 1.0, "linear"))
    position_keys.append((DURATION, resting, "linear"))

    track(name, "opacity", opacity_keys)
    track(name, "position", position_keys)


# A quiet left-to-right lockup, then the larger vertical type rhythm.
# The marks and their names resolve as pairs rather than separate labels.

slate_entry(card_openai,      36.00, 36.54, 0.145)
slate_entry(card_openai_word, 36.00, 36.54, 0.145)
slate_entry(card_cross,       36.12, 36.64, 0.105)
slate_entry(card_motion,      36.22, 36.78, 0.145)
slate_entry(card_motion_word, 36.22, 36.78, 0.145)

slate_entry(title,  36.32, 37.12, 0.270)
slate_entry(credit, 36.72, 37.52, 0.175)
slate_entry(rule,   36.96, 37.67, 0.055)
slate_entry(url,    37.20, 38.00, 0.145)


# ===========================================================================
# Camera system
# ===========================================================================

def camera(position, target, fov):
    return {
        "position": clean(position),
        "target": clean(target),
        "fov": clean(fov),
    }


def orbit(target, yaw, elevation, distance, frame_height):
    az = radians(yaw)
    el = radians(elevation)

    direction = [
        math.sin(az) * math.cos(el),
        math.sin(el),
        math.cos(az) * math.cos(el),
    ]

    position = add(target, mul(direction, distance))

    fov = degrees(
        2.0 * math.atan(frame_height / (2.0 * distance))
    )

    return camera(position, target, fov)


def follow(b, dx, dy, dz, yaw, elevation, distance, height):
    origin = path(b)

    return orbit(
        add(origin, [dx, dy, dz]),
        yaw, elevation, distance, height,
    )


def visor_camera(b, yaw, elevation, distance, height,
                 lead=0.0, lift=0.0):
    # Track the helmet independently of the boot root, including estimated
    # torso lean, banking, and non-uniform body squash.

    root = path(b)
    sy = weight_y(b)

    body_yaw = radians(heading(b))
    lens_yaw = radians(heading(b) + head_pose(b)[1])

    lean = radians(spine_pose(b)[0])
    bank = radians(spine_pose(b)[2])

    pelvis_height = pelvis_position(b)[1]

    torso_z = 1.265 * math.sin(lean)
    torso_x = -1.21 * math.sin(bank)

    x = (
        root[0]
        + torso_z * math.sin(body_yaw)
        + torso_x * math.cos(body_yaw)
        + 0.29 * math.sin(lens_yaw)
    )

    y = (
        root[1]
        + sy * (pelvis_height + 1.325 * math.cos(lean))
        + lift
    )

    z = (
        root[2]
        + torso_z * math.cos(body_yaw)
        - torso_x * math.sin(body_yaw)
        + 0.29 * math.cos(lens_yaw)
    )

    return orbit(
        [x + lead, y, z],
        yaw, elevation, distance, height,
    )


# Cumulative boundaries, not individual durations, are rounded to frames.
# This preserves the beat grid without accumulating timing errors.

cut_frames = [0]


def shot(name, end_frame, start_camera, final_camera=None,
         via=None, easing="ease_in_out_sine", transition=None):
    start_frame = cut_frames[-1]

    assert isinstance(end_frame, int)
    assert end_frame > start_frame
    assert end_frame <= FRAME_COUNT

    elapsed = sum(s["duration"] for s in shot_list)
    target_time = end_frame / FPS

    # Subtract the actual cumulative floating-point sum, so the subsequent
    # cumulative time is exactly the intended frame boundary.
    duration = target_time - elapsed

    item = {
        "name": name,
        "duration": duration,
        "camera": start_camera,
        "easing": easing,
    }

    if final_camera is not None:
        item["to"] = final_camera

    if via:
        item["via"] = via

    if transition:
        item["transition"] = transition

    shot_list.append(item)
    cut_frames.append(end_frame)


# ===========================================================================
# Shot 01 — the thumbnail
# ===========================================================================

# Slightly below helmet centre, with enough floor to read the shoe contacts.
# The number plaque is staged independently on the lower-right third.

hero_first = orbit(
    [0.57, 1.465, -0.065],
    25.0, -3.35, 8.25, 4.10,
)

shot(
    "01_Porcelain_pilot",
    cut_at(2),
    hero_first,
    orbit(
        [0.40, 1.49, -0.025],
        11.0, -0.8, 7.88, 3.98,
    ),
    [
        orbit(
            [0.55, 1.475, -0.065],
            21.5, -2.9, 8.16, 4.07,
        ),
        orbit(
            [0.49, 1.49, -0.045],
            15.5, -1.9, 8.00, 4.02,
        ),
    ],
)


# ===========================================================================
# Shot 02 — helmet portrait, with antenna clearance
# ===========================================================================

shot(
    "02_The_look",
    cut_at(4),
    visor_camera(
        2.0, 3, 2, 5.50, 2.89,
        0.02, 0.095,
    ),
    visor_camera(
        4.0, 43, 3, 5.95, 3.22,
        0.13, 0.115,
    ),
    [
        visor_camera(
            2.5, 13, 4, 5.45, 2.91,
            0.045, 0.110,
        ),
        visor_camera(
            3.0, 26, 5, 5.53, 3.00,
            0.07, 0.125,
        ),
        visor_camera(
            3.5, 36, 4, 5.73, 3.11,
            0.11, 0.120,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 03 — the paired parabolic jumps and Gemini catch
# ===========================================================================

shot(
    "03_Gemini_across_the_sky",
    cut_at(8),
    orbit(
        [RUN_LENGTH + 0.37, 2.13, 0.05],
        -12, 12, 11.85, 6.24,
    ),
    orbit(
        [STEP_B_X + 0.34, 2.89, -0.13],
        8, 10, 11.62, 6.12,
    ),
    [
        orbit(
            [3.98, 2.57, 0.18],
            -9, 14, 12.00, 6.37,
        ),
        orbit(
            [STEP_A_X + 0.32, 2.56, 0.12],
            -3, 14, 12.01, 6.39,
        ),
        orbit(
            [8.24, 2.86, -0.09],
            3.5, 12, 11.84, 6.25,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 04 — third jump, approaching the spring
# ===========================================================================

shot(
    "04_Last_tile",
    cut_at(10),
    orbit(
        [STEP_B_X + 0.36, 2.76, -0.18],
        -24, -1.5, 10.43, 5.95,
    ),
    orbit(
        [PAD_X + 0.21, 2.78, 0.06],
        -9, 5.0, 9.92, 5.86,
    ),
    [
        orbit(
            [11.04, 3.15, -0.05],
            -21, -0.5, 10.35, 6.00,
        ),
        orbit(
            [12.56, 3.48, 0.08],
            -15, 1.8, 10.18, 6.03,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 05 — compression, full pilot and full cap
# ===========================================================================

# The old macro insert framed the knees. This shot stays outside the spring
# assembly and follows the complete body through anticipation and rebound.

shot(
    "05_Load_the_spring",
    cut_at(11),
    orbit(
        [PAD_X + 0.12, 2.49, 0.02],
        24, 2.8, 8.36, 4.93,
    ),
    orbit(
        [PAD_X + 0.36, 3.14, 0.02],
        13, -0.5, 8.92, 5.75,
    ),
    [
        orbit(
            [PAD_X + 0.12, 2.30, 0.05],
            22, 2.0, 8.27, 4.82,
        ),
        orbit(
            [PAD_X + 0.13, 2.27, 0.06],
            19, 1.5, 8.25, 4.82,
        ),
        orbit(
            [PAD_X + 0.17, 2.45, 0.05],
            16, 0.7, 8.43, 5.03,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 06 — launch jib and Anthropic catch
# ===========================================================================

shot(
    "06_Anthropic_on_ascent",
    cut_at(14),
    follow(
        11, 0.45, 1.62, 0.05,
        -8, -4, 11.9, 7.30,
    ),
    follow(
        14, 0.36, 1.09, 0.02,
        -25, -6, 10.8, 5.96,
    ),
    [
        follow(
            11.75, 0.42, 1.32, 0.02,
            -13, -8, 11.9, 7.20,
        ),
        follow(
            12.50, 0.44, 1.15, 0.01,
            -20, -10, 11.6, 6.98,
        ),
        follow(
            13.25, 0.42, 1.10, 0.02,
            -25, -9, 11.2, 6.34,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 07 — twin engine flyby and DeepSeek catch
# ===========================================================================

# The pilot is no longer edge-on at the first hover frame. The lower camera
# target reserves space for the swept-back tips of the powered exhaust.

shot(
    "07_DeepSeek_flyby",
    cut_at(18),
    follow(
        14, 0.31, 1.02, 0,
        -27, 9, 9.97, 5.63,
    ),
    follow(
        18, 0.40, 1.12, 0,
        9, 4, 8.95, 5.06,
    ),
    [
        follow(
            15, 0.33, 1.01, 0.03,
            -23, 12, 9.79, 5.54,
        ),
        follow(
            16, 0.36, 1.05, 0.05,
            -13, 12, 9.51, 5.40,
        ),
        follow(
            17, 0.39, 1.09, 0.05,
            -1, 8, 9.18, 5.21,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 08 — final enamel catch
# ===========================================================================

def final_catch_camera(b, dx, dy, dz, yaw, elevation,
                       distance, height, composition_lead):
    # Truck the camera and its target together along camera-right.
    # This creates screen space for the printed disc without changing
    # the pilot's world path, the camera bearing or the collection beat.
    a = radians(yaw)

    return follow(
        b,
        dx + composition_lead * math.cos(a),
        dy,
        dz - composition_lead * math.sin(a),
        yaw, elevation, distance, height,
    )


shot(
    "08_Mistral_final_catch",
    cut_at(21),
    final_catch_camera(
        18, 0.42, 1.17, 0.15,
        29, -6, 8.77, 5.24, 1.12,
    ),
    final_catch_camera(
        21, 0.34, 1.23, 0.13,
        20, 1, 8.26, 4.91, 0.50,
    ),
    [
        final_catch_camera(
            19, 0.44, 1.19, 0.19,
            35, -5, 8.58, 5.16, 1.27,
        ),
        final_catch_camera(
            20, 0.45, 1.20, 0.18,
            30, -2, 8.39, 5.05, 1.25,
        ),
    ],
    easing="linear",
)


# The collecting cameras now exist. Resolve all four enamel trajectories
# against their authored stations without changing a single camera cut.

for lab, pickup, shot_number, view_yaw in LAB_RUN:
    animate_coin(lab, pickup, shot_number, view_yaw)


# ===========================================================================
# Shot 09 — visor turn
# ===========================================================================

shot(
    "09_Something_ahead",
    cut_at(24),
    visor_camera(
        21, 12, 3, 5.72, 3.03,
        0.03, 0.11,
    ),
    visor_camera(
        24, 54, 4, 6.32, 3.40,
        0.12, 0.12,
    ),
    [
        visor_camera(
            21.75, 18, 5, 5.61, 2.96,
            0.0, 0.12,
        ),
        visor_camera(
            22.50, 29, 7, 5.70, 3.02,
            0.02, 0.12,
        ),
        visor_camera(
            23.25, 43, 6, 5.97, 3.18,
            0.095, 0.12,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 10 — summit reveal
# ===========================================================================

shot(
    "10_The_summit_reveal",
    cut_at(28),
    orbit(
        [path(24)[0] + 2.76, 6.62, -0.28],
        -33, 12, 15.2, 8.42,
    ),
    orbit(
        [END_X + 2.05, END_Y + 1.40, -0.12],
        -5, 7, 12.1, 6.39,
    ),
    [
        orbit(
            [path(25)[0] + 2.82, 6.45, -0.23],
            -27, 13, 14.7, 8.13,
        ),
        orbit(
            [path(26)[0] + 2.62, 6.12, -0.17],
            -20, 12, 13.9, 7.62,
        ),
        orbit(
            [path(27)[0] + 2.23, 5.82, -0.12],
            -11, 10, 12.9, 6.99,
        ),
    ],
    easing="linear",
)


# ===========================================================================
# Shot 11 — contact and settling
# ===========================================================================

shot(
    "11_Weight_on_the_world",
    cut_at(30),
    follow(
        28, 0.06, 1.42, 0.06,
        23, -2, 7.85, 4.30,
    ),
    follow(
        30, 0.05, 1.50, 0.04,
        20, 3, 7.49, 4.11,
    ),
    [
        follow(
            28.50, 0.05, 1.37, 0.08,
            24, -1, 7.72, 4.22,
        ),
        follow(
            29.25, 0.07, 1.49, 0.06,
            23, 1, 7.59, 4.15,
        ),
    ],
)


# ===========================================================================
# Shot 12 — happy-eye portrait
# ===========================================================================

shot(
    "12_Smile",
    cut_at(32),
    visor_camera(
        30, 27, 2, 5.91, 3.08,
        -0.33, 0.10,
    ),
    visor_camera(
        32, 24, 1, 6.48, 3.43,
        -0.39, 0.055,
    ),
    [
        visor_camera(
            30.64, 29, 3, 5.81, 3.02,
            -0.33, 0.11,
        ),
        visor_camera(
            31.30, 28, 2, 6.11, 3.20,
            -0.36, 0.08,
        ),
    ],
)


# ===========================================================================
# Shot 13 — complete product lock-up
# ===========================================================================

shot(
    "13_Astra_6_3",
    cut_at(36),
    orbit(
        [END_X + 2.23, END_Y + 1.38, -0.18],
        9, 7.1, 11.64, 5.79,
    ),
    orbit(
        [END_X + 2.29, END_Y + 1.36, -0.20],
        0.8, 5.0, 12.76, 6.18,
    ),
    [
        orbit(
            [END_X + 2.25, END_Y + 1.40, -0.17],
            6.6, 6.9, 11.97, 5.91,
        ),
        orbit(
            [END_X + 2.27, END_Y + 1.38, -0.19],
            3.2, 5.9, 12.39, 6.06,
        ),
    ],
    easing="ease_in_out_sine",
)


# ===========================================================================
# Shot 14 — end card
# ===========================================================================

card_camera = camera(
    [600, 0, 22],
    [600, 0, 0],
    30,
)

# A clean cut to white gives the first lockup pair the entire reveal
# window. All movement on this shot belongs to the native card nodes.

shot(
    "14_Made_with_Astra",
    FRAME_COUNT,
    card_camera,
)


# ===========================================================================
# Seven Wonders — travelling photographic cyclorama
# ===========================================================================

# Every world shot has a separate scenery rig. No scenery rig exists for
# the editorial card. Distances are measured along the camera's local
# viewing axis, not along the world's fixed Z axis.
#
# Both complete photographic surfaces are more than 130 metres behind
# the camera and beyond the entire miniature course. The incoming photo
# is four metres nearer than its opaque foundation. Each is independently
# scaled for its distance so the intended crop is preserved.

PHOTO_REAR_DISTANCE = 144.0
PHOTO_FRONT_DISTANCE = 140.0

# A visibility gate changes state between delivered frames. No scenery
# belonging to an adjoining shot contributes to a delivered frame.
PHOTO_GATE_SECONDS = 0.001

# Shot inventory:
#
#   (initial photograph,)
#   (initial photograph, incoming photograph, start beat, finish beat)
#
# A one-beat photographic dissolve joins the longer establishing shots.
# Only the incoming photograph changes opacity during the exchange.
# The two faster flyby edits change location on the camera cut.

WONDER_EDITS = {
    1: (1,),
    2: (1, 2, 2.75, 3.75),
    3: (2,),
    4: (2, 3, 8.50, 9.50),
    5: (3,),
    6: (3,),
    7: (4,),
    8: (5,),
    9: (5, 6, 21.00, 22.00),
    10: (6, 7, 26.50, 27.50),
    11: (7,),
    12: (7,),
    13: (7,),
}

# Crop notation:
#
#   zoom     Photograph height / visible frame height.
#   shift_x  Horizontal offset, in visible frame widths.
#   shift_y  Vertical offset, in visible frame heights, positive up.
#
# A positive vertical shift raises the landscape. Extra image area
# remains beyond all four sides after the shift. The photograph is
# always scaled uniformly; the architecture is never stretched.
#
# The familiar angular landmarks are composed into different areas of
# negative space rather than placed mechanically behind the helmet.

WONDER_CROPS = {
    # The wall follows the lower field. The prominent foreground tower
    # sits left of the greeting hand, opposite the porcelain crown.
    1: (1.360, -0.060, 0.064),

    # Move the carved treasury into the left-hand opening. The pilot
    # and Gemini retain the centre and right fields.
    2: (1.760, -0.255, 0.158),

    # The tall surviving outer arcade is kept left of the launch axis.
    3: (1.500, -0.125, 0.075),

    # Move the pyramid's summit away from the leading helmet pod.
    # A little more sky above the temple separates its silhouette
    # from both the pilot and the edge of the picture.
    4: (1.720, -0.274, 0.088),

    # Keep the mountain saddle between the flying pilot and the final
    # black enamel disc, with the terraces running along the bottom.
    5: (1.340, 0.015, 0.060),

    # The portrait needs the upper dome on the open side of the
    # helmet, rather than immediately behind the antenna.
    6: (1.800, -0.302, 0.082),

    # During the portrait coverage the Rio statue is on the right,
    # in clear sky and away from the pilot's expression.
    7: (1.640, 0.142, 0.105),
}

# The wide summit approach opens a central aisle for the Taj Mahal.
# The final product composition has a different aisle, between the
# pilot and the large gold numerals. Frame Rio specifically for it.

WONDER_CROP_OVERRIDES = {
    (2, 2): (1.820, -0.268, 0.147),
    (5, 3): (1.660, -0.199, 0.103),
    (9, 5): (1.420, 0.036, 0.074),
    (10, 6): (1.360, 0.042, 0.055),
    (10, 7): (1.480, 0.034, 0.105),
    (12, 7): (1.720, 0.163, 0.116),

    # Lift the outstretched arms above the two foreground silhouettes.
    # The centre and magnification stay unchanged, preserving the
    # vertical opening between the pilot and the gold sculpture.
    (13, 7): (1.680, -0.219, 0.260),
}

# The photographs remain at their native unlit colour balance.
# Foreground contrast and all studio materials are independent of them.

scenery_rigs = {}


def scene_window(shot_number):
    first = cut_frames[shot_number - 1]
    last = cut_frames[shot_number]

    return first, last


def scenery_clock(shot_number):
    first, last = scene_window(shot_number)
    shot_item = shot_list[shot_number - 1]

    start = first / FPS
    finish = last / FPS

    extra = []

    # Include the authored stations as well as every delivered frame.
    # Account for the eased camera's time mapping when locating a
    # station within the shot.
    via_count = len(shot_item.get("via", []))

    for j in range(1, via_count + 1):
        u = j / (via_count + 1.0)

        if shot_item["easing"] == "ease_in_out_sine":
            u = math.acos(1.0 - 2.0 * u) / PI

        extra.append(mix(start, finish, u))

    edit = WONDER_EDITS[shot_number]

    if len(edit) == 4:
        extra.extend([beat(edit[2]), beat(edit[3])])

    return clock(start, finish, FPS, extra)


def photograph_crop(shot_number, wonder_id, t):
    zoom, shift_x, shift_y = WONDER_CROP_OVERRIDES.get(
        (shot_number, wonder_id),
        WONDER_CROPS[wonder_id],
    )

    first, last = scene_window(shot_number)
    u = clamp((t * FPS - first) / (last - first))
    travel = smooth(u) - 0.5

    # A very slight opposing drift restores some distant parallax.
    # This is restrained to a few percent of the frame and is entirely
    # independent of the much faster movement of the miniature course.
    zoom += 0.018 * travel
    shift_x -= 0.018 * travel
    shift_y += 0.007 * travel

    return zoom, shift_x, shift_y


def scenery_pose(shot_number, wonder_id, distance, t):
    _, _, _, fov = camera_at(shot_number, t)

    visible_height = (
        2.0 * distance * math.tan(radians(fov) * 0.5)
    )
    visible_width = visible_height * PHOTO_ASPECT

    zoom, shift_x, shift_y = photograph_crop(
        shot_number, wonder_id, t,
    )

    height = visible_height * zoom

    position = [
        visible_width * shift_x,
        visible_height * shift_y,
        -distance,
    ]

    return position, uniform(height / PHOTO_BASE_HEIGHT)


def dissolve_times(shot_number):
    edit = WONDER_EDITS[shot_number]
    assert len(edit) == 4

    start = beat(edit[2])
    finish = beat(edit[3])

    # Leave the opaque foundation in place for the entire reveal,
    # including the first delivered frame with a fully opaque new view.
    # Retire the old photograph between that frame and the following one.
    resolved_frame = int(math.ceil(finish * FPS - 1e-9))
    retired = round((resolved_frame + 1) / FPS, 6)

    return start, finish, retired


def photographic_progress(start, finish, t):
    # Analytic counterpart of the native ease_in_out_sine segment,
    # used by the generator's independent coverage checks.
    u = clamp((t - start) / (finish - start))
    return 0.5 - 0.5 * math.cos(PI * u)


def scenery_opacity(name, shot_number, role):
    first, last = scene_window(shot_number)
    edit = WONDER_EDITS[shot_number]

    shot_start = round(first / FPS, 6)
    shot_end = round(last / FPS, 6)

    assert role in ("outgoing", "incoming")

    entries = []

    if role == "incoming":
        assert len(edit) == 4

        fade_start, fade_end, retired = dissolve_times(shot_number)

        assert shot_start <= fade_start < fade_end < shot_end

        # The incoming view is one complete, continuous textured plane.
        # Only this plane interpolates during the location change.
        # Both endpoints carry the native sine ease explicitly.
        entries.extend([
            (0.0, 0.0, "linear"),
            (fade_start, 0.0, "ease_in_out_sine"),
            (fade_end, 1.0, "ease_in_out_sine"),
        ])

        hide = shot_end

    else:
        # An outgoing photograph is the opaque background of the shot.
        # Its opacity remains exactly one throughout any incoming fade.
        if first > 0:
            entries.extend([
                (0.0, 0.0, "linear"),
                (
                    shot_start - PHOTO_GATE_SECONDS,
                    0.0,
                    "linear",
                ),
            ])

        entries.append((shot_start, 1.0, "linear"))

        if len(edit) == 4:
            fade_start, fade_end, retired = dissolve_times(
                shot_number,
            )

            assert fade_end < retired < shot_end

            hide = retired
        else:
            hide = shot_end

    # A short gate, wholly between output frames, prevents residual
    # opacity from another camera or from the outgoing location.
    entries.extend([
        (hide - PHOTO_GATE_SECONDS, 1.0, "linear"),
        (hide, 0.0, "linear"),
        (DURATION, 0.0, "linear"),
    ])

    track(name, "opacity", entries)


def scenery_plane(name, parent, mat):
    return mesh(
        name,
        {
            "plane": {
                "size": [
                    PHOTO_BASE_WIDTH,
                    PHOTO_BASE_HEIGHT,
                ],
            }
        },
        mat, parent,
        cast=False, receive=False,
    )


def make_photograph(shot_number, parent, index, wonder_id,
                    sample_times):
    name = "scenery_%02d_%s" % (
        shot_number, WONDER_NAMES[wonder_id],
    )

    image = scenery_plane(
        name, parent,
        "photo_" + WONDER_NAMES[wonder_id],
    )

    if index == 0:
        distance = PHOTO_REAR_DISTANCE
        role = "outgoing"
    else:
        distance = PHOTO_FRONT_DISTANCE
        role = "incoming"

    position_keys = []
    scale_keys = []

    for t in sample_times:
        position, scale = scenery_pose(
            shot_number, wonder_id, distance, t,
        )

        position_keys.append((t, position, "linear"))
        scale_keys.append((t, scale, "linear"))

    track(image, "position", position_keys)
    track(image, "scale", scale_keys)

    scenery_opacity(image, shot_number, role)

    return {
        "name": image,
        "wonder": wonder_id,
        "distance": distance,
        "role": role,
    }


def make_scenery(shot_number):
    edit = WONDER_EDITS[shot_number]
    sample_times = scenery_clock(shot_number)

    # Separate yaw and pitch pivots explicitly. The outer pivot owns
    # the world-space eye position, the inner pivot establishes the
    # viewing elevation, and the image planes occupy negative local Z.
    #
    # As a result their +Z normals match the viewing axis and their
    # horizontal edges remain parallel to the camera's horizontal axis.

    head = group("scenery_%02d_bearing" % shot_number)
    tilt = group("scenery_%02d_elevation" % shot_number, head)

    positions = []
    bearings = []
    elevations = []

    for t in sample_times:
        eye, azimuth, elevation, fov = camera_at(shot_number, t)

        positions.append((t, eye, "linear"))

        bearings.append((
            t, [0, degrees(azimuth), 0], "linear",
        ))

        elevations.append((
            t, [-degrees(elevation), 0, 0], "linear",
        ))

    track(head, "position", positions)
    track(head, "rotation", bearings)
    track(tilt, "rotation", elevations)

    ids = edit[:2] if len(edit) == 4 else edit[:1]

    photographs = []

    for index, wonder_id in enumerate(ids):
        photographs.append(
            make_photograph(
                shot_number, tilt, index, wonder_id,
                sample_times,
            )
        )

    # Exactly one or two full-frame photographic meshes, and nothing
    # else. The same seven photographic materials are shared across all
    # cameras. No geometry is inserted between the miniature and camera.

    assert len(photographs) == (2 if len(edit) == 4 else 1)

    scenery_rigs[shot_number] = {
        "bearing": head,
        "elevation": tilt,
        "photographs": photographs,
    }


# Construct the travelling scenery only after all camera stations and
# cumulative frame boundaries have been finalized.

for world_shot in range(1, 14):
    make_scenery(world_shot)


# ===========================================================================
# Studio lighting
# ===========================================================================

lighting = {
    "lights": {
        "studio_ambient": {
            "ambient": {
                "color": "#D5E5F8",
                "intensity": 0.175,
            }
        },

        "large_warm_key": {
            "directional": {
                "direction": [0.78, -0.62, -0.38],
                "color": "#FFE8C7",
                "intensity": 2.91,
                "cast_shadows": True,
            }
        },

        "cool_bounce": {
            "directional": {
                "direction": [-0.84, -0.27, -0.48],
                "color": "#A5C9F7",
                "intensity": 0.315,
                "cast_shadows": False,
            }
        },

        "white_edge": {
            "directional": {
                "direction": [-0.39, -0.42, 0.92],
                "color": "#FFFFFF",
                "intensity": 1.02,
                "cast_shadows": False,
            }
        },
    },

    "shadows": {
        "softness": 0.21,
        "strength": 1.0,
        "cascades": 3,
        "distance": 22,
    },
}

# The original sky remains behind the scenery. There is no distance
# fog, atmospheric overlay or global photographic colour treatment.
# The miniature retains its original studio reflections.

environment = {
    "background": {
        "linear_gradient": {
            "from": "#EDF7FF",
            "to": "#589FEA",
            "angle": 180,
        }
    },
    "reflections": "studio",
}

post = {
    "tone_mapping": "neutral",
    "exposure": 1.0,
    "bloom": 0.035,
    "bloom_threshold": 2.05,
    "vignette": 0.0,
    "grain": 0.0,
    "msaa": 4,
}


# ===========================================================================
# Assemble the Motion SDK scene
# ===========================================================================

scene = {
    "seed": SEED,

    "canvas": {
        "width": 1920,
        "height": 1080,
        "fps": FPS,
    },

    "camera": hero_first,
    "shots": shot_list,
    "lighting": lighting,
    "environment": environment,
    "post": post,
    "textures": textures,
    "materials": materials,
    "nodes": nodes,

    "timeline": {
        "duration": DURATION,
        "loop": "once",
        "tracks": tracks,
    },

    "exports": {
        "x": {
            "preset": "x_16x9",
            "seamless_loop": False,
        }
    },
}

cues = {
    "coins": [beat(k) for k in coin_beats],
    "end_chime": round(beat(38), 3),
}


# ===========================================================================
# Generator-side consistency checks
# ===========================================================================

def linear_track_value(name, prop, t):
    # Scenery transforms and visibility gates are linear between their
    # sampled stations. The incoming photographic reveal has one native
    # sine segment. Inspect the serialized keyframes, including rounding.
    keys = tracks[name + "__" + prop]["keyframes"]

    if t <= keys[0]["t"]:
        return keys[0]["value"]

    if t >= keys[-1]["t"]:
        return keys[-1]["value"]

    lo = 0
    hi = len(keys) - 1

    while hi - lo > 1:
        mid = (lo + hi) // 2

        if keys[mid]["t"] <= t:
            lo = mid
        else:
            hi = mid

    left = keys[lo]
    right = keys[hi]

    u = (t - left["t"]) / (right["t"] - left["t"])

    a = left["value"]
    b = right["value"]

    if a == b:
        return a

    if (
        left["easing"] == "ease_in_out_sine"
        and right["easing"] == "ease_in_out_sine"
    ):
        assert prop == "opacity"
        u = 0.5 - 0.5 * math.cos(PI * u)
    else:
        assert left["easing"] == "linear"
        assert right["easing"] == "linear"

    if isinstance(a, list):
        return [mix(x, y, u) for x, y in zip(a, b)]

    return mix(a, b, u)


def check_photograph_coverage(shot_number, photo, t, fov):
    name = photo["name"]
    distance = photo["distance"]

    position = linear_track_value(name, "position", t)
    scale = linear_track_value(name, "scale", t)

    assert abs(position[2] + distance) < 0.00001
    assert max(scale) - min(scale) < 0.000001

    geometry = nodes[name]["mesh"]["geometry"]["plane"]
    width, height = geometry["size"]

    assert abs(width / height - PHOTO_ASPECT) < 1e-9

    width *= scale[0]
    height *= scale[1]

    visible_height = (
        2.0 * distance * math.tan(radians(fov) * 0.5)
    )
    visible_width = visible_height * PHOTO_ASPECT

    # Signed excess beyond the four edges, expressed as fractions of
    # the respective frame dimensions. This accounts for the intentional
    # off-centre crop, not just the nominal photograph magnification.
    margins = (
        (width * 0.5 - position[0]) / visible_width - 0.5,
        (width * 0.5 + position[0]) / visible_width - 0.5,
        (height * 0.5 - position[1]) / visible_height - 0.5,
        (height * 0.5 + position[1]) / visible_height - 0.5,
    )

    assert min(margins) > 0.065, (
        "Insufficient photograph overscan",
        shot_number, name, t, margins,
    )

    assert distance >= PHOTO_FRONT_DISTANCE
    assert distance < 300.0


def check_photographic_dissolve(shot_number, rig):
    edit = WONDER_EDITS[shot_number]
    photos = rig["photographs"]

    if len(edit) == 1:
        assert len(photos) == 1
        assert photos[0]["role"] == "outgoing"
        return

    assert len(photos) == 2

    rear, front = photos

    assert rear["role"] == "outgoing"
    assert front["role"] == "incoming"
    assert rear["wonder"] == edit[0]
    assert front["wonder"] == edit[1]

    assert rear["distance"] == PHOTO_REAR_DISTANCE
    assert front["distance"] == PHOTO_FRONT_DISTANCE
    assert rear["distance"] > front["distance"]

    outgoing = rear["name"]
    incoming = front["name"]

    start, finish, retired = dissolve_times(shot_number)

    first_frame, last_frame = scene_window(shot_number)

    assert first_frame / FPS <= start
    assert retired < last_frame / FPS
    assert 0.30 < finish - start < 0.60

    incoming_keys = tracks[incoming + "__opacity"]["keyframes"]
    outgoing_keys = tracks[outgoing + "__opacity"]["keyframes"]

    sine_keys = [
        key for key in incoming_keys
        if key["easing"] == "ease_in_out_sine"
    ]

    assert len(sine_keys) == 2
    assert sine_keys[0]["t"] == start
    assert sine_keys[0]["value"] == 0.0
    assert sine_keys[1]["t"] == finish
    assert sine_keys[1]["value"] == 1.0

    assert all(
        key["easing"] == "linear"
        for key in outgoing_keys
    )

    # Neither photographic surface may contain partial UV crops,
    # intermediate materials, child meshes or opacity-bearing parents.
    for photo in photos:
        name = photo["name"]
        material_id = nodes[name]["mesh"]["material"]

        assert materials[material_id]["map"] == {
            "texture": "nb3_" + WONDER_NAMES[photo["wonder"]],
        }

        assert not any(
            node.get("parent") == name
            for node in nodes.values()
        )

    for parent in (rig["bearing"], rig["elevation"]):
        assert "opacity" not in nodes[parent]
        assert parent + "__opacity" not in tracks
        assert nodes[parent]["transform"]["scale"] == uniform(1.0)

    midpoint = mix(start, finish, 0.5)

    assert linear_track_value(
        outgoing, "opacity", start,
    ) == 1.0

    assert linear_track_value(
        incoming, "opacity", start,
    ) == 0.0

    assert linear_track_value(
        outgoing, "opacity", midpoint,
    ) == 1.0

    assert abs(
        linear_track_value(incoming, "opacity", midpoint) - 0.5
    ) < 1e-8

    assert linear_track_value(
        incoming, "opacity", finish,
    ) == 1.0

    assert linear_track_value(
        outgoing, "opacity", finish,
    ) == 1.0

    assert linear_track_value(
        outgoing, "opacity", retired,
    ) == 0.0

    assert linear_track_value(
        incoming, "opacity", retired,
    ) == 1.0

    # Check all output samples and intermediate times throughout the
    # exchange, including the short retirement gate. Normal front-over-
    # back composition must never expose the sky beneath the two views.
    test_times = clock(
        start, retired, 120,
        [
            start,
            midpoint,
            finish,
            retired - PHOTO_GATE_SECONDS,
            retired,
        ],
    )

    previous_incoming = 0.0

    for t in test_times:
        old_alpha = linear_track_value(
            outgoing, "opacity", t,
        )

        new_alpha = linear_track_value(
            incoming, "opacity", t,
        )

        expected = photographic_progress(start, finish, t)

        assert abs(new_alpha - expected) < 0.00001, (
            shot_number, t, new_alpha, expected,
        )

        assert new_alpha >= previous_incoming - 0.000001
        previous_incoming = new_alpha

        if t <= finish:
            assert old_alpha == 1.0

        if old_alpha < 1.0:
            assert new_alpha == 1.0

        composite_coverage = (
            new_alpha + old_alpha * (1.0 - new_alpha)
        )

        assert abs(composite_coverage - 1.0) < 0.000001, (
            "Photographic foundation exposed",
            shot_number, t, old_alpha, new_alpha,
        )


def check_scenery():
    assert len(textures) == 7
    assert set(WONDER_FILES) == set(range(1, 8))
    assert set(scenery_rigs) == set(range(1, 14))
    assert set(WONDER_EDITS) == set(range(1, 14))

    assert abs(PHOTO_ASPECT - 1920.0 / 1080.0) < 1e-10

    assert (
        130.0 < PHOTO_FRONT_DISTANCE
        < PHOTO_REAR_DISTANCE
        < 300.0
    )

    assert 0.0 < PHOTO_GATE_SECONDS < 0.1 / FPS

    assert "fog" not in environment
    assert "distant_daylight" not in materials

    # Seven unique images, seven shared photographic materials.
    # No per-region materials or white intermediary passes.
    photo_materials = {
        name for name, definition in materials.items()
        if "map" in definition
    }

    assert photo_materials == {
        "photo_" + wonder_name
        for wonder_name in WONDER_NAMES.values()
    }

    assert len(photo_materials) == 7

    assert not any(
        name.startswith("photo_region_")
        for name in materials
    )

    assert not any(
        "_region_" in name or name.endswith("_exchange")
        for name in nodes
        if name.startswith("scenery_")
    )

    expected_order = []

    for wonder_id, filename in WONDER_FILES.items():
        texture_id = "nb3_" + WONDER_NAMES[wonder_id]
        material_id = "photo_" + WONDER_NAMES[wonder_id]

        assert textures[texture_id] == {
            "src": "nb3_wonders/" + filename,
            "size": 2048,
        }

        definition = materials[material_id]

        assert definition["color"] == "#FFFFFF"
        assert definition["unlit"] is True
        assert definition["map"] == {"texture": texture_id}

    all_planes = []

    for shot_number in range(1, 14):
        edit = WONDER_EDITS[shot_number]
        rig = scenery_rigs[shot_number]

        first, last = scene_window(shot_number)
        photos = rig["photographs"]

        assert set(rig) == {
            "bearing", "elevation", "photographs",
        }

        assert len(edit) in (1, 4)
        assert len(photos) == (2 if len(edit) == 4 else 1)

        if len(edit) == 4:
            assert edit[1] == edit[0] + 1

            start = beat(edit[2])
            finish = beat(edit[3])

            assert first / FPS <= start < finish
            assert finish + 1.0 / FPS < last / FPS
            assert 0.30 <= finish - start <= 0.60

        for photo in photos:
            wonder_id = photo["wonder"]
            name = photo["name"]

            if not expected_order or expected_order[-1] != wonder_id:
                expected_order.append(wonder_id)

            assert nodes[name]["parent"] == rig["elevation"]
            assert nodes[name]["mesh"]["material"] == (
                "photo_" + WONDER_NAMES[wonder_id]
            )

        check_photographic_dissolve(shot_number, rig)

        local_planes = [item["name"] for item in photos]

        # The elevation pivot may only carry its one or two complete
        # photographs. An extra sheet cannot silently enter this rig.
        actual_children = {
            name for name, node in nodes.items()
            if node.get("parent") == rig["elevation"]
        }

        assert actual_children == set(local_planes)

        all_planes.extend(local_planes)

        for name in local_planes:
            mesh_info = nodes[name]["mesh"]

            assert mesh_info["cast_shadows"] is False
            assert mesh_info["receive_shadows"] is False

            # Examine every delivered frame outside this shot. A rig
            # may never leak into an adjoining shot or into the card.
            for frame in range(FRAME_COUNT):
                if first <= frame < last:
                    continue

                alpha = linear_track_value(
                    name, "opacity", round(frame / FPS, 6),
                )

                assert alpha == 0.0, (
                    "Scenery visibility outside shot",
                    name, frame, alpha,
                )

        for frame in range(first, last):
            t = round(frame / FPS, 6)

            eye, azimuth, elevation, fov = camera_at(
                shot_number, t,
            )

            rig_position = linear_track_value(
                rig["bearing"], "position", t,
            )

            rig_bearing = linear_track_value(
                rig["bearing"], "rotation", t,
            )

            rig_elevation = linear_track_value(
                rig["elevation"], "rotation", t,
            )

            assert max(
                abs(a - b)
                for a, b in zip(eye, rig_position)
            ) < 0.00001

            assert abs(
                rig_bearing[1] - degrees(azimuth)
            ) < 0.00001

            assert abs(
                rig_elevation[0] + degrees(elevation)
            ) < 0.00001

            # The camera-aligned parent has no scale or opacity track.
            # Only the photographic meshes have animated opacity.
            assert rig["bearing"] + "__opacity" not in tracks
            assert rig["elevation"] + "__opacity" not in tracks

            alphas = []

            for photo in photos:
                check_photograph_coverage(
                    shot_number, photo, t, fov,
                )

                alphas.append(linear_track_value(
                    photo["name"], "opacity", t,
                ))

            # At least one photographic layer must remain opaque at
            # every frame. A dissolve cannot expose the fallback sky.
            assert max(alphas) >= 0.999999, (
                "Uncovered scenery frame",
                shot_number, frame, alphas,
            )

            if len(photos) == 2 and alphas[1] < 0.999999:
                assert alphas[0] >= 0.999999

    assert expected_order == [1, 2, 3, 4, 5, 6, 7]

    assert len(all_planes) == len(set(all_planes))

    # Thirteen world shots and four incoming location changes.
    # The white editorial paper is the only non-photographic plane
    # anywhere in the scene.
    assert len(all_planes) == 17

    physical_planes = {
        name for name, node in nodes.items()
        if "mesh" in node
        and "plane" in node["mesh"]["geometry"]
    }

    assert physical_planes == (
        set(all_planes) | {"end_slate_paper"}
    )

    # Confirm that the photographic subsystem cannot leave extra
    # surfaces active across a cut or in the editorial card.
    for frame in range(FRAME_COUNT):
        t = round(frame / FPS, 6)

        active = [
            name for name in all_planes
            if linear_track_value(name, "opacity", t) > 0.000001
        ]

        if frame >= cut_frames[-2]:
            assert not active, (frame, active)
        else:
            assert 1 <= len(active) <= 2, (frame, active)

    # Verify that each collecting shot has the intended single image
    # throughout the complete reading and collection window.
    for index, (_, pickup, shot_number, _) in enumerate(LAB_RUN):
        edit = WONDER_EDITS[shot_number]

        assert edit == (index + 2,)

        photo = scenery_rigs[shot_number]["photographs"][0]

        assert photo["wonder"] == index + 2

        for b in (
            pickup - COIN_APPROACH,
            pickup - 0.50,
            pickup,
            pickup + COIN_POP,
        ):
            assert linear_track_value(
                photo["name"], "opacity", beat(b),
            ) == 1.0

    assert WONDER_EDITS[1] == (1,)
    assert WONDER_EDITS[13] == (7,)
    assert 14 not in scenery_rigs

    card_start = round(cut_frames[-2] / FPS, 6)

    for name in all_planes:
        assert linear_track_value(
            name, "opacity", card_start,
        ) == 0.0

        assert linear_track_value(
            name, "opacity", DURATION,
        ) == 0.0


def validate():
    assert DURATION == 20.2
    assert FRAME_COUNT == 606

    assert scene["canvas"] == {
        "width": 1920,
        "height": 1080,
        "fps": 30,
    }

    assert scene["timeline"]["duration"] == 20.2
    assert scene["timeline"]["loop"] == "once"

    assert len(shot_list) == 14
    assert len(cut_frames) == len(shot_list) + 1
    assert cut_frames[-1] == FRAME_COUNT

    elapsed = 0.0

    for i, item in enumerate(shot_list):
        assert item["duration"] > 0

        elapsed += item["duration"]

        frame_position = elapsed * FPS

        assert abs(frame_position - round(frame_position)) < 1e-7, (
            item["name"], frame_position,
        )

        assert round(frame_position) == cut_frames[i + 1]

    assert elapsed == DURATION
    assert sum(s["duration"] for s in shot_list) == DURATION

    assert cut_frames == [
        0,
        cut_at(2), cut_at(4), cut_at(8), cut_at(10),
        cut_at(11), cut_at(14), cut_at(18), cut_at(21),
        cut_at(24), cut_at(28), cut_at(30), cut_at(32),
        cut_at(36), FRAME_COUNT,
    ]

    assert shot_list[-1]["name"] == "14_Made_with_Astra"
    assert "transition" not in shot_list[-1]
    assert cut_frames[-2] == 537

    expected_labs = ["Gemini", "Anthropic", "DeepSeek", "Mistral"]

    assert [entry[0] for entry in LAB_RUN] == expected_labs
    assert list(coin_nodes) == expected_labs
    assert coin_beats == [7, 13, 16, 20]
    assert len(cues["coins"]) == 4
    assert cues["coins"] == [beat(k) for k in coin_beats]
    assert cues["coins"] == [
        3.87109, 6.77431, 8.22592, 10.1614,
    ]
    assert cues["end_chime"] == 18.871

    for lab, pickup, shot_number, view_yaw in LAB_RUN:
        parts = coin_nodes[lab]
        root = parts["root"]
        mount = parts["mount"]
        mark = parts["mark"]
        label = parts["label"]

        assert nodes[mount]["parent"] == root
        assert nodes[mark]["parent"] == mount
        assert nodes[label]["parent"] == mount
        assert nodes[mark]["svg"]["src"] == COIN_ART[lab][0]
        assert nodes[mark]["svg"]["width"] == COIN_ART[lab][3]
        assert nodes[label]["transform"]["position"][1] == COIN_LABEL_Y[lab]
        assert nodes[mount]["transform"]["scale"] == uniform(1.0)
        assert nodes[label]["text"]["content"] == lab
        assert nodes[label]["text"]["font"] == "inter_bold"

        assert nodes[mark]["transform"]["position"][2] > 0.136
        assert nodes[label]["transform"]["position"][2] > 0.136

        first = cut_frames[shot_number - 1]
        last = cut_frames[shot_number]
        appearance = pickup - COIN_APPROACH
        settled = appearance + COIN_SETTLE

        # Neither a cut nor the previous collectible may steal the read.
        assert first < frame_at(beat(appearance))
        assert frame_at(beat(pickup + COIN_POP)) < last

        readable_frames = (
            frame_at(beat(pickup)) - frame_at(beat(settled))
        )

        assert readable_frames >= 22, (lab, readable_frames)

        scale_keys = tracks[root + "__scale"]["keyframes"]
        opacity_keys = tracks[root + "__opacity"]["keyframes"]

        assert scale_keys[0]["value"] == uniform(EPS)
        assert scale_keys[-1]["value"] == uniform(EPS)
        assert opacity_keys[0]["value"] == 0.0
        assert opacity_keys[-1]["value"] == 0.0

        assert any(
            key["t"] == beat(pickup)
            and key["value"] == uniform(COIN_SIZE[lab])
            for key in scale_keys
        )

        # Uniform scale is essential: no logo may be squashed during
        # either its entrance or its collection.
        for key in scale_keys:
            x, y, z = key["value"]
            assert x == y == z

        bearings = tracks[root + "__rotation"]["keyframes"]
        faces = tracks[mount + "__rotation"]["keyframes"]

        assert len(bearings) == len(faces)

        for bearing_key, face_key in zip(bearings, faces):
            assert bearing_key["t"] == face_key["t"]

            x, yaw, z = bearing_key["value"]
            pitch, y, roll = face_key["value"]

            assert x == 0.0 and z == 0.0
            assert y == 0.0

            azimuth, elevation = pickup_view(
                shot_number, bearing_key["t"],
            )

            # The instantaneous enamel bearing may only depart from
            # the authored camera by the small physical wobble.
            assert abs(yaw - degrees(azimuth)) <= 4.251, lab
            assert abs(pitch + degrees(elevation)) <= 1.451, lab
            assert abs(roll) <= 0.421, (lab, roll)
            assert abs(yaw) < 75.0, (lab, yaw)

    # Gemini retains its original spark size and optical centre inside
    # the composite insert. The gold annulus uses the solid-fill pass.
    assert abs(COIN_ART["Gemini"][3] * 0.5 - 0.790) < 1e-8
    assert 'fill="#E8B64F"' in GEMINI_SVG
    assert 'fill="url(#geminiBlue)"' in GEMINI_SVG
    assert GEMINI_SVG.count("<path") == 2

    # Verify the occupied pixel cells and all five authentic solid bands.
    assert MISTRAL_SVG.count("<rect ") == 20
    assert "<path" not in MISTRAL_SVG
    assert "<linearGradient" not in MISTRAL_SVG
    assert MISTRAL_GRID[3][1] == "0101010"
    assert MISTRAL_GRID[4][1] == "1110111"

    for colour, cells in MISTRAL_GRID:
        assert MISTRAL_SVG.count(
            'fill="%s"' % colour
        ) == cells.count("1")

    # The thumbnail emblem is present at the first sample without
    # relying on a reveal track, a camera attachment or an opacity fade.
    assert nodes[opening_blossom]["svg"]["src"] == OPENAI_SVG
    assert nodes[opening_blossom]["svg"]["width"] >= 1.0
    assert nodes[opening_blossom]["parent"] == crown
    assert nodes[crown]["parent"] == badge
    assert nodes[badge]["parent"] == harbour
    assert opening_blossom + "__opacity" not in tracks
    assert opening_blossom + "__scale" not in tracks
    assert nodes[opening_blossom]["transform"]["position"][2] > 0.129

    badge_scale_keys = tracks[badge + "__scale"]["keyframes"]
    badge_opacity_keys = tracks[badge + "__opacity"]["keyframes"]

    assert badge_scale_keys[0]["value"] == uniform(1.0)
    assert badge_scale_keys[0]["t"] > beat(4)
    assert badge_opacity_keys[0]["value"] == 1.0
    assert badge_opacity_keys[-1]["value"] == 0.0
    assert badge_opacity_keys[-1]["t"] < beat(
        coin_beats[0] - COIN_APPROACH
    )

    for key in badge_scale_keys:
        x, y, z = key["value"]
        assert x == y == z

    assert nodes[card_openai]["svg"]["src"] == OPENAI_SVG
    assert nodes[card_motion]["svg"]["src"] == MOTION_SVG
    assert 'fill="#8C8C8C"' in MOTION_SVG
    assert 'fill="#171717"' in MOTION_SVG
    assert "fill-opacity" not in MOTION_SVG
    assert nodes[card_openai_word]["text"]["content"] == "OpenAI"
    assert nodes[card_motion_word]["text"]["content"] == "Motion SDK"

    assert nodes[title]["text"]["content"] == "GPT-6.3 ASTRA"
    assert nodes[credit]["text"]["content"] == (
        "Made with GPT-6.3 Astra + Motion SDK"
    )
    assert nodes[url]["text"]["content"] == "motionsdk.dev"

    assert materials["card_white"]["unlit"] is True
    assert materials["card_white"]["color"] == "#FFFFFF"
    assert post["tone_mapping"] == "neutral"
    assert post["exposure"] >= 1.0

    assert len(card_entries) == 9
    assert max(item["end"] for item in card_entries.values()) == 38.0

    for name, entry in card_entries.items():
        assert nodes[name]["parent"] == card
        assert 36.0 <= entry["start"] < entry["end"] <= 38.0

        opacity_keys = tracks[name + "__opacity"]["keyframes"]
        position_keys = tracks[name + "__position"]["keyframes"]

        assert opacity_keys[0]["value"] == 0.0
        assert opacity_keys[-2]["t"] <= beat(38)
        assert opacity_keys[-2]["value"] == 1.0
        assert opacity_keys[-1]["t"] == DURATION
        assert opacity_keys[-1]["value"] == 1.0

        assert position_keys[-2]["value"] == entry["resting"]
        assert position_keys[-1]["value"] == entry["resting"]
        assert position_keys[-1]["t"] == DURATION

    assert sum("svg" in node for node in nodes.values()) == 7

    check_scenery()

    # Every declared photograph is actually connected to a material,
    # and every photographic material is used by a native plane.
    mapped_textures = {
        definition["map"]["texture"]
        for definition in materials.values()
        if "map" in definition
    }

    assert mapped_textures == set(textures)

    used_mesh_materials = {
        node["mesh"]["material"]
        for node in nodes.values()
        if "mesh" in node
    }

    assert "distant_daylight" not in used_mesh_materials

    assert sum(
        "map" in definition
        for definition in materials.values()
    ) == 7

    for wonder_id in WONDER_NAMES:
        assert (
            "photo_" + WONDER_NAMES[wonder_id]
        ) in used_mesh_materials

    keyframe_count = sum(
        len(item["keyframes"]) for item in tracks.values()
    )

    assert keyframe_count < 60000, keyframe_count

    for name, node in nodes.items():
        assert "transform" in node, name

        assert sum(
            kind in node for kind in ("mesh", "text", "svg")
        ) <= 1, name

        for key in ("position", "rotation", "scale"):
            values = node["transform"][key]

            assert len(values) == 3, (name, key)

            for value in values:
                assert math.isfinite(value), (name, key, value)

            if key == "scale":
                assert min(values) >= EPS, (name, values)

        if "parent" in node:
            assert node["parent"] in nodes, name

            seen = {name}
            parent = node["parent"]

            while parent is not None:
                assert parent not in seen, name
                seen.add(parent)
                parent = nodes[parent].get("parent")

        if "mesh" in node:
            assert node["mesh"]["material"] in materials, name

        if "text" in node:
            assert node["text"]["material"] in materials, name

        if "svg" in node:
            artwork = node["svg"]

            assert artwork["width"] > 0.0, name
            assert artwork["anchor"] == [0.5, 0.5], name
            assert artwork["src"].startswith("<svg"), name
            assert artwork["src"].endswith("</svg>"), name
            assert "viewBox=" in artwork["src"], name
            assert any(
                shape in artwork["src"]
                for shape in ("<path", "<rect", "<circle")
            ), name

            assert "<text" not in artwork["src"], name
            assert "<image" not in artwork["src"], name
            assert "<filter" not in artwork["src"], name
            assert "material" not in artwork, name

    for name, item in tracks.items():
        assert item["target"] in nodes
        assert item["keyframes"], name

        previous = -1.0

        for frame in item["keyframes"]:
            assert previous < frame["t"] <= DURATION, name
            previous = frame["t"]

            value = frame["value"]

            if isinstance(value, list):
                assert all(math.isfinite(v) for v in value), name
            else:
                assert math.isfinite(value), name

            if item["property"] == "scale":
                assert min(value) >= EPS, (name, value)

    # The absolute visor mount must never be overwritten by a gaze track.
    assert "visor_eye_mount__position" not in tracks

    mount_position = nodes["visor_eye_mount"]["transform"]["position"]

    assert abs(mount_position[1] - EYE_MOUNT_Y) < 1e-6
    assert mount_position[2] > LENS_FRONT

    gaze_keys = tracks["astra_gaze_offset__position"]["keyframes"]

    for keyframe in gaze_keys:
        x, y, z = keyframe["value"]

        assert abs(x) < 0.06
        assert abs(y) < 0.05
        assert z == 0.0

    # Explicitly reject accidental upright rings from the original build.
    for node in nodes.values():
        if "mesh" in node:
            geometry = node["mesh"]["geometry"]
            assert "torus" not in geometry

    # Confirm grounded path endpoints.
    assert abs(path(music(0.0))[1] - surface("harbour", music(0.0))) < 1e-7

    for i, jump in enumerate(JUMPS):
        a, end = jump[:2]

        assert abs(path(a)[1] - jump_height(i, a)) < 1e-6
        assert abs(path(end)[1] - jump_height(i, end)) < 1e-6

    assert abs(path(LANDING)[1] - surface("summit", LANDING)) < 1e-7

    mesh_count = sum("mesh" in node for node in nodes.values())

    return mesh_count, keyframe_count


def main():
    if len(sys.argv) != 2:
        raise SystemExit(
            "Usage: python3 gen_scene.py OUT_SCENE.json"
        )

    destination = Path(sys.argv[1]).expanduser()

    if destination.name == "cues.json":
        raise SystemExit(
            "The scene output must not be named cues.json."
        )

    mesh_count, keyframe_count = validate()

    destination.parent.mkdir(parents=True, exist_ok=True)

    with destination.open("w", encoding="utf-8") as out:
        json.dump(
            scene, out,
            ensure_ascii=False,
            allow_nan=False,
            separators=(",", ":"),
        )
        out.write("\n")

    cue_path = destination.parent / "cues.json"

    with cue_path.open("w", encoding="utf-8") as out:
        json.dump(
            cues, out,
            ensure_ascii=False,
            allow_nan=False,
            indent=2,
        )
        out.write("\n")

    print("Wrote %s" % destination)
    print("Wrote %s" % cue_path)

    print(
        "%d meshes, %d nodes, %d tracks, %d keyframes"
        % (mesh_count, len(nodes), len(tracks), keyframe_count)
    )

    print(
        "%d native SVG marks, %d branded collectibles"
        % (
            sum("svg" in node for node in nodes.values()),
            len(coin_nodes),
        )
    )

    print(
        "%d scenic textures, %d isolated world-shot rigs, "
        "%d photographic dissolves"
        % (
            len(textures),
            len(scenery_rigs),
            sum(len(edit) == 4 for edit in WONDER_EDITS.values()),
        )
    )

    print(
        "Scenery: "
        + " -> ".join(
            WONDER_NAMES[i] for i in range(1, 8)
        )
    )

    print(
        "%d continuous photographic planes, "
        "7 shared photographic materials, no atmospheric sheets."
        % sum(
            len(rig["photographs"])
            for rig in scenery_rigs.values()
        )
    )

    print(
        "Photographic checks: opaque foundations, "
        "one-beat sine reveals, complete frame coverage."
    )

    print(
        "Scenery coverage checked through frame %d; "
        "editorial card isolated from frame %d."
        % (cut_frames[-2] - 1, cut_frames[-2])
    )

    print(
        "%d shots, %d frames, %.1f seconds"
        % (len(shot_list), FRAME_COUNT, DURATION)
    )

    print(
        "Collection cues: "
        + ", ".join(
            "%s %.5fs" % (lab, beat(pickup))
            for lab, pickup, _, _ in LAB_RUN
        )
    )

    print(
        "Cumulative shot boundaries: "
        + ", ".join(str(f) for f in cut_frames)
    )

    print("Minimum animated and resting scale: %.3f" % EPS)


if __name__ == "__main__":
    main()
