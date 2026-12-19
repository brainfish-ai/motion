#!/usr/bin/env python3
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Generate the original procedural Bharatanatyam and Kalaripayattu BVH clips.

Both clips use the same 19-bone, meter-unit, Y-up, +Z-facing hierarchy as
`examples/assets/mocap/studio-kata.bvh` (intrinsic `Yrotation Xrotation
Zrotation` on every joint) so Motion's BVH retargeter maps them onto the
bundled Quaternius mannequins without overrides.

Poses are authored as foot placements, hand targets and torso angles. Every
frame is solved with analytic two-bone IK:

* planted feet sit exactly on y=0 (flat, on the heel, or on the ball),
* the root height comes from the supporting leg's knee flex at each key and
  is clamped per frame so no planted leg has to over-stretch,
* thigh/shin/foot and upper-arm/forearm share one hinge axis, so knees and
  elbows can only fold anatomically.

Each clip is validated on every frame (sole contact, floor penetration, joint
twist, hinge direction, limb clearance) and the script exits non-zero on any
violation. Usage: `python3 scripts/gen-indian-mocap.py [--check]`.
"""

import math
import sys
from pathlib import Path

FPS = 30
OUT_DIR = Path(__file__).resolve().parent.parent / "examples" / "assets" / "mocap"

# Skeleton (meters), identical to studio-kata.bvh.
HIP_Y = 0.98
SPINE_OFF = [(0.0, 0.12, 0.0), (0.0, 0.15, 0.0), (0.0, 0.16, 0.0)]
NECK_OFF = (0.0, 0.15, 0.0)
HEAD_OFF = (0.0, 0.11, 0.0)
CLAV_OFF = (0.06, 0.10, 0.0)
ARM_OFF = 0.12
UPPER = 0.28
FORE = 0.25
HAND = 0.10
HIP_OFF = (0.10, -0.04, 0.0)
THIGH = 0.44
SHIN = 0.43
FOOT_H = 0.07
STEP_MIN = 0.003  # contact moves above this become lifted steps (m)
STEP_MAX = 0.10  # highest step arc (m)
TOE = (0.0, -0.07, 0.14)
HEEL = (0.0, -0.07, -0.04)

# ---------------------------------------------------------------------------
# Small linear algebra (3-vectors as tuples, 3x3 matrices as row tuples)
# ---------------------------------------------------------------------------


def add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def mul(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def length(a):
    return math.sqrt(dot(a, a))


def norm(a, fallback=(0.0, 0.0, 1.0)):
    n = length(a)
    return mul(a, 1.0 / n) if n > 1e-9 else fallback


def perp(v, axis, fallback):
    """Component of `v` perpendicular to unit `axis`, normalized."""
    p = sub(v, mul(axis, dot(v, axis)))
    if length(p) < 1e-6:
        p = sub(fallback, mul(axis, dot(fallback, axis)))
    return norm(p)


def mm(a, b):
    return tuple(
        tuple(sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)) for i in range(3)
    )


def mv(m, v):
    return tuple(m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2] for i in range(3))


def tr(m):
    return tuple(tuple(m[j][i] for j in range(3)) for i in range(3))


def cols(x, y, z):
    return ((x[0], y[0], z[0]), (x[1], y[1], z[1]), (x[2], y[2], z[2]))


def col(m, i):
    return (m[0][i], m[1][i], m[2][i])


def rx(d):
    c, s = math.cos(math.radians(d)), math.sin(math.radians(d))
    return ((1, 0, 0), (0, c, -s), (0, s, c))


def ry(d):
    c, s = math.cos(math.radians(d)), math.sin(math.radians(d))
    return ((c, 0, s), (0, 1, 0), (-s, 0, c))


def rz(d):
    c, s = math.cos(math.radians(d)), math.sin(math.radians(d))
    return ((c, -s, 0), (s, c, 0), (0, 0, 1))


def eul(e):
    """Intrinsic Y, X, Z rotation (BVH `Yrotation Xrotation Zrotation`)."""
    return mm(mm(ry(e[0]), rx(e[1])), rz(e[2]))


def to_eul(m):
    b = math.asin(max(-1.0, min(1.0, -m[1][2])))
    a = math.atan2(m[0][2], m[2][2])
    c = math.atan2(m[1][0], m[1][1])
    return (math.degrees(a), math.degrees(b), math.degrees(c))


def rot_angle(m):
    t = (m[0][0] + m[1][1] + m[2][2] - 1.0) * 0.5
    return math.degrees(math.acos(max(-1.0, min(1.0, t))))


def swing_twist(m, axis):
    """(swing, signed twist) in degrees of rotation `m` about local unit `axis`."""
    # Quaternion from matrix.
    tr_ = m[0][0] + m[1][1] + m[2][2]
    if tr_ > 0:
        s = math.sqrt(tr_ + 1.0) * 2
        w, x, y, z = 0.25 * s, (m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s
    elif m[0][0] > m[1][1] and m[0][0] > m[2][2]:
        s = math.sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2
        w, x, y, z = (m[2][1] - m[1][2]) / s, 0.25 * s, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s
    elif m[1][1] > m[2][2]:
        s = math.sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2
        w, x, y, z = (m[0][2] - m[2][0]) / s, (m[0][1] + m[1][0]) / s, 0.25 * s, (m[1][2] + m[2][1]) / s
    else:
        s = math.sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2
        w, x, y, z = (m[1][0] - m[0][1]) / s, (m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, 0.25 * s
    if w < 0:
        w, x, y, z = -w, -x, -y, -z
    p = dot((x, y, z), axis)
    tw = math.degrees(2.0 * math.atan2(p, w)) if abs(p) + abs(w) > 1e-9 else 0.0
    sw = math.degrees(2.0 * math.acos(max(-1.0, min(1.0, math.sqrt(w * w + p * p)))))
    return sw, tw


# ---------------------------------------------------------------------------
# Pose parameters
# ---------------------------------------------------------------------------

# name -> default value (tuple). Chest-frame vectors are expressed in the
# Spine2 frame (+X = performer's left, +Y = up the spine, +Z = chest forward).
FIELDS = {
    "root": (0.0, 0.0),  # pelvis x, z (world)
    "pel": (0.0, 0.0, 0.0),  # pelvis yaw, pitch (+ = lean forward), roll
    "sp1": (0.0, 0.0, 0.0),
    "sp2": (0.0, 0.0, 0.0),
    "sp3": (0.0, 0.0, 0.0),
    "nk": (0.0, 0.0, 0.0),
    "hd": (0.0, 0.0, 0.0),
    "lc": (0.0, 0.0, 0.0),
    "rc": (0.0, 0.0, 0.0),
    # foot: ankle x, z at zero pitch; sole lift; toe yaw (+ turns toes to +X);
    # pitch (+ toes up pivoting on the heel, - heel up pivoting on the ball)
    "lf": (0.08, 0.0, 0.0, 0.0, 0.0),
    "rf": (-0.08, 0.0, 0.0, 0.0, 0.0),
    # knee pole: yaw offset from the toe direction, elevation (deg)
    "lk": (0.0, 0.0),
    "rk": (0.0, 0.0),
    "flex": (4.0, 4.0),  # knee flex (deg) that sets root height at keys
    "lh": (0.02, -0.52, 0.02),  # wrist target relative to the arm root (chest frame)
    "rh": (-0.02, -0.52, 0.02),
    "lhw": (0.3, 1.0, 0.3),  # optional world-space wrist target ...
    "rhw": (-0.3, 1.0, 0.3),
    "lhb": (0.0,),  # ... blended in by this weight
    "rhb": (0.0,),
    "le": (0.0, 0.0, 1.0),  # elbow fold direction (chest frame)
    "re": (0.0, 0.0, 1.0),
    "lfi": (0.0, -1.0, 0.0),  # finger direction (chest frame)
    "rfi": (0.0, -1.0, 0.0),
    "lpa": (-1.0, 0.0, 0.0),  # palm normal (chest frame)
    "rpa": (1.0, 0.0, 0.0),
}

MIRROR_X = {"lh", "rh", "lhw", "rhw", "le", "re", "lfi", "rfi", "lpa", "rpa"}
MIRROR_EUL = {"sp1", "sp2", "sp3", "nk", "hd", "lc", "rc"}


def swap_lr(name):
    if name[0] == "l" and ("r" + name[1:]) in FIELDS:
        return "r" + name[1:]
    if name[0] == "r" and ("l" + name[1:]) in FIELDS:
        return "l" + name[1:]
    return name


def mirror(pose):
    """Left/right mirror of a (partial) pose dict across the YZ plane."""
    out = {}
    for k, v in pose.items():
        nk = swap_lr(k)
        if k in MIRROR_X:
            v = (-v[0], v[1], v[2])
        elif k in MIRROR_EUL:
            v = (-v[0], v[1], -v[2])
        elif k == "pel":
            v = (-v[0], v[1], -v[2])
        elif k == "root":
            v = (-v[0], v[1])
        elif k in ("lf", "rf"):
            v = (-v[0], v[1], v[2], -v[3], v[4])
        elif k in ("lk", "rk"):
            v = (-v[0], v[1])
        elif k == "flex":
            v = (v[1], v[0])
        out[nk] = v
    return out


def merge(*parts):
    out = {}
    for p in parts:
        out.update(p)
    return out


def turned(pose, deg):
    """Add a whole-body yaw offset to pelvis and foot yaw values in `pose`."""
    out = dict(pose)
    if "pel" in out:
        p = out["pel"]
        out["pel"] = (p[0] + deg, p[1], p[2])
    for k in ("lf", "rf"):
        if k in out:
            f = out[k]
            out[k] = (f[0], f[1], f[2], f[3] + deg, f[4])
    return out


# ---------------------------------------------------------------------------
# Solver
# ---------------------------------------------------------------------------


def foot_target(f):
    """Ankle position and world rotation for a foot spec (x, z, lift, yaw, pitch)."""
    x, z, lift, yaw, pitch = f
    rot = mm(ry(yaw), rx(-pitch))
    ref = (x, FOOT_H + lift, z)
    pivot_local = HEEL if pitch >= 0 else TOE
    pivot = add(ref, mv(ry(yaw), pivot_local))
    ankle = sub(pivot, mv(rot, pivot_local))
    return ankle, rot


def two_bone(root, target, l1, l2, pole):
    """Analytic two-bone IK. Returns (mid joint, reached end, bend-plane perp)."""
    d_vec = sub(target, root)
    d = length(d_vec)
    u = norm(d_vec, (0.0, -1.0, 0.0))
    d_c = max(abs(l1 - l2) + 1e-4, min(d, (l1 + l2) * 0.9995))
    end = add(root, mul(u, d_c))
    a = (l1 * l1 - l2 * l2 + d_c * d_c) / (2 * d_c)
    r = math.sqrt(max(0.0, l1 * l1 - a * a))
    p = perp(pole, u, (0.0, 0.0, 1.0))
    mid = add(add(root, mul(u, a)), mul(p, r))
    return mid, end, p


def pelvis_rot(p):
    return eul(p["pel"])


def hip_joint(p, side, root_pos):
    off = HIP_OFF if side == "l" else (-HIP_OFF[0], HIP_OFF[1], HIP_OFF[2])
    return add(root_pos, mv(pelvis_rot(p), off))


def leg_dist(flex):
    c = math.cos(math.radians(flex))
    return math.sqrt(THIGH * THIGH + SHIN * SHIN + 2 * THIGH * SHIN * c)


def height_for(p, side, dist):
    """Root height that puts `side`'s hip at `dist` from its planted ankle."""
    ankle, _ = foot_target(p[side + "f"])
    off = HIP_OFF if side == "l" else (-HIP_OFF[0], HIP_OFF[1], HIP_OFF[2])
    c = mv(pelvis_rot(p), off)
    hx = ankle[0] - p["root"][0] - c[0]
    hz = ankle[2] - p["root"][1] - c[2]
    h2 = hx * hx + hz * hz
    v = math.sqrt(max(dist * dist - h2, 0.0))
    return ankle[1] - c[1] + v


