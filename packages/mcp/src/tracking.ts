/**
 * Sign-in capture for the remote server: who signed in (Resend contact) and
 * what they use (PostHog events). Everything here is fire-and-forget:
 *
 * - A tracker method returns a promise that never rejects; callers don't await
 *   it, and on Vercel it is handed to `waitUntil` so the function stays alive
 *   until the request finishes.
 * - Without the env vars a channel is off and does nothing.
 * - Failures (network, bad key, 4xx/5xx) are swallowed. Only the failing
 *   channel's name and HTTP status are logged, never an email or a key.
 *
 * Env: RESEND_API_KEY and MOTION_MCP_RESEND_AUDIENCE_ID (the Resend segment
 * sign-ins are added to) for contacts; POSTHOG_KEY (or NEXT_PUBLIC_POSTHOG_KEY,
 * the project's public API key) and POSTHOG_HOST (default
 * https://us.i.posthog.com) for events.
 */
import { trimTrailingSlashes } from "./text.ts";

export interface SignInEvent {
  /** GitHub account id and login. */
  id: number;
  login: string;
  name?: string | null;
  /** The verified primary GitHub email, when GitHub returned one. */
  email?: string | null;
  avatarUrl?: string | null;
  /** The person ticked "Email me Motion SDK updates" on this sign-in. */
  optedIn: boolean;
  /** The MCP client's registered name (dynamic client registration). */
  clientName?: string;
}

export interface ToolCallEvent {
  githubId?: number;
  login?: string;
  tool: string;
  ok: boolean;
  /** Milliseconds the tool took. */
  ms: number;
}

export interface Tracker {
  /** True when at least one channel (Resend or PostHog) is configured. */
  readonly enabled: boolean;
  signedIn(e: SignInEvent): Promise<void>;
  toolCalled(e: ToolCallEvent): Promise<void>;
}

export interface TrackerOptions {
  resendApiKey?: string;
  /** The Resend segment id (Resend calls these audiences in older docs). */
  resendAudienceId?: string;
  posthogKey?: string;
  posthogHost?: string;
  fetch?: typeof fetch;
  /** Called with the channel and a short reason when a request fails. Default: console.warn. */
  onError?: (channel: "resend" | "posthog", reason: string) => void;
  /** Keep the process alive for a pending task (default: Vercel's waitUntil when present). */
  keepAlive?: (p: Promise<unknown>) => void;
  resendUrl?: string;
}

/** Vercel's `waitUntil`, the same lookup as @vercel/functions; a no-op elsewhere. */
function vercelWaitUntil(p: Promise<unknown>): void {
  try {
    const ctx = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined } | undefined>)[Symbol.for("@vercel/request-context")];
    ctx?.get?.()?.waitUntil?.(p);
  } catch {
    // not on Vercel
  }
}

/** "Ada Lovelace King" -> first "Ada", last "Lovelace King". */
export function splitName(name: string | null | undefined): { first?: string; last?: string } {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  return { first: parts[0].slice(0, 100), last: parts.slice(1).join(" ").slice(0, 100) || undefined };
}

const TIMEOUT_MS = 8000;

