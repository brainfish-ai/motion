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

export interface ProviderConfig {
  id: string;
  label: string;
  short: string;
  kind: ProviderKind;
  base_url: string;
  needs_key: boolean;
  icon: string;
  models: string[];
  image_api?: ImageApi;
  /** Route the connection test calls. Some gateways list models without checking the key. */
  key_check_path?: string;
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
  context_window: number;
  turn_budget_usd: number;
  verify_retry: boolean;
  max_retries: number;
  effort: string;
}

export interface Routing {
  version: number;
  active_preset: string;
  providers: ProviderConfig[];
  pricing: Record<string, [number, number]>;
  /** Display names for model IDs. */
  model_labels: Record<string, string>;
  roles: Record<Role, RoleConfig>;
  budgets: { turn_cap_usd: number; session_cap_usd: number };
  permissions: { network_tools: boolean; shell_tools: boolean; mcp_http: boolean };
}

export interface ConnectionReport {
  ok: boolean;
  message: string;
  latency_ms: number;
}

export const ROLES: Role[] = ["planner", "fast_coder", "vision_reviewer", "asset_gen"];

export const defaultRouting = (): Routing => structuredClone(defaults) as unknown as Routing;

export const providerOf = (routing: Routing, id: string) => routing.providers.find((p) => p.id === id);

/** The role's primary model followed by its fallbacks. Empty when unassigned. */
export function chain(routing: Routing, role: Role): ModelRef[] {
  const { provider, model, fallback } = routing.roles[role];
  return [{ provider, model }, ...fallback].filter((r) => r.provider && r.model);
}

/** A tested connection counts only for the endpoint it was tested against. */
export const connectionKey = (routing: Routing, id: string) => `${id}@${providerOf(routing, id)?.base_url}`;

const MODEL_NAMES: Record<string, string> = {
  "claude-opus-5-6": "Opus 5.6",
  "claude-sonnet-5-6": "Sonnet 5.6",
  "claude-fable-5-2": "Fable 5.2",
  "claude-haiku-5-5": "Haiku 5.5",
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.3-astra": "GPT-6.3 Astra",
  "gpt-6-luna": "GPT-6 Luna",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gemini-helium": "Gemini Helium",
  "gemini-4-carbon": "Gemini 4 Carbon",
  "grok-4.7": "Grok 4.7",
  "grok-4.6": "Grok 4.6",
  "brainfish/motion-scene-coder-0.5b": "0.5B Coder",
};

export function modelName(model: string, labels: Record<string, string> = defaults.model_labels): string {
  if (!model) return "Not set";
  return labels[model] ?? MODEL_NAMES[model] ?? model.split("/").at(-1)!;
}

export function shortName(model: string): string {
  return model === "brainfish/motion-scene-coder-0.5b" ? "0.5B" : modelName(model);
}

export function fastLabel(routing: Routing): string {
  const fast = routing.roles.fast_coder;
  if (!fast.model) return "Not set";
  const where = fast.provider === "ollama" ? "Local" : (providerOf(routing, fast.provider)?.short ?? fast.provider);
  return `${shortName(fast.model)} ${where}`;
}

const UNKNOWN_PRICE: [number, number] = [4, 20];

export function price(routing: Routing, target: ModelRef): [number, number] {
  if (target.provider === "ollama") return [0, 0];
  return (
    routing.pricing[`${target.model}@${target.provider}`] ?? routing.pricing[target.model] ?? UNKNOWN_PRICE
  );
}

export function cost(routing: Routing, target: ModelRef, input: number, output: number): number {
  const [i, o] = price(routing, target);
  return (input * i + output * o) / 1e6;
}

/** Rough cost of one bot turn: half the turns plan, every turn gets a vision check. */
export function turnEstimate(routing: Routing): number {
  const { planner, vision_reviewer } = routing.roles;
  const plan = planner.model ? cost(routing, planner, 8000, 2000) : 0;
  const vision = vision_reviewer.model ? cost(routing, vision_reviewer, 2400, 250) : 0;
  return 0.5 * plan + vision;
}

export function validate(routing: Routing): string | null {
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
  }
  return null;
}

/** Mirrors `Routing::migrate`: updates an older saved routing without replacing the user's choices. */
export function migrate(saved: Routing): Routing {
  const current = defaultRouting();
  if (saved.version >= current.version) return saved;
  const next = structuredClone(saved);
  if (saved.version < 2) addAssetGeneration(next, current);
  addRequestOptions(next, current);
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
    active_preset: typeof s.active_preset === "string" ? s.active_preset : routing.active_preset,
    providers: Array.isArray(s.providers) ? s.providers : routing.providers,
    roles: { ...routing.roles, ...(s.roles ?? {}) },
    budgets: { ...routing.budgets, ...(s.budgets ?? {}) },
    permissions: { ...routing.permissions, ...(s.permissions ?? {}) },
  };
  try {
    const migrated = migrate(merged);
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

export const PRESETS: Preset[] = [
  {
    id: "balanced_hybrid",
    label: "Balanced Hybrid",
    note: "Frontier planner, local patcher, fast vision check.",
    roles: {
      planner: { provider: "anthropic", model: "claude-opus-5-6" },
      fast_coder: { provider: "ollama", model: "brainfish/motion-scene-coder-0.5b", tool_mode: "xml_fallback" },
      vision_reviewer: { provider: "google", model: "gemini-3.8-flash" },
    },
    turn_cap_usd: 0.5,
  },
  {
    id: "local_first",
    label: "Local First",
    note: "Everything on this machine. No cloud spend.",
    roles: {
      planner: { provider: "ollama", model: "qwen3.8:27b", tool_mode: "xml_fallback" },
      fast_coder: { provider: "ollama", model: "brainfish/motion-scene-coder-0.5b", tool_mode: "xml_fallback" },
      vision_reviewer: { provider: "ollama", model: "gemma4:12b", tool_mode: "xml_fallback" },
    },
    turn_cap_usd: 0,
  },
  {
    id: "frontier",
    label: "Frontier",
    note: "Strongest models for planning and review.",
    roles: {
      planner: { provider: "anthropic", model: "claude-fable-5-2" },
      fast_coder: { provider: "anthropic", model: "claude-sonnet-5-6", tool_mode: "native_json" },
      vision_reviewer: { provider: "google", model: "gemini-helium" },
    },
    turn_cap_usd: 2,
  },
];

export function applyPreset(routing: Routing, preset: Preset): Routing {
  const next = structuredClone(routing);
  next.active_preset = preset.id;
  next.budgets.turn_cap_usd = preset.turn_cap_usd;
  for (const role of ROLES) Object.assign(next.roles[role], preset.roles[role] ?? {});
  return next;
}