def planted(p, side):
    return p[side + "f"][2] <= 1e-3


def key_height(p):
    hs = []
    for i, side in enumerate("lr"):
        if planted(p, side):
            hs.append(height_for(p, side, leg_dist(p["flex"][i])))
    return min(hs) if hs else HIP_Y


def frame_height(p):
    h = p["h"][0]
    for side in "lr":
        if planted(p, side):
            h = min(h, height_for(p, side, (THIGH + SHIN) * 0.997))
    return h


class Solved:
    pass


def solve(p):
    s = Solved()
    s.root = (p["root"][0], frame_height(p), p["root"][1])
    s.w = {}  # world rotations
    s.pos = {}  # world positions
    s.flags = {}
    rp = pelvis_rot(p)
    s.w["Hips"] = rp
    s.pos["Hips"] = s.root
    parent_r, parent_p = rp, s.root
    for name, key, off in zip(("Spine", "Spine1", "Spine2"), ("sp1", "sp2", "sp3"), SPINE_OFF):
        parent_p = add(parent_p, mv(parent_r, off))
        parent_r = mm(parent_r, eul(p[key]))
        s.w[name], s.pos[name] = parent_r, parent_p
    chest_r, chest_p = parent_r, parent_p
    neck_p = add(chest_p, mv(chest_r, NECK_OFF))
    neck_r = mm(chest_r, eul(p["nk"]))
    head_p = add(neck_p, mv(neck_r, HEAD_OFF))
    head_r = mm(neck_r, eul(p["hd"]))
    s.w["Neck"], s.pos["Neck"] = neck_r, neck_p
    s.w["Head"], s.pos["Head"] = head_r, head_p
    s.pos["HeadTop"] = add(head_p, mv(head_r, (0.0, 0.18, 0.0)))

    # Arms.
    for side, sgn, prefix in (("l", 1.0, "Left"), ("r", -1.0, "Right")):
        clav_r = mm(chest_r, eul(p[side + "c"]))
        clav_p = add(chest_p, mv(chest_r, (sgn * CLAV_OFF[0], CLAV_OFF[1], 0.0)))
        arm_p = add(clav_p, mv(clav_r, (sgn * ARM_OFF, 0.0, 0.0)))
        tgt_chest = add(arm_p, mv(chest_r, p[side + "h"]))
        b = p[side + "hb"][0]
        tgt = add(mul(tgt_chest, 1.0 - b), mul(p[side + "hw"], b))
        fold = norm(mv(chest_r, p[side + "e"]))
        elbow, wrist, _ = two_bone(arm_p, tgt, UPPER, FORE, mul(fold, -1.0))
        ud = norm(sub(elbow, arm_p))
        fd = norm(sub(wrist, elbow))
        fold_u = perp(fold, ud, mv(chest_r, (0.0, 0.0, 1.0)))
        if sgn > 0:
            hinge = norm(cross(fold_u, ud))
            ux, fx = ud, fd
        else:
            hinge = norm(cross(ud, fold_u))
            ux, fx = mul(ud, -1.0), mul(fd, -1.0)
        upper_r = cols(ux, hinge, norm(cross(ux, hinge)))
        fore_r = cols(fx, hinge, norm(cross(fx, hinge)))
        fingers = norm(mv(chest_r, p[side + "fi"]))
        palm = perp(mv(chest_r, p[side + "pa"]), fingers, mul(hinge, -1.0))
        back = mul(palm, -1.0)
        hx = fingers if sgn > 0 else mul(fingers, -1.0)
        hand_r = cols(hx, back, norm(cross(hx, back)))
        s.w[prefix + "Shoulder"], s.pos[prefix + "Shoulder"] = clav_r, clav_p
        s.w[prefix + "Arm"], s.pos[prefix + "Arm"] = upper_r, arm_p
        s.w[prefix + "ForeArm"], s.pos[prefix + "ForeArm"] = fore_r, elbow
        s.w[prefix + "Hand"], s.pos[prefix + "Hand"] = hand_r, wrist
        s.pos[prefix + "HandTip"] = add(wrist, mul(fingers, HAND + 0.10))
        s.flags[side + "wrist"] = swing_twist(mm(tr(fore_r), hand_r), (1.0, 0.0, 0.0))
        s.flags[side + "reach_err"] = length(sub(wrist, tgt))

    # Legs.
    for i, (side, prefix) in enumerate((("l", "Left"), ("r", "Right"))):
        f = p[side + "f"]
        ankle_t, foot_r = foot_target(f)
        hip = hip_joint(p, side, s.root)
        ky, kup = p[side + "k"]
        horiz = mv(ry(f[3] + ky), (0.0, 0.0, 1.0))
        pole = add(mul(horiz, math.cos(math.radians(kup))), (0.0, math.sin(math.radians(kup)), 0.0))
        knee, ankle, bend = two_bone(hip, ankle_t, THIGH, SHIN, pole)
        ty = norm(sub(hip, knee))
        # Knee front: opposite the shin fold, or the IK bend side when straight.
        tz = perp(sub(knee, ankle), ty, bend)
        tx = norm(cross(ty, tz))
        thigh_r = cols(tx, ty, tz)
        sy = norm(sub(knee, ankle))
        sz = norm(cross(tx, sy))
        shin_r = cols(tx, sy, sz)
        s.w[prefix + "UpLeg"], s.pos[prefix + "UpLeg"] = thigh_r, hip
        s.w[prefix + "Leg"], s.pos[prefix + "Leg"] = shin_r, knee
        s.w[prefix + "Foot"], s.pos[prefix + "Foot"] = foot_r, ankle
        s.pos[prefix + "Toe"] = add(ankle, mv(foot_r, TOE))
        s.pos[prefix + "Heel"] = add(ankle, mv(foot_r, HEEL))
        s.flags[side + "ankle_err"] = length(sub(ankle, ankle_t))
        s.flags[side + "planted"] = planted(p, side)
        knee_angle = math.degrees(
            math.acos(max(-1.0, min(1.0, dot(norm(sub(hip, knee)), norm(sub(ankle, knee))))))
        )
        s.flags[side + "knee_angle"] = knee_angle
        # A planted, bent knee must track over the toes (never collapse behind them).
        toe_h = norm((col(foot_r, 2)[0], 0.0, col(foot_r, 2)[2]))
        bend_h = (bend[0], 0.0, bend[2])
        if planted(p, side) and knee_angle < 150.0 and length(bend_h) > 0.3:
            s.flags[side + "knee_toe"] = math.degrees(
                math.acos(max(-1.0, min(1.0, dot(norm(bend_h), toe_h))))
            )
        else:
            s.flags[side + "knee_toe"] = 0.0
        # The patella faces forward and/or up relative to the pelvis, never back-and-down.
        s.flags[side + "knee_front"] = max(dot(tz, col(rp, 2)), dot(tz, col(rp, 1)))
        s.flags[side + "thigh_twist"] = swing_twist(mm(tr(rp), thigh_r), (0.0, 1.0, 0.0))[1]
        sw, tw = swing_twist(mm(tr(shin_r), foot_r), (0.0, 1.0, 0.0))
        s.flags[side + "ankle_twist"] = tw
        s.flags[side + "ankle_bend"] = sw
    return s


