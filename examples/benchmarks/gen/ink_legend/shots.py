"""The shot list: one function per shot, drawing the set, cast and props."""
import math, random
from ink import blob, rect, smooth_poly, arc, xf, R
from build import INK, FINE
from cast import *
import sets as S
from gen import Shot, track, show, nodes, SHOTS, DUR, prefab
from build import G

def bg(sh, fn, *a, drift=(0, 0), **kw):
    """Place a set (each distinct set is drawn once, as a prefab)."""
    g = sh.layer("bg", drift=drift, layer=0)
    name = "set_" + fn.__name__ + "".join(f"_{v}" for v in a) + "".join(f"_{k}{int(v) if isinstance(v, bool) else v}" for k, v in sorted(kw.items()))
    name = name.replace("#", "")
    prefab(name, lambda p: fn(p, *a, **kw))
    nodes[f"{g.id}_set"] = {"use": name, "parent": g.id}
    return g

def sway(gid, t0, t1, amp=4, period=2.0, base=0):
    n = max(2, int((t1 - t0) / (period / 2)))
    track(gid, "rotation", [{"t": R(t0 + (t1 - t0) * j / n), "value": [0, 0, R(base + amp * (1 if j % 2 else -1))]} for j in range(n + 1)], curve="smooth")

def slide(gid, t0, t1, p0, p1, ease="linear"):
    track(gid, "position", [{"t": R(t0), "value": [R(p0[0]), R(p0[1]), 0], "easing": ease}, {"t": R(t1), "value": [R(p1[0]), R(p1[1]), 0]}])

def captions_bar(sh):
    pass

# ---------------------------------------------------------------- shots
def s_hall_walk(sh):
    bg(sh, S.palace_hall)
    mid = sh.layer("mid", layer=60)
    for k, (x, y) in enumerate(((-3.6, 6.5), (3.4, 7.2), (-1.2, 8.6), (1.6, 9.4))):
        l = S.lantern(mid, x, y, 0.8 - k * 0.1, seed=k + 1)
        sway(l.id, sh.t0, sh.t1, 3, 1.8 + k * 0.3)
    girl = sh.actor(sh.rig, "girl", 0, -1.2, 1.1, exprs=(("neutral", 0), ("smug", 1.2)), layer=150, walk=0.3, legs=True)
    # Walk toward camera: grow and sway.
    track(girl.id, "scale", [{"t": R(sh.t0), "value": [1.0, 1.0, 1], "easing": "ease_out_sine"}, {"t": R(sh.t1), "value": [1.3, 1.3, 1]}])
    track(girl.id, "rotation", [{"t": R(sh.t0 + j * 0.3), "value": [0, 0, 2.5 if j % 2 else -2.5]} for j in range(9)], curve="smooth")
    sh.move(1.0, 1.08, pivot=(0, -1))

def s_army(sh):
    g = sh.layer("sky")
    S.sky(g, "#f08a6a", "#ffd6a0")
    g.circle(0, 2.8, 2.4, "#fff1c8", layer=-45)
    mtn = sh.layer("mtn", layer=5, drift=(0.6, 0))
    mtn.fill(smooth_poly([[-8, 0], [-5, 3.5], [-2.5, 1.5], [0.5, 4.2], [3.5, 1.8], [8, 3.6], [8, -4], [-8, -4]], 4), "#b85a6a")
    ar = sh.layer("army", layer=20, drift=(-1.2, 0))
    S.army(ar, rows=5, seed=3, y0=-0.5)
    girl = sh.actor(sh.rig, "girl", 0.0, -8.6, 0.9, exprs=(("neutral", 0), ("sad", 1.8)), layer=200, walk=0.35)
    slide(girl.id, sh.t0, sh.t1, (-2.5, -8.6), (1.5, -8.2), "ease_in_out_sine")
    track(girl.id, "rotation", [{"t": R(sh.t0 + j * 0.35), "value": [0, 0, 2.0 if j % 2 else -2.0]} for j in range(12)], curve="smooth")
    sh.move(1.12, 1.0, pivot=(0, -6))

def s_girl_close(sh):
    bg(sh, S.palace_hall)
    blur = sh.layer("haze", layer=50)
    blur.fill(S.rect(-8, -13, 8, 13), "#c84a5a", layer=0)
    for k in range(5):
        blur.circle(-4 + k * 2, 5 + (k % 2) * 2, 1.0, "#ff8a6a", layer=1)
    sh.actor(sh.rig, "girl", 0, -9.0, 3.0, exprs=(("neutral", 0), ("shock", 0.7), ("sad", 1.6)), layer=150, tilt=((0, 0), (0.7, -5), (1.6, 3)))
    sh.move(1.0, 1.25, pivot=(0, 3))

