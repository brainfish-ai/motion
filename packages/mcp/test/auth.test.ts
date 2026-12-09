// The remote server's GitHub sign-in, end to end against a mock GitHub: the
// SDK's own OAuth client discovers the protected-resource and
// authorization-server metadata, registers dynamically, runs PKCE through
// /mcp/authorize -> GitHub -> /mcp/oauth/callback, and calls tools with the
// issued token. Needs `npm run build -w @motion-sdk/mcp` (dist/content.json).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { checkPublicUrl, GitHubOAuthProvider, githubAuthFromEnv, parseAllowlist, type GitHubAuthOptions } from "../src/auth.ts";
import { loadContent, loadValidator } from "../src/node.ts";
import { createRemoteHandler, type RemoteOptions } from "../src/remote.ts";
import { createMotionServer } from "../src/server.ts";

const dist = join(dirname(fileURLToPath(import.meta.url)), "../dist");
const content = loadContent(dist);
const validator = loadValidator(dist);

// --- mock GitHub -----------------------------------------------------------
const USERS: Record<string, { id: number; login: string; orgs: string[] }> = {
  octocat: { id: 1, login: "octocat", orgs: ["brainfish-ai"] },
  mallory: { id: 2, login: "mallory", orgs: ["elsewhere"] },
};
const gh = { user: "octocat", deny: false, clientId: "gh-client-id", clientSecret: "gh-client-secret", calls: [] as string[], lastScope: "" };
const codes = new Map<string, { login: string; redirect: string }>();

function body(req: IncomingMessage): Promise<string> {
  return new Promise((r) => {
    let s = "";
    req.on("data", (d) => (s += d));
    req.on("end", () => r(s));
  });
}

const github: Server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  gh.calls.push(`${req.method} ${url.pathname}`);
  if (url.pathname === "/login/oauth/authorize") {
    assert.equal(url.searchParams.get("client_id"), gh.clientId);
    gh.lastScope = url.searchParams.get("scope") ?? "";
    const back = new URL(url.searchParams.get("redirect_uri")!);
    back.searchParams.set("state", url.searchParams.get("state")!);
    if (gh.deny) back.searchParams.set("error", "access_denied");
    else {
      const code = `ghcode-${Math.random().toString(36).slice(2)}`;
      codes.set(code, { login: gh.user, redirect: url.searchParams.get("redirect_uri")! });
      back.searchParams.set("code", code);
    }
    res.writeHead(302, { location: back.href }).end();
    return;
  }
  if (url.pathname === "/login/oauth/access_token" && req.method === "POST") {
    const b = JSON.parse(await body(req));
    const c = codes.get(b.code);
    codes.delete(b.code);
    res.writeHead(200, { "content-type": "application/json" });
    if (b.client_id !== gh.clientId || b.client_secret !== gh.clientSecret || !c || c.redirect !== b.redirect_uri) return void res.end(JSON.stringify({ error: "bad_verification_code" }));
    return void res.end(JSON.stringify({ access_token: `gho_${c.login}`, token_type: "bearer" }));
  }
  const who = USERS[(req.headers.authorization ?? "").replace(/^Bearer gho_/, "")];
  if (!who) return void res.writeHead(401).end("{}");
  res.writeHead(200, { "content-type": "application/json" });
  if (url.pathname === "/user") return void res.end(JSON.stringify({ id: who.id, login: who.login }));
  if (url.pathname === "/user/orgs") return void res.end(JSON.stringify(who.orgs.map((login) => ({ login }))));
  res.writeHead(404).end();
});

async function listen(s: Server): Promise<string> {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
}
const ghUrl = await listen(github);

const SEAL = "test-sealing-secret-0123456789abcdef";

const servers: Server[] = [github];
after(() => servers.forEach((s) => s.close()));
async function start(extra: Partial<GitHubAuthOptions> = {}, rateLimit = 0, remote: Partial<RemoteOptions> = {}) {
  // The public URL must be the server's own origin, so listen first and build the handler after.
  let handler: (req: IncomingMessage, res: ServerResponse) => void = () => undefined;
  const server = createServer((req, res) => handler(req, res));
  servers.push(server);
  const origin = await listen(server);
  const opts: GitHubAuthOptions = { clientId: gh.clientId, clientSecret: gh.clientSecret, githubUrl: ghUrl, githubApiUrl: ghUrl, secret: SEAL, publicUrl: origin, ...extra };
  handler = createRemoteHandler({ server: () => createMotionServer({ mode: "remote", content, validator }), github: opts, rateLimit, trustProxy: false, oauthRateLimit: false, ...remote });
  return { origin, mcp: `${origin}/mcp`, provider: new GitHubOAuthProvider(opts) };
}

