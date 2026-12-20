/**
 * Local-only tools: build (runs scene code), headless renders and img2scene.
 * Registered by the stdio/--http CLI, never by the remote deployment.
 */
import { readFile, writeFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Content } from "./content.ts";
import { buildScene, exportGlb, formatSelfCheck, imageToMesh, img2sceneCompare, meshBackend, motionBin, outPath, renderStill, renderVideo, sceneFile, selfCheck, studioPreview, type LocalOptions } from "./local.ts";
import { fail, sceneArg, sceneText, text } from "./server.ts";
import { formatIssues, type Validator } from "./validate.ts";

const MAX_INLINE_IMAGE = 8 << 20;

const scenePathArg = z.string().optional().describe("Path to a scene JSON file on this machine (instead of `scene`; keeps relative asset paths working).");

async function sceneInput(o: LocalOptions, a: { scene?: string | Record<string, unknown>; scenePath?: string }): Promise<string> {
  return sceneFile(o, { path: a.scenePath, json: a.scene === undefined ? undefined : sceneText(a.scene) });
}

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
    description: "Render one frame of a scene headless with the native motion-sdk CLI (wgpu; a software rasteriser works) and return the PNG, so you can look at it. Needs the motion-sdk CLI (MOTION_SDK_BIN or PATH).",
    inputSchema: {
      scene: sceneArg.optional(),
      scenePath: scenePathArg,
      t: z.number().min(0).optional().describe("Scene time in seconds (default 0)."),
      width: z.number().int().min(16).max(4096).optional().describe("Width in pixels (default the scene canvas; height keeps the aspect if omitted)."),
      height: z.number().int().min(16).max(4096).optional(),
      out: z.string().optional().describe("Write the PNG here (default a new file in MOTION_MCP_OUT or the temp dir)."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (a) => {
    try {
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

/** One line about what the local tools can reach on this machine. */
export function localStatus(o: LocalOptions = {}): string {
  const bin = motionBin(o);
  const mesh = meshBackend();
  return `motion-sdk CLI: ${bin ?? "not found (render tools will explain how to build it)"}; img2scene mesh backend: ${mesh ? mesh.kind : "not configured"}`;
}
