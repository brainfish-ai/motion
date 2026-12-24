// Which model serves which role. Mirrors crates/studio-agent/src/routing.rs and shares its
// defaults file. Routing never contains credentials.

import defaults from "../../crates/studio-agent/defaults/routing.json";

export type ProviderKind = "openai_compatible" | "anthropic" | "gemini";
export type Role = "planner" | "fast_coder" | "vision_reviewer" | "asset_gen";
export type ToolMode = "native_json" | "xml_fallback" | "code_patch_only";

export interface ImageApi {
  endpoint: "chat_completions" | "images_generations";
  sizing: "none" | "image_config" | "google_provider_options";
  /** Leaves `temperature` out of chat requests. Unset means `false`. */
  omit_temperature?: boolean;
}

/** The request field an endpoint takes reasoning effort in. */
export type EffortStyle = "output_config" | "reasoning_effort" | "reasoning_object" | "thinking_level";
/** Where an endpoint takes prompt cache breakpoints. */
export type PromptCache = "content_block" | "message";
/** Where images returned by a tool are sent. Unset means `follow_up`. */
export type ImageResults = "inline" | "follow_up" | "none";

/** What one role uses on one provider when that provider is active. */
export interface RoleModels {
  /** The primary model, then fallbacks on the same provider. Empty leaves the role unassigned. */
  models: string[];
  tool_mode?: ToolMode;
  context_window?: number;
}

export interface ProviderConfig {
  id: string;
  label: string;
  short: string;
  kind: ProviderKind;
  base_url: string;
  needs_key: boolean;
  icon: string;
  /** Which bundled brand mark the app draws for this provider. Unset means a monogram. */
  logo?: string;
  models: string[];
  image_api?: ImageApi;
  /** Route the connection test calls. Some gateways list models without checking the key. */
  key_check_path?: string;
  /** Chat requests send `max_completion_tokens` and no `temperature`. */
  max_completion_tokens?: boolean;
  /** Unset means no reasoning effort is sent. */
  effort_style?: EffortStyle;
  /** Unset means no cache breakpoints are sent. */
  prompt_cache?: PromptCache;
  tool_result_images?: ImageResults;
  /** Asks the endpoint to stream readable reasoning, where it only does so on request. */
  show_thinking?: boolean;
  role_models?: Partial<Record<Role, RoleModels>>;
}

export interface ModelRef {
  provider: string;
  model: string;
}

export interface RoleConfig extends ModelRef {
  tool_mode: ToolMode;
  fallback: ModelRef[];
  temperature: number;
  max_tokens: number;
  /** When set, a request may ask for fewer output tokens to fit the turn budget, but not fewer than this. */
  max_tokens_floor?: number;
  /** The output cap for one retry of a step whose reply reached `max_tokens`. */
  max_tokens_on_length?: number;
  context_window: number;
  /** Prompt tokens to stay under. Unset means `context_window` times the compaction ratio. */
  context_budget_tokens?: number;
  /** Earlier turns sent in full. Unset means the harness value. */
  history_turns?: number;
  turn_budget_usd: number;
  verify_retry: boolean;
  max_retries: number;
  effort: string;
}

/** Limits of the agent loop and of what it sends. */
export interface Harness {
  history_turns: number;
  compaction_ratio: number;
  /** How far reported prompt usage may move the token estimate, down and up. */
  token_ratio_range: number[];
  cache_write_premium: number;
  inspect_max_chars: number;
  thinking: { max_chars: number; brief_ms: number };
  retry: { max_retries: number; base_delay_ms: number; max_delay_ms: number };
  loop_guard: { window: number; max_cycle: number; warn_repeats: number; stop_repeats: number };
  notes: { path: string; max_lines: number; max_bytes: number };
  ledger: {
    max_asks: number;
    max_findings: number;
    max_line_chars: number;
    continuations: string[];
    constraint_markers: string[];
  };
}

