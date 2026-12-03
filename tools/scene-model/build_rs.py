"""Build a rejection-sampling SFT mix for a one-epoch continue-train (Phase 2).

This does *not* start a GPU run. It prepares:

  1. New held-out prompts (seed 4_000_000+, never used in train or eval), written
     as eval-style JSONL so `eval.py --loop` can score them on Featherless.
  2. A train mix: original train.jsonl + passing loop replies on those prompts.
     Eval split prompts are refused (no leakage).

    # write prompts only (CPU, no API)
    python3 build_rs.py --prompts 300 --out /var/tmp/scene-model/data

    # after a loop run on those prompts:
    python3 eval.py --model featherless:brainfish/motion-scene-coder-0.5b --loop \\
        --data /var/tmp/scene-model/data --splits rs_prompts --name rs-loop --max-cost 1
    python3 build_rs.py --from-results results/rs-loop --out /var/tmp/scene-model/data

The mix is written to <out>/train_rs.jsonl (original train + accepted RS rows).
Point config-rs.yaml `data:` at a directory that contains train.jsonl, or copy
train_rs.jsonl over train.jsonl on the GPU host.
"""
from __future__ import annotations
import argparse, json, sys
from pathlib import Path

from gen_scenes import SYSTEM, make_sample, OOD_KINDS

HERE = Path(__file__).resolve().parent


def _eval_prompts(data: Path) -> set[str]:
    seen = set()
    for name in ("eval_iid.jsonl", "eval_ood.jsonl", "eval_hard.jsonl"):
        p = data / name
        if not p.exists():
            continue
        for line in p.read_text().splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            seen.add(r["id"])
            if r.get("prompt"):
                seen.add(r["prompt"].strip())
    return seen


def write_prompts(data: Path, n: int, seed0: int = 4_000_000) -> Path:
    """New in-distribution prompts only (no OOD props, no eval seeds)."""
    banned = _eval_prompts(data)
    rows, i, seen_p = [], 0, set()
    while len(rows) < n and i < n * 8:
        seed = seed0 + i
        i += 1
        try:
            smp = make_sample(seed, ood=False, ref=False)
        except Exception as e:
            print("gen error", seed, repr(e)[:120], file=sys.stderr)
            continue
        if set(smp["kinds"]) & OOD_KINDS:
            continue
        prompt = smp["prompt"].strip()
        if smp["id"] in banned or prompt in banned or prompt in seen_p:
            continue
        seen_p.add(prompt)
        rows.append({
            "id": smp["id"],
            "split": "rs_prompts",
            "source": "rs",
            "tier": smp["tier"],
            "recipe": smp.get("recipe"),
            "hero": smp.get("hero"),
            "ood": False,
            "prompt": prompt,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": prompt},
            ],
        })
    out = data / "rs_prompts.jsonl"
    with open(out, "w") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")
    print(f"wrote {len(rows)} rs prompts to {out}", flush=True)
    return out


def harvest(results: Path, data: Path) -> Path:
    banned = _eval_prompts(data)
    accepted = []
    leaked = 0
    for p in sorted(results.glob("*.jsonl")):
        for line in p.read_text().splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            if not (r.get("check") or {}).get("ok"):
                continue
            if r["id"] in banned or (r.get("prompt") or "").strip() in banned:
                leaked += 1
                continue
            code = r.get("reply") or ""
            accepted.append({
                "id": f"rs-{r['id']}",
                "split": "train",
                "source": "rs-loop",
                "tier": r.get("tier"),
                "hero": r.get("hero"),
                "ood": False,
                "prompt": r.get("prompt"),
                "messages": [
                    {"role": "system", "content": SYSTEM},
                    {"role": "user", "content": r["prompt"]},
                    {"role": "assistant", "content": code if code.strip().startswith("```") else "```ts\n" + code.strip() + "\n```"},
                ],
                "chosen_kind": r.get("chosen_kind"),
                "n_attempts": r.get("n_attempts"),
            })
    if leaked:
        print(f"skipped {leaked} eval-split rows (no leakage into train)", file=sys.stderr)
    train = [json.loads(l) for l in (data / "train.jsonl").read_text().splitlines() if l.strip()]
    mix = train + accepted
    out = data / "train_rs.jsonl"
    with open(out, "w") as f:
        for r in mix:
            f.write(json.dumps(r) + "\n")
    meta = {"original_train": len(train), "rs_accepted": len(accepted), "mix": len(mix), "eval_leaks_skipped": leaked}
    (data / "train_rs_stats.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps(meta), flush=True)
    print(f"wrote mix to {out}", flush=True)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="/var/tmp/scene-model/data")
    ap.add_argument("--prompts", type=int, default=0, help="write this many new rs_prompts.jsonl rows")
    ap.add_argument("--seed0", type=int, default=4_000_000)
    ap.add_argument("--from-results", help="results/<name> dir from a --loop run on rs_prompts")
    a = ap.parse_args()
    data = Path(a.out)
    data.mkdir(parents=True, exist_ok=True)
    if a.prompts:
        write_prompts(data, a.prompts, a.seed0)
    if a.from_results:
        harvest(Path(a.from_results), data)
    if not a.prompts and not a.from_results:
        sys.exit("pass --prompts N and/or --from-results DIR")


if __name__ == "__main__":
    main()
