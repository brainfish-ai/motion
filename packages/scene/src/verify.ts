/**
 * @motion-sdk/scene/verify: run `motion-sdk verify` from Node and get the
 * typed report back. Node only (it starts the native CLI); the builders
 * (`checks`, `expect`) come from `@motion-sdk/scene`.
 *
 * ```ts
 * import { checks, expect } from "@motion-sdk/scene";
 * import { verify, formatFailures } from "@motion-sdk/scene/verify";
 *
 * const report = await verify(scene, checks([expect("ball").movesRight({ during: [0, 1] })]));
 * if (!report.ok) console.log(formatFailures(report)); // feed back to the agent
 * ```
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Checks, VerifyReport } from "./generated.ts";

export type { Checks, VerifyReport };

export interface VerifyOptions {
  /** The `motion-sdk` binary (default: `$MOTION_SDK_BIN`, else `motion-sdk` on PATH). */
  bin?: string;
  /** Timeline samples per second (default: the document's `fps`, else 60). */
  fps?: number;
}

const isPath = (s: string) => !/^\s*[[{]/.test(s);

/**
 * Verify a scene against checks. `scene` is a typed object, JSON text, or a
 * path to a scene file (keep a path when the scene loads SVG files by
 * relative path). Resolves to the report whether or not checks fail; rejects
 * only when the CLI can't run.
 */
export async function verify(scene: object | string, checks: Checks | string, options: VerifyOptions = {}): Promise<VerifyReport> {
  const dir = await mkdtemp(join(tmpdir(), "motion-sdk-verify-"));
  try {
    let scenePath: string;
    if (typeof scene === "string" && isPath(scene)) {
      scenePath = scene;
    } else {
      scenePath = join(dir, "scene.json");
      await writeFile(scenePath, typeof scene === "string" ? scene : JSON.stringify(scene));
    }
    let checksPath: string;
    if (typeof checks === "string" && isPath(checks)) {
      checksPath = checks;
    } else {
      checksPath = join(dir, "checks.json");
      await writeFile(checksPath, typeof checks === "string" ? checks : JSON.stringify(checks));
    }
    const args = ["verify", scenePath, checksPath, "--json"];
    if (options.fps !== undefined) args.push("--fps", String(options.fps));
    const bin = options.bin ?? process.env.MOTION_SDK_BIN ?? "motion-sdk";
    const { stdout, stderr, error } = await new Promise<{ stdout: string; stderr: string; error: Error | null }>((resolve) => {
      execFile(bin, args, { maxBuffer: 64 << 20 }, (error, stdout, stderr) => resolve({ stdout, stderr, error }));
    });
    try {
      return JSON.parse(stdout) as VerifyReport;
    } catch {
      throw new Error(`motion-sdk verify failed: ${stderr.trim() || error?.message || "no output"}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** One line per failure plus its hint: compact feedback for an agent. */
export function formatFailures(report: VerifyReport): string {
  const lines = report.failures.map((f) => {
    const idx = f.index === undefined ? "" : `[${f.index}] `;
    return `${idx}${f.check || "document"} ${f.code}: ${f.message}\n  fix: ${f.hint}`;
  });
  lines.push(`${report.passed} of ${report.checks} checks passed`);
  return lines.join("\n");
}
