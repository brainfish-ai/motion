#!/usr/bin/env node
// Times the TypeScript BSP booleans (packages/scene/src/model/csg.ts) on the
// scenes `examples/csg_report.rs` writes to target/csg-bench/cases.json, and
// writes target/csg-bench/ts.json for the report's csg.ts column.
//
//   cargo run --release -p motion-sdk-csg --example csg_report -- --no-bsp
//   node crates/motion-sdk-csg/scripts/csg-ts-bench.mjs [--timeout 60] [--only cad]
//   cargo run --release -p motion-sdk-csg --example csg_report
//
// Each case runs in its own Node process (a deep BSP can exhaust the stack
// or run for minutes) and is cut off after --timeout seconds. Times are
// sampled like the Rust report: one warm-up run, then the median of at
// least 15 runs and 0.5 s (a run over 1 s is reported alone). `ok`
// means every polygon edge is matched by exactly one opposite edge (closed,
// consistently wound, no T-junctions) and the volume is positive.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const dir = join(root, "target/csg-bench");
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const toPoly = (leaf) => ({ verts: leaf.verts, faces: leaf.faces });

async function child(key) {
  const csg = await import(pathToFileURL(join(root, "packages/scene/src/model/csg.ts")).href);
  const cases = JSON.parse(readFileSync(join(dir, "cases.json"), "utf8"));
  const expr = cases[key];
  const evaluate = (e) => {
    if (e.leaf) return toPoly(e.leaf);
    if (e.op) {
      const f = { union: csg.union, difference: csg.subtract, intersection: csg.intersect }[e.op];
      return f(evaluate(e.a), evaluate(e.b));
    }
    if (e.union_all) return e.union_all.map(evaluate).reduce((a, b) => csg.union(a, b));
    if (e.diff_all) {
      const [base, ...cutters] = e.diff_all.map(evaluate);
      return cutters.reduce((a, b) => csg.subtract(a, b), base);
    }
    throw new Error("unknown expression");
  };
  // The same sampling as `time` in examples/csg_report.rs.
  let t = performance.now();
  let out = evaluate(expr);
  const first = performance.now() - t;
  const runs = [];
  if (first > 1000) {
    runs.push(first);
  } else {
    const start = performance.now();
    for (;;) {
      t = performance.now();
      out = evaluate(expr);
      runs.push(performance.now() - t);
      const spent = performance.now() - start;
      if (runs.length >= 1000 || (runs.length >= 15 && spent >= 500) || (runs.length >= 3 && spent >= 2000)) break;
    }
  }
  runs.sort((a, b) => a - b);
  const triangles = out.faces.reduce((n, f) => n + Math.max(f.length - 2, 0), 0);
  process.stdout.write(JSON.stringify({ ms: runs[runs.length >> 1], triangles, ok: watertight(out) }));
}

function watertight({ verts, faces }) {
  const n = verts.length;
  const edges = new Map();
  let volume = 0;
  for (const f of faces) {
    if (f.length < 3) return false;
    for (let k = 0; k < f.length; k++) {
      const key = f[k] * n + f[(k + 1) % f.length];
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    const [ox, oy, oz] = verts[f[0]];
    for (let k = 1; k + 1 < f.length; k++) {
      const [ax, ay, az] = verts[f[k]];
      const [bx, by, bz] = verts[f[k + 1]];
      volume += ox * (ay * bz - az * by) - oy * (ax * bz - az * bx) + oz * (ax * by - ay * bx);
    }
  }
  for (const [key, count] of edges) {
    const a = Math.floor(key / n);
    const b = key - a * n;
    if (count !== 1 || edges.get(b * n + a) !== 1) return false;
  }
  return faces.length > 0 && volume > 0;
}

function parent() {
  const timeout = Number(arg("--timeout") ?? 60) * 1000;
  const only = arg("--only");
  const cases = JSON.parse(readFileSync(join(dir, "cases.json"), "utf8"));
  const lines = [];
  for (const key of Object.keys(cases)) {
    if (only && !key.startsWith(`${only}/`)) continue;
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--case", key], {
      timeout,
      encoding: "utf8",
      maxBuffer: 1 << 20,
    });
    let result;
    if (r.status === 0 && r.stdout) {
      result = r.stdout.trim();
    } else {
      const err = r.stderr || "";
      const failed =
        r.error?.code === "ETIMEDOUT"
          ? `> ${timeout / 1000} s`
          : /heap out of memory/.test(err)
            ? "out of memory"
            : /Maximum call stack/.test(err)
              ? "stack overflow"
              : "crashed";
      result = JSON.stringify({ failed });
    }
    console.error(`${key}: ${result}`);
    lines.push(`${JSON.stringify(key)}:${result}`);
  }
  writeFileSync(join(dir, "ts.json"), `{\n${lines.join(",\n")}\n}\n`);
  console.error(`wrote ${join(dir, "ts.json")}`);
}

const key = arg("--case");
if (key) await child(key);
else parent();
