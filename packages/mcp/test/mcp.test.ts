// Needs `npm run build -w @motion-sdk/mcp` (dist/content.json) and, for
// validate_scene, the authoring wasm (scripts/build-wasm.sh webgpu-authoring)
// or the motion-sdk CLI. Render and img2scene tests run when MOTION_SDK_BIN is
// set (img2scene also needs motion-sdk-img2scene next to it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHttpHandler } from "../src/http.ts";
import { loadContent, loadValidator } from "../src/node.ts";
import { createMotionServer, type Mode } from "../src/server.ts";
import { registerLocalTools } from "../src/tools-local.ts";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(pkg, "dist");
const content = loadContent(dist);
const validator = loadValidator(dist);
const bin = process.env.MOTION_SDK_BIN;
const out = mkdtempSync(join(tmpdir(), "motion-mcp-test-"));
process.env.MOTION_MCP_OUT = out;
process.on("exit", () => rmSync(out, { recursive: true, force: true }));

const REMOTE_TOOLS = ["get_example", "get_schema", "list_docs", "list_examples", "read_doc", "search_docs", "typecheck_scene", "validate_scene"];
const LOCAL_TOOLS = [...REMOTE_TOOLS, "build_scene", "check_scene", "export_glb", "img2scene_compare", "patch_scene", "render_still", "render_video", "studio_preview", "verify_scene"].sort();

const ORB_TS = `import { defineScene, key, material, mesh, track } from "@motion-sdk/scene";
export default defineScene({
  canvas: { width: 256, height: 256, fps: 12 },
  materials: { glow: material({ preset: "chrome" }) },
  nodes: { orb: { mesh: mesh({ sphere: { radius: 0.6 } }, { material: "glow" }) } },
  timeline: { duration: 1, tracks: { bob: track("orb", "position", [key(0, [0, 0, 0]), key(1, [0, 0.5, 0])]) } },
});
`;

async function connect(mode: Mode): Promise<Client> {
  const server = createMotionServer({ mode, content, validator });
  if (mode === "local") registerLocalTools(server, content, validator);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "motion-mcp-test", version: "0" });
  await client.connect(b);
  return client;
}

const textOf = (r: unknown) => (((r as { content?: unknown }).content as { type: string; text?: string }[]) ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

test("content was generated from the repo", () => {
  assert.ok(content.docs.length > 40, `${content.docs.length} docs pages`);
  assert.ok(content.docs.some((d) => d.path === "features/camera"));
  assert.ok(content.skills.some((s) => s.name === "motion-sdk"));
  assert.ok(content.examples.some((e) => e.id === "hello-orb" && e.json));
  assert.ok(content.modules["@motion-sdk/scene"] && content.modules["@motion-sdk/scene/film"]);
});

test("remote mode lists only the read-only tools", async () => {
  const c = await connect("remote");
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), REMOTE_TOOLS);
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
  await c.close();
});

test("local mode adds build, render and img2scene tools (img2scene_mesh only with a backend)", async () => {
  const c = await connect("local");
  const { tools } = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), LOCAL_TOOLS);
  await c.close();
});

