/**
 * @motion-sdk/scene/verify: run `motion-sdk verify` from Node and get the
 * typed report back, custom checks included. Node only (it starts the
 * native CLI); the builders (`checks`, `expect`, `custom`) come from
 * `@motion-sdk/scene`.
 *
 * ```ts
 * import { checks, custom, expect } from "@motion-sdk/scene";
 * import { verify, formatFailures } from "@motion-sdk/scene/verify";
 *
 * const report = await verify(scene, checks([
 *   expect("ball").movesRight({ during: [0, 1] }),
 *   custom("ball bounces 3 times", (trace) => trace.node("ball").valleys("y").length === 3),
 * ]));
 * if (!report.ok) console.log(formatFailures(report)); // feed back to the agent
 * ```
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Checks, TraceData, VerifyReport } from "./generated.ts";
import { customChecksOf, runCustomChecks, Trace } from "./index.ts";

export type { Checks, TraceData, VerifyReport };

export interface VerifyOptions {
  /** The `motion-sdk` binary (default: `$MOTION_SDK_BIN`, else `motion-sdk` on PATH). */
  bin?: string;
  /** Timeline samples per second (default: the document's `fps`, else 60). */
  fps?: number;
  /** Custom checks: trace only these node ids (default: every node). */
  nodes?: string[];
}

const isPath = (s: string) => !/^\s*[[{]/.test(s);

function run(bin: string, args: string[]): Promise<{ stdout: string; stderr: string; error: Error | null }> {
  return new Promise((resolve) => {
    execFile(bin, args, { maxBuffer: 256 << 20 }, (error, stdout, stderr) => resolve({ stdout, stderr, error }));
  });
}

const binOf = (o: VerifyOptions) => o.bin ?? process.env.MOTION_SDK_BIN ?? "motion-sdk";

async function withScene<T>(scene: object | string, body: (path: string, dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "motion-sdk-verify-"));
  try {
    let path: string;
    if (typeof scene === "string" && isPath(scene)) {
      path = scene;
    } else {
      path = join(dir, "scene.json");
      await writeFile(path, typeof scene === "string" ? scene : JSON.stringify(scene));
    }
    return await body(path, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The sampled timeline of a scene (`motion-sdk verify --trace`): per node and
 * sample, world position, rotation, scale, opacity, color and screen bounds.
 */
export async function trace(scene: object | string, options: VerifyOptions = {}): Promise<Trace> {
  return withScene(scene, async (path) => {
    const args = ["verify", path, "--trace", "--fps", String(options.fps ?? 60)];
    if (options.nodes?.length) args.push("--nodes", options.nodes.join(","));
    const { stdout, stderr, error } = await run(binOf(options), args);
    if (error) throw new Error(`motion-sdk verify --trace failed: ${stderr.trim() || error.message}`);
    return new Trace(JSON.parse(stdout) as TraceData);
  });
}

/**
 * Verify a scene against checks. `scene` is a typed object, JSON text, or a
 * path to a scene file (keep a path when the scene loads SVG files by
 * relative path). Built-in checks run in the CLI; `custom()` checks run
 * here against the trace, and both land in one report. Resolves whether or
 * not checks fail; rejects only when the CLI can't run.
 */
export async function verify(scene: object | string, checks: Checks | string, options: VerifyOptions = {}): Promise<VerifyReport> {
  const custom = typeof checks === "string" ? undefined : customChecksOf(checks);
  return withScene(scene, async (scenePath, dir) => {
    let checksPath: string;
    if (typeof checks === "string" && isPath(checks)) {
      checksPath = checks;
    } else {
      checksPath = join(dir, "checks.json");
      await writeFile(checksPath, typeof checks === "string" ? checks : JSON.stringify(checks));
    }
    const args = ["verify", scenePath, checksPath, "--json"];
    if (options.fps !== undefined) args.push("--fps", String(options.fps));
    const { stdout, stderr, error } = await run(binOf(options), args);
    let report: VerifyReport;
    try {
      report = JSON.parse(stdout) as VerifyReport;
    } catch {
      throw new Error(`motion-sdk verify failed: ${stderr.trim() || error?.message || "no output"}`);
    }
    if (!custom || typeof checks === "string") return report;

    // Built-in indices point into the JSON list; report positions in the full list.
    const failures = report.failures.map((f) => (f.index == null ? f : { ...f, index: custom.builtins[f.index] }));
    const total = custom.builtins.length + custom.checks.length;
    if (failures.some((f) => f.index == null)) {
      return { ...report, checks: total, failures };
    }
    const data = await trace(scenePath, { ...options, fps: options.fps ?? checks.fps ?? 60 });
    const extra = await runCustomChecks(checks, data);
    const all = [...failures, ...extra].sort((a, b) => (a.index ?? -1) - (b.index ?? -1));
    return { ok: all.length === 0, checks: total, passed: total - all.length, failures: all };
  });
}

/** One line per failure plus its hint: compact feedback for an agent. */
export function formatFailures(report: VerifyReport): string {
  const lines = report.failures.map((f) => {
    const idx = f.index == null ? "" : `[${f.index}] `;
    const what = f.name ? `${f.check} "${f.name}"` : f.check || "document";
    return `${idx}${what} ${f.code}: ${f.message}${f.hint ? `\n  fix: ${f.hint}` : ""}`;
  });
  lines.push(`${report.passed} of ${report.checks} checks passed`);
  return lines.join("\n");
}