def s_king_close(sh):
    bg(sh, S.dark_court, warm=True)
    sh.actor(sh.rig, "king", 0, -7.6, 3.1, exprs=(("sad", 0), ("angry", 1.0)), robe="king", layer=150, tilt=((0, 0), (1.0, 4)))
    sh.move(1.0, 1.12, pivot=(0, 2))

def s_throne_kneel(sh):
    bg(sh, S.throne_room)
    sh.actor(sh.rig, "conqueror", 0, 0.0, 1.25, exprs=(("smug", 0),), layer=120, tilt=((0, 0), (0.8, -6)))
    k = sh.actor(sh.rig, "king", 2.4, -7.4, 1.0, exprs=(("sad", 0),), pose="bow", robe="king_poor", layer=200, tilt=((0, -18),))
    track(k.id, "rotation", [{"t": R(sh.t0), "value": [0, 0, 0]}, {"t": R(sh.t0 + 0.5), "value": [0, 0, 14]}], spring={"stiffness": 140, "damping": 8})
    sh.move(1.15, 1.0, pivot=(0, -2))

def s_general_close(sh, exprs=(("neutral", 0), ("angry", 0.9)), pose="stand"):
    bg(sh, S.dark_court)
    sh.actor(sh.rig, "general", 0, -7.4, 3.0, exprs=exprs, pose=pose, layer=150, tilt=((0, 0), (0.9, -5)))
    sh.move(1.0, 1.1, pivot=(0, 2))

def s_general_shout(sh):
    bg(sh, S.dark_court, warm=True)
    a = sh.actor(sh.rig, "general", 0, -6.8, 2.6, exprs=(("angry", 0),), pose="fist", layer=150, bob=0.08,
                 nod=((0, 0, 0), (0.15, 0, 0.6), (0.5, 0, 0.2)), talk=((0.05, 1.1),),
                 gest=((0.0, -1, -20, -50), (0.25, -1, 15, -10), (0.5, -1, -25, -60), (0.75, -1, 10, -5), (1.0, -1, -15, -40)))
    # Shake: quick rig jitter.
    track(sh.rig.id, "position", [{"t": R(sh.t0 + j * 0.06), "value": [R(0.12 * math.sin(j * 2.7)), R(0.1 * math.cos(j * 3.1)), 0]} for j in range(15)])

def s_conq_shrug(sh):
    bg(sh, S.throne_room)
    sh.actor(sh.rig, "conqueror", 0, -6.2, 2.2, exprs=(("smug", 0), ("blink", 0.2), ("smug", 0.32)), pose="shrug", layer=150, tilt=((0, 0), (0.1, 7)),
             gest=((0.0, -1, 0, 0), (0.15, -1, 10, 55), (0.0, 1, 0, 0), (0.15, 1, -10, -55)))
    sh.move(1.05, 1.0, pivot=(0, 0))

def s_sickbed(sh):
    bg(sh, S.sickroom)
    sh.actor(sh.rig, "conqueror", -1.0, -3.4, 1.3, exprs=(("sad", 0),), sick=True, head_only=True, layer=120, tilt=((0, 80),), bob=0.02)
    quilt = sh.layer("quilt", layer=150)
    quilt.fill(smooth_poly([[-5.3, -2.8], [5.3, -2.8], [5.5, -5.6], [-5.5, -5.6]], 3), "#e6b8c8")
    for k in range(8):
        quilt.circle(-4.4 + k * 1.25, -4.2, 0.22, GOLD, layer=1)
    sh.actor(sh.rig, "king", 3.6, -6.8, 1.2, exprs=(("neutral", 0), ("sad", 0.8)), pose="hold", robe="king_poor", layer=200)
    bowl = sh.layer("bowl", layer=260, pos=(3.6, -7.6))
    bowl.fill(smooth_poly([[-0.9, 0.3], [0.9, 0.3], [0.6, -0.5], [-0.6, -0.5]], 3), "#e8e0d0")
    bowl.fill(S.rect(-0.9, 0.2, 0.9, 0.35), "#7a5a2a", layer=1)
    sh.move(1.0, 1.08, pivot=(0, -3))

