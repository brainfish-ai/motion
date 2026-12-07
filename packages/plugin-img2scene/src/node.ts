/**
 * @motion-sdk/plugin-img2scene/node: run the compare from Node and get the
 * typed report back. Starts `motion-sdk img2scene compare` (the `motion-sdk`
 * binary from `$MOTION_SDK_BIN` or PATH, which finds `motion-sdk-img2scene`
 * next to it or on PATH).
 *
 * ```ts
 * import { compare, formatReport } from "@motion-sdk/plugin-img2scene/node";
 * const report = await compare(scene, "reference.png", { sheet: "pass-1.png" });
 * console.log(formatReport(report)); // feed back to the agent, then look at the sheet
 * ```
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Swatch {
  color: string;
  weight: number;
}

/** What `motion-sdk img2scene compare` prints. */
export interface CompareReport {
  plugin: "img2scene";
  reference: { path: string; width: number; height: number };
  render: { path: string | null; width: number; height: number };
  sheet: string | null;
  silhouette: {
    /** IoU as framed (camera, position and size count). */
    iou: number;
    /** IoU with both subjects centred and scaled alike (shape only). */
    iou_aligned: number;
    missing: number;
    extra: number;
    bbox_reference: [number, number, number, number];
    bbox_render: [number, number, number, number];
    offset: [number, number];
    scale: number;
    aspect_reference: number;
    aspect_render: number;
  };
  palette: {
    /** Weighted mean CIEDE2000 between the palettes. */
    delta_e: number;
    reference: Swatch[];
    render: Swatch[];
    pairs: { reference: string; render: string; weight: number; delta_e: number }[];
  };
  phash: { reference: string; render: string; distance: number; similarity: number };
  /** Rough 0..1 summary for "did this pass help". */
  score: number;
  /** Concrete next edits, biggest first. */
  hints: string[];
  warnings: string[];
}

export interface CompareOptions {
  /** Scene time of the still (default 0). */
  t?: number;
  /** Where to write the sheet (default: a temp folder, path in the report). */
  sheet?: string;
  /** Also save the render here. */
  render?: string;
  /** Backdrop tolerance (CIE76, default 14). */
  tolerance?: number;
  /** Longest side of the render (default 1024). */
  maxSize?: number;
  /** The `motion-sdk` binary (default `$MOTION_SDK_BIN`, else `motion-sdk` on PATH). */
  bin?: string;
}

const isPath = (s: string) => !/^\s*[[{]/.test(s);

/** Render `scene` (typed object, JSON text or a file path) and compare it with `reference`. */
export async function compare(scene: object | string, reference: string, o: CompareOptions = {}): Promise<CompareReport> {
  const dir = await mkdtemp(join(tmpdir(), "img2scene-"));
  let scenePath: string;
  let temp = false;
  if (typeof scene === "string" && isPath(scene)) {
    scenePath = scene;
  } else {
    scenePath = join(dir, "scene.json");
    temp = true;
    await writeFile(scenePath, typeof scene === "string" ? scene : JSON.stringify(scene));
  }
  const args = ["img2scene", "compare", scenePath, reference, "--sheet", o.sheet ?? join(dir, "sheet.png")];
  if (o.t !== undefined) args.push("--t", String(o.t));
  if (o.render) args.push("--render", o.render);
  if (o.tolerance !== undefined) args.push("--tolerance", String(o.tolerance));
  if (o.maxSize !== undefined) args.push("--max-size", String(o.maxSize));
  const bin = o.bin ?? process.env.MOTION_SDK_BIN ?? "motion-sdk";
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(bin, args, { maxBuffer: 64 << 20 }, (error, out, err) => {
        if (error) reject(new Error(`motion-sdk img2scene compare failed: ${err.trim() || error.message}`));
        else resolve(out);
      });
    });
    return JSON.parse(stdout) as CompareReport;
  } finally {
    if (temp) await rm(scenePath, { force: true });
    if (o.sheet) await rm(dir, { recursive: true, force: true });
  }
}

/** A short text summary for an agent: the numbers, then the hints. */
export function formatReport(r: CompareReport): string {
  const s = r.silhouette;
  const lines = [
    `score ${r.score} | iou ${s.iou} (aligned ${s.iou_aligned}) | palette ΔE ${r.palette.delta_e} | phash ${r.phash.similarity}`,
    ...r.warnings.map((w) => `warning: ${w}`),
    ...r.hints.map((h) => `- ${h}`),
  ];
  if (r.sheet) lines.push(`sheet: ${r.sheet} (reference | render | overlay: green both, red missing, blue extra)`);
  return lines.join("\n");
}

export { extractBaseColor, imageToMesh, parseGlb } from "./mesh-node.ts";
export type { GlbInfo, ImageToMeshOptions, ImageToMeshResult } from "./mesh-node.ts";
