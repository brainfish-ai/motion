/**
 * GitHub sign-in for the remote server, following the MCP authorization spec
 * (OAuth 2.1 with PKCE, RFC 9728 protected-resource metadata, RFC 8414
 * authorization-server metadata, RFC 7591 dynamic client registration).
 *
 * The server is its own authorization server and delegates the login to a
 * GitHub OAuth App: /mcp/authorize sends the user to GitHub, GitHub returns to
 * /mcp/oauth/callback, and the server issues its own short-lived tokens bound
 * to the GitHub user. GitHub's token is used once to read the user (and their
 * orgs, for an org allowlist) and is never stored or returned.
 *
 * Stateless: registered clients, authorization codes and tokens are sealed
 * (AES-256-GCM) with a key from MOTION_MCP_AUTH_SECRET (required: it is never
 * derived from the GitHub client secret). No database or KV. The trade-off:
 * a code can't be marked used, so codes live 2 minutes and need the PKCE
 * verifier, and tokens can't be revoked before they expire (access 1 hour,
 * refresh 7 days; rotating the secret revokes everything).
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Request, Response } from "express";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { consentCsp, consentPage } from "./consent.ts";
import { trimTrailingSlashes } from "./text.ts";
import type { SignInEvent } from "./tracking.ts";

export interface GitHubAuthOptions {
  clientId: string;
  clientSecret: string;
  /** Sealing key material (MOTION_MCP_AUTH_SECRET). Required; keep it independent of clientSecret. */
  secret: string;
  /** Allowed GitHub logins and `org:<name>` entries; empty allows any GitHub user. */
  allowlist?: string[];
  /**
   * The server's public origin, e.g. https://motionsdk.dev (MOTION_MCP_PUBLIC_URL). Required:
   * redirect URIs and metadata are built from it, never from request headers. https, or
   * http on a loopback host for local development.
   */
  publicUrl: string;
  /** GitHub web and API origins (tests point these at a mock). */
  githubUrl?: string;
  githubApiUrl?: string;
  accessTtl?: number;
  refreshTtl?: number;
  /**
   * Sign-in capture. When set, /mcp/authorize first shows a page with an
   * unticked "Email me Motion SDK updates" box, GitHub is asked for `user:email`,
   * and this is called (not awaited, must not throw) after each sign-in with the
   * verified primary email and the box's value. Unset: no page, no email scope.
   */
  onSignIn?: (e: SignInEvent) => void;
}

export const PATHS = {
  mcp: "/mcp",
  authorize: "/mcp/authorize",
  consent: "/mcp/consent",
  token: "/mcp/token",
  register: "/mcp/register",
  callback: "/mcp/oauth/callback",
  prm: "/.well-known/oauth-protected-resource",
  asm: "/.well-known/oauth-authorization-server",
} as const;

const CODE_TTL = 120;
const STATE_TTL = 600;

/** Parse MOTION_MCP_ALLOWLIST: comma or space separated logins and `org:<name>`. */
export function parseAllowlist(value: string | undefined): string[] {
  return (value ?? "").split(/[\s,]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** The public origin: always the configured URL. Request headers (Host, X-Forwarded-*) are never trusted. */
export function originOf(_req: IncomingMessage, publicUrl: string): string {
  return trimTrailingSlashes(publicUrl);
}

const isLoopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

/** Validate MOTION_MCP_PUBLIC_URL: an origin over https (http only on a loopback host). Returns it without a trailing slash. */
export function checkPublicUrl(value: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error("MOTION_MCP_PUBLIC_URL must be a URL such as https://motionsdk.dev");
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u.hostname))) {
    throw new Error("MOTION_MCP_PUBLIC_URL must use https (http is only allowed for localhost)");
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) {
    throw new Error("MOTION_MCP_PUBLIC_URL must be an origin only, e.g. https://motionsdk.dev");
  }
  return u.origin;
}

/** Name of the cookie that ties a callback to the browser that started the sign-in. */
const bindCookie = (secure: boolean) => (secure ? "__Host-motion_mcp_bind" : "motion_mcp_bind");

function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

const sameValue = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

class Sealer {
  private key: Buffer;
  constructor(material: string) {
    this.key = Buffer.from(hkdfSync("sha256", material, "motion-sdk-mcp", "seal-v1", 32));
  }
  seal(kind: string, payload: Record<string, unknown>, ttl: number): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv, { authTagLength: 16 });
    c.setAAD(Buffer.from(kind));
    const body = Buffer.concat([c.update(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttl })), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
  }
  open<T extends Record<string, unknown>>(kind: string, token: string): (T & { exp: number }) | null {
    try {
      const buf = Buffer.from(token, "base64url");
      if (buf.length < 29) return null;
      const d = createDecipheriv("aes-256-gcm", this.key, buf.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(Buffer.from(kind));
      d.setAuthTag(buf.subarray(12, 28));
      const out = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8")) as T & { exp: number };
      return out.exp > Math.floor(Date.now() / 1000) ? out : null;
    } catch {
      return null;
    }
  }
}

