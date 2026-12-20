/**
 * The Motion SDK MCP server: one set of tools, resources and prompts shared by
 * the local (stdio) and remote (Streamable HTTP) transports. The remote server
 * registers only the read-only tools that need no filesystem, GPU or code
 * execution; `registerLocalTools` (./tools-local.ts) adds the rest locally.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Content } from "./content.ts";
import { search } from "./search.ts";
import { trimTrailingSlashes } from "./text.ts";
import { createTypechecker, formatDiagnostics } from "./typecheck.ts";
import { formatIssues, type Validator } from "./validate.ts";

export type Mode = "local" | "remote";

export interface ServerContext {
  mode: Mode;
  content: Content;
  validator: Validator;
  /** Largest scene or code input accepted, in bytes (default 1 MB locally, 256 kB remote). */
  maxInputBytes?: number;
  /** Called after every tool call (name, success, duration). Must not throw; errors in it are ignored. */
  onToolCall?: ToolCallHook;
}

export type ToolCallHook = (e: { tool: string; ok: boolean; ms: number }) => void;

export const SERVER_NAME = "motion-sdk";

/** A scene argument: JSON text or an object. */
export const sceneArg = z.union([z.string(), z.record(z.string(), z.unknown())]).describe("The scene document: JSON text or a JSON object (the output of build_scene, or a scene you wrote).");

export function sceneText(scene: string | Record<string, unknown>): string {
  return typeof scene === "string" ? scene : JSON.stringify(scene);
}

