"""Sample varied (description, @motion-sdk/scene TypeScript) pairs.

    python3 gen_scenes.py --n 20 --seed 1 --out /var/tmp/scene-model/preview

Each sample is a dict: id, tier, kind, prompt, code (TypeScript), scene (the
gold JSON document the code evaluates to), plus metadata for the eval
(`ref` tasks carry the camera and backdrop the reference image was rendered
with). Validity is *not* assumed: `build_dataset.py` type-checks, runs,
validates and renders every sample and keeps only the ones that pass.
"""
from __future__ import annotations
import argparse, json, math, random, re
from props import (Builder, PROPS, Prop, car, human, chair, bench, plane, box, cyl, cone, sph, rbox, COLORS, pick_color, CAR_KINDS, POSES)

# prop kinds never seen in training; used for the out-of-distribution eval split
OOD_PROPS = {"lighthouse", "windmill", "snowman", "trophy", "teapot", "hydrant", "balloons", "cactus"}
OOD_KINDS = {"lighthouse", "windmill", "snowman", "trophy", "teapot", "fire hydrant", "balloons", "cactus"}  # Prop.kind values of OOD_PROPS
OOD_RECIPES = {"winter", "harbor"}
SINGLE_WEIGHTS = {k: w for k, (_, w) in PROPS.items()}

# --------------------------------------------------------------------- environments
ENVS = {
    "studio": dict(phr=["on a clean studio backdrop", "in a softly lit photo studio", "against a seamless grey backdrop"], rig="studio_soft", bg=("lin", "#eef1f6", "#aeb9ca"), ground="#d3d6dc", gr=0.9),
    "sunny": dict(phr=["on a bright sunny day", "under a clear blue sky", "in midday sun"], rig=None, sun=True, bg=("lin", "#9fd3f5", "#e8f4fc"), ground="#6aa655", gr=1.0),
    "golden": dict(phr=["at golden hour", "in warm low evening light", "at sunset"], rig="golden_hour", bg=("lin", "#f7a95a", "#3c4b7c"), ground="#8b7d5e", gr=0.95),
    "night": dict(phr=["at night under moonlight", "on a dark night", "in a moonlit night scene"], rig="moonlight", bg=("lin", "#04060e", "#14203c"), ground="#1c1e24", gr=0.25, fog=("#0a1226", 0.012), refl="night", bloom=0.5),
    "neon": dict(phr=["in a neon-lit night", "under magenta and cyan neon light", "in a cyberpunk neon mood"], rig="neon_rim", bg=("solid", "#080512"), ground="#14121c", gr=0.2, refl="night", bloom=0.9),
    "noir": dict(phr=["in dramatic noir lighting", "under a single hard key light", "in a moody low-key setup"], rig="dramatic_noir", bg=("solid", "#0b0d12"), ground="#23262e", gr=0.6),
    "overcast": dict(phr=["on a flat overcast day", "under soft grey skies", "in even high-key light"], rig="high_key", bg=("lin", "#d6dbe2", "#b9c0ca"), ground="#a3a9b0", gr=0.95),
    "snow": dict(phr=["in fresh snow", "on a snowy winter day", "in a frozen white landscape"], rig="high_key", bg=("lin", "#cfe0f0", "#f2f7fc"), ground="#f4f7fb", gr=0.9, fog=("#dbe6f2", 0.01)),
    "dusk": dict(phr=["at dusk", "at blue hour", "in the last light of the evening"], rig="three_point", bg=("lin", "#2a3a6c", "#e8906a"), ground="#3a3c48", gr=0.5, fog=("#4a4a6a", 0.01), bloom=0.3),
}
SPACE = dict(phr=["in deep space", "against a field of stars", "floating in space"], rig="three_point", bg=("rad", "#10183a", "#02030a"), ground=None, gr=0, stars=True, bloom=0.4)

CAMERA_STYLES = [
    ("a three-quarter view from slightly above", 35, 22),
    ("a low hero angle looking up", -25, 4),
    ("a straight-on front view", 0, 8),
    ("a side view", 85, 8),
    ("a high angle looking down", 20, 48),
    ("a wide establishing shot", 28, 14),
    ("a close, tight framing", -30, 12),
    ("a top-down view", 0, 80),
]
MOVES = [("orbit", "a slow orbit around the subject"), ("dolly_in", "a slow push-in"), ("dolly_out", "a slow pull-back"),
         ("crane_up", "a rising crane move"), ("arc", "a gentle arc"), ("handheld_drift", "a subtle handheld drift")]


def aan(w):
    return ("an " if w[0].lower() in "aeiou" else "a ") + w


def plural(n):
    if " of " in n:
        a, b = n.split(" of ", 1)
        return plural(a) + " of " + b
    if n.endswith(("s", "ch", "x")):
        return n + "es"
    return n + "s"


def cap1(s):
    return s[0].upper() + s[1:]


def join(items):
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


# --------------------------------------------------------------------- scene assembly
class Sample:
    def __init__(self, rng, tier, ood=False):
        self.rng = rng
        self.tier = tier
        self.ood = ood
        self.b = Builder()
        self.props: list[tuple[Prop, tuple]] = []
        self.anims: list[tuple] = []  # (kind, ...)
        self.notes: list[str] = []
        self.extra_nodes: list = []
        self.title = None

    def add(self, fn, name, pos=(0, 0, 0), ry=0, **kw):
        pid = f"{name}{len(self.props) + 1}"
        p = fn(self.b, pid, self.rng, pos=pos, ry=ry, **kw)
        self.props.append((p, pos))
        return p

    def allowed(self, kind):
        return (kind in OOD_PROPS) == self.ood or (self.tier == "any")


def pick_prop_kind(rng, ood):
    kinds = [k for k in PROPS if (k in OOD_PROPS) == ood]
    ws = [SINGLE_WEIGHTS[k] for k in kinds]
    return rng.choices(kinds, ws)[0]


def build_ground(s, env, rng, size=90):
    b = s.b
    if env.get("ground"):
        b.mat("ground", env["ground"], roughness=env["gr"], metalness=0.0 if env["gr"] > 0.4 else 0.2)
        b.part("ground", plane(size, size), "ground", rot=(-90, 0, 0))


