/**
 * @motion-sdk/core/validate: the engine's own validator, in the browser or
 * Node, without a canvas or GPU.
 *
 * ```ts
 * import { validate, formatIssues } from "@motion-sdk/core/validate";
 * const report = await validate(scene, { final: true });
 * if (report.issues.length) console.log(formatIssues(report));
 * ```
 *
 * Every issue carries a JSON Pointer `path`, a stable `code`, a `message` and
 * a concrete `suggested_fix`. It loads the authoring wasm bundle (the same
 * one the player uses for authoring scenes); the lean player is untouched.
 */
import type { Issue, Report, Scene } from "@motion-sdk/scene";

export type { Issue, Report };

export interface ValidateOptions {
  /**
   * Validate a finished document: dangling references (a node using a
   * material that does not exist) are errors. Default `false` (streaming:
   * they are warnings, because the referenced value may arrive in a later
   * patch).
   */
  final?: boolean;
  /**
   * Where to load the authoring wasm from (bytes, a URL or a Response).
   * Default: next to this module (fetched in browsers, read from disk in Node).
   */
  wasm?: BufferSource | URL | Response | string;
}

type Validator = (json: string, finalDoc: boolean) => string;
interface AuthoringModule {
  default(init?: { module_or_path: NonNullable<ValidateOptions["wasm"]> }): Promise<unknown>;
  validate: Validator;
}
let loaded: Promise<Validator> | undefined;

async function load(wasm: ValidateOptions["wasm"]): Promise<Validator> {
  // @ts-ignore: built by scripts/build-wasm.sh, so absent where only types are checked.
  const mod = (await import("../wasm/webgpu-authoring/motion_sdk.js")) as AuthoringModule;
  let source = wasm;
  const node = !!(globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node;
  if (source === undefined && node && typeof window === "undefined") {
    // A variable specifier keeps bundlers from pulling `fs` into browser builds.
    const fs = "node:fs/promises";
    const { readFile } = (await import(/* @vite-ignore */ fs)) as { readFile(path: URL): Promise<Uint8Array<ArrayBuffer>> };
    source = await readFile(new URL("../wasm/webgpu-authoring/motion_sdk_bg.wasm", import.meta.url));
  }
  await mod.default(source === undefined ? undefined : { module_or_path: source });
  return mod.validate;
}

/**
 * Validate a scene (a typed object, any parsed JSON, or JSON text) with the
 * engine's validator. Resolves to `{ issues: [] }` when the scene is clean.
 */
export async function validate(scene: Scene | object | string, options: ValidateOptions = {}): Promise<Report> {
  loaded ??= load(options.wasm);
  const run = await loaded;
  const json = typeof scene === "string" ? scene : JSON.stringify(scene);
  return JSON.parse(run(json, options.final ?? false)) as Report;
}

/** Whether `report` has no errors (warnings allowed). */
export function isRenderable(report: Report): boolean {
  return !report.issues.some((i) => i.severity === "error");
}

/** One line per issue: `error unknown_field /nodes/a/mesh: message (fix: ...)`. */
export function formatIssues(report: Report): string {
  return report.issues
    .map((i: Issue) => `${i.severity} ${i.code} ${i.path || "/"}: ${i.message} (fix: ${i.suggested_fix})`)
    .join("\n");
}