const clientKey = (clientId: string) => createHash("sha256").update(clientId).digest("base64url").slice(0, 22);

interface Grant extends Record<string, unknown> {
  sub: number;
  login: string;
  ck: string;
  scopes: string[];
  res?: string;
}

export interface GitHubUser {
  id: number;
  login: string;
  name?: string | null;
  avatar_url?: string | null;
}

interface GitHubEmail {
  email: string;
  primary?: boolean;
  verified?: boolean;
}

/** The verified primary email, else any verified non-noreply address; undefined when GitHub gave none. */
export function pickEmail(emails: GitHubEmail[]): string | undefined {
  const ok = emails.filter((e) => e.verified && typeof e.email === "string" && e.email.includes("@"));
  const pick = ok.find((e) => e.primary) ?? ok.find((e) => !/@users\.noreply\.github\.com$/i.test(e.email));
  return pick?.email.toLowerCase();
}

type OAuthRequest = { ck: string; ru: string; cc: string; st?: string; sc: string[]; res?: string };

export class GitHubOAuthProvider implements OAuthServerProvider {
  private sealer: Sealer;
  readonly allowlist: string[];
  readonly github: string;
  readonly api: string;
  readonly accessTtl: number;
  readonly refreshTtl: number;
  readonly o: GitHubAuthOptions;

  constructor(o: GitHubAuthOptions) {
    if (!o.secret?.trim()) throw new Error("MOTION_MCP_AUTH_SECRET is required (it seals client ids, codes and tokens)");
    if (!o.publicUrl?.trim()) throw new Error("MOTION_MCP_PUBLIC_URL is required (the server's public https origin)");
    this.o = { ...o, publicUrl: checkPublicUrl(o.publicUrl.trim()) };
    this.sealer = new Sealer(o.secret);
    this.allowlist = (o.allowlist ?? []).map((s) => s.toLowerCase());
    this.github = trimTrailingSlashes(o.githubUrl ?? "https://github.com");
    this.api = trimTrailingSlashes(o.githubApiUrl ?? "https://api.github.com");
    this.accessTtl = o.accessTtl ?? 3600;
    this.refreshTtl = o.refreshTtl ?? 7 * 24 * 3600;
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    // The client id is the sealed registration, so nothing is stored.
    return {
      getClient: async (clientId: string) => {
        const c = this.sealer.open<{ m: Omit<OAuthClientInformationFull, "client_id"> }>("client", clientId);
        return c ? { ...c.m, client_id: clientId } : undefined;
      },
      registerClient: async (client: Omit<OAuthClientInformationFull, "client_id" | "client_id_issued_at">) => {
        const m = {
          redirect_uris: client.redirect_uris,
          token_endpoint_auth_method: client.token_endpoint_auth_method,
          grant_types: client.grant_types,
          response_types: client.response_types,
          client_name: client.client_name,
          scope: client.scope,
          client_secret: client.client_secret,
          client_secret_expires_at: client.client_secret_expires_at,
        };
        const ttl = client.client_secret_expires_at ? client.client_secret_expires_at - Math.floor(Date.now() / 1000) : 10 * 365 * 24 * 3600;
        const client_id = this.sealer.seal("client", { m }, Math.max(ttl, 60));
        return { ...client, client_id, client_id_issued_at: Math.floor(Date.now() / 1000) };
      },
    };
  }

  callbackUrl(req: IncomingMessage): string {
    return `${originOf(req, this.o.publicUrl)}${PATHS.callback}`;
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const request: OAuthRequest = {
      ck: clientKey(client.client_id),
      ru: params.redirectUri,
      cc: params.codeChallenge,
      st: params.state,
      sc: params.scopes ?? [],
      res: params.resource?.href,
    };
    if (!this.o.onSignIn) return this.toGitHub(res, { ...request, cn: client.client_name, oi: false });
    // Sign-in capture is on: ask about product emails before GitHub.
    let host: string | undefined;
    try {
      host = new URL(params.redirectUri).host;
    } catch {
      host = undefined;
    }
    const token = this.sealer.seal("consent", { ...request, cn: client.client_name }, STATE_TTL);
    res.status(200)
      .set({ "cache-control": "no-store", "content-security-policy": consentCsp(new URL(this.github).origin), "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" })
      .type("html")
      .send(consentPage({ clientName: client.client_name, returnsTo: host, action: PATHS.consent, token }));
  }