def finish(s, env, ground_on=True):
    """Camera, lights, post, animation. Returns the scene dict."""
    rng, b = s.rng, s.b
    R = 1.0
    H = 1.0
    cx = cz = 0.0
    for p, pos in s.props:
        R = max(R, math.hypot(pos[0], pos[2]) + p.radius)
        H = max(H, pos[1] + p.height)
    if s.props:
        xs = [pos[0] for _, pos in s.props]
        zs = [pos[2] for _, pos in s.props]
        cx, cz = (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2
    fov = rng.choice([30, 35, 40, 45, 50])
    style_phr, az, el = rng.choice(CAMERA_STYLES) if s.tier != "ref" else ("a three-quarter view from slightly above", 35, 20)
    spread = R if len(s.props) > 1 else max(R * 1.0, H * 0.8)
    dist = (spread * 1.25 + H * 0.2) / math.tan(math.radians(fov / 2)) * (0.6 if "close" in style_phr else 1.0) * 0.85
    dist = max(dist, 2.0)
    if len(s.props) == 1 and s.props[0][0].radius < 0.3:
        dist *= 0.9
    tgt = (cx, H * 0.42, cz)
    azr, elr = math.radians(az), math.radians(el)
    pos = [tgt[0] + dist * math.cos(elr) * math.sin(azr), tgt[1] + dist * math.sin(elr), tgt[2] + dist * math.cos(elr) * math.cos(azr)]
    if el > 70:
        pos[2] += 0.01
    cam = {"position": [round(x, 2) for x in pos], "target": [round(x, 2) for x in tgt], "fov": fov}
    s.cam_phrase = style_phr
    s.cam_facts = dict(position=cam["position"], target=cam["target"], fov=fov)
    dur = rng.choice([3, 4, 5, 6, 8])
    tracks = {}
    anim_phr = []
    stage = None
    kinds_used = [a[0] for a in s.anims]
    # animation
    if s.tier != "ref":
        choices = ["still"] * 3 + ["turntable", "camera_move", "bob", "camera_move"]
        pre = [a for a in s.anims]
        choice = rng.choice(choices)
        if pre:
            choice = "scripted"
        if choice == "turntable" and s.props:
            # wrap the first prop... all props rotate together on a stage group
            stage = "stage"
        s.stage = stage
        s.choice = choice
    else:
        s.stage = None
        s.choice = "still"
    return cam, dur, tracks, anim_phr


def make_scene(rng, tier, ood=False, ref=False, kind=None):
    """Return a Sample with props placed. `kind` pins a single prop kind."""
    s = Sample(rng, "ref" if ref else tier, ood)
    if ref or tier == "object":
        k = kind or pick_prop_kind(rng, ood)
        envname = "studio" if ref else rng.choice(["studio"] * 3 + ["sunny", "golden", "night", "neon", "noir", "overcast", "dusk"] + (["snow"] if k in ("snowman", "tree") else []))
        s.recipe = "single"
        s.envname = envname
        space = k in ("rocket", "ufo", "planet") and rng.random() < 0.6 and not ref
        env = SPACE if space else ENVS[envname]
        if ref:
            env = dict(env, bg=("solid", "#e8eaee"), ground=None)
        s.env = env
        if space:
            s.envname = "space"
        build_ground(s, env, rng) if not space else None
        kw = {}
        fn = PROPS[k][0]
        if k == "car":
            kw = dict(lights_on=envname in ("night", "neon", "dusk") and rng.random() < 0.7)
        if k == "floor_lamp":
            kw = dict(lit=True)
        p = s.add(fn, k.split("_")[0] if k != "street_lamp" else "lamp", (0, 0, 0), rng.choice([0, 0, 20, -25, 35]) if not ref else 0, **kw)
        if k == "human" and rng.random() < 0.0:
            pass
        s.hero = p
        s.hero_kind = k
        return s
    # ------------------------------------------------------------- multi-prop recipes
    recipes = ["street", "livingroom", "office", "park", "village", "city", "spacescene", "dining", "market", "product", "desert"]
    if ood:
        recipes = ["winter", "harbor", "product", "park", "village"]
    r = rng.choice(recipes)
    s.recipe = r
    R = rng
    if r == "street":
        envname = R.choice(["night", "dusk", "sunny", "golden", "overcast", "neon"])
        env = ENVS[envname]
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        b = s.b
        b.mat("road", "#26282d" if envname != "neon" else "#14121c", roughness=0.18 if envname in ("night", "neon", "dusk") else 0.85, metalness=0.1)
        b.part("road", plane(80, 8), "road", pos=(0, 0.01, 0), rot=(-90, 0, 90))
        b.mat("sidewalk", "#9a9a9a", roughness=0.9)
        b.part("sidewalk", box(80, 0.15, 3), "sidewalk", pos=(0, 0.075, -5.5))
        b.mat("lane", "#e8e8e0", roughness=0.7)
        for i in range(-6, 7):
            b.part(f"lane{i + 6}", box(2.0, 0.01, 0.15), "lane", pos=(i * 4.0, 0.02, 0))
        nc = R.randint(1, 3)
        xs = R.sample([-8, -3, 2, 7], nc)
        drive = None
        for i, x in enumerate(xs):
            c = s.add(car, "car", (x, 0, R.choice([-1.8, 1.8])), 90 if R.random() < 0.5 else -90, lights_on=envname in ("night", "dusk", "neon"))
            if i == 0 and R.random() < 0.6:
                drive = c
        for i in range(R.randint(1, 2)):
            s.add(PROPS["street_lamp"][0], "lamp", (R.choice([-9, -3, 4, 9]) + i * 1.5, 0.15, -4.5), 0, lit=envname in ("night", "dusk", "neon", "golden"))
        for i in range(R.randint(0, 2)):
            s.add(human, "person", (R.uniform(-6, 6), 0.15, -5.7), R.choice([0, 180, 90]), pose=R.choice(["standing", "walking", "waving", "arms crossed"]))
        if R.random() < 0.4:
            s.add(PROPS["hydrant"][0] if ood else PROPS["traffic_cone"][0], "prop", (R.uniform(-6, 6), 0.15, -4.4), 0)
        for i in range(R.randint(0, 3)):
            s.add(PROPS["skyscraper"][0], "tower", (-20 + i * 14 + R.uniform(-2, 2), 0, -16), 0)
        if drive:
            s.anims.append(("drive", drive))
    elif r in ("livingroom", "office", "dining"):
        envname = R.choice(["studio", "golden", "overcast", "dusk"])
        env = dict(ENVS[envname])
        env["ground"] = R.choice(["#b98a52", "#8a8f96", "#d8c9a8", "#6b4a2d"])
        env["gr"] = 0.55
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        b = s.b
        wall = R.choice(["#e8e2d6", "#cfd8dc", "#d9c7b0", "#b8c4b0", "#e0d0d8"])
        b.mat("wall", wall, roughness=0.95)
        b.part("wall", plane(24, 8), "wall", pos=(0, 4, -4))
        if r == "livingroom":
            s.add(PROPS["sofa"][0], "sofa", (0, 0, -3.0), 0)
            t = s.add(PROPS["table"][0], "table", (0, 0, -0.9), 0, round_top=False)
            s.add(PROPS["floor_lamp"][0], "lamp", (-2.2, 0, -3.3), 0)
            s.add(PROPS["plant_pot"][0], "plant", (2.3, 0, -3.3), 0)
            s.add(PROPS["bookshelf"][0], "shelf", (3.6, 0, -3.6), 0)
            s.add(PROPS["mug"][0], "mug", (0.3, t.facts["top_h"], -0.9), R.randint(0, 360))
            if R.random() < 0.5:
                s.add(human, "person", (0.6, 0, -2.85), 0, pose="sitting", seat_h=0.45)
        elif r == "office":
            s.add(PROPS["desk"][0], "desk", (0, 0, -2.6), 0)
            c = s.add(chair, "chair", (0.1, 0, -1.7), R.randint(150, 200))
            s.add(PROPS["desk_lamp"][0], "dlamp", (-0.55, 0.77, -2.7), R.randint(-30, 30))
            s.add(PROPS["mug"][0], "mug", (0.6, 0.77, -2.45), 0)
            s.add(PROPS["plant_pot"][0], "plant", (-1.6, 0, -3.3), 0)
            s.add(PROPS["bookshelf"][0], "shelf", (2.0, 0, -3.6), 0)
            if R.random() < 0.6:
                s.add(human, "person", (0.1, 0, -1.7), 180, pose="sitting", seat_h=0.45, height=None)
        else:
            t = s.add(PROPS["table"][0], "table", (0, 0, 0), 0, round_top=True)
            n = R.choice([2, 3, 4])
            for i in range(n):
                a = i * 2 * math.pi / n + 0.4
                rr = t.radius + 0.4
                c = s.add(chair, "chair", (rr * math.sin(a), 0, rr * math.cos(a)), math.degrees(a) + 180)
                if R.random() < 0.35:
                    s.add(human, "person", (rr * math.sin(a) * 0.95, 0, rr * math.cos(a) * 0.95), math.degrees(a) + 180, pose="sitting", seat_h=0.45)
            th = t.facts["top_h"]
            s.add(PROPS["teapot"][0] if ood else PROPS["vase"][0], "item", (0, th, 0), 0)
            s.add(PROPS["cupcake"][0], "cake", (0.3, th, 0.2), 0)
            s.add(PROPS["mug"][0], "mug", (-0.3, th, -0.15), 0)
    elif r == "park":
        envname = R.choice(["sunny", "golden", "overcast", "dusk"])
        env = ENVS[envname]
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        bn = s.add(bench, "bench", (0, 0, 0), 0)
        if R.random() < 0.6:
            s.add(human, "person", (0.3, 0.0, 0.0), 0, pose="sitting", seat_h=0.47)
        else:
            s.add(human, "person", (-2.5, 0, 1.5), 90, pose=R.choice(["walking", "waving", "standing"]))
        for i in range(R.randint(3, 6)):
            s.add(PROPS["tree"][0], "tree", (R.uniform(-8, 8), 0, R.uniform(-9, -4)), R.randint(0, 360))
        for i in range(R.randint(0, 3)):
            s.add(PROPS["rock"][0], "rock", (R.uniform(-5, 5), 0, R.uniform(-3, 3)), R.randint(0, 360))
        if ood and R.random() < 0.7:
            s.add(PROPS["balloons"][0], "balloons", (2.0, 0, 0.5), 0)
    elif r == "village":
        envname = R.choice(["sunny", "golden", "overcast", "snow"])
        env = ENVS[envname]
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        for i in range(R.randint(2, 3)):
            s.add(PROPS["house"][0], "house", (-6 + i * 6.5 + R.uniform(-1, 1), 0, R.uniform(-3, 0)), R.choice([0, 0, 15, -15]))
        for i in range(R.randint(2, 5)):
            s.add(PROPS["tree"][0], "tree", (R.uniform(-10, 10), 0, R.uniform(-10, -5)), 0)
        if ood:
            s.add(PROPS["windmill"][0], "mill", (9, 0, -4), 0)
            if R.random() < 0.5:
                s.add(PROPS["lighthouse"][0], "lighthouse", (-11, 0, -4), 0)
        elif R.random() < 0.5:
            s.add(car, "car", (0, 0, 5), 90)
    elif r == "city":
        envname = R.choice(["dusk", "night", "neon", "golden", "overcast"])
        env = ENVS[envname]
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        for i in range(R.randint(4, 7)):
            s.add(PROPS["skyscraper"][0], "tower", (-14 + (i % 4) * 9 + R.uniform(-1, 1), 0, -8 - (i // 4) * 10), 0)
        s.b.mat("road", "#202226", roughness=0.2, metalness=0.1)
        s.b.part("road", plane(60, 7), "road", pos=(0, 0.01, 3), rot=(-90, 0, 90))
        for i in range(R.randint(1, 3)):
            s.add(car, "car", (R.uniform(-8, 8), 0, 3 + R.choice([-1, 1])), R.choice([90, -90]), lights_on=envname != "overcast")
    elif r == "spacescene":
        env = SPACE
        s.envname, s.env = "space", env
        pl = s.add(PROPS["planet"][0], "planet", (R.uniform(-5, -2), 1.0, -5), 0)
        s.add(PROPS["rocket"][0], "rocket", (2, 0, 0), 0) if not ood else s.add(PROPS["ufo"][0], "ufo", (2, 0, 0), 0)
        if R.random() < 0.6:
            s.add(PROPS["ufo"][0], "ufo", (R.uniform(3, 6), 1.0, -3), 0)
        if R.random() < 0.5:
            s.add(PROPS["robot"][0], "robot", (-1, 0, 2), 0)
    elif r == "market":
        envname = R.choice(["golden", "overcast", "sunny", "dusk"])
        env = ENVS[envname]
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        for i in range(R.randint(2, 3)):
            s.add(PROPS["crates"][0], "crates", (-3 + i * 3 + R.uniform(-0.5, 0.5), 0, R.uniform(-1.5, 0)), R.randint(-20, 20))
        for i in range(R.randint(1, 2)):
            s.add(PROPS["barrel_stack"][0], "barrels", (R.uniform(-5, 5), 0, R.uniform(1.5, 3.5)), 0)
        for i in range(R.randint(2, 4)):
            s.add(PROPS["traffic_cone"][0], "cone", (R.uniform(-4, 4), 0, R.uniform(2, 4.5)), 0)
        s.add(PROPS["robot"][0], "robot", (R.uniform(-1, 1), 0, 1.5), R.randint(-30, 30))
        if R.random() < 0.5:
            s.add(human, "person", (3.5, 0, 1.0), -60, pose=R.choice(["standing", "arms crossed", "waving"]))
    elif r == "desert":
        envname = R.choice(["golden", "sunny", "dusk"])
        env = dict(ENVS[envname])
        env["ground"] = "#c9a66b"
        env["gr"] = 1.0
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        for i in range(R.randint(2, 4)):
            s.add(PROPS["cactus"][0] if ood else PROPS["plant_pot"][0] if False else PROPS["rock"][0], "item", (R.uniform(-5, 5), 0, R.uniform(-5, 1)), R.randint(0, 360))
        for i in range(R.randint(1, 3)):
            s.add(PROPS["mushroom"][0] if not ood else PROPS["cactus"][0], "plant", (R.uniform(-4, 4), 0, R.uniform(0, 3)), 0)
        if R.random() < 0.6:
            s.add(car, "car", (R.uniform(-3, 3), 0, 4), R.randint(0, 360), kind=R.choice(["suv", "pickup truck"]))
    elif r == "winter":
        envname = "snow"
        env = ENVS[envname]
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        s.add(PROPS["snowman"][0], "snowman", (-1.5, 0, 1), R.randint(-30, 30))
        for i in range(R.randint(3, 6)):
            s.add(PROPS["tree"][0], "tree", (R.uniform(-9, 9), 0, R.uniform(-10, -4)), 0, kind="pine")
        s.add(PROPS["house"][0], "house", (5, 0, -4), -20)
        if R.random() < 0.5:
            s.add(human, "person", (1.5, 0, 1.5), -30, pose="waving")
    elif r == "harbor":
        envname = R.choice(["golden", "overcast", "dusk"])
        env = dict(ENVS[envname])
        env["ground"] = "#3b6a8c"
        env["gr"] = 0.15
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        s.b.mat("dock", "#8a6a45", roughness=0.9)
        s.b.part("dock", box(12, 0.3, 4), "dock", pos=(0, 0.15, 2))
        s.add(PROPS["lighthouse"][0], "lighthouse", (-4, 0.3, 1), 0)
        s.add(PROPS["barrel_stack"][0], "barrels", (2, 0.3, 2), 0)
        s.add(PROPS["crates"][0], "crates", (4, 0.3, 1.5), 10)
        s.add(human, "person", (0.5, 0.3, 3), 0, pose=R.choice(["standing", "waving", "walking"]))
    elif r == "product":
        envname = R.choice(["studio", "studio", "noir", "neon", "golden"])
        env = dict(ENVS[envname])
        s.envname, s.env = envname, env
        build_ground(s, env, R)
        k = pick_prop_kind(rng, ood)
        while k in ("planet", "skyscraper", "house", "tree", "bed", "bookshelf", "car", "human", "windmill", "lighthouse"):
            k = pick_prop_kind(rng, ood)
        s.b.mat("podium", "#e6e6ea" if envname != "noir" else "#2a2d34", roughness=0.35)
        s.b.part("podium", cyl(0.25, 1.4, 48), "podium", pos=(0, 0.125, 0))
        kw = {"lit": True} if k == "floor_lamp" else {}
        p = s.add(PROPS[k][0], k.split("_")[0], (0, 0.25, 0), R.choice([0, 25, -30]), **kw)
        p.height += 0.25
        s.title = R.choice(["NEW", "Limited Edition", "The Collection", "Hello", "Studio One", "Classic", "Edition 01", "Pro"])
        s.hero = p
    s.hero = getattr(s, "hero", s.props[0][0])
    return s


# --------------------------------------------------------------------- finishing: lights, camera, post, anims
def compose(s: Sample):
    rng, b, env = s.rng, s.b, s.env
    R_ = 1.0
    H = 1.0
    xs, zs = [], []
    for p, pos in s.props:
        R_ = max(R_, math.hypot(pos[0], pos[2]) + p.radius)
        H = max(H, pos[1] + p.height)
        xs.append(pos[0]); zs.append(pos[2])
    # camera framing focuses on the main cluster: ignore far backdrop props (towers/trees) for large scenes
    core = [(p, pos) for p, pos in s.props if p.kind not in ("skyscraper", "tree") or len(s.props) < 3]
    if core:
        R_ = max(math.hypot(pos[0], pos[2]) + p.radius for p, pos in core)
        xs = [pos[0] for _, pos in core]; zs = [pos[2] for _, pos in core]
        H = max(pos[1] + p.height for p, pos in core)
    cx, cz = ((min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2) if xs else (0, 0)
    multi = len(core) > 1
    fov = rng.choice([30, 35, 40, 45, 50]) if not multi else rng.choice([40, 45, 50, 55])
    if s.tier == "ref":
        style_phr, az, el = "a three-quarter view from slightly above", 35, 20
        fov = 35
    else:
        style_phr, az, el = rng.choice(CAMERA_STYLES)
        if multi and ("close" in style_phr or "top-down" in style_phr):
            style_phr, az, el = "a three-quarter view from slightly above", 30, 20
    extent = max(R_ * (1.0 if multi else 1.0), H * 0.75)
    dist = extent * (1.0 if multi else 1.25) / math.tan(math.radians(fov / 2))
    if "close" in style_phr:
        dist *= 0.7
    dist = max(dist, 1.5)
    tgt = (cx, H * (0.45 if not multi else 0.3), cz)
    azr, elr = math.radians(az), math.radians(el)
    camp = [tgt[0] + dist * math.cos(elr) * math.sin(azr), tgt[1] + dist * math.sin(elr), tgt[2] + dist * math.cos(elr) * math.cos(azr)]
    if el > 70:
        camp[2] += 0.01
    camera = {"position": [round(x, 2) for x in camp], "target": [round(x, 2) for x in tgt], "fov": fov}
    s.camera = camera
    s.cam_phrase = style_phr
    # ----- lighting
    lighting = {}
    if env.get("rig"):
        lighting["rig"] = env["rig"]
    if env.get("sun"):
        lighting["rig"] = None
        lighting["lights"] = {"sky": {"ambient": {"intensity": 0.7, "color": "#dfeaff"}},
                              "sun": {"directional": {"direction": [-0.4, -1, -0.5], "intensity": 2.4, "color": "#fff4e0", "cast_shadows": True}}}
        lighting["shadows"] = {"softness": 1.5, "strength": 0.6}
    if b.lights:
        lighting.setdefault("lights", {}).update(b.lights)
    if env.get("rig") == "dramatic_noir" and rng.random() < 0.5:
        lighting["rig_intensity"] = 0.5
        lighting.setdefault("lights", {})["key"] = {"spot": {"position": [3, 6, 4], "target": [cx, 0.5, cz], "angle": 40, "intensity": 160, "color": "#ffd8a8", "cast_shadows": True}}
    environment = {}
    bg = env["bg"]
    if bg[0] == "solid":
        environment["background"] = {"solid": bg[1]}
    elif bg[0] == "lin":
        environment["background"] = {"linear_gradient": {"from": bg[1], "to": bg[2]}}
    else:
        environment["background"] = {"radial_gradient": {"inner": bg[1], "outer": bg[2]}}
    if env.get("fog") and s.tier != "ref":
        environment["fog"] = {"color": env["fog"][0], "density": env["fog"][1]}
    if env.get("refl") and s.tier != "ref":
        environment["reflections"] = env["refl"]
    post = {}
    style_post = None
    if env.get("bloom") and s.tier != "ref":
        post["bloom"] = env["bloom"]
    if s.tier != "ref":
        roll = rng.random()
        if roll < 0.2:
            post["vignette"] = round(rng.uniform(0.2, 0.5), 2)
        elif roll < 0.3:
            post["grain"] = round(rng.uniform(0.03, 0.1), 2)
        elif roll < 0.4:
            post["tone_mapping"] = rng.choice(["aces", "agx"])
        if rng.random() < 0.07:
            style_post = "pixel"
            post["pixel_art"] = {"size": rng.choice([3, 4, 6]), "supersample": 2, "vote": True, "dither": 0.5}
    # ----- stars / title
    nodes = dict(b.nodes)
    if env.get("stars"):
        nodes["stars"] = {"particles": {"preset": "starfield", "count": rng.choice([300, 500, 800])}}
    title_phr = ""
    if s.title:
        b.mat("title", "#ffffff" if env["bg"][1] < "#800000" else "#16171a", unlit=True)
        nodes["title"] = {"transform": {"position": [round(cx, 2), round(H + 0.5, 2), round(cz, 2)]}, "text": {"content": s.title, "size": round(max(0.18, H * 0.16), 2), "material": "title"}}
        title_phr = f" with the title \"{s.title}\" floating above it"
    # ----- animation
    tracks = {}
    anim_phr = []
    dur = rng.choice([3, 4, 5, 6, 8])
    timeline = None
    cam_move = None
    stage_id = None
    choice = "still"
    if s.tier != "ref":
        drives = [a for a in s.anims if a[0] == "drive"]
        opts = ["still", "still", "turntable", "camera_move", "camera_move", "bob", "spin_part"]
        if drives:
            opts = ["drive", "drive", "camera_move", "still"]
        choice = rng.choice(opts)
        hero = s.hero
        if choice == "turntable" and s.tier in ("object", "any") or (choice == "turntable" and s.recipe == "product"):
            stage_id = "stage"
            tracks["turntable"] = {"target": "stage", "property": "rotation", "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": dur, "value": [0, 360, 0]}]}
            anim_phr.append(rng.choice(["rotating slowly on a turntable", "spinning around its vertical axis in a seamless loop", "turning a full revolution"]))
            timeline = {"duration": dur, "loop": "loop"}
        elif choice == "camera_move":
            mv, mv_phr = rng.choice(MOVES)
            cam_move = {"preset": mv}
            if mv == "orbit":
                cam_move["amount"] = 1
            anim_phr.append("the camera does " + mv_phr)
            timeline = {"duration": dur, "loop": "loop" if mv == "orbit" else "once"}
        elif choice == "bob":
            node = hero.id
            y0 = dict(s.props)[hero] if False else None
            pos0 = [pos for p, pos in s.props if p is hero][0]
            amp = round(0.15 + 0.1 * rng.random(), 2)
            tracks["bob"] = {"target": hero.id, "property": "position", "keyframes": [
                {"t": 0, "value": [pos0[0], pos0[1], pos0[2]], "easing": "ease_in_out_sine"},
                {"t": dur / 2, "value": [pos0[0], round(pos0[1] + amp, 2), pos0[2]], "easing": "ease_in_out_sine"},
                {"t": dur, "value": [pos0[0], pos0[1], pos0[2]]}]}
            anim_phr.append(f"bobbing gently up and down by {amp} m")
            timeline = {"duration": dur, "loop": "loop"}
        elif choice == "drive":
            c = drives[0][1]
            pos0 = [pos for p, pos in s.props if p is c][0]
            sign = 1 if abs(nodes[c.id]["transform"].get("rotation", [0, 90, 0])[1] - 90) < 1 else -1
            dist_m = rng.choice([8, 12, 16])
            x0, x1 = pos0[0] - sign * dist_m / 2, pos0[0] + sign * dist_m / 2
            tracks["drive"] = {"target": c.id, "property": "position", "keyframes": [
                {"t": 0, "value": [round(x0, 2), pos0[1], pos0[2]], "easing": "ease_in_out_sine"},
                {"t": dur, "value": [round(x1, 2), pos0[1], pos0[2]]}]}
            anim_phr.append(f"the {c.noun} drives {dist_m} m along the road")
            timeline = {"duration": dur}
            s.drive_dist = dist_m
        elif choice == "spin_part":
            ab = [(p, p.animatable) for p, _ in s.props if p.animatable]
            if ab:
                p, an = ab[0]
                node = list(an.values())[0]
                tracks["rotor"] = {"target": node, "property": "rotation", "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": dur, "value": [0, 0, 360]}]}
                anim_phr.append("the sails turn continuously")
                timeline = {"duration": dur, "loop": "loop"}
            else:
                p = s.hero
                node = p.id
                tracks["spin"] = {"target": node, "property": "rotation", "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": dur, "value": [0, 360, 0]}]}
                anim_phr.append("the main subject spins once around its vertical axis")
                timeline = {"duration": dur, "loop": "loop"}
                # rotation track overwrites the node rotation: only valid when the node has no rotation
                tr = nodes[node].get("transform", {})
                if tr.get("rotation"):
                    tracks["spin"]["keyframes"][0]["value"] = tr["rotation"]
                    tracks["spin"]["keyframes"][1]["value"] = [tr["rotation"][0], tr["rotation"][1] + 360, tr["rotation"][2]]
        if s.title and choice != "turntable":
            tracks["title_in"] = {"target": "title", "property": "opacity", "keyframes": [{"t": 0, "value": 0}, {"t": 0.8, "value": 1, "easing": "ease_out_cubic"}]}
            anim_phr.append("the title fades in")
            timeline = timeline or {"duration": dur}
    if stage_id:
        # re-parent every top-level node (those without a parent, except ground/wall/stars/title) to the stage
        nodes["stage"] = {}
        for nid, n in list(nodes.items()):
            if nid in ("stage", "ground", "wall", "stars", "title", "road", "sidewalk", "podium") or nid.startswith("lane"):
                continue
            if "parent" not in n:
                n["parent"] = "stage"
        # props' root groups at non-zero positions rotate around the stage origin: fine for a turntable
    # materials: prune unused
    used = set()
    for n in nodes.values():
        if "mesh" in n:
            used.add(n["mesh"].get("material"))
        if "text" in n:
            used.add(n["text"].get("material"))
    mats = {k: v for k, v in b.materials.items() if k in used}
    if s.title:
        mats["title"] = b.materials["title"]
    # canvas
    aspect = rng.choice([("16:9", 1280, 720), ("16:9", 1280, 720), ("1:1", 1080, 1080), ("9:16", 1080, 1920), ("4:3", 1200, 900)]) if s.tier != "ref" else ("1:1", 512, 512)
    canvas = {"width": aspect[1], "height": aspect[2], "fps": 30}
    scene = {"canvas": canvas, "camera": camera}
    if cam_move:
        scene["camera"] = dict(camera, move=cam_move)
    scene["lighting"] = lighting
    scene["environment"] = environment
    if post:
        scene["post"] = post
    scene["materials"] = mats
    scene["nodes"] = nodes
    if timeline and (tracks or cam_move):
        tl = dict(timeline)
        if tracks:
            tl["tracks"] = tracks
        scene["timeline"] = tl
    scene = {k: v for k, v in scene.items() if v not in ({}, None)}
    s.scene = scene
    s.aspect = aspect[0]
    s.anim_phr = anim_phr
    s.style_post = style_post
    s.stage_id = stage_id
    return scene


