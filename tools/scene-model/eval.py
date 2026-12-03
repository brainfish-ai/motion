"""Score a model on the scene-writing eval.

    # a hosted model through any OpenAI-compatible endpoint (OpenRouter by default)
    python3 eval.py --model featherless:brainfish/motion-scene-coder-0.5b --name tuned-0.5b-featherless --temperature 0.2 --max-tokens 6144
    python3 eval.py --model featherless:brainfish/motion-scene-coder-0.5b --loop --name tuned-0.5b-featherless-loop --temperature 0.2 --max-tokens 6144 --max-cost 3
    python3 eval.py --model api:anthropic/claude-opus-5 --name opus5 --data /var/tmp/scene-model/data
    # a local checkpoint (base model, or base + LoRA adapter)
    python3 eval.py --model hf:Qwen/Qwen2.5-Coder-0.5B-Instruct --name base05b
    python3 eval.py --model hf:Qwen/Qwen2.5-Coder-0.5B-Instruct --adapter out/lora --name tuned05b
    # a vLLM / llama.cpp server hosting the tuned model
    python3 eval.py --model api:scene-model --base-url http://localhost:8000/v1 --api-key-env NONE --name tuned05b

For every eval prompt the model writes a TypeScript scene. Each reply is scored on:
  tsc      the file type-checks (tsc --strict against @motion-sdk/scene)
  run      it runs and its default export is a JSON-serialisable scene
  valid    `motion-sdk validate --final` passes
  render   the headless render succeeds and is not blank          (= "ok", the headline pass rate)
  compare  reference tasks only: the img2scene compare score (0..1) of the model's render against the
           reference image; a reply that does not render scores 0. Hosted vision models also receive the image.

Splits: eval_iid (new seeds), eval_ood (prop kinds and scenes never in training), eval_hard (hand-written
free-form prompts and two photo references). Same system prompt for every model; `--docs` appends
cheatsheet.md to it for models that were not trained on the API.
"""
from __future__ import annotations
import argparse, base64, json, os, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import check

HERE = Path(__file__).resolve().parent


