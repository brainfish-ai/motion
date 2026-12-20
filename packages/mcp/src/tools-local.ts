/**
 * Local-only tools: build (runs scene code), headless renders, verify and
 * img2scene. Registered by the stdio/--http CLI, never by the remote
 * deployment. Renders, verify and patches go to the warm `motion-sdk worker`
 * (see worker.ts) when the CLI has it, else start the CLI per call.
 */
import { resolve } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Content } from "./content.ts";
import { buildScene, exportGlb, formatSelfCheck, imageToMesh, img2sceneCompare, meshBackend, motionBin, outPath, renderStill, renderVideo, sceneFile, selfCheck, studioPreview, verifyCold, type LocalOptions } from "./local.ts";
import { fail, sceneArg, sceneText, text } from "./server.ts";
import { formatIssues, type Issue, type Validator } from "./validate.ts";
import { sharedWorker, statsLine, workerEnabled, WorkerUnavailable, type WarmWorker, type WorkerStats } from "./worker.ts";

const MAX_INLINE_IMAGE = 8 << 20;

const scenePathArg = z.string().optional().describe("Path to a scene JSON file on this machine (instead of `scene`; keeps relative asset paths working).");

async function sceneInput(o: LocalOptions, a: { scene?: string | Record<string, unknown>; scenePath?: string }): Promise<string> {
  return sceneFile(o, { path: a.scenePath, json: a.scene === undefined ? undefined : sceneText(a.scene) });
}

const sessionArg = z.string().min(1).max(200).optional().describe("Warm-worker session holding this scene between calls (default \"default\"). Resend the whole scene each call: the worker diffs it and rebuilds only what changed. Omit `scene` to reuse the session's current scene (e.g. after patch_scene).");

/** The warm worker for the CLI on this machine, if there is one to use. */
function warm(o: LocalOptions): WarmWorker | undefined {
  if (!workerEnabled()) return undefined;
  const bin = motionBin(o);
  if (!bin) return undefined;
  const w = sharedWorker(resolve(bin));
  return w.unsupported ? undefined : w;
}

/** Scene params for the worker: inline (relative files resolve from the cwd), a file, or the session's current scene. */
function workerScene(a: { scene?: string | Record<string, unknown>; scenePath?: string; session?: string }): Record<string, unknown> {
  const p: Record<string, unknown> = { session: a.session ?? "default" };
  if (a.scenePath) p.path = resolve(a.scenePath);
  else if (a.scene !== undefined) {
    p.scene = a.scene;
    p.base = process.cwd();
  }
  return p;
}

interface WorkerResult {
  ok: boolean;
  issues?: Issue[];
  stats?: WorkerStats;
  [k: string]: unknown;
}

const issuesText = (issues: Issue[] | undefined) => formatIssues({ issues: issues ?? [] });

async function image(path: string, extra: string) {
  const buf = await readFile(path);
  const content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [{ type: "text", text: extra }];
  if (buf.length <= MAX_INLINE_IMAGE) content.push({ type: "image", data: buf.toString("base64"), mimeType: "image/png" });
  return { content };
}