# --------------------------------------------------------------------- descriptions
def describe(s: Sample, style: str) -> str:
    rng = s.rng
    props = [p for p, _ in s.props]
    # collect the nouns of "main" props (dedupe, skip backdrop towers/trees if many)
    main = []
    seen = {}
    for p in props:
        seen.setdefault(p.noun, 0)
        seen[p.noun] += 1
    nouns = []
    for n, c in seen.items():
        if c == 1:
            nouns.append(aan(n))
        elif " in a " in n or " person" in n:
            nouns.extend([aan(n)] * c)
        else:
            nouns.append(f"{c} {plural(n)}")
    env = s.env
    place = rng.choice(env["phr"])
    r = s.recipe
    if r == "single":
        subject = nouns[0]
        base_templates = [
            "{S} {place}",
            "A render of {S} {place}",
            "{S}, shown {place}",
            "Show {S} {place}",
            "Model {S} from simple shapes {place}",
        ]
        text = rng.choice(base_templates).format(S=subject, place=place)
        hero = s.hero
        f = hero.facts
        if hero.kind == "human":
            text += f", {f['height']} m tall, {f['skin']} skin and {f['hair']} hair, wearing {aan(f['shirt'])} {f['outfit']}, {f['pose']}"
        elif hero.kind == "car":
            text += f", about {f['length']:.1f} m long"
    elif r == "street":
        text = f"A street scene {place}: " + join(nouns[:6])
        if len(nouns) > 6:
            text += f" and more"
        text += rng.choice([", the cars on the road and the rest on the pavement", ", with the road running left to right", ""])
    elif r == "livingroom":
        text = f"A cosy living room {place}: " + join(nouns[:7]) + ", against a plain wall"
    elif r == "office":
        text = f"A home office {place}: " + join(nouns[:7]) + ", against a plain wall"
    elif r == "dining":
        text = f"A dining table set {place}: " + join(nouns[:7]) + ", on a wooden floor"
    elif r == "park":
        text = f"A small park {place}: " + join(nouns[:6])
    elif r == "village":
        text = f"A small village {place}: " + join(nouns[:6])
    elif r == "city":
        text = f"A city block {place}: " + join(nouns[:6]) + ", with a road in front"
    elif r == "spacescene":
        text = f"A space scene {place}: " + join(nouns[:5])
    elif r == "market":
        text = f"A market yard {place}: " + join(nouns[:6])
    elif r == "desert":
        text = f"A dry desert patch {place}: " + join(nouns[:6])
    elif r == "winter":
        text = f"A winter scene {place}: " + join(nouns[:6])
    elif r == "harbor":
        text = f"A harbour dock {place}: " + join(nouns[:5])
    elif r == "product":
        text = f"{cap1(nouns[0]) if False else 'A product shot of ' + nouns[0]} on a round podium {place}"
        if s.title:
            text += f", with the title \"{s.title}\" floating above it"
    else:
        text = place
    text = text.rstrip(".")
    parts = [cap1(text) + "."]
    parts.append(f"Camera: {s.cam_phrase}, fov {s.camera['fov']}.")
    if s.anim_phr and not (s.title and False):
        parts.append("Animation: " + join(s.anim_phr) + ".")
    if s.style_post == "pixel":
        parts.append("Give it a chunky low-resolution pixel-art look.")
    if "bloom" in s.scene.get("post", {}) and rng.random() < 0.5:
        parts.append("Add a soft bloom.")
    fmt = {"16:9": "landscape 16:9", "1:1": "square", "9:16": "vertical 9:16", "4:3": "4:3"}[s.aspect]
    if style == "brief":
        return " ".join(parts[:1] + ([parts[-1]] if len(parts) > 1 and parts[-1].startswith("Animation") else [])).strip()
    if style == "casual":
        lead = rng.choice(["Make me ", "Can you build ", "I want ", "Please create ", "Build "])
        return lead + parts[0][0].lower() + parts[0][1:] + ". " + " ".join(parts[1:]) + f" Canvas: {fmt}."
    return " ".join(parts) + f" Canvas: {fmt}."


