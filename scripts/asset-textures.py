#!/usr/bin/env python3
"""Generate the asset library's photoreal textures with Nano Banana 3.

Each recipe below becomes `assets/library/materials/<name>.asset.json` plus
its images: a seamless albedo (or a decal with alpha) from the image model,
and the normal and ORM (occlusion, roughness, metalness) maps derived from
it here. Run `motion-sdk assets build` and `motion-sdk assets thumbnails`
afterwards.

    AI_GATEWAY_API_KEY=... python3 scripts/asset-textures.py [--only brick-red,...] [--work DIR] [--regen]

Credentials: AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN (Vercel AI Gateway),
never printed or written anywhere. Raw model output is cached in --work so
the derived maps can be re-tuned without generating again. Needs Pillow and
numpy.
"""

import argparse
import base64
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

import numpy as np
from PIL import Image

MODEL = "google/gemini-nano-banana-3"
URL = "https://ai-gateway.vercel.sh/v1/chat/completions"
EDGE = 1024
ROOT = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "assets", "library", "materials"))

TILE = (
    "Seamless tileable texture, photographed straight on, orthographic top-down view, "
    "flat even diffuse overcast lighting, no shadows, no specular highlights, no vignette, "
    "no perspective, no text, no logos, no watermark, edges wrap seamlessly on all four sides, "
    "uniform detail across the whole frame, photoreal, high detail."
)
CUTOUT = (
    "Isolated on a pure flat white background (#ffffff) with nothing else, crisp edges, "
    "flat even lighting, front view, no shadow on the background, no text, no logos, "
    "no watermark, photoreal, high detail."
)