export function createTracker(o: TrackerOptions): Tracker {
  const f = o.fetch ?? fetch;
  const resendKey = o.resendApiKey?.trim();
  const audience = o.resendAudienceId?.trim();
  const phKey = o.posthogKey?.trim();
  const phHost = trimTrailingSlashes(o.posthogHost?.trim() || "https://us.i.posthog.com");
  const resendUrl = trimTrailingSlashes(o.resendUrl ?? "https://api.resend.com");
  const warn = o.onError ?? ((channel, reason) => console.warn(`mcp sign-in tracking: ${channel} failed (${reason})`));
  const keep = o.keepAlive ?? vercelWaitUntil;
  const resendOn = Boolean(resendKey && audience);
  const phOn = Boolean(phKey);

  /** Run a task in the background; never rejects. */
  const run = (task: () => Promise<void>): Promise<void> => {
    const p = task().catch(() => undefined);
    keep(p);
    return p;
  };

  const resend = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> => {
    const r = await f(`${resendUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json", "user-agent": "motion-sdk-mcp" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  };

  /**
   * Upsert the contact into the segment. A new contact is created subscribed
   * only if they ticked the box. An existing contact keeps its subscription
   * status unless they ticked, which subscribes them: an unticked later
   * sign-in never unsubscribes anyone.
   */
  const upsertContact = async (e: SignInEvent): Promise<void> => {
    const email = e.email?.trim().toLowerCase();
    if (!resendOn || !email) return;
    const to = `/contacts/${encodeURIComponent(email)}`;
    const found = await resend("GET", to);
    if (found.status === 404) {
      const { first, last } = splitName(e.name);
      const made = await resend("POST", "/contacts", { email, first_name: first, last_name: last, unsubscribed: !e.optedIn, segments: [{ id: audience }] });
      if (made.status < 300) return;
      // Lost a race with a concurrent sign-in: fall through and treat it as existing.
      if (made.status !== 409 && made.status !== 422) return void warn("resend", `create contact ${made.status}`);
    } else if (found.status >= 300) {
      return void warn("resend", `get contact ${found.status}`);
    }
    if (e.optedIn) {
      const upd = await resend("PATCH", to, { unsubscribed: false });
      if (upd.status >= 300) warn("resend", `update contact ${upd.status}`);
    }
    const seg = await resend("POST", `${to}/segments/${encodeURIComponent(audience!)}`);
    if (seg.status >= 300) warn("resend", `add to segment ${seg.status}`);
  };

  const capture = async (event: string, distinctId: string, properties: Record<string, unknown>): Promise<void> => {
    if (!phOn) return;
    const r = await f(`${phHost}/capture/`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "motion-sdk-mcp" },
      body: JSON.stringify({ api_key: phKey, event, distinct_id: distinctId, properties: { ...properties, $lib: "motion-sdk-mcp" }, timestamp: new Date().toISOString() }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.status >= 300) warn("posthog", `capture ${event} ${r.status}`);
  };

  const safe = (channel: "resend" | "posthog", fn: () => Promise<void>) => fn().catch((err: unknown) => warn(channel, (err as Error)?.name === "TimeoutError" ? "timeout" : "network error"));

  return {
    enabled: resendOn || phOn,
    signedIn: (e) =>
      run(async () => {
        await Promise.all([
          safe("resend", () => upsertContact(e)),
          safe("posthog", () =>
            capture("mcp_signed_in", `github:${e.id}`, {
              login: e.login,
              email: e.email ?? undefined,
              opted_in: e.optedIn,
              client_name: e.clientName,
              $set: { login: e.login, name: e.name ?? undefined, email: e.email ?? undefined, avatar_url: e.avatarUrl ?? undefined, mcp_opted_in: e.optedIn },
            }),
          ),
        ]);
      }),
    toolCalled: (e) =>
      run(() =>
        safe("posthog", () =>
          capture("mcp_tool_called", e.githubId !== undefined ? `github:${e.githubId}` : `github-login:${e.login ?? "unknown"}`, { tool: e.tool, success: e.ok, duration_ms: Math.round(e.ms), login: e.login }),
        ),
      ),
  };
}

/** A tracker from the environment (see the file comment); every channel off when its vars are missing. */
export function trackerFromEnv(env: NodeJS.ProcessEnv = process.env): Tracker {
  return createTracker({
    resendApiKey: env.RESEND_API_KEY,
    resendAudienceId: env.MOTION_MCP_RESEND_AUDIENCE_ID,
    posthogKey: env.POSTHOG_KEY || env.NEXT_PUBLIC_POSTHOG_KEY,
    posthogHost: env.POSTHOG_HOST || env.NEXT_PUBLIC_POSTHOG_HOST,
  });
}
