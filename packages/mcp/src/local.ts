/**
 * Tools that only run on the user's own machine: they execute scene code or
 * start the native `motion-sdk` CLI (headless wgpu render, MP4/GIF export,
 * the img2scene plugin) or an image-to-3D backend. The remote server never
 * registers them.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, posix, resolve } from "node:path";
import type { Content } from "./content.ts";

export interface LocalOptions {
  /** `motion-sdk` binary (default `$MOTION_SDK_BIN`, else `motion-sdk` on PATH). */
  bin?: string;
  /** Where renders and builds are written (default `$MOTION_MCP_OUT`, else `<tmp>/motion-mcp`). */
  outDir?: string;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function run(bin: string, args: string[], o: { timeout?: number; env?: NodeJS.ProcessEnv; cwd?: string; input?: string } = {}): Promise<RunResult> {
  return new Promise((resolveRun) => {
    const child = execFile(bin, args, { timeout: o.timeout ?? 120_000, maxBuffer: 256 << 20, env: o.env ?? process.env, cwd: o.cwd }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === "number" ? (error as { code: number }).code : null) : 0;
      resolveRun({ code, stdout: String(stdout), stderr: String(stderr) || (error && code === null ? error.message : "") });
    });
    if (o.input !== undefined) child.stdin?.end(o.input);
  });
}

/** Find an executable by name on PATH (or check an explicit path). */
export function which(name: string): string | undefined {
  if (name.includes("/")) return existsSync(name) ? name : undefined;
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const f = join(dir, name);
    if (dir && existsSync(f)) return f;
  }
  return undefined;
}

export function motionBin(o: LocalOptions): string | undefined {
  return which(o.bin ?? process.env.MOTION_SDK_BIN ?? "motion-sdk");
}

export async function outDir(o: LocalOptions): Promise<string> {
  const dir = resolve(o.outDir ?? process.env.MOTION_MCP_OUT ?? join(tmpdir(), "motion-mcp"));
  await mkdir(dir, { recursive: true });
  return dir;
}

let counter = 0;
export function stamp(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;
}

/** Resolve an output path the caller named, or make one in the out dir. */
export async function outPath(o: LocalOptions, requested: string | undefined, prefix: string, ext: string): Promise<string> {
  if (requested) {
    const p = resolve(requested);
    await mkdir(dirname(p), { recursive: true });
    return p;
  }
  return join(await outDir(o), `${stamp(prefix)}.${ext}`);
}

/**
 * A scene on disk for the CLI: an existing path (kept, so relative asset
 * paths resolve), or JSON written to the out dir.
 */
export async function sceneFile(o: LocalOptions, scene: { path?: string; json?: string }): Promise<string> {
  if (scene.path) {
    const p = resolve(scene.path);
    if (!existsSync(p)) throw new Error(`scene file not found: ${p}`);
    return p;
  }
  if (!scene.json) throw new Error("pass `scene` (JSON) or `scenePath`");
  const p = join(await outDir(o), `${stamp("scene")}.json`);
  await writeFile(p, scene.json);
  return p;
}

// ---------------------------------------------------------------------------
// build_scene: bundle the TS (esbuild, imports resolved to the bundled
// @motion-sdk/scene sources) and run it in a child Node process.

export interface BuildResult {
  json: string;
  ms: number;
  logs: string;
}