# --------------------------------------------------------------------- TypeScript emitter
IDENT = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")
WIDTH = 118


class Raw(str):
    """A pre-rendered TypeScript expression (a helper call)."""


def fmt_num(v):
    if isinstance(v, float):
        s = repr(round(v, 4))
        return s[:-2] if s.endswith(".0") else s
    return str(v)


def inline(v) -> str:
    if isinstance(v, Raw):
        return str(v)
    if isinstance(v, bool):
        return "true" if v else "false"
    if v is None:
        return "null"
    if isinstance(v, (int, float)):
        return fmt_num(v)
    if isinstance(v, str):
        return json.dumps(v)
    if isinstance(v, list):
        return "[" + ", ".join(inline(x) for x in v) + "]"
    if isinstance(v, dict):
        if not v:
            return "{}"
        return "{ " + ", ".join(_key(k) + ": " + inline(x) for k, x in v.items()) + " }"
    return json.dumps(v)


def _key(k):
    return k if IDENT.match(k) else json.dumps(k)


def ts(v, ind=0) -> str:
    """Single line when it fits, else one entry per line."""
    one = inline(v)
    if len(one) + ind * 2 <= WIDTH or isinstance(v, (str, int, float, bool, Raw)) or v is None:
        return one
    sp, sp2 = "  " * ind, "  " * (ind + 1)
    if isinstance(v, list):
        return "[\n" + "".join(sp2 + ts(x, ind + 1) + ",\n" for x in v) + sp + "]"
    return "{\n" + "".join(sp2 + _key(k) + ": " + ts(x, ind + 1) + ",\n" for k, x in v.items()) + sp + "}"


