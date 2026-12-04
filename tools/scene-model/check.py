"""Check scene programs: tsc type-check, run, engine validate, headless render, img2scene compare.

Used by build_dataset.py (to keep only passing pairs) and eval.py (to score a model).

    python3 check.py file1.ts file2.ts ...        # prints one JSON result per file

Binaries: MOTION_SDK_BIN / MOTION_SDK_IMG2SCENE_BIN, else target/release in the repo,
else on PATH. Needs `npm ci` at the repo root (typescript + the workspace packages).
"""
from __future__ import annotations
import json, os, re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
TSC_OPTS = {
    "compilerOptions": {
        "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler", "lib": ["ES2022"], "types": ["node"],
        "strict": True, "noEmit": True, "skipLibCheck": True, "allowImportingTsExtensions": True,
        "erasableSyntaxOnly": True, "verbatimModuleSyntax": True,
    },
    "include": ["*.ts"],
}
ERR_RE = re.compile(r"^(?P<file>[^\s(]+)\((?P<line>\d+),(?P<col>\d+)\): error (?P<code>TS\d+): (?P<msg>.*)$")


def find_bin(name: str, env: str) -> str:
    if os.environ.get(env):
        return os.environ[env]
    for cand in (REPO / "target/release" / name, Path(os.environ.get("CARGO_TARGET_DIR", "/nonexistent")) / "release" / name):
        if cand.exists():
            return str(cand)
    p = shutil.which(name)
    if p:
        return p
    raise SystemExit(f"cannot find {name}: build it (cargo build --release -p motion-sdk-cli -p motion-sdk-img2scene) or set {env}")


def extract_code(reply: str) -> str:
    """The TypeScript from a model reply: first fenced block, else the whole text."""
    m = re.search(r"```(?:ts|typescript|tsx)?\s*\n(.*?)```", reply, re.S)
    if m:
        return m.group(1).strip() + "\n"
    m = re.search(r"```(?:ts|typescript|tsx)?\s*\n(.*)$", reply, re.S)  # unterminated fence (truncated reply)
    if m:
        return m.group(1).strip() + "\n"
    return reply.strip() + "\n"


def _tsc(work: Path) -> dict[str, list[str]]:
    (work / "tsconfig.json").write_text(json.dumps(TSC_OPTS))
    tsc = REPO / "node_modules/.bin/tsc"
    r = subprocess.run([str(tsc), "-p", str(work), "--pretty", "false"], capture_output=True, text=True, cwd=REPO, timeout=1800)
    errs: dict[str, list[str]] = {}
    if r.returncode not in (0, 2):
        raise SystemExit(f"tsc failed to run: {(r.stdout + r.stderr)[:500]}")
    for line in (r.stdout + r.stderr).splitlines():
        m = ERR_RE.match(line)
        if m:
            f = Path(m["file"]).name
            errs.setdefault(f, []).append(f"{m['code']} L{m['line']}: {m['msg']}")
    return errs


RUNNER = """
const [file, out] = process.argv.slice(1);
const mod = await import("file://" + file);
const scene = mod.default ?? mod.scene;
if (scene === undefined) throw new Error("no default export (or named `scene` export)");
const json = JSON.stringify(scene);
if (json === undefined) throw new Error("export is not JSON-serialisable");
(await import("node:fs")).writeFileSync(out, json);
"""


def _last_err(stderr: str) -> str:
    lines = [l for l in stderr.strip().splitlines() if l.strip() and not l.strip().startswith(("at ", "^", "Node.js"))]
    return (lines[-1] if lines else "failed")[:300]


def _sub(cmd, timeout, retries=1, **kw):
    """subprocess.run that turns a hang into a failed result (retried once: llvmpipe very rarely stalls)."""
    for i in range(retries + 1):
        try:
            return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, **kw)
        except subprocess.TimeoutExpired:
            if i == retries:
                return subprocess.CompletedProcess(cmd, 124, "", f"timeout after {timeout}s")


