#!/usr/bin/env python3
"""Generate the verify benchmark (examples/verify/).

Short motion briefs in the style of motion-graphics benchmarks, written for
Motion SDK. Each task has a brief, a scene that does it (scene.json), a
scene with a typical agent mistake (wrong.json) and the checks that tell
them apart (checks.json). tasks.json lists the briefs and the failure codes
`motion-sdk verify` must report for the wrong scene; the Rust test
crates/motion-sdk-verify/tests/benchmark.rs keeps both honest.

    python3 examples/gen/gen_verify.py
"""
import copy
import json
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "verify")

MATS = {
    "ink": {"color": "#f4f1ea", "unlit": True},
    "red": {"color": "#ff3b30", "unlit": True},
    "green": {"color": "#34c759", "unlit": True},
    "blue": {"color": "#0a84ff", "unlit": True},
    "gold": {"color": "#ffcc00", "unlit": True},
}


def stage(nodes, tracks, duration=2):
    """A 16:9 orthographic 2D stage, 16 x 9 world units."""
    return {
        "canvas": {"width": 1280, "height": 720, "fps": 30},
        "camera": {"projection": "orthographic", "ortho_height": 9, "position": [0, 0, 10]},
        "environment": {"background": {"solid": "#101418"}},
        "materials": {k: v for k, v in MATS.items() if k in used(nodes)},
        "nodes": nodes,
        "timeline": {"duration": duration, "loop": "once", "tracks": tracks},
    }


def used(nodes):
    return {(n.get("mesh") or n.get("text") or {}).get("material") for n in nodes.values()}


def circle(x, y, r=0.5, mat="ink", **extra):
    n = {"transform": {"position": [x, y, 0]}, "mesh": {"geometry": {"shape": {"circle": r}}, "material": mat}}
    n.update(extra)
    return n


def rect(x, y, w, h, mat="ink", **extra):
    n = {"transform": {"position": [x, y, 0]}, "mesh": {"geometry": {"shape": {"rect": [w, h], "radius": 0.1}}, "material": mat}}
    n.update(extra)
    return n


def text(x, y, s, size=0.6, **extra):
    n = {"transform": {"position": [x, y, 0]}, "text": {"content": s, "size": size, "material": "ink"}}
    n.update(extra)
    return n


def track(target, prop, *keys):
    return {"target": target, "property": prop, "keyframes": [{"t": t, "value": v} for t, v in keys]}


TASKS = []


def task(name, brief, scene, wrong_edit, checks, codes):
    wrong = copy.deepcopy(scene)
    wrong_edit(wrong)
    TASKS.append((name, brief, scene, wrong, checks, codes))


def tracks(s):
    return s["timeline"]["tracks"]


task(
    "slide-right",
    "A ball slides from the left side to the right over the first second, then rests.",
    stage({"ball": circle(-5, 0)}, {"slide": track("ball", "position", (0, [-5, 0, 0]), (1, [5, 0, 0]))}),
    lambda s: tracks(s).update(slide=track("ball", "position", (0, [5, 0, 0]), (1, [-5, 0, 0]))),
    [
        {"moves": {"node": "ball", "direction": "right", "during": [0, 1]}},
        {"position": {"node": "ball", "value": [5, 0]}},
        {"stays_still": {"node": "ball", "during": [1, 2]}},
        {"stays_in_frame": {"node": "ball"}},
    ],
    ["moved_wrong_way", "wrong_position"],
)

task(
    "title-then-subtitle",
    "The title fades in first; the subtitle appears half a second later. Both stay on screen.",
    stage(
        {"title": text(0, 1, "MOTION", 1.0, opacity=0), "subtitle": text(0, -0.8, "for agents", 0.5, opacity=0)},
        {
            "t": track("title", "opacity", (0, 0), (0.5, 1)),
            "s": track("subtitle", "opacity", (0, 0), (1, 0), (1.5, 1)),
        },
        3,
    ),
    lambda s: tracks(s).update(s=track("subtitle", "opacity", (0, 0), (0.5, 1))),
    [
        {"fades_in": {"node": "title", "during": [0, 0.5]}},
        {"appears_before": {"node": "title", "other": "subtitle", "gap": 0.5}},
        {"visible": {"node": "title", "during": [0.5, 3]}},
        {"visible": {"node": "subtitle", "during": [1.5, 3]}},
    ],
    ["appears_too_late"],
)