export function registerLocalTools(server: McpServer, content: Content, validator: Validator, o: LocalOptions = {}): void {
  server.registerTool("build_scene", {
    title: "Build a TypeScript scene to JSON",
    description: "Bundle and run scene code (TypeScript importing @motion-sdk/scene and its subpaths) in a child Node process on this machine, return the scene JSON its `default` or `scene` export produces, and validate it. When the motion-sdk CLI is installed it also self-checks the result (see `check_scene`). Optionally write the JSON to a file for render tools.",
    inputSchema: {
      code: z.string().min(1).describe("The scene module (TypeScript)."),
      files: z.record(z.string(), z.string()).optional().describe("Other modules it imports by relative path, e.g. {\"./character.ts\": \"...\"}."),
      out: z.string().optional().describe("Also write the JSON here (a path on this machine; model paths in the scene resolve relative to it)."),
      cwd: z.string().optional().describe("Working directory for the scene code (if it reads files)."),
      check: z.boolean().optional().describe("Self-check the built scene with the CLI (default true when the CLI is installed)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ code, files, out, cwd, check }) => {
    try {
      const r = await buildScene(content, code, files, { cwd });
      const report = await validator(r.json, true);
      let path = "";
      let scene: string | undefined;
      if (out) {
        scene = await outPath(o, out, "scene", "json");
        await writeFile(scene, r.json);
        path = `\nWrote ${scene}`;
      }
      const issues = report.issues.length ? `\nValidation: ${report.issues.length} issue(s):\n${formatIssues(report)}` : "\nValidation: no issues.";
      let checked = "";
      if (check !== false && motionBin(o) && !report.issues.some((i) => i.severity === "error")) {
        const c = await selfCheck(o, scene ?? (await sceneFile(o, { json: r.json })));
        checked = `\n${formatSelfCheck(c)}`;
      }
      return text(`Built in ${r.ms} ms (${Buffer.byteLength(r.json)} bytes).${path}${issues}${checked}\n\n${r.json}`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("check_scene", {
    title: "Self-check a scene (no GPU)",
    description: "Check a scene on the CPU with the native motion-sdk CLI before rendering: per-part mesh topology (watertight, boundary and non-manifold edges with a point on the first hole, components, genus, volume, world bounds), placement (floating above or sunk into what should hold it, parts passing through each other, near gaps, zero or NaN transforms) and camera (share of each part in frame, cut frame edges, coverage, what the centre ray hits, focus nodes out of frame, cropped, tiny or blocked, nothing lit). Every diagnostic has a node, a JSON Pointer, a code, a fix and often a ready RFC 6902 patch. Fast (milliseconds for most scenes). Needs the motion-sdk CLI (MOTION_SDK_BIN or PATH).",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      t: z.number().min(0).optional().describe("Scene time in seconds (default 0)."),
      focus: z.array(z.string()).optional().describe("Node ids that must be well framed (with their children)."),
      parts: z.boolean().optional().describe("Include the per-part metrics (topology, world bounds, framing) in the JSON (default false: summary, camera and diagnostics only)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
      const scene = await sceneInput(o, a);
      const r = await selfCheck(o, scene, a);
      const json = a.parts ? r : { ...r, parts: undefined };
      return text(`${formatSelfCheck(r)}\n\n${JSON.stringify(json)}`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("render_still", {
    title: "Render a frame to PNG",
    description: "Render one frame of a scene headless with the native motion-sdk CLI (wgpu; a software rasteriser works) and return the PNG, so you can look at it. Runs on the warm worker, which keeps the GPU, pipelines and built geometry between calls, so re-rendering an edited scene costs milliseconds. Needs the motion-sdk CLI (MOTION_SDK_BIN or PATH).",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      session: sessionArg,
      t: z.number().min(0).optional().describe("Scene time in seconds (default 0)."),
      width: z.number().int().min(16).max(4096).optional().describe("Width in pixels (default the scene canvas; height keeps the aspect if omitted)."),
      height: z.number().int().min(16).max(4096).optional(),
      out: z.string().optional().describe("Write the PNG here (default a new file in MOTION_MCP_OUT or the temp dir)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
      const w = warm(o);
      if (w) {
        try {
          const out = await outPath(o, a.out, "still", "png");
          const r = await w.call<WorkerResult>("render", { ...workerScene(a), t: a.t ?? 0, width: a.width, height: a.height, out });
          if (!r.ok) return fail(`Not rendered: the scene has errors:\n${issuesText(r.issues)}`);
          const warnings = (r.warnings as string[] | undefined)?.length ? `\nWarnings: ${(r.warnings as string[]).join("; ")}` : "";
          return image(out, `Rendered ${out} (${r.bytes} bytes, ${r.width}x${r.height}) on the warm worker: ${statsLine(r.stats)}.${warnings}`);
        } catch (e) {
          if (!(e instanceof WorkerUnavailable) && (e as { code?: number }).code !== -32002) throw e;
        }
      }
      if (a.scene === undefined && !a.scenePath) throw new Error("pass `scene` (JSON) or `scenePath`");
      const scene = await sceneInput(o, a);
      const r = await renderStill(o, scene, a);
      return image(r.path, `Rendered ${r.path} (${r.bytes} bytes). ${r.log.split("\n").pop() ?? ""}`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("studio_preview", {
    title: "Look at a scene from four sides",
    description: "Render a 2x2 inspection sheet of the scene at time t: front, right and top orthographic views at one shared scale, plus a three-quarter perspective view, all framed to the scene bounds in neutral clay shading under a fixed studio light (materials only tint). Use it to check proportions, placement, contact with the ground and parts hidden from the scene camera; use render_still for the shot itself. Runs on the GPU in one pass, or on the CPU without one. Needs the motion-sdk CLI (MOTION_SDK_BIN or PATH).",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      t: z.number().min(0).optional().describe("Scene time in seconds (default 0)."),
      size: z.number().int().min(64).max(2048).optional().describe("Sheet width and height in pixels (default 768)."),
      labels: z.boolean().optional().describe("Label each quadrant (default true)."),
      out: z.string().optional().describe("Write the PNG here (default a new file in MOTION_MCP_OUT or the temp dir)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
      const scene = await sceneInput(o, a);
      const r = await studioPreview(o, scene, a);
      return image(r.path, `Studio sheet ${r.path} (${r.bytes} bytes). Quadrants: front (top left), right (top right), top (bottom left), three-quarter (bottom right).\n${JSON.stringify(r.summary)}`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("verify_scene", {
    title: "Verify a scene's motion against checks",
    description: "Check a scene against expected motion (moves, position, rotates, visible, fades, before, overlaps, stays in frame, color, planted, ...) by sampling its timeline natively, without rendering, and return failures with expected vs actual, the time window and a fix hint. Same report as `motion-sdk verify --json`. Runs on the warm worker: repeat calls on an edited scene take milliseconds, and an unchanged scene and checks pair is answered from memory. Read 'agents/verify' for the check kinds.",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      session: sessionArg,
      checks: z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]).describe("The checks document {\"checks\": [...]} (object, JSON text, or just the array)."),
      fps: z.number().int().min(1).max(1000).optional().describe("Timeline samples per second (default the checks' or scene's fps)."),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
      const checks = typeof a.checks === "string" ? a.checks : JSON.stringify(Array.isArray(a.checks) ? { checks: a.checks } : a.checks);
      const w = warm(o);
      if (w) {
        try {
          const r = await w.call<WorkerResult>("verify", { ...workerScene(a), checks, fps: a.fps });
          if (r.report === undefined) return fail(`Not verified: the scene has errors:\n${issuesText(r.issues)}`);
          return verifyText(r.report, `warm worker: ${statsLine(r.stats)}${r.stats?.memo ? ", answered from memory" : ""}`);
        } catch (e) {
          if (!(e instanceof WorkerUnavailable)) throw e;
        }
      }
      if (a.scene === undefined && !a.scenePath) throw new Error("pass `scene` (JSON) or `scenePath`");
      const scene = await sceneInput(o, a);
      const r = await verifyCold(o, scene, checks, a);
      return verifyText(r.report, `motion-sdk verify: ${r.ms} ms`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("export_glb", {
    title: "Export the scene at a time as GLB",
    description: "Write the scene evaluated at time t (animation, rigs and instancing applied) as a binary glTF 2.0 file on this machine: one node per mesh instance with its world matrix, shared geometry written once, base color, metalness, roughness and emissive per material. Text, particles and splats are not exported. Needs the motion-sdk CLI (MOTION_SDK_BIN or PATH).",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      t: z.number().min(0).optional().describe("Scene time in seconds (default 0)."),
      out: z.string().optional().describe("Write the .glb here (default a new file in MOTION_MCP_OUT or the temp dir)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
      const scene = await sceneInput(o, a);
      const r = await exportGlb(o, scene, a);
      return text(`Wrote ${r.path} (${r.bytes} bytes).\n${JSON.stringify(r.summary, null, 1)}`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("patch_scene", {
    title: "Patch a scene held by the warm worker",
    description: "Apply RFC 6902 JSON Patch operations (add, remove, replace, move, copy, test) to the scene a warm-worker session holds (opened by render_still or verify_scene with `session`, or by passing `scene` here), and report validation issues, what changed (transform, material, geometry, camera, ...) and what was rebuilt. Then call render_still or verify_scene with the same `session` and no `scene`. Needs the motion-sdk CLI with worker mode.",
    inputSchema: {
      session: sessionArg,
      scene: sceneArg.optional().describe("Open the session with this scene first (else it must already be open)."),
      scenePath: scenePathArg,
      patch: z.union([z.string(), z.array(z.record(z.string(), z.unknown())), z.record(z.string(), z.unknown())]).describe("One operation, an array of them, or their JSON text, e.g. [{\"op\": \"replace\", \"path\": \"/nodes/ball/transform/position\", \"value\": [0, 1, 0]}]."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (a) => {
    try {
      const w = warm(o);
      if (!w) throw new Error(motionBin(o) ? "patch_scene needs a motion-sdk CLI with worker mode (`motion-sdk worker`): rebuild it with `cargo build --release -p motion-sdk-cli`, and leave MOTION_MCP_WORKER unset" : "patch_scene needs the motion-sdk CLI: build it with `cargo build --release -p motion-sdk-cli` and set MOTION_SDK_BIN (or put it on PATH)");
      const r = await w.call<WorkerResult>("patch", { ...workerScene(a), patch: a.patch }, { retry: a.scene !== undefined || !!a.scenePath });
      const changes = r.changes as { dirty?: string[]; nodes?: string[]; materials?: string[] } | undefined;
      const what = changes ? `changed: ${(changes.dirty ?? []).join(", ") || "nothing"}${changes.nodes?.length ? ` (nodes ${changes.nodes.join(", ")})` : ""}${changes.materials?.length ? ` (materials ${changes.materials.join(", ")})` : ""}` : "";
      const head = r.ok ? `Patched session ${r.session} to revision ${r.revision}; ${what}.` : `Patch rejected (session ${r.session} stays at revision ${r.revision}).`;
      const issues = r.issues?.length ? `\n${r.issues.length} issue(s):\n${issuesText(r.issues)}` : "";
      const out = `${head}\n${statsLine(r.stats)}${issues}`;
      return r.ok ? text(out) : fail(out);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("render_video", {
    title: "Render a scene to MP4 or GIF",
    description: "Export a scene headless with the native motion-sdk CLI to an MP4 (built-in OpenH264 or ffmpeg) or GIF on this machine, using an export preset (x_1x1, x_16x9, x_9x16, x_gif, tiktok, instagram_reel, linkedin, slide_16x9, ...) or one of the scene's named `exports`. Returns the file path. Slow on a software rasteriser: keep it short.",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      format: z.enum(["mp4", "gif"]).optional().describe("Default mp4."),
      preset: z.string().optional().describe("Export preset (default x_1x1, or x_gif for GIF)."),
      export: z.string().optional().describe("A named entry of the scene's `exports` instead of a preset."),
      width: z.number().int().min(16).max(3840).optional(),
      height: z.number().int().min(16).max(3840).optional(),
      fps: z.number().int().min(1).max(120).optional(),
      start: z.number().min(0).optional().describe("Start time in seconds."),
      duration: z.number().min(0.05).max(600).optional().describe("Seconds to export (default the scene's duration)."),
      out: z.string().optional().describe("Output file path."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
      const scene = await sceneInput(o, a);
      const r = await renderVideo(o, scene, a);
      return text(`Rendered ${r.path} (${r.bytes} bytes).\n${r.log.split("\n").slice(-3).join("\n")}`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  server.registerTool("img2scene_compare", {
    title: "Compare a render with a reference photo (img2scene)",
    description: "img2scene plugin: render the scene at the reference photo's size and camera and score it against the photo (silhouette IoU, palette ΔE, perceptual hash), with the biggest differences as next edits, plus a side-by-side sheet image. Needs the motion-sdk CLI and the motion-sdk-img2scene plugin binary. Read the 'skills/motion-sdk-img2scene' skill for the loop.",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      reference: z.string().describe("Path to the reference photo on this machine."),
      t: z.number().min(0).optional().describe("Scene time of the still (default 0)."),
      sheet: z.string().optional().describe("Where to write the side-by-side sheet PNG."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
      const scene = await sceneInput(o, a);
      const r = await img2sceneCompare(o, scene, a.reference, a);
      return image(r.sheet, `${typeof r.report === "string" ? r.report : JSON.stringify(r.report, null, 1)}\n\nSheet: ${r.sheet}`);
    } catch (e) {
      return fail(String((e as Error).message ?? e));
    }
  });

  if (meshBackend()) {
    server.registerTool("img2scene_mesh", {
      title: "Image to 3D mesh (img2scene mesh mode)",
      description: "Turn a reference image into a textured GLB with the image-to-3D backend configured on this machine (MOTION_IMG2MESH_CMD or MOTION_IMG2MESH_URL), and return a scene snippet that imports it as a `model` node. Generated meshes are static and unrigged. Can take minutes and may cost GPU time on the configured backend.",
      inputSchema: {
        image: z.string().describe("Path to the reference image (cut the subject out of busy backgrounds first)."),
        out: z.string().optional().describe("Where to write the GLB."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }, async ({ image: img, out }) => {
      try {
        const r = await imageToMesh(o, img, out);
        const snippet = { nodes: { subject: { mesh: { geometry: { model: { src: r.glb, fit: 2 } } } } } };
        return text(`Wrote ${r.glb} (${r.bytes} bytes) in ${Math.round(r.ms / 1000)} s with the ${r.backend} backend.\nImport it as a model node, e.g.:\n${JSON.stringify(snippet, null, 1)}\nRead 'features/models' for fitting, materials and clips.`);
      } catch (e) {
        return fail(String((e as Error).message ?? e));
      }
    });
  }
}

function verifyText(report: unknown, how: string) {
  const r = report as { ok?: boolean; checks?: number; passed?: number; failures?: unknown[] };
  const head = r.ok ? `PASS: ${r.passed}/${r.checks} checks` : `FAIL: ${r.passed ?? 0}/${r.checks ?? "?"} checks passed`;
  return text(`${head} (${how}).\n${JSON.stringify(report, null, 1)}`);
}

/** One line about what the local tools can reach on this machine. */
export function localStatus(o: LocalOptions = {}): string {
  const bin = motionBin(o);
  const mesh = meshBackend();
  const worker = !bin ? "" : workerEnabled() ? "; warm worker: on (starts with the first render, verify or patch)" : "; warm worker: off (MOTION_MCP_WORKER=0)";
  return `motion-sdk CLI: ${bin ?? "not found (render tools will explain how to build it)"}${worker}; img2scene mesh backend: ${mesh ? mesh.kind : "not configured"}`;
}