def _run_one(work: Path, sid: str, motion: str, t: float, width: int, ref: dict | None, img2scene: str | None) -> dict:
    res: dict = {"id": sid, "exec": False, "validate": False, "render": False}
    src = work / f"{sid}.ts"
    out = work / f"{sid}.json"
    try:
        r = subprocess.run(["node", "--input-type=module", "-e", RUNNER, str(src.resolve()), str(out.resolve())], capture_output=True, text=True, timeout=30, cwd=REPO)
    except subprocess.TimeoutExpired:
        res["exec_error"] = "timeout"
        return res
    if r.returncode != 0 or not out.exists():
        res["exec_error"] = _last_err(r.stderr)
        return res
    res["exec"] = True
    v = _sub([motion, "validate", str(out), "--final"], 60)
    txt = (v.stdout + v.stderr).strip()
    res["validate"] = v.returncode == 0
    res["validate_output"] = txt[:500]
    if not res["validate"]:
        return res
    png = work / f"{sid}.png"
    cmd = [motion, "render", str(out), "-t", str(t), "--width", str(width), "-o", str(png)]
    r = _sub(cmd, 60)
    if r.returncode == 0 and png.exists():
        res["render"] = True
        try:
            from PIL import Image, ImageStat
            im = Image.open(png).convert("L")
            res["render_stddev"] = round(ImageStat.Stat(im).stddev[0], 2)
        except Exception:
            pass
    else:
        res["render_error"] = (r.stderr.strip().splitlines() or [""])[-1][:300]
    if ref and res["render"] and img2scene:
        sheet = work / f"{sid}.sheet.png"
        c = _sub([img2scene, "compare", str(out), ref["png"], "--sheet", str(sheet), "--max-size", "512", "-t", str(t)], 60)
        try:
            j = json.loads(c.stdout)
            res["compare"] = {"score": j["score"], "iou": j["silhouette"].get("iou"), "iou_aligned": j["silhouette"].get("iou_aligned"),
                              "delta_e": j["palette"].get("delta_e"), "phash": j["phash"].get("similarity", j["phash"].get("score"))}
        except Exception:
            res["compare_error"] = (c.stderr.strip().splitlines() or ["bad output"])[-1][:300]
    return res


def check_batch(items: list[dict], work: str | Path, jobs: int = 8, t: float = 0.5, width: int = 384, tsc_only: bool = False) -> list[dict]:
    """items: {id, code, ref?: {png}}. Returns one result per item, in order.

    Result keys: tsc (bool), tsc_errors, exec, validate, render, compare?, ok (all of tsc+exec+validate+render).
    """
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    for old in work.glob("*"):
        if old.is_file():
            old.unlink()
    for it in items:
        (work / f"{it['id']}.ts").write_text(it["code"])
    errs = _tsc(work)
    motion = find_bin("motion-sdk", "MOTION_SDK_BIN")
    try:
        img2scene = find_bin("motion-sdk-img2scene", "MOTION_SDK_IMG2SCENE_BIN")
    except SystemExit:
        img2scene = None
    results: dict[str, dict] = {}

    def go(it):
        sid = it["id"]
        e = errs.get(f"{sid}.ts", [])
        if e or tsc_only:
            return {"id": sid, "tsc": not e, "tsc_errors": e[:8], "exec": False, "validate": False, "render": False, "ok": False}
        r = _run_one(work, sid, motion, it.get("t", t), width, it.get("ref"), img2scene)
        r["tsc"] = True
        r["tsc_errors"] = []
        r["ok"] = r["exec"] and r["validate"] and r["render"] and r.get("render_stddev", 1) > 0.5
        return r

    with ThreadPoolExecutor(jobs) as ex:
        for r in ex.map(go, items):
            results[r["id"]] = r
    return [results[it["id"]] for it in items]


if __name__ == "__main__":
    files = [Path(f) for f in sys.argv[1:]]
    items = [{"id": f.stem, "code": f.read_text()} for f in files]
    work = HERE / ".work" / "adhoc"
    for r in check_batch(items, work):
        print(json.dumps(r))