# ---------------------------------------------------------------------------
# Timeline interpolation
# ---------------------------------------------------------------------------


def build_keys(keys):
    """Expand partial key dicts into full poses (inheriting the previous key)."""
    full = []
    cur = {k: tuple(v) for k, v in FIELDS.items()}
    for t, over in keys:
        cur = dict(cur)
        for k, v in over.items():
            if k not in FIELDS:
                raise KeyError(f"unknown pose field {k!r}")
            if len(v) != len(FIELDS[k]):
                raise ValueError(f"field {k!r} expects {len(FIELDS[k])} values")
            cur[k] = tuple(float(x) for x in v)
        cur["h"] = (key_height(cur),)
        full.append((t, cur))
    for a, b in zip(full, full[1:]):
        if b[0] <= a[0]:
            raise ValueError(f"key times must increase ({a[0]} -> {b[0]})")
    return full


def sample(full, t, smooth):
    """Cubic Hermite between keys; tangents = `smooth` x Catmull-Rom (0 = eased holds)."""
    if t <= full[0][0]:
        return dict(full[0][1])
    if t >= full[-1][0]:
        return dict(full[-1][1])
    i = max(j for j in range(len(full) - 1) if full[j][0] <= t)
    t0, p0 = full[i]
    t1, p1 = full[i + 1]
    dt = t1 - t0
    u = (t - t0) / dt
    h00 = 2 * u**3 - 3 * u**2 + 1
    h10 = u**3 - 2 * u**2 + u
    h01 = -2 * u**3 + 3 * u**2
    h11 = u**3 - u**2
    tp, pp = full[i - 1] if i > 0 else (t0, p0)
    tn, pn = full[i + 2] if i + 2 < len(full) else (t1, p1)
    out = {}
    for k in p0:
        a, b = p0[k], p1[k]
        va, vb, vn = pp[k], p1[k], pn[k]
        res = []
        for j in range(len(a)):
            m0 = (b[j] - va[j]) / max(t1 - tp, 1e-6) * dt * smooth
            m1 = (vn[j] - a[j]) / max(tn - t0, 1e-6) * dt * smooth
            # Never overshoot across holds: flatten tangents at local extrema.
            if (a[j] - va[j]) * (b[j] - a[j]) <= 0:
                m0 = 0.0
            if (b[j] - a[j]) * (vn[j] - b[j]) <= 0:
                m1 = 0.0
            res.append(h00 * a[j] + h10 * m0 + h01 * b[j] + h11 * m1)
        out[k] = tuple(res)
    # Lifted feet never dip under the floor between keys.
    for side in "lr":
        f = list(out[side + "f"])
        f[2] = max(0.0, f[2])
        out[side + "f"] = tuple(f)
    contact_transition(p0, p1, u, out)
    planted_transition(p0, p1, u, out)
    return out


def contact_transition(p0, p1, u, out):
    """Touchdown/lift-off: the foot travels while airborne and only moves vertically
    near the floor, so it never brushes along it."""
    for side in "lr":
        a, b = p0[side + "f"], p1[side + "f"]
        down = a[2] > 1e-3 and b[2] <= 1e-3
        up = a[2] <= 1e-3 and b[2] > 1e-3
        if not (down or up):
            continue
        h = ease(min(1.0, u / 0.8)) if down else ease(max(0.0, (u - 0.2) / 0.8))
        f = [a[j] + (b[j] - a[j]) * h for j in range(5)]
        f[2] = a[2] + (b[2] - a[2]) * ease(u)
        out[side + "f"] = tuple(f)


def foot_pivot(f, toe):
    """Horizontal floor position of a foot's heel (or ball, when `toe`) contact."""
    off = mv(ry(f[3]), TOE if toe else HEEL)
    return (f[0] + off[0], f[1] + off[2])


def ease(u):
    return u * u * (3.0 - 2.0 * u)