def s_king_taste(sh):
    bg(sh, S.sickroom)
    a = sh.actor(sh.rig, "king", 0, -7.8, 2.9, exprs=(("neutral", 0), ("lick", 1.0), ("disgust", 2.0), ("neutral", 3.0)), pose="hold", robe="king_poor", layer=150, tilt=((0, 0), (1.0, -6), (2.0, 5)))
    bowl = sh.layer("bowl", layer=400, pos=(0.6, -7.0 + sh.lift))
    bowl.fill(smooth_poly([[-1.6, 0.4], [1.6, 0.4], [1.1, -0.9], [-1.1, -0.9]], 3), "#e8e0d0")
    bowl.fill(S.rect(-1.6, 0.25, 1.6, 0.45), "#7a5a2a", layer=1)
    bowl.ink([(-1.6, 0.4), (-1.1, -0.9), (1.1, -0.9), (1.6, 0.4)], 0.06, layer=2, smooth=False)
    # Stink lines.
    for k in range(3):
        st = bowl.sub(f"st{k}", layer=3, pos=(-0.6 + k * 0.6, 0.6))
        st.ink([(0, 0), (0.2, 0.5), (-0.1, 1.0), (0.1, 1.5)], 0.05, color="#6a8a3a")
        track(st.id, "position", [{"t": R(sh.t0), "value": [R(-0.6 + k * 0.6), 0.4, 0]}, {"t": R(sh.t1), "value": [R(-0.6 + k * 0.6), 1.6, 0]}])
    sh.move(1.0, 1.15, pivot=(0, 1))

def s_king_joy(sh):
    bg(sh, S.sickroom)
    sh.actor(sh.rig, "king", 0, -7.4, 2.8, exprs=(("joy", 0), ("smug", 0.9)), pose="point", robe="king_poor", layer=150, tilt=((0, 0), (0.2, 6), (0.9, -3)))
    sh.move(1.06, 1.0, pivot=(0, 1))

def s_conq_disgust(sh):
    bg(sh, S.sickroom)
    sh.actor(sh.rig, "conqueror", 0, -6.8, 2.5, exprs=(("disgust", 0), ("sad", 0.9)), sick=True, pose="cover", layer=150, tilt=((0, -8), (0.9, 4)))
    sh.move(1.0, 1.1, pivot=(0, 1))

def s_set_free(sh):
    bg(sh, S.city_gate)
    sh.actor(sh.rig, "conqueror", -2.6, -5.2, 1.0, exprs=(("smug", 0),), pose="wave", layer=150)
    k = sh.actor(sh.rig, "king", 1.2, -6.4, 0.75, exprs=(("neutral", 0), ("smug", 1.5)), robe="king_poor", layer=140)
    slide(k.id, sh.t0, sh.t1, (1.0, -6.4), (0.2, -3.6), "ease_in_out_sine")
    track(k.id, "scale", [{"t": R(sh.t0), "value": [0.75, 0.75, 1]}, {"t": R(sh.t1), "value": [0.4, 0.4, 1]}])
    sh.move(1.0, 1.05)

def s_king_pullback(sh):
    bg(sh, S.hut)
    sh.actor(sh.rig, "king", 0, -7.4, 3.0, exprs=(("neutral", 0),), robe="king_poor", layer=150)
    sh.move(3.2, 1.0, pivot=(0, 3.5), ease="ease_out_cubic")

def s_sticks(sh):
    bg(sh, S.hut)
    bed = sh.layer("bed", layer=50)
    S.stick_bed(bed)
    k = sh.actor(sh.rig, "king", 0.4, -4.1, 1.15, exprs=(("sad", 0), ("blink", 1.0)), robe="king_poor", layer=120, bob=0.02)
    track(k.id, "rotation", [{"t": 0, "value": [0, 0, 90]}])
    sh.move(1.0, 1.1, pivot=(0, -4))

def gall(g, x, y, s=1.0, sw=None, layer=300, string=True):
    gg = g.sub("gall", layer=layer, pos=(x, y), scale=s)
    if string:
        gg.ink([(0, 4.0), (0, 0.6)], 0.04, color="#c9b28a")
    gg.fill(blob(0, 0, 0.55, 0.75, seed=3, chin=0.3), "#7fae4a")
    gg.fill(blob(-0.15, 0.15, 0.2, 0.35, seed=4), "#b9d870", layer=1)
    gg.ink(arc(0, 0, 0.55, 0.75, 180, 360, 10), 0.04, layer=2)
    return gg

