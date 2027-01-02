import { useCallback, useEffect, useState } from "react";
import { isGame } from "../play/scripts";
import { useStudio, type Mode } from "../store/studio";
import { isDesktop, transport } from "../transport";
import type { McpInfo } from "../transport/types";
import { Icon, Logo, type IconName } from "./Icon";
import { Popover } from "./Popover";

export const modKey = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

const isMac = modKey === "⌘";

/**
 * The top-left corner of the window. The desktop app uses the platform's own frame: macOS
 * overlays its controls on this bar, so room is left for them; Windows and Linux draw theirs
 * above it. Only the browser preview on a Mac draws a picture of them.
 */
export function WindowCorner() {
  if (!isMac) return null;
  return (
    <>
      {isDesktop ? (
        <div className="traffic-space" data-tauri-drag-region />
      ) : (
        <div className="traffic-lights" aria-hidden="true">
          <span className="tl close" />
          <span className="tl min" />
          <span className="tl max" />
        </div>
      )}
      <div className="tb-divider" />
    </>
  );
}

const MODES: { id: Mode; label: string; icon: IconName }[] = [
  { id: "play", label: "Play", icon: "play" },
  { id: "edit", label: "Edit", icon: "cube" },
  { id: "code", label: "Code", icon: "code" },
  { id: "film", label: "Film", icon: "film" },
];

function ModeSwitch() {
  const mode = useStudio((s) => s.mode);
  const setMode = useStudio((s) => s.setMode);
  const toggle = useStudio((s) => s.toggleEdit);
  return (
    <div className="mode-switch-wrap">
      <nav className="mode-switch" aria-label="Workspace mode">
        {MODES.map((m) => (
          <button
            key={m.id}
            className={`mode-btn${mode === m.id ? " active" : ""}`}
            aria-pressed={mode === m.id}
            onClick={() => setMode(m.id)}
          >
            <Icon name={m.icon} />
            {m.label}
          </button>
        ))}
      </nav>
      <button className="kbd-hint" title={`Switch to Edit and back (${modKey}\\)`} onClick={toggle}>
        {modKey === "⌘" ? "⌘\\" : "Ctrl \\"}
      </button>
    </div>
  );
}

export function McpStatus({ launcher }: { launcher?: boolean }) {
  const open = useStudio((s) => s.popover === "mcp");
  const set = useStudio((s) => s.set);
  const notify = useStudio((s) => s.notify);
  const [info, setInfo] = useState<McpInfo | null>(null);
  const close = useCallback(() => set({ popover: null }), [set]);

  const httpEnabled = useStudio((s) => s.routing.permissions.mcp_http);
  useEffect(() => {
    transport.mcpInfo().then(setInfo, (e) => notify(String(e), "error"));
  }, [open, httpEnabled, notify]);

  const toggle = () => {
    transport.setMcpEnabled(!info?.running).then(setInfo, (e) => notify(String(e.message ?? e), "error"));
  };

  return (
    <Popover
      open={open}
      onClose={close}
      trigger={
        <button className="status-pill" onClick={() => set({ popover: open ? null : "mcp" })}>
          <span className={info?.running ? "dot-success" : "dot-muted"} />
          MCP :7420{launcher && info?.running ? " Ready" : ""}
        </button>
      }
    >
      <div className="popover-title">Model Context Protocol</div>
      <div className="kv">
        <span>Status</span>
        <b>{info?.running ? "listening" : "not running"}</b>
      </div>
      <div className="kv">
        <span>Bind</span>
        <b>127.0.0.1 only</b>
      </div>
      <div className="kv">
        <span>URL</span>
        <b>{info?.url ?? "…"}</b>
      </div>
      {info?.token && (
        <div className="kv">
          <span>Session token</span>
          <button className="kv-copy" onClick={() => navigator.clipboard.writeText(info.token!).then(() => notify("Token copied"))}>
            <b>{info.token.slice(0, 6)}… copy</b>
          </button>
        </div>
      )}
      <div className="popover-note">
        {transport.kind === "preview"
          ? "This is the browser preview, so no server is running. The desktop app serves it with a new bearer token each session."
          : "Clients send the session token as a bearer token. Other origins are rejected."}
      </div>
      {transport.kind === "tauri" && (
        <button className="menu-item" onClick={toggle}>
          {info?.running ? "Stop server" : "Start server"}
        </button>
      )}
    </Popover>
  );
}

export function Titlebar() {
  const snapshot = useStudio((s) => s.snapshot)!;
  const popover = useStudio((s) => s.popover);
  const set = useStudio((s) => s.set);
  const goHome = useStudio((s) => s.goHome);
  const dispatch = useStudio((s) => s.dispatch);
  const close = useCallback(() => set({ popover: null }), [set]);
  const game = isGame(snapshot.document);

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="tb-left" data-tauri-drag-region>
        <WindowCorner />
        <button className="brand-mark" title="All projects" aria-label="All projects" onClick={goHome}>
          <Logo />
        </button>
          <div className="project-crumb">
            <span className="proj" title={snapshot.document.id}>
              {snapshot.document.id}
            </span>
            <span className="slash">/</span>
            <Popover
              open={popover === "branch"}
              onClose={close}
              align="left"
              trigger={
                <button className="branch" onClick={() => set({ popover: popover === "branch" ? null : "branch" })}>
                  <span className="branch-dot" />
                  {snapshot.branch}
                </button>
              }
            >
              <div className="popover-title">Scene branches</div>
              {snapshot.branches.map((name) => (
                <button
                  key={name}
                  className="menu-item"
                  onClick={() => {
                    close();
                    void dispatch({ type: "SwitchBranch", name });
                  }}
                >
                  {name}
                  {name === snapshot.branch && <Icon name="check" />}
                </button>
              ))}
            </Popover>
          </div>
      </div>

      <ModeSwitch />

      <div className="tb-right">
        <button
          className="btn models-btn"
          title="Models and providers"
          aria-label="Models"
          onClick={() => set({ modal: "models", modelsSection: "roles", popover: null })}
        >
          <Icon name="cpu" />
          <span className="models-label">Models</span>
        </button>
        <McpStatus />
        <button className="btn" onClick={() => set({ modal: "export", popover: null })}>
          <Icon name="download" />
          Export
        </button>
        {game && (
          <button className="btn btn-primary" onClick={() => set({ modal: "publish", popover: null })}>
            Publish
          </button>
        )}
      </div>
    </header>
  );
}