def load(data: Path, split: str, limit: int | None) -> list[dict]:
    rows = [json.loads(l) for l in (data / f"{split}.jsonl").read_text().splitlines() if l.strip()]
    if limit and len(rows) > limit:
        # keep every reference task, then fill with the rest in order
        refs = [r for r in rows if r.get("ref")]
        rest = [r for r in rows if not r.get("ref")]
        keep = max(0, limit - min(len(refs), max(1, limit // 5)))
        rows = rest[:keep] + refs[: limit - keep]
    return rows


def prompt_messages(row: dict, docs: bool) -> list[dict]:
    sysm, user = row["messages"][0]["content"], row["messages"][1]["content"]
    if docs:
        sysm = sysm + "\n\n" + (HERE / "cheatsheet.md").read_text()
    return [{"role": "system", "content": sysm}, {"role": "user", "content": user}]


# ----------------------------------------------------------------------------- providers
class ApiModel:
    def __init__(self, model, base_url, key, images, max_tokens, temperature, max_cost):
        self.model, self.base_url, self.key, self.images = model, base_url.rstrip("/"), key, images
        self.max_tokens, self.temperature, self.max_cost = max_tokens, temperature, max_cost
        self.cost = 0.0
        self.tokens_out = 0
        import threading
        self._lock = threading.Lock()

    RETRY_CODES = {408, 409, 429, 500, 502, 503, 504}
    RETRY_MARKERS = ("capacity_exhausted", "pending_deploy", "overloaded", "try again", "too many requests")

    def _retryable(self, code, body):
        if code in self.RETRY_CODES:
            return True
        b = (body or "").lower()
        return any(m in b for m in self.RETRY_MARKERS)

    def _backoff(self, attempt, err):
        delay = min(60, 2 ** (attempt + 1))
        # never log headers or keys; err is a status / short body
        print(f"  retry {attempt + 1} in {delay}s ({str(err)[:160]})", file=sys.stderr, flush=True)
        time.sleep(delay)

    def generate(self, row: dict, msgs: list[dict], temperature: float | None = None) -> dict:
        with self._lock:
            if self.max_cost and self.cost >= self.max_cost:
                over = True
            else:
                over = False
        if over:
            return {"reply": "", "error": f"cost cap ${self.max_cost} reached"}
        if self.images and row.get("ref"):
            data = base64.b64encode(Path(row["ref"]["png"]).read_bytes()).decode()
            msgs = msgs[:-1] + [{"role": "user", "content": [{"type": "text", "text": msgs[-1]["content"]},
                                                          {"type": "image_url", "image_url": {"url": "data:image/png;base64," + data}}]}]
        temp = self.temperature if temperature is None else temperature
        body = {"model": self.model, "messages": msgs, "max_tokens": self.max_tokens, "temperature": temp}
        if "openrouter.ai" in self.base_url:
            body["usage"] = {"include": True}
        headers = {"Content-Type": "application/json"}
        if self.key:
            headers["Authorization"] = f"Bearer {self.key}"
        payload = json.dumps(body).encode()
        t0 = time.time()
        j = None
        last_err = None
        # Featherless (and similar hosts) may return capacity_exhausted or pending_deploy while a model boots.
        for attempt in range(12):
            req = urllib.request.Request(self.base_url + "/chat/completions", data=payload, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=600) as r:
                    j = json.loads(r.read())
                if "choices" not in j:
                    err = json.dumps(j)[:400]
                    if self._retryable(200, err) and attempt < 11:
                        self._backoff(attempt, err)
                        continue
                    return {"reply": "", "error": err}
                break
            except urllib.error.HTTPError as e:
                err = e.read().decode()[:400]
                last_err = f"HTTP {e.code}: {err}"
                if self._retryable(e.code, err) and attempt < 11:
                    self._backoff(attempt, last_err)
                    continue
                return {"reply": "", "error": last_err}
            except Exception as e:  # network
                last_err = repr(e)[:300]
                if attempt < 11:
                    self._backoff(attempt, last_err)
                    continue
                return {"reply": "", "error": last_err}
        if j is None:
            return {"reply": "", "error": last_err or "no response"}
        ch = j["choices"][0]
        u = j.get("usage", {})
        cost = float(u.get("cost") or 0)
        tok = int(u.get("completion_tokens") or 0)
        with self._lock:
            self.cost += cost
            self.tokens_out += tok
        return {"reply": ch["message"].get("content") or "", "out_tokens": tok, "cost": cost,
                "latency_s": round(time.time() - t0, 1), "finish": ch.get("finish_reason")}


class OracleModel:
    """Replies with the gold solution stored in the data (no gold for eval_hard): validates the harness and gives the ceiling."""
    def generate(self, row: dict, msgs: list[dict]) -> dict:
        gold = row["messages"][2]["content"] if len(row["messages"]) > 2 else ""
        return {"reply": gold, "out_tokens": 0}


class HfModel:
    def __init__(self, model, adapter, max_new, batch):
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer
        self.torch = torch
        self.tok = AutoTokenizer.from_pretrained(model, padding_side="left")
        dtype = torch.bfloat16 if torch.cuda.is_available() else torch.float32
        self.m = AutoModelForCausalLM.from_pretrained(model, torch_dtype=dtype)
        if adapter:
            from peft import PeftModel
            self.m = PeftModel.from_pretrained(self.m, adapter)
            self.m = self.m.merge_and_unload()
        self.dev = "cuda" if torch.cuda.is_available() else "cpu"
        self.m.to(self.dev).eval()
        self.max_new, self.batch = max_new, batch

    def generate_many(self, msgs_list: list[list[dict]]) -> list[dict]:
        out = []
        order = sorted(range(len(msgs_list)), key=lambda i: len(msgs_list[i][-1]["content"]))
        res = {}
        for s in range(0, len(order), self.batch):
            idx = order[s:s + self.batch]
            texts = [self.tok.apply_chat_template(msgs_list[i], tokenize=False, add_generation_prompt=True) for i in idx]
            enc = self.tok(texts, return_tensors="pt", padding=True).to(self.dev)
            t0 = time.time()
            with self.torch.no_grad():
                g = self.m.generate(**enc, max_new_tokens=self.max_new, do_sample=False, pad_token_id=self.tok.pad_token_id)
            for k, i in enumerate(idx):
                new = g[k, enc.input_ids.shape[1]:]
                n = int((new != self.tok.pad_token_id).sum())
                res[i] = {"reply": self.tok.decode(new, skip_special_tokens=True), "out_tokens": n, "latency_s": round(time.time() - t0, 1),
                          "finish": "length" if n >= self.max_new else "stop"}
            print(f"  generated {min(s + self.batch, len(order))}/{len(order)}", file=sys.stderr, flush=True)
        return [res[i] for i in range(len(msgs_list))]


# ----------------------------------------------------------------------------- scoring
def summarize(rows: list[dict]) -> dict:
    def rate(f, sel=None):
        xs = [r for r in rows if (sel is None or sel(r))]
        return round(sum(1 for r in xs if f(r)) / len(xs), 4) if xs else None
    refs = [r for r in rows if r.get("is_ref")]
    cmp_all = [r["check"].get("compare", {}).get("score", 0.0) if r["check"].get("render") else 0.0 for r in refs]
    cmp_ok = [r["check"]["compare"]["score"] for r in refs if r["check"].get("compare")]
    out = {
        "n": len(rows),
        "tsc": rate(lambda r: r["check"]["tsc"]),
        "run": rate(lambda r: r["check"]["exec"]),
        "valid": rate(lambda r: r["check"]["validate"]),
        "render_ok": rate(lambda r: r["check"]["ok"]),
        "n_ref": len(refs),
        "compare_mean": round(sum(cmp_all) / len(cmp_all), 4) if cmp_all else None,
        "compare_mean_when_rendered": round(sum(cmp_ok) / len(cmp_ok), 4) if cmp_ok else None,
        "mean_out_tokens": round(sum((r.get("out_tokens") or 0) for r in rows) / max(1, len(rows))),
        "truncated": sum(1 for r in rows if r.get("finish") == "length"),
        "api_errors": sum(1 for r in rows if r.get("error")),
    }
    if any("n_attempts" in r for r in rows):
        n = max(1, len(rows))
        out["mean_attempts"] = round(sum(r.get("n_attempts") or 1 for r in rows) / n, 2)
        out["mean_loop_tokens"] = round(sum(r.get("loop_tokens") or 0 for r in rows) / n)
        out["mean_cost_per_scene"] = round(sum(r.get("loop_cost") or 0 for r in rows) / n, 6)
        out["passed_on_first"] = round(sum(1 for r in rows if r.get("chosen_kind") == "sample" and r["check"].get("ok")) / n, 4)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True, help="api:<model id>, featherless:<model id>, hf:<model id or path>, or oracle:")
    ap.add_argument("--adapter", help="LoRA adapter dir (hf: models)")
    ap.add_argument("--name", required=True)
    ap.add_argument("--data", default="/var/tmp/scene-model/data")
    ap.add_argument("--splits", default="eval_iid,eval_ood,eval_hard")
    ap.add_argument("--limit", type=int, help="max prompts per split")
    ap.add_argument("--docs", action="store_true", help="append cheatsheet.md to the system prompt")
    ap.add_argument("--images", action="store_true", help="send reference images to vision-capable api models")
    ap.add_argument("--base-url", default=os.environ.get("EVAL_BASE_URL", "https://openrouter.ai/api/v1"))
    ap.add_argument("--api-key-env", default="OPENROUTER_API_KEY")
    ap.add_argument("--max-tokens", type=int, default=12000)
    ap.add_argument("--temperature", type=float, default=0.0)
    ap.add_argument("--max-cost", type=float, default=0.0, help="stop calling an api model once this many USD are spent")
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--batch", type=int, default=8, help="hf generation batch size")
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--out", default=str(HERE / "results"))
    ap.add_argument("--loop", action="store_true",
                    help="generate-check-repair: up to 3 repair turns on checker errors, then up to 4 fresh samples at --resample-temperature")
    ap.add_argument("--repair-rounds", type=int, default=3)
    ap.add_argument("--resamples", type=int, default=4)
    ap.add_argument("--resample-temperature", type=float, default=0.7)
    a = ap.parse_args()
    data = Path(a.data)
    out = Path(a.out) / a.name
    out.mkdir(parents=True, exist_ok=True)
    kind, _, mid = a.model.partition(":")
    if kind == "featherless":
        # OpenAI-compatible Featherless host; auth is FEATHERLESS_API_KEY
        a.base_url = "https://api.featherless.ai/v1"
        a.api_key_env = "FEATHERLESS_API_KEY"
        kind = "api"
    if kind == "api":
        model = ApiModel(mid, a.base_url, os.environ.get(a.api_key_env, ""), a.images, a.max_tokens, a.temperature, a.max_cost)
    elif kind == "oracle":
        model = OracleModel()
    elif kind == "hf":
        model = HfModel(mid, a.adapter, a.max_tokens, a.batch)
    else:
        sys.exit("--model must start with api:, featherless:, hf: or oracle:")
    summary = {"name": a.name, "model": a.model, "adapter": a.adapter, "docs": a.docs, "images": a.images, "loop": a.loop, "splits": {}}
    all_rows = []
    for split in a.splits.split(","):
        rows = load(data, split, a.limit)
        msgs = [prompt_messages(r, a.docs) for r in rows]
        print(f"[{split}] generating {len(rows)} replies" + (" [loop]" if a.loop else ""), file=sys.stderr, flush=True)
        recs = []
        if a.loop:
            import loop as loopmod
            def one(r, m):
                work = HERE / ".work" / f"eval-{a.name}-{split}-{r['id']}"
                g = loopmod.run_loop(model, r, m, work, repair_rounds=a.repair_rounds, resamples=a.resamples,
                                     resample_temperature=a.resample_temperature, t=0 if r.get("ref") else 0.5, width=384)
                rec = {"id": r["id"], "split": split, "tier": r.get("tier"), "hero": r.get("hero"), "is_ref": bool(r.get("ref")),
                       "prompt": r["prompt"], **{k: v for k, v in g.items()}}
                print(f"  {r['id']} attempts={g['n_attempts']} passed={g['passed']} kind={g['chosen_kind']} "
                      f"stage={loopmod.stage(g['check'])} loop_cost={g['loop_cost']}", file=sys.stderr, flush=True)
                return rec
            with ThreadPoolExecutor(a.concurrency) as ex:
                recs = list(ex.map(lambda p: one(*p), zip(rows, msgs)))
        else:
            if kind == "hf":
                gens = model.generate_many(msgs)
            else:
                with ThreadPoolExecutor(a.concurrency) as ex:
                    gens = list(ex.map(lambda p: model.generate(*p), zip(rows, msgs)))
            items = []
            for r, g in zip(rows, gens):
                code = check.extract_code(g["reply"]) if g["reply"] else "// no reply\n"
                it = {"id": r["id"], "code": code}
                if r.get("ref"):
                    it.update(ref={"png": r["ref"]["png"]}, t=0)
                items.append(it)
            res = check.check_batch(items, HERE / ".work" / f"eval-{a.name}-{split}", jobs=a.jobs, t=0.5, width=384)
            for r, g, c in zip(rows, gens, res):
                recs.append({"id": r["id"], "split": split, "tier": r.get("tier"), "hero": r.get("hero"), "is_ref": bool(r.get("ref")),
                             "prompt": r["prompt"], "check": c, **{k: v for k, v in g.items() if k != "reply"}, "reply": g["reply"]})
        with open(out / f"{split}.jsonl", "w") as f:
            for rec in recs:
                f.write(json.dumps(rec) + "\n")
        summary["splits"][split] = summarize(recs)
        all_rows += recs
        print(f"[{split}]", json.dumps(summary["splits"][split]), file=sys.stderr, flush=True)
    summary["overall"] = summarize(all_rows)
    if kind == "api":
        summary["cost_usd"] = round(model.cost, 4)
        summary["out_tokens"] = model.tokens_out
    (out / "summary.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
