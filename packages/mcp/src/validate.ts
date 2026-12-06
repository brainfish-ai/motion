/**
 * The engine's validator (Rust, compiled to the authoring wasm bundle) run
 * in Node: every issue has a JSON Pointer path, a stable code, a message and
 * a suggested fix. Without the wasm it falls back to `motion-sdk validate`.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Issue {
  severity: "error" | "warning";
  code: string;
  path: string;
  message: string;
  suggested_fix: string;
}
export interface Report {
  issues: Issue[];
}

/** The wasm-bindgen glue of the authoring bundle (`motion_sdk.js`). */
export interface AuthoringGlue {
  initSync(init: { module: Uint8Array }): unknown;
  validate(scene: string, finalDoc: boolean): string;
}

export type Validator = (sceneJson: string, finalDoc: boolean) => Promise<Report>;

export function wasmValidator(load: () => Promise<{ glue: AuthoringGlue; bytes: Uint8Array }>): Validator {
  let ready: Promise<AuthoringGlue> | undefined;
  return async (json, finalDoc) => {
    ready ??= load().then(({ glue, bytes }) => {
      glue.initSync({ module: bytes });
      return glue;
    });
    const glue = await ready;
    return JSON.parse(glue.validate(json, finalDoc)) as Report;
  };
}

export function cliValidator(bin: () => string | undefined): Validator {
  return async (json, finalDoc) => {
    const b = bin();
    if (!b) throw new Error("no validator: the authoring wasm is not bundled and the motion-sdk CLI was not found (set MOTION_SDK_BIN)");
    const dir = await mkdtemp(join(tmpdir(), "motion-mcp-validate-"));
    try {
      const file = join(dir, "scene.json");
      await writeFile(file, json);
      const args = ["validate", file, "--json", ...(finalDoc ? ["--final"] : [])];
      const stdout = await new Promise<string>((resolve, reject) =>
        execFile(b, args, { maxBuffer: 64 << 20, timeout: 60_000 }, (err, out, errOut) => (out.trim() ? resolve(out) : reject(new Error(errOut.trim() || err?.message || "motion-sdk validate printed nothing")))),
      );
      return JSON.parse(stdout) as Report;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

export function formatIssues(report: Report): string {
  return report.issues.map((i) => `${i.severity} ${i.code} ${i.path || "/"}: ${i.message} (fix: ${i.suggested_fix})`).join("\n");
}
