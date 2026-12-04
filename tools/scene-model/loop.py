"""Inference-time generate-check-repair loop for scene-writing models.

Per prompt: sample a reply, run the existing checker (tsc, run, validate, render).
On failure, send a follow-up turn with the exact error text and ask for the full
corrected file, up to `repair_rounds` times (default 3). A reply cut off at the
token cap is a failure with a 'write a shorter complete file' message. If it
still fails, draw up to `resamples` (default 4) fresh samples at a higher
temperature and keep the first that passes, else the best by stage reached.

    python3 eval.py --model featherless:brainfish/motion-scene-coder-0.5b --loop --name tuned-0.5b-featherless-loop
"""
from __future__ import annotations
import json
from pathlib import Path

import check

REPAIR_ROUNDS = 3
RESAMPLES = 4
RESAMPLE_TEMP = 0.7
ERR_LIMIT = 1600
CODE_LIMIT = 16000


def stage(c: dict | None) -> int:
    """How far the checker got: 0 none, 1 tsc, 2 run, 3 validate, 4 render/ok."""
    if not c:
        return 0
    if not c.get("tsc"):
        return 0
    if not c.get("exec"):
        return 1
    if not c.get("validate"):
        return 2
    if not c.get("ok"):
        return 3
    return 4


def rank(c: dict | None) -> tuple:
    sc = 0.0
    if c and c.get("ok") and c.get("compare"):
        sc = float(c["compare"].get("score") or 0)
    n_err = len((c or {}).get("tsc_errors") or [])
    return (stage(c), sc, -n_err)


def format_errors(gen: dict, c: dict | None, limit: int = ERR_LIMIT) -> str:
    parts: list[str] = []
    if gen.get("finish") == "length":
        parts.append("The reply was cut off at the token cap. Write a shorter complete file.")
    if gen.get("error"):
        parts.append("API / generation error: " + str(gen["error"])[:300])
    c = c or {}
    if c.get("tsc_errors"):
        parts.append("TypeScript errors:\n" + "\n".join(c["tsc_errors"][:8]))
    elif c.get("exec_error"):
        parts.append("The file failed to run:\n" + str(c["exec_error"])[:400])
    elif c.get("validate") is False and c.get("validate_output"):
        parts.append("motion-sdk validate failed:\n" + str(c["validate_output"])[:800])
    elif c.get("render") is False:
        parts.append("Headless render failed:\n" + (c.get("render_error") or "render did not produce an image")[:400])
    elif c.get("render") and c.get("render_stddev", 1) <= 0.5:
        parts.append("The render was blank (near-zero image variance). The scene is probably empty or off-camera.")
    text = "\n\n".join(parts).strip() or "The scene did not pass the checker (type-check, run, validate, render)."
    return text[:limit]


def repair_user_message(err: str) -> str:
    return (
        "The TypeScript scene you just wrote did not pass the checker.\n\n"
        f"{err}\n\n"
        "Please reply with the full corrected TypeScript file only (a complete defineScene program). "
        "Do not explain the errors. If the previous file was cut off, write a shorter complete file "
        "that still matches the original prompt."
    )


def check_one(sid: str, reply: str, work: Path, ref: dict | None = None, t: float = 0.5, width: int = 384) -> dict:
    code = check.extract_code(reply) if reply else "// no reply\n"
    item = {"id": sid, "code": code}
    if ref:
        item["ref"] = {"png": ref["png"] if "png" in ref else ref} if isinstance(ref, dict) else {"png": ref}
        item["t"] = 0
    return check.check_batch([item], work, jobs=1, t=t, width=width)[0]