task(
    "quarter-turn",
    "A card turns a quarter turn counter-clockwise during the first second, then holds.",
    stage({"card": rect(0, 0, 3, 2, "blue")}, {"spin": track("card", "rotation", (0, [0, 0, 0]), (1, [0, 0, 90]))}),
    lambda s: tracks(s).update(spin=track("card", "rotation", (0, [0, 0, 0]), (1, [0, 0, -90]))),
    [
        {"rotates": {"node": "card", "degrees": 90, "during": [0, 1]}},
        {"rotates": {"node": "card", "degrees": 0, "during": [1, 2]}},
        {"stays_still": {"node": "card"}},
    ],
    ["wrong_rotation"],
)

task(
    "logo-pop",
    "The logo grows to twice its size in the centre without leaving the frame.",
    stage({"logo": circle(0, 0, 1.5, "gold")}, {"pop": track("logo", "scale", (0, [1, 1, 1]), (0.6, [2, 2, 2]))}),
    lambda s: tracks(s).update(pop=track("logo", "scale", (0, [1, 1, 1]), (0.6, [3.5, 3.5, 3.5]))),
    [
        {"scales": {"node": "logo", "factor": 2}},
        {"position": {"node": "logo", "value": [0, 0]}},
        {"stays_in_frame": {"node": "logo", "margin": 0.02}},
    ],
    ["wrong_scale", "out_of_frame"],
)

task(
    "ball-hits-wall",
    "A ball rolls right until it touches the wall at the end.",
    stage(
        {"ball": circle(-5, -2), "wall": rect(4, -1, 0.4, 4, "red")},
        {"roll": track("ball", "position", (0, [-5, -2, 0]), (1.5, [3.3, -2, 0]))},
    ),
    lambda s: tracks(s).update(roll=track("ball", "position", (0, [-5, -2, 0]), (1.5, [1.5, -2, 0]))),
    [
        {"moves": {"node": "ball", "direction": "right"}},
        {"overlaps": {"node": "ball", "other": "wall", "during": [1.5, 2], "throughout": True}},
        {"relative": {"node": "ball", "side": "left_of", "other": "wall"}},
    ],
    ["no_overlap"],
)

task(
    "cars-pass",
    "Two cars pass each other in separate lanes without touching.",
    stage(
        {"car_a": rect(-6, 1, 2, 1, "blue"), "car_b": rect(6, -1, 2, 1, "red")},
        {
            "a": track("car_a", "position", (0, [-6, 1, 0]), (2, [6, 1, 0])),
            "b": track("car_b", "position", (0, [6, -1, 0]), (2, [-6, -1, 0])),
        },
    ),
    lambda s: tracks(s).update(b=track("car_b", "position", (0, [6, 0.5, 0]), (2, [-6, 0.5, 0]))),
    [
        {"moves": {"node": "car_a", "direction": "right"}},
        {"moves": {"node": "car_b", "direction": "left"}},
        {"does_not_overlap": {"node": "car_a", "other": "car_b"}},
    ],
    ["unexpected_overlap"],
)

task(
    "moon-above",
    "A moon drifts right while staying above the planet.",
    stage(
        {"planet": circle(0, -2, 1.5, "blue"), "moon": circle(-4, 1.5, 0.4)},
        {"drift": track("moon", "position", (0, [-4, 1.5, 0]), (1, [0, 2, 0]), (2, [4, 1.5, 0]))},
    ),
    lambda s: tracks(s).update(drift=track("moon", "position", (0, [-4, 1.5, 0]), (1, [0, -3, 0]), (2, [4, 1.5, 0]))),
    [
        {"moves": {"node": "moon", "direction": "right"}},
        {"relative": {"node": "moon", "side": "above", "other": "planet"}},
        {"does_not_overlap": {"node": "moon", "other": "planet"}},
    ],
    ["wrong_side", "unexpected_overlap"],
)