export async function buildScene(content: Content, code: string, files: Record<string, string> = {}, o: { timeoutMs?: number; cwd?: string } = {}): Promise<BuildResult> {
  const t0 = Date.now();
  const esbuild = await import("esbuild");
  const virtual = new Map<string, string>(Object.entries(content.vendor));
  for (const [name, text] of Object.entries(files)) virtual.set(posix.resolve("/", name), text);
  virtual.set("/scene.ts", code);
  virtual.set("/__entry__.ts", [
    `import * as m from "/scene.ts";`,
    `const s = (m as any).default ?? (m as any).scene;`,
    `if (!s || typeof s !== "object") { console.error("scene.ts must export the scene as \`default\` or \`scene\`"); process.exit(3); }`,
    `await (await import("node:fs/promises")).writeFile(process.env.MOTION_MCP_SCENE_OUT!, JSON.stringify(s));`,
  ].join("\n"));
  const out = await esbuild.build({
    entryPoints: ["/__entry__.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node22",
    logLevel: "silent",
    plugins: [{
      name: "motion-virtual",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          if (content.modules[args.path]) return { path: content.modules[args.path], namespace: "motion" };
          if (args.path.startsWith("/") && virtual.has(args.path)) return { path: args.path, namespace: "motion" };
          if (args.path.startsWith(".") && (args.namespace === "motion" || args.importer === "")) {
            const p = posix.resolve(posix.dirname(args.importer || "/scene.ts"), args.path);
            if (virtual.has(p)) return { path: p, namespace: "motion" };
            return { errors: [{ text: `cannot import ${args.path}: pass it in \`files\` (only @motion-sdk/scene, its subpaths, @motion-sdk/plugin-img2scene and node: builtins resolve)` }] };
          }
          if (args.path.startsWith("node:")) return { path: args.path, external: true };
          return { errors: [{ text: `cannot import ${args.path}: only @motion-sdk/scene, its subpaths, @motion-sdk/plugin-img2scene, files passed in \`files\` and node: builtins resolve` }] };
        });
        b.onLoad({ filter: /.*/, namespace: "motion" }, (args) => ({ contents: virtual.get(args.path)!, loader: args.path.endsWith(".json") ? "json" : "ts" }));
      },
    }],
  }).catch((e: { errors?: { text: string; location?: { file: string; line: number; column: number } | null }[] }) => {
    const msg = (e.errors ?? []).map((x) => `${x.location ? `${x.location.file.replace(/^\//, "")}:${x.location.line}:${x.location.column + 1} ` : ""}${x.text}`).join("\n");
    throw new Error(`build failed:\n${msg || String(e)}`);
  });
  const dir = await mkdtemp(join(tmpdir(), "motion-mcp-build-"));
  try {
    const entry = join(dir, "scene.mjs");
    const result = join(dir, "scene.json");
    await writeFile(entry, out.outputFiles[0].text);
    const r = await run(process.execPath, ["--no-warnings", entry], { timeout: o.timeoutMs ?? 30_000, cwd: o.cwd ?? dir, env: { ...process.env, MOTION_MCP_SCENE_OUT: result } });
    if (r.code !== 0 || !existsSync(result)) throw new Error(`scene.ts failed to run (exit ${r.code ?? "timeout"}):\n${(r.stderr || r.stdout).trim().slice(-4000)}`);
    return { json: await readFile(result, "utf8"), ms: Date.now() - t0, logs: (r.stdout + r.stderr).trim().slice(-2000) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Renders through the native CLI.

export async function renderStill(o: LocalOptions, scene: string, a: { t?: number; width?: number; height?: number; out?: string }): Promise<{ path: string; bytes: number; log: string }> {
  const bin = motionBin(o);
  if (!bin) throw new Error("render needs the motion-sdk CLI: build it with `cargo build --release -p motion-sdk-cli` and set MOTION_SDK_BIN (or put it on PATH)");
  const out = await outPath(o, a.out, "still", "png");
  const args = ["render", scene, "--t", String(a.t ?? 0), "-o", out];
  if (a.width) args.push("--width", String(a.width));
  if (a.height) args.push("--height", String(a.height));
  const r = await run(bin, args, { timeout: 180_000 });
  if (r.code !== 0 || !existsSync(out)) throw new Error(`motion-sdk render failed: ${(r.stderr || r.stdout).trim().slice(-2000)}`);
  return { path: out, bytes: (await stat(out)).size, log: (r.stdout + r.stderr).trim() };
}

/** The 2x2 inspection sheet (front, right, top, three-quarter) from `motion-sdk studio`. */
export async function studioPreview(o: LocalOptions, scene: string, a: { t?: number; size?: number; labels?: boolean; out?: string }): Promise<{ path: string; bytes: number; summary: unknown }> {
  const bin = motionBin(o);
  if (!bin) throw new Error("studio_preview needs the motion-sdk CLI: build it with `cargo build --release -p motion-sdk-cli` and set MOTION_SDK_BIN (or put it on PATH)");
  const out = await outPath(o, a.out, "studio", "png");
  const size = String(a.size ?? 768);
  const args = ["studio", scene, "--t", String(a.t ?? 0), "-o", out, "--width", size, "--height", size, "--json"];
  if (a.labels === false) args.push("--no-labels");
  const r = await run(bin, args, { timeout: 180_000 });
  if (r.code !== 0 || !existsSync(out)) throw new Error(`motion-sdk studio failed: ${(r.stderr || r.stdout).trim().slice(-2000)}`);
  return { path: out, bytes: (await stat(out)).size, summary: parseSummary(r.stdout) };
}

/** The scene evaluated at `t` as a binary glTF file, from `motion-sdk glb`. */
export async function exportGlb(o: LocalOptions, scene: string, a: { t?: number; out?: string }): Promise<{ path: string; bytes: number; summary: unknown }> {
  const bin = motionBin(o);
  if (!bin) throw new Error("export_glb needs the motion-sdk CLI: build it with `cargo build --release -p motion-sdk-cli` and set MOTION_SDK_BIN (or put it on PATH)");
  const out = await outPath(o, a.out, "scene", "glb");
  const r = await run(bin, ["glb", scene, "--t", String(a.t ?? 0), "-o", out, "--json"], { timeout: 180_000 });
  if (r.code !== 0 || !existsSync(out)) throw new Error(`motion-sdk glb failed: ${(r.stderr || r.stdout).trim().slice(-2000)}`);
  return { path: out, bytes: (await stat(out)).size, summary: parseSummary(r.stdout) };
}

function parseSummary(stdout: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch {
    return stdout.trim();
  }
}

export async function renderVideo(o: LocalOptions, scene: string, a: { format?: "mp4" | "gif"; preset?: string; export?: string; width?: number; height?: number; fps?: number; start?: number; duration?: number; out?: string }): Promise<{ path: string; bytes: number; log: string }> {
  const bin = motionBin(o);
  if (!bin) throw new Error("render needs the motion-sdk CLI: build it with `cargo build --release -p motion-sdk-cli` and set MOTION_SDK_BIN (or put it on PATH)");
  const format = a.format ?? "mp4";
  const out = await outPath(o, a.out, "video", format);
  const args = ["render", scene, "-o", out, "--format", format, "--no-loop-check"];
  if (a.export) args.push("--export", a.export);
  else args.push("--preset", a.preset ?? (format === "gif" ? "x_gif" : "x_1x1"));
  for (const [flag, v] of [["--width", a.width], ["--height", a.height], ["--fps", a.fps], ["--start", a.start], ["--duration", a.duration]] as const) {
    if (v !== undefined) args.push(flag, String(v));
  }
  const r = await run(bin, args, { timeout: 15 * 60_000 });
  if (r.code !== 0 || !existsSync(out)) throw new Error(`motion-sdk render failed: ${(r.stderr || r.stdout).trim().slice(-2000)}`);
  return { path: out, bytes: (await stat(out)).size, log: (r.stdout + r.stderr).trim() };
}

/** `motion-sdk verify scene checks --json`: the report, whether it passed or not. */
export async function verifyCold(o: LocalOptions, scene: string, checks: string, a: { fps?: number } = {}): Promise<{ report: unknown; ms: number }> {
  const bin = motionBin(o);
  if (!bin) throw new Error("verify needs the motion-sdk CLI: build it with `cargo build --release -p motion-sdk-cli` and set MOTION_SDK_BIN (or put it on PATH)");
  const file = join(await outDir(o), `${stamp("checks")}.json`);
  await writeFile(file, checks);
  const t0 = Date.now();
  try {
    const args = ["verify", scene, file, "--json"];
    if (a.fps) args.push("--fps", String(a.fps));
    const r = await run(bin, args, { timeout: 180_000 });
    try {
      return { report: JSON.parse(r.stdout), ms: Date.now() - t0 };
    } catch {
      throw new Error(`motion-sdk verify failed: ${(r.stderr || r.stdout).trim().slice(-2000)}`);
    }
  } finally {
    await rm(file, { force: true });
  }
}

// ---------------------------------------------------------------------------
// Self-check through the native CLI (CPU only, no GPU).

/** A trimmed view of the CLI's `SelfCheckReport` (schema/self-check.schema.json). */
export interface SelfCheck {
  ok: boolean;
  summary: { parts: number; triangles: number; watertight: number; open: number; in_frame: number; errors: number; warnings: number };
  diagnostics: { severity: string; code: string; path: string; node?: string; other?: string; message: string; suggested_fix: string; patch?: unknown[] }[];
  parts: unknown[];
  [key: string]: unknown;
}

export async function selfCheck(o: LocalOptions, scene: string, a: { t?: number; focus?: string[] } = {}): Promise<SelfCheck> {
  const bin = motionBin(o);
  if (!bin) throw new Error("check needs the motion-sdk CLI: build it with `cargo build --release -p motion-sdk-cli` and set MOTION_SDK_BIN (or put it on PATH)");
  const args = ["check", scene, "--json", "--t", String(a.t ?? 0)];
  if (a.focus?.length) args.push("--focus", a.focus.join(","));
  const r = await run(bin, args, { timeout: 120_000 });
  try {
    return JSON.parse(r.stdout) as SelfCheck;
  } catch {
    throw new Error(`motion-sdk check failed: ${(r.stderr || r.stdout).trim().slice(-2000)}`);
  }
}

/** Diagnostics one per line with their fix and patch, then the totals. */
export function formatSelfCheck(r: SelfCheck): string {
  const lines = r.diagnostics.map((d) => {
    const who = d.node ? ` ${d.node}${d.other ? ` / ${d.other}` : ""}` : "";
    const patch = d.patch?.length ? `\n  patch: ${JSON.stringify(d.patch)}` : "";
    return `${d.severity} ${d.code}${who} at ${d.path || "/"}: ${d.message}\n  fix: ${d.suggested_fix}${patch}`;
  });
  const s = r.summary;
  lines.push(`Self-check ${r.ok ? "ok" : "failed"}: ${s.parts} parts, ${s.triangles} triangles, ${s.watertight} watertight, ${s.open} open, ${s.in_frame} in frame; ${s.errors} errors, ${s.warnings} warnings.`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// img2scene.

export async function img2sceneCompare(o: LocalOptions, scene: string, reference: string, a: { t?: number; sheet?: string }): Promise<{ report: unknown; sheet: string }> {
  const bin = motionBin(o);
  if (!bin) throw new Error("img2scene compare needs the motion-sdk CLI and the motion-sdk-img2scene plugin: `cargo build --release -p motion-sdk-cli -p motion-sdk-img2scene`, then set MOTION_SDK_BIN");
  const ref = resolve(reference);
  if (!existsSync(ref)) throw new Error(`reference image not found: ${ref}`);
  const sheet = await outPath(o, a.sheet, "compare", "png");
  const r = await run(bin, ["img2scene", "compare", scene, ref, "--t", String(a.t ?? 0), "--sheet", sheet], { timeout: 180_000 });
  if (r.code !== 0) throw new Error(`motion-sdk img2scene compare failed: ${(r.stderr || r.stdout).trim().slice(-2000)}`);
  let report: unknown;
  try {
    report = JSON.parse(r.stdout);
  } catch {
    report = r.stdout.trim();
  }
  return { report, sheet };
}

/** Whether an image-to-3D backend is configured (the same env vars as the img2scene plugin's mesh mode). */
export function meshBackend(): { kind: "command" | "endpoint"; value: string } | undefined {
  if (process.env.MOTION_IMG2MESH_CMD) return { kind: "command", value: process.env.MOTION_IMG2MESH_CMD };
  if (process.env.MOTION_IMG2MESH_URL) return { kind: "endpoint", value: process.env.MOTION_IMG2MESH_URL };
  return undefined;
}

/** Run the configured backend: `<command> <image> <out.glb>`, or POST the image to the endpoint and save the GLB. */
export async function imageToMesh(o: LocalOptions, image: string, out?: string): Promise<{ glb: string; bytes: number; ms: number; backend: string }> {
  const backend = meshBackend();
  if (!backend) throw new Error("no image-to-3D backend: set MOTION_IMG2MESH_CMD or MOTION_IMG2MESH_URL");
  const src = resolve(image);
  if (!existsSync(src)) throw new Error(`image not found: ${src}`);
  const glb = await outPath(o, out, "mesh", "glb");
  const t0 = Date.now();
  if (backend.kind === "command") {
    const [bin, ...args] = backend.value.trim().split(/\s+/);
    const r = await run(bin, [...args, src, glb], { timeout: 20 * 60_000 });
    if (r.code !== 0 || !existsSync(glb)) throw new Error(`image-to-3D command failed: ${(r.stderr || r.stdout).trim().split("\n").slice(-3).join(" ")}`);
  } else {
    const headers: Record<string, string> = { "content-type": src.toLowerCase().endsWith(".jpg") || src.toLowerCase().endsWith(".jpeg") ? "image/jpeg" : "image/png" };
    if (process.env.MOTION_IMG2MESH_TOKEN) headers.authorization = `Bearer ${process.env.MOTION_IMG2MESH_TOKEN}`;
    const res = await fetch(backend.value, { method: "POST", headers, body: await readFile(src), signal: AbortSignal.timeout(20 * 60_000) });
    if (!res.ok) throw new Error(`image-to-3D endpoint returned ${res.status}`);
    await writeFile(glb, new Uint8Array(await res.arrayBuffer()));
  }
  return { glb, bytes: (await stat(glb)).size, ms: Date.now() - t0, backend: backend.kind };
}

