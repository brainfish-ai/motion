"""Harvest (description, TypeScript) pairs from the repository itself.

Sources: examples/ts/*.ts (description from the header comment or meta), the committed example
scenes (examples/**/*.json, apps/docs/examples/*.json, converted to TypeScript) with their meta or
docs caption as the description, and complete `ts` scenes in the docs. Every pair still goes
through check.py before it is kept.
"""
from __future__ import annotations
import json, re, random
from pathlib import Path
from gen_scenes import emit_ts

REPO = Path(__file__).resolve().parents[2]
MAX_CHARS = 16000


def _clean(t: str) -> str:
    return re.sub(r"\s+", " ", t).strip()


def from_examples_ts() -> list[dict]:
    out = []
    for f in sorted((REPO / "examples/ts").glob("*.ts")):
        code = f.read_text()
        m = re.match(r"\s*/\*\*(.*?)\*/", code, re.S)
        desc = ""
        if m:
            lines = [re.sub(r"^\s*\*\s?", "", l) for l in m.group(1).splitlines()]
            body = []
            for l in lines:
                if l.strip().startswith(("node ", "```", "$ ")):
                    break
                body.append(l)
            desc = _clean(" ".join(body))
        md = re.search(r'description:\s*\n?\s*"([^"]+)"', code)
        if md and len(desc) < 40:
            desc = md.group(1)
        if len(desc) < 25 or len(code) > MAX_CHARS:
            continue
        if "export default" not in code and re.search(r"export const scene\b", code):
            code = code.rstrip() + "\n\nexport default scene;\n"
        out.append(dict(id=f"h-ex-{f.stem}", source="examples/ts", prompt=f"Write this scene as a typed TypeScript file: {desc}", code=code))
    return out


def _json_pairs(path: Path, desc: str, sid: str, rng: random.Random) -> list[dict]:
    try:
        scene = json.loads(path.read_text())
    except Exception:
        return []
    scene.pop("$schema", None)
    if len(json.dumps(scene)) > 9000:
        return []
    style = rng.choice(["literal", "builders"])
    try:
        code = emit_ts(scene, style)
    except Exception:
        return []
    return [dict(id=sid, source=str(path.relative_to(REPO)), prompt=f"Write this scene as a typed TypeScript file: {desc}", code=code)]


def from_json_examples() -> list[dict]:
    rng = random.Random(3)
    out = []
    # docs examples: description from the page that embeds them
    pages = {}
    for mdx in (REPO / "apps/docs/content/docs").rglob("*.mdx"):
        t = mdx.read_text()
        d = re.search(r"^description:\s*(.+)$", t, re.M)
        for m in re.finditer(r'<Example name="([^"]+)"(?: caption="([^"]*)")?', t):
            pages[m.group(1)] = (m.group(2) or "", d.group(1).strip() if d else "")
    for f in sorted((REPO / "apps/docs/examples").glob("*.json")):
        cap, pd = pages.get(f.stem, ("", ""))
        desc = _clean(f"{cap} {pd}")
        if len(desc) < 20:
            continue
        out += _json_pairs(f, desc, f"h-docs-{f.stem}", rng)
    for f in sorted((REPO / "examples").rglob("*.json")):
        if "verify" in f.parts or f.name.endswith(("trace.json", "checks.json")):
            continue
        try:
            meta = json.loads(f.read_text()).get("meta") or {}
        except Exception:
            continue
        desc = _clean(meta.get("description", ""))
        if len(desc) < 25:
            continue
        out += _json_pairs(f, desc, f"h-json-{f.stem}", rng)
    return out


def from_docs_ts() -> list[dict]:
    out = []
    for mdx in sorted((REPO / "apps/docs/content/docs").rglob("*.mdx")):
        t = mdx.read_text()
        for i, m in enumerate(re.finditer(r"```ts\n(.*?)```", t, re.S)):
            code = m.group(1)
            if "defineScene(" not in code or "from \"@motion-sdk/scene\"" not in code or len(code) > MAX_CHARS:
                continue
            before = t[: m.start()].rstrip().splitlines()
            para = ""
            for l in reversed(before):
                if l.strip() and not l.startswith(("#", "```", "<", "import")):
                    para = _clean(l)
                    break
            if len(para) < 25:
                continue
            if "export default" not in code:
                code = code.rstrip() + "\n\nexport default scene;\n" if re.search(r"(const|let) scene\b", code) else code
            out.append(dict(id=f"h-doc-{mdx.stem}-{i}", source=str(mdx.relative_to(REPO)), prompt=f"Write this scene as a typed TypeScript file: {para}", code=code))
    return out


def harvest() -> list[dict]:
    return from_examples_ts() + from_json_examples() + from_docs_ts()


if __name__ == "__main__":
    h = harvest()
    print(len(h), "pairs")
    for x in h:
        print(x["id"], len(x["code"]), x["prompt"][:90])