/** Limits of the frames the agent renders to look at its own work. */
export interface RenderPreview {
  enabled: boolean;
  width: number;
  height: number;
  min_edge: number;
  max_edge: number;
  max_bytes: number;
  jpeg_quality: number;
  max_per_turn: number;
  thumbnail_edge: number;
  thumbnail_max_bytes: number;
  views: Record<string, { azimuth_deg: number; elevation_deg: number; distance: number }>;
}

export interface Routing {
  version: number;
  active_preset: string;
  /** Routes every role through this provider. Unset keeps each role's own route. */
  active_provider: string | null;
  providers: ProviderConfig[];
  pricing: Record<string, [number, number]>;
  /** Display names for model IDs. */
  model_labels: Record<string, string>;
  /** Models that reject `temperature`, so chat requests leave it out. */
  models_without_temperature: string[];
  /** Models that reject a reasoning effort, so requests leave it out. */
  models_without_effort: string[];
  /** Models that cannot read images. */
  models_without_vision: string[];
  /** `width:height` shapes the image models accept. */
  image_aspect_ratios: string[];
  roles: Record<Role, RoleConfig>;
  budgets: { turn_cap_usd: number; session_cap_usd: number };
  render_preview: RenderPreview;
  harness: Harness;
  permissions: { network_tools: boolean; shell_tools: boolean; mcp_http: boolean };
}

export interface ConnectionReport {
  ok: boolean;
  message: string;
  latency_ms: number;
}

export const ROLES: Role[] = ["planner", "fast_coder", "vision_reviewer", "asset_gen"];

export function defaultRouting(): Routing {
  // Presets, short labels and superseded roles are read from the shipped file, never saved.
  const {
    presets: _presets,
    short_labels: _short,
    model_names: _names,
    superseded_roles: _old,
    superseded_turn_cap_usd: _oldCap,
    ...routing
  } = structuredClone(defaults);
  return routing as unknown as Routing;
}

export const providerOf = (routing: Routing, id: string) => routing.providers.find((p) => p.id === id);

/** A routing saved before providers named their logo still shows the shipped one. */
export const logoOf = (provider: ProviderConfig): string | undefined =>
  provider.logo ?? (defaults.providers as ProviderConfig[]).find((p) => p.id === provider.id)?.logo;

export const activeProvider = (routing: Routing) =>
  routing.active_provider ? providerOf(routing, routing.active_provider) : undefined;

/** The settings a role runs with. Mirrors `Routing::role_config` in Rust. */
export function roleConfig(routing: Routing, role: Role): RoleConfig {
  const saved = routing.roles[role];
  const provider = activeProvider(routing);
  if (!provider) return saved;
  const mapped = provider.role_models?.[role];
  const models = mapped?.models ?? (role === "asset_gen" ? [] : provider.models.slice(0, 1));
  return {
    ...saved,
    provider: provider.id,
    model: models[0] ?? "",
    fallback: models.slice(1).map((model) => ({ provider: provider.id, model })),
    tool_mode: mapped?.tool_mode ?? saved.tool_mode,
    context_window: mapped?.context_window ?? saved.context_window,
  };
}

/** The role's primary model followed by its fallbacks. Empty when unassigned. */
export function chain(routing: Routing, role: Role): ModelRef[] {
  const { provider, model, fallback } = roleConfig(routing, role);
  return [{ provider, model }, ...fallback].filter((r) => r.provider && r.model);
}

/** Whether `id` can be called now: it needs no key, or one is stored. */
export function hasKey(routing: Routing, keys: Record<string, boolean>, id: string): boolean {
  const provider = providerOf(routing, id);
  return !!provider && (!provider.needs_key || !!keys[id]);
}

/** The first entry of a role's chain that can be called. */
export function usableTarget(routing: Routing, keys: Record<string, boolean>, role: Role): ModelRef | undefined {
  return chain(routing, role).find((target) => hasKey(routing, keys, target.provider));
}

/** A tested connection counts only for the endpoint it was tested against. */
export const connectionKey = (routing: Routing, id: string) => `${id}@${providerOf(routing, id)?.base_url}`;

const SHIPPED_LABELS: Record<string, string> = { ...defaults.model_names, ...defaults.model_labels };
const SHORT_LABELS: Record<string, string> = defaults.short_labels;

