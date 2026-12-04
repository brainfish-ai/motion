"""Merge results/*/summary.json into one markdown table (the head-to-head).

    python3 compare_models.py results/ > results/head-to-head.md
"""
import json, sys
from pathlib import Path

root = Path(sys.argv[1] if len(sys.argv) > 1 else "results")
rows = [json.loads(p.read_text()) for p in sorted(root.glob("*/summary.json"))]
splits = ["eval_iid", "eval_ood", "eval_hard"]


def pct(x):
    return "-" if x is None else f"{100 * x:.0f}%"


def num(x):
    return "-" if x is None else f"{x:.3f}"


print("| model | docs | loop | split | n | type-check | runs | valid | renders | compare (refs, fails=0) | refs | out tokens | cost | attempts | $/scene |")
print("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
for s in rows:
    for sp in splits + ["overall"]:
        d = s["splits"].get(sp) if sp != "overall" else s["overall"]
        if not d:
            continue
        cost = f"${s['cost_usd']:.2f}" if sp == "overall" and "cost_usd" in s else ""
        loop = "yes" if s.get("loop") else "no"
        att = f"{d['mean_attempts']:.2f}" if d.get("mean_attempts") is not None else ""
        per = f"${d['mean_cost_per_scene']:.4f}" if d.get("mean_cost_per_scene") is not None else ""
        print(f"| {s['name']} | {'yes' if s['docs'] else 'no'} | {loop} | {sp} | {d['n']} | {pct(d['tsc'])} | {pct(d['run'])} | {pct(d['valid'])} | {pct(d['render_ok'])} | "
              f"{num(d['compare_mean'])} | {d['n_ref']} | {d['mean_out_tokens']} | {cost} | {att} | {per} |")