def s_lick_gall(sh):
    bg(sh, S.hut)
    # He raises the gall on its string to his mouth and licks it.
    k = sh.actor(sh.rig, "king", 0.3, -7.6, 2.8, exprs=(("neutral", 0), ("lick", 0.3), ("disgust", 0.75)), robe="king_poor", layer=150,
                 tilt=((0, -2), (0.3, -8), (0.75, 4)), gest=((0, -1, 20, 10), (0.3, -1, 46, 110), (0.7, -1, 44, 106), (0.85, -1, 30, 60)), arm_front=25)
    holder = G(nodes, f"{k.id}_gallhold", f"{k.id}_arm0.wr", 30, pos=(0, -0.62))
    gg = gall(holder, 0, -0.05, 0.42, layer=0, string=False)
    sway(gg.id, sh.t0, sh.t1, 8, 0.5)
    sh.move(1.0, 1.1, pivot=(0, 0))

def s_king_rage(sh):
    bg(sh, S.dark_court, warm=True)
    sh.actor(sh.rig, "king", 0, -8.0, 3.3, exprs=(("angry", 0),), pose="fist", robe="king_poor", layer=150, bob=0.08, nod=((0, 0, 0), (0.1, 0, 0.5), (0.6, 0, 0)), talk=((0.0, 2.2),),
             gest=tuple((0.2 * j, -1, (-18 if j % 2 else 12), (-55 if j % 2 else -15)) for j in range(12)))
    sh.move(1.0, 1.18, pivot=(0, 3))

def s_king_point(sh):
    bg(sh, S.hut)
    sh.actor(sh.rig, "king", 0, -7.0, 2.4, exprs=(("smug", 0), ("joy", 0.8)), pose="point", robe="king", layer=150, tilt=((0, 0), (0.3, 8)),
             gest=((0.0, -1, 30, -70), (0.35, -1, 0, 0)), talk=((0.1, 1.2),))
    sh.move(1.08, 1.0)

def silk(g, x, y, t0, t1, col="#f2a4c8"):
    s = g.sub("silk", layer=300, pos=(x, y))
    s.fill(smooth_poly([[-2.5, 0.2], [-1, 0.6], [0.5, 0.1], [2.5, 0.5], [2.6, -0.3], [0.6, -0.5], [-1, 0.0], [-2.5, -0.4]], 4), col)
    s.ink([(-2.5, 0.2), (-1, 0.6), (0.5, 0.1), (2.5, 0.5)], 0.035)
    sway(s.id, t0, t1, 3, 1.4)

def s_river(sh):
    bg(sh, S.river, drift=(0.3, 0))
    sh.actor(sh.rig, "girl", 1.2, -6.4, 1.3, exprs=(("smug", 0), ("joy", 1.0)), pose="hold", layer=150, tilt=((0, -5), (1.0, 3)))
    silk(sh.rig, 1.4, -8.5, sh.t0, sh.t1)
    sh.move(1.0, 1.08, pivot=(1, -5))

def s_fish(sh):
    bg(sh, S.underwater)
    rng = random.Random(4)
    fl = sh.layer("fish", layer=100)
    for k in range(9):
        x = rng.uniform(-4.5, 4.5)
        y = rng.uniform(-3, 7)
        f = S.fish(fl, x, y, rng.uniform(0.9, 1.6), seed=k + 1, layer=k * 3, dir=1 if k % 2 else -1)
        # Stunned: they sink, tilting belly-up.
        track(f.id, "position", [{"t": R(sh.t0), "value": [R(x), R(y), 0], "easing": "ease_in_sine"}, {"t": R(sh.t1), "value": [R(x + rng.uniform(-0.4, 0.4)), R(y - rng.uniform(2.5, 4.5)), 0]}])
        track(f.id, "rotation", [{"t": R(sh.t0), "value": [0, 0, 0]}, {"t": R(sh.t0 + 1.2 + k * 0.1), "value": [0, 0, R(150 if k % 2 else -150)]}], spring={"stiffness": 60, "damping": 6})
    sh.move(1.0, 1.06)

def s_dance(sh):
    bg(sh, S.training_hall)
    g = sh.actor(sh.rig, "girl", 0, -4.8, 1.5, exprs=(("smug", 0), ("joy", 0.6)), pose="wave", layer=150)
    track(g.id, "rotation", [{"t": R(sh.t0 + j * 0.28), "value": [0, 0, 8 if j % 2 else -8]} for j in range(7)], curve="smooth")
    sh.actor(sh.rig, "trainer", -3.4, -7.2, 1.0, exprs=(("neutral", 0),), pose="bow", layer=200)
    sh.move(1.0, 1.06)