def planted_transition(p0, p1, u, out):
    """Between two planted keys a foot never slides: it pivots on its heel/ball contact,
    or, when that contact has to move, lifts into a step (one foot at a time)."""
    feet = {}
    for side in "lr":
        a, b = p0[side + "f"], p1[side + "f"]
        if a[2] > 1e-3 or b[2] > 1e-3:
            continue
        toe = min(a[4], b[4]) < 0.0 and max(a[4], b[4]) <= 0.0
        pa, pb = foot_pivot(a, toe), foot_pivot(b, toe)
        feet[side] = (a, b, toe, pa, pb, math.hypot(pb[0] - pa[0], pb[1] - pa[1]))
    # The foot travelling farther steps first, before the body settles into the new stance.
    moving = sorted((s for s, f in feet.items() if f[5] > STEP_MIN), key=lambda s: -feet[s][5])
    for side, (a, b, toe, pa, pb, d) in feet.items():
        v = u
        if side in moving:
            lo, hi = (0.0, 1.0) if len(moving) == 1 else ((0.0, 0.5) if moving[0] == side else (0.5, 1.0))
            v = min(1.0, max(0.0, (u - lo) / (hi - lo)))
        e = ease(v)
        yaw = a[3] + (b[3] - a[3]) * e
        # A stepping foot peels its heel (or toes) off first and settles last.
        pe = ease(min(1.0, 2.0 * v)) if side in moving and b[4] < a[4] else e
        pitch = a[4] + (b[4] - a[4]) * pe
        off = mv(ry(yaw), TOE if toe else HEEL)
        x = pa[0] + (pb[0] - pa[0]) * e - off[0]
        z = pa[1] + (pb[1] - pa[1]) * e - off[2]
        lift = min(STEP_MAX, 0.02 + 0.2 * d) * math.sin(math.pi * v) if side in moving else 0.0
        out[side + "f"] = (x, z, lift, yaw, pitch)


# ---------------------------------------------------------------------------
# BVH output
# ---------------------------------------------------------------------------

ORDER = [
    "Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand",
    "LeftUpLeg", "LeftLeg", "LeftFoot", "RightUpLeg", "RightLeg", "RightFoot",
]
PARENT = {
    "Spine": "Hips", "Spine1": "Spine", "Spine2": "Spine1", "Neck": "Spine2", "Head": "Neck",
    "LeftShoulder": "Spine2", "LeftArm": "LeftShoulder", "LeftForeArm": "LeftArm",
    "LeftHand": "LeftForeArm", "RightShoulder": "Spine2", "RightArm": "RightShoulder",
    "RightForeArm": "RightArm", "RightHand": "RightForeArm", "LeftUpLeg": "Hips",
    "LeftLeg": "LeftUpLeg", "LeftFoot": "LeftLeg", "RightUpLeg": "Hips", "RightLeg": "RightUpLeg",
    "RightFoot": "RightLeg",
}

HIERARCHY = """HIERARCHY
ROOT Hips
{
  OFFSET 0.000 0.980 0.000
  CHANNELS 6 Xposition Yposition Zposition Yrotation Xrotation Zrotation
  JOINT Spine
  {
    OFFSET 0.000 0.120 0.000
    CHANNELS 3 Yrotation Xrotation Zrotation
    JOINT Spine1
    {
      OFFSET 0.000 0.150 0.000
      CHANNELS 3 Yrotation Xrotation Zrotation
      JOINT Spine2
      {
        OFFSET 0.000 0.160 0.000
        CHANNELS 3 Yrotation Xrotation Zrotation
        JOINT Neck
        {
          OFFSET 0.000 0.150 0.000
          CHANNELS 3 Yrotation Xrotation Zrotation
          JOINT Head
          {
            OFFSET 0.000 0.110 0.000
            CHANNELS 3 Yrotation Xrotation Zrotation
            End Site
            {
              OFFSET 0.000 0.180 0.000
            }
          }
        }
{arms}
      }
    }
  }
{legs}
}
"""

ARM_TMPL = """        JOINT {P}Shoulder
        {{
          OFFSET {s}0.060 0.100 0.000
          CHANNELS 3 Yrotation Xrotation Zrotation
          JOINT {P}Arm
          {{
            OFFSET {s}0.120 0.000 0.000
            CHANNELS 3 Yrotation Xrotation Zrotation
            JOINT {P}ForeArm
            {{
              OFFSET {s}0.280 0.000 0.000
              CHANNELS 3 Yrotation Xrotation Zrotation
              JOINT {P}Hand
              {{
                OFFSET {s}0.250 0.000 0.000
                CHANNELS 3 Yrotation Xrotation Zrotation
                End Site
                {{
                  OFFSET {s}0.100 0.000 0.000
                }}
              }}
            }}
          }}
        }}"""

LEG_TMPL = """  JOINT {P}UpLeg
  {{
    OFFSET {s}0.100 -0.040 0.000
    CHANNELS 3 Yrotation Xrotation Zrotation
    JOINT {P}Leg
    {{
      OFFSET 0.000 -0.440 0.000
      CHANNELS 3 Yrotation Xrotation Zrotation
      JOINT {P}Foot
      {{
        OFFSET 0.000 -0.430 0.000
        CHANNELS 3 Yrotation Xrotation Zrotation
        End Site
        {{
          OFFSET 0.000 -0.070 0.140
        }}
      }}
    }}
  }}"""


def hierarchy():
    arms = "\n".join(ARM_TMPL.format(P=p, s=s) for p, s in (("Left", ""), ("Right", "-")))
    legs = "\n".join(LEG_TMPL.format(P=p, s=s) for p, s in (("Left", ""), ("Right", "-")))
    return HIERARCHY.replace("{arms}", arms).replace("{legs}", legs)


def unwrap(prev, cur):
    if prev is None:
        return cur
    return tuple(c + 360.0 * round((p - c) / 360.0) for p, c in zip(prev, cur))


def frame_row(s, prev_eul):
    vals = [s.root[0], s.root[1], s.root[2]]
    for name in ORDER:
        local = s.w[name] if name == "Hips" else mm(tr(s.w[PARENT[name]]), s.w[name])
        e = unwrap(prev_eul.get(name), to_eul(local))
        prev_eul[name] = e
        vals.extend(e)
    pos = ["%.4f" % v for v in vals[:3]]
    rot = ["%.3f" % (0.0 if abs(v) < 5e-4 else v) for v in vals[3:]]
    return " ".join(pos + rot)


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------


def seg_dist(p, a, b):
    ab = sub(b, a)
    t = max(0.0, min(1.0, dot(sub(p, a), ab) / max(dot(ab, ab), 1e-9)))
    return length(sub(p, add(a, mul(ab, t))))


# Floor slides that are part of the choreography (seconds); planted contacts never slide elsewhere.
SLIDES = {}


