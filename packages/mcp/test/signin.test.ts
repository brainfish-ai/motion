// Sign-in capture end to end against a mock GitHub: the opt-in page before
// GitHub, the `user:email` scope, the verified primary email at the callback,
// the tracker calls (Resend contact, PostHog events), and that tracking never
// breaks sign-in. Needs `npm run build -w @motion-sdk/mcp` (dist/content.json).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { GitHubAuthOptions } from "../src/auth.ts";
import { pickEmail } from "../src/auth.ts";
import { loadContent, loadValidator } from "../src/node.ts";
import { createRemoteHandler } from "../src/remote.ts";
import { createMotionServer } from "../src/server.ts";
import { createTracker, type SignInEvent, type Tracker } from "../src/tracking.ts";

const dist = join(dirname(fileURLToPath(import.meta.url)), "../dist");
const content = loadContent(dist);
const validator = loadValidator(dist);

// --- mock GitHub -----------------------------------------------------------
const gh = {
  clientId: "gh-client-id",
  clientSecret: "gh-client-secret",
  scope: "",
  emailsStatus: 200,
  emails: [
    { email: "ada-old@example.com", primary: false, verified: true },
    { email: "Ada@Example.com", primary: true, verified: true },
    { email: "unverified@example.com", primary: false, verified: false },
  ] as { email: string; primary?: boolean; verified?: boolean }[],
};
const codes = new Map<string, string>();
const body = (req: IncomingMessage) => new Promise<string>((r) => { let s = ""; req.on("data", (d) => (s += d)); req.on("end", () => r(s)); });

const github: Server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname === "/login/oauth/authorize") {
    gh.scope = url.searchParams.get("scope") ?? "";
    const back = new URL(url.searchParams.get("redirect_uri")!);
    back.searchParams.set("state", url.searchParams.get("state")!);
    const code = `ghcode-${Math.random().toString(36).slice(2)}`;
    codes.set(code, url.searchParams.get("redirect_uri")!);
    back.searchParams.set("code", code);
    return void res.writeHead(302, { location: back.href }).end();
  }
  if (url.pathname === "/login/oauth/access_token" && req.method === "POST") {
    const b = JSON.parse(await body(req));
    res.writeHead(200, { "content-type": "application/json" });
    if (b.client_secret !== gh.clientSecret || codes.get(b.code) !== b.redirect_uri) return void res.end(JSON.stringify({ error: "bad_verification_code" }));
    return void res.end(JSON.stringify({ access_token: "gho_ada", token_type: "bearer" }));
  }
  if (req.headers.authorization !== "Bearer gho_ada") return void res.writeHead(401).end("{}");
  if (url.pathname === "/user") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: 42, login: "ada", name: "Ada Lovelace", avatar_url: "https://avatars.example/42" }));
  if (url.pathname === "/user/orgs") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([{ login: "brainfish-ai" }]));
  if (url.pathname === "/user/emails") return void res.writeHead(gh.emailsStatus, { "content-type": "application/json" }).end(JSON.stringify(gh.emailsStatus === 200 ? gh.emails : {}));
  res.writeHead(404).end();
});