task(
    "badge-bounce",
    "A badge bounces up and down twice but never leaves the frame's 5% safe area.",
    stage(
        {"badge": rect(0, 0, 2, 1, "gold")},
        {"hop": track("badge", "position", (0, [0, -2, 0]), (0.5, [0, 2, 0]), (1, [0, -2, 0]), (1.5, [0, 2, 0]), (2, [0, -2, 0]))},
    ),
    lambda s: tracks(s).update(hop=track("badge", "position", (0, [0, -2, 0]), (0.5, [0, 4.2, 0]), (1, [0, -2, 0]), (1.5, [0, 4.2, 0]), (2, [0, -2, 0]))),
    [
        {"stays_in_frame": {"node": "badge", "margin": 0.05}},
        {"moves": {"node": "badge", "direction": "up", "during": [0, 0.5]}},
        {"moves": {"node": "badge", "direction": "down", "during": [0.5, 1]}},
    ],
    ["out_of_frame"],
)

task(
    "traffic-light",
    "A light is red, then turns green at one second.",
    stage(
        {"light": circle(0, 0, 1, "red")},
        {"c": {"target": "light", "property": "color", "keyframes": [{"t": 0, "value": "#ff3b30"}, {"t": 0.9, "value": "#ff3b30"}, {"t": 1, "value": "#34c759"}]}},
    ),
    lambda s: tracks(s)["c"]["keyframes"][2].update(value="#0a84ff"),
    [
        {"color": {"node": "light", "value": "#ff3b30", "during": [0, 0.9]}},
        {"color": {"node": "light", "value": "#34c759", "during": [1, 2]}},
    ],
    ["wrong_color"],
)

task(
    "one-after-another",
    "The first box rises; only when it stops does the second box rise.",
    stage(
        {"first": rect(-2, -2, 1, 1, "blue"), "second": rect(2, -2, 1, 1, "red")},
        {
            "a": track("first", "position", (0, [-2, -2, 0]), (1, [-2, 2, 0])),
            "b": track("second", "position", (1, [2, -2, 0]), (2, [2, 2, 0])),
        },
    ),
    lambda s: tracks(s).update(b=track("second", "position", (0.5, [2, -2, 0]), (1.5, [2, 2, 0]))),
    [
        {"moves": {"node": "first", "direction": "up"}},
        {"moves": {"node": "second", "direction": "up"}},
        {"before": {"node": "first", "other": "second"}},
    ],
    ["motion_out_of_order"],
)

task(
    "caption-out",
    "The caption is shown, fades out over the last second and is gone at the end.",
    stage({"caption": text(0, -3, "see you soon")}, {"f": track("caption", "opacity", (0, 1), (2, 1), (3, 0))}, 3),
    lambda s: tracks(s).update(f=track("caption", "opacity", (0, 1), (2, 1), (3, 0.6))),
    [
        {"visible": {"node": "caption", "during": [0, 2]}},
        {"fades_out": {"node": "caption", "during": [2, 3]}},
        {"hidden": {"node": "caption", "during": [3, 3]}},
    ],
    ["not_fading_out", "not_hidden"],
)

task(
    "sign-drop",
    "A sign drops down from above the frame and lands in the centre.",
    stage({"sign": rect(0, 7, 4, 1.5, "gold")}, {"drop": track("sign", "position", (0, [0, 7, 0]), (1, [0, 0, 0]))}),
    lambda s: tracks(s).update(drop=track("sign", "position", (0, [0, -7, 0]), (1, [0, 0, 0]))),
    [
        {"moves": {"node": "sign", "direction": "down", "during": [0, 1]}},
        {"position": {"node": "sign", "value": [0, 0], "at": 1}},
        {"stays_in_frame": {"node": "sign", "during": [1, 2]}},
    ],
    ["moved_wrong_way"],
)