export function modelName(model: string, labels: Record<string, string> = SHIPPED_LABELS): string {
  if (!model) return "Not set";
  return labels[model] ?? SHIPPED_LABELS[model] ?? model.split("/").at(-1)!;
}

export function shortName(model: string): string {
  return SHORT_LABELS[model] ?? modelName(model);
}

/** Endpoints that need no key run on this machine. */
export const isLocal = (routing: Routing, id: string) => providerOf(routing, id)?.needs_key === false;

export function targetLabel(routing: Routing, target: ModelRef): string {
  const where = isLocal(routing, target.provider) ? "Local" : (providerOf(routing, target.provider)?.short ?? target.provider);
  return `${shortName(target.model)} ${where}`;
}

export function fastLabel(routing: Routing): string {
  const fast = chain(routing, "fast_coder")[0];
  return fast ? targetLabel(routing, fast) : "Not set";
}

const UNKNOWN_PRICE: [number, number] = [4, 20];

export function price(routing: Routing, target: ModelRef): [number, number] {
  if (isLocal(routing, target.provider)) return [0, 0];
  return (
    routing.pricing[`${target.model}@${target.provider}`] ?? routing.pricing[target.model] ?? UNKNOWN_PRICE
  );
}

export function cost(routing: Routing, target: ModelRef, input: number, output: number): number {
  const [i, o] = price(routing, target);
  return (input * i + output * o) / 1e6;
}

/**
 * Rough cost of one bot turn: half the turns plan, every turn gets a vision check. With
 * `keys`, only the models that can actually be called are priced.
 */
export function turnEstimate(routing: Routing, keys?: Record<string, boolean>): number {
  const target = (role: Role) => (keys ? usableTarget(routing, keys, role) : chain(routing, role)[0]);
  const planner = target("planner");
  const vision = target("vision_reviewer");
  return (planner ? 0.5 * cost(routing, planner, 8000, 2000) : 0) + (vision ? cost(routing, vision, 2400, 250) : 0);
}

export function validate(routing: Routing): string | null {
  if (routing.active_provider && !activeProvider(routing)) {
    return `the active provider \`${routing.active_provider}\` is not configured`;
  }
  for (const provider of routing.providers) {
    let url: URL;
    try {
      url = new URL(provider.base_url);
    } catch {
      return `${provider.label}: invalid endpoint URL`;
    }
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
      return `${provider.label}: endpoints must use https, or http on localhost`;
    }
    if (provider.key_check_path && !provider.key_check_path.startsWith("/")) {
      return `${provider.label}: the key check path must start with /`;
    }
    if (url.username || url.password) return `${provider.label}: do not put credentials in URLs`;
  }
  for (const role of ROLES) {
    const config = routing.roles[role];
    if (!Number.isFinite(config.turn_budget_usd) || config.turn_budget_usd < 0) {
      return `${role}: turn budget must be zero or more`;
    }
    if (config.max_retries > 5) return `${role}: at most 5 retries`;
    if (config.context_budget_tokens === 0 || config.history_turns === 0) {
      return `${role}: the context budget and history turns must be above zero`;
    }
  }
  return validatePreview(routing.render_preview) ?? validateHarness(routing.harness);
}

function validatePreview(p: RenderPreview): string | null {
  const edge = (v: number) => v >= p.min_edge && v <= p.max_edge;
  const checks: [boolean, string][] = [
    [p.min_edge >= 16 && p.max_edge >= p.min_edge && p.max_edge <= 4096, "preview edges must run from at least 16 up to 4096"],
    [edge(p.width) && edge(p.height), "the preview size must be within its edge limits"],
    [p.max_bytes >= 10_000 && p.max_bytes <= 5_000_000, "preview images must be capped between 10 KB and 5 MB"],
    [p.jpeg_quality >= 1 && p.jpeg_quality <= 100, "preview JPEG quality must be 1 to 100"],
    [p.max_per_turn <= 10, "at most 10 previews a turn"],
    [
      p.thumbnail_edge >= 16 && p.thumbnail_edge <= 640 && p.thumbnail_max_bytes >= 2_000 && p.thumbnail_max_bytes <= 100_000,
      "preview thumbnails must be 16 to 640 pixels and 2 KB to 100 KB",
    ],
    [
      Object.values(p.views).every((v) => Math.abs(v.elevation_deg) <= 89 && v.distance > 0),
      "preview views need finite angles under 89 degrees and a positive distance",
    ],
  ];
  return checks.find(([ok]) => !ok)?.[1] ?? null;
}

