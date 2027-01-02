import { create } from "zustand";
import { chain, connectionKey, defaultRouting, type Role, type Routing } from "../agent/routing";
import { applyEvents, frameBatcher, liveTurn, type LiveTurn, type TimedEvent } from "../agent/stream";
import { GAME_TEMPLATES, type Template } from "../engine/templates";
import type { Command, SceneObject, Snapshot } from "../engine/types";
import { transport } from "../transport";
import { isGame } from "../play/scripts";
import { usesLiveViewport } from "../viewport3d/compile";
import { loadRecents, remember, type RecentGame } from "./recents";

export type Mode = "play" | "edit" | "code" | "film";
export type EditTab = "properties" | "agent";
export type Tool = "select" | "move" | "rotate" | "scale";
export type Modal = "models" | "export" | "fourview" | "publish" | null;
export type Popover = "mcp" | "thread" | "history" | "branch" | null;
export type InspectorTab = "object" | "material" | "light" | "render";

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
}

interface State {
  screen: "launcher" | "workspace";
  mode: Mode;
  snapshot: Snapshot | null;
  routing: Routing;
  keys: Record<string, boolean>;
  /** Endpoints that have answered this session, by `connectionKey`. */
  connected: Record<string, boolean>;
  thread: string;
  tool: Tool;
  frame: number;
  playing: boolean;
  loop: boolean;
  busy: boolean;
  /** The thread of the running turn, which may not be the one on screen. */
  busyThread: string;
  /** What the running turn has shown so far. */
  live: LiveTurn | null;
  modal: Modal;
  modelsSection: "roles" | "permissions" | `provider:${string}`;
  /** The role to show when Models opens, when a turn points at one. */
  modelsRole: Role | null;
  popover: Popover;
  toast: Toast | null;
  inspectorTab: InspectorTab;
  activeScript: string;
  editTab: EditTab;
  promptFocus: number;
  expandedTurn: string | null;
  recents: RecentGame[];

  init(): Promise<void>;
  openSample(id: string, mode?: Mode): Promise<void>;
  openFolder(): Promise<void>;
  createProject(template: Template, prompt: string, name: string, folder: string | null): Promise<void>;
  openRecent(game: RecentGame): Promise<void>;
  goHome(): void;
  /** Resolves to why the command was rejected, or `null` when it applied. */
  dispatch(command: Command, coalesce?: string): Promise<string | null>;
  select(object: string | null): Promise<string | null>;
  undo(): Promise<string | null>;
  redo(): Promise<string | null>;
  /** Sends a new turn, or while one runs, steers it. `false` keeps the text for later. */
  send(prompt: string): Promise<boolean>;
  stop(): Promise<void>;
  newThread(): Promise<void>;
  setMode(mode: Mode): void;
  /** Between editing the scene and what the project opens in. */
  toggleEdit(): void;
  focusPrompt(): void;
  setFrame(frame: number): void;
  notify(text: string, tone?: Toast["tone"]): void;
  saveRouting(routing: Routing): Promise<boolean>;
  set(patch: Partial<State>): void;
}

let toastId = 0;
/** The turn whose updates and result are still wanted. */
let activeRun = 0;
let runs = 0;

/** A game opens ready to play; any other project opens on its picture and the chat. */
export const defaultMode = (doc: Snapshot["document"]): Mode => (isGame(doc) ? "play" : "film");

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Sample pictures were made at frame 36; a live scene starts at the beginning. */
const startFrame = (snapshot: Snapshot) =>
  usesLiveViewport(snapshot.document) ? 0 : Math.min(36, snapshot.document.timeline.frames);

/** Keeps the thread and script tab valid for whichever project is now open. */
function opened(snapshot: Snapshot) {
  return {
    snapshot,
    screen: "workspace" as const,
    thread: snapshot.threads[0]?.id ?? "",
    activeScript: snapshot.document.main_script,
    frame: startFrame(snapshot),
    playing: false,
    modal: null,
    popover: null,
    expandedTurn: null,
    // A game is edited through its components, a picture through its materials.
    inspectorTab: isGame(snapshot.document) ? ("object" as const) : ("material" as const),
    tool: "move" as const,
  };
}

/** Which providers the finished turn showed to be reachable, or not. */
function connections(state: State, snapshot: Snapshot, thread: string): Pick<State, "connected"> {
  const { routing, connected } = state;
  const turn = snapshot.turns.filter((t) => t.thread === thread).at(-1);
  if (turn?.no_model) {
    const tried = new Set([...chain(routing, "planner"), ...chain(routing, "fast_coder")].map((t) => connectionKey(routing, t.provider)));
    return { connected: Object.fromEntries(Object.entries(connected).filter(([key]) => !tried.has(key))) };
  }
  const answered = turn?.provider?.split("/")[0];
  return routing.providers.some((p) => p.id === answered)
    ? { connected: { ...connected, [connectionKey(routing, answered!)]: true } }
    : { connected };
}