test("search_docs, list_docs and read_doc", async () => {
  const c = await connect("remote");
  const hits = textOf(await c.callTool({ name: "search_docs", arguments: { query: "camera shots cut" } }));
  assert.match(hits, /path: features\/camera|path: features\/shots/);
  assert.match(textOf(await c.callTool({ name: "list_docs", arguments: { section: "features" } })), /features\/materials/);
  const page = textOf(await c.callTool({ name: "read_doc", arguments: { path: "https://motionsdk.dev/docs/features/camera" } }));
  assert.match(page, /^# Camera/);
  const skill = textOf(await c.callTool({ name: "read_doc", arguments: { path: "skills/motion-sdk-camera" } }));
  assert.match(skill, /name: motion-sdk-camera/);
  const missing = await c.callTool({ name: "read_doc", arguments: { path: "features/cameraz" } });
  assert.equal(missing.isError, true);
  assert.match(textOf(missing), /Did you mean/);
  await c.close();
});

test("list_examples, get_example and get_schema", async () => {
  const c = await connect("remote");
  assert.match(textOf(await c.callTool({ name: "list_examples", arguments: {} })), /hello-orb/);
  assert.match(textOf(await c.callTool({ name: "get_example", arguments: { id: "hello-orb" } })), /defineScene/);
  const json = JSON.parse(textOf(await c.callTool({ name: "get_example", arguments: { id: "hello-orb", format: "json" } })));
  assert.ok(json.nodes);
  assert.match(textOf(await c.callTool({ name: "get_schema", arguments: {} })), /Camera/);
  assert.match(textOf(await c.callTool({ name: "get_schema", arguments: { def: "camera" } })), /"Camera"/);
  await c.close();
});

test("validate_scene reports paths and suggested fixes", async () => {
  const c = await connect("remote");
  assert.match(textOf(await c.callTool({ name: "validate_scene", arguments: { scene: { nodes: { a: { mesh: { geometry: { sphere: {} } } } } } } })), /^Valid/);
  const bad = textOf(await c.callTool({ name: "validate_scene", arguments: { scene: '{"nodes": {"a": {"mesh": {"geometry": {"spher": {}}}}}}' } }));
  assert.match(bad, /error unknown_variant \/nodes\/a\/mesh\/geometry/);
  assert.match(bad, /did you mean `sphere`/);
  await c.close();
});

test("typecheck_scene catches spec mistakes without running code", async () => {
  const c = await connect("remote");
  assert.match(textOf(await c.callTool({ name: "typecheck_scene", arguments: { code: ORB_TS } })), /^OK: no type errors/);
  const bad = textOf(await c.callTool({ name: "typecheck_scene", arguments: { code: ORB_TS.replace("sphere: { radius", "spher: { radius") } }));
  assert.match(bad, /TS2561|TS2353/);
  assert.match(bad, /sphere/);
  const src = (id: string) => content.examples.find((e) => e.id === id)!.source;
  const film = textOf(await c.callTool({ name: "typecheck_scene", arguments: { code: src("film-little-star"), files: { "./pip-character.ts": src("pip-character"), "./fox-character.ts": src("fox-character"), "./storybook-sets.ts": src("storybook-sets") } } }));
  assert.match(film, /^OK/);
  await c.close();
});

test("build_scene runs the TS and validates the JSON", async () => {
  const c = await connect("local");
  const r = await c.callTool({ name: "build_scene", arguments: { code: ORB_TS, out: join(out, "orb.json") } });
  const t = textOf(r);
  assert.equal(r.isError, undefined, t);
  assert.match(t, /Validation: no issues/);
  assert.ok(existsSync(join(out, "orb.json")));
  const broken = await c.callTool({ name: "build_scene", arguments: { code: `import x from "left-pad"; export default x;` } });
  assert.equal(broken.isError, true);
  assert.match(textOf(broken), /cannot import left-pad/);
  await c.close();
});

test("render tools explain what they need without the CLI", { skip: !!bin }, async () => {
  const saved = process.env.PATH;
  process.env.PATH = "/nonexistent";
  try {
    const c = await connect("local");
    for (const name of ["render_still", "studio_preview", "export_glb", "verify_scene", "patch_scene"]) {
      const r = await c.callTool({ name, arguments: { scene: { nodes: {} }, checks: { checks: [] }, patch: [] } });
      assert.equal(r.isError, true, name);
      assert.match(textOf(r), /MOTION_SDK_BIN/, name);
    }
    await c.close();
  } finally {
    process.env.PATH = saved;
  }
});

test("render_still returns a PNG", { skip: !bin && "set MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const built = textOf(await c.callTool({ name: "build_scene", arguments: { code: ORB_TS } }));
  const json = built.slice(built.indexOf("\n\n{") + 2);
  const r = await c.callTool({ name: "render_still", arguments: { scene: json, t: 0.5, width: 128 } });
  assert.equal(r.isError, undefined, textOf(r));
  const img = ((r as { content: unknown }).content as { type: string; data?: string; mimeType?: string }[]).find((x) => x.type === "image");
  assert.equal(img?.mimeType, "image/png");
  assert.equal(Buffer.from(img!.data!, "base64").subarray(1, 4).toString(), "PNG");
  await c.close();
});

test("check_scene returns diagnostics with fixes and patches", { skip: !bin && "set MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const crate = (x: number, y: number) => ({ transform: { position: [x, y, 0] }, mesh: { geometry: { box: {} } } });
  const scene = { ground: { y: 0 }, camera: { position: [0, 2, 7], target: [0, 0.5, 0] }, nodes: { a: crate(0, 0.5), b: crate(0.5, 0.5), hover: crate(3, 0.6) } };
  const r = await c.callTool({ name: "check_scene", arguments: { scene, focus: ["hover"] } });
  const t = textOf(r);
  assert.equal(r.isError, undefined, t);
  assert.match(t, /warning clipping a \/ b at \/nodes\/a/);
  assert.match(t, /warning floating hover .*\n  fix: lower it by 0\.100.*\n  patch: \[\{"op":"replace","path":"\/nodes\/hover\/transform\/position","value":\[3,0\.5,0\]\}\]/);
  const json = JSON.parse(t.slice(t.indexOf("\n\n{") + 2));
  assert.equal(json.summary.parts, 3);
  assert.equal(json.parts, undefined);
  const built = textOf(await c.callTool({ name: "build_scene", arguments: { code: ORB_TS } }));
  assert.match(built, /Self-check (ok|failed): 1 parts/);
  await c.close();
});

test("render_still reuses the warm worker and rebuilds only what changed", { skip: !bin && "set MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const scene = { canvas: { width: 128, height: 128 }, nodes: { a: { mesh: { geometry: { sphere: {} } } }, b: { transform: { position: [1.5, 0, 0] }, mesh: { geometry: { box: {} } } } } };
  const first = textOf(await c.callTool({ name: "render_still", arguments: { scene, session: "reuse" } }));
  assert.match(first, /on the warm worker: .* 2 dirty node\(s\), cache \d+ hit\(s\) \/ \d+ miss\(es\)/, first);
  scene.nodes.b.transform.position = [-1.5, 0, 0];
  const second = textOf(await c.callTool({ name: "render_still", arguments: { scene, session: "reuse" } }));
  assert.match(second, /1 dirty node\(s\), cache 2 hit\(s\) \/ 0 miss\(es\), warm renderer/, second);
  const patched = await c.callTool({ name: "patch_scene", arguments: { session: "reuse", patch: [{ op: "replace", path: "/nodes/a/transform/position", value: [0, 1, 0] }] } });
  assert.equal(patched.isError, undefined, textOf(patched));
  assert.match(textOf(patched), /changed: transform \(nodes a\)/);
  const third = await c.callTool({ name: "render_still", arguments: { session: "reuse" } });
  assert.equal(third.isError, undefined, textOf(third));
  const bad = await c.callTool({ name: "patch_scene", arguments: { session: "reuse", patch: [{ op: "replace", path: "/nodes/zzz/transform/position", value: [0, 0, 0] }] } });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /Patch rejected/);
  await c.close();
});