def _builders(sc, used):
    """Swap meshes, tracks and pixel_art for the typed helper calls."""
    nodes = {}
    for nid, n in sc.get("nodes", {}).items():
        if "mesh" in n:
            n = dict(n)
            m = n["mesh"]
            opts = {k: v for k, v in m.items() if k != "geometry"}
            used.add("mesh")
            n["mesh"] = Raw("mesh(" + inline(m["geometry"]) + (", " + inline(opts) if opts else "") + ")")
        nodes[nid] = n
    sc["nodes"] = nodes
    tl = sc.get("timeline")
    if tl and "tracks" in tl:
        trs = {}
        for name, t in tl["tracks"].items():
            keys = []
            for k in t["keyframes"]:
                used.add("key")
                args = [fmt_num(k["t"]), inline(k["value"])]
                if "easing" in k:
                    args.append(json.dumps(k["easing"]))
                keys.append("key(" + ", ".join(args) + ")")
            used.add("track")
            trs[name] = Raw(f"track({json.dumps(t['target'])}, {json.dumps(t['property'])}, [" + ", ".join(keys) + "])")
        sc["timeline"] = dict(tl, tracks=trs)
    pa = sc.get("post", {}).get("pixel_art")
    if pa:
        used.add("pixelArt")
        sc["post"]["pixel_art"] = Raw("pixelArt(" + inline({k: v for k, v in pa.items() if k not in ("supersample", "vote")}) + ")")