# kind: tile (seamless PBR set) or cutout (alpha decal) or plate (opaque
# decal or atlas, used with its own UVs). tile: metres one repeat covers.
# height: normal-map strength; rough: (base, spread); metal: 0..1;
# delight: how much low-frequency lighting to flatten.
RECIPES = [
    dict(name="brick-red", title="Red brick", tile=1.15, height=3.0, rough=(0.86, 0.12),
         tags=["brick", "wall", "facade", "masonry", "red", "victorian", "terrace"],
         desc="Weathered red clay brick in running bond with recessed lime mortar.",
         prompt="Weathered red clay brick wall in running bond with recessed pale lime mortar joints, "
                "slightly uneven bricks with chips and soot."),
    dict(name="brick-yellow", title="Yellow stock brick", tile=1.15, height=3.0, rough=(0.88, 0.1),
         tags=["brick", "wall", "facade", "masonry", "yellow", "london", "stock"],
         desc="Sooty yellow London stock brick in Flemish bond with grey mortar.",
         prompt="Old yellow London stock brick wall in Flemish bond, sooty and mottled with grey mortar joints."),
    dict(name="stucco-cream", title="Painted stucco", tile=2.0, height=1.2, rough=(0.82, 0.1),
         tags=["stucco", "render", "plaster", "wall", "facade", "painted", "cream"],
         desc="Painted lime render in warm cream with trowel marks, hairline cracks and light grime.",
         prompt="Exterior wall of painted lime render stucco in warm cream, subtle trowel marks, faint hairline "
                "cracks and light rain streak grime."),
    dict(name="paint-wood", title="Painted timber", tile=1.0, height=1.6, rough=(0.5, 0.15), tint=True,
         tags=["wood", "painted", "timber", "door", "shopfront", "panel", "joinery"],
         desc="Off-white gloss-painted timber with grain showing through and small chips; tint it with `color`.",
         prompt="Off-white gloss painted timber boards with vertical wood grain visible through the paint, "
                "a few small chips and scuffs, very light neutral colour."),
    dict(name="limestone", title="Dressed limestone", tile=1.2, height=1.6, rough=(0.8, 0.1),
         tags=["stone", "limestone", "sill", "cornice", "ashlar", "trim", "pale"],
         desc="Pale dressed limestone ashlar with fine pitting and faint weathering.",
         prompt="Pale beige dressed limestone ashlar blocks with thin joints, fine pitting and faint weathering."),
    dict(name="roof-tiles-clay", title="Clay roof tiles", tile=1.4, height=3.5, rough=(0.8, 0.12),
         tags=["roof", "tiles", "clay", "terracotta", "plain tiles"],
         desc="Overlapping terracotta plain roof tiles with moss in the gaps.",
         prompt="Overlapping rows of weathered terracotta plain clay roof tiles seen straight on, "
                "a little moss and lichen in the gaps."),
    dict(name="roof-slate", title="Slate roof", tile=1.4, height=3.0, rough=(0.62, 0.15),
         tags=["roof", "slate", "grey", "tiles"],
         desc="Overlapping natural grey-blue roof slates.",
         prompt="Overlapping rows of natural grey-blue roof slates seen straight on, uneven edges, slight weathering."),
    dict(name="asphalt-road", title="Road asphalt", tile=3.0, height=2.0, rough=(0.72, 0.18),
         tags=["asphalt", "road", "tarmac", "street", "ground", "urban"],
         desc="Worn dark asphalt with fine aggregate, tyre polish and faint oil stains.",
         prompt="Worn dark grey city road asphalt with fine mixed aggregate, subtle tyre polish and faint oil stains, evenly spread, with no cracks, patches, lines or markings."),
    dict(name="paving-slabs", title="Concrete paving slabs", tile=1.8, height=2.5, rough=(0.85, 0.1),
         tags=["paving", "pavement", "sidewalk", "slabs", "flagstones", "concrete", "ground"],
         desc="Grey square concrete paving slabs (60 cm) with dirty joints and gum spots.",
         prompt="Grey square concrete pavement paving slabs in a 3 by 3 grid, dirty joints, a few gum spots "
                "and subtle weathering."),
    dict(name="cobbles", title="Granite cobbles", tile=1.2, height=4.0, rough=(0.7, 0.18),
         tags=["cobbles", "setts", "granite", "street", "ground", "old town"],
         desc="Worn grey granite setts in rows with dark joints.",
         prompt="Worn grey granite cobblestone setts laid in rows with dark soil joints, polished tops."),
    dict(name="granite", title="Flamed granite", tile=0.8, height=1.2, rough=(0.78, 0.1),
         tags=["granite", "stone", "kerb", "curb", "speckled", "grey"],
         desc="Speckled grey flamed granite for kerbs, steps and bollards.",
         prompt="Speckled grey and black flamed granite stone surface, fine crystals."),
    dict(name="concrete", title="Cast concrete", tile=1.5, height=1.2, rough=(0.85, 0.08),
         tags=["concrete", "cast", "grey", "brutalist", "bench", "kerb"],
         desc="Smooth grey cast concrete with small air holes and faint form lines.",
         prompt="Smooth light grey cast concrete with small air holes, faint form lines and subtle staining."),
    dict(name="iron-painted", title="Painted cast iron", tile=0.5, height=1.4, rough=(0.45, 0.2), metal=0.0,
         tags=["iron", "cast iron", "black", "painted", "metal", "lamp post", "railing"],
         desc="Black painted cast iron with a slightly bumpy cast surface and worn edges.",
         prompt="Black gloss painted cast iron surface, slightly bumpy cast texture, paint worn thin in places "
                "with tiny rust specks."),
    dict(name="steel-galvanised", title="Galvanised steel", tile=0.6, height=0.6, rough=(0.42, 0.18), metal=1.0,
         tags=["steel", "galvanised", "zinc", "metal", "pole", "bin", "sheet"],
         desc="Dull galvanised steel with a crystalline spangle pattern.",
         prompt="Dull galvanised steel sheet with a crystalline zinc spangle pattern, light grey, faint scratches."),
    dict(name="wood-oak", title="Oiled oak", tile=1.0, height=1.0, rough=(0.55, 0.12),
         tags=["wood", "oak", "timber", "furniture", "table", "floor", "grain"],
         desc="Oiled oak boards with straight grain and fine rays.",
         prompt="Oiled natural oak wood boards with straight grain and fine medullary rays, warm honey colour."),
    dict(name="wood-walnut", title="Walnut", tile=1.0, height=1.0, rough=(0.45, 0.12),
         tags=["wood", "walnut", "dark", "furniture", "bookcase", "grain"],
         desc="Dark walnut with flowing grain, satin finish.",
         prompt="Dark walnut wood with flowing straight grain, satin oiled finish."),
    dict(name="wood-weathered", title="Weathered timber", tile=1.0, height=2.2, rough=(0.88, 0.08),
         tags=["wood", "weathered", "timber", "bench", "fence", "outdoor", "grey"],
         desc="Silver-grey weathered outdoor timber with checks and raised grain.",
         prompt="Silver grey weathered outdoor timber boards with drying cracks and raised grain."),
    dict(name="bark-oak", title="Oak bark", tile=0.8, height=4.5, rough=(0.9, 0.06),
         tags=["bark", "oak", "tree", "trunk", "furrowed"],
         desc="Deeply furrowed grey-brown oak bark.",
         prompt="Deeply furrowed grey brown oak tree bark with vertical ridges and a little green lichen."),
    dict(name="bark-birch", title="Birch bark", tile=0.8, height=1.6, rough=(0.75, 0.1),
         tags=["bark", "birch", "tree", "trunk", "white"],
         desc="White birch bark with dark horizontal lenticels and black fissures.",
         prompt="White silver birch tree bark with dark horizontal lenticels, peeling papery strips and black fissures."),
    dict(name="bark-pine", title="Pine bark", tile=0.8, height=4.0, rough=(0.88, 0.07),
         tags=["bark", "pine", "conifer", "tree", "trunk", "plates"],
         desc="Red-brown scaly pine bark plates.",
         prompt="Scaly red brown Scots pine tree bark with thick plates and dark cracks."),
    dict(name="grass-lawn", title="Lawn grass", tile=1.5, height=2.0, rough=(0.9, 0.06),
         tags=["grass", "lawn", "meadow", "ground", "green", "park"],
         desc="Dense green lawn grass seen from above, with clover and a few dry blades.",
         prompt="Dense green lawn grass seen from directly above with a little clover and a few dry blades."),
    dict(name="rock-granite", title="Weathered rock", tile=1.5, height=3.5, rough=(0.85, 0.1),
         tags=["rock", "stone", "boulder", "granite", "lichen", "cliff"],
         desc="Weathered grey rock with cracks and lichen patches.",
         prompt="Weathered grey granite rock face with cracks, rough grain and pale lichen patches."),
    dict(name="fabric-linen", color="#b8ab93", title="Linen upholstery", tile=0.3, height=1.4, rough=(0.92, 0.04), tint=True,
         tags=["fabric", "linen", "upholstery", "sofa", "cloth", "woven"],
         desc="Natural flax woven linen upholstery; tint it with `color`.",
         prompt="Close-up of light grey woven linen upholstery fabric, visible slub weave, very light neutral colour."),
    dict(name="fabric-cotton", title="Cotton jersey", tile=0.12, height=1.2, rough=(0.9, 0.04), tint=True,
         tags=["fabric", "cotton", "jersey", "knit", "clothing", "shirt"],
         desc="Fine off-white cotton jersey knit for clothing; tint it with `color`.",
         prompt="Extreme close-up of fine off-white cotton jersey knit fabric, visible knit loops, very light "
                "neutral colour."),
    dict(name="fabric-twill", color="#3d4b63", title="Cotton twill", tile=0.15, height=1.4, rough=(0.9, 0.04), tint=True,
         tags=["fabric", "twill", "denim", "trousers", "chino", "clothing"],
         desc="Indigo cotton twill (denim and chino weave); tint it with `color`.",
         prompt="Extreme close-up of light grey cotton twill fabric with diagonal weave lines, very light neutral colour."),
    dict(name="leather", color="#6e4631", title="Leather", tile=0.25, height=1.2, rough=(0.55, 0.12), tint=True,
         tags=["leather", "shoes", "armchair", "grain", "hide"],
         desc="Brown leather with fine pebble grain; tint it with `color`.",
         prompt="Close-up of light grey neutral full grain leather with fine pebble grain and soft creases."),
    dict(name="skin", title="Skin detail", tile=0.08, height=0.8, rough=(0.55, 0.08), tint=True,
         tags=["skin", "character", "pores", "human"],
         desc="Neutral pale skin micro detail (pores, fine lines) that takes its tone from `color`.",
         prompt="Extreme close-up of smooth human skin with fine pores and very faint fine lines, even pale "
                "neutral tone, no hair, no blemishes."),
    dict(name="hair-strands", color="#4b3528", title="Hair strands", tile=0.1, height=1.6, rough=(0.5, 0.15), tint=True,
         tags=["hair", "strands", "character"],
         desc="Dark brown flowing hair strands; tint it with `color`.",
         prompt="Close-up of straight flowing hair strands running top to bottom, light neutral grey colour, "
                "fine individual strands."),
    dict(name="ceramic-glazed", title="Glazed ceramic", tile=0.3, height=0.4, rough=(0.2, 0.08), tint=True,
         tags=["ceramic", "glaze", "pottery", "mug", "pot", "porcelain"],
         desc="White glazed stoneware with faint speckles; tint it with `color`.",
         prompt="Close-up of white glazed stoneware ceramic with faint brown speckles and subtle glaze variation."),
    dict(name="rubber", title="Tyre rubber", tile=0.3, height=1.0, rough=(0.85, 0.06),
         tags=["rubber", "tyre", "tire", "black"],
         desc="Black tyre rubber with fine moulding texture.",
         prompt="Close-up of black tyre rubber surface with a fine moulded matte texture and faint dust."),
    # Decals and atlases (their own UVs).
    dict(name="shop-signs", title="Shop fascia signs", kind="plate", aspect="1:1",
         tags=["sign", "signage", "shop", "fascia", "decal", "lettering"],
         desc="Four painted shop fascia boards (bakery, books, flowers, cafe), one per quarter of the image, "
              "for the shopfront `sign` parameter.",
         prompt="Four separate long horizontal painted wooden shop fascia sign boards stacked vertically, each "
                "filling exactly one quarter of the image height edge to edge, front view, no gaps. Top board: deep "
                "green with gold serif lettering BAKERY. Second: navy blue with cream lettering BOOKS. Third: "
                "burgundy with gold lettering FLOWERS. Bottom: black with cream lettering CAFE. Hand painted, slightly "
                "weathered, flat even lighting, no logos, no other text."),
    dict(name="shop-interiors", title="Shop interiors", kind="plate", aspect="1:1",
         tags=["shop", "interior", "window", "display", "decal", "backplate"],
         desc="Two warmly lit shop interiors seen through a window (top: bakery shelves, bottom: bookshop), "
              "the backplate behind shopfront glass.",
         prompt="Two views stacked vertically, each filling half of the image: top, the warmly lit interior of a "
                "small bakery seen straight on through a shop window with wooden shelves of bread and a counter; "
                "bottom, the warmly lit interior of a small bookshop seen straight on with tall wooden bookshelves. "
                "No people, no text, no logos, flat front view, photoreal."),
    dict(name="window-rooms", title="Room interiors", kind="plate", aspect="1:1",
         tags=["window", "interior", "room", "curtains", "decal", "backplate", "night"],
         desc="Two lit living rooms seen through a sash window (top: lamp and bookcase, bottom: curtains drawn "
              "half way), the backplate behind lit window glass.",
         prompt="Two views stacked vertically, each filling half of the image: top, a cosy living room at night "
                "seen straight on through a window, a warm table lamp, a bookcase and a framed painting; bottom, "
                "a bedroom at night seen straight on with patterned curtains half drawn and warm light. No people, "
                "no text, flat front view, photoreal."),
    dict(name="grime", title="Grime and wear", kind="cutout_dark", aspect="1:1",
         tags=["grime", "dirt", "wear", "stain", "decal", "weathering", "streaks"],
         desc="Dark rain streaks and splash-back dirt for the bottom of walls and street furniture (alpha).",
         prompt="Dark grey dirt and rain splash grime stains rising from the bottom edge, fading upwards, with a few "
                "vertical drip streaks, on a pure flat white background, no objects, no text."),
    dict(name="car-details", title="Car details", kind="plate", aspect="1:1",
         tags=["car", "headlight", "tail light", "grille", "wheel", "decal", "atlas"],
         desc="Generic car detail atlas in quarters: headlight (top left), tail light (top right), grille mesh "
              "(bottom left), five-spoke alloy wheel face (bottom right). No badges or plates.",
         prompt="A 2 by 2 grid of four close-up front views of generic modern car parts, each filling exactly one "
                "quarter: top left a clear projector headlight with chrome reflector; top right a red and amber LED "
                "tail light lens; bottom left a black honeycomb front grille mesh; bottom right a silver five spoke "
                "alloy wheel face with black tyre ring, centred. No badges, no logos, no number plates, no text, "
                "flat even lighting, photoreal."),
    dict(name="leaves-broadleaf", title="Broadleaf leaf card", kind="cutout", aspect="1:1",
         tags=["leaves", "foliage", "oak", "card", "tree", "cutout", "alpha"],
         desc="A twig cluster of green oak-like leaves for alpha-tested leaf cards.",
         prompt="A dense cluster of fresh green broadleaf tree leaves on thin twigs, filling the frame, seen from "
                "the side, natural varied greens."),
    dict(name="leaves-birch", title="Birch leaf card", kind="cutout", aspect="1:1",
         tags=["leaves", "foliage", "birch", "card", "tree", "cutout", "alpha"],
         desc="Small light-green birch leaves on fine drooping twigs, for alpha-tested leaf cards.",
         prompt="A cluster of small light green serrated birch leaves on fine drooping twigs, filling the frame."),
    dict(name="leaves-maple", title="Maple leaf card", kind="cutout", aspect="1:1",
         tags=["leaves", "foliage", "maple", "autumn", "card", "tree", "cutout", "alpha"],
         desc="Maple leaves turning orange and red, for alpha-tested leaf cards.",
         prompt="A cluster of maple leaves on twigs turning orange, red and yellow in autumn, filling the frame."),
    dict(name="needles-pine", title="Pine needle card", kind="cutout", aspect="1:1",
         tags=["needles", "pine", "conifer", "foliage", "card", "cutout", "alpha"],
         desc="A dark green pine bough for alpha-tested conifer cards.",
         prompt="A dark green pine tree bough with dense needles on a brown twig, filling the frame, seen from above."),
    dict(name="frond-palm", title="Palm frond card", kind="cutout", aspect="1:1",
         tags=["palm", "frond", "tropical", "foliage", "card", "cutout", "alpha"],
         desc="A single green palm frond for alpha-tested cards (stem along the middle).",
         prompt="A single green coconut palm frond with long leaflets, stem running from the bottom edge to the top "
                "edge through the middle, filling the frame."),
    dict(name="strands-willow", title="Willow strand card", kind="cutout", aspect="1:1",
         tags=["willow", "weeping", "foliage", "card", "cutout", "alpha"],
         desc="Hanging weeping-willow strands for alpha-tested curtain cards.",
         prompt="Long hanging weeping willow branches with narrow light green leaves, falling from the top edge to "
                "the bottom edge, filling the frame."),
]


