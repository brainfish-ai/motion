"""Aggregate results/raw.jsonl (3 runs per config) into results/summary.csv and summary.json.
Per metric: median across runs, min, max and coefficient of variation (stdev/mean)."""
import json, statistics as st, csv, collections, sys
src = sys.argv[1] if len(sys.argv) > 1 else "results/raw.jsonl"
outp = sys.argv[2] if len(sys.argv) > 2 else "results/summary"
groups = collections.OrderedDict()
for l in open(src):
    r = json.loads(l)
    k = (r["backendRequested"], r["scene"], str(r.get("n", "")), str(r.get("k", "")), r["engine"], r.get("mode", ""), str(r.get("msaa", "")), r.get("refl", ""))
    groups.setdefault(k, []).append(r)
MET = {
    "frame_p50_ms": lambda r: r["frameMs"]["median"], "frame_p95_ms": lambda r: r["frameMs"]["p95"], "fps": lambda r: r["fps"],
    "js_p50_ms": lambda r: r["jsMs"]["median"], "js_p95_ms": lambda r: r["jsMs"]["p95"],
    "cdp_script_ms_per_frame": lambda r: (r.get("cdp") or {}).get("scriptMsPerFrame"),
    "ttff_ms": lambda r: r["ttffMs"], "js_heap_mb": lambda r: r["jsHeapBytes"] / 2**20 if r.get("jsHeapBytes") else None,
    "wasm_mb": lambda r: r["wasmBytes"] / 2**20 if r.get("wasmBytes") else None, "draw_calls": lambda r: r.get("drawCalls"),
    "frames": lambda r: r["frames"],
}
rows, out = [], []
for k, rs in groups.items():
    ok = [r for r in rs if "frameMs" in r]
    row = dict(backend=k[0], scene=k[1], n=k[2], k=k[3], engine=k[4], mode=k[5], msaa=k[6], refl=k[7], runs=len(ok), errors=len(rs) - len(ok),
               actual_backend=",".join(sorted({r.get("backend", "?") for r in ok})))
    for m, f in MET.items():
        v = [x for x in (f(r) for r in ok) if x is not None]
        row[m] = round(st.median(v), 3) if v else None
        if m in ("frame_p50_ms", "js_p50_ms", "ttff_ms") and len(v) > 1:
            row[m + "_min"], row[m + "_max"] = round(min(v), 3), round(max(v), 3)
            row[m + "_cv"] = round(st.pstdev(v) / st.mean(v), 3) if st.mean(v) else None
    rows.append(row)
keys = list(dict.fromkeys(k for r in rows for k in r))
with open(outp + ".csv", "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=keys); w.writeheader(); w.writerows(rows)
json.dump(rows, open(outp + ".json", "w"), indent=1)
for r in rows:
    print(f'{r["backend"]:6} {r["scene"]:15} {r["n"]:>5} {r["k"]:>4} {r["engine"]:6} {r["mode"]:9} runs={r["runs"]} err={r["errors"]} frame={r["frame_p50_ms"]} (cv {r.get("frame_p50_ms_cv")}) p95={r["frame_p95_ms"]} js={r["js_p50_ms"]} ttff={r["ttff_ms"]} draws={r["draw_calls"]} heap={r["js_heap_mb"]} wasm={r["wasm_mb"]}')