// --- an MCP client's OAuth state, in memory, with a scripted browser --------
class MemoryAuth implements OAuthClientProvider {
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authUrl?: URL;
  get redirectUrl() {
    return "http://127.0.0.1:65530/callback";
  }
  get clientMetadata(): OAuthClientMetadata {
    return { client_name: "test client", redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  }
  clientInformation() { return this.info; }
  saveClientInformation(i: OAuthClientInformationMixed) { this.info = i; }
  tokens() { return this.saved; }
  saveTokens(t: OAuthTokens) { this.saved = t; }
  redirectToAuthorization(u: URL) { this.authUrl = u; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
}

/** A tiny cookie jar: the browser keeps the sign-in binding cookie between redirects. */
function cookieHeader(jar: Map<string, string>): Record<string, string> {
  return jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {};
}
function storeCookies(jar: Map<string, string>, r: Response) {
  for (const c of r.headers.getSetCookie()) {
    const [pair, ...attrs] = c.split(";");
    const [k, ...v] = pair.split("=");
    if (attrs.some((a) => /^\s*max-age=0\s*$/i.test(a))) jar.delete(k.trim());
    else jar.set(k.trim(), v.join("="));
  }
}

/** Follow redirects like a browser until we land on the client's redirect URI. */
async function browse(start: URL, stopAt: string, jar: Map<string, string> = new Map()): Promise<URL> {
  let url = start.href;
  for (let i = 0; i < 6; i++) {
    if (url.startsWith(stopAt)) return new URL(url);
    const r = await fetch(url, { redirect: "manual", headers: cookieHeader(jar) });
    storeCookies(jar, r);
    const loc = r.headers.get("location");
    if (!loc) throw new Error(`no redirect from ${url}: ${r.status} ${await r.text()}`);
    url = new URL(loc, url).href;
  }
  throw new Error("too many redirects");
}

async function signIn(mcp: string, auth = new MemoryAuth()) {
  const first = new Client({ name: "t", version: "0" });
  await assert.rejects(first.connect(new StreamableHTTPClientTransport(new URL(mcp), { authProvider: auth })), UnauthorizedError);
  assert.ok(auth.authUrl, "client was sent to authorize");
  const landed = await browse(auth.authUrl!, auth.redirectUrl);
  return { auth, landed };
}

async function connected(mcp: string, auth: MemoryAuth, landed: URL) {
  const code = landed.searchParams.get("code");
  assert.ok(code, `no code: ${landed.search}`);
  const t = new StreamableHTTPClientTransport(new URL(mcp), { authProvider: auth });
  await t.finishAuth(code!);
  const c = new Client({ name: "t", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(mcp), { authProvider: auth }));
  return c;
}

const textOf = (r: unknown) => (((r as { content?: unknown }).content as { type: string; text?: string }[]) ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

test("unauthenticated MCP requests get a 401 pointing at the resource metadata", async () => {
  const { origin, mcp } = await start();
  const r = await fetch(mcp, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  assert.equal(r.status, 401);
  assert.match(r.headers.get("www-authenticate") ?? "", new RegExp(`resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`));
  const bad = await fetch(mcp, { method: "POST", headers: { authorization: "Bearer not-a-token", "content-type": "application/json" }, body: "{}" });
  assert.equal(bad.status, 401);
});

test("discovery metadata (RFC 9728, RFC 8414)", async () => {
  const { origin } = await start();
  for (const p of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
    const prm = await (await fetch(origin + p)).json() as any;
    assert.equal(prm.resource, `${origin}/mcp`);
    assert.deepEqual(prm.authorization_servers, [origin]);
  }
  const as = await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json() as any;
  assert.equal(as.issuer, origin);
  assert.equal(as.authorization_endpoint, `${origin}/mcp/authorize`);
  assert.equal(as.token_endpoint, `${origin}/mcp/token`);
  assert.equal(as.registration_endpoint, `${origin}/mcp/register`);
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
});

test("the SDK OAuth client signs in through GitHub and calls tools", async () => {
  const { mcp } = await start();
  gh.user = "octocat";
  const { auth, landed } = await signIn(mcp);
  assert.equal(gh.lastScope, "", "no extra GitHub scopes without an org allowlist");
  const c = await connected(mcp, auth, landed);
  const { tools } = await c.listTools();
  assert.ok(tools.some((t) => t.name === "validate_scene"));
  assert.ok(!tools.some((t) => t.name === "build_scene"), "no local tools remotely");
  assert.match(textOf(await c.callTool({ name: "validate_scene", arguments: { scene: { nodes: {} } } })), /^Valid/);
  assert.ok(auth.saved?.refresh_token && auth.saved.expires_in === 3600);
  await c.close();
});

test("refresh tokens rotate; codes need the PKCE verifier and the same client", async () => {
  const { origin, mcp } = await start();
  gh.user = "octocat";
  const { auth, landed } = await signIn(mcp);
  const code = landed.searchParams.get("code")!;
  const clientId = (auth.info as { client_id: string }).client_id;
  const token = (params: Record<string, string>) => fetch(`${origin}/mcp/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  const wrong = await token({ grant_type: "authorization_code", code, code_verifier: "x".repeat(43), client_id: clientId, redirect_uri: auth.redirectUrl });
  assert.equal(wrong.status, 400);
  assert.equal((await wrong.json() as any).error, "invalid_grant");
  const ok = await token({ grant_type: "authorization_code", code, code_verifier: auth.verifier, client_id: clientId, redirect_uri: auth.redirectUrl });
  const t = await ok.json() as any;
  assert.equal(ok.status, 200, JSON.stringify(t));
  const refreshed = await (await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: clientId })).json() as any;
  assert.ok(refreshed.access_token && refreshed.access_token !== t.access_token);
  // Another registered client can't redeem this client's refresh token.
  const other: { client_id: string } = await (await fetch(`${origin}/mcp/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["http://127.0.0.1:1/cb"], token_endpoint_auth_method: "none" }) })).json() as any;
  const stolen = await token({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: other.client_id });
  assert.equal(((await stolen.json() as any) as { error: string }).error, "invalid_grant");
});

