// Sign-in capture channels against mock Resend and PostHog APIs: payloads,
// the opt-in rules for existing contacts, no-ops without env vars, and that
// failures never surface.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTracker, splitName, trackerFromEnv, type SignInEvent } from "../src/tracking.ts";

interface Call { method: string; url: string; body?: Record<string, unknown>; auth?: string }

/** A fetch that records calls and answers from `handler`. */
function mockFetch(handler: (c: Call) => { status: number; json?: unknown } | Error) {
  const calls: Call[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const c: Call = { method: init?.method ?? "GET", url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: (init?.headers as Record<string, string> | undefined)?.authorization };
    calls.push(c);
    const r = handler(c);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

const base = { resendApiKey: "re_test", resendAudienceId: "seg-1", posthogKey: "phc_test", posthogHost: "https://ph.example", resendUrl: "https://resend.example", keepAlive: () => {} };
const ada: SignInEvent = { id: 42, login: "ada", name: "Ada Augusta Lovelace", email: "ada@example.com", avatarUrl: "https://avatars.example/42", optedIn: false, clientName: "Cursor" };
// Match on the parsed origin, not a string prefix ("https://resend.example.evil" would pass startsWith).
const toOrigin = (origin: string) => (calls: Call[]) => calls.filter((c) => new URL(c.url).origin === origin);
const resendCalls = toOrigin("https://resend.example");
const phCalls = toOrigin("https://ph.example");

test("splitName: first word and the rest", () => {
  assert.deepEqual(splitName("Ada Augusta Lovelace"), { first: "Ada", last: "Augusta Lovelace" });
  assert.deepEqual(splitName("  Linus "), { first: "Linus", last: undefined });
  assert.deepEqual(splitName(null), {});
  assert.deepEqual(splitName(""), {});
});

test("without env vars nothing is called", async () => {
  const { f, calls } = mockFetch(() => ({ status: 200 }));
  const t = createTracker({ fetch: f, keepAlive: () => {} });
  assert.equal(t.enabled, false);
  await t.signedIn(ada);
  await t.toolCalled({ tool: "search_docs", ok: true, ms: 5 });
  assert.equal(calls.length, 0);
  assert.equal(trackerFromEnv({}).enabled, false);
  assert.equal(trackerFromEnv({ RESEND_API_KEY: "k" }).enabled, false, "the key alone (no audience) is not enough");
  assert.equal(trackerFromEnv({ NEXT_PUBLIC_POSTHOG_KEY: "phc" }).enabled, true, "falls back to the docs site's public key");
});

test("a new contact is created in the segment, unsubscribed unless they ticked", async () => {
  for (const optedIn of [false, true]) {
    const { f, calls } = mockFetch((c) => (c.method === "GET" ? { status: 404 } : { status: 201, json: { id: "c1" } }));
    await createTracker({ ...base, fetch: f }).signedIn({ ...ada, optedIn });
    const r = resendCalls(calls);
    assert.deepEqual(r.map((c) => `${c.method} ${c.url}`), ["GET https://resend.example/contacts/ada%40example.com", "POST https://resend.example/contacts"]);
    assert.equal(r[1].auth, "Bearer re_test");
    assert.deepEqual(r[1].body, { email: "ada@example.com", first_name: "Ada", last_name: "Augusta Lovelace", unsubscribed: !optedIn, segments: [{ id: "seg-1" }] });
  }
});

test("an existing contact: unticked keeps its status, ticked subscribes; both join the segment", async () => {
  const run = async (optedIn: boolean) => {
    const { f, calls } = mockFetch((c) => (c.method === "GET" ? { status: 200, json: { id: "c1", unsubscribed: false } } : { status: 200, json: {} }));
    await createTracker({ ...base, fetch: f }).signedIn({ ...ada, optedIn });
    return resendCalls(calls).map((c) => `${c.method} ${c.url.replace("https://resend.example", "")}`);
  };
  assert.deepEqual(await run(false), ["GET /contacts/ada%40example.com", "POST /contacts/ada%40example.com/segments/seg-1"], "no PATCH: never downgrades");
  assert.deepEqual(await run(true), ["GET /contacts/ada%40example.com", "PATCH /contacts/ada%40example.com", "POST /contacts/ada%40example.com/segments/seg-1"]);
  const { f, calls } = mockFetch((c) => (c.method === "GET" ? { status: 200, json: {} } : { status: 200 }));
  await createTracker({ ...base, fetch: f }).signedIn({ ...ada, optedIn: true });
  assert.deepEqual(resendCalls(calls).find((c) => c.method === "PATCH")?.body, { unsubscribed: false });
});

test("losing a create race falls back to the existing-contact path", async () => {
  const { f, calls } = mockFetch((c) => (c.method === "GET" ? { status: 404 } : c.method === "POST" && c.url.endsWith("/contacts") ? { status: 409 } : { status: 200 }));
  await createTracker({ ...base, fetch: f }).signedIn({ ...ada, optedIn: true });
  assert.deepEqual(resendCalls(calls).map((c) => c.method), ["GET", "POST", "PATCH", "POST"]);
});

test("no verified email: no Resend calls, PostHog still gets the sign-in", async () => {
  const { f, calls } = mockFetch(() => ({ status: 200 }));
  await createTracker({ ...base, fetch: f }).signedIn({ ...ada, email: undefined });
  assert.equal(resendCalls(calls).length, 0);
  assert.equal(phCalls(calls).length, 1);
});

test("PostHog mcp_signed_in and mcp_tool_called payloads", async () => {
  const { f, calls } = mockFetch(() => ({ status: 200 }));
  const t = createTracker({ ...base, resendApiKey: undefined, fetch: f });
  await t.signedIn({ ...ada, optedIn: true });
  await t.toolCalled({ githubId: 42, login: "ada", tool: "validate_scene", ok: false, ms: 12.6 });
  const [a, b] = phCalls(calls);
  assert.equal(a.url, "https://ph.example/capture/");
  assert.equal(a.body?.api_key, "phc_test");
  assert.equal(a.body?.event, "mcp_signed_in");
  assert.equal(a.body?.distinct_id, "github:42");
  const ap = a.body?.properties as Record<string, unknown>;
  assert.equal(ap.login, "ada");
  assert.equal(ap.email, "ada@example.com");
  assert.equal(ap.opted_in, true);
  assert.equal(ap.client_name, "Cursor");
  assert.deepEqual(ap.$set, { login: "ada", name: "Ada Augusta Lovelace", email: "ada@example.com", avatar_url: "https://avatars.example/42", mcp_opted_in: true });
  assert.equal(b.body?.event, "mcp_tool_called");
  assert.equal(b.body?.distinct_id, "github:42");
  assert.deepEqual({ ...(b.body?.properties as object), $lib: undefined }, { tool: "validate_scene", success: false, duration_ms: 13, login: "ada", $lib: undefined });
});

test("failures never throw and never leak the email or keys", async () => {
  const logs: string[] = [];
  for (const mode of ["throw", "500", "timeout"] as const) {
    const { f } = mockFetch(() => (mode === "500" ? { status: 500 } : mode === "timeout" ? Object.assign(new Error("slow"), { name: "TimeoutError" }) : new Error("ECONNRESET for ada@example.com")));
    const t = createTracker({ ...base, fetch: f, onError: (c, r) => logs.push(`${c}: ${r}`) });
    await assert.doesNotReject(t.signedIn(ada));
    await assert.doesNotReject(t.toolCalled({ tool: "x", ok: true, ms: 1 }));
  }
  assert.ok(logs.length >= 6, logs.join("\n"));
  for (const l of logs) assert.doesNotMatch(l, /ada@example\.com|re_test|phc_test/);
});

test("work is handed to keepAlive (Vercel waitUntil)", async () => {
  const kept: Promise<unknown>[] = [];
  const { f } = mockFetch(() => ({ status: 200 }));
  const t = createTracker({ ...base, fetch: f, keepAlive: (p) => kept.push(p) });
  const p = t.toolCalled({ tool: "x", ok: true, ms: 1 });
  assert.equal(kept.length, 1);
  await p;
});
