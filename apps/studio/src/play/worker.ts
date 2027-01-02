// The game runs here: project code never shares a realm with the app, the app's
// IPC or the network, and a script that loops forever only stalls this worker.

import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { GameSession, playTest, replayFrames, TUNING_FILE, type GameDefinition } from "@motion-sdk/game";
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

const withConfig = (project: GameProject, source: string | undefined): GameProject =>
  source === undefined ? project : { ...project, scripts: project.scripts.map((s) => (s.name === TUNING_FILE ? { ...s, source } : s)) };

async function handle(message: ToWorker): Promise<void> {
  switch (message.type) {
    case "load": {
      const engine = await ready();
      session?.dispose();
      session = null;
      const definition = definitionOf(message.project);
      session = new GameSession(definition, {
        physics: engine,
        options: message.options,
        control: message.control,
        seed: message.seed,
        touch: message.touch,
        entities: message.project.entities,
        // Watching the agent should look like good play.
        skill: "expert",
      });
      post({
        type: "ready",
        info: {
          title: definition.title,
          actions: definition.actions,
          options: definition.options ?? {},
          nodes: [...session.pose.ids],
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
      let label = "Playing the game";
      const result = playTest(
        (config) => definitionOf(withConfig(message.project, config)),
        message.project.scripts.find((s) => s.name === TUNING_FILE)?.source,
        {
          physics: engine,
          entities: message.project.entities,
          options: message.options,
          onRun: (done, total) => post({ type: "progress", label, done, total }),
          onPhase: (phase) => post({ type: "progress", label: (label = phase), done: 0, total: 0 }),
        },
      );
      post({ type: "playtest", result });
      break;
    }
    case "replay": {
      const engine = await ready();
      const definition = definitionOf(message.project);
      const shots = message.shots.map((shot) =>
        replayFrames(
          definition,
          { physics: engine, entities: message.project.entities, options: message.options, skill: shot.skill, seed: shot.seed },
          shot.times,
        ),
      );
      post({ type: "replay", shots });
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
