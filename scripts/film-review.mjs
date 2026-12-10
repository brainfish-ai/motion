#!/usr/bin/env node
// Optional frame review of a film by a vision model through an AI gateway.
//
//   motion-sdk film lint film.json --render --frames frames/ --json > lint.json
//   node scripts/film-review.mjs frames/ [--lint lint.json] [--out review.md]
//
// Sends each shot's low-res frames (shot<k>-<i>.png, written by
// `film lint --frames`) with the lessons from
// apps/docs/content/docs/guides/film-making.mdx and asks for the problems the
// lint cannot measure. Needs AI_GATEWAY_API_KEY (an OpenAI-compatible gateway;
// AI_GATEWAY_URL and FILM_REVIEW_MODEL override the defaults). Without a key it
// prints that it skipped and exits 0, so CI runs it unconditionally.
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const dir = args.find((a, i) => !a.startsWith("--") && !["--lint", "--out"].includes(args[i - 1]));
const key = process.env.AI_GATEWAY_API_KEY;
const url = process.env.AI_GATEWAY_URL ?? "https://ai-gateway.vercel.sh/v1/chat/completions";
const model = process.env.FILM_REVIEW_MODEL ?? "google/gemini-2.5-flash";

if (!dir) {
  console.error("usage: node scripts/film-review.mjs <frames dir> [--lint lint.json] [--out review.md]");
  process.exit(2);
}
if (!key) {
  console.log("film review skipped: AI_GATEWAY_API_KEY is not set");
  process.exit(0);
}

const shots = new Map();
for (const f of readdirSync(dir).sort()) {
  const m = /^shot(\d+)-(\d+)\.png$/.exec(f);
  if (!m) continue;
  const k = Number(m[1]);
  if (!shots.has(k)) shots.set(k, []);
  shots.get(k).push(join(dir, f));
}
if (shots.size === 0) {
  console.error(`no shot<k>-<i>.png frames in ${dir}: run \`motion-sdk film lint --render --frames ${dir}\` first`);
  process.exit(2);
}
const lint = opt("--lint") ? JSON.parse(readFileSync(opt("--lint"), "utf8")) : null;

const lessons = `You review frames from one shot of a short 3D film. Look for:
- void: black or empty background showing past the set
- untextured: flat, untextured boxes and cones that read as placeholders
- floating: objects or characters without contact shadows, hovering over the ground
- lighting: lamps without light pools, a glowing prop that lights nothing, flat dawn light without rim light or long shadows, colour casts on grazing surfaces
- sparkles: single-pixel bright specks on walls or rough surfaces
- mirror_road: a black mirror-like road instead of wet asphalt with broken reflections
- occluded: the main subject or a key prop hidden behind geometry
- cropped: the main subject cut by the frame edge when it is not a close-up
- focus: depth of field focused past the subject
- static: a shot where nothing visibly moves
- glide: a character travelling without a walk cycle
Answer with JSON only: {"issues": [{"code": "<one of the codes above>", "note": "<what you see, one sentence>"}]}. An empty list is a good answer.`;

async function review(k, frames) {
  const known = lint?.issues?.filter((i) => i.shot === k).map((i) => i.code) ?? [];
  const content = [
    {
      type: "text",
      text: `Shot ${k}, ${frames.length} frames in order.${known.length ? ` The lint already reports: ${known.join(", ")}.` : ""}`,
    },
    ...frames.map((f) => ({
      type: "image_url",
      image_url: { url: `data:image/png;base64,${readFileSync(f).toString("base64")}` },
    })),
  ];
  const res = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: "system", content: lessons },
        { role: "user", content },
      ],
    }),
  });
  if (!res.ok) throw new Error(`shot ${k}: ${res.status} ${await res.text()}`);
  const text = (await res.json()).choices?.[0]?.message?.content ?? "";
  const json = /\{[\s\S]*\}/.exec(text);
  try {
    return JSON.parse(json?.[0] ?? "{}").issues ?? [];
  } catch {
    return [{ code: "unparsed", note: text.trim() }];
  }
}

const lines = [`## Film review (${model})`, ""];
let total = 0;
for (const [k, frames] of [...shots].sort((a, b) => a[0] - b[0])) {
  const issues = await review(k, frames);
  total += issues.length;
  lines.push(`- shot ${k}: ${issues.length ? "" : "no issues"}`);
  for (const i of issues) lines.push(`  - \`${i.code}\`: ${i.note}`);
}
lines.push("", `${total} issue(s) in ${shots.size} shot(s).`);
const md = lines.join("\n") + "\n";
process.stdout.write(md);
if (opt("--out")) writeFileSync(opt("--out"), md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
