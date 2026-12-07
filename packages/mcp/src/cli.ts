/**
 * motion-sdk-mcp: the Motion SDK MCP server.
 *
 *   npx @motion-sdk/mcp                      # stdio (Cursor, Claude Desktop, Claude Code)
 *   npx @motion-sdk/mcp --http --port 3333   # Streamable HTTP on http://127.0.0.1:3333/mcp
 *   npx @motion-sdk/mcp --http --remote      # the deployed remote server: read-only tools behind GitHub sign-in
 *
 * Env: MOTION_SDK_BIN (the motion-sdk CLI for renders), MOTION_MCP_OUT (where
 * renders go), MOTION_IMG2MESH_CMD / MOTION_IMG2MESH_URL (image-to-3D backend,
 * enables img2scene_mesh). --remote: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET,
 * MOTION_MCP_ALLOWLIST, MOTION_MCP_PUBLIC_URL, MOTION_MCP_AUTH_SECRET.
 * stdio and local --http have no auth (local --http binds to 127.0.0.1).
 */
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { githubAuthFromEnv } from "./auth.ts";
import { createHttpHandler } from "./http.ts";
import { createRemoteHandler } from "./remote.ts";
import { loadContent, loadValidator } from "./node.ts";
import { createMotionServer, type Mode, type ToolCallHook } from "./server.ts";
import { trackerFromEnv } from "./tracking.ts";
import { localStatus, registerLocalTools } from "./tools-local.ts";

const here = dirname(fileURLToPath(import.meta.url));
const dist = existsSync(join(here, "content.json")) ? here : join(here, "../dist");

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const value = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

if (flag("--help") || flag("-h")) {
  process.stdout.write(`motion-sdk-mcp: the Motion SDK MCP server

  motion-sdk-mcp                         stdio (default)
  motion-sdk-mcp --http [--port 3333] [--host 127.0.0.1] [--remote]
                                         Streamable HTTP at /mcp (no auth). --remote: the read-only tools
                                         behind GitHub sign-in, as deployed on motionsdk.dev/mcp

Env: MOTION_SDK_BIN, MOTION_MCP_OUT, MOTION_IMG2MESH_CMD | MOTION_IMG2MESH_URL
     --remote: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, MOTION_MCP_ALLOWLIST, MOTION_MCP_PUBLIC_URL,
               MOTION_MCP_AUTH_SECRET, MOTION_MCP_RATE_LIMIT; sign-in capture: RESEND_API_KEY,
               MOTION_MCP_RESEND_AUDIENCE_ID, POSTHOG_KEY, POSTHOG_HOST
`);
  process.exit(0);
}

const content = loadContent(dist);
const validator = loadValidator(dist);
const mode: Mode = flag("--remote") ? "remote" : "local";
const make = (hooks: { onToolCall?: ToolCallHook } = {}) => {
  const server = createMotionServer({ mode, content, validator, ...hooks });
  if (mode === "local") registerLocalTools(server, content, validator);
  return server;
};

if (flag("--http")) {
  const port = Number(value("--port") ?? process.env.PORT ?? 3333);
  const host = value("--host") ?? "127.0.0.1";
  const github = githubAuthFromEnv();
  const handle =
    mode === "remote"
      ? createRemoteHandler({ server: (hooks) => make(hooks), tracker: trackerFromEnv(), github, trustProxy: false, rateLimit: process.env.MOTION_MCP_RATE_LIMIT ? Number(process.env.MOTION_MCP_RATE_LIMIT) : 60 })
      : createHttpHandler(() => make(), { rateLimit: 0, trustProxy: false });
  createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (mode === "remote" || path === "/mcp" || path === "/api/mcp") return void handle(req, res);
    res.writeHead(path === "/" ? 200 : 404, { "content-type": "text/plain" });
    res.end(path === "/" ? `Motion SDK MCP server (${mode}). POST JSON-RPC to /mcp.\n` : "not found\n");
  }).listen(port, host, () => {
    console.error(`motion-sdk-mcp ${content.version} (${mode}) on http://${host}:${port}/mcp${mode === "remote" ? (github ? " (GitHub sign-in)" : " (GitHub sign-in not configured: answering 503)") : ""}`);
    if (mode === "local") console.error(localStatus());
  });
} else {
  const server = make();
  await server.connect(new StdioServerTransport());
  console.error(`motion-sdk-mcp ${content.version} (${mode}, stdio). ${mode === "local" ? localStatus() : ""}`);
}