/** Whether `path` is relative and never climbs out of the folder it is joined to. */
const isInside = (path: string) =>
  path !== "" &&
  !path.includes("\\") &&
  !path.startsWith("/") &&
  path.split("/").every((part, i) => part !== ".." && (part !== "." || i > 0));

function validateHarness(h: Harness): string | null {
  const { retry, loop_guard: guard, notes } = h;
  const checks: [boolean, string][] = [
    [h.history_turns >= 1, "history_turns must be at least 1"],
    [h.compaction_ratio > 0 && h.compaction_ratio <= 1, "compaction_ratio must be above 0 and at most 1"],
    [
      h.token_ratio_range[0] > 0 && h.token_ratio_range[0] <= 1 && h.token_ratio_range[1] >= 1,
      "token_ratio_range must run from above 0 and at most 1, to at least 1",
    ],
    [h.cache_write_premium >= 1, "cache_write_premium must be 1 or more"],
    [retry.max_retries <= 10, "at most 10 same-model retries"],
    [h.thinking.max_chars <= 100_000, "at most 100000 characters of reasoning are kept"],
    [
      retry.max_delay_ms <= 120_000 && retry.base_delay_ms <= retry.max_delay_ms,
      "retry delays must be at most 120000 ms, base no more than max",
    ],
    [
      guard.warn_repeats >= 2 && guard.stop_repeats >= guard.warn_repeats,
      "loop guard: warn at 2 or more, stop at or after the warning",
    ],
    [
      guard.max_cycle >= 1 && guard.window >= guard.stop_repeats && guard.window <= 1000,
      "loop guard: the window must hold the stop count",
    ],
    [notes.max_lines > 0 && notes.max_bytes > 0, "notes caps must be above zero"],
    [isInside(notes.path), "the notes path must stay inside the project folder"],
  ];
  return checks.find(([ok]) => !ok)?.[1] ?? null;
}

/** Mirrors `Routing::migrate`: updates an older saved routing without replacing the user's choices. */
export function migrate(saved: Routing): Routing {
  const current = defaultRouting();
  if (saved.version >= current.version) return saved;
  const next = structuredClone(saved);
  if (saved.version < 2) addAssetGeneration(next, current);
  addRequestOptions(next, current);
  if (saved.version < 4) addSceneAuthoring(next, current);
  if (saved.version < 5) addReasoningHeadroom(next, current);
  if (saved.version < 6) raiseTurnBudget(next, current);
  if (saved.version < 7) addHarnessOptions(next, current);
  if (saved.version < 8) addProviderModes(next, current);
  next.version = current.version;
  return next;
}

function addAssetGeneration(next: Routing, current: Routing) {
  for (const provider of current.providers) {
    const mine = providerOf(next, provider.id);
    if (!mine) next.providers.push(provider);
    else if (mine.base_url === provider.base_url) {
      mine.image_api ??= provider.image_api;
      mine.key_check_path ??= provider.key_check_path;
    }
  }
  next.pricing = { ...current.pricing, ...next.pricing };
  next.model_labels = { ...current.model_labels, ...next.model_labels };
  for (const target of chain(current, "asset_gen")) {
    const provider = providerOf(next, target.provider);
    if (provider && !provider.models.includes(target.model)) provider.models.push(target.model);
  }
  const asset = next.roles.asset_gen;
  if (!asset || (!asset.provider && !asset.model)) {
    next.roles.asset_gen = {
      ...current.roles.asset_gen,
      ...(asset && { temperature: asset.temperature, turn_budget_usd: asset.turn_budget_usd, effort: asset.effort }),
    };
  }
}

