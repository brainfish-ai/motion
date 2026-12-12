#!/usr/bin/env node
// Lays out the frames `crates/motion-sdk-export/tests/lipsync_face.rs`
// rendered at each sound of the line: one row per sound (its viseme class,
// phoneme, word and time) with the mouth from every engine side by side,
// marked green where the weights make the shape and red where they miss.
//
//   node examples/face/contact-sheet.mjs <eval dir> [out.png] [title] [runs]
//
// `runs` lists the runs to show, comma-separated (default: all); they must
// be on the same line.
//
// Needs ffmpeg on PATH (drawtext, with the bundled Inter font).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const font = join(here, "../../crates/motion-sdk-render/assets/fonts/inter-regular.ttf");
const bold = join(here, "../../crates/motion-sdk-render/assets/fonts/inter-bold.ttf");
const [dir, outPath = join(dir ?? ".", "contact-sheet.png"), title = "Lip sync per viseme", runs] = process.argv.slice(2);
if (!dir) {
  console.error("usage: node contact-sheet.mjs <eval dir> [out.png] [title] [runs]");
  process.exit(1);
}

const report = JSON.parse(readFileSync(join(dir, "eval.json"), "utf8"));
const engines = runs ? runs.split(",") : Object.keys(report);
for (const e of engines) if (!report[e]) throw new Error(`no run ${e} in ${dir}/eval.json`);
const first = report[engines[0]].samples;
if (!first.every((s) => s.frame)) throw new Error("no frames: run the test with a GPU");
const order = ["M/B/P", "F/V", "O/U", "A/E"];
const rows = first.map((s, k) => ({ s, k })).sort((a, b) => order.indexOf(a.s.viseme) - order.indexOf(b.s.viseme) || a.s.start - b.s.start);

// The mouth, as fractions of the 1920x1080 frame.
const crop = "crop=iw*0.18:ih*0.24:iw*0.33:ih*0.48";
const [W, H, L] = [400, 300, 300];
const tmp = mkdtempSync(join(tmpdir(), "sheet-"));
let n = 0;
const text = (s) => {
  const f = join(tmp, `t${n++}.txt`);
  writeFileSync(f, s);
  return f;
};
const draw = (file, size, x, y, color = "white", face = font) =>
  `drawtext=fontfile=${face}:textfile=${file}:fontsize=${size}:fontcolor=${color}:x=${x}:y=${y}`;

const inputs = [];
const graph = [];
const head = [`color=c=0x0f1114:s=${L}x70:d=1,${draw(text(title), 22, 16, 24, "white", bold)}[h0]`];
engines.forEach((e, j) => {
  const r = report[e];
  const [ok, all] = Object.values(r.visemes).reduce(([a, b], [x, y]) => [a + x, b + y], [0, 0]);
  const t = text(`${ok}/${all} shapes, jawOpen vs energy r = ${r.r_jaw_open_energy.toFixed(2)}`);
  head.push(`color=c=0x0f1114:s=${W}x70:d=1,${draw(text(e), 22, 16, 10, "white", bold)},${draw(t, 18, 16, 42, "0xb8bec9")}[h${j + 1}]`);
});
graph.push(...head, `[h0]${engines.map((_, j) => `[h${j + 1}]`).join("")}hstack=inputs=${engines.length + 1}[head]`);

rows.forEach(({ s, k }, r) => {
  const label = [
    `color=c=0x15171b:s=${L}x${H}:d=1`,
    draw(text(s.viseme), 40, 20, 30, "white", bold),
    draw(text(`"${s.phone}" in "${s.word}"`), 24, 20, 100),
    draw(text(`${s.start.toFixed(2)}-${s.end.toFixed(2)} s`), 22, 20, 140, "0xb8bec9"),
  ].join(",");
  graph.push(`${label}[l${r}]`);
  engines.forEach((e, j) => {
    const x = report[e].samples[k];
    inputs.push("-i", join(dir, x.frame));
    const i = inputs.length / 2 - 1;
    const color = x.ok ? "0x3ccf6e" : "0xe5484d";
    const note = text(`${x.ok ? "ok" : "miss"}  jaw ${x.jaw_open.toFixed(2)}  round ${x.round.toFixed(2)}  lip ${x.roll_lower.toFixed(2)}  press ${x.press.toFixed(2)}`);
    graph.push(
      `[${i}:v]${crop},scale=${W}:${H},drawbox=x=0:y=0:w=${W}:h=8:color=${color}:t=fill,drawbox=x=0:y=${H - 34}:w=${W}:h=34:color=black@0.55:t=fill,${draw(note, 17, 10, H - 26)}[c${r}_${j}]`,
    );
  });
  graph.push(`[l${r}]${engines.map((_, j) => `[c${r}_${j}]`).join("")}hstack=inputs=${engines.length + 1}[row${r}]`);
});
graph.push(`[head]${rows.map((_, r) => `[row${r}]`).join("")}vstack=inputs=${rows.length + 1}[out]`);

execFileSync("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", graph.join(";"), "-map", "[out]", "-frames:v", "1", outPath]);
console.log(`${outPath}: ${rows.length} sounds x ${engines.length} engines`);