def zither(g, x, y, t0):
    z = g.sub("zither", layer=300, pos=(x, y))
    z.fill(smooth_poly([[-3, 0.4], [3, 0.6], [3, -0.3], [-3, -0.4]], 2), "#8a4a2a")
    for k in range(7):
        z.ink([(-2.8, 0.25 - k * 0.08), (2.8, 0.45 - k * 0.08)], 0.015, color="#f2e6cf", taper=(0, 0))
    for k in range(3):
        n = z.sub(f"note{k}", layer=2, pos=(-1 + k * 1.2, 1.0))
        n.circle(0, 0, 0.22, INK)
        n.fill(S.rect(0.16, 0, 0.24, 0.9), INK)
        track(n.id, "position", [{"t": R(t0 + k * 0.2), "value": [R(-1 + k * 1.2), 0.8, 0]}, {"t": R(t0 + 1.2 + k * 0.2), "value": [R(-0.5 + k * 1.2), 3.0, 0]}])

def s_music(sh):
    bg(sh, S.training_hall)
    sh.actor(sh.rig, "girl", 0, -5.0, 1.6, exprs=(("blink", 0), ("smug", 0.5)), pose="hold", layer=150)
    zither(sh.rig, 0, -8.4, sh.t0)
    sh.move(1.0, 1.08)

def s_float(sh):
    bg(sh, S.training_hall)
    g = sh.actor(sh.rig, "girl", -3, -4.2, 1.2, exprs=(("smug", 0),), layer=150)
    slide(g.id, sh.t0, sh.t1, (-3.5, -4.2), (3.5, -4.0), "ease_in_out_sine")
    sh.actor(sh.rig, "trainer", 3.6, -6.0, 1.1, exprs=(("neutral", 0), ("dazed", 0.8)), layer=200)
    sh.move(1.0, 1.05)

def s_trainer_love(sh):
    bg(sh, S.rain_garden)
    sh.actor(sh.rig, "trainer", 0, -7.6, 2.9, exprs=(("neutral", 0), ("dazed", 0.6)), robe="trainer", layer=150, tilt=((0, 0), (0.6, -6)))
    rain(sh)
    sh.move(1.0, 1.12, pivot=(0, 2))

def rain(sh):
    r = sh.layer("rain", layer=600)
    rng = random.Random(sh.i)
    for k in range(26):
        x, y = rng.uniform(-6, 6), rng.uniform(-10, 10)
        d = r.sub(f"d{k}", pos=(x, y))
        d.ink([(0, 0), (-0.25, -1.2)], 0.035, color="#9fb2f0", taper=(0.3, 0.3))
        track(d.id, "position", [{"t": R(sh.t0), "value": [R(x), R(y), 0]}, {"t": R(sh.t1), "value": [R(x - 2.5), R(y - 14), 0]}])

def s_girl_blush(sh):
    bg(sh, S.rain_garden)
    sh.actor(sh.rig, "girl", 0, -8.8, 2.9, exprs=(("sad", 0), ("joy", 0.4)), layer=150, tilt=((0, 5),))
    rain(sh)
    sh.move(1.0, 1.1, pivot=(0, 3))

def s_trainer_bow(sh):
    bg(sh, S.dark_court)
    sh.actor(sh.rig, "trainer", 0, -7.0, 2.6, exprs=(("sad", 0),), pose="bow", layer=150, tilt=((0, 0), (0.3, -12)))
    sh.move(1.06, 1.0)

def s_present(sh):
    bg(sh, S.throne_room)
    sh.actor(sh.rig, "conqueror", 0, 0.2, 1.1, exprs=(("neutral", 0), ("shock", 1.2)), layer=120)
    sh.actor(sh.rig, "trainer", -2.6, -7.0, 1.0, exprs=(("sad", 0),), pose="offer", layer=200, tilt=((0, -10),))
    g = sh.actor(sh.rig, "girl", 2.4, -6.6, 1.05, exprs=(("sad", 0), ("smug", 1.4)), layer=210)
    slide(g.id, sh.t0, sh.t0 + 1.2, (4.8, -6.8), (2.4, -6.6), "ease_out_cubic")
    sh.move(1.0, 1.06, pivot=(0, -2))

def s_hooked(sh):
    bg(sh, S.throne_room)
    sh.actor(sh.rig, "conqueror", 0, -7.4, 2.9, exprs=(("shock", 0), ("dazed", 0.7)), layer=150, tilt=((0, 0), (0.7, 8)))
    hearts = sh.layer("hearts", layer=500)
    for k in range(5):
        x = -3 + k * 1.5
        h = hearts.sub(f"h{k}", pos=(x, 2))
        h.fill(smooth_poly([[0, -0.5], [-0.6, 0.1], [-0.4, 0.5], [0, 0.3], [0.4, 0.5], [0.6, 0.1]], 3), "#ff5a8a")
        track(h.id, "position", [{"t": R(sh.t0 + 0.6 + k * 0.15), "value": [R(x), 1.0, 0]}, {"t": R(sh.t1), "value": [R(x + 0.4), 6.0, 0]}])
        track(h.id, "scale", [{"t": R(sh.t0 + 0.6 + k * 0.15), "value": [0.01, 0.01, 1]}, {"t": R(sh.t0 + 1.0 + k * 0.15), "value": [1, 1, 1]}], spring={"stiffness": 200, "damping": 8})
    sh.move(1.0, 1.15, pivot=(0, 1))