/** Version 3: request quirks of a shipped endpoint, filled where unset. */
function addRequestOptions(next: Routing, current: Routing) {
  for (const provider of current.providers) {
    const mine = providerOf(next, provider.id);
    const omit = provider.image_api?.omit_temperature;
    if (omit !== undefined && mine?.base_url === provider.base_url && mine.image_api) {
      mine.image_api.omit_temperature ??= omit;
    }
  }
}

type SupersededRole = ModelRef & { fallback: ModelRef[]; max_tokens?: number; turn_budget_usd?: number };

const sameRefs = (a: ModelRef[], b: ModelRef[]) =>
  a.length === b.length && a.every((r, i) => r.provider === b[i].provider && r.model === b[i].model);

/**
 * Version 4: gateway chat models and their fallbacks. A role's fallbacks are only replaced
 * while they are the ones the previous release shipped.
 */
function addSceneAuthoring(next: Routing, current: Routing) {
  for (const provider of current.providers) {
    const mine = providerOf(next, provider.id);
    if (!mine || mine.base_url !== provider.base_url) continue;
    mine.models = [...mine.models, ...provider.models.filter((m) => !mine.models.includes(m))];
    mine.max_completion_tokens ??= provider.max_completion_tokens;
    if (mine.max_completion_tokens === undefined) delete mine.max_completion_tokens;
  }
  next.pricing = { ...current.pricing, ...next.pricing };
  next.model_labels = { ...current.model_labels, ...next.model_labels };
  next.models_without_temperature = [
    ...new Set([...(next.models_without_temperature ?? []), ...current.models_without_temperature]),
  ];
  for (const [role, old] of Object.entries(defaults.superseded_roles) as [Role, SupersededRole][]) {
    const saved = next.roles[role];
    if (!saved) continue;
    const primary = saved.provider === old.provider && saved.model === old.model;
    // A role moved to a local model keeps its choice not to reach further.
    if (sameRefs(saved.fallback, old.fallback) && (primary || !isLocal(next, saved.provider))) {
      saved.fallback = structuredClone(current.roles[role].fallback);
    }
  }
}

/**
 * Version 5: room for reasoning planners and the image shapes list. A role's output cap is
 * only raised while it is the one the previous release shipped.
 */
function addReasoningHeadroom(next: Routing, current: Routing) {
  for (const [role, old] of Object.entries(defaults.superseded_roles) as [Role, SupersededRole][]) {
    const saved = next.roles[role];
    if (!saved || old.max_tokens === undefined || saved.max_tokens !== old.max_tokens) continue;
    const { max_tokens, max_tokens_floor } = current.roles[role];
    saved.max_tokens = max_tokens;
    saved.max_tokens_floor ??= max_tokens_floor;
  }
  if (!next.image_aspect_ratios.length) next.image_aspect_ratios = [...current.image_aspect_ratios];
}

/**
 * Version 6: a larger turn budget for planning. A limit is only raised while it is the one
 * the previous release shipped.
 */
function raiseTurnBudget(next: Routing, current: Routing) {
  for (const [role, old] of Object.entries(defaults.superseded_roles) as [Role, SupersededRole][]) {
    const saved = next.roles[role];
    if (saved && saved.turn_budget_usd === old.turn_budget_usd) {
      saved.turn_budget_usd = current.roles[role].turn_budget_usd;
    }
  }
  if (next.budgets.turn_cap_usd === defaults.superseded_turn_cap_usd) {
    next.budgets.turn_cap_usd = current.budgets.turn_cap_usd;
  }
}

/**
 * Version 7: effort and cache fields for shipped endpoints, and the longer retry cap for
 * roles still on the shipped output cap.
 */
