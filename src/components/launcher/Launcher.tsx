import { useCallback, useState, type KeyboardEvent } from "react";
import { PRESETS, applyPreset, chain, fastLabel, modelName } from "../../agent/routing";
import { PROJECT_IDS, loadSeed } from "../../engine/seeds";
import { TEMPLATE_LABELS, nameFrom, type Template } from "../../engine/templates";
import { lineCount } from "../../engine/script";
import { useStudio } from "../../store/studio";
import { isDesktop, transport } from "../../transport";
import { useModelStatus } from "../model-status";
import { Icon, Logo } from "../Icon";
import { Popover } from "../Popover";
import { McpStatus, WindowCorner } from "../Titlebar";

const RECENT = PROJECT_IDS.filter((id) => id !== "empty-studio").map((id) => loadSeed(id)!);
const DEFAULT_FOLDER = "~/Projects";

function ModelPair() {
  const routing = useStudio((s) => s.routing);
  const save = useStudio((s) => s.saveRouting);
  const set = useStudio((s) => s.set);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const model = useModelStatus();
  return (
    <Popover
      open={open}
      onClose={close}
      align="left"
      trigger={
        <button className="hc-pill" aria-label="Model pair" aria-expanded={open} title={model.title} onClick={() => setOpen(!open)}>
          <span className={model.connected ? "dot-sage" : "dot-muted"} style={{ width: 5, height: 5 }} />
          <span>
            {isDesktop && model.local ? (
              <>
                <strong>{model.name}</strong> · {model.hint}
              </>
            ) : (
              <>
                <strong>{modelName(model.target?.model ?? chain(routing, "planner")[0]?.model ?? "")}</strong> + {fastLabel(routing)}
              </>
            )}
          </span>
          <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
        </button>
      }
    >
      <div className="popover-title">Model pair</div>
      {PRESETS.map((preset) => (
        <button
          key={preset.id}
          className="menu-item"
          onClick={() => {
            close();
            void save(applyPreset(routing, preset));
          }}
        >
          <span>
            {preset.label}
            <span className="meta">
              {"  "}
              {modelName(preset.roles.planner!.model!)}
            </span>
          </span>
          {routing.active_preset === preset.id && <Icon name="check" />}
        </button>
      ))}
      <button
        className="menu-item"
        onClick={(event) => {
          // The menu unmounts, so leave focus on its trigger for the sheet to return to.
          event.currentTarget.closest(".popover-anchor")?.querySelector("button")?.focus();
          close();
          set({ modal: "models", modelsSection: "roles" });
        }}
      >
        Customize roles…
      </button>
    </Popover>
  );
}

function ProjectCard({ project }: { project: (typeof RECENT)[number] }) {
  const open = useStudio((s) => s.openSample);
  const doc = project.document;
  const lamp = doc.id === "architectural-desk-lamp";
  return (
    <button
      className="proj-card"
      style={lamp ? { borderColor: "rgba(201,168,106,0.28)" } : undefined}
      onClick={() => void open(doc.id)}
      aria-label={`Open ${doc.name}`}
    >
      <span className="proj-thumb">
        <img src={`/${doc.render_asset}`} alt="" style={lamp ? { objectPosition: "62% 50%" } : undefined} />
      </span>
      <span className="proj-body">
        <span className="proj-name-row">
          <span className="proj-name">{doc.name}</span>
          {lamp && <span className="dot-brass" style={{ width: 5, height: 5 }} />}
        </span>
        <span className="proj-slug">{doc.id}</span>
        <span className="proj-meta">
          <span className="proj-branch">
            <Icon name="branch" />
            {project.branch}
          </span>
          <span style={{ color: "var(--ink-4)" }}>·</span>
          <span>{doc.updated}</span>
          <span style={{ color: "var(--ink-4)" }}>·</span>
          <span>{lineCount(doc)} LOC</span>
        </span>
      </span>
    </button>
  );
}