def token():
    t = os.environ.get("AI_GATEWAY_API_KEY") or os.environ.get("VERCEL_OIDC_TOKEN")
    if not t:
        sys.exit("set AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN")
    return t


def full_prompt(r):
    kind = r.get("kind", "tile")
    if kind == "tile":
        return f"{r['prompt']} {TILE}"
    if kind in ("cutout", "cutout_dark"):
        return f"{r['prompt']} {CUTOUT}"
    return f"{r['prompt']} Square image."


REPAIR = ("This square texture tiles seamlessly at its outer edges, but it has hard seam lines along its "
          "vertical and horizontal centre lines where four tiles meet. Repair only those two centre seams so "
          "the pattern continues naturally across them: courses, joints, grain and colour line up. Keep "
          "everything else exactly as it is, with the same framing, scale, colours and flat lighting, and leave "
          "the outer edges untouched. Output the whole image.")


def generate(prompt, aspect="1:1", size="1K", retries=3, image=None):
    content = [{"type": "text", "text": prompt}]
    if image is not None:
        url = "data:image/png;base64," + base64.b64encode(image).decode()
        content.append({"type": "image_url", "image_url": {"url": url}})
    body = {
        "model": MODEL,
        "messages": [{"role": "user", "content": content}],
        "modalities": ["image", "text"],
        "image_config": {"aspect_ratio": aspect, "image_size": size},
    }
    last = None
    for attempt in range(retries):
        req = urllib.request.Request(URL, json.dumps(body).encode(),
                                     {"Authorization": "Bearer " + token(), "Content-Type": "application/json"})
        try:
            res = json.load(urllib.request.urlopen(req, timeout=300))
            images = res["choices"][0]["message"].get("images") or []
            if images:
                data = images[0]["image_url"]["url"].split(",", 1)[1]
                return base64.b64decode(data)
            last = "no image in the reply"
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}: {e.read()[:200].decode(errors='replace')}"
        except Exception as e:  # network trouble: retry
            last = str(e)
        time.sleep(4 * (attempt + 1))
    raise RuntimeError(last)


