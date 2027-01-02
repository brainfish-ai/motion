import { useEffect } from "react";
import { scheduleStartupCheck } from "./app/updater";
import { FilmWorkspace } from "./components/bot/FilmWorkspace";
import { CodeWorkspace } from "./components/code/CodeWorkspace";
import { ExportDialog, FourViewDialog } from "./components/dialogs/Dialogs";
import { Launcher } from "./components/launcher/Launcher";
import { ModelsModal } from "./components/models/ModelsModal";
import { TrailerWorkspace } from "./components/film/TrailerWorkspace";
import { PlayWorkspace } from "./components/play/PlayWorkspace";
import { PublishScreen } from "./components/publish/PublishScreen";
import { isGame } from "./play/scripts";
import { usePlaybackClock, togglePlayback } from "./components/Playback";
import { StudioWorkspace } from "./components/studio/StudioWorkspace";
import { Titlebar } from "./components/Titlebar";
import { UpdateBanner } from "./components/Updates";
import { useStudio, type Modal, type Mode, type Tool } from "./store/studio";
import { isDesktop, transport } from "./transport";

/** Controls that use Space themselves, so it must not also start playback. */
const INTERACTIVE =
  "button, a[href], input, textarea, select, summary, [role=button], [role=slider], [role=switch], [role=tab], [role=radio], [role=treeitem], [role=menuitem], [contenteditable=true]";

const TOOL_KEYS: Record<string, Tool> = { v: "select", g: "move", r: "rotate", s: "scale" };

function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = useStudio.getState();
      const mod = event.metaKey || event.ctrlKey;
      const target = event.target as HTMLElement;
      const typing = target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      const key = event.key.toLowerCase();

      if (state.screen !== "workspace" || state.modal) return;
      if (mod && event.key === "\\") {
        event.preventDefault();
        state.toggleEdit();
      } else if (mod && key === "j") {
        event.preventDefault();
        state.focusPrompt();
      } else if (mod && key === "z" && !typing) {
        event.preventDefault();
        void (event.shiftKey ? state.redo() : state.undo());
      } else if (state.mode === "play") {
        // The game owns the rest of the keyboard.
        return;
      } else if (!mod && event.key === " " && !target.closest?.(INTERACTIVE)) {
        event.preventDefault();
        togglePlayback();
      } else if (!mod && !typing && TOOL_KEYS[key]) {
        state.set({ tool: TOOL_KEYS[key] });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** `?project=<id>&mode=<mode>&modal=<name>` opens a sample directly, for the preview and for QA. */
function useDeepLink() {
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const project = query.get("project");
    if (!project) return;
    void useStudio
      .getState()
      .openSample(project, (query.get("mode") as Mode | null) ?? undefined)
      .then(() => useStudio.setState({ modal: query.get("modal") as Modal }));
  }, []);
}

function Toast() {
  const toast = useStudio((s) => s.toast);
  const set = useStudio((s) => s.set);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => set({ toast: null }), toast.tone === "error" ? 5000 : 2800);
    return () => clearTimeout(timer);
  }, [toast, set]);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.tone}`} role="status">
      <span className={toast.tone === "error" ? "dot-danger" : "dot-success"} />
      {toast.text}
    </div>
  );
}

function Workspace() {
  const mode = useStudio((s) => s.mode);
  const project = useStudio((s) => s.snapshot?.document.id);
  const game = useStudio((s) => !!s.snapshot && isGame(s.snapshot.document));
  return (
    <>
      <Titlebar />
      {mode === "play" && <PlayWorkspace key={project} />}
      {mode === "edit" && <StudioWorkspace key={project} />}
      {mode === "code" && <CodeWorkspace key={project} />}
      {mode === "film" && (game ? <TrailerWorkspace key={project} /> : <FilmWorkspace key={project} />)}
    </>
  );
}

export function App() {
  const screen = useStudio((s) => s.screen);
  const init = useStudio((s) => s.init);
  const modal = useStudio((s) => s.modal);
  useShortcuts();
  usePlaybackClock();
  useDeepLink();
  useEffect(() => scheduleStartupCheck(), []);

  useEffect(() => {
    void init();
    return transport.onSceneChanged((snapshot) => useStudio.setState({ snapshot }));
  }, [init]);

  return (
    <div className={`desktop-stage${isDesktop ? " native" : ""}`}>
      <div className="app-window">
        <div className="app-content" inert={modal !== null}>
          {screen === "workspace" ? <Workspace /> : <Launcher />}
        </div>
        {modal === "models" && <ModelsModal />}
        {modal === "export" && screen === "workspace" && <ExportDialog />}
        {modal === "publish" && screen === "workspace" && <PublishScreen />}
        {modal === "fourview" && screen === "workspace" && <FourViewDialog />}
        {modal === null && <UpdateBanner place={screen === "workspace" ? "workspace" : "launcher"} />}
        <Toast />
      </div>
    </div>
  );
}