def s_jars(sh):
    bg(sh, S.jar_hall)
    g = sh.actor(sh.rig, "girl", 0, 2.6, 1.0, exprs=(("smug", 0),), pose="wave", layer=150,
                 gest=tuple((0.25 * j, -1, 0, (28 if j % 2 else -12)) for j in range(13)))
    sh.move(1.25, 1.0, pivot=(0, -3), ease="ease_out_sine")

def s_steps(sh):
    bg(sh, S.jar_hall)
    g = sh.actor(sh.rig, "girl", 0, 2.6, 1.0, exprs=(("joy", 0),), pose="wave", layer=150, legs=True, walk=0.4,
                 gest=tuple((0.25 * j, -1, 0, (28 if j % 2 else -12)) for j in range(13)))
    slide(g.id, sh.t0, sh.t1, (-3, 2.6), (3, 2.6))
    rings = sh.layer("rings", layer=500)
    for k in range(5):
        x = -3 + k * 1.5
        r = rings.sub(f"r{k}", pos=(x, -3.6))
        r.ink(arc(0, 0, 1.0, 0.6, 0, 360, 18), 0.06, color="#ffe9a0")
        t = sh.t0 + k * 0.55
        track(r.id, "scale", [{"t": R(t), "value": [0.1, 0.1, 1]}, {"t": R(t + 0.5), "value": [1.6, 1.6, 1]}])
        show(r.id, t, t + 0.5)
        n = rings.sub(f"n{k}", pos=(x, 0.8))
        n.circle(0, 0, 0.2, "#ffe9a0")
        n.fill(S.rect(0.14, 0, 0.22, 0.8), "#ffe9a0")
        track(n.id, "position", [{"t": R(t), "value": [R(x), 0.6, 0]}, {"t": R(t + 1.2), "value": [R(x + 0.3), 4.5, 0]}])
    sh.move(1.0, 1.05)