# ---- image maths (everything wraps: the textures tile) -------------------

def blur(a, sigma):
    """Gaussian blur with wrap-around edges (FFT), per channel."""
    h, w = a.shape[:2]
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.fftfreq(w)[None, :]
    g = np.exp(-2.0 * (np.pi * sigma) ** 2 * (fx * fx + fy * fy))
    if a.ndim == 2:
        return np.real(np.fft.ifft2(np.fft.fft2(a) * g))
    return np.stack([np.real(np.fft.ifft2(np.fft.fft2(a[..., c]) * g)) for c in range(a.shape[2])], -1)


def srgb_to_lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def seam_score(a):
    """How much worse the wrap edges are than an average neighbouring pair."""
    g = a.mean(-1)
    inner_x = np.abs(np.diff(g, axis=1)).mean()
    inner_y = np.abs(np.diff(g, axis=0)).mean()
    edge_x = np.abs(g[:, 0] - g[:, -1]).mean()
    edge_y = np.abs(g[0, :] - g[-1, :]).mean()
    # Low-frequency mismatch: average of the outer bands.
    band = max(8, g.shape[0] // 32)
    lf_x = abs(g[:, :band].mean() - g[:, -band:].mean())
    lf_y = abs(g[:band, :].mean() - g[-band:, :].mean())
    return max(edge_x / max(inner_x, 1e-6), edge_y / max(inner_y, 1e-6)), max(lf_x, lf_y)


def offset_blend(a, band=0.18):
    """Hide wrap seams: blend the image with itself offset by half, using the
    offset copy near the edges (where it is continuous) and the original in
    the middle."""
    h, w = a.shape[:2]
    b = np.roll(a, (h // 2, w // 2), (0, 1))
    def ramp(n):
        t = np.minimum(np.arange(n) + 0.5, n - np.arange(n) - 0.5) / (band * n)
        t = np.clip(t, 0, 1)
        return t * t * (3 - 2 * t)
    m = np.minimum(ramp(h)[:, None], ramp(w)[None, :])[..., None]
    return a * m + b * (1 - m)


def repair_seams(a, work, name, regen, band=0.14):
    """Roll the tile by half so its wrap seams cross at the centre, have the
    model repair that cross (an image edit), keep its result only in a
    feathered band around the cross (colour-matched to the tile), and roll
    back. The borders are never touched, so the tile stays seamless."""
    h, w = a.shape[:2]
    r = np.roll(a, (h // 2, w // 2), (0, 1))
    path = os.path.join(work, f"{name}.fix")
    if regen or not os.path.exists(path):
        buf = io.BytesIO()
        to_img(r).save(buf, "PNG")
        open(path, "wb").write(generate(REPAIR, image=buf.getvalue()))
    fixed = np.asarray(Image.open(path).convert("RGB").resize((w, h), Image.LANCZOS), dtype=np.float64) / 255.0

    def ramp(n):
        d = np.abs(np.arange(n) + 0.5 - n / 2) / (band * n)
        t = np.clip(1.0 - d, 0, 1)
        return t * t * (3 - 2 * t)
    m = np.maximum(ramp(h)[:, None], ramp(w)[None, :])
    ring = (m > 0.02) & (m < 0.6)
    for c in range(3):
        fs, rs = fixed[..., c][ring], r[..., c][ring]
        fixed[..., c] = (fixed[..., c] - fs.mean()) * (rs.std() / max(fs.std(), 1e-4)) + rs.mean()
    out = r * (1 - m[..., None]) + np.clip(fixed, 0, 1) * m[..., None]
    return np.roll(out, (-(h // 2), -(w // 2)), (0, 1))


def delight(lin, strength):
    """Flatten low-frequency lighting so repeats don't show as blotches."""
    lum = lin.mean(-1, keepdims=True)
    low = blur(lum, lin.shape[0] / 6.0)
    mean = lum.mean()
    gain = (mean / np.maximum(low, 1e-4)) ** strength
    return np.clip(lin * gain, 0, 1)


def derive(albedo_srgb, r):
    """Normal (OpenGL +Y) and ORM maps from the albedo's luminance."""
    lin = srgb_to_lin(albedo_srgb)
    lum = (lin * [0.2126, 0.7152, 0.0722]).sum(-1)
    lum = lum ** 0.6
    detail = lum - blur(lum, EDGE / 24.0)
    height = blur(detail, 0.9)
    height /= max(np.percentile(np.abs(height), 98), 1e-4)
    s = r.get("height", 2.0)
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 0.5 * s
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 0.5 * s
    n = np.stack([-dx, dy, np.ones_like(dx)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    normal = (n * 0.5 + 0.5)
    cavity = blur(height, 6.0) - height
    ao = np.clip(1.0 - np.maximum(cavity, 0) * 0.35, 0.45, 1.0)
    ao = blur(ao, 1.0)
    base, spread = r.get("rough", (0.8, 0.1))
    rough = np.clip(base + spread * (-height * 0.8 + (0.5 - lum) * 0.6), 0.04, 1.0)
    metal = np.full_like(rough, r.get("metal", 0.0))
    orm = np.stack([ao, rough, metal], -1)
    return normal, orm


def half(a, unit=False):
    """2x2 box downsample; `unit` renormalises encoded normals."""
    h = (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2]) * 0.25
    if unit:
        n = h * 2.0 - 1.0
        n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
        h = n * 0.5 + 0.5
    return h


def hex_of(lin_rgb):
    c = lin_to_srgb(np.clip(np.asarray(lin_rgb, dtype=np.float64), 0, 1))
    return "#" + "".join(f"{int(round(float(x) * 255)):02x}" for x in c)


def to_img(a, mode="RGB"):
    return Image.fromarray(np.clip(a * 255.0 + 0.5, 0, 255).astype(np.uint8), mode)


def cutout_alpha(rgb, dark=False):
    """Alpha from distance to the white background; colours bled into the
    transparent area so mips and filtering don't show a white fringe."""
    d = np.sqrt(((1.0 - rgb) ** 2).sum(-1)) / np.sqrt(3.0)
    if dark:
        a = np.clip((d - 0.02) / 0.5, 0, 1) ** 0.8
        col = np.zeros_like(rgb) + (rgb * a[..., None]).sum((0, 1)) / max(a.sum(), 1e-6)
        col = np.clip(rgb + (1 - a[..., None]) * (col - rgb), 0, 1)
        return col, a
    a = np.clip((d - 0.06) / 0.12, 0, 1)
    col = rgb.copy()
    w = a[..., None]
    for sigma in (2, 6, 16):
        num = blur(col * w, sigma)
        den = blur(w, sigma)
        fill = num / np.maximum(den, 1e-4)
        col = np.where(w > 0.5, col, fill)
    return np.clip(col, 0, 1), a


def save_webp(img, path, quality, alpha=False):
    img.save(path, "WEBP", quality=quality, method=6, exact=alpha, alpha_quality=100)
    data = open(path, "rb").read()
    return {"file": os.path.basename(path), "sha256": hashlib.sha256(data).hexdigest(),
            "bytes": len(data), "width": img.size[0], "height": img.size[1]}


def material_for(r):
    kind = r.get("kind", "tile")
    if kind == "tile":
        m = {"color": r.get("color", "#ffffff"), "roughness": 1.0, "metalness": 1.0 if r.get("metal", 0) > 0 else 0.0,
             "map": {"texture": "albedo"}, "normal_map": {"texture": "normal"},
             "normal_scale": 1.0, "metallic_roughness_map": {"texture": "orm"},
             "occlusion_map": {"texture": "orm"}}
        return m
    if kind == "cutout":
        return {"color": "#ffffff", "roughness": 0.7, "map": {"texture": "albedo"},
                "alpha_cutoff": 0.5, "double_sided": True, "sheen": 0.2}
    if kind == "cutout_dark":
        return {"color": "#ffffff", "roughness": 0.9, "map": {"texture": "albedo"}}
    return {"color": "#ffffff", "roughness": 0.6, "map": {"texture": "albedo"}}


def process_desc(r):
    kind = r.get("kind", "tile")
    if kind == "tile":
        seam = {"repaired": "rolled by half and the seam cross repaired by the same model as an image edit "
                            "(kept in a feathered band, colour-matched; prompt: " + REPAIR + ")",
                "offset-blended": "offset-blended with itself rolled by half"}.get(r.get("_seam"), "clean as generated")
        return ("albedo: low-frequency lighting flattened, wrap seams checked (" + seam + "), "
                "1024 px; normal (512 px): OpenGL +Y from the albedo's high-passed luminance; "
                "orm (512 px): occlusion from cavities, roughness from height and brightness, "
                "constant metalness")
    if kind in ("cutout", "cutout_dark"):
        return "alpha keyed from the white background, colours bled under transparent pixels, 1024 px"
    return "resized to 1024 px"


def build(r, work, regen):
    name = r["name"]
    kind = r.get("kind", "tile")
    raw_path = os.path.join(work, f"{name}.raw")
    prompt = full_prompt(r)
    if regen or not os.path.exists(raw_path):
        t0 = time.time()
        data = generate(prompt, r.get("aspect", "1:1"))
        open(raw_path, "wb").write(data)
        print(f"{name}: generated in {time.time() - t0:.0f}s", file=sys.stderr)
    img = Image.open(raw_path).convert("RGB").resize((EDGE, EDGE), Image.LANCZOS)
    a = np.asarray(img, dtype=np.float64) / 255.0
    files = {}
    note = ""
    fallback = {}
    if kind == "tile":
        lin = delight(srgb_to_lin(a), r.get("delight", 0.75))
        a = lin_to_srgb(lin)
        ratio, lf = seam_score(a)
        if ratio > 1.35 or lf > 0.015:
            try:
                a = repair_seams(a, work, name, regen)
                how = "repaired"
            except Exception as e:  # no gateway: fall back to a plain offset blend
                print(f"{name}: seam repair failed ({e}); offset-blending", file=sys.stderr)
                a = offset_blend(a)
                how = "offset-blended"
            ratio2, lf2 = seam_score(a)
            note = f"seam {ratio:.2f}/{lf:.3f} -> {ratio2:.2f}/{lf2:.3f} ({how})"
            r["_seam"] = how
        else:
            note = f"seam {ratio:.2f}/{lf:.3f} (clean)"
        normal, orm = derive(a, r)
        fallback = {"color": hex_of(srgb_to_lin(a).reshape(-1, 3).mean(0)),
                    "roughness": round(float(orm[..., 1].mean()), 3),
                    "metalness": float(r.get("metal", 0.0))}
        files["albedo"] = save_webp(to_img(a), os.path.join(ROOT, f"{name}.albedo.webp"), 82)
        files["normal"] = save_webp(to_img(half(normal, True)), os.path.join(ROOT, f"{name}.normal.webp"), 80)
        files["orm"] = save_webp(to_img(half(orm)), os.path.join(ROOT, f"{name}.orm.webp"), 80)
    elif kind in ("cutout", "cutout_dark"):
        col, alpha = cutout_alpha(a, dark=kind == "cutout_dark")
        rgba = np.concatenate([col, alpha[..., None]], -1)
        files["albedo"] = save_webp(to_img(rgba, "RGBA"), os.path.join(ROOT, f"{name}.albedo.webp"), 86, alpha=True)
        note = f"alpha coverage {alpha.mean():.2f}"
        w = alpha[..., None]
        fallback = {"color": hex_of((srgb_to_lin(col) * w).reshape(-1, 3).sum(0) / max(float(w.sum()), 1e-6))}
    else:
        files["albedo"] = save_webp(to_img(a), os.path.join(ROOT, f"{name}.albedo.webp"), 86)
    tile = r.get("tile", 1.0)
    manifest_path = os.path.join(ROOT, f"{name}.asset.json")
    prev = {}
    if os.path.exists(manifest_path):
        prev = json.load(open(manifest_path))
    manifest = {
        "$schema": "../../../schema/asset.schema.json",
        "id": f"materials/{name}",
        "name": r["title"],
        "category": "materials",
        "kind": "material",
        "description": r["desc"],
        "tags": r["tags"],
        "licence": "MIT OR Apache-2.0",
        "author": "Motion SDK contributors (images generated with Nano Banana 3)",
        "source_url": "https://github.com/brainfish-ai/motion/blob/main/scripts/asset-textures.py",
        "source": {"textures": {
            "model": MODEL,
            "prompt": prompt,
            "process": process_desc(r),
            "tile": [tile, tile],
            "tint": bool(r.get("tint", False)),
            "files": files,
            "material": material_for(r),
            "fallback": fallback or {"color": hex_of(srgb_to_lin(a).reshape(-1, 3).mean(0))},
        }},
    }
    if "build" in prev:
        manifest["build"] = prev["build"]
    with open(manifest_path, "w") as f:
        f.write(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    total = sum(f["bytes"] for f in files.values())
    print(f"{name}: {total} bytes {note}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", default="", help="comma-separated recipe names")
    ap.add_argument("--work", default=os.path.join(os.path.expanduser("~"), ".cache", "motion-sdk", "nb3"))
    ap.add_argument("--regen", action="store_true", help="generate again even when cached")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()
    if args.list:
        for r in RECIPES:
            print(r["name"], r.get("kind", "tile"))
        return
    os.makedirs(args.work, exist_ok=True)
    os.makedirs(ROOT, exist_ok=True)
    only = {s for s in args.only.split(",") if s}
    for r in RECIPES:
        if only and r["name"] not in only:
            continue
        try:
            build(r, args.work, args.regen)
        except Exception as e:
            print(f"{r['name']}: FAILED {e}", file=sys.stderr)


if __name__ == "__main__":
    main()