def validate(name, frames):
    stats = {
        "planted_sole_err_mm": 0.0,
        "min_sole_mm": 1e9,
        "max_ankle_err_mm": 0.0,
        "min_knee_angle": 180.0,
        "max_knee_vs_toe": 0.0,
        "min_knee_front": 1.0,
        "max_thigh_twist": 0.0,
        "max_ankle_twist": 0.0,
        "max_ankle_bend": 0.0,
        "max_wrist_bend": 0.0,
        "max_forearm_roll": 0.0,
        "min_knee_gap": 1e9,
        "min_ankle_gap": 1e9,
        "min_hand_torso": 1e9,
        "min_elbow_torso": 1e9,
        "min_root_y": 1e9,
        "max_root_y": -1e9,
        "max_slide_mm": 0.0,
    }
    worst = {}

    def track(key, val, fn, frame):
        if (fn is max and val > stats[key]) or (fn is min and val < stats[key]):
            stats[key] = val
            worst[key] = frame

    for fi, s in enumerate(frames):
        for side, prefix in (("l", "Left"), ("r", "Right")):
            sole = min(s.pos[prefix + "Toe"][1], s.pos[prefix + "Heel"][1])
            track("min_sole_mm", sole * 1000, min, fi)
            if s.flags[side + "planted"]:
                track("planted_sole_err_mm", abs(sole) * 1000, max, fi)
                track("max_ankle_err_mm", s.flags[side + "ankle_err"] * 1000, max, fi)
            track("min_knee_angle", s.flags[side + "knee_angle"], min, fi)
            track("max_knee_vs_toe", s.flags[side + "knee_toe"], max, fi)
            track("min_knee_front", s.flags[side + "knee_front"], min, fi)
            track("max_thigh_twist", abs(s.flags[side + "thigh_twist"]), max, fi)
            track("max_ankle_twist", abs(s.flags[side + "ankle_twist"]), max, fi)
            track("max_ankle_bend", s.flags[side + "ankle_bend"], max, fi)
            track("max_wrist_bend", s.flags[side + "wrist"][0], max, fi)
            track("max_forearm_roll", abs(s.flags[side + "wrist"][1]), max, fi)
            torso_a, torso_b = s.pos["Hips"], s.pos["Neck"]
            for j in ("Hand", "HandTip"):
                track("min_hand_torso", seg_dist(s.pos[prefix + j], torso_a, torso_b), min, fi)
            track("min_elbow_torso", seg_dist(s.pos[prefix + "ForeArm"], torso_a, torso_b), min, fi)
        track("min_knee_gap", length(sub(s.pos["LeftLeg"], s.pos["RightLeg"])), min, fi)
        track("min_ankle_gap", length(sub(s.pos["LeftFoot"], s.pos["RightFoot"])), min, fi)
        track("min_root_y", s.root[1], min, fi)
        track("max_root_y", s.root[1], max, fi)
        if fi:
            prev = frames[fi - 1]
            for prefix in ("Left", "Right"):
                moves = [
                    math.hypot(s.pos[prefix + j][0] - prev.pos[prefix + j][0], s.pos[prefix + j][2] - prev.pos[prefix + j][2])
                    for j in ("Toe", "Heel")
                    if s.pos[prefix + j][1] < 0.003 and prev.pos[prefix + j][1] < 0.003
                ]
                if moves:
                    t = fi / FPS
                    deliberate = any(a <= t <= b for a, b in SLIDES.get(name, ()))
                    track("max_slide_mm", 0.0 if deliberate else min(moves) * 1000, max, fi)

    limits = {
        "planted_sole_err_mm": ("<=", 1.0),
        "min_sole_mm": (">=", -1.0),
        "max_ankle_err_mm": ("<=", 1.0),
        "min_knee_angle": (">=", 30.0),
        "max_knee_vs_toe": ("<=", 30.0),
        "min_knee_front": (">=", -0.2),
        "max_ankle_twist": ("<=", 35.0),
        "max_ankle_bend": ("<=", 75.0),
        "max_wrist_bend": ("<=", 85.0),
        "max_forearm_roll": ("<=", 110.0),
        "min_knee_gap": (">=", 0.14),
        "min_ankle_gap": (">=", 0.10),
        "min_hand_torso": (">=", 0.09),
        "min_elbow_torso": (">=", 0.12),
        "max_slide_mm": ("<=", 1.0),
    }
    ok = True
    print(f"[{name}] {len(frames)} frames @ {FPS} fps ({(len(frames) - 1) / FPS:.2f} s)")
    for k, v in stats.items():
        lim = limits.get(k)
        bad = False
        if lim:
            bad = v > lim[1] if lim[0] == "<=" else v < lim[1]
        ok &= not bad
        lim_s = f" (limit {lim[0]} {lim[1]})" if lim else ""
        at = worst.get(k)
        at_s = f" @ frame {at} (t={at / FPS:.2f}s)" if at is not None else ""
        print(f"  {'FAIL' if bad else 'ok  '} {k:24s} {v:9.3f}{lim_s}{at_s}")
    return ok


# ---------------------------------------------------------------------------
# Choreography
# ---------------------------------------------------------------------------

DUR = 7.2


def v3(x, y, z):
    return (float(x), float(y), float(z))


def arms_hanging():
    return {
        "lh": v3(0.03, -0.52, 0.03), "rh": v3(-0.03, -0.52, 0.03),
        "le": v3(0, 0, 1), "re": v3(0, 0, 1),
        "lfi": v3(0, -1, 0.05), "rfi": v3(0, -1, 0.05),
        "lpa": v3(-1, 0, 0), "rpa": v3(1, 0, 0),
        "lhb": (0.0,), "rhb": (0.0,),
    }


def anjali(height=0.0, fwd=0.0):
    """Palms joined in front of the chest (fingers up)."""
    return {
        "lh": v3(-0.145, -0.22 + height, 0.21 + fwd), "rh": v3(0.145, -0.22 + height, 0.21 + fwd),
        "le": v3(-1, 0.45, 0.25), "re": v3(1, 0.45, 0.25),
        "lfi": v3(0, 1, 0.12), "rfi": v3(0, 1, 0.12),
        "lpa": v3(-1, 0, 0), "rpa": v3(1, 0, 0),
        "lhb": (0.0,), "rhb": (0.0,),
    }


def samapada(flex=5.0, toe_out=8.0):
    return {
        "lf": (0.07, 0.0, 0.0, toe_out, 0.0), "rf": (-0.07, 0.0, 0.0, -toe_out, 0.0),
        "lk": (0.0, 0.0), "rk": (0.0, 0.0), "flex": (flex, flex),
        "root": (0.0, 0.0), "pel": v3(0, 0, 0),
        "sp1": v3(0, 0, 0), "sp2": v3(0, 0, 0), "sp3": v3(0, 0, 0),
        "nk": v3(0, 0, 0), "hd": v3(0, 0, 0),
    }


# --- Bharatanatyam ----------------------------------------------------------

def araimandi(flex=84.0, turn_out=64.0):
    """Half-seated diamond stance: heels together, toes and knees turned out."""
    return {
        "lf": (0.075, 0.0, 0.0, turn_out, 0.0), "rf": (-0.075, 0.0, 0.0, -turn_out, 0.0),
        "lk": (4.0, 0.0), "rk": (-4.0, 0.0), "flex": (flex, flex),
        "root": (0.0, -0.035), "pel": v3(0, 9, 0),
        "sp1": v3(0, -4, 0), "sp2": v3(0, -3, 0), "sp3": v3(0, -2, 0),
        "nk": v3(0, -2, 0), "hd": v3(0, 2, 0),
    }


def natyarambhe():
    """Arms stretched to the sides at shoulder height, elbows lifted, Pataka hands."""
    return {
        "lh": v3(0.515, 0.0, 0.07), "rh": v3(-0.515, 0.0, 0.07),
        "le": v3(0, -0.25, 1), "re": v3(0, -0.25, 1),
        "lfi": v3(0.12, 1, 0.08), "rfi": v3(-0.12, 1, 0.08),
        "lpa": v3(1, 0, 0.15), "rpa": v3(-1, 0, 0.15),
        "lhb": (0.0,), "rhb": (0.0,),
        "lc": v3(0, 0, 0), "rc": v3(0, 0, 0),
    }


def natta_right():
    """Right heel-stretch to the side with a diagonal arm line and Tribhanga accents."""
    return {
        "rf": (-0.685, 0.2, 0.0, -58.0, 32.0), "rk": (0.0, 0.0), "flex": (86.0, 6.0),
        "lf": (0.075, 0.0, 0.0, 64.0, 0.0), "lk": (4.0, 0.0),
        "root": (0.025, -0.02), "pel": v3(-10, 8, 4),
        "sp1": v3(2, -4, -4), "sp2": v3(3, -3, -5), "sp3": v3(2, -2, -3),
        "nk": v3(-8, 0, 4), "hd": v3(-22, 8, 9),
        "rh": v3(-0.40, -0.30, 0.16), "re": v3(0, 0.3, 1),
        "rfi": v3(-0.75, -0.25, 0.25), "rpa": v3(0, -0.3, 1),
        "lh": v3(0.37, 0.33, 0.06), "le": v3(0, -0.3, 1),
        "lfi": v3(0.55, 0.85, 0.1), "lpa": v3(0.6, -0.35, 0.6),
    }


