/**
 * The remote server as one Node request handler: MCP over Streamable HTTP at
 * /mcp behind GitHub sign-in (./auth.ts), plus the OAuth endpoints and
 * discovery metadata. Used by the Vercel function on motionsdk.dev and by
 * `motion-sdk-mcp --http --remote`.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { GitHubOAuthProvider, originOf, PATHS, type GitHubAuthOptions } from "./auth.ts";
import { createHttpHandler } from "./http.ts";
import type { ToolCallHook } from "./server.ts";
import type { Tracker } from "./tracking.ts";

export interface RemoteOptions {
  /** Builds a fresh MCP server per request; pass `onToolCall` through to `createMotionServer`. */
  server: (hooks: { onToolCall?: ToolCallHook }) => McpServer;
  /**
   * Sign-in capture (./tracking.ts): when enabled, sign-in shows the opt-in page and
   * asks GitHub for the email, then records the sign-in (Resend + PostHog) and each
   * tool call (PostHog). Fire-and-forget; omit or leave unconfigured for none.
   */
  tracker?: Tracker;
  /** GitHub sign-in; when undefined the endpoint answers 503 (fail closed). */
  github?: GitHubAuthOptions;
  /** MCP requests per minute per GitHub user (default 60; 0 disables). */
  rateLimit?: number;
  /** Behind a proxy that sets x-forwarded-* (Vercel). Default true. */
  trustProxy?: boolean;
  /** Rate limits on the OAuth endpoints (default on; tests turn them off). */
  oauthRateLimit?: boolean;
  /**
   * MCP requests per minute per client IP, checked before the bearer token so
   * token guessing is throttled too (default 300; 0 disables). The per-user
   * `rateLimit` still applies after sign-in.
   */
  ipRateLimit?: number;
}

const SCOPES: string[] = [];

export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}${PATHS.mcp}`,
    authorization_servers: [origin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Motion SDK",
    resource_documentation: "https://motionsdk.dev/docs/agents/mcp",
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}${PATHS.authorize}`,
    token_endpoint: `${origin}${PATHS.token}`,
    registration_endpoint: `${origin}${PATHS.register}`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
    scopes_supported: SCOPES,
    service_documentation: "https://motionsdk.dev/docs/agents/mcp",
  };
}

export function createRemoteHandler(o: RemoteOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", o.trustProxy ?? true);
  const prmPaths = [PATHS.prm, `${PATHS.prm}${PATHS.mcp}`];
  const asmPaths = [PATHS.asm, `${PATHS.asm}${PATHS.mcp}`];
  const mcpPaths = [PATHS.mcp, "/api/mcp"];

  if (!o.github) {
    const off = (_req: express.Request, res: express.Response) => {
      res.status(503).set(Object.fromEntries([["cache-control", "no-store"]])).json({ error: "temporarily_unavailable", error_description: "GitHub sign-in is not configured on this deployment (GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET)." });
    };
    app.all([...mcpPaths, ...prmPaths, ...asmPaths, PATHS.authorize, PATHS.token, PATHS.register, PATHS.callback], cors(), off);
    return app as unknown as (req: IncomingMessage, res: ServerResponse) => void;
  }

  const tracker = o.tracker?.enabled ? o.tracker : undefined;
  const provider = new GitHubOAuthProvider(tracker ? { ...o.github, onSignIn: (e) => void tracker.signedIn(e) } : o.github);
  const origin = (req: IncomingMessage) => originOf(req, o.github!.publicUrl);
  const limit = o.oauthRateLimit === false ? { rateLimit: false as const } : {};
  // Per-IP limits on the routes the SDK handlers don't cover. `trust proxy` is deliberate
  // (Vercel sets x-forwarded-for), so that check is off; the default key groups IPv6 by /56.
  const consentLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { trustProxy: false },
    skip: () => o.oauthRateLimit === false,
    message: { error: "too_many_requests", error_description: "Too many sign-in requests; try again later" },
  });
  const ipLimit = o.ipRateLimit ?? 300;
  const mcpIpLimit = rateLimit({
    windowMs: 60 * 1000,
    limit: ipLimit,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { trustProxy: false },
    skip: (req) => ipLimit <= 0 || req.method === "OPTIONS",
    handler: (_req, res) => {
      res.status(429).set("access-control-allow-origin", "*").json({ jsonrpc: "2.0", error: { code: -32029, message: `Rate limit: ${ipLimit} requests per minute per IP` }, id: null });
    },
  });

  app.get(prmPaths, cors(), (req, res) => {
    res.set("cache-control", "public, max-age=300").json(protectedResourceMetadata(origin(req)));
  });
  app.get(asmPaths, cors(), (req, res) => {
    res.set("cache-control", "public, max-age=300").json(authorizationServerMetadata(origin(req)));
  });
  app.post(PATHS.consent, consentLimit, express.urlencoded({ extended: false, limit: "8kb" }), (req, res) => void provider.consent(req, res));
  app.use(PATHS.authorize, authorizationHandler({ provider, ...limit }));
  app.use(PATHS.token, tokenHandler({ provider, ...limit }));
  app.use(PATHS.register, clientRegistrationHandler({ clientsStore: provider.clientsStore, clientSecretExpirySeconds: 0, ...limit }));
  app.get(PATHS.callback, consentLimit, (req, res) => void provider.callback(req, res));

  const mcp = createHttpHandler((req) => {
    const who = (req as IncomingMessage & { auth?: AuthInfo }).auth?.extra as { githubId?: number; login?: string } | undefined;
    return o.server({ onToolCall: tracker ? (e) => void tracker.toolCalled({ ...e, githubId: who?.githubId, login: who?.login }) : undefined });
  }, {
    rateLimit: o.rateLimit ?? 60,
    trustProxy: o.trustProxy ?? true,
    rateKey: (req) => {
      const login = (req as IncomingMessage & { auth?: AuthInfo }).auth?.extra?.login;
      return login ? `github:${login}` : undefined;
    },
  });
  app.all(mcpPaths, mcpIpLimit, async (req, res) => {
    if (req.method === "OPTIONS") return void mcp(req, res);
    const o2 = origin(req);
    const challenge = (error: string, description: string) => {
      res.status(401)
        .set("www-authenticate", `Bearer error="${error}", error_description="${description}", resource_metadata="${o2}${PATHS.prm}${PATHS.mcp}"`)
        .set("access-control-allow-origin", "*")
        .set("access-control-expose-headers", "www-authenticate, mcp-session-id, mcp-protocol-version")
        .json({ error, error_description: description });
    };
    const m = (req.headers.authorization ?? "").match(/^Bearer\s+(\S+)$/i);
    if (!m) return challenge("invalid_token", "Sign in with GitHub: this server requires a bearer token");
    let auth: AuthInfo;
    try {
      auth = await provider.verifyAccessToken(m[1]);
    } catch {
      return challenge("invalid_token", "Invalid or expired access token");
    }
    if (auth.resource && auth.resource.href !== `${o2}${PATHS.mcp}`) return challenge("invalid_token", "Token was issued for another resource");
    (req as unknown as { auth: AuthInfo }).auth = auth;
    await mcp(req, res);
  });
  return app as unknown as (req: IncomingMessage, res: ServerResponse) => void;
}