export function Launcher() {
  const create = useStudio((s) => s.createProject);
  const openFolder = useStudio((s) => s.openFolder);
  const send = useStudio((s) => s.send);
  const set = useStudio((s) => s.set);
  const notify = useStudio((s) => s.notify);
  const [prompt, setPrompt] = useState("");
  const [template, setTemplate] = useState<Template>("product");
  const [folder, setFolder] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const submit = async () => {
    if (creating) return;
    setCreating(true);
    const text = prompt.trim();
    await create(template, text, nameFrom(text, template), folder);
    // A typed description becomes the first message of the new project's thread.
    if (text && useStudio.getState().screen === "workspace") await send(text);
    setCreating(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const pickFolder = async () => {
    if (!isDesktop) return notify("Preview projects stay in memory. The desktop app saves them to a folder.");
    try {
      setFolder((await transport.pickFolder()) ?? folder);
    } catch (error) {
      notify(String(error), "error");
    }
  };

  return (
    <div className="scope scope-launcher">
      <header className="launcher-bar" data-tauri-drag-region>
        <div className="lb-left" data-tauri-drag-region>
          <WindowCorner />
          <div className="wordmark">
            <div className="brand-mark">
              <Logo />
            </div>
            <span>Motion Studio</span>
            <span className="ver">v{__APP_VERSION__}</span>
          </div>
        </div>
        <div className="lb-right">
          <McpStatus launcher />
          <button className="btn" onClick={() => set({ modal: "models", modelsSection: "roles", popover: null })}>
            <Icon name="cpu" />
            Models
            <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
          </button>
          <button className="btn btn-icon" aria-label="Settings" title="Permissions and MCP" onClick={() => set({ modal: "models", modelsSection: "permissions", popover: null })}>
            <Icon name="settings" />
          </button>
        </div>
      </header>

      <main className="launcher-main">
        <section className="hero-zone">
          <div className="hero-text">
            <h1 className="hero-heading">What are we building today?</h1>
            <p className="hero-sub">Start with a prompt or template. Local-first, git-friendly, powered by Motion SDK.</p>
          </div>

          <div className="hero-composer">
            <textarea
              className="hc-input"
              aria-label="Describe your project"
              placeholder="Describe a 3D product, scene, or animation to start with Motion Bot…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <div className="hc-templates" role="radiogroup" aria-label="Template">
              {(Object.keys(TEMPLATE_LABELS) as Template[]).map((id) => (
                <button
                  key={id}
                  role="radio"
                  aria-checked={template === id}
                  className={`tpl-chip${template === id ? " active" : ""}`}
                  onClick={() => setTemplate(id)}
                >
                  {template === id && <span className="dot-brass" style={{ width: 4.5, height: 4.5 }} />}
                  {TEMPLATE_LABELS[id]}
                </button>
              ))}
            </div>
            <div className="hc-footer">
              <div className="hc-meta">
                <ModelPair />
                <button className="hc-pill" title="Folder for new projects" onClick={pickFolder}>
                  <Icon name="folder" style={{ color: "var(--ink-3)" }} />
                  <span className="folder-name">{folder ?? DEFAULT_FOLDER}</span>
                  <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
                </button>
              </div>
              <button className="create-btn" disabled={creating} onClick={submit}>
                Create Project
                <Icon name="arrowUp" />
              </button>
            </div>
          </div>
        </section>

        <section className="recent-zone">
          <div className="recent-head">
            <span className="recent-title">Recent Local Projects</span>
            <div className="recent-actions">
              <button style={{ display: "inline-flex", alignItems: "center", gap: 5 }} onClick={() => void openFolder()}>
                <Icon name="folder" />
                Open Folder…
              </button>
              <span style={{ color: "var(--ink-4)" }}>·</span>
              <span className="mono" style={{ fontSize: 10, color: "var(--ink-3)" }}>
                {RECENT.length} projects
              </span>
            </div>
          </div>
          <div className="proj-grid">
            {RECENT.map((project) => (
              <ProjectCard key={project.document.id} project={project} />
            ))}
          </div>
        </section>
      </main>

      <footer className="launcher-foot">
        <span>{isDesktop ? "Live 3D renderer · Keys in OS keychain" : "Browser preview · Live 3D renderer"}</span>
        <span>{folder ?? DEFAULT_FOLDER} · Local-first · 0 telemetry</span>
      </footer>
    </div>
  );
}
