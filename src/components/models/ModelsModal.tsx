import { useEffect, useRef, useState, type ReactNode } from "react";
import { chain, connectionKey, ROLES, type Role, type Routing } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { isDesktop, transport } from "../../transport";
import { Icon, Logo } from "../Icon";
import { useModalLayer } from "../useModalLayer";
import { CustomEndpointPanel, PermissionsPanel, PresetsPanel, ProviderPanel } from "./Panels";
import { ProviderLogo } from "./ProviderLogo";
import { RoleRouting } from "./RoleRouting";

type Section = "roles" | "presets" | "custom" | "permissions" | `provider:${string}`;

export function ModelsModal() {
  const saved = useStudio((s) => s.routing);
  const keys = useStudio((s) => s.keys);
  const connected = useStudio((s) => s.connected);
  const save = useStudio((s) => s.saveRouting);
  const set = useStudio((s) => s.set);
  const notify = useStudio((s) => s.notify);
  const [draft, setDraft] = useState<Routing>(() => structuredClone(saved));
  const [section, setSection] = useState<Section>(() => useStudio.getState().modelsSection);
  const [role, setRole] = useState<Role>(() => useStudio.getState().modelsRole ?? "fast_coder");
  useEffect(() => () => useStudio.setState({ modelsRole: null }), []);
  const sheet = useRef<HTMLDivElement>(null);
  const close = () => set({ modal: null });
  const [confirming, setConfirming] = useState(false);
  // Escape and the backdrop are easy to hit by accident, so they ask before dropping edits.
  const dismiss = () => {
    if (confirming) setConfirming(false);
    else if (JSON.stringify(draft) !== JSON.stringify(saved)) setConfirming(true);
    else close();
  };
  useModalLayer(sheet, dismiss);

  useEffect(() => {
    if (!confirming && !sheet.current?.contains(document.activeElement)) sheet.current?.focus();
  }, [confirming]);

  const used = new Set(ROLES.flatMap((r) => chain(draft, r).map((t) => t.provider)));

  const item = (id: Section, icon: ReactNode, label: string, dot?: { tone: "success" | "warning" | "muted"; title: string }) => (
    <button key={id} className={`nav-item${section === id ? " active" : ""}`} aria-current={section === id} onClick={() => setSection(id)}>
      <span className="left">
        {icon}
        {label}
      </span>
      {dot && <span className={`dot-${dot.tone}`} style={{ width: 5.5, height: 5.5 }} title={dot.title} />}
    </button>
  );

  return (
    <div className="scope scope-models">
      <div className="modal-backdrop" data-tauri-drag-region onPointerDown={(e) => e.target === e.currentTarget && dismiss()}>
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Models & Providers" tabIndex={-1} ref={sheet}>
          <header className="sheet-head" inert={confirming}>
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
            <button className="sheet-close" aria-label="Close" onClick={dismiss}>
              <Icon name="close" size="sm" />
            </button>
          </header>

          <div className="sheet-body" inert={confirming}>
            <nav className="s-nav">
              <div className="nav-group">
                <span className="nav-lbl">Routing</span>
                {item("roles", <Icon name="sliders" />, "Role Routing")}
                {item("presets", <Icon name="zap" />, "Presets & Budgets")}
              </div>
              <div className="nav-group providers">
                <span className="nav-lbl">Providers</span>
                {draft.providers.map((p) => {
                  const dot = connected[connectionKey(draft, p.id)]
                    ? { tone: "success" as const, title: "Connected" }
                    : used.has(p.id)
                      ? { tone: "warning" as const, title: "Used by routing, not connected" }
                      : isDesktop && keys[p.id]
                        ? { tone: "muted" as const, title: "Key stored, not tested" }
                        : { tone: "muted" as const, title: "Not used" };
                  return item(`provider:${p.id}`, <ProviderLogo provider={p} />, p.label, dot);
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
                {item("permissions", <Icon name="shield" />, "Permissions & MCP")}
              </div>
              <div className="nav-footer">
                <strong style={{ color: "var(--ink-2)", fontWeight: 500 }}>Runtime:</strong> Rust <span className="mono">studio-agent</span>
                <br />
                Keys isolated outside WebView via <span className="mono">keyring</span>.
              </div>
            </nav>

            <div className="s-main">
              {section === "roles" && (
                <RoleRouting
                  routing={draft}
                  active={role}
                  onActive={setRole}
                  onChange={setDraft}
                  onOpenProvider={(id) => setSection(`provider:${id}`)}
                />
              )}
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

          <footer className="sheet-foot" inert={confirming}>
            <span className="mono" style={{ fontSize: "var(--text-xs)" }}>
              project.motion.json stores role profile IDs only · 0 secrets exposed
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn" onClick={dismiss}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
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
          {confirming && (
            <div className="discard-scrim">
              <div className="discard-box" role="alertdialog" aria-label="Discard unsaved routing changes?">
                <strong>Discard unsaved routing changes?</strong>
                <p>Your edits in this sheet have not been saved.</p>
                <div className="discard-actions">
                  <button className="btn btn-primary" autoFocus onClick={() => setConfirming(false)}>
                    Keep editing
                  </button>
                  <button className="btn btn-danger" onClick={close}>
                    Discard changes
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