function addHarnessOptions(next: Routing, current: Routing) {
  for (const provider of current.providers) {
    const mine = providerOf(next, provider.id);
    if (!mine || mine.base_url !== provider.base_url) continue;
    if (provider.effort_style) mine.effort_style ??= provider.effort_style;
    if (provider.prompt_cache) mine.prompt_cache ??= provider.prompt_cache;
  }
  for (const role of ROLES) {
    const saved = next.roles[role];
    const { max_tokens, max_tokens_on_length } = current.roles[role];
    if (saved && max_tokens_on_length && saved.max_tokens === max_tokens) {
      saved.max_tokens_on_length ??= max_tokens_on_length;
    }
  }
}

/**
 * Version 8: the active provider's model map, image and reasoning options of shipped
 * providers, and the models that cannot read images.
 */
function addProviderModes(next: Routing, current: Routing) {
  for (const provider of current.providers) {
    const mine = providerOf(next, provider.id);
    if (!mine || mine.kind !== provider.kind) continue;
    if (provider.role_models) mine.role_models = { ...structuredClone(provider.role_models), ...mine.role_models };
    if (mine.base_url !== provider.base_url) continue;
    if (provider.tool_result_images) mine.tool_result_images ??= provider.tool_result_images;
    if (provider.show_thinking !== undefined) mine.show_thinking ??= provider.show_thinking;
  }
  next.models_without_vision = [...new Set([...(next.models_without_vision ?? []), ...current.models_without_vision])];
}

/** Clears an active provider that no longer exists, so one stale name keeps the rest. */
export function sanitize(routing: Routing): Routing {
  return routing.active_provider && !activeProvider(routing) ? { ...routing, active_provider: null } : routing;
}

/** A saved section may set only some values. The rest stay as shipped. */
function overlay<T>(base: T, over: unknown): T {
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  if (!plain(base) || !plain(over)) return (over === undefined ? base : over) as T;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) merged[key] = overlay(merged[key], value);
  return merged as T;
}

/** Restores saved routing over the current defaults, dropping anything malformed. */
export function restore(saved: unknown): Routing {
  const routing = defaultRouting();
  if (!saved || typeof saved !== "object") return routing;
  const s = saved as Partial<Routing>;
  const merged: Routing = {
    ...routing,
    version: typeof s.version === "number" ? s.version : 0,
    pricing: { ...routing.pricing, ...(s.pricing ?? {}) },
    model_labels: { ...routing.model_labels, ...(s.model_labels ?? {}) },
    models_without_temperature: Array.isArray(s.models_without_temperature)
      ? s.models_without_temperature
      : [],
    models_without_effort: Array.isArray(s.models_without_effort) ? s.models_without_effort : [],
    models_without_vision: Array.isArray(s.models_without_vision) ? s.models_without_vision : [],
    active_provider: typeof s.active_provider === "string" && s.active_provider ? s.active_provider : null,
    render_preview: overlay(routing.render_preview, s.render_preview),
    harness: overlay(routing.harness, s.harness),
    image_aspect_ratios: Array.isArray(s.image_aspect_ratios) ? s.image_aspect_ratios : [],
    active_preset: typeof s.active_preset === "string" ? s.active_preset : routing.active_preset,
    providers: Array.isArray(s.providers) ? s.providers : routing.providers,
    roles: { ...routing.roles, ...(s.roles ?? {}) },
    budgets: { ...routing.budgets, ...(s.budgets ?? {}) },
    permissions: { ...routing.permissions, ...(s.permissions ?? {}) },
  };
  try {
    const migrated = sanitize(migrate(merged));
    return validate(migrated) === null ? migrated : routing;
  } catch {
    return routing;
  }
}

export interface Preset {
  id: string;
  label: string;
  note: string;
  roles: Partial<Record<Role, Partial<RoleConfig>>>;
  turn_cap_usd: number;
}

export const PRESETS = defaults.presets as Preset[];

export function applyPreset(routing: Routing, preset: Preset): Routing {
  const next = structuredClone(routing);
  next.active_preset = preset.id;
  // A preset names a model for each role, which an active provider would override.
  next.active_provider = null;
  next.budgets.turn_cap_usd = preset.turn_cap_usd;
  for (const role of ROLES) Object.assign(next.roles[role], preset.roles[role] ?? {});
  return next;
}
