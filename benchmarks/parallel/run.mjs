// Before/after timings for parallel native work and the self-check.
//
//   node benchmarks/parallel/run.mjs --base <old motion-sdk> [--head target/release/motion-sdk]
//        [--base-ref main] [--runs 5] [--only still,png-seq] [--slow] [--md out.md]
//
// Each case runs as `base` (the old binary, or the old script from
// --base-ref), `head --jobs 1` and `head` (one thread per core), after one
// warm-up run each. It prints median and p95 wall time in ms, the speedups,
// and whether the outputs are byte-identical across all three.

import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpus } from "node:os"
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i < 0 ? fallback : argv[i + 1]
}
const base = flag("base")
const head = path.resolve(repo, flag("head", "target/release/motion-sdk"))
const baseRef = flag("base-ref", "main")
const runs = Number(flag("runs", "5"))
const only = flag("only")?.split(",")
const slow = argv.includes("--slow")
const md = flag("md")
if (!base || !existsSync(base) || !existsSync(head)) {
  console.error("usage: node benchmarks/parallel/run.mjs --base <old motion-sdk> [--head <new motion-sdk>] [--runs N]")
  process.exit(2)
}

const scratch = path.join(repo, "target/bench-parallel")
rmSync(scratch, { recursive: true, force: true })
mkdirSync(scratch, { recursive: true })

const mcpBuild = path.join(repo, "packages/mcp/scripts/build.mjs")
const mcpBuildBase = path.join(repo, "packages/mcp/scripts/.build-base.mjs")
const mcpContent = path.join(repo, "packages/mcp/dist/content.json")

// `run(bin, jobs, out)` returns [command, args]; `output(out)` is what to compare.
const cases = [
  {
    id: "still",
    what: "night-street still, 1280x720 (asset resolve, texture decode, model parse, mesh build, one frame)",
    run: (bin, jobs, out) => [bin, ["render", "examples/night-street.json", "--t", "1", "--width", "1280", "-o", `${out}.png`, ...jobs]],
    output: (out) => `${out}.png`,
  },
  {
    id: "png-seq",
    what: "viral-x-loop x_square, 1 s png-sequence (30 frames, 1080x1080)",
    run: (bin, jobs, out) => [bin, ["render", "examples/viral-x-loop.json", "--export", "x_square", "--format", "png-sequence", "--duration", "1", "--no-loop-check", "-o", out, ...jobs]],
    output: (out) => out,
  },
  {
    id: "controlnet",
    what: "controlnet-bvh-demo, all passes, 1 s at 640x360",
    run: (bin, jobs, out) => [bin, ["render", "examples/controlnet-bvh-demo.json", "--controlnet", "all", "--format", "png-sequence", "--duration", "1", "--width", "640", "-o", out, ...jobs]],
    output: (out) => out,
  },
  {
    id: "assets-check",
    what: "motion-sdk assets check (every library asset)",
    run: (bin, jobs) => [bin, ["assets", "check", ...jobs]],
  },
  {
    id: "assets-build",
    what: "motion-sdk assets build (every manifest and the index)",
    run: (bin, jobs) => [bin, ["assets", "build", ...jobs]],
    output: () => path.join(repo, "assets/library"),
  },
  {
    id: "mcp-content",
    what: "MCP content build (55 typed examples in child processes)",
    run: (bin, jobs) => [process.execPath, [bin === base ? mcpBuildBase : mcpBuild, "--content-only", ...jobs]],
    output: () => mcpContent,
  },
  ...[
    ["check-small", "examples/viral-x-loop.json", "self-check, viral-x-loop (motion graphics, few meshes)"],
    ["check-medium", "examples/night-street.json", "self-check, night-street (library assets resolved, ~100 parts)"],
    ["check-large", path.join(scratch, "grid.json"), "self-check, generated 3,000 props with 600 distinct meshes (1.35 M triangles)"],
  ].map(([id, scene, what]) => ({
    id,
    what,
    headOnly: true,
    run: (bin, jobs, out) => [bin, ["check", scene, "--json", ...jobs], `${out}.json`],
    output: (out) => `${out}.json`,
  })),
  {
    id: "thumbnails",
    what: "motion-sdk assets thumbnails --force (every library thumbnail)",
    slow: true,
    run: (bin, jobs) => [bin, ["assets", "thumbnails", "--force", ...jobs]],
  },
].filter((c) => (only ? only.includes(c.id) : !c.slow || slow))

// The same grid as the in-process bench's large scene.
const grid = { camera: { position: [0, 60, 85], target: [0, 0, 0], fov: 45 }, ground: { y: 0 }, nodes: {
  floor: { mesh: { geometry: { box: { size: [86, 0.2, 86] } } }, transform: { position: [0, -0.1, 0] } },
} }
for (let i = 0, side = 55; i < 3000; i++) {
  const x = (i % side) * 1.5 - side * 0.75 - (i % 23 === 5 ? 0.9 : 0)
  const z = Math.floor(i / side) * 1.5 - side * 0.75
  const lift = i % 17 === 3 ? 0.2 : 0
  const r = 0.4 + (i % 97) * 0.001 + Math.floor(i / 97) * 0.0001
  grid.nodes[`p${i}`] = i < 600
    ? { mesh: { geometry: { sphere: { radius: r, segments: 48 } } }, transform: { position: [x, r + lift, z] } }
    : { mesh: { geometry: { box: { size: [1, 1, 1] } } }, transform: { position: [x, 0.5 + lift, z] } }
}
writeFileSync(path.join(scratch, "grid.json"), JSON.stringify(grid))