def mandi():
    """Low Muzhumandi knee drop on the balls of the feet, knees wide."""
    return {
        "lf": (0.17, 0.02, 0.0, 62.0, -40.0), "rf": (-0.17, 0.02, 0.0, -62.0, -40.0),
        "lk": (6.0, 0.0), "rk": (-6.0, 0.0), "flex": (138.0, 138.0),
        "root": (0.0, -0.06), "pel": v3(0, 14, 0),
        "sp1": v3(0, -6, 0), "sp2": v3(0, -4, 0), "sp3": v3(0, -3, 0),
        "nk": v3(0, -2, 0), "hd": v3(0, 4, 0),
        "lh": v3(0.5, 0.06, 0.12), "rh": v3(-0.5, 0.06, 0.12),
    }


def teermanam_final():
    """Sculptural finish: right heel forward, raised Alapadma arm, crossing Pataka arm."""
    return {
        "lf": (0.075, 0.0, 0.0, 62.0, 0.0), "lk": (4.0, 0.0),
        "rf": (-0.17, 0.33, 0.0, -24.0, 28.0), "rk": (0.0, 5.0), "flex": (82.0, 10.0),
        "root": (0.03, 0.0), "pel": v3(-14, 8, 5),
        "sp1": v3(3, -4, -4), "sp2": v3(4, -4, -6), "sp3": v3(3, -4, -4),
        "nk": v3(-6, -6, 4), "hd": v3(-18, -14, 10),
        "rh": v3(-0.22, 0.47, 0.1), "re": v3(0.3, 0.1, 1),
        "rfi": v3(-0.15, 1, 0.25), "rpa": v3(0.1, 0.25, 1),
        "lh": v3(-0.26, -0.2, 0.4), "le": v3(-1, 0.1, 0.25),
        "lfi": v3(-1, 0.05, 0.2), "lpa": v3(0, -1, 0.35),
    }


def stamp_keys(t_strike, side, base, lift=0.085, lead=0.11, period_hold=True):
    """A Tatta Adavu stamp: lift the flat foot, then strike it down."""
    f = base[side + "f"]
    other = "r" if side == "l" else "l"
    sgn = 1.0 if other == "l" else -1.0
    lifted = {
        side + "f": (f[0], f[1], lift, f[3], 0.0),
        "root": (base["root"][0] + 0.018 * sgn, base["root"][1]),
        "pel": (base["pel"][0], base["pel"][1], -2.2 * sgn),
        "hd": (base["hd"][0] - 3 * sgn, base["hd"][1], base["hd"][2]),
    }
    down = {
        side + "f": f,
        "root": base["root"],
        "pel": base["pel"],
        "hd": base["hd"],
    }
    return [(t_strike - lead, lifted), (t_strike, down)]


def bharatanatyam():
    base = merge(araimandi(), natyarambhe())
    keys = [
        (0.0, merge(samapada(4.0), anjali())),
        (0.40, merge(samapada(14.0), anjali(0.04, 0.02), {
            "pel": v3(0, 14, 0), "sp1": v3(0, 8, 0), "sp2": v3(0, 6, 0),
            "sp3": v3(0, 4, 0), "nk": v3(0, 10, 0), "hd": v3(0, 8, 0)})),
        (0.50, {"pel": v3(0, 15, 0)}),
        (0.82, merge(samapada(6.0), anjali())),
        (0.97, {"lh": v3(0.2, -0.12, 0.36), "rh": v3(-0.2, -0.12, 0.36),
                "le": v3(-0.4, 0.2, 1), "re": v3(0.4, 0.2, 1),
                "lfi": v3(0.25, 0.6, 0.75), "rfi": v3(-0.25, 0.6, 0.75),
                "lpa": v3(0.3, -0.9, 0.1), "rpa": v3(-0.3, -0.9, 0.1)}),
        (1.10, base),
        (1.30, {"root": (0.0, -0.035)}),
    ]
    for i, t in enumerate((1.50, 1.78, 2.06, 2.34, 2.62, 2.90)):
        keys += stamp_keys(t, "r" if i % 2 == 0 else "l", base)
    right = merge(base, natta_right())
    left = merge(base, mirror(natta_right()))
    keys += [
        (3.30, right), (3.70, {"hd": v3(-24, 9, 10)}),
        (3.95, base),
        (4.20, left), (4.55, {"hd": v3(24, 9, -10)}),
        (4.80, base),
        (5.05, merge(base, mandi())), (5.35, {"hd": v3(0, 2, 0)}),
        (5.65, base),
    ]
    for i, t in enumerate((5.86, 6.06, 6.26)):
        keys += stamp_keys(t, "r" if i % 2 == 0 else "l", base, lift=0.07, lead=0.08)
    final = merge(base, teermanam_final())
    keys += [(6.42, {"lfi": v3(0.2, 0.4, 1), "lpa": v3(0, -1, 0.4), "le": v3(-0.6, 0, 0.8)}), (6.58, final), (7.2, {"hd": v3(-18, -15, 10)})]
    return keys, 0.0


# --- Kalaripayattu ----------------------------------------------------------

def fists(side_guard=False):
    return {
        "lfi": v3(0.1, 0.2, 1), "rfi": v3(-0.1, 0.2, 1),
        "lpa": v3(-0.6, -0.8, 0), "rpa": v3(0.6, -0.8, 0),
    }


def vandanam_bow():
    """Salutation: bow forward, right hand touching the earth, left at the chest."""
    return {
        "lf": (0.07, 0.0, 0.0, 10.0, 0.0), "rf": (-0.07, 0.0, 0.0, -10.0, 0.0),
        "flex": (52.0, 52.0), "root": (0.0, -0.1),
        "pel": v3(0, 38, 0), "sp1": v3(0, 14, 0), "sp2": v3(0, 10, 0), "sp3": v3(0, 6, 0),
        "nk": v3(0, -8, 0), "hd": v3(0, -6, 0),
        "rh": v3(0.03, -0.43, 0.27), "re": v3(0, 0, 1),
        "rfi": v3(0, -0.6, 0.8), "rpa": v3(0, -0.8, -0.6),
        "lh": v3(-0.15, -0.24, 0.2), "le": v3(-1, 0.45, 0.25),
        "lfi": v3(0, 1, 0.12), "lpa": v3(-1, 0, 0),
    }


def gaja_low():
    """Gaja Vadivu: deep forward stance, torso pitched, joined arms hanging like a trunk."""
    return {
        "lf": (0.15, 0.36, 0.0, 8.0, 0.0), "rf": (-0.16, -0.32, 0.0, -28.0, 0.0),
        "lk": (0.0, 0.0), "rk": (0.0, 0.0), "flex": (84.0, 30.0),
        "root": (0.0, 0.02), "pel": v3(-8, 40, 0),
        "sp1": v3(3, 12, 0), "sp2": v3(3, 8, 0), "sp3": v3(2, 3, 0),
        "nk": v3(0, -24, 0), "hd": v3(0, -20, 0),
        "lh": v3(-0.15, -0.42, 0.38), "rh": v3(0.15, -0.42, 0.38),
        "le": v3(-0.6, 0.2, 0.8), "re": v3(0.6, 0.2, 0.8),
        "lfi": v3(-0.2, -0.9, 0.4), "rfi": v3(0.2, -0.9, 0.4),
        "lpa": v3(-1, 0, 0), "rpa": v3(1, 0, 0),
        "lhb": (0.0,), "rhb": (0.0,),
    }


