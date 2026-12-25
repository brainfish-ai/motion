import { useState } from "react";
import {
  PRESETS,
  ROLES,
  activeProvider,
  hasKey,
  modelName,
  isLocal,
  price,
  providerOf,
  roleConfig,
  type ModelRef,
  type ProviderConfig,
  type Role,
  type RoleConfig,
  type Routing,
  type ToolMode,
} from "../../agent/routing";
import { roleChain } from "../../agent/assets";
import { useStudio } from "../../store/studio";
import { isDesktop } from "../../transport";
import { Icon } from "../Icon";
import { Popover } from "../Popover";
import { Toggle } from "../controls";
import { CardNumber, ProviderSelect, Select, useConnectionTest } from "./fields";
import { ProviderLogo } from "./ProviderLogo";

const ROLE_NAMES: Record<Role, string> = {
  planner: "Planner / Architect",
  fast_coder: "Fast Coder / Patcher",
  vision_reviewer: "Vision Reviewer",
  asset_gen: "Asset Generation",
  svg_gen: "SVG Generation",
};

const TOOL_MODES: [ToolMode, string][] = [
  ["native_json", "Native JSON"],
  ["xml_fallback", "XML Fallback"],
  ["code_patch_only", "Code Patch"],
];

const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

const compact = (tokens: number) =>
  tokens >= 1_000_000 ? `${Math.round(tokens / 1_000_000)}M` : `${Math.floor(tokens / 1000)}k`;

