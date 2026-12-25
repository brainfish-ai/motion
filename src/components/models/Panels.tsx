import { useEffect, useRef, useState, type FormEvent } from "react";
import { PRESETS, applyPreset, validate, type ProviderConfig, type ProviderKind, type Routing } from "../../agent/routing";
import { slug } from "../../engine/templates";
import { useStudio } from "../../store/studio";
import { isDesktop, transport } from "../../transport";
import type { McpInfo } from "../../transport/types";
import { Toggle } from "../controls";
import { Icon } from "../Icon";
import { UpdateSettings } from "../Updates";
import { CardNumber, Select, useConnectionTest } from "./fields";
import { ProviderLogo } from "./ProviderLogo";

interface Props {
  routing: Routing;
  onChange(next: Routing): void;
}

const KINDS: Record<ProviderKind, string> = {
  openai_compatible: "OpenAI-compatible",
  anthropic: "Anthropic Messages",
  gemini: "Gemini",
};

export function PresetsPanel({ routing, onChange }: Props) {
  const budget = (key: "turn_cap_usd" | "session_cap_usd", value: number) =>
    onChange({ ...routing, budgets: { ...routing.budgets, [key]: value } });
  return (
    <>
      <div className="sec-header">
        <span className="sec-title">Presets &amp; Budgets</span>
        <span className="sec-sub">
          Applying a preset replaces the model for each role
          {routing.active_provider ? " and returns to per-role providers" : ""}
        </span>
      </div>
      <div className="roles-grid three">
        {PRESETS.map((preset) => {
          const active = routing.active_preset === preset.id;
          return (
            <button
              key={preset.id}
              className={`role-card${active ? " active" : ""}`}
              aria-pressed={active}
              onClick={() => onChange(applyPreset(routing, preset))}
            >
              <span className="rc-top">
                <span className="rc-name">{preset.label}</span>
              </span>
              <span className="rc-model wrap">{preset.note}</span>
              <span className="rc-tags">
                <span className={`tag${active ? " accent" : ""}`}>
                  {preset.turn_cap_usd ? `$${preset.turn_cap_usd.toFixed(2)} / turn cap` : "No cloud spend"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="detail-panel fit">
        <div className="inline-toggles two">
          <div className="mini-card">
            <div className="mini-top">
              <span>Turn cap</span>
              <CardNumber accent label="Turn cap" value={routing.budgets.turn_cap_usd} min={0} max={100} format={(v) => `$${v.toFixed(2)}`} onChange={(v) => budget("turn_cap_usd", v)} />
            </div>
            <span className="mini-sub">A turn that would exceed this is stopped</span>
          </div>
          <div className="mini-card">
            <div className="mini-top">
              <span>Session cap</span>
              <CardNumber label="Session cap" value={routing.budgets.session_cap_usd} min={0} max={1000} format={(v) => `$${v.toFixed(2)}`} onChange={(v) => budget("session_cap_usd", v)} />
            </div>
            <span className="mini-sub">Total cloud spend while the app is open</span>
          </div>
        </div>
      </div>
    </>
  );
}

function ApiKey({ provider }: { provider: ProviderConfig }) {
  const stored = useStudio((s) => !!s.keys[provider.id]);
  const notify = useStudio((s) => s.notify);
  // Uncontrolled on purpose: the key is never copied into application state.
  const input = useRef<HTMLInputElement>(null);

  const refresh = async () => useStudio.setState({ keys: await transport.keyStatus() });
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const value = input.current!.value.trim();
    input.current!.value = "";
    if (!value) return;
    try {
      await transport.setApiKey(provider.id, value);
      await refresh();
      notify(`${provider.label} key stored in the OS keychain`);
    } catch (error) {
      notify(String(error), "error");
    }
  };

  if (!provider.needs_key) return <p className="dialog-note">This endpoint runs locally and needs no API key.</p>;
  if (!isDesktop) {
    return (
      <p className="dialog-note">
        API keys can only be added in the desktop app, which stores them in the OS keychain. This browser preview never
        accepts or sends a key.
      </p>
    );
  }
  return (
    <form className="key-row" onSubmit={save}>
      <input
        ref={input}
        className="f-input"
        type="password"
        autoComplete="off"
        aria-label={`${provider.label} API key`}
        placeholder={stored ? "A key is stored. Paste to replace it." : "Paste API key"}
      />
      <button className="btn" type="submit">
        Store in Keychain
      </button>
      {stored && (
        <button
          className="btn"
          type="button"
          onClick={() => void transport.deleteApiKey(provider.id).then(refresh).catch((e) => notify(String(e), "error"))}
        >
          Remove
        </button>
      )}
    </form>
  );
}

export function ProviderPanel({ routing, onChange, id }: Props & { id: string }) {
  const provider = routing.providers.find((p) => p.id === id)!;
  const test = useConnectionTest(routing, id);
  const [model, setModel] = useState("");
  const update = (changes: Partial<ProviderConfig>) =>
    onChange({ ...routing, providers: routing.providers.map((p) => (p.id === id ? { ...p, ...changes } : p)) });

  return (
    <>
      <div className="sec-header">
        <span className="sec-title">
          <ProviderLogo provider={provider} />
          {provider.label}
        </span>
        <span className="sec-sub">{KINDS[provider.kind]}</span>
      </div>
      <div className="detail-panel fit">
        <div className="dp-head">
          <div className="dp-head-left">
            <span className="tag">{provider.needs_key ? "Needs API key" : "No key needed"}</span>
          </div>
          {test.button}
        </div>
        {test.note}
        {provider.image_api && (
          <p className="dialog-note">
            Images are requested from{" "}
            {provider.image_api.endpoint === "chat_completions" ? "/chat/completions" : "/images/generations"}. Testing
            the connection checks the key and generates nothing.
          </p>
        )}
        <div className="field">
          <span className="f-lbl">Base URL</span>
          <input
            className="f-input"
            aria-label="Base URL"
            spellCheck={false}
            value={provider.base_url}
            onChange={(e) => update({ base_url: e.target.value })}
          />
        </div>
        <div className="field">
          <span className="f-lbl">API Key</span>
          <ApiKey key={provider.id} provider={provider} />
        </div>
        <div className="field">
          <span className="f-lbl">Models</span>
          <div className="rc-tags wrap">
            {provider.models.map((m) => (
              <span className="tag" key={m}>
                {m}
                <button
                  className="tag-remove"
                  aria-label={`Remove ${m}`}
                  onClick={() => update({ models: provider.models.filter((x) => x !== m) })}
                >
                  <Icon name="close" />
                </button>
              </span>
            ))}
          </div>
          <form
            className="key-row"
            onSubmit={(e) => {
              e.preventDefault();
              const next = model.trim();
              if (next && !provider.models.includes(next)) update({ models: [...provider.models, next] });
              setModel("");
            }}
          >
            <input className="f-input" aria-label="Model ID to add" placeholder="Add a model ID" value={model} onChange={(e) => setModel(e.target.value)} />
            <button className="btn" type="submit">
              Add
            </button>
          </form>
        </div>
      </div>
    </>
  );
}

export function CustomEndpointPanel({ routing, onChange, onAdded }: Props & { onAdded(id: string): void }) {
  const [form, setForm] = useState({ label: "", base_url: "", kind: "openai_compatible" as ProviderKind, model: "" });
  const [error, setError] = useState("");
  const add = (event: FormEvent) => {
    event.preventDefault();
    const label = form.label.trim();
    if (!label || !form.base_url.trim() || !form.model.trim()) return setError("Name, URL and model ID are all required.");
    let id = slug(label);
    while (routing.providers.some((p) => p.id === id)) id = `${id}-2`;
    let loopback = false;
    try {
      loopback = ["127.0.0.1", "localhost", "[::1]"].includes(new URL(form.base_url).hostname);
    } catch {
      return setError(`${label}: invalid endpoint URL`);
    }
    const next: Routing = {
      ...routing,
      providers: [
        ...routing.providers,
        { id, label, short: label, kind: form.kind, base_url: form.base_url.trim(), needs_key: !loopback, icon: loopback ? "cpu" : "cloud", models: [form.model.trim()] },
      ],
    };
    const problem = validate(next);
    if (problem) return setError(problem);
    onChange(next);
    onAdded(id);
  };

  return (
    <>
      <div className="sec-header">
        <span className="sec-title">Custom Endpoint</span>
        <span className="sec-sub">https, or http on this machine only</span>
      </div>
      <form className="detail-panel fit" onSubmit={add}>
        <div className="form-grid">
          <label className="field">
            <span className="f-lbl">Name</span>
            <input className="f-input" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </label>
          <div className="field">
            <span className="f-lbl">API Style</span>
            <Select
              sans
              label="API Style"
              value={form.kind}
              options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))}
              onChange={(kind) => setForm({ ...form, kind: kind as ProviderKind })}
              display={KINDS[form.kind]}
            />
          </div>
          <label className="field">
            <span className="f-lbl">Base URL</span>
            <input className="f-input" spellCheck={false} placeholder="http://127.0.0.1:8080/v1" value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} />
          </label>
          <label className="field">
            <span className="f-lbl">Model ID</span>
            <input className="f-input" spellCheck={false} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </label>
        </div>
        {error && <div className="test-note failed">{error}</div>}
        <div>
          <button className="btn btn-primary" type="submit">
            Add Endpoint
          </button>
        </div>
      </form>
    </>
  );
}

