import { useState, type KeyboardEvent } from "react";
import { TEMPLATE_LABELS, nameFrom } from "../../engine/templates";
import { useStudio } from "../../store/studio";
import { isDesktop, transport } from "../../transport";
import { useModelStatus } from "../model-status";
import { Icon, Logo } from "../Icon";
import { McpStatus, WindowCorner } from "../Titlebar";
import { ModelPair } from "./ModelPair";
import { RecentGames } from "./RecentGames";
import { SceneShelf, type SceneTemplate } from "./SceneShelf";
import { Starters } from "./Starters";
import { gameName, starterFor, type Starter } from "./starters";

const DEFAULT_FOLDER = "~/Projects";

export function Launcher() {
  const create = useStudio((s) => s.createProject);
  const send = useStudio((s) => s.send);
  const set = useStudio((s) => s.set);
  const notify = useStudio((s) => s.notify);
  const recents = useStudio((s) => s.recents);
  const model = useModelStatus();
  const [prompt, setPrompt] = useState("");
  const [folder, setFolder] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const text = prompt.trim();
  const match = starterFor(text);

  const start = async (template: Starter["id"] | SceneTemplate, name: string) => {
    if (creating) return;
    setCreating(true);
    await create(template, text, name, folder);
    // A typed description becomes the first message of the new project's thread.
    if (text && useStudio.getState().screen === "workspace") await send(text);
    setCreating(false);
  };

  const startGame = (starter: Starter["id"]) => {
    const taken = recents.filter((g) => g.kind === "created").map((g) => g.name);
    void start(starter, gameName(text, starter, taken));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      startGame(match);
    }
  };

  const pickFolder = async () => {
    if (!isDesktop) return notify("Preview projects stay in the browser. The desktop app saves them to a folder.");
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
          </button>
          <button
            className="btn btn-icon"
            aria-label="Settings"
            title="Permissions, MCP and updates"
            onClick={() => set({ modal: "models", modelsSection: "permissions", popover: null })}
          >
            <Icon name="settings" />
          </button>
        </div>
      </header>

      <main className="launcher-main">
        <div className="ng-column">
          <section className="ng-hero">
            <h1 className="hero-heading">What game are we making?</h1>
            <p className="hero-sub">Start from a game you can already play, then change it with the agent.</p>
            <div className="hero-composer">
              <textarea
                className="hc-input"
                aria-label="Describe a game"
                placeholder="Describe a game"
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={onKeyDown}
              />
              <div className="hc-footer">
                <div className="hc-meta">
                  <ModelPair />
                  <button className="hc-pill" title="Folder for new projects" onClick={pickFolder}>
                    <Icon name="folder" />
                    <span className="folder-name">{folder ?? DEFAULT_FOLDER}</span>
                  </button>
                </div>
                <button className="create-btn" disabled={creating} onClick={() => startGame(match)}>
                  Create
                  <Icon name="arrowUp" />
                </button>
              </div>
            </div>
            <p className="ng-note" aria-live="polite">
              Starts from the <strong>{TEMPLATE_LABELS[match]}</strong> starter, then you and the agent change it.
              {text &&
                model.local &&
                (isDesktop
                  ? " Connect a model for the agent to work from your description."
                  : " This preview has no model: simple edits only.")}
            </p>
          </section>

          <Starters match={text ? match : null} disabled={creating} onStart={startGame} />
          <RecentGames />
          <SceneShelf disabled={creating} onStart={(template) => void start(template, nameFrom(text, template))} />
        </div>
      </main>

      <footer className="launcher-foot">
        <span>{isDesktop ? "Live 3D renderer · Keys in OS keychain" : "Browser preview · Live 3D renderer"}</span>
        <span>Local-first · 0 telemetry</span>
      </footer>
    </div>
  );
}