function cardModel(routing: Routing, config: RoleConfig) {
  const short = providerOf(routing, config.provider)?.short ?? config.provider;
  const model = routing.model_labels[config.model] ?? config.model.replace(/^brainfish\//, "");
  return `${short} · ${model}`;
}

function cardCost(routing: Routing, role: Role, config: RoleConfig) {
  // Image output is priced per image by the provider, so a token rate would mislead.
  if (role === "asset_gen") return <span className="rc-cost">Billed per image</span>;
  if (isLocal(routing, config.provider)) return <span className="rc-cost free">Local · $0.00</span>;
  const [input, output] = price(routing, config);
  return (
    <span className="rc-cost">
      ${input} / ${output} · 1M
    </span>
  );
}

function cardTags(role: Role, config: RoleConfig, active: boolean): string[] {
  const mode = TOOL_MODES.find(([id]) => id === config.tool_mode)![1];
  if (active) return [mode, "Editing below"];
  if (role === "vision_reviewer") return ["4-View Check", config.verify_retry ? "Auto verify" : "Manual"];
  const effort = `${config.effort.charAt(0).toUpperCase()}${config.effort.slice(1)} effort`;
  return [mode, effort];
}

function assetTags(
  routing: Routing,
  role: "asset_gen" | "svg_gen",
  keys: Record<string, boolean>,
  active: boolean,
): string[] {
  const entries = roleChain(routing, role, keys);
  const fallbacks = Math.max(0, entries.length - 1);
  const state = !isDesktop
    ? "Keys: desktop app"
    : entries.some((e) => e.ready)
      ? "Key configured"
      : "Key missing";
  return [active ? "Editing below" : state, `${fallbacks} ${fallbacks === 1 ? "fallback" : "fallbacks"}`];
}

function RoleCard({ routing, role, active, onSelect }: { routing: Routing; role: Role; active: boolean; onSelect(): void }) {
  const config = roleConfig(routing, role);
  const empty = !config.model;
  const provider = providerOf(routing, config.provider);
  const keys = useStudio((s) => s.keys);
  return (
    <button
      className={`role-card${active ? " active" : ""}${empty ? " empty" : ""}`}
      aria-pressed={active}
      onClick={onSelect}
    >
      <span className="rc-top">
        <span className="rc-name" style={empty && !active ? { color: "var(--ink-2)" } : undefined}>
          {active && <span className="dot-accent" style={{ width: 5.5, height: 5.5 }} />}
          {ROLE_NAMES[role]}
        </span>
        {empty ? <span className="rc-cost">Optional</span> : cardCost(routing, role, config)}
      </span>
      <span className="rc-model" style={empty ? { color: "var(--ink-3)" } : undefined}>
        {!empty && provider && <ProviderLogo provider={provider} />}
        {empty
          ? role === "asset_gen"
            ? "Unassigned · Image assets"
            : role === "svg_gen"
              ? "Unassigned · SVG assets"
              : "Unassigned"
          : cardModel(routing, config)}
      </span>
      <span className="rc-tags">
        {empty ? (
          <span className="tag">Bring your own endpoint</span>
        ) : (
          (isMediaRole(role) ? assetTags(routing, role as "asset_gen" | "svg_gen", keys, active) : cardTags(role, config, active)).map((tag, i) => (
            <span key={tag} className={`tag${active && i === 0 ? " accent" : ""}`}>
              {tag}
            </span>
          ))
        )}
      </span>
    </button>
  );
}

/**
 * Only OpenAI-compatible endpoints can serve image generation. With an active provider,
 * a role's models and fallbacks stay on it.
 */
const isMediaRole = (role: Role) => role === "asset_gen" || role === "svg_gen";

const providersFor = (routing: Routing, role: Role) =>
  routing.providers.filter(
    (p) =>
      (!isMediaRole(role) || p.kind === "openai_compatible") &&
      (!activeProvider(routing) || p.id === routing.active_provider),
  );

function ProviderMark({ routing, id }: { routing: Routing; id: string }) {
  const provider = providerOf(routing, id);
  return provider ? <ProviderLogo provider={provider} /> : null;
}

/** A logo and name, as one row of a provider picker. */
const named = (provider: ProviderConfig, detail?: string) => (
  <>
    <ProviderLogo provider={provider} />
    {provider.label}
    {detail && <span className="provider-detail">{detail}</span>}
  </>
);

/** The picker row that names no provider, lined up with those that show a logo. */
const unnamed = (label: string) => (
  <>
    <span className="provider-gap" />
    {label}
  </>
);

function FallbackChain({
  routing,
  role,
  onChange,
}: {
  routing: Routing;
  role: Role;
  onChange(next: ModelRef[]): void;
}) {
  const config = roleConfig(routing, role);
  const [open, setOpen] = useState(false);
  const chain = config.fallback;
  const name = (ref: ModelRef) =>
    ref.model === config.model ? (providerOf(routing, ref.provider)?.short ?? ref.provider) : ref.model;
  const all = providersFor(routing, role).flatMap((p) => p.models.map((model) => ({ provider: p.id, model })));
  const unused = all.filter((m) => !chain.some((c) => c.provider === m.provider && c.model === m.model));

  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      align="right"
      trigger={
        <button className="f-input chain" aria-label="Fallback Chain" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="f-value">
            {chain.length === 0 && <span style={{ color: "var(--ink-3)" }}>No fallback</span>}
            {chain.map((ref, i) => (
              <span key={`${ref.provider}/${ref.model}`}>
                {i > 0 && <span style={{ color: "var(--ink-3)" }}> → </span>}
                {name(ref)}
              </span>
            ))}
          </span>
          <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
        </button>
      }
    >
      {chain.map((ref, i) => (
        <div className="chain-row" key={`${ref.provider}/${ref.model}`}>
          <span className="mono">
            {i + 1}. <ProviderMark routing={routing} id={ref.provider} />
            {providerOf(routing, ref.provider)?.short} · {ref.model}
          </span>
          <button
            aria-label={`Remove ${ref.model} from the fallback chain`}
            onClick={() => onChange(chain.filter((_, j) => j !== i))}
          >
            <Icon name="close" />
          </button>
        </div>
      ))}
      <select
        className="chain-add"
        aria-label="Add a fallback model"
        value=""
        onChange={(e) => {
          const next = unused[Number(e.target.value)];
          if (next) onChange([...chain, next]);
        }}
      >
        <option value="">Add fallback…</option>
        {unused.map((m, i) => (
          <option key={`${m.provider}/${m.model}`} value={i}>
            {providerOf(routing, m.provider)?.short} · {m.model}
          </option>
        ))}
      </select>
    </Popover>
  );
}