def s_lounge(sh):
    bg(sh, S.throne_room)
    sh.actor(sh.rig, "conqueror", 0, -3.2, 1.5, exprs=(("dazed", 0), ("blink", 0.5), ("dazed", 0.62)), layer=150, tilt=((0, -14),))
    pile = sh.layer("scrolls", layer=300)
    for k in range(9):
        x = -4.2 + (k % 3) * 0.9 + (k // 3) * 0.1
        y = -8 + (k // 3) * 0.6
        sc = pile.sub(f"sc{k}", pos=(x, y))
        sc.fill(S.rect(-0.4, -0.2, 0.4, 0.2), CREAM)
        sc.fill(S.rect(-0.5, -0.24, -0.38, 0.24), "#8a5a3a", layer=1)
        sc.fill(S.rect(0.38, -0.24, 0.5, 0.24), "#8a5a3a", layer=1)
        track(sc.id, "position", [{"t": R(sh.t0 + k * 0.08), "value": [R(x), R(y + 6), 0], "easing": "ease_out_bounce"}, {"t": R(sh.t0 + 0.4 + k * 0.08), "value": [R(x), R(y), 0]}])
    sh.move(1.0, 1.05)

def s_sword(sh):
    bg(sh, S.dark_court, warm=True)
    sh.actor(sh.rig, "general", 2.2, -6.0, 1.6, exprs=(("sad", 0), ("angry", 0.8)), layer=150)
    sh.actor(sh.rig, "conqueror", -2.8, -6.6, 1.4, exprs=(("smug", 0),), pose="offer", layer=200)
    sw = sh.layer("sword", layer=420, pos=(-0.4, -6.2))
    sw.fill(S.rect(-2.2, -0.08, 1.8, 0.08), "#d8dce8")
    sw.fill([[1.8, -0.08], [2.3, 0.0], [1.8, 0.08]], "#d8dce8")
    sw.fill(S.rect(-2.9, -0.12, -2.2, 0.12), "#4a2a1a", layer=1)
    sw.fill(S.rect(-2.3, -0.4, -2.15, 0.4), GOLD, layer=1)
    sw.circle(1.2, 0.03, 0.12, "#ffffff", layer=2)
    track(sw.id, "position", [{"t": R(sh.t0), "value": [-1.5, -6.2, 0], "easing": "ease_out_cubic"}, {"t": R(sh.t0 + 0.9), "value": [0.4, -6.2, 0]}])
    sh.move(1.0, 1.08)

def s_wish(sh):
    bg(sh, S.dark_court)
    sh.actor(sh.rig, "general", 0, -7.8, 3.3, exprs=(("sad", 0), ("angry", 0.9)), layer=150, tilt=((0, 6), (0.9, 0)), talk=((1.0, 2.4),))
    sh.move(1.0, 1.2, pivot=(0, 3))

def crows(sh, layer=400):
    cg = sh.layer("crows", layer=layer)
    for k in range(5):
        x, y = -5 + k * 2.2, 9 + (k % 2)
        c = cg.sub(f"c{k}", pos=(x, y))
        c.fill([[-0.6, 0.2], [0, 0], [0.6, 0.2], [0, -0.15]], INK)
        track(c.id, "position", [{"t": R(sh.t0), "value": [R(x), R(y), 0]}, {"t": R(sh.t1), "value": [R(x + 3), R(y + 1.5), 0]}])
        track(c.id, "scale", [{"t": R(sh.t0 + j * 0.2), "value": [1, 1 if j % 2 else -0.6, 1]} for j in range(int((sh.t1 - sh.t0) / 0.2) + 1)])

def s_gate(sh):
    bg(sh, S.city_gate)
    eyes_g = sh.layer("eyes", layer=300, pos=(0, 6.0))
    for side in (-1, 1):
        eyes_g.ellipse(side * 0.8, 0, 0.45, 0.28, LILAC)
        eyes_g.circle(side * 0.8, 0, 0.12, INK, layer=1)
        eyes_g.ink(arc(side * 0.8, 0, 0.45, 0.28, 20, 160, 8), 0.05, layer=2)
    crows(sh)
    sh.move(1.0, 1.25, pivot=(0, 5))

def s_invasion(sh):
    bg(sh, S.city_gate, fire=True)
    fl = sh.layer("fire", layer=80)
    for k in range(6):
        f = S.flames(fl, -6 + k * 2.4, 2.5 + (k % 2) * 0.6, 1.3, seed=k + 1)
        track(f.id, "scale", [{"t": R(sh.t0 + j * 0.25), "value": [1.3, R(1.1 + 0.4 * ((j + k) % 2)), 1]} for j in range(15)], curve="smooth")
    ar = sh.layer("army", layer=120, drift=(0, 2.0))
    S.army(ar, rows=4, seed=9, y0=-6.0)
    sh.move(1.0, 1.08)

def s_cover(sh):
    bg(sh, S.dark_court, warm=True)
    a = sh.actor(sh.rig, "conqueror", 0, -6.6, 2.4, exprs=(("shock", 0), ("sad", 0.8)), pose="cover", layer=150, tilt=((0, 0), (0.8, -10)))
    fl = sh.layer("fire", layer=60)
    for k in range(5):
        S.flames(fl, -5 + k * 2.5, -9.5, 1.6, seed=k + 3)
    sh.move(1.0, 1.1)

def s_alone(sh):
    bg(sh, S.throne_room)
    dark = sh.layer("dark", layer=40)
    dark.fill(S.rect(-8, -13, 8, 13), "#2a0a12")
    S.lantern(dark, 0, 7.5, 1.0, layer=5, seed=9)
    sh.actor(sh.rig, "conqueror", 0, -4.2, 1.4, exprs=(("sad", 0), ("blink", 1.5), ("sad", 1.62)), pose="cover", layer=150, tilt=((0, -18),), bob=0.02)
    sh.move(1.0, 0.92, pivot=(0, 0))

def s_burning(sh):
    bg(sh, S.palace_hall, night=True)
    fl = sh.layer("fire", layer=200)
    for k in range(7):
        f = S.flames(fl, -6 + k * 2.0, -9.8 + (k % 2) * 0.5, 1.5 + (k % 3) * 0.3, seed=k + 11)
        track(f.id, "scale", [{"t": R(sh.t0 + j * 0.2), "value": [1.5, R(1.3 + 0.5 * ((j + k) % 2)), 1]} for j in range(12)], curve="smooth")
    sh.actor(sh.rig, "girl", 0, -4.6, 1.6, exprs=(("sad", 0), ("smug", 1.0)), layer=150)
    sh.move(1.12, 1.0, pivot=(0, -1))

def s_shore(sh):
    bg(sh, S.lake, mist=False)
    sh.actor(sh.rig, "king", -2.4, -4.6, 1.3, exprs=(("smug", 0), ("angry", 1.2)), pose="point", robe="king", layer=150)
    for k in range(3):
        sh.actor(sh.rig, "soldier", 1.0 + k * 1.6, -6.0 - k * 0.3, 0.9, exprs=(("neutral", 0),), pose="hold", layer=160 + k * 5, blink=False)
    reed = sh.layer("reeds", layer=300)
    S.reeds(reed, -6, 6, -9.5, n=24, seed=3)
    sh.move(1.0, 1.06)

def s_king_cold(sh):
    bg(sh, S.lake, mist=False, night=True)
    sh.actor(sh.rig, "king", 0, -7.6, 3.0, exprs=(("smug", 0), ("blink", 0.7), ("smug", 0.82)), robe="king", layer=150, tilt=((0, -5),))
    sh.move(1.0, 1.1, pivot=(0, 2))

def s_boat(sh):
    bg(sh, S.lake, drift=(-0.6, 0))
    rig = sh.layer("boatgrp", layer=150, pos=(0, -2.2))
    track(rig.id, "position", [{"t": R(sh.t0), "value": [-1.5, -2.2, 0], "easing": "ease_in_out_sine"}, {"t": R(sh.t1), "value": [2.0, -1.6, 0]}])
    track(rig.id, "scale", [{"t": R(sh.t0), "value": [1, 1, 1]}, {"t": R(sh.t1), "value": [0.7, 0.7, 1]}])
    # Passengers sit inside the hull: clipped at the gunwale, hull in front.
    seat = rig.sub("seat", layer=10, clip={"rect": [9, 6], "offset": [0, 3.55]})
    sh.actor(seat, "trainer", -1.8, 1.55, 0.7, exprs=(("smug", 0),), pose="row", layer=0,
             gest=tuple((0.7 * j, -1, (25 if j % 2 else -10), (-30 if j % 2 else -5)) for j in range(8)))
    sh.actor(seat, "girl", 1.4, 1.5, 0.7, exprs=(("joy", 0),), layer=2)
    S.boat(rig, 0, 0, 1.0, layer=40)
    oar = rig.sub("oar", layer=45, pos=(-1.2, 0.4))
    oar.fill(S.rect(-0.05, -2.2, 0.05, 1.6), "#6a4a30")
    sway(oar.id, sh.t0, sh.t1, 18, 1.4, base=-30)
    mist = sh.layer("mistfront", layer=400, drift=(1.2, 0))
    for k in range(3):
        mist.fill(blob(-5 + k * 4.5, -5.5 - k * 0.5, 3.6, 0.7, seed=k + 40, lump=0.08), "#f4f2fb")
    sh.move(1.0, 1.04)

def s_final(sh):
    bg(sh, S.river)
    sh.actor(sh.rig, "girl", 0, -9.0, 3.1, exprs=(("blink", 0), ("smug", 0.4), ("joy", 1.4)), layer=150, tilt=((0, 0), (0.4, -4), (1.4, 3)))
    sh.move(1.0, 1.1, pivot=(0, 3))

PLAN = [
    (0.00, s_hall_walk), (2.40, s_army), (6.20, s_girl_close), (8.53, s_king_close), (10.55, s_throne_kneel),
    (12.75, s_general_close), (15.12, s_general_shout), (16.35, s_conq_shrug), (17.25, s_sickbed), (19.10, s_king_taste),
    (23.50, s_king_joy), (25.10, s_conq_disgust), (26.90, s_set_free), (30.30, s_king_pullback), (32.50, s_sticks),
    (34.00, s_lick_gall), (35.15, s_king_rage), (37.50, s_king_point), (39.50, s_river), (41.70, s_fish),
    (45.00, s_dance), (46.70, s_music), (47.90, s_float), (49.70, s_trainer_love), (51.75, s_girl_blush),
    (53.18, s_trainer_bow), (54.20, s_present), (56.97, s_hooked), (59.18, s_jars), (62.30, s_steps),
    (65.40, s_lounge), (67.00, lambda sh: s_general_close(sh, (("neutral", 0), ("sad", 1.0)))), (69.49, s_general_shout), (71.45, s_sword), (73.10, lambda sh: s_general_close(sh, (("sad", 0), ("blink", 0.8), ("sad", 0.92)))),
    (75.45, s_wish), (78.10, s_gate), (81.75, s_invasion), (85.42, s_cover), (87.20, s_alone),
    (91.40, s_burning), (93.50, s_shore), (96.00, s_king_cold), (98.10, s_boat), (102.10, s_final),
]