def _prop_of(nid: str) -> str:
    return nid.split("_", 1)[0]


def emit_ts(scene: dict, style: str, comment: str | None = None) -> str:
    """style: 'literal' (plain object), 'builders' (mesh()/key()/track()), 'helpers' (local part()/group() helpers
    that build the node map, the way a person writes a scene with many parts)."""
    used = {"defineScene"}
    types = set()
    sc = json.loads(json.dumps(scene))
    pre = ""
    if style == "helpers":
        types |= {"Geometry", "Node", "Transform"}
        nodes = sc.pop("nodes")
        lines = []
        cur = None
        for nid, n in nodes.items():
            grp = _prop_of(nid)
            if grp != cur and ("mesh" in n or "parent" not in n or True):
                if nid == grp or nid.startswith(grp + "_"):
                    if grp != cur:
                        lines.append(f"\n// {grp}")
                        cur = grp
            parent = n.get("parent")
            tr = n.get("transform")
            extra = {k: v for k, v in n.items() if k not in ("parent", "transform", "mesh")}
            if extra:
                lines.append(f"nodes[{json.dumps(nid)}] = {ts(n, 0)};")
            elif "mesh" in n:
                m = n["mesh"]
                args = [json.dumps(nid)] if not parent else [json.dumps(parent), json.dumps(nid)]
                args += [inline(m["geometry"]), json.dumps(m["material"])]
                tail = []
                if tr or m.get("cast_shadows") is False:
                    tail.append(inline(tr) if tr else "{}")
                if m.get("cast_shadows") is False:
                    tail.append("false")
                call = ("part" if parent else "solid") + "(" + ", ".join(args + tail) + ");"
                lines.append(call)
            else:
                args = [json.dumps(nid)] if not parent else [json.dumps(parent), json.dumps(nid)]
                if tr:
                    args.append(inline(tr))
                lines.append(("child" if parent else "group") + "(" + ", ".join(args) + ");")
        helper = (
            "const nodes: Record<string, Node> = {};\n"
            "const group = (id: string, transform?: Transform) => void (nodes[id] = transform ? { transform } : {});\n"
            "const child = (parent: string, id: string, transform?: Transform) => void (nodes[id] = transform ? { parent, transform } : { parent });\n"
            "const solid = (id: string, geometry: Geometry, material: string, transform: Transform = {}, shadows = true) =>\n"
            "  void (nodes[id] = { transform, mesh: { geometry, material, cast_shadows: shadows } });\n"
            "const part = (parent: string, id: string, geometry: Geometry, material: string, transform: Transform = {}, shadows = true) =>\n"
            "  void (nodes[id] = { parent, transform, mesh: { geometry, material, cast_shadows: shadows } });\n"
        )
        pre = helper + "".join(l + "\n" for l in lines) + "\n"
        sc["nodes"] = Raw("nodes")
        _builders_tl = {"timeline": sc.get("timeline")}
        tmp = {"nodes": {}, "timeline": sc.get("timeline"), "post": sc.get("post")}
        if tmp["timeline"] is None:
            tmp.pop("timeline")
        if tmp["post"] is None:
            tmp.pop("post")
        _builders(tmp, used)
        for k in ("timeline", "post"):
            if k in tmp:
                sc[k] = tmp[k]
    elif style == "builders":
        _builders(sc, used)
    body = ts(sc, 0).replace("  nodes: nodes,", "  nodes,")
    imports = ", ".join(sorted(used) + sorted("type " + t for t in types))
    out = ""
    if comment:
        out += "/** " + comment.replace("*/", "") + " */\n"
    out += f'import {{ {imports} }} from "@motion-sdk/scene";\n\n{pre}const scene = defineScene({body});\n\nexport default scene;\n'
    return out


