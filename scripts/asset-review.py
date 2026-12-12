#!/usr/bin/env python3
"""Score street renders of the asset library with a Gemini vision review.

  AI_GATEWAY_API_KEY=... python3 scripts/asset-review.py out.json a.png b.png ...

Each image is judged on its own (the reviewer is not told which is before or
after), `--runs` times, and the scores are averaged. Uses the Vercel AI
Gateway (AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN); the key is never printed.
"""
import argparse, base64, io, json, os, re, statistics, sys, time, urllib.error, urllib.request
from PIL import Image

URL = "https://ai-gateway.vercel.sh/v1/chat/completions"
SCORES = ["materials_textures", "geometry_detail", "lighting", "realism_film_quality"]
ASSETS = ["cars", "puddle", "characters", "trees", "facades", "street_furniture"]

PROMPT = """You are a strict senior look-development reviewer for a real-time 3D engine. Judge this ONE
rendered frame ({w}x{h}) of a street scene built from a procedural asset library. Be critical and
specific. Integer scores 1-10: 5 = acceptable engine demo, 8 = good enough for a festival short film,
10 = indistinguishable from a top studio render.

Return ONLY this JSON object:
{{
 "materials_textures": <int>,
 "geometry_detail": <int>,
 "lighting": <int>,
 "realism_film_quality": <int>,
 "assets": {{"cars": <int>, "puddle": <int>, "characters": <int>, "trees": <int>, "facades": <int>, "street_furniture": <int>}},
 "weakest": ["<specific, located weakness>", "..."],
 "top_fix": "<the single change that would most improve realism>"
}}"""


def token():
    t = os.environ.get("AI_GATEWAY_API_KEY") or os.environ.get("VERCEL_OIDC_TOKEN")
    if not t:
        sys.exit("set AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN")
    return t


def image_part(path):
    im = Image.open(path).convert("RGB")
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=95)
    url = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
    return {"type": "image_url", "image_url": {"url": url}}, im.size


def chat(model, content, retries=4):
    body = {"model": model, "messages": [{"role": "user", "content": content}],
            "max_tokens": 4000, "temperature": 0.2, "response_format": {"type": "json_object"}}
    last = None
    for attempt in range(retries):
        req = urllib.request.Request(URL, json.dumps(body).encode(),
                                     {"Authorization": "Bearer " + token(), "Content-Type": "application/json"})
        try:
            r = json.load(urllib.request.urlopen(req, timeout=300))
            txt = r["choices"][0]["message"].get("content") or ""
            txt = re.sub(r"^```(?:json)?|```$", "", txt.strip(), flags=re.M).strip()
            return json.loads(txt)
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}: {e.read()[:300].decode(errors='replace')}"
            if e.code in (401, 403):
                break
        except (json.JSONDecodeError, KeyError, urllib.error.URLError, TimeoutError) as e:
            last = f"{type(e).__name__}: {e}"
        time.sleep(4 * (attempt + 1))
    raise RuntimeError(last)


def mean(xs):
    xs = [x for x in xs if isinstance(x, (int, float))]
    return round(statistics.mean(xs), 2) if xs else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("images", nargs="+")
    ap.add_argument("--model", default="google/gemini-4-neon")
    ap.add_argument("--runs", type=int, default=3)
    a = ap.parse_args()
    report = {"model": a.model, "runs": a.runs, "images": {}}
    for path in a.images:
        part, (w, h) = image_part(path)
        runs = []
        for _ in range(a.runs):
            runs.append(chat(a.model, [{"type": "text", "text": PROMPT.format(w=w, h=h)}, part]))
        s = {k: mean([r.get(k) for r in runs]) for k in SCORES}
        s["overall"] = mean([s[k] for k in SCORES])
        s["assets"] = {k: mean([(r.get("assets") or {}).get(k) for r in runs]) for k in ASSETS}
        s["weakest"] = runs[0].get("weakest", [])
        s["top_fix"] = runs[0].get("top_fix")
        s["runs"] = runs
        report["images"][os.path.basename(path)] = s
        print(os.path.basename(path), {k: s[k] for k in SCORES + ["overall"]}, s["assets"], flush=True)
    json.dump(report, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    main()
