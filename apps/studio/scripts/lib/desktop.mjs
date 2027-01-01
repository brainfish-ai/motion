// A stand-in for the desktop core: the page runs the real Tauri transport, and every
// IPC call is answered here by the TypeScript engine, with scripted model turns.
import { createServer } from "vite";
import { ROOT } from "./app.mjs";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8AARAwQCgEAKfQF+4NUuoUAAAAASUVORK5CYII=";

/** Installed in the page before the app, so it sees a desktop shell. */
function shell() {
  const callbacks = new Map();
  const listeners = [];
  let next = 1;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback(callback) {
      const id = next++;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    async invoke(command, args) {
      if (command === "plugin:event|listen") {
        const id = next++;
        listeners.push({ id, event: args.event, handler: args.handler });
        return id;
      }
      if (command === "plugin:event|unlisten") {
        const at = listeners.findIndex((l) => l.id === args.eventId);
        if (at >= 0) listeners.splice(at, 1);
        return null;
      }
      return window.__core(command, args ?? {});
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__emit = (event, payload) => {
    for (const l of listeners.filter((l) => l.event === event)) callbacks.get(l.handler)?.({ event, id: l.id, payload });
  };
}

/** A turn the test releases when it has looked at the running state. */
function gate() {
  let open;
  const promise = new Promise((resolve) => (open = resolve));
  return { promise, open: () => open() };
}

export async function desktopCore(page) {
  const vite = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: false }, appType: "custom", logLevel: "error" });
  const load = (path) => vite.ssrLoadModule(path);
  const { Studio } = await load("/src/engine/engine.ts");
  const { loadSeed } = await load("/src/engine/seeds.ts");
  const { defaultRouting } = await load("/src/agent/routing.ts");

  let studio = new Studio(loadSeed("empty-studio"));
  const core = {
    routing: defaultRouting(),
    keys: { anthropic: false, vercel_gateway: false, openrouter: false, google: false },
    gates: [],
    calls: [],
    films: [],
    cancelled: [],
    holdFilm: false,
    close: () => vite.close(),
  };

  const emit = (thread, turnId, event) =>
    page.evaluate(([payload]) => window.__emit("turn-event", payload), [{ thread, turn_id: turnId, ...event }]);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const turns = {
    async stream({ thread, turnId, prompt }) {
      const send = (event) => emit(thread, turnId, event);
      await send({ type: "step_start", step: 0, provider: "vercel_gateway", model: "anthropic/claude-opus-5.6" });
      // A stale turn's updates must be ignored.
      await emit(thread, "another-turn", { type: "text_delta", text: "STALE" });
      for (const part of ["The can should stand ", "on the floor, ", "lit from the left."]) {
        await send({ type: "thinking_delta", text: part });
        await pause(420);
      }
      const hold = gate();
      core.gates.push(hold);
      await hold.promise;
      await send({ type: "text_delta", text: "Adding a `can` " });
      await send({ type: "text_delta", text: "and checking it." });
      await send({ type: "tool_start", id: "call_1", name: "apply_scene_ops" });
      await send({ type: "tool_end", id: "call_1", name: "apply_scene_ops", ok: true, summary: "Applied 1 edits." });
      const shot = { frame: 72, view: "hero", width: 960, height: 540, thumbnail: PIXEL };
      await send({ type: "tool_start", id: "call_2", name: "render_preview" });
      await send({ type: "tool_end", id: "call_2", name: "render_preview", ok: true, summary: "Rendered.", preview: shot });
      const last = gate();
      core.gates.push(last);
      await last.promise;
      studio.runTurn({
        thread,
        prompt,
        reply: "Added a can and checked the preview.",
        commands: [{ type: "AddObject", id: "can", geometry: { type: "cylinder", radius: 0.1, height: 0.4 } }],
        provider: "vercel_gateway/anthropic/claude-opus-5.6",
        verify_source: "scene rule check · local",
        thinking: { text: "The can should stand on the floor, lit from the left.", ms: 3200 },
        previews: [shot],
      });
      return { status: "applied", snapshot: studio.snapshot() };
    },
    async nomodel() {
      return {
        status: "needs_local",
        snapshot: studio.snapshot(),
        blocked: "no_model",
        reason: "Connect Vercel AI Gateway: it is the active provider and no API key is stored for it. Add one in Models & Providers.",
      };
    },
    async boom() {
      await pause(150);
      throw new Error("the desktop core stopped answering");
    },
  };

  await page.exposeFunction("__core", async (command, args) => {
    core.calls.push(command);
    switch (command) {
      case "get_routing":
        return core.routing;
      case "save_routing":
        core.routing = args.routing;
        return null;
      case "key_status":
        return core.keys;
      case "open_sample":
        studio = new Studio(loadSeed(args.id));
        return studio.snapshot();
      case "get_snapshot":
        return studio.snapshot();
      case "create_thread": {
        const id = studio.createThread(args.title);
        return { id, snapshot: studio.snapshot() };
      }
      case "propose_turn": {
        const script = /help/.test(args.prompt) ? "nomodel" : /boom/.test(args.prompt) ? "boom" : "stream";
        return turns[script](args);
      }
      case "apply_turn":
        studio.runTurn(args.request);
        return studio.snapshot();
      case "cancel_turn":
      case "steer_turn":
        return false;
      case "render_film_frame": {
        const { job, settings } = args.request;
        core.films.push(args.request);
        const half = { job, done: Math.ceil(settings.samples / 2), total: settings.samples };
        await page.evaluate(([payload]) => window.__emit("film-progress", payload), [half]);
        if (core.holdFilm) {
          const hold = gate();
          core.gates.push(hold);
          await hold.promise;
        }
        return { image: PIXEL, device: "CPU", denoiser: "atrous" };
      }
      case "cancel_film_render":
        core.cancelled.push(args.job);
        return null;
      case "export_still":
        return "Saved frame.png";
      case "list_assets":
        return [];
      case "mcp_info":
        return { running: false, url: "http://127.0.0.1:7420/mcp", token: null };
      default:
        return null;
    }
  });
  await page.addInitScript(shell);
  return core;
}