export const useStudio = create<State>((set, get) => {
  /** Runs a transport call and shows its error instead of throwing. */
  const guard = async (action: () => Promise<Snapshot | null>) => {
    try {
      const snapshot = await action();
      if (snapshot) set({ snapshot });
      // A refusal no longer describes the scene once a later action has gone through.
      if (get().toast?.tone === "error") set({ toast: null });
      return null;
    } catch (error) {
      get().notify(message(error), "error");
      return message(error);
    }
  };

  const open = async (action: () => Promise<Snapshot | null>, kind: RecentGame["kind"], mode?: Mode, starter?: Template) => {
    try {
      const snapshot = await action();
      // A turn still running belongs to the project being left, so its result is dropped.
      if (snapshot) {
        await get().stop();
        activeRun = 0;
        set({ ...opened(snapshot), mode: mode ?? defaultMode(snapshot.document), busy: false, live: null });
        const { id, name } = snapshot.document;
        if (isGame(snapshot.document)) {
          const from = GAME_TEMPLATES.find((t) => t === (starter ?? id)) ?? null;
          set({ recents: remember(get().recents, { id, name, kind, starter: from, openedAt: Date.now() }) });
        }
      }
    } catch (error) {
      get().notify(message(error), "error");
    }
  };

  return {
    screen: "launcher",
    mode: "film",
    snapshot: null,
    routing: defaultRouting(),
    keys: {},
    connected: {},
    thread: "",
    tool: "move",
    frame: 36,
    playing: false,
    loop: true,
    busy: false,
    busyThread: "",
    live: null,
    modal: null,
    modelsSection: "roles",
    modelsRole: null,
    popover: null,
    toast: null,
    inspectorTab: "material",
    activeScript: "",
    editTab: "properties",
    promptFocus: 0,
    expandedTurn: null,
    recents: loadRecents(),

    async init() {
      try {
        set({ routing: await transport.getRouting(), keys: await transport.keyStatus() });
      } catch (error) {
        get().notify(message(error), "error");
      }
    },
    openSample: (id, mode) => open(() => transport.openSample(id), "sample", mode),
    openFolder: () => open(() => transport.openFolder(), "folder"),
    createProject: (template, prompt, name, folder) =>
      open(() => transport.createProject(template, prompt, name, folder), "created", undefined, template),
    async openRecent(game) {
      const starter = game.starter ?? undefined;
      if (game.kind === "sample") return get().openSample(game.id);
      // The desktop core has no way to open a folder by path yet, so its games are picked again.
      if (game.kind === "folder" || !transport.reopen) {
        get().notify(`Choose the folder that holds ${game.name}`);
        return get().openFolder();
      }
      let fresh = false;
      await open(
        async () => {
          const saved = await transport.reopen!(game.id);
          if (saved || !starter) return saved;
          fresh = true;
          return transport.createProject(starter, "", game.name, null);
        },
        "created",
        undefined,
        starter,
      );
      if (fresh) get().notify("No saved copy in this browser, so it starts from the starter again");
    },
    goHome: () => set({ screen: "launcher", playing: false, modal: null, popover: null }),
    dispatch: (command, coalesce) => guard(() => transport.dispatch(command, coalesce)),
    select: (object) => guard(() => transport.dispatch({ type: "SelectNode", object })),
    undo: () => guard(() => transport.undo()),
    redo: () => guard(() => transport.redo()),
    async send(prompt) {
      const text = prompt.trim();
      if (!text) return false;
      if (get().busy) {
        try {
          const taken = await transport.steerTurn(get().busyThread, text);
          get().notify(taken ? "Added to the running turn" : "The turn is finishing. Send this again in a moment.");
          return taken;
        } catch (error) {
          get().notify(message(error), "error");
          return false;
        }
      }
      const { thread, snapshot } = get();
      const run = (activeRun = ++runs);
      const live = liveTurn(run, thread, snapshot?.document.id ?? "", text);
      set({ busy: true, busyThread: thread, popover: null, live });
      const batch = frameBatcher<TimedEvent>((events) => {
        const now = get().live;
        if (now?.run === run) set({ live: applyEvents(now, events) });
      });
      try {
        const next = await transport.botTurn(thread, text, (event) => batch.push({ event, at: performance.now() }));
        if (activeRun === run) {
          // The finished turn and the cleared row are one update, so they never show together.
          set({ snapshot: next, busy: false, live: null, ...connections(get(), next, thread) });
          if (get().toast?.tone === "error") set({ toast: null });
        }
      } catch (error) {
        if (activeRun === run) get().notify(message(error), "error");
      } finally {
        batch.stop();
        if (activeRun === run) set({ busy: false, live: null });
      }
      try {
        set({ keys: await transport.keyStatus() });
      } catch {
        // The pill keeps what it last knew; the next turn reports a missing key anyway.
      }
      return true;
    },
    async stop() {
      if (!get().busy) return;
      try {
        await transport.cancelTurn(get().busyThread);
      } catch (error) {
        get().notify(message(error), "error");
      }
    },
    async newThread() {
      try {
        const count = get().snapshot?.threads.length ?? 0;
        const { id, snapshot } = await transport.createThread(`New thread ${count + 1}`);
        set({ snapshot, thread: id, popover: null });
      } catch (error) {
        get().notify(message(error), "error");
      }
    },
    setMode: (mode) => set({ mode, popover: null }),
    toggleEdit() {
      const { mode, snapshot } = get();
      get().setMode(mode !== "edit" ? "edit" : snapshot ? defaultMode(snapshot.document) : "film");
    },
    focusPrompt: () => set((s) => ({ promptFocus: s.promptFocus + 1 })),
    setFrame(frame) {
      const frames = get().snapshot?.document.timeline.frames ?? 1;
      set({ frame: Math.max(0, Math.min(frames, Math.round(frame))) });
    },
    notify: (text, tone = "info") => set({ toast: { id: ++toastId, text, tone } }),
    async saveRouting(routing) {
      try {
        await transport.saveRouting(routing);
        set({ routing: structuredClone(routing) });
        return true;
      } catch (error) {
        get().notify(message(error), "error");
        return false;
      }
    },
    set: (patch) => set(patch),
  };
});

export function useSnapshot(): Snapshot {
  return useStudio((s) => s.snapshot)!;
}

export function selectedObject(snapshot: Snapshot): SceneObject | undefined {
  return snapshot.document.objects.find((o) => o.id === snapshot.selection);
}