def _compact(reply: str) -> str:
    code = check.extract_code(reply) if reply else ""
    if len(code) > CODE_LIMIT:
        return code[: CODE_LIMIT // 2] + "\n/* … truncated for the repair context … */\n" + code[-(CODE_LIMIT // 2) :]
    return code or (reply or "")[:CODE_LIMIT]


def _attempt(kind: str, gen: dict, c: dict | None) -> dict:
    return {
        "kind": kind,
        "finish": gen.get("finish"),
        "out_tokens": gen.get("out_tokens") or 0,
        "cost": gen.get("cost") or 0,
        "error": gen.get("error"),
        "stage": stage(c),
        "ok": bool(c and c.get("ok")),
        "tsc": bool(c and c.get("tsc")),
        "exec": bool(c and c.get("exec")),
        "validate": bool(c and c.get("validate")),
        "render": bool(c and c.get("ok")),
    }


def run_loop(
    model,
    row: dict,
    msgs: list[dict],
    work: str | Path,
    repair_rounds: int = REPAIR_ROUNDS,
    resamples: int = RESAMPLES,
    resample_temperature: float = RESAMPLE_TEMP,
    t: float = 0.5,
    width: int = 384,
) -> dict:
    """Run the generate-check-repair loop for one prompt.

    `msgs` is the original system+user pair (the training system prompt, plus the
    user prompt). `model.generate(row, msgs, temperature=...)` must return a dict
    with reply / out_tokens / cost / finish / error.
    """
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    sid = str(row.get("id") or "scene")
    ref = row.get("ref")
    attempts: list[dict] = []
    best: dict | None = None

    def consider(kind: str, gen: dict, c: dict) -> dict:
        rec = _attempt(kind, gen, c)
        attempts.append(rec)
        out = {"gen": gen, "check": c, "attempt": rec}
        nonlocal best
        if best is None or rank(c) > rank(best["check"]):
            best = out
        return out

    def generate(conversation: list[dict], temperature=None) -> dict:
        kwargs = {}
        # ApiModel accepts an optional per-call temperature; other providers may not.
        try:
            return model.generate(row, conversation, temperature=temperature)
        except TypeError:
            return model.generate(row, conversation)

    # 1) first sample at the model's default temperature
    gen = generate(msgs)
    c = check_one(sid, gen.get("reply") or "", work, ref=ref, t=t, width=width)
    consider("sample", gen, c)

    # 2) repair rounds on a growing conversation
    chat = list(msgs)
    if gen.get("reply"):
        chat = chat + [{"role": "assistant", "content": _compact(gen["reply"])}]
    for i in range(repair_rounds):
        if best and best["check"].get("ok"):
            break
        err = format_errors(gen, c)
        chat = chat + [{"role": "user", "content": repair_user_message(err)}]
        gen = generate(chat)
        c = check_one(sid, gen.get("reply") or "", work, ref=ref, t=t, width=width)
        consider(f"repair-{i + 1}", gen, c)
        if gen.get("reply"):
            chat = chat + [{"role": "assistant", "content": _compact(gen["reply"])}]

    # 3) fresh samples at a higher temperature, original prompt only
    for i in range(resamples):
        if best and best["check"].get("ok"):
            break
        gen = generate(msgs, temperature=resample_temperature)
        c = check_one(sid, gen.get("reply") or "", work, ref=ref, t=t, width=width)
        consider(f"resample-{i + 1}", gen, c)

    chosen = best or {"gen": {"reply": ""}, "check": {"tsc": False, "exec": False, "validate": False, "render": False, "ok": False, "tsc_errors": ["no attempt"]}}
    gen, c = chosen["gen"], chosen["check"]
    loop_tokens = sum(int(a.get("out_tokens") or 0) for a in attempts)
    loop_cost = sum(float(a.get("cost") or 0) for a in attempts)
    return {
        "reply": gen.get("reply") or "",
        "out_tokens": gen.get("out_tokens") or 0,
        "cost": gen.get("cost") or 0,
        "finish": gen.get("finish"),
        "error": gen.get("error"),
        "latency_s": gen.get("latency_s"),
        "check": c,
        "attempts": attempts,
        "n_attempts": len(attempts),
        "n_repairs": sum(1 for a in attempts if str(a["kind"]).startswith("repair")),
        "n_resamples": sum(1 for a in attempts if str(a["kind"]).startswith("resample")),
        "loop_tokens": loop_tokens,
        "loop_cost": round(loop_cost, 6),
        "chosen_kind": chosen["attempt"]["kind"] if "attempt" in chosen else "sample",
        "passed": bool(c.get("ok")),
    }