export const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
export const fail = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function normalizeDocPath(p: string): string {
  return trimTrailingSlashes(p
    .trim()
    .replace(/^https?:\/\/[^/]+/, "")
    .replace(/^motion:\/\/(docs\/)?/, "")
    .replace(/^\/+/, "")
    .replace(/^docs\/?/, "")
    .replace(/\.md$/, "")
    .replace(/#.*$/, "")) || "index";
}

export function createMotionServer(ctx: ServerContext): McpServer {
  const { content, mode } = ctx;
  const maxBytes = ctx.maxInputBytes ?? (mode === "remote" ? 256 * 1024 : 1024 * 1024);
  const tooBig = (s: string) => (Buffer.byteLength(s) > maxBytes ? `input is ${Buffer.byteLength(s)} bytes; the limit is ${maxBytes}` : null);
  const server = new McpServer(
    { name: SERVER_NAME, title: "Motion SDK", version: content.version, websiteUrl: content.site },
    {
      instructions: [
        "Motion SDK is a declarative 3D scene, timeline and state-machine spec for agents, rendered by a Rust/wgpu engine (browser WebGPU/WebGL2, headless PNG/MP4/GIF).",
        "Write scenes as typed TypeScript with @motion-sdk/scene (defineScene, mesh, material, track, key, ...; film() from @motion-sdk/scene/film), export the scene as `default` or `scene`.",
        "Loop: search_docs / read_doc and get_example for the shapes, typecheck_scene while writing, validate_scene on the JSON (fix every issue with its suggested_fix)" +
          (mode === "local" ? ", build_scene to get the JSON, render_still to look at a frame, studio_preview to check it from four sides, render_video for MP4/GIF, export_glb for a glTF file." : ". This remote server is read-only; build and render with the local server (npx @motion-sdk/mcp)."),
      ].join(" "),
    },
  );

  if (ctx.onToolCall) {
    // Time every tool registered from here on (including registerLocalTools) and report it.
    const hook = ctx.onToolCall;
    const register = server.registerTool.bind(server) as (name: string, config: unknown, cb: (...a: unknown[]) => unknown) => unknown;
    const report = (tool: string, ok: boolean, t0: number) => {
      try {
        hook({ tool, ok, ms: performance.now() - t0 });
      } catch {
        // tracking must never break a tool call
      }
    };
    server.registerTool = ((name: string, config: unknown, cb: (...a: unknown[]) => unknown) =>
      register(name, config, async (...args: unknown[]) => {
        const t0 = performance.now();
        try {
          const r = await cb(...args);
          report(name, !(r as { isError?: boolean } | undefined)?.isError, t0);
          return r;
        } catch (e) {
          report(name, false, t0);
          throw e;
        }
      })) as typeof server.registerTool;
  }

  server.registerTool("search_docs", {
    title: "Search the Motion SDK docs",
    description: "Keyword search over every motionsdk.dev docs page (concepts, features, reference, guides, agents) and the agent skills. Returns paths to pass to read_doc, with a snippet.",
    inputSchema: { query: z.string().min(1).max(500).describe("What to look for, e.g. 'camera follow subject' or 'spring easing'."), limit: z.number().int().min(1).max(25).optional().describe("Max results (default 8).") },
    annotations: READ_ONLY,
  }, async ({ query, limit }) => {
    const hits = search(content, query, limit ?? 8);
    if (!hits.length) return text(`No docs match "${query}". Try fewer or different words, or list_docs.`);
    return text(hits.map((h, i) => `${i + 1}. ${h.title} [${h.kind}] path: ${h.path}\n   ${h.url}\n   ${h.description ? `${h.description}\n   ` : ""}${h.snippet}`).join("\n\n"));
  });

  server.registerTool("list_docs", {
    title: "List the Motion SDK docs",
    description: "Every docs page (path, title, description) by section, and the agent skills. Pass a path to read_doc.",
    inputSchema: { section: z.string().optional().describe("Only this section: start, concepts, features, reference, guides, agents, or skills.") },
    annotations: READ_ONLY,
  }, async ({ section }) => {
    const out: string[] = [];
    const sections = [...new Set(content.docs.map((d) => d.section))];
    for (const s of sections) {
      if (section && section !== s) continue;
      out.push(`## ${s}`);
      for (const d of content.docs.filter((d) => d.section === s)) out.push(`- ${d.path}: ${d.title}${d.description ? ` - ${d.description}` : ""}`);
    }
    if (!section || section === "skills") {
      out.push("## skills");
      for (const s of content.skills) out.push(`- ${s.path}: ${s.name} - ${s.description}`);
    }
    return out.length ? text(out.join("\n")) : fail(`No section "${section}". Sections: ${[...sections, "skills"].join(", ")}`);
  });

  server.registerTool("read_doc", {
    title: "Read a Motion SDK docs page or skill",
    description: "The full Markdown of one docs page (e.g. 'features/camera', 'reference/scene', 'guides/films', or a motionsdk.dev URL) or skill ('skills/motion-sdk-camera'). Property tables come from the scene JSON Schema.",
    inputSchema: { path: z.string().min(1).max(300).describe("Page path from search_docs or list_docs.") },
    annotations: READ_ONLY,
  }, async ({ path }) => {
    const skillName = path.replace(/^.*skills\//, "").replace(/\/(SKILL\.md)?$/, "");
    if (/skills\//.test(path) || content.skills.some((s) => s.name === path)) {
      const s = content.skills.find((s) => s.name === skillName || s.path === path.replace(/\/(SKILL\.md)?$/, ""));
      if (s) return text(s.markdown);
    }
    const p = normalizeDocPath(path);
    const page = content.docs.find((d) => d.path === p) ?? content.docs.find((d) => d.path.endsWith(`/${p}`));
    if (!page) {
      const near = search(content, p.replace(/[/-]/g, " "), 5).map((h) => h.path);
      return fail(`No docs page "${path}".${near.length ? ` Did you mean: ${near.join(", ")}?` : ""}`);
    }
    return text(page.markdown);
  });

  server.registerTool("list_examples", {
    title: "List the Motion SDK examples",
    description: "The typed example scenes in examples/ts (id, title, category, description). Fetch one with get_example.",
    inputSchema: {},
    annotations: READ_ONLY,
  }, async () => text(content.examples.map((e) => `- ${e.id} [${e.category}] ${e.title}: ${e.description || "(no description)"}${e.jsonBytes ? "" : " (helper module, no scene export)"}`).join("\n")));

  server.registerTool("get_example", {
    title: "Get an example's source or JSON",
    description: "An example scene as typed TypeScript source (default) or as the built scene JSON.",
    inputSchema: { id: z.string().min(1).max(100).describe("Example id from list_examples, e.g. 'hello-orb'."), format: z.enum(["ts", "json"]).optional().describe("'ts' (default) or 'json'.") },
    annotations: READ_ONLY,
  }, async ({ id, format }) => {
    const e = content.examples.find((x) => x.id === id.replace(/\.ts$/, ""));
    if (!e) return fail(`No example "${id}". Examples: ${content.examples.map((x) => x.id).join(", ")}`);
    if (format === "json") {
      if (e.json) return text(e.json);
      return fail(e.jsonBytes ? `The built JSON of ${id} is ${e.jsonBytes} bytes, too large to return; get the TS source${mode === "local" ? " and run build_scene" : ""}.` : `${id} is a helper module without a scene export; get the TS source.`);
    }
    return text(e.source);
  });

  server.registerTool("get_schema", {
    title: "Get the scene JSON Schema",
    description: "The scene document's JSON Schema (generated from the Rust spec). With no `def`, lists every definition name; with `def` (e.g. 'Camera', 'Material', 'Geometry'), returns that definition.",
    inputSchema: { def: z.string().max(100).optional().describe("A $defs name, or 'Scene' for the root object.") },
    annotations: READ_ONLY,
  }, async ({ def }) => {
    const { $defs, ...root } = content.schema;
    if (!def) return text(`Root: Scene (properties: ${Object.keys((root as { properties?: object }).properties ?? {}).join(", ")})\n$defs (${Object.keys($defs).length}): ${Object.keys($defs).sort().join(", ")}`);
    if (def === "Scene") return text(JSON.stringify(root, null, 1));
    const key = Object.keys($defs).find((k) => k === def) ?? Object.keys($defs).find((k) => k.toLowerCase() === def.toLowerCase());
    if (!key) return fail(`No definition "${def}". Call get_schema without def for the list.`);
    return text(JSON.stringify({ [key]: $defs[key] }, null, 1));
  });

  server.registerTool("validate_scene", {
    title: "Validate a scene",
    description: "Run the engine's own validator (the Rust spec validator) on scene JSON. Every issue has a JSON Pointer path, a code, a message and a suggested_fix. `final` treats dangling references as errors (a finished document) instead of warnings (streaming).",
    inputSchema: { scene: sceneArg, final: z.boolean().optional().describe("Finished document: dangling references are errors (default true).") },
    annotations: READ_ONLY,
  }, async ({ scene, final }) => {
    const json = sceneText(scene);
    const big = tooBig(json);
    if (big) return fail(big);
    const report = await ctx.validator(json, final ?? true);
    const errors = report.issues.filter((i) => i.severity === "error").length;
    const summary = report.issues.length ? `${errors} error(s), ${report.issues.length - errors} warning(s):\n${formatIssues(report)}` : "Valid: no issues.";
    return { content: [{ type: "text" as const, text: `${summary}\n\n${JSON.stringify(report)}` }], isError: false };
  });

  const typecheck = createTypechecker(content);
  server.registerTool("typecheck_scene", {
    title: "Typecheck a TypeScript scene",
    description: "Typecheck scene code against @motion-sdk/scene (and its /film, /kits, /model, /xr, /gaze, /plugin subpaths, and @motion-sdk/plugin-img2scene) in memory, with strict TypeScript. Nothing runs. Catches unknown fields, wrong variants and bad values before you build.",
    inputSchema: {
      code: z.string().min(1).describe("The scene module (TypeScript)."),
      files: z.record(z.string(), z.string()).optional().describe("Other modules it imports by relative path, e.g. {\"./character.ts\": \"...\"}."),
    },
    annotations: READ_ONLY,
  }, async ({ code, files }) => {
    const big = tooBig(code + Object.values(files ?? {}).join(""));
    if (big) return fail(big);
    const r = typecheck(code, files);
    return text(r.ok && !r.diagnostics.length ? `OK: no type errors (${r.ms} ms).` : `${r.ok ? "OK with warnings" : "Type errors"} (${r.ms} ms):\n${formatDiagnostics(r)}`);
  });

  for (const d of content.docs) {
    server.registerResource(`docs/${d.path}`, `motion://docs/${d.path}`, { title: d.title, description: d.description || undefined, mimeType: "text/markdown" }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: d.markdown }] }));
  }
  for (const s of content.skills) {
    server.registerResource(`skills/${s.name}`, `motion://skills/${s.name}`, { title: s.name, description: s.description || undefined, mimeType: "text/markdown" }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: s.markdown }] }));
  }
  server.registerResource("schema/scene", "motion://schema/scene.json", { title: "Scene JSON Schema", mimeType: "application/schema+json" }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/schema+json", text: JSON.stringify(content.schema) }] }));

  server.registerPrompt("create_scene", {
    title: "Create a Motion SDK scene",
    description: "Write, check and (locally) render a scene from a brief.",
    argsSchema: { brief: z.string().describe("What the scene should show and how it should move.") },
  }, ({ brief }) => ({
    messages: [{
      role: "user" as const,
      content: {
        type: "text" as const,
        text: [
          `Create a Motion SDK scene: ${brief}`,
          "",
          "1. read_doc 'skills/motion-sdk' (the overview skill) and search_docs for the features you need; get_example for a close example.",
          "2. Write it as TypeScript with @motion-sdk/scene and export it as `default`.",
          "3. typecheck_scene until it has no errors.",
          mode === "local"
            ? "4. build_scene, then fix every validate issue with its suggested_fix.\n5. render_still at a few key times and look at the frames; adjust and repeat.\n6. render_video when it looks right."
            : "4. Build it locally (npx @motion-sdk/mcp provides build_scene and render tools), then validate_scene the JSON and fix every issue with its suggested_fix.",
        ].join("\n"),
      },
    }],
  }));

  return server;
}