test("verify_scene reports like motion-sdk verify --json", { skip: !bin && "set MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const scene = { canvas: { width: 128, height: 128, fps: 30 }, timeline: { duration: 1, tracks: { up: { target: "ball", property: "position", keyframes: [{ t: 0, value: [0, 0, 0] }, { t: 1, value: [0, 2, 0] }] } } }, nodes: { ball: { mesh: { geometry: { sphere: {} } } } } };
  const pass = textOf(await c.callTool({ name: "verify_scene", arguments: { scene, checks: [{ moves: { node: "ball", direction: "up" } }] } }));
  assert.match(pass, /^PASS: 1\/1 checks \(warm worker/, pass);
  const again = textOf(await c.callTool({ name: "verify_scene", arguments: { scene, checks: [{ moves: { node: "ball", direction: "up" } }] } }));
  assert.match(again, /answered from memory/);
  const fail = textOf(await c.callTool({ name: "verify_scene", arguments: { scene, checks: { checks: [{ moves: { node: "ball", direction: "down" } }] } } }));
  assert.match(fail, /^FAIL: 0\/1/, fail);
  process.env.MOTION_MCP_WORKER = "0";
  try {
    const cold = textOf(await c.callTool({ name: "verify_scene", arguments: { scene, checks: [{ moves: { node: "ball", direction: "down" } }] } }));
    assert.match(cold, /^FAIL: 0\/1 checks passed \(motion-sdk verify/, cold);
    const report = (t: string) => JSON.parse(t.slice(t.indexOf("\n")));
    assert.deepEqual(report(cold), report(fail), "same report warm and cold");
  } finally {
    delete process.env.MOTION_MCP_WORKER;
  }
  await c.close();
});

test("render_video writes an MP4", { skip: !bin && "set MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const scene = { canvas: { width: 128, height: 128, fps: 12 }, timeline: { duration: 0.5 }, nodes: { orb: { mesh: { geometry: { sphere: {} } } } } };
  const file = join(out, "orb.mp4");
  const r = await c.callTool({ name: "render_video", arguments: { scene, width: 128, height: 128, fps: 12, duration: 0.5, out: file } });
  assert.equal(r.isError, undefined, textOf(r));
  assert.ok(statSync(file).size > 100);
  await c.close();
});

test("studio_preview returns the four-view sheet", { skip: !bin && "set MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const scene = { nodes: { orb: { mesh: { geometry: { sphere: {} } } }, slab: { transform: { position: [0, -1, 0] }, mesh: { geometry: { box: { size: [3, 0.2, 3] } } } } } };
  const r = await c.callTool({ name: "studio_preview", arguments: { scene, size: 192 } });
  assert.equal(r.isError, undefined, textOf(r));
  assert.match(textOf(r), /three-quarter/);
  const img = ((r as { content: unknown }).content as { type: string; data?: string; mimeType?: string }[]).find((x) => x.type === "image");
  const png = Buffer.from(img!.data!, "base64");
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [192, 192]);
  await c.close();
});

test("export_glb writes the scene as binary glTF", { skip: !bin && "set MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const scene = { nodes: { a: { mesh: { geometry: { box: {} } } }, b: { transform: { position: [2, 0, 0] }, mesh: { geometry: { box: {} } } } } };
  const file = join(out, "boxes.glb");
  const r = await c.callTool({ name: "export_glb", arguments: { scene, out: file } });
  assert.equal(r.isError, undefined, textOf(r));
  const glb = readFileSync(file);
  assert.equal(glb.subarray(0, 4).toString(), "glTF");
  assert.equal(glb.readUInt32LE(8), glb.length);
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  assert.equal(json.nodes.length, 2);
  assert.equal(json.meshes.length, 1, "both boxes share one mesh");
  await c.close();
});

test("img2scene_compare scores a render against a reference", { skip: !(bin && existsSync(join(dirname(bin), "motion-sdk-img2scene"))) && "needs motion-sdk-img2scene next to MOTION_SDK_BIN" }, async () => {
  const c = await connect("local");
  const scene = { canvas: { width: 128, height: 128 }, nodes: { orb: { mesh: { geometry: { sphere: {} } } } } };
  const ref = join(out, "ref.png");
  const still = await c.callTool({ name: "render_still", arguments: { scene, out: ref } });
  assert.equal(still.isError, undefined, textOf(still));
  const r = await c.callTool({ name: "img2scene_compare", arguments: { scene, reference: ref } });
  assert.equal(r.isError, undefined, textOf(r));
  assert.match(textOf(r), /iou/i);
  await c.close();
});

test("img2scene_mesh is registered with a backend and runs it", async () => {
  const fake = join(out, "fake-img2mesh.mjs");
  writeFileSync(fake, `import { writeFileSync } from "node:fs"; writeFileSync(process.argv[3], Buffer.from("glTF\\x02\\x00\\x00\\x00"));`);
  const img = join(out, "in.png");
  writeFileSync(img, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  process.env.MOTION_IMG2MESH_CMD = `${process.execPath} ${fake}`;
  try {
    const c = await connect("local");
    assert.ok((await c.listTools()).tools.some((t) => t.name === "img2scene_mesh"));
    const r = await c.callTool({ name: "img2scene_mesh", arguments: { image: img, out: join(out, "mesh.glb") } });
    assert.equal(r.isError, undefined, textOf(r));
    assert.match(textOf(r), /"model"/);
    await c.close();
  } finally {
    delete process.env.MOTION_IMG2MESH_CMD;
  }
});

test("resources and the create_scene prompt", async () => {
  const c = await connect("remote");
  const { resources } = await c.listResources();
  assert.ok(resources.length > content.docs.length);
  const page = await c.readResource({ uri: "motion://docs/features/camera" });
  assert.match(String((page.contents[0] as { text?: string }).text), /^# Camera/);
  const { prompts } = await c.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name), ["create_scene"]);
  const p = await c.getPrompt({ name: "create_scene", arguments: { brief: "a bouncing ball" } });
  assert.match(JSON.stringify(p.messages), /bouncing ball/);
  await c.close();
});

async function listen(handler: ReturnType<typeof createHttpHandler>): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/mcp`, server };
}

test("Streamable HTTP: local handler serves the tools and rate-limits", async () => {
  const handler = createHttpHandler(() => createMotionServer({ mode: "remote", content, validator }), { rateLimit: 8, trustProxy: false });
  const { url, server } = await listen(handler);
  try {
    const c = new Client({ name: "motion-mcp-test", version: "0" });
    await c.connect(new StreamableHTTPClientTransport(new URL(url)));
    assert.deepEqual((await c.listTools()).tools.map((t) => t.name).sort(), REMOTE_TOOLS);
    assert.match(textOf(await c.callTool({ name: "validate_scene", arguments: { scene: { nodes: {} } } })), /^Valid/);
    let status = 0;
    for (let i = 0; i < 10 && status !== 429; i++) {
      status = (await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: i, method: "ping" }) })).status;
    }
    assert.equal(status, 429);
    await c.close();
  } finally {
    server.close();
  }
});

test("stdio: the built CLI lists the local tools", async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(dist, "cli.js")], env: { ...process.env, MOTION_IMG2MESH_CMD: "", MOTION_IMG2MESH_URL: "" } as Record<string, string>, stderr: "pipe" });
  const c = new Client({ name: "motion-mcp-test", version: "0" });
  await c.connect(transport);
  assert.deepEqual((await c.listTools()).tools.map((t) => t.name).sort(), LOCAL_TOOLS);
  assert.match(textOf(await c.callTool({ name: "search_docs", arguments: { query: "film shots beats" } })), /guides\/films/);
  await c.close();
});

test("the CLI prints help", async () => {
  const child = spawn(process.execPath, [join(dist, "cli.js"), "--help"]);
  let s = "";
  child.stdout.on("data", (d) => (s += d));
  await new Promise((r) => child.on("close", r));
  assert.match(s, /--http/);
});