export function PermissionsPanel({ routing, onChange }: Props) {
  const [mcp, setMcp] = useState<McpInfo | null>(null);
  const notify = useStudio((s) => s.notify);
  useEffect(() => {
    void transport.mcpInfo().then(setMcp);
  }, []);
  const rows = [
    [
      "Network tools",
      "Models get no general network access. Image requests go only to the Asset Generation endpoints you configure.",
    ],
    ["Shell tools", "Models get no shell tool in this build."],
  ];
  return (
    <>
      <div className="sec-header">
        <span className="sec-title">Permissions &amp; MCP</span>
        <span className="sec-sub">Models can call the typed scene commands and request images</span>
      </div>
      <div className="detail-panel fit">
        {rows.map(([title, sub]) => (
          <div className="field full verify-row" key={title}>
            <div>
              <div className="verify-title">{title}</div>
              <div className="verify-sub">{sub}</div>
            </div>
            <span className="tag">Off</span>
          </div>
        ))}
        <div className="field full verify-row">
          <div>
            <div className="verify-title">MCP over HTTP on 127.0.0.1:7420</div>
            <div className="verify-sub">
              Lets local MCP clients run scene commands. Requires the per-session bearer token; other origins are
              rejected. Applied when you save.
            </div>
          </div>
          <Toggle
            label="MCP over HTTP"
            on={routing.permissions.mcp_http}
            onChange={(mcp_http) => onChange({ ...routing, permissions: { ...routing.permissions, mcp_http } })}
          />
        </div>
        <div className="kv">
          <span>Server</span>
          <span className="mono">{mcp?.running ? mcp.url : isDesktop ? "Stopped" : "Runs in the desktop app"}</span>
        </div>
        {mcp?.token && (
          <div className="kv">
            <span>Session token</span>
            <button className="btn" onClick={() => void navigator.clipboard.writeText(mcp.token!).then(() => notify("Token copied"))}>
              Copy token
            </button>
          </div>
        )}
      </div>
      <UpdateSettings />
    </>
  );
}