# --------------------------------------------------------------------- top level
SYSTEM = "You write Motion SDK scenes as typed TypeScript. Reply with one TypeScript file in a ```ts block: import from \"@motion-sdk/scene\", build the scene with defineScene, and end with `export default scene;`."


def make_sample(seed: int, tier: str = "auto", ood: bool = False, ref: bool = False, kind: str | None = None):
    rng = random.Random(seed)
    if tier == "auto":
        tier = rng.choices(["object", "scene"], [0.5, 0.5])[0]
    s = make_scene(rng, tier, ood=ood, ref=ref, kind=kind)
    compose(s)
    style = rng.choices(["literal", "builders", "helpers"], [0.2, 0.3, 0.5])[0]
    dstyle = rng.choices(["detailed", "brief", "casual"], [0.5, 0.25, 0.25])[0]
    desc = describe(s, dstyle)
    comment = None
    if rng.random() < 0.4:
        comment = desc.split(". ")[0].rstrip(".")
    code = emit_ts(s.scene, style, comment)
    kinds = sorted({p.kind for p, _ in s.props})
    return dict(id=f"s{seed}", seed=seed, tier=("ref" if ref else tier), recipe=s.recipe, hero=s.hero.kind, kinds=kinds, ood=ood, env=s.envname,
                style=style, desc_style=dstyle, prompt=desc, code=code, scene=s.scene,
                facts=dict(hero=s.hero.facts, noun=s.hero.noun, camera=s.camera, canvas=s.scene["canvas"], bg=s.scene["environment"]["background"]))