task(
    "child-rides-parent",
    "A rider sits on a cart; the cart carries it to the right half of the frame.",
    stage(
        {"cart": rect(-4, -2, 3, 1, "blue"), "rider": circle(0, 1, 0.5, "gold", parent="cart"), "post": rect(1, -2, 0.3, 3, "red")},
        {"go": track("cart", "position", (0, [-4, -2, 0]), (1.5, [4, -2, 0]))},
    ),
    lambda s: s["nodes"]["rider"]["transform"].update(position=[-6, 1, 0]),
    [
        {"moves": {"node": "rider", "direction": "right"}},
        {"relative": {"node": "rider", "side": "right_of", "other": "post", "during": [1.5, 2]}},
        {"position": {"node": "rider", "value": [4, -1]}},
    ],
    ["wrong_side", "wrong_position"],
)

task(
    "pulse-in-place",
    "A heart pulses (grows and shrinks back) without moving.",
    stage(
        {"heart": circle(0, 0, 1, "red")},
        {"p": track("heart", "scale", (0, [1, 1, 1]), (0.5, [1.3, 1.3, 1.3]), (1, [1, 1, 1]))},
        1,
    ),
    lambda s: tracks(s).update(m=track("heart", "position", (0, [0, 0, 0]), (1, [0.8, 0, 0]))),
    [
        {"scales": {"node": "heart", "factor": 1.3, "during": [0, 0.5]}},
        {"scales": {"node": "heart", "factor": 1}},
        {"stays_still": {"node": "heart"}},
    ],
    ["not_still"],
)



def linear(t):
    for k in t["keyframes"]:
        k["easing"] = "linear"
    return t


def leg_scene():
    """A two-bone leg of empties under a hip that walks right; IK puts the
    ankle on a goal planted for [0.5, 1.2] s; a flag rides on the hip."""
    nodes = {
        "hip": circle(-2, 0, 0.3, "gold"),
        "thigh": {"parent": "hip"},
        "knee": circle(0, -1.2, 0.2, "blue", parent="thigh"),
        "foot": circle(0, -1.2, 0.25, "red", parent="knee", ik={"target": "goal", "bend": "ccw"}),
        "goal": {"plant": [[0.5, 1.2]]},
        "flag": rect(-2, 1.5, 0.8, 0.5, "green", constrain=[{"attach": {"to": "hip"}}]),
    }
    # The knee is the thigh's child so the chain is thigh -> knee -> foot.
    return stage(
        nodes,
        {
            "walk": linear(track("hip", "position", (0, [-2, 0, 0]), (2, [0, 0, 0]))),
            "step": linear(track("goal", "position", (0, [-2.5, -2, 0]), (2, [0.5, -2, 0]))),
        },
    )


def unplant(s):
    del s["nodes"]["goal"]["plant"]
    del s["nodes"]["flag"]["constrain"]


task(
    "feet-stay-planted",
    "A leg walks its hip to the right; its foot stays planted from 0.5 s to 1.2 s and reaches its goal, and a flag rides on the hip.",
    leg_scene(),
    unplant,
    [
        {"planted": {"node": "foot", "during": [0.5, 1.2]}},
        {"reaches": {"node": "foot", "target": "goal"}},
        {"attached": {"node": "flag", "to": "hip"}},
    ],
    ["foot_slid", "drifted"],
)

# Custom checks: briefs the built-ins can't express. The checks are code
# (examples/verify/custom/<task>/checks.ts, `custom()` from
# @motion-sdk/scene); the traces next to the scenes are what they read
# (`motion-sdk verify --trace`, regenerated by
# `UPDATE_TRACE=1 cargo test -p motion-sdk-verify --test trace`).
CUSTOM = []


def custom_task(name, brief, scene, wrong_edit, nodes, fails):
    wrong = copy.deepcopy(scene)
    wrong_edit(wrong)
    CUSTOM.append((name, brief, scene, wrong, nodes, fails))


def swing(target, amp, times=(0, 0.5, 1, 1.5, 2)):
    return track(target, "rotation", *[(t, [0, 0, amp if i % 2 else -amp]) for i, t in enumerate(times)])


custom_task(
    "arm-faster-than-head",
    "The arm swings fast while the head nods gently: the arm always turns faster than the head.",
    stage(
        {
            "body": rect(0, -1, 2, 3, "blue"),
            "head": circle(0, 1.3, 0.8, "gold"),
            "arm": rect(1.4, -0.5, 0.4, 2.4, "red"),
        },
        {"arm": swing("arm", 40), "head": swing("head", 6)},
    ),
    lambda s: tracks(s).update(arm=swing("arm", 3)),
    ["arm", "head"],
    ["arm swings faster than head"],
)

