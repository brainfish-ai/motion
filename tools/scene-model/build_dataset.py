"""Build the scene-model dataset: generate, harvest, check, filter, split, write JSONL.

    python3 build_dataset.py --n-train 4000 --n-eval-iid 60 --n-eval-ood 40 --out /var/tmp/scene-model/data

Outputs (all under --out, none go into git):
    train.jsonl            chat messages, one per kept pair
    eval_iid.jsonl         held-out seeds, same props and scenes as training
    eval_ood.jsonl         props/scenes never seen in training (lighthouse, windmill, snowman, ...)
    eval_hard.jsonl        hand-written free-form prompts (no gold) + photo-style reference tasks
    ref/*.png              reference images for the image-referenced prompts
    stats.json, rejected.jsonl
"""
from __future__ import annotations
import argparse, hashlib, json, os, random, shutil, subprocess, sys
from collections import Counter
from pathlib import Path

import check
from gen_scenes import make_sample, ref_prompt, SYSTEM, OOD_KINDS
from harvest import harvest
from hard_prompts import HARD

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
MAX_CHARS = 22000  # prompt + code; about 7k tokens


def msgs(prompt: str, code: str | None = None) -> list[dict]:
    m = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}]
    if code is not None:
        m.append({"role": "assistant", "content": "```ts\n" + code.rstrip() + "\n```"})
    return m


def gen_candidates(seed0: int, n: int, ood: bool, ref_frac: float) -> list[dict]:
    out, seen = [], set()
    i = 0
    while len(out) < n:
        seed = seed0 + i
        i += 1
        rng = random.Random(seed ^ 0x5EED)
        ref = rng.random() < ref_frac
        try:
            smp = make_sample(seed, ood=ood, ref=ref)
        except Exception as e:  # a generator bug for one seed must not stop the build
            print("gen error", seed, repr(e)[:120], file=sys.stderr)
            continue
        key = hashlib.md5(smp["code"].encode()).hexdigest()
        if key in seen or len(smp["code"]) + len(smp["prompt"]) > MAX_CHARS:
            continue
        if ood and not (set(smp["kinds"]) & OOD_KINDS):
            continue  # an "unseen" eval prompt must contain at least one prop kind that training never shows
        seen.add(key)
        out.append(smp)
    return out


def finish_refs(cands: list[dict], work: Path, refdir: Path) -> None:
    """Render the gold of each ref task at 512 px, derive palette + bbox, write the final prompt."""
    refs = [c for c in cands if c["tier"] == "ref" and c.get("ok")]
    if not refs:
        return
    items = [{"id": c["id"], "code": c["code"], "t": 0} for c in refs]
    res = check.check_batch(items, work / "refs", width=512, t=0)
    img2scene = check.find_bin("motion-sdk-img2scene", "MOTION_SDK_IMG2SCENE_BIN")
    refdir.mkdir(parents=True, exist_ok=True)
    for c, r in zip(refs, res):
        if not r["ok"]:
            c["ok"] = False
            c["reject"] = "ref render failed"
            continue
        png = refdir / f"{c['id']}.png"
        shutil.copy(work / "refs" / f"{c['id']}.png", png)
        j = subprocess.run([img2scene, "compare", str(work / "refs" / f"{c['id']}.json"), str(png), "--sheet", str(work / "refs" / "x.png")], capture_output=True, text=True)
        try:
            d = json.loads(j.stdout)
            pal = d["palette"]["reference"]
            bbox = d["silhouette"]["bbox_reference"]
        except Exception:
            c["ok"] = False
            c["reject"] = "ref compare failed"
            continue
        c["ref"] = {"png": str(png), "palette": pal, "bbox": bbox, "self_score": d["score"]}
        c["prompt"] = ref_prompt(c, pal, bbox)