async function listen(s: Server): Promise<string> {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as { port: number }).port}`;
}
const ghUrl = await listen(github);
const servers: Server[] = [github];
after(() => servers.forEach((s) => s.close()));

// --- the remote server under test --------------------------------------------
async function start(o: { tracker?: Tracker; github?: Partial<GitHubAuthOptions> } = {}) {
  let handler: (req: IncomingMessage, res: ServerResponse) => void = () => undefined;
  const server = createServer((req, res) => handler(req, res));
  servers.push(server);
  const origin = await listen(server);
  const opts: GitHubAuthOptions = { clientId: gh.clientId, clientSecret: gh.clientSecret, githubUrl: ghUrl, githubApiUrl: ghUrl, secret: "test-sealing-secret-0123456789abcdef", publicUrl: origin, ...o.github };
  handler = createRemoteHandler({ server: (hooks) => createMotionServer({ mode: "remote", content, validator, ...hooks }), github: opts, tracker: o.tracker, rateLimit: 0, trustProxy: false, oauthRateLimit: false });
  return { origin, mcp: `${origin}/mcp` };
}

/** A tracker with a fake network: records PostHog events and Resend calls. */
function recordingTracker(resendStatus: (method: string, path: string) => number = (m) => (m === "GET" ? 404 : 201)) {
  const events: { event: string; distinct_id: string; properties: Record<string, unknown> }[] = [];
  const resend: string[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host === "ph.test") {
      events.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 200 });
    }
    resend.push(`${init?.method ?? "GET"} ${u.pathname}${init?.body ? ` ${init.body}` : ""}`);
    return new Response("{}", { status: resendStatus(init?.method ?? "GET", u.pathname) });
  }) as typeof fetch;
  const pending: Promise<void>[] = [];
  const t = createTracker({ resendApiKey: "re_test", resendAudienceId: "seg-1", posthogKey: "phc_test", posthogHost: "https://ph.test", resendUrl: "https://resend.test", fetch: f, keepAlive: (p) => pending.push(p as Promise<void>) });
  return { tracker: t, events, resend, settle: () => Promise.all(pending) };
}

class MemoryAuth implements OAuthClientProvider {
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authUrl?: URL;
  name: string;
  constructor(name = "test client") {
    this.name = name;
  }
  get redirectUrl() { return "http://127.0.0.1:65530/callback"; }
  get clientMetadata(): OAuthClientMetadata {
    return { client_name: this.name, redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  }
  clientInformation() { return this.info; }
  saveClientInformation(i: OAuthClientInformationMixed) { this.info = i; }
  tokens() { return this.saved; }
  saveTokens(t: OAuthTokens) { this.saved = t; }
  redirectToAuthorization(u: URL) { this.authUrl = u; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
}

/** The client starts a sign-in and gets sent to /mcp/authorize; returns that URL. */
async function startSignIn(mcp: string, auth: MemoryAuth) {
  const c = new Client({ name: "t", version: "0" });
  await assert.rejects(c.connect(new StreamableHTTPClientTransport(new URL(mcp), { authProvider: auth })), UnauthorizedError);
  assert.ok(auth.authUrl);
  return auth.authUrl!;
}

/** Cookies a browser would keep through the redirects (the sign-in binding cookie). */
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

async function follow(from: string, stopAt: string, jar: Map<string, string> = new Map()): Promise<URL> {
  let url = from;
  for (let i = 0; i < 6; i++) {
    if (url.startsWith(stopAt)) return new URL(url);
    const r = await fetch(url, { redirect: "manual", headers: cookieHeader(jar) });
    storeCookies(jar, r);
    const loc = r.headers.get("location");
    if (!loc) throw new Error(`no redirect from ${url}: ${r.status}`);
    url = new URL(loc, url).href;
  }
  throw new Error("too many redirects");
}

/** Authorize page -> submit the form (ticked or not) -> GitHub -> back to the client. */
async function signInThroughPage(origin: string, authUrl: URL, auth: MemoryAuth, optin: boolean) {
  const page = await fetch(authUrl, { redirect: "manual" });
  assert.equal(page.status, 200);
  const html = await page.text();
  const token = html.match(/name="s" value="([^"]+)"/)?.[1];
  assert.ok(token, "the page carries the sealed request");
  const post = await fetch(`${origin}/mcp/consent`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ s: token!, ...(optin ? { optin: "1" } : {}) }) });
  assert.equal(post.status, 302);
  const jar = new Map<string, string>();
  storeCookies(jar, post);
  const landed = await follow(post.headers.get("location")!, auth.redirectUrl, jar);
  return landed;
}

async function connect(mcp: string, auth: MemoryAuth, landed: URL) {
  const code = landed.searchParams.get("code");
  assert.ok(code, `no code: ${landed.search}`);
  await new StreamableHTTPClientTransport(new URL(mcp), { authProvider: auth }).finishAuth(code!);
  const c = new Client({ name: "t", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(mcp), { authProvider: auth }));
  return c;
}

const capture = () => {
  const seen: SignInEvent[] = [];
  return { seen, tracker: { enabled: true, signedIn: async (e: SignInEvent) => void seen.push(e), toolCalled: async () => {} } satisfies Tracker };
};

test("pickEmail: verified primary first, never an unverified address", () => {
  assert.equal(pickEmail([{ email: "a@x.com", verified: true }, { email: "B@x.com", primary: true, verified: true }]), "b@x.com");
  assert.equal(pickEmail([{ email: "p@x.com", primary: true, verified: false }, { email: "v@x.com", verified: true }]), "v@x.com");
  assert.equal(pickEmail([{ email: "1+ada@users.noreply.github.com", verified: true }, { email: "real@x.com", verified: true }]), "real@x.com");
  assert.equal(pickEmail([{ email: "p@x.com", primary: true, verified: false }]), undefined);
  assert.equal(pickEmail([]), undefined);
});

test("the sign-in page comes before GitHub: unticked box, notice, sealed request, strict headers", async () => {
  const { origin, mcp } = await start({ tracker: recordingTracker().tracker });
  const auth = new MemoryAuth('<img src=x onerror=alert(1)> "Cursor"');
  const authUrl = await startSignIn(mcp, auth);
  const r = await fetch(authUrl, { redirect: "manual" });
  assert.equal(r.status, 200, "no redirect straight to GitHub");
  assert.match(r.headers.get("content-type") ?? "", /text\/html/);
  assert.match(r.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  assert.match(r.headers.get("content-security-policy") ?? "", /form-action 'self' http:\/\/127\.0\.0\.1/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const html = await r.text();
  assert.match(html, /<input type="checkbox" name="optin" value="1">/);
  assert.doesNotMatch(html, /checked/i, "the box is unticked by default");
  assert.match(html, /Email me Motion SDK updates/);
  assert.match(html, /unsubscribe/i);
  assert.match(html, /action="\/mcp\/consent"/);
  assert.doesNotMatch(html, /<img src=x/, "client name is escaped");
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /127\.0\.0\.1:65530/, "shows where sign-in returns to");
  assert.ok(origin);
});

test("ticked box: user:email scope, verified primary email, opted in, client name; the sign-in works", async () => {
  const { seen, tracker } = capture();
  const { origin, mcp } = await start({ tracker });
  const auth = new MemoryAuth("Claude Code");
  const landed = await signInThroughPage(origin, await startSignIn(mcp, auth), auth, true);
  assert.equal(gh.scope, "user:email");
  const c = await connect(mcp, auth, landed);
  assert.equal(((await c.listTools()).tools.length), 8);
  assert.deepEqual(seen, [{ id: 42, login: "ada", name: "Ada Lovelace", email: "ada@example.com", avatarUrl: "https://avatars.example/42", optedIn: true, clientName: "Claude Code" }]);
});

test("unticked box: same sign-in, optedIn false", async () => {
  const { seen, tracker } = capture();
  const { origin, mcp } = await start({ tracker });
  const auth = new MemoryAuth();
  const landed = await signInThroughPage(origin, await startSignIn(mcp, auth), auth, false);
  await connect(mcp, auth, landed);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].optedIn, false);
  assert.equal(seen[0].email, "ada@example.com");
});

test("org allowlists add read:org next to user:email", async () => {
  const { origin, mcp } = await start({ tracker: capture().tracker, github: { allowlist: ["org:brainfish-ai"] } });
  const auth = new MemoryAuth();
  await signInThroughPage(origin, await startSignIn(mcp, auth), auth, false);
  assert.equal(gh.scope, "user:email read:org");
});

test("a failing /user/emails does not break sign-in; the sign-in is recorded without an email", async () => {
  gh.emailsStatus = 403;
  try {
    const { seen, tracker } = capture();
    const { origin, mcp } = await start({ tracker });
    const auth = new MemoryAuth();
    const landed = await signInThroughPage(origin, await startSignIn(mcp, auth), auth, true);
    await connect(mcp, auth, landed);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].email, undefined);
  } finally {
    gh.emailsStatus = 200;
  }
});

test("a throwing sign-in hook does not break sign-in", async () => {
  const tracker: Tracker = { enabled: true, signedIn: () => { throw new Error("boom"); }, toolCalled: async () => {} };
  const { origin, mcp } = await start({ tracker });
  const auth = new MemoryAuth();
  const landed = await signInThroughPage(origin, await startSignIn(mcp, auth), auth, true);
  await connect(mcp, auth, landed);
});

test("a tampered or missing consent token is refused", async () => {
  const { origin, mcp } = await start({ tracker: capture().tracker });
  for (const s of ["", "not-a-token", "AAAA".repeat(20)]) {
    const r = await fetch(`${origin}/mcp/consent`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ s }) });
    assert.equal(r.status, 400);
  }
  // a sealed "state" (from the GitHub redirect) can't be replayed as a consent token
  const auth = new MemoryAuth();
  const authUrl = await startSignIn(mcp, auth);
  const page = await (await fetch(authUrl, { redirect: "manual" })).text();
  const token = page.match(/name="s" value="([^"]+)"/)![1];
  const post = await fetch(`${origin}/mcp/consent`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ s: token }) });
  const state = new URL(post.headers.get("location")!).searchParams.get("state")!;
  const replay = await fetch(`${origin}/mcp/consent`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ s: state }) });
  assert.equal(replay.status, 400);
});

test("without a configured tracker there is no page and no email scope", async () => {
  const { origin, mcp } = await start({ tracker: createTracker({ keepAlive: () => {} }) });
  const auth = new MemoryAuth();
  const authUrl = await startSignIn(mcp, auth);
  const r = await fetch(authUrl, { redirect: "manual" });
  assert.equal(r.status, 302);
  assert.match(r.headers.get("location") ?? "", /\/login\/oauth\/authorize/);
  await follow(authUrl.href, auth.redirectUrl);
  assert.equal(gh.scope, "");
  assert.ok(origin);
});

test("Resend and PostHog end to end: contact upsert, mcp_signed_in, mcp_tool_called per tool", async () => {
  const rec = recordingTracker();
  const { origin, mcp } = await start({ tracker: rec.tracker });
  const auth = new MemoryAuth("Cursor");
  const landed = await signInThroughPage(origin, await startSignIn(mcp, auth), auth, false);
  const c = await connect(mcp, auth, landed);
  await c.callTool({ name: "search_docs", arguments: { query: "camera" } });
  await c.callTool({ name: "get_schema", arguments: { def: "NoSuchDefinition" } });
  await rec.settle();

  assert.deepEqual(rec.resend.map((l) => l.split(" ").slice(0, 2).join(" ")), ["GET /contacts/ada%40example.com", "POST /contacts"]);
  const created = JSON.parse(rec.resend[1].replace(/^POST \/contacts /, ""));
  assert.deepEqual(created, { email: "ada@example.com", first_name: "Ada", last_name: "Lovelace", unsubscribed: true, segments: [{ id: "seg-1" }] });

  const signed = rec.events.find((e) => e.event === "mcp_signed_in")!;
  assert.equal(signed.distinct_id, "github:42");
  assert.equal(signed.properties.opted_in, false);
  assert.equal(signed.properties.client_name, "Cursor");
  assert.equal(signed.properties.email, "ada@example.com");
  const tools = rec.events.filter((e) => e.event === "mcp_tool_called");
  assert.deepEqual(tools.map((e) => [e.distinct_id, e.properties.tool, e.properties.success]), [["github:42", "search_docs", true], ["github:42", "get_schema", false]]);
  assert.ok(typeof tools[0].properties.duration_ms === "number");
});

test("Resend or PostHog down: sign-in and tool calls still work", async () => {
  const down = createTracker({ resendApiKey: "re_x", resendAudienceId: "seg", posthogKey: "phc", fetch: (async () => { throw new Error("offline"); }) as typeof fetch, keepAlive: () => {}, onError: () => {} });
  const { origin, mcp } = await start({ tracker: down });
  const auth = new MemoryAuth();
  const landed = await signInThroughPage(origin, await startSignIn(mcp, auth), auth, true);
  const c = await connect(mcp, auth, landed);
  const r = await c.callTool({ name: "list_docs", arguments: {} });
  assert.ok(!r.isError);
});
