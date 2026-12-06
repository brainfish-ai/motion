/**
 * Streamable HTTP for the MCP server (stateless, JSON responses): one fresh
 * server per POST, so it runs on serverless functions. Used by the Vercel
 * deployment and by `motion-sdk-mcp --http`.
 *
 * - Optional bearer auth: when `token` is set, requests need
 *   `Authorization: Bearer <token>`.
 * - Rate limit per client IP (fixed one-minute window, per instance).
 * - Request bodies over `maxBodyBytes` are refused.
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

export interface HttpOptions {
  /** Require `Authorization: Bearer <token>` (unset: open). */
  token?: string;
  /** Requests per minute per client IP (default 60; 0 disables). */
  rateLimit?: number;
  /** Largest request body (default 512 kB). */
  maxBodyBytes?: number;
  /** Trust `x-forwarded-for` / `x-real-ip` for the client IP (behind Vercel's proxy). Default true. */
  trustProxy?: boolean;
}

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version",
  "access-control-max-age": "86400",
};

function rpcError(res: ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...CORS, ...headers });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: status === 429 ? -32029 : status === 401 ? -32001 : -32000, message }, id: null }));
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = req.headers["x-forwarded-for"];
    const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
    if (first) return first;
    const real = req.headers["x-real-ip"];
    if (typeof real === "string" && real) return real;
  }
  return req.socket?.remoteAddress ?? "unknown";
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(req: IncomingMessage, max: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createHttpHandler(factory: () => McpServer, o: HttpOptions = {}) {
  const limit = o.rateLimit ?? 60;
  const maxBody = o.maxBodyBytes ?? 512 * 1024;
  const trustProxy = o.trustProxy ?? true;
  const windows = new Map<string, { start: number; count: number }>();

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS);
      res.end();
      return;
    }
    if (o.token) {
      const auth = req.headers.authorization ?? "";
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (!m || !sameToken(m[1].trim(), o.token)) {
        rpcError(res, 401, "Unauthorized: send Authorization: Bearer <token>", { "www-authenticate": 'Bearer realm="motion-sdk-mcp"' });
        return;
      }
    }
    if (limit > 0) {
      const ip = clientIp(req, trustProxy);
      const now = Date.now();
      const w = windows.get(ip);
      if (!w || now - w.start >= 60_000) {
        windows.set(ip, { start: now, count: 1 });
        if (windows.size > 10_000) for (const [k, v] of windows) if (now - v.start >= 60_000) windows.delete(k);
      } else if (++w.count > limit) {
        rpcError(res, 429, `Rate limit: ${limit} requests per minute`, { "retry-after": String(Math.ceil((w.start + 60_000 - now) / 1000)) });
        return;
      }
    }
    if (req.method !== "POST") {
      // Stateless server: no standalone SSE stream and no sessions to delete.
      rpcError(res, 405, "Method not allowed: POST JSON-RPC messages to this endpoint", { allow: "POST, OPTIONS" });
      return;
    }
    const raw = await readBody(req, maxBody);
    if (raw === null) {
      rpcError(res, 413, `Request body over ${maxBody} bytes`);
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      rpcError(res, 400, "Parse error: body is not JSON");
      return;
    }
    for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    const server = factory();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (!res.headersSent) rpcError(res, 500, "Internal error");
      console.error("mcp request failed:", e);
    }
  };
}