def photo_tasks(refdir: Path) -> list[dict]:
    """Two reference photos from the img2scene demos (a mug and a desk lamp)."""
    out = []
    img2scene = check.find_bin("motion-sdk-img2scene", "MOTION_SDK_IMG2SCENE_BIN")
    for name, noun in (("mug", "ceramic mug with a handle"), ("desk-lamp", "adjustable desk lamp")):
        d = REPO / "packages/plugin-img2scene/demos" / name
        gold_json = d / "passes" / "pass-3-materials.json"
        if not gold_json.exists():
            continue
        scene = json.loads(gold_json.read_text())
        png = refdir / f"photo-{name}.png"
        shutil.copy(d / "reference.png", png)
        j = subprocess.run([img2scene, "compare", str(gold_json), str(png), "--sheet", "/var/tmp/photo-sheet.png"], capture_output=True, text=True)
        dd = json.loads(j.stdout)
        cam = scene["camera"]
        bg = scene.get("environment", {}).get("background", {"solid": "#ffffff"})
        smp = dict(id=f"photo-{name}", tier="photo", hero="photo", facts=dict(hero={}, noun=noun, camera={k: cam[k] for k in ("position", "target", "fov") if k in cam},
                   canvas=scene.get("canvas", {"width": 512, "height": 512}), bg=bg))
        smp["prompt"] = ref_prompt(smp, dd["palette"]["reference"], dd["silhouette"]["bbox_reference"]).replace("It stands on y=0 at the origin, facing +z.", "It rests on y=0 at the origin.")
        smp["ref"] = {"png": str(png), "palette": dd["palette"]["reference"], "bbox": dd["silhouette"]["bbox_reference"], "self_score": dd["score"]}
        smp["scene"] = scene
        smp["code"] = None
        smp["ok"] = True
        out.append(smp)
    return out


def run_checks(cands: list[dict], work: Path, jobs: int) -> None:
    items = [{"id": c["id"], "code": c["code"]} for c in cands]
    res = check.check_batch(items, work, jobs=jobs, width=320)
    for c, r in zip(cands, res):
        c["check"] = r
        c["ok"] = r["ok"]
        if not r["ok"]:
            c["reject"] = r.get("tsc_errors") or r.get("exec_error") or r.get("validate_output") or r.get("render_error") or "blank render"


def record(c: dict, split: str) -> dict:
    r = dict(id=c["id"], split=split, source=c.get("source", "generated"), tier=c.get("tier"), recipe=c.get("recipe"), hero=c.get("hero"),
             ood=c.get("ood", False), messages=msgs(c["prompt"], c.get("code")), prompt=c["prompt"])
    if c.get("ref"):
        r["ref"] = c["ref"]
        r["facts"] = c["facts"]
    return r