/** Which entries of a media role chain have a key. Only yes or no reaches the page. */
function AssetKeys({
  routing,
  role,
  onOpenProvider,
}: {
  routing: Routing;
  role: "asset_gen" | "svg_gen";
  onOpenProvider(id: string): void;
}) {
  const keys = useStudio((s) => s.keys);
  const entries = roleChain(routing, role, keys);
  const emptyCopy =
    role === "svg_gen"
      ? "Assign a provider and model to generate SVGs via gateway (local vtracer still works offline for raster sources)."
      : "Assign a provider and model to generate images.";
  return (
    <div className="field full">
      <span className="f-lbl">API Keys</span>
      {entries.map((entry, i) => (
        <div className="asset-key" key={`${entry.provider}/${entry.model}`}>
          <span>
            <ProviderMark routing={routing} id={entry.provider} />
            {i === 0 ? "Primary" : `Fallback ${i}`} · {entry.label} ·{" "}
            <span title={entry.model}>{modelName(entry.model, routing.model_labels)}</span>
          </span>
          <span className={`asset-key-state${entry.ready ? " ready" : ""}`}>
            {!entry.needsKey ? "No key needed" : !isDesktop ? "Desktop app only" : entry.ready ? "Key configured" : "Key missing"}
          </span>
          <button className="btn" aria-label={`Manage ${entry.label} key`} onClick={() => onOpenProvider(entry.provider)}>
            {entry.ready ? "Manage" : "Add key"}
          </button>
        </div>
      ))}
      {entries.length === 0 && <span className="verify-sub">{emptyCopy}</span>}
    </div>
  );
}

function CustomModel({ onUse }: { onUse(model: string): void }) {
  const [model, setModel] = useState("");
  return (
    <form
      className="field full"
      onSubmit={(event) => {
        event.preventDefault();
        if (model.trim()) onUse(model.trim());
        setModel("");
      }}
    >
      <span className="f-lbl">Another Model ID</span>
      <span className="key-row">
        <input
          className="f-input"
          aria-label="Another Model ID"
          spellCheck={false}
          placeholder="Any model this provider serves"
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
        <button className="btn" type="submit">
          Use model
        </button>
      </span>
    </form>
  );
}