  /** POST /mcp/consent: the sign-in page's form. Carries the checkbox to GitHub in the sealed state. */
  async consent(req: Request, res: Response): Promise<void> {
    res.setHeader("Cache-Control", "no-store");
    const b = (req.body ?? {}) as { s?: unknown; optin?: unknown };
    const pre = typeof b.s === "string" ? this.sealer.open<OAuthRequest & { cn?: string }>("consent", b.s) : null;
    if (!pre) {
      res.status(400).type("text/plain").send("Sign-in expired or invalid. Start again from your MCP client.");
      return;
    }
    const { exp: _exp, ...request } = pre;
    this.toGitHub(res, { ...request, oi: b.optin === "1" });
  }

  private toGitHub(res: Response, request: OAuthRequest & { cn?: string; oi: boolean }): void {
    // Bind the sign-in to this browser: the state carries a nonce and the same nonce is set
    // as a cookie, which the callback must present. A callback URL minted by someone else
    // (login CSRF) arrives without the cookie and is refused.
    const nonce = randomBytes(18).toString("base64url");
    const secure = this.o.publicUrl.startsWith("https:");
    res.append("Set-Cookie", `${bindCookie(secure)}=${nonce}; Max-Age=${STATE_TTL}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
    const state = this.sealer.seal("state", { ...request, nn: nonce }, STATE_TTL);
    const url = new URL(`${this.github}/login/oauth/authorize`);
    url.searchParams.set("client_id", this.o.clientId);
    url.searchParams.set("redirect_uri", this.callbackUrl(res.req));
    url.searchParams.set("state", state);
    // `user:email` reads the verified primary email (sign-in capture); org allowlists
    // need `read:org`. Otherwise ask for nothing beyond the public profile.
    const scopes = [...(this.o.onSignIn ? ["user:email"] : []), ...(this.allowlist.some((a) => a.startsWith("org:")) ? ["read:org"] : [])];
    url.searchParams.set("scope", scopes.join(" "));
    url.searchParams.set("allow_signup", "true");
    res.redirect(302, url.href);
  }

  /** GET /mcp/oauth/callback: GitHub's redirect back. */
  async callback(req: Request, res: Response): Promise<void> {
    res.setHeader("Cache-Control", "no-store");
    const q = req.query as Record<string, string | undefined>;
    const st = q.state ? this.sealer.open<OAuthRequest & { cn?: string; oi?: boolean; nn?: string }>("state", q.state) : null;
    if (!st) {
      res.status(400).type("text/plain").send("Sign-in expired or invalid. Start again from your MCP client.");
      return;
    }
    const secure = this.o.publicUrl.startsWith("https:");
    const bound = readCookie(req, bindCookie(secure));
    // Single use: clear the cookie whatever happens next.
    res.append("Set-Cookie", `${bindCookie(secure)}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
    if (!st.nn || !bound || !sameValue(st.nn, bound)) {
      res.status(400).type("text/plain").send("This sign-in was not started in this browser. Start again from your MCP client.");
      return;
    }
    const back = (params: Record<string, string>) => {
      const u = new URL(st.ru);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      if (st.st !== undefined) u.searchParams.set("state", st.st);
      res.redirect(302, u.href);
    };
    if (q.error || !q.code) {
      back({ error: "access_denied", error_description: q.error_description ?? q.error ?? "GitHub sign-in was cancelled" });
      return;
    }
    let user: GitHubUser;
    let gh: string;
    try {
      gh = await this.githubToken(q.code, this.callbackUrl(req));
      user = await this.githubJson<GitHubUser>("/user", gh);
      if (!(await this.allowed(user, gh))) {
        back({ error: "access_denied", error_description: `GitHub user ${user.login} is not allowed on this server` });
        return;
      }
    } catch (e) {
      back({ error: "server_error", error_description: `GitHub sign-in failed: ${(e as Error).message}` });
      return;
    }
    if (this.o.onSignIn) await this.recordSignIn(user, gh, st.oi === true, st.cn);
    const code = this.sealer.seal("code", { sub: user.id, login: user.login, ck: st.ck, ru: st.ru, cc: st.cc, scopes: st.sc, res: st.res }, CODE_TTL);
    back({ code });
  }

  /** Read the verified primary email and hand the sign-in to `onSignIn`. Never throws and never blocks sign-in. */
  private async recordSignIn(user: GitHubUser, token: string, optedIn: boolean, clientName?: string): Promise<void> {
    let email: string | undefined;
    try {
      email = pickEmail(await this.githubJson<GitHubEmail[]>("/user/emails?per_page=100", token));
    } catch {
      email = undefined;
    }
    try {
      this.o.onSignIn?.({ id: user.id, login: user.login, name: user.name, email, avatarUrl: user.avatar_url, optedIn, clientName });
    } catch {
      // tracking must never break sign-in
    }
  }

  private async githubToken(code: string, redirectUri: string): Promise<string> {
    const r = await fetch(`${this.github}/login/oauth/access_token`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ client_id: this.o.clientId, client_secret: this.o.clientSecret, code, redirect_uri: redirectUri }),
      signal: AbortSignal.timeout(10_000),
    });
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
    if (!r.ok || !j.access_token) throw new Error(j.error_description ?? j.error ?? `token exchange returned ${r.status}`);
    return j.access_token;
  }

  private async githubJson<T>(path: string, token: string): Promise<T> {
    const r = await fetch(`${this.api}${path}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "motion-sdk-mcp", "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`GitHub ${path} returned ${r.status}`);
    return (await r.json()) as T;
  }

  private async allowed(user: GitHubUser, token: string): Promise<boolean> {
    if (!this.allowlist.length) return true;
    if (this.allowlist.includes(user.login.toLowerCase())) return true;
    const orgs = this.allowlist.filter((a) => a.startsWith("org:")).map((a) => a.slice(4));
    if (!orgs.length) return false;
    const mine = await this.githubJson<{ login: string }[]>("/user/orgs?per_page=100", token);
    return mine.some((o) => orgs.includes(o.login.toLowerCase()));
  }

  private grant(client: OAuthClientInformationFull, sealed: Grant | null): Grant {
    if (!sealed || sealed.ck !== clientKey(client.client_id)) throw new InvalidGrantError("Invalid or expired grant");
    return sealed;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
    const g = this.grant(client, this.sealer.open<Grant & { cc: string; ru: string }>("code", code));
    return g.cc as string;
  }

  private tokens(g: Grant): OAuthTokens {
    const base: Grant = { sub: g.sub, login: g.login, ck: g.ck, scopes: g.scopes, res: g.res };
    return {
      access_token: this.sealer.seal("access", base, this.accessTtl),
      token_type: "Bearer",
      expires_in: this.accessTtl,
      refresh_token: this.sealer.seal("refresh", base, this.refreshTtl),
      scope: g.scopes.join(" ") || undefined,
    };
  }

  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _verifier?: string, redirectUri?: string, resource?: URL): Promise<OAuthTokens> {
    const g = this.grant(client, this.sealer.open<Grant & { ru: string }>("code", code));
    if (redirectUri && redirectUri !== g.ru) throw new InvalidGrantError("redirect_uri does not match the authorization request");
    if (resource && g.res && resource.href !== g.res) throw new InvalidGrantError("resource does not match the authorization request");
    return this.tokens({ ...g, res: g.res ?? resource?.href });
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    const g = this.grant(client, this.sealer.open<Grant>("refresh", refreshToken));
    if (this.allowlist.length && !this.allowlist.includes(g.login.toLowerCase()) && !this.allowlist.some((a) => a.startsWith("org:"))) {
      throw new InvalidGrantError("GitHub user is no longer allowed");
    }
    if (resource && g.res && resource.href !== g.res) throw new InvalidGrantError("resource does not match the original grant");
    const narrowed = scopes?.length ? scopes.filter((s) => g.scopes.includes(s)) : g.scopes;
    return this.tokens({ ...g, scopes: narrowed });
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const g = this.sealer.open<Grant>("access", token);
    if (!g) throw new InvalidTokenError("Invalid or expired access token");
    return { token, clientId: g.ck, scopes: g.scopes, expiresAt: g.exp, resource: g.res ? new URL(g.res) : undefined, extra: { githubId: g.sub, login: g.login } };
  }

  /** For tests and ops: a token as /mcp/token would issue it. */
  mintAccessToken(user: GitHubUser, clientId = "test-client", resource?: string): string {
    return this.sealer.seal("access", { sub: user.id, login: user.login, ck: clientKey(clientId), scopes: [], res: resource }, this.accessTtl);
  }
}

/**
 * GitHub sign-in from the environment: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET,
 * MOTION_MCP_AUTH_SECRET and MOTION_MCP_PUBLIC_URL, and optionally
 * MOTION_MCP_ALLOWLIST. Undefined when the client id or secret is missing
 * (sign-in off); throws when sign-in is configured but the auth secret or public
 * URL is missing, so the server fails closed instead of guessing.
 */
export function githubAuthFromEnv(env: NodeJS.ProcessEnv = process.env): GitHubAuthOptions | undefined {
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return undefined;
  const secret = env.MOTION_MCP_AUTH_SECRET?.trim();
  const publicUrl = env.MOTION_MCP_PUBLIC_URL?.trim();
  if (!secret) throw new Error("MOTION_MCP_AUTH_SECRET is required when GitHub sign-in is configured");
  if (!publicUrl) throw new Error("MOTION_MCP_PUBLIC_URL is required when GitHub sign-in is configured (e.g. https://motionsdk.dev)");
  return { clientId, clientSecret, secret, allowlist: parseAllowlist(env.MOTION_MCP_ALLOWLIST), publicUrl: checkPublicUrl(publicUrl) };
}