const hashOf = (p) => {
  if (!p || !existsSync(p)) return null
  const h = createHash("sha256")
  const walk = (q) => {
    if (statSync(q).isDirectory()) {
      for (const f of readdirSync(q).sort()) {
        if (f === "thumbnails") continue
        h.update(f)
        walk(path.join(q, f))
      }
    } else h.update(readFileSync(q))
  }
  walk(p)
  return h.digest("hex").slice(0, 12)
}

const env = { ...process.env }
delete env.RAYON_NUM_THREADS
const time = ([cmd, args, stdout]) => {
  const fd = stdout ? openSync(stdout, "w") : "ignore"
  const start = process.hrtime.bigint()
  const r = spawnSync(cmd, args, { cwd: repo, stdio: ["ignore", fd, "pipe"], env })
  if (stdout) closeSync(fd)
  const ms = Number(process.hrtime.bigint() - start) / 1e6
  // `assets check` and `check` exit 1 when they find problems.
  if (r.status !== 0 && !(cmd !== process.execPath && (args[0] === "check" || (args[0] === "assets" && args[1] === "check")))) {
    throw new Error(`${cmd} ${args.join(" ")} exited ${r.status}: ${r.stderr}`)
  }
  return ms
}

const stats = (ms) => {
  const s = [...ms].sort((a, b) => a - b)
  const at = (q) => s[Math.round((s.length - 1) * q)]
  return { median: at(0.5), p95: at(0.95) }
}

// Particle thumbnails don't render byte for byte from run to run, so a
// forced thumbnail run would leave the library dirty; put it back.
const libraryClean = execFileSync("git", ["status", "--porcelain", "assets/library"], { cwd: repo }).length === 0
writeFileSync(mcpBuildBase, execFileSync("git", ["show", `${baseRef}:packages/mcp/scripts/build.mjs`], { cwd: repo }))
const cores = cpus().length
const rows = []
try {
  for (const c of cases) {
    const variants = [
      ["base", base, []],
      ["head --jobs 1", head, ["--jobs", "1"]],
      [`head (${cores} threads)`, head, []],
    ]
    const n = c.slow ? 1 : runs
    const result = variants.map(([name, bin, jobs], v) => {
      if (c.headOnly && v === 0) return { name, median: NaN, p95: NaN, hash: null }
      const out = path.join(scratch, `${c.id}-${["base", "head-1", "head"][v]}`)
      const cmd = c.run(bin, jobs, out)
      if (!c.slow) time(cmd)
      const ms = Array.from({ length: n }, () => time(cmd))
      const hash = hashOf(c.output?.(out))
      process.stderr.write(`${c.id} / ${name}: ${ms.map((x) => x.toFixed(0)).join(", ")} ms\n`)
      return { name, cmd, ...stats(ms), hash }
    })
    const hashes = result.filter((r) => r.cmd).map((r) => r.hash)
    const same = hashes[0] === null ? "n/a" : hashes.every((h) => h === hashes[0]) ? "yes" : `no (${hashes.join(" / ")})`
    rows.push({ c, result, same, n })
  }
} finally {
  rmSync(mcpBuildBase, { force: true })
  if (libraryClean) execFileSync("git", ["checkout", "--", "assets/library"], { cwd: repo })
}

const fmt = (x) => (Number.isNaN(x) ? "n/a" : x >= 100 ? x.toFixed(0) : x.toFixed(1))
const speed = (a, b) => (Number.isNaN(a) ? "n/a" : `${(a / b).toFixed(2)}x`)
const lines = [
  `${cores} cores (${cpus()[0].model}), ${runs} runs after one warm-up (thumbnails: 1 run). Wall time in ms.`,
  "",
  "| case | base median / p95 | head --jobs 1 median / p95 | head median / p95 | speedup vs base | speedup vs 1 thread | identical output |",
  "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
  ...rows.map(({ c, result: [b, one, all], same }) =>
    `| ${c.id} | ${fmt(b.median)} / ${fmt(b.p95)} | ${fmt(one.median)} / ${fmt(one.p95)} | ${fmt(all.median)} / ${fmt(all.p95)} | ${speed(b.median, all.median)} | ${speed(one.median, all.median)} | ${same} |`),
  "",
  ...rows.map(({ c, result }) => {
    const [cmd, args] = result[2].cmd
    const shown = [cmd === process.execPath ? "node" : "motion-sdk", ...args.map((a) => (a.startsWith(repo) ? path.relative(repo, a) : a))]
    return `- **${c.id}**: ${c.what}. \`${shown.join(" ")}\``
  }),
]
console.log(lines.join("\n"))
if (md) writeFileSync(md, lines.join("\n") + "\n")