def gaja_raised():
    return {
        "pel": v3(-8, 6, 0), "sp1": v3(3, -4, 0), "sp2": v3(3, -6, 0), "sp3": v3(2, -4, 0),
        "nk": v3(0, -6, 0), "hd": v3(0, -10, 0), "flex": (70.0, 30.0),
        "lh": v3(-0.14, 0.47, 0.13), "rh": v3(0.14, 0.47, 0.13),
        "le": v3(-0.3, 0.1, -1), "re": v3(0.3, 0.1, -1),
        "lfi": v3(-0.1, 1, 0.25), "rfi": v3(0.1, 1, 0.25),
        "lpa": v3(-1, 0, 0.1), "rpa": v3(1, 0, 0.1),
    }


def trunk_forward(dy):
    """Arc waypoint for the trunk swing: joined arms extended forward at shoulder height."""
    return {
        "pel": v3(-8, 18, 0), "sp1": v3(3, 3, 0), "sp2": v3(3, 0, 0), "sp3": v3(2, -1, 0),
        "nk": v3(0, -12, 0), "hd": v3(0, -10, 0),
        "lh": v3(-0.14, dy, 0.5), "rh": v3(0.14, dy, 0.5),
        "le": v3(-0.4, 0.9, 0.1), "re": v3(0.4, 0.9, 0.1),
        "lfi": v3(-0.15, 0.1, 1), "rfi": v3(0.15, 0.1, 1),
        "lpa": v3(-1, 0, 0.1), "rpa": v3(1, 0, 0.1),
    }


def simha(depth=0.0):
    """Simha Vadivu: lion lunge, long rear leg, claw guard forward."""
    return {
        "lf": (0.16, 0.56 + depth, 0.0, 6.0, 0.0), "rf": (-0.19, -0.75, 0.0, -20.0, -32.0),
        "lk": (0.0, 0.0), "rk": (0.0, -60.0), "flex": (88.0 + depth * 60, 4.0),
        "root": (0.03, 0.1 + depth * 0.6), "pel": v3(-16, 14, 0),
        "sp1": v3(6, -2, 0), "sp2": v3(6, -2, 0), "sp3": v3(4, -1, 0),
        "nk": v3(0, -4, 0), "hd": v3(0, -4, 0),
        "lh": v3(0.03, 0.06, 0.5), "le": v3(0, 0.6, 0.6),
        "lfi": v3(0.05, 0.85, 0.5), "lpa": v3(0, -0.5, 0.85),
        "rh": v3(0.12, -0.18, 0.36), "re": v3(0.3, 0.6, 0.6),
        "rfi": v3(-0.05, 0.85, 0.5), "rpa": v3(0, -0.5, 0.85),
        "lhb": (0.0,), "rhb": (0.0,),
    }


def simha_pounce():
    p = simha(0.06)
    p.update({
        "rf": (-0.19, -0.75, 0.0, -20.0, -36.0),
        "pel": v3(-12, 20, 0), "sp1": v3(4, 0, 0), "sp2": v3(4, 0, 0), "sp3": v3(3, -2, 0),
        "nk": v3(0, -10, 0), "hd": v3(0, -8, 0),
        "lh": v3(0.0, 0.1, 0.52), "rh": v3(-0.02, 0.0, 0.5),
        "re": v3(0.2, 0.6, 0.6),
        "rfi": v3(-0.05, 0.85, 0.5), "rpa": v3(0, -0.5, 0.85),
    })
    return p


KICK_ROOT = (0.1, 0.5)


def kick_leg(phi, amount, reach=THIGH + SHIN + 0.02, min_lift=0.035):
    """Right foot target for a leg swung `phi` degrees forward of vertical.

    The ankle is placed `reach` from the actual right hip of `kick_body(amount)`, so a
    reach past full leg length keeps the knee locked straight.
    """
    body = kick_body(amount)
    root = (KICK_ROOT[0], height_for(body, "l", leg_dist(body["flex"][0])), KICK_ROOT[1])
    hip = hip_joint(body, "r", root)
    r = math.radians(phi)
    ankle = (hip[0] - 0.02, hip[1] - reach * math.cos(r), hip[2] + reach * math.sin(r))
    yaw, pitch = -4.0, max(-20.0, 0.88 * phi)
    pivot = HEEL if pitch >= 0 else TOE
    ref = add(sub(ankle, mv(ry(yaw), pivot)), mv(mm(ry(yaw), rx(-pitch)), pivot))
    lift = max(min_lift, ref[1] - FOOT_H)
    return {"rf": (ref[0], ref[2], lift, yaw, pitch), "rk": (0.0, min(90.0, max(0.0, phi)))}


def kick_body(amount):
    """Support-side posture blended toward the Kaal Eduppu peak by `amount` (0..1)."""
    a = amount
    return {
        "lf": (0.16, 0.56, 0.0, 18.0, 0.0), "lk": (0.0, 0.0), "flex": (22.0 - 14.0 * a, 0.0),
        "root": KICK_ROOT, "pel": v3(-6 + 2 * a, 4 - 15 * a, 0),
        "sp1": v3(0, 2 + 8 * a, 0), "sp2": v3(0, 2 + 8 * a, 0), "sp3": v3(0, 5 * a, 0),
        "nk": v3(0, -4, 0), "hd": v3(0, -10 * a, 0),
        "lhw": v3(0.04, 1.24, 0.9), "lhb": (a,), "le": v3(-0.4, 0.4, 1),
        "lfi": v3(-0.2, 0.3, 1), "lpa": v3(-0.7, -0.6, 0.0),
        "rh": v3(-0.30 * a, -0.42 + 0.1 * a, 0.15 - 0.4 * a), "rhb": (0.0,), "re": v3(0, 0, 1),
        "rfi": v3(-0.3, -0.7, 0.2 - 0.7 * a), "rpa": v3(0.6, 0, -0.3),
    }


def kick_keys():
    """Kaal Eduppu: straight right leg swung high with the left hand reaching for it."""
    return [
        (3.20, merge(kick_body(0.15), kick_leg(-28.0, 0.15, reach=0.86))),
        (3.32, merge(kick_body(0.4), kick_leg(4.0, 0.4, reach=0.84))),
        (3.42, merge(kick_body(0.75), kick_leg(68.0, 0.75))),
        (3.47, merge(kick_body(0.9), kick_leg(98.0, 0.9))),
        (3.52, merge(kick_body(1.0), kick_leg(124.0, 1.0))),
        (3.70, merge(kick_body(1.0), kick_leg(127.0, 1.0))),
        (3.76, merge(kick_body(0.85), kick_leg(96.0, 0.85))),
        (3.82, merge(kick_body(0.6), kick_leg(64.0, 0.6))),
        (3.92, merge(kick_body(0.25), kick_leg(12.0, 0.25, reach=0.84))),
    ]


def kick_land():
    return {
        "lf": (0.16, 0.56, 0.0, 18.0, 0.0), "rf": (-0.18, 0.5, 0.0, -20.0, 0.0),
        "lk": (0.0, 0.0), "rk": (0.0, 0.0), "flex": (40.0, 40.0),
        "root": (0.0, 0.5), "pel": v3(0, 12, 0),
        "sp1": v3(0, 2, 0), "sp2": v3(0, 2, 0), "sp3": v3(0, 0, 0),
        "nk": v3(0, 0, 0), "hd": v3(0, -4, 0),
        "lh": v3(-0.08, -0.16, 0.4), "lhb": (0.0,), "le": v3(0, 0.6, 0.6),
        "rh": v3(0.1, -0.2, 0.35), "re": v3(0.3, 0.6, 0.6),
        "lfi": v3(0.05, 0.85, 0.5), "lpa": v3(0, -0.5, 0.85),
        "rfi": v3(-0.05, 0.85, 0.5), "rpa": v3(0, -0.5, 0.85),
    }


