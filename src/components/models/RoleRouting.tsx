import { useState } from "react";
import {
  PRESETS,
  ROLES,
  price,
  providerOf,
  type ModelRef,
  type Role,
  type RoleConfig,
  type Routing,
  type ToolMode,
} from "../../agent/routing";
import { Icon } from "../Icon";
import { Popover } from "../Popover";
import { Toggle } from "../controls";
import { CardNumber, Select, useConnectionTest } from "./fields";

const ROLE_NAMES: Record<Role, string> = {
  planner: "Planner / Architect",
  fast_coder: "Fast Coder / Patcher",
  vision_reviewer: "Vision Reviewer",
  asset_gen: "Asset Generation",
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
  return `${short} · ${config.model.replace(/^brainfish\//, "")}`;
}

function cardCost(routing: Routing, config: RoleConfig) {
  if (config.provider === "ollama") return <span className="rc-cost free">Local · $0.00</span>;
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

function RoleCard({ routing, role, active, onSelect }: { routing: Routing; role: Role; active: boolean; onSelect(): void }) {
  const config = routing.roles[role];
  const empty = !config.model;
  return (
    <button
      className={`role-card${active ? " active" : ""}${empty ? " empty" : ""}`}
      aria-pressed={active}
      onClick={onSelect}
    >
      <span className="rc-top">
        <span className="rc-name" style={empty && !active ? { color: "var(--ink-2)" } : undefined}>
          {active && <span className="dot-brass" style={{ width: 5.5, height: 5.5 }} />}
          {ROLE_NAMES[role]}
        </span>
        {empty ? <span className="rc-cost">Optional</span> : cardCost(routing, config)}
      </span>
      <span className="rc-model" style={empty ? { color: "var(--ink-3)" } : undefined}>
        {empty ? "Unassigned · Image-to-3D slot" : cardModel(routing, config)}
      </span>
      <span className="rc-tags">
        {empty ? (
          <span className="tag">Bring your own endpoint</span>
        ) : (
          cardTags(role, config, active).map((tag, i) => (
            <span key={tag} className={`tag${active && i === 0 ? " brass" : ""}`}>
              {tag}
            </span>
          ))
        )}
      </span>
    </button>
  );
}

function FallbackChain({ routing, config, onChange }: { routing: Routing; config: RoleConfig; onChange(next: ModelRef[]): void }) {
  const [open, setOpen] = useState(false);
  const chain = config.fallback;
  const name = (ref: ModelRef) =>
    ref.model === config.model ? (providerOf(routing, ref.provider)?.short ?? ref.provider) : ref.model;
  const all = routing.providers.flatMap((p) => p.models.map((model) => ({ provider: p.id, model })));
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
                {i > 0 && <span style={{ color: "var(--ink-4)" }}> → </span>}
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
            {i + 1}. {providerOf(routing, ref.provider)?.short} · {ref.model}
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

function RoleDetail({ routing, role, onChange }: { routing: Routing; role: Role; onChange(patch: Partial<RoleConfig>): void }) {
  const config = routing.roles[role];
  const provider = providerOf(routing, config.provider);
  const test = useConnectionTest(routing, config.provider);
  const models = provider ? [...new Set([config.model, ...provider.models])].filter(Boolean) : [];

  return (
    <div className="detail-panel">
      <div className="dp-head">
        <div className="dp-head-left">
          <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink-1)" }}>{ROLE_NAMES[role]}</span>
          <span className="tag brass">{config.model ? "Active" : "Unassigned"}</span>
        </div>
        {test.button}
      </div>
      {test.note}

      <div className="form-grid">
        <div className="field">
          <span className="f-lbl">Provider Endpoint</span>
          <Select
            sans
            label="Provider Endpoint"
            value={config.provider}
            options={[
              ...(role === "asset_gen" ? [{ value: "", label: "Unassigned" }] : []),
              ...routing.providers.map((p) => ({ value: p.id, label: `${p.label} — ${host(p.base_url)}` })),
            ]}
            onChange={(id) => onChange({ provider: id, model: providerOf(routing, id)?.models[0] ?? "" })}
            display={
              provider ? (
                <>
                  {provider.label} —{" "}
                  <span className="mono" style={{ color: "var(--ink-3)", fontSize: 10.2 }}>
                    {host(provider.base_url)}
                  </span>
                </>
              ) : (
                "Unassigned"
              )
            }
          />
        </div>

        <div className="field">
          <span className="f-lbl">Model ID</span>
          <Select
            label="Model ID"
            value={config.model}
            options={models.length ? models.map((m) => ({ value: m, label: m })) : [{ value: "", label: "—" }]}
            onChange={(model) => onChange({ model })}
            display={config.model || "—"}
          />
        </div>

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

        <div className="field">
          <span className="f-lbl">Fallback Chain</span>
          <FallbackChain routing={routing} config={config} onChange={(fallback) => onChange({ fallback })} />
        </div>

        <div className="inline-toggles">
          <div className="mini-card">
            <div className="mini-top">
              <span>Temperature</span>
              <CardNumber brass label="Temperature" value={config.temperature} min={0} max={2} format={(v) => v.toFixed(2)} onChange={(temperature) => onChange({ temperature })} />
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
      </div>
    </div>
  );
}

export function RoleRouting({
  routing,
  active,
  onActive,
  onChange,
}: {
  routing: Routing;
  active: Role;
  onActive(role: Role): void;
  onChange(next: Routing): void;
}) {
  const profile = PRESETS.find((p) => p.id === routing.active_preset)?.label ?? "Custom";
  const patch = (changes: Partial<RoleConfig>) => {
    const next = structuredClone(routing);
    Object.assign(next.roles[active], changes);
    if ("provider" in changes || "model" in changes) next.active_preset = "custom";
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
        <div className="roles-grid">
          {ROLES.map((role) => (
            <RoleCard key={role} routing={routing} role={role} active={role === active} onSelect={() => onActive(role)} />
          ))}
        </div>
      </div>
      <RoleDetail key={active} routing={routing} role={active} onChange={patch} />
    </>
  );
}
