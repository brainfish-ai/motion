import { useEffect, useRef, useState } from "react";
import { ROLES, type Role, type Routing } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { isDesktop, transport } from "../../transport";
import { Icon, Logo, type IconName } from "../Icon";
import { CustomEndpointPanel, PermissionsPanel, PresetsPanel, ProviderPanel } from "./Panels";
import { RoleRouting } from "./RoleRouting";

type Section = "roles" | "presets" | "custom" | "permissions" | `provider:${string}`;

export function ModelsModal() {
  const saved = useStudio((s) => s.routing);
  const keys = useStudio((s) => s.keys);
  const save = useStudio((s) => s.saveRouting);
  const set = useStudio((s) => s.set);
  const notify = useStudio((s) => s.notify);
  const [draft, setDraft] = useState<Routing>(() => structuredClone(saved));
  const [section, setSection] = useState<Section>(() => useStudio.getState().modelsSection);
  const [role, setRole] = useState<Role>("fast_coder");
  const sheet = useRef<HTMLDivElement>(null);
  const close = () => set({ modal: null });

  useEffect(() => sheet.current?.focus(), []);

  const used = new Set(
    ROLES.flatMap((r) => [draft.roles[r].provider, ...draft.roles[r].fallback.map((f) => f.provider)]),
  );

  const item = (id: Section, icon: IconName, label: string, dot?: { ready: boolean; title: string }) => (
    <button key={id} className={`nav-item${section === id ? " active" : ""}`} aria-current={section === id} onClick={() => setSection(id)}>
      <span className="left">
        <Icon name={icon} />
        {label}
      </span>
      {dot && <span className={dot.ready ? "dot-sage" : "dot-muted"} style={{ width: 5.5, height: 5.5 }} title={dot.title} />}
    </button>
  );

  return (
    <div className="scope scope-models">
      <div className="modal-backdrop" data-tauri-drag-region onPointerDown={(e) => e.target === e.currentTarget && close()}>
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Models & Providers" tabIndex={-1} ref={sheet}>
          <header className="sheet-head">
            <div className="sheet-title-group">
              <div className="brand-mark">
                <Logo />
              </div>
              <span className="sheet-title">Models &amp; Providers</span>
              <span className="keychain-pill">
                <Icon name="key" />
                Keys stored in OS Keychain · Never saved to project git repo
              </span>
            </div>
            <button className="sheet-close" aria-label="Close" onClick={close}>
              <Icon name="close" size="sm" />
            </button>
          </header>

          <div className="sheet-body">
            <nav className="s-nav">
              <div className="nav-group">
                <span className="nav-lbl">Routing</span>
                {item("roles", "sliders", "Role Routing")}
                {item("presets", "zap", "Presets & Budgets")}
              </div>
              <div className="nav-group providers">
                <span className="nav-lbl">Providers</span>
                {draft.providers.map((p) => {
                  const ready = isDesktop ? !p.needs_key || !!keys[p.id] : used.has(p.id);
                  const title = isDesktop ? (ready ? "Ready" : "No key stored") : ready ? "Used by routing" : "Not used";
                  return item(`provider:${p.id}`, p.icon === "cpu" ? "cpu" : "cloud", p.label, { ready, title });
                })}
                <button className={`nav-item nav-add${section === "custom" ? " active" : ""}`} onClick={() => setSection("custom")}>
                  <span className="left">
                    <Icon name="plus" />
                    Custom Endpoint
                  </span>
                </button>
              </div>
              <div className="nav-group">
                <span className="nav-lbl">Safety</span>
                {item("permissions", "shield", "Permissions & MCP")}
              </div>
              <div className="nav-footer">
                <strong style={{ color: "var(--ink-2)", fontWeight: 500 }}>Runtime:</strong> Rust <span className="mono">studio-agent</span>
                <br />
                Keys isolated outside WebView via <span className="mono">keyring</span>.
              </div>
            </nav>

            <div className="s-main">
              {section === "roles" && <RoleRouting routing={draft} active={role} onActive={setRole} onChange={setDraft} />}
              {section === "presets" && <PresetsPanel routing={draft} onChange={setDraft} />}
              {section === "custom" && (
                <CustomEndpointPanel routing={draft} onChange={setDraft} onAdded={(id) => setSection(`provider:${id}`)} />
              )}
              {section === "permissions" && <PermissionsPanel routing={draft} onChange={setDraft} />}
              {section.startsWith("provider:") && (
                <ProviderPanel key={section} id={section.slice("provider:".length)} routing={draft} onChange={setDraft} />
              )}
            </div>
          </div>

          <footer className="sheet-foot">
            <span className="mono" style={{ fontSize: 10 }}>
              project.motion.json stores role profile IDs only · 0 secrets exposed
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn" onClick={close}>
                Cancel
              </button>
              <button
                className="btn btn-brass"
                onClick={async () => {
                  if (!(await save(draft))) return;
                  close();
                  notify("Routing saved");
                  useStudio.setState({ keys: await transport.keyStatus() });
                }}
              >
                Save Routing
              </button>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