def tokens_estimate(texts: list[str]) -> dict:
    try:
        from transformers import AutoTokenizer
        tok = AutoTokenizer.from_pretrained("Qwen/Qwen2.5-Coder-0.5B-Instruct")
        lens = [len(tok(t).input_ids) for t in texts]
        method = "Qwen2.5-Coder tokenizer"
    except Exception:
        lens = [len(t) // 3 for t in texts]
        method = "chars/3 (tokenizer not installed)"
    lens.sort()
    return {"method": method, "mean": round(sum(lens) / len(lens)), "p50": lens[len(lens) // 2], "p95": lens[int(len(lens) * 0.95)], "max": lens[-1], "total": sum(lens)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n-train", type=int, default=3000)
    ap.add_argument("--n-eval-iid", type=int, default=60)
    ap.add_argument("--n-eval-ood", type=int, default=40)
    ap.add_argument("--ref-frac", type=float, default=0.15)
    ap.add_argument("--out", default="/var/tmp/scene-model/data")
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--no-harvest", action="store_true")
    ap.add_argument("--harvest-repeat", type=int, default=3, help="copies of each harvested pair, each with a reworded request (1-3)")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    work = HERE / ".work" / "build"
    refdir = out / "ref"

    # over-generate so that after rejects we still reach the target
    train_c = gen_candidates(1_000_000, int(a.n_train * 1.08), False, a.ref_frac) if a.n_train else []
    iid_c = gen_candidates(2_000_000, int(a.n_eval_iid * 1.3), False, 0.2)
    ood_c = gen_candidates(3_000_000, int(a.n_eval_ood * 1.3), True, 0.2)
    print(f"candidates: train {len(train_c)}, eval iid {len(iid_c)}, ood {len(ood_c)}")
    allc = train_c + iid_c + ood_c
    run_checks(allc, work / "gen", a.jobs)
    finish_refs(allc, work, refdir)
    harv = []
    if not a.no_harvest and a.n_train:
        harv = harvest()
        for h in harv:
            h.update(tier="harvest", recipe="harvest", hero="harvest")
        run_checks(harv, work / "harvest", a.jobs)
    rejected = [c for c in allc + harv if not c["ok"]]
    leaked = [c["id"] for c in train_c if c["ok"] and set(c["kinds"]) & OOD_KINDS]
    assert not leaked, f"OOD props leaked into train: {leaked[:5]}"
    harv_ok = [h for h in harv if h["ok"]]
    # the harvested pairs are the only hand-written ones: repeat each with a reworded request
    leads = ["Write this scene as a typed TypeScript file:", "Create a Motion SDK scene in TypeScript for this brief:", "Build this with @motion-sdk/scene:"]
    harv_rep = []
    for h in harv_ok:
        for k, lead in enumerate(leads[: a.harvest_repeat]):
            harv_rep.append(dict(h, id=f"{h['id']}-{k}", prompt=h["prompt"].replace(leads[0], lead, 1)))
    train = [c for c in train_c if c["ok"]][: a.n_train] + harv_rep
    iid = [c for c in iid_c if c["ok"]][: a.n_eval_iid]
    ood = [c for c in ood_c if c["ok"]][: a.n_eval_ood]
    # no prompt in an eval split may appear in train
    train_prompts = {c["prompt"] for c in train}
    iid = [c for c in iid if c["prompt"] not in train_prompts]
    ood = [c for c in ood if c["prompt"] not in train_prompts]
    hard = [dict(id=f"hard{i:02d}", tier="hard", hero="hard", prompt=p, code=None) for i, p in enumerate(HARD)] + photo_tasks(refdir)
    random.Random(1).shuffle(train)
    for name, rows in (("train", train), ("eval_iid", iid), ("eval_ood", ood), ("eval_hard", hard)):
        if name == "train" and a.n_train == 0:
            continue  # --n-train 0: refresh only the eval splits
        with open(out / f"{name}.jsonl", "w") as f:
            for c in rows:
                f.write(json.dumps(record(c, name)) + "\n")
    with open(out / "rejected.jsonl", "w") as f:
        for c in rejected:
            f.write(json.dumps({"id": c["id"], "reject": c.get("reject"), "prompt": c.get("prompt", "")[:200]}, default=str) + "\n")
    texts = [c["prompt"] + c["code"] for c in train]
    tok_stats = tokens_estimate(texts) if train else {}
    stats = {
        "train": len(train), "eval_iid": len(iid), "eval_ood": len(ood), "eval_hard": len(hard),
        "generated_candidates": len(allc), "harvest_candidates": len(harv), "rejected": len(rejected),
        "pass_rate_generated": round(sum(c["ok"] for c in allc) / max(1, len(allc)), 4),
        "pass_rate_harvest": round(sum(h["ok"] for h in harv) / max(1, len(harv)), 4),
        "train_by_tier": Counter(c["tier"] for c in train), "train_by_recipe": Counter(c["recipe"] for c in train),
        "train_by_hero": Counter(c["hero"] for c in train), "train_by_code_style": Counter(c.get("style", "harvest") for c in train),
        "train_ref_tasks": sum(1 for c in train if c.get("ref")),
        "eval_ood_props": sorted({c["hero"] for c in ood}),
        "train_tokens": tok_stats,
        "reject_reasons": Counter((str(c.get("reject"))[:70]) for c in rejected).most_common(8),
    }
    (out / ("stats.json" if a.n_train else "stats_eval_only.json")).write_text(json.dumps(stats, indent=2, default=str))
    print(json.dumps(stats, indent=2, default=str))


if __name__ == "__main__":
    main()