def ref_prompt(smp: dict, palette: list[dict], bbox: list[float]) -> str:
    """The text of a reference-image task. Models that can see images also get the PNG itself."""
    f = smp["facts"]
    cam = f["camera"]
    pal = ", ".join(f"{p['color']} ({round(100 * p['weight'])}%)" for p in palette)
    extra = ""
    h = f["hero"]
    if smp["hero"] == "human":
        extra = f", {h['height']} m tall, {h['pose']}"
    elif smp["hero"] == "car":
        extra = f", about {h['length']:.1f} m long"
    return (
        "Recreate the object in the reference image as a Motion SDK scene.\n"
        f"What it is: {aan(f['noun'])}{extra}. It stands on y=0 at the origin, facing +z.\n"
        f"The reference was rendered with: canvas {f['canvas']['width']}x{f['canvas']['height']}, camera position {cam['position']} "
        f"target {cam['target']} fov {cam['fov']}, a plain solid backdrop {f['bg']['solid']}, lighting rig studio_soft, no ground plane, a still frame (no animation).\n"
        f"In the reference the object's bounding box spans x {bbox[0]:.2f} to {bbox[2]:.2f} and y {bbox[1]:.2f} to {bbox[3]:.2f} of the frame, "
        f"and its dominant colours are {pal}.\n"
        "Match the silhouette and the colours as closely as you can."
    )


def ref_rig() -> str:
    return "studio_soft"


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=10)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--out", default="/var/tmp/scene-model/preview")
    a = ap.parse_args()
    import os
    os.makedirs(a.out, exist_ok=True)
    for i in range(a.n):
        smp = make_sample(a.seed * 100000 + i)
        open(f"{a.out}/{smp['id']}.ts", "w").write(smp["code"])
        open(f"{a.out}/{smp['id']}.json", "w").write(json.dumps(smp["scene"]))
        print(smp["id"], smp["recipe"], smp["hero"], "|", smp["prompt"][:160])