custom_task(
    "ball-bounces-three-times",
    "The ball drops and bounces off the floor three times, lower each time.",
    stage(
        {"floor": rect(0, -3.75, 14, 0.5, "blue"), "ball": circle(-4, 3, 0.5, "gold")},
        {
            "bounce": track(
                "ball", "position",
                (0, [-4, 3, 0]), (1 / 3, [-3, -3, 0]), (2 / 3, [-2, 1.5, 0]), (1, [-1, -3, 0]),
                (4 / 3, [0, 0.5, 0]), (5 / 3, [1, -3, 0]), (2, [2, -3, 0]),
            )
        },
    ),
    lambda s: tracks(s).update(
        bounce=track("ball", "position", (0, [-4, 3, 0]), (0.5, [-3, -3, 0]), (1, [-2, 1.5, 0]), (1.5, [-1, -3, 0]), (2, [0, -3, 0]))
    ),
    ["ball", "floor"],
    ["ball bounces 3 times"],
)

WORDS = [0.3, 0.9, 1.5]


def mouth(shift):
    keys = [(0, [1, 0.2, 1])]
    for w in WORDS:
        keys += [(w + shift - 0.12, [1, 0.2, 1]), (w + shift, [1, 1, 1]), (w + shift + 0.12, [1, 0.2, 1])]
    return track("mouth", "scale", *keys)


custom_task(
    "mouth-open-on-words",
    "The mouth opens on each spoken word, at 0.3, 0.9 and 1.5 seconds.",
    stage(
        {"face": circle(0, 0, 2, "gold"), "mouth": {**rect(0, -0.8, 1.2, 0.5, "red"), "layer": 1}},
        {"talk": mouth(0)},
    ),
    lambda s: tracks(s).update(talk=mouth(0.25)),
    ["mouth"],
    ["mouth open at each word"],
)

custom_task(
    "card-eases-in",
    "The card slides in fast and slows down as it settles into place.",
    stage(
        {"card": rect(-5, 0, 3, 2, "blue")},
        {"in": {"target": "card", "property": "position", "keyframes": [
            {"t": 0, "value": [-5, 0, 0], "easing": "ease_out_cubic"},
            {"t": 1, "value": [2, 0, 0], "easing": "ease_out_cubic"},
        ]}},
    ),
    lambda s: [k.pop("easing") for k in tracks(s)["in"]["keyframes"]],
    ["card"],
    ["card decelerates"],
)


def main():
    index = []
    for name, brief, scene, wrong, checks, codes in TASKS:
        d = os.path.join(OUT, name)
        os.makedirs(d, exist_ok=True)
        for file, doc in (("scene.json", scene), ("wrong.json", wrong), ("checks.json", {"checks": checks})):
            with open(os.path.join(d, file), "w") as f:
                json.dump(doc, f, indent=2)
                f.write("\n")
        index.append({"task": name, "brief": brief, "wrong_fails_with": codes})
    with open(os.path.join(OUT, "tasks.json"), "w") as f:
        json.dump(index, f, indent=2)
        f.write("\n")
    index = []
    for name, brief, scene, wrong, nodes, fails in CUSTOM:
        d = os.path.join(OUT, "custom", name)
        os.makedirs(d, exist_ok=True)
        for file, doc in (("scene.json", scene), ("wrong.json", wrong)):
            with open(os.path.join(d, file), "w") as f:
                json.dump(doc, f, indent=2)
                f.write("\n")
        index.append({"task": name, "brief": brief, "nodes": nodes, "wrong_fails": fails})
    with open(os.path.join(OUT, "custom", "tasks.json"), "w") as f:
        json.dump(index, f, indent=2)
        f.write("\n")
    print(f"wrote {len(TASKS)} tasks and {len(CUSTOM)} custom-check tasks to {os.path.normpath(OUT)}")


if __name__ == "__main__":
    main()