function RoleDetail({
  routing,
  role,
  onChange,
  onUseModel,
  onOpenProvider,
}: {
  routing: Routing;
  role: Role;
  onChange(patch: Partial<RoleConfig>): void;
  onUseModel(model: string): void;
  onOpenProvider(id: string): void;
}) {
  const images = isMediaRole(role);
  const config = roleConfig(routing, role);
  const routed = activeProvider(routing);
  const provider = providerOf(routing, config.provider);
  const test = useConnectionTest(routing, config.provider);
  const listedModels = provider
    ? images
      ? (provider.role_models?.[role]?.models ?? [])
      : provider.models
    : [];
  const models = [...new Set([config.model, ...listedModels])].filter(Boolean);

  return (
    <div className="detail-panel">
      <div className="dp-head">
        <div className="dp-head-left">
          <span style={{ fontSize: "var(--text-md)", fontWeight: 600, color: "var(--ink-1)" }}>{ROLE_NAMES[role]}</span>
          <span className="tag accent">{config.model ? "Active" : "Unassigned"}</span>
        </div>
        {test.button}
      </div>
      {test.note}

      <div className="form-grid">
        <div className="field">
          <span className="f-lbl">Provider Endpoint</span>
          <ProviderSelect
            disabled={!!routed}
            label="Provider Endpoint"
            value={config.provider}
            options={[
              ...(images ? [{ value: "", label: unnamed("Unassigned"), shown: "Unassigned" }] : []),
              ...providersFor(routing, role).map((p) => ({
                value: p.id,
                label: named(p, host(p.base_url)),
                shown: named(p, routed ? "active provider" : host(p.base_url)),
              })),
            ]}
            onChange={(id) => {
              const target = providerOf(routing, id);
              if (images) {
                // Only select models explicitly mapped for this media role on the target provider.
                const mapped = target?.role_models?.[role]?.models ?? [];
                const model = mapped.includes(config.model) ? config.model : (mapped[0] ?? "");
                onChange({ provider: id, model });
              } else {
                const listed = target?.models ?? [];
                onChange({ provider: id, model: listed[0] ?? "" });
              }
            }}
          />
        </div>

        <div className="field">
          <span className="f-lbl">Model ID</span>
          <Select
            label="Model ID"
            value={config.model}
            options={models.length ? models.map((m) => ({ value: m, label: m })) : [{ value: "", label: "None" }]}
            onChange={(model) => onChange({ model })}
            display={config.model || "None"}
          />
        </div>

        {images && provider && <CustomModel onUse={onUseModel} />}

        {!images && (
        <div className="field">
          <span className="f-lbl">Tool Calling Mode</span>
          <div className="seg" role="radiogroup" aria-label="Tool Calling Mode">
            {TOOL_MODES.map(([id, label]) => (
              <button
                key={id}
                role="radio"
                aria-checked={config.tool_mode === id}
                className={`seg-opt${config.tool_mode === id ? " active" : ""}`}
                onClick={() => onChange({ tool_mode: id })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        )}

        <div className={`field${images ? " full" : ""}`}>
          <span className="f-lbl">Fallback Chain</span>
          <FallbackChain routing={routing} role={role} onChange={(fallback) => onChange({ fallback })} />
        </div>

        {images && <AssetKeys routing={routing} role={role as "asset_gen" | "svg_gen"} onOpenProvider={onOpenProvider} />}

        <div className="inline-toggles">
          <div className="mini-card">
            <div className="mini-top">
              <span>Temperature</span>
              <CardNumber accent label="Temperature" value={config.temperature} min={0} max={2} format={(v) => v.toFixed(2)} onChange={(temperature) => onChange({ temperature })} />
            </div>
            <span className="mini-sub">{config.temperature <= 0.25 ? "Deterministic edits" : "More varied output"}</span>
          </div>
          <div className="mini-card">
            <div className="mini-top">
              <span>Max Tokens</span>
              <CardNumber label="Max Tokens" value={config.max_tokens} min={256} max={200000} format={(v) => v.toLocaleString("en-US")} onChange={(v) => onChange({ max_tokens: Math.round(v) })} />
            </div>
            <span className="mini-sub">Context window {compact(config.context_window)}</span>
          </div>
          <div className="mini-card">
            <div className="mini-top">
              <span>Turn Budget Cap</span>
              <CardNumber label="Turn Budget Cap" value={config.turn_budget_usd} min={0} max={100} format={(v) => `$${v.toFixed(2)}`} onChange={(turn_budget_usd) => onChange({ turn_budget_usd })} />
            </div>
            <span className="mini-sub">Per-turn hard stop</span>
          </div>
        </div>

        {!images && (
        <div className="field full verify-row">
          <div>
            <div className="verify-title">Verify &amp; Retry Loop</div>
            <div className="verify-sub">
              Run syntax and geometry checks after each edit; auto-retry up to{" "}
              <CardNumber label="Maximum retries" value={config.max_retries} min={0} max={5} format={(v) => `${v} times`} onChange={(v) => onChange({ max_retries: Math.round(v) })} /> before reverting.
            </div>
          </div>
          <Toggle label="Verify and retry" on={config.verify_retry} onChange={(verify_retry) => onChange({ verify_retry })} />
        </div>
        )}
      </div>
    </div>
  );
}

/** Routes every role through one provider, or leaves each role its own. */
function ActiveProvider({
  routing,
  onChange,
  onOpenProvider,
}: {
  routing: Routing;
  onChange(next: Routing): void;
  onOpenProvider(id: string): void;
}) {
  const keys = useStudio((s) => s.keys);
  const chosen = activeProvider(routing);
  const state = (id: string, needsKey: boolean) =>
    !needsKey ? "local" : !isDesktop ? "desktop app" : keys[id] ? "key stored" : "no key";
  return (
    <div className="active-provider">
      <div className="field">
        <span className="f-lbl">Active provider</span>
        <ProviderSelect
          label="Active provider"
          value={chosen?.id ?? ""}
          options={[
            { value: "", label: unnamed("Per role (default)"), shown: "Per role (default)" },
            ...routing.providers.map((p) => ({
              value: p.id,
              label: named(p, state(p.id, p.needs_key)),
              shown: named(p),
            })),
          ]}
          onChange={(id) => onChange({ ...routing, active_provider: id || null })}
        />
      </div>
      <p className="active-provider-note">
        {chosen
          ? `Every role runs on ${chosen.label}, with fallbacks only to its own models.`
          : "Each role uses its own provider and fallbacks."}
      </p>
      {chosen && isDesktop && !hasKey(routing, keys, chosen.id) && (
        <div className="active-provider-warn" role="alert">
          <span>No API key is stored for {chosen.label}.</span>
          <button type="button" className="btn" onClick={() => onOpenProvider(chosen.id)}>
            Connect provider
          </button>
        </div>
      )}
    </div>
  );
}

export function RoleRouting({
  routing,
  active,
  onActive,
  onChange,
  onOpenProvider,
}: {
  routing: Routing;
  active: Role;
  onActive(role: Role): void;
  onChange(next: Routing): void;
  onOpenProvider(id: string): void;
}) {
  const profile = PRESETS.find((p) => p.id === routing.active_preset)?.label ?? "Custom";
  /** With an active provider, model choices are that provider's mapping for the role. */
  const remap = (next: Routing, changes: Partial<RoleConfig>) => {
    const { model, tool_mode, fallback, provider: _provider, ...rest } = changes;
    Object.assign(next.roles[active], rest);
    const provider = activeProvider(next)!;
    const current = roleConfig(next, active);
    const primary = model ?? current.model;
    const others = (fallback ?? current.fallback).map((f) => f.model).filter((m) => m !== primary);
    if (model === undefined && tool_mode === undefined && fallback === undefined) return;
    provider.role_models = {
      ...provider.role_models,
      [active]: {
        ...provider.role_models?.[active],
        models: primary ? [primary, ...others] : [],
        ...(tool_mode && { tool_mode }),
      },
    };
  };
  const patch = (changes: Partial<RoleConfig>) => {
    const next = structuredClone(routing);
    if (activeProvider(next)) {
      remap(next, changes);
    } else {
      Object.assign(next.roles[active], changes);
      // Presets do not cover image or SVG generation, so changing them keeps the active profile.
      if (!isMediaRole(active) && ("provider" in changes || "model" in changes)) next.active_preset = "custom";
    }
    onChange(next);
  };
  const useModel = (model: string) => {
    const next = structuredClone(routing);
    const provider = providerOf(next, roleConfig(next, active).provider);
    if (provider && !provider.models.includes(model)) provider.models.push(model);
    if (activeProvider(next)) remap(next, { model });
    else next.roles[active].model = model;
    onChange(next);
  };
  return (
    <>
      <div>
        <div className="sec-header" style={{ marginBottom: 9 }}>
          <span className="sec-title">Role Routing</span>
          <span className="sec-sub">
            Active profile: <strong style={{ color: "var(--ink-1)", fontWeight: 500 }}>{profile}</strong>
          </span>
        </div>
        <ActiveProvider routing={routing} onChange={onChange} onOpenProvider={onOpenProvider} />
        <div className="roles-grid">
          {ROLES.map((role) => (
            <RoleCard key={role} routing={routing} role={role} active={role === active} onSelect={() => onActive(role)} />
          ))}
        </div>
      </div>
      <RoleDetail
        key={active}
        routing={routing}
        role={active}
        onChange={patch}
        onUseModel={useModel}
        onOpenProvider={onOpenProvider}
      />
    </>
  );
}