def marjara():
    """Marjara/Sarpa evasive crouch: deep on the right leg, left leg stretched low to the side."""
    return {
        "rf": (-0.2, 0.48, 0.0, -38.0, -14.0), "rk": (-4.0, 0.0), "flex": (5.0, 124.0),
        "lf": (0.62, 0.62, 0.0, 52.0, 28.0), "lk": (0.0, 0.0),
        "root": (-0.02, 0.38), "pel": v3(16, 30, -6),
        "sp1": v3(4, 10, 2), "sp2": v3(4, 8, 2), "sp3": v3(2, 4, 0),
        "nk": v3(4, -20, 0), "hd": v3(8, -18, 0),
        "lh": v3(0.1, 0.1, 0.48), "le": v3(0, 0.6, 0.6),
        "lfi": v3(0.05, 0.85, 0.5), "lpa": v3(0, -0.5, 0.85),
        "rh": v3(0.14, -0.12, 0.32), "re": v3(0.3, 0.6, 0.6),
        "rfi": v3(-0.05, 0.85, 0.5), "rpa": v3(0, -0.5, 0.85),
        "lhb": (0.0,), "rhb": (0.0,),
    }


def sweep():
    return {
        "lf": (0.42, 0.98, 0.0, 22.0, 50.0), "pel": v3(4, 26, -2),
        "root": (-0.04, 0.44), "hd": v3(0, -14, 0),
    }


def spin_keys(t0, t1, steps=8):
    """Rising 360-degree turn pivoting on the right ball, left foot circling."""
    keys = []
    pivot = foot_pivot(marjara()["rf"], True)  # ball of the right foot stays put
    for i in range(1, steps + 1):
        u = i / steps
        yaw = -360.0 * u
        flex = 70.0 - 48.0 * u
        rad = math.radians(yaw)
        # Pelvis sits a little to the left of the pivot foot, along the facing frame.
        rx_, rz_ = 0.1 * math.cos(rad), -0.1 * math.sin(rad)
        lx, lz = 0.32 * math.cos(rad) + 0.04 * math.sin(rad), -0.32 * math.sin(rad) + 0.04 * math.cos(rad)
        lift = 0.0 if i == steps else 0.07 + 0.05 * math.sin(math.pi * u)
        arm_open = 0.5 * math.sin(math.pi * u)
        keys.append((t0 + (t1 - t0) * u, {
            "rf": (pivot[0] - math.sin(math.radians(yaw - 16.0)) * TOE[2],
                   pivot[1] - math.cos(math.radians(yaw - 16.0)) * TOE[2],
                   0.0, yaw - 16.0, -12.0 if i < steps else 0.0),
            "lf": (pivot[0] + lx, pivot[1] + lz, lift, yaw + 18.0, 0.0),
            "rk": (0.0, 0.0), "lk": (0.0, 20.0 if i < steps else 0.0),
            "flex": (flex, flex),
            "root": (pivot[0] + rx_, pivot[1] + rz_),
            "pel": (yaw, 10.0 - 8.0 * u, 0.0),
            "sp1": v3(0, 2, 0), "sp2": v3(0, 0, 0), "sp3": v3(0, 0, 0),
            "nk": v3(0, -2, 0), "hd": (-14.0 * math.sin(math.pi * u), -4.0, 0.0),
            "lh": v3(0.2 + 0.28 * arm_open, -0.1, 0.38 - 0.3 * arm_open),
            "rh": v3(-0.2 - 0.28 * arm_open, -0.1, 0.38 - 0.3 * arm_open),
            "le": v3(0, 0.2, 1), "re": v3(0, 0.2, 1),
            "lfi": v3(0.3, 0.6, 0.8), "rfi": v3(-0.3, 0.6, 0.8),
            "lpa": v3(0.6, 0, 0.6), "rpa": v3(-0.6, 0, 0.6),
        }))
    return keys


def ashwa(turn=-360.0):
    """Ashwa Vadivu: wide grounded horse stance, forward palm strike, fist chambered."""
    p = {
        "lf": (0.20, 0.52, 0.0, 26.0, 0.0), "rf": (-0.52, 0.52, 0.0, -26.0, 0.0),
        "lk": (4.0, 0.0), "rk": (-4.0, 0.0), "flex": (96.0, 96.0),
        "root": (-0.16, 0.48), "pel": v3(0, 8, 0),
        "sp1": v3(0, -3, 0), "sp2": v3(0, -3, 0), "sp3": v3(0, -2, 0),
        "nk": v3(0, -2, 0), "hd": v3(0, 0, 0),
        "lh": v3(0.04, -0.12, 0.52), "le": v3(-0.3, 0.6, 0.6),
        "lfi": v3(0, 1, 0.38), "lpa": v3(0, -0.15, 1),
        "rh": v3(0.07, -0.42, -0.08), "re": v3(0.4, 0.6, 0.6),
        "rfi": v3(0, 0.1, 1), "rpa": v3(0.8, 0, -0.1),
        "lhb": (0.0,), "rhb": (0.0,),
    }
    return turned(p, turn)


def kalaripayattu():
    stand = merge(samapada(4.0), anjali())
    keys = [
        (0.0, stand),
        (0.38, vandanam_bow()),
        (0.50, {"pel": v3(0, 39, 0)}),
        (0.78, merge(samapada(8.0), anjali(0.32, -0.06), {"hd": v3(0, 4, 0)})),
        (1.05, gaja_low()),
        (1.35, {"pel": v3(-8, 42, 0), "flex": (86.0, 32.0)}),
        (1.49, trunk_forward(0.0)),
        (1.62, gaja_raised()),
        (1.72, trunk_forward(-0.1)),
        (1.82, merge(gaja_low(), {"pel": v3(-10, 26, 0)})),
        (2.06, simha()),
        (2.36, {"pel": v3(-16, 15, 0)}),
        (2.66, simha_pounce()),
        (2.96, {"pel": v3(-12, 21, 0)}),
    ]
    keys += kick_keys()
    keys += [
        (4.02, kick_land()),
        (4.26, marjara()),
        (4.46, {"pel": v3(16, 31, -6)}),
        (4.74, sweep()),
    ]
    keys += spin_keys(4.78, 5.48)
    keys += [
        (5.74, ashwa()),
        (6.30, {"lh": v3(0.0, -0.04, 0.53)}),
        (7.2, {"hd": v3(0, -2, 0)}),
    ]
    return keys, 0.55


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def render(name, keys, smooth):
    full = build_keys(keys)
    n = int(round(DUR * FPS)) + 1
    frames = [solve(sample(full, i / FPS, smooth)) for i in range(n)]
    ok = validate(name, frames)
    prev = {}
    rows = [frame_row(s, prev) for s in frames]
    text = hierarchy() + "MOTION\nFrames: %d\nFrame Time: %.6f\n" % (n, 1.0 / FPS)
    text += "\n".join(rows) + "\n"
    return ok, text


def main():
    check = "--check" in sys.argv
    all_ok = True
    for name, fn in (("bharatanatyam", bharatanatyam), ("kalaripayattu", kalaripayattu)):
        keys, smooth = fn()
        ok, text = render(name, keys, smooth)
        all_ok &= ok
        out = OUT_DIR / f"{name}.bvh"
        if check:
            same = out.exists() and out.read_text() == text
            print(f"  {'up to date' if same else 'STALE'}: {out}")
            all_ok &= same
        else:
            out.write_text(text)
            print(f"  wrote {out} ({len(text)} bytes)")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
