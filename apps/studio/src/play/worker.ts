// The game runs here: project code never shares a realm with the app, the app's
// IPC or the network, and a script that loops forever only stalls this worker.

import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { GameSession, type GameDefinition } from "@motion-sdk/game";
import { playPoints, playTest, TUNING_FILE } from "./playtest";
import type { FromWorker, GameProject, ToWorker } from "./protocol";
import { sealScope } from "./sandbox";
import { loadScripts } from "./scripts";

const libraries = { "@motion-sdk/game": gameLibrary, "@motion-sdk/core/physics": physicsLibrary };

let physics: Promise<physicsLibrary.Physics> | null = null;
let session: GameSession | null = null;

/** Loads the engine, then takes the network away before any project code runs. */
function ready(): Promise<physicsLibrary.Physics> {
  physics ??= physicsLibrary.loadPhysics().then((loaded) => {
    sealScope(globalThis);
    return loaded;
  });
  return physics;
}

const post = (message: FromWorker, transfer: Transferable[] = []) =>
  (globalThis as unknown as Worker).postMessage(message, transfer);

function definitionOf(project: GameProject): GameDefinition {
  const definition = loadScripts(project.scripts, project.main, libraries) as GameDefinition | undefined;
  if (!definition?.create || !definition.actions || !definition.nodes) {
    throw new Error(`${project.main} must default export defineGame({ title, actions, nodes, create })`);
  }
  return definition;
}

async function handle(message: ToWorker): Promise<void> {
  switch (message.type) {
    case "load": {
      const engine = await ready();
      session?.dispose();
      session = null;
      const definition = definitionOf(message.project);
      session = new GameSession(definition, { physics: engine, options: message.options, control: message.control, seed: message.seed, touch: message.touch });
      post({
        type: "ready",
        info: {
          title: definition.title,
          actions: definition.actions,
          options: definition.options ?? {},
          nodes: [...definition.nodes],
        },
      });
      break;
    }
    case "frame": {
      if (!session) return;
      const started = performance.now();
      const out = session.advance(message.dt, message.input);
      const pose = out.pose.data.slice();
      post(
        {
          type: "frame",
          pose,
          camera: structuredClone(out.camera),
          hud: out.hud,
          events: out.events,
          inspect: out.inspect,
          input: out.input,
          time: out.time,
          ms: performance.now() - started,
        },
        [pose.buffer],
      );
      break;
    }
    case "control":
      if (session) session.control = message.control;
      break;
    case "options":
      session?.setOptions(message.options);
      break;
    case "restart":
      session?.restart();
      break;
    case "playtest": {
      const engine = await ready();
      const config = message.project.scripts.find((s) => s.name === TUNING_FILE)?.source;
      const total = message.points;
      let label = "Playing points";
      const o = {
        options: message.options,
        points: total,
        onPoint: (done: number) => post({ type: "progress", label, done, total }),
        onPhase: (phase: string) => post({ type: "progress", label: (label = phase), done: 0, total }),
      };
      const build = (source: string) =>
        definitionOf({
          ...message.project,
          scripts: message.project.scripts.map((s) => (s.name === TUNING_FILE ? { ...s, source } : s)),
        });
      const result =
        config === undefined
          ? { before: playPoints(definitionOf(message.project), engine, o), after: null, proposal: null }
          : playTest(build, config, engine, o);
      post({ type: "playtest", result });
      break;
    }
  }
}

let queue = Promise.resolve();

globalThis.addEventListener("message", (event) => {
  const message = (event as MessageEvent<ToWorker>).data;
  queue = queue.then(() => handle(message)).catch((error: unknown) => {
    if (message.type === "load" || message.type === "frame") session = null;
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  });
});