test("tokens are bound to the resource and can't be forged", async () => {
  const { mcp, provider } = await start();
  const call = (tok: string) => fetch(mcp, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  assert.equal((await call(provider.mintAccessToken({ id: 1, login: "octocat" }, "c", mcp))).status, 200);
  assert.equal((await call(provider.mintAccessToken({ id: 1, login: "octocat" }, "c", "https://elsewhere.example/mcp"))).status, 401);
  const forged = new GitHubOAuthProvider({ clientId: "x", clientSecret: "another-secret", secret: "a-different-sealing-secret-abcdef012345", publicUrl: "http://127.0.0.1:1" }).mintAccessToken({ id: 1, login: "octocat" });
  assert.equal((await call(forged)).status, 401);
});

test("allowlist: logins and org:<name>; others are refused at sign-in", async () => {
  assert.deepEqual(parseAllowlist(" Octocat, org:Brainfish-AI  bob"), ["octocat", "org:brainfish-ai", "bob"]);
  const { mcp } = await start({ allowlist: ["org:brainfish-ai"] });
  gh.user = "mallory";
  const denied = await signIn(mcp);
  assert.equal(gh.lastScope, "read:org");
  assert.equal(denied.landed.searchParams.get("error"), "access_denied");
  assert.match(denied.landed.searchParams.get("error_description") ?? "", /mallory is not allowed/);
  gh.user = "octocat";
  const { auth, landed } = await signIn(mcp);
  const c = await connected(mcp, auth, landed);
  assert.ok((await c.listTools()).tools.length > 0);
  await c.close();
});

test("cancelling at GitHub returns access_denied to the client", async () => {
  const { mcp } = await start();
  gh.deny = true;
  try {
    const { landed } = await signIn(mcp);
    assert.equal(landed.searchParams.get("error"), "access_denied");
    assert.equal(landed.searchParams.get("code"), null);
  } finally {
    gh.deny = false;
  }
});

test("rate limit is per GitHub user", async () => {
  const { mcp, provider } = await start({}, 3);
  const ping = (login: string, id: number) => fetch(mcp, { method: "POST", headers: { authorization: `Bearer ${provider.mintAccessToken({ id, login }, "c", mcp)}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  const a = [];
  for (let i = 0; i < 4; i++) a.push((await ping("octocat", 1)).status);
  assert.deepEqual(a, [200, 200, 200, 429]);
  assert.equal((await ping("hubot", 3)).status, 200, "another user has their own budget");
});

test("MCP requests are rate limited per IP before the token is checked", async () => {
  const { mcp } = await start({}, 0, { ipRateLimit: 2 });
  const guess = () => fetch(mcp, { method: "POST", headers: { authorization: "Bearer guess", "content-type": "application/json" }, body: "{}" });
  const a = [];
  for (let i = 0; i < 3; i++) a.push((await guess()).status);
  assert.deepEqual(a, [401, 401, 429]);
  const r = await guess();
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  assert.equal(((await r.json()) as { error: { code: number } }).error.code, -32029);
  assert.equal((await fetch(mcp, { method: "OPTIONS" })).status, 204, "CORS preflights are not counted");
});

test("the consent and callback routes are rate limited per IP", async () => {
  const { origin } = await start({}, 0, { oauthRateLimit: true });
  const statuses = [];
  for (let i = 0; i < 101; i++) statuses.push((await fetch(`${origin}/mcp/oauth/callback`, { redirect: "manual" })).status);
  assert.ok(statuses.slice(0, 100).every((s) => s !== 429));
  assert.equal(statuses[100], 429);
  assert.equal((await fetch(`${origin}/mcp/consent`, { method: "POST", redirect: "manual" })).status, 429, "one budget for both");
});

test("without GitHub credentials the remote server fails closed", async () => {
  const handler = createRemoteHandler({ server: () => createMotionServer({ mode: "remote", content, validator }), trustProxy: false });
  const s = createServer((req, res) => handler(req, res));
  servers.push(s);
  const origin = await listen(s);
  const r = await fetch(`${origin}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  assert.equal(r.status, 503);
  assert.match(((await r.json() as any) as { error_description: string }).error_description, /GITHUB_CLIENT_ID/);
});

test("a sign-in callback minted in another browser is refused (login CSRF)", async () => {
  const { mcp } = await start();
  const auth = new MemoryAuth();
  const c = new Client({ name: "t", version: "0" });
  await assert.rejects(c.connect(new StreamableHTTPClientTransport(new URL(mcp), { authProvider: auth })), UnauthorizedError);
  // The attacker's browser starts the sign-in and keeps its cookie...
  const attacker = new Map<string, string>();
  const toGitHub = await fetch(auth.authUrl!, { redirect: "manual" });
  storeCookies(attacker, toGitHub);
  assert.ok(attacker.size === 1, "the sign-in sets a binding cookie");
  const cookie = toGitHub.headers.getSetCookie()[0];
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  const fromGitHub = await fetch(toGitHub.headers.get("location")!, { redirect: "manual" });
  const callback = fromGitHub.headers.get("location")!;
  // ...and lures a victim onto the callback URL. No cookie, or a different one: refused.
  assert.equal((await fetch(callback, { redirect: "manual" })).status, 400);
  assert.equal((await fetch(callback, { redirect: "manual", headers: { cookie: "motion_mcp_bind=not-the-nonce" } })).status, 400);
  // The browser that started it completes normally.
  const ok = await fetch(callback, { redirect: "manual", headers: cookieHeader(attacker) });
  assert.equal(ok.status, 302);
  assert.match(ok.headers.get("location") ?? "", /[?&]code=/);
});

test("the public URL and sealing secret are required, and request headers are not trusted", async () => {
  assert.equal(githubAuthFromEnv({}), undefined, "no client id or secret: sign-in is off");
  const base = { GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "secret" };
  assert.throws(() => githubAuthFromEnv({ ...base, MOTION_MCP_PUBLIC_URL: "https://motionsdk.dev" }), /MOTION_MCP_AUTH_SECRET/);
  assert.throws(() => githubAuthFromEnv({ ...base, MOTION_MCP_AUTH_SECRET: SEAL }), /MOTION_MCP_PUBLIC_URL/);
  const ok = githubAuthFromEnv({ ...base, MOTION_MCP_AUTH_SECRET: SEAL, MOTION_MCP_PUBLIC_URL: "https://motionsdk.dev/" });
  assert.equal(ok?.publicUrl, "https://motionsdk.dev");
  assert.equal(ok?.secret, SEAL);
  assert.equal(checkPublicUrl("http://localhost:3333"), "http://localhost:3333");
  for (const bad of ["http://motionsdk.dev", "motionsdk.dev", "https://motionsdk.dev/mcp", "https://user:pw@motionsdk.dev", "ftp://x.dev"]) {
    assert.throws(() => checkPublicUrl(bad), Error, bad);
  }
  assert.throws(() => new GitHubOAuthProvider({ clientId: "x", clientSecret: "y", secret: "", publicUrl: "https://motionsdk.dev" }), /MOTION_MCP_AUTH_SECRET/);
  // Forwarded host headers do not change what the server advertises.
  const { origin } = await start();
  const meta = await fetch(`${origin}/.well-known/oauth-authorization-server`, { headers: { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" } });
  const text = await meta.text();
  assert.ok(!text.includes("evil.example"));
  assert.equal((JSON.parse(text) as { issuer: string }).issuer, origin);
});
