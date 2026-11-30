import { createPlayer, type Player } from "@motion-sdk/core";
import viral from "../../../examples/viral-x-loop.json";
import slide from "../../../examples/slide-hero.json";
import interactive from "../../../examples/interactive-state-machine.json";
import { toPatches } from "./stream";

const EXAMPLES: Record<string, object> = {
  "viral-x-loop": viral,
  "slide-hero": slide,
  "interactive-state-machine": interactive,
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
let current = params.get("example") ?? "viral-x-loop";
if (!(current in EXAMPLES)) current = "viral-x-loop";

/** Exposed for the Playwright smoke test. */
declare global {
  interface Window {
    motion: { player?: Player; frames: number; streamed: number; streaming: boolean; error?: string };
  }
}
window.motion = { frames: 0, streamed: 0, streaming: false };

function showError(msg: string) {
  const el = $("error");
  el.hidden = !msg;
  el.textContent = msg;
}

async function main() {
  const backend = (params.get("backend") ?? "auto") as "auto" | "webgpu" | "webgl2";
  let player: Player;
  try {
    player = await createPlayer($("view"), EXAMPLES[current], {
      backend,
      // Streams arbitrary agent output, which may use prefabs mid-stream.
      authoring: true,
      onError: (msg) => {
        showError(msg);
        try {
          $("status").textContent = window.motion.player?.adapter() ?? "";
        } catch {
          // The engine is gone (recovery failed); keep the error visible.
        }
      },
    });
  } catch (e) {
    $("status").textContent = `Could not start: ${e}`;
    window.motion.error = String(e);
    throw e;
  }
  window.motion.player = player;
  $("status").textContent = player.adapter();

  const examples = $("examples");
  for (const name of Object.keys(EXAMPLES)) {
    const b = document.createElement("button");
    b.textContent = name.replace(/-/g, " ");
    b.dataset.example = name;
    b.onclick = () => select(name);
    examples.append(b);
  }
  const markActive = () => {
    for (const b of examples.querySelectorAll("button")) b.classList.toggle("active", b.dataset.example === current);
    $("machines-section").hidden = current !== "interactive-state-machine";
  };
  let streamTimer = 0;
  const stopStream = () => {
    clearInterval(streamTimer);
    window.motion.streaming = false;
  };
  const select = (name: string) => {
    stopStream();
    current = name;
    player.load(EXAMPLES[name]);
    showError("");
    $("patch").textContent = "-";
    history.replaceState(null, "", `?example=${name}${backend !== "auto" ? `&backend=${backend}` : ""}`);
    markActive();
  };
  markActive();

  const stream = (interval: number) => {
    stopStream();
    const { skeleton, patches } = toPatches(EXAMPLES[current] as Record<string, unknown>);
    player.load(skeleton);
    showError("");
    window.motion.streamed = 0;
    window.motion.streaming = true;
    let i = 0;
    const step = () => {
      if (i >= patches.length) {
        stopStream();
        $("patch").textContent += "\n✓ done";
        return;
      }
      const p = patches[i++];
      player.patch(p);
      window.motion.streamed = i;
      const text = JSON.stringify(p);
      $("patch").textContent = `${i}/${patches.length}  ${text.length > 220 ? `${text.slice(0, 220)}…` : text}`;
    };
    step();
    streamTimer = window.setInterval(step, interval);
  };
  $("stream").onclick = () => stream(Number(params.get("interval") ?? 350));
  $("stream-fast").onclick = () => stream(16);

  const play = $("play");
  const scrub = $<HTMLInputElement>("scrub");
  play.onclick = () => {
    if (player.playing) player.pause();
    else player.play();
    play.textContent = player.playing ? "Pause" : "Play";
  };
  scrub.oninput = () => {
    player.pause();
    play.textContent = "Play";
    player.seek(Number(scrub.value));
  };

  const hud = $("hud");
  const machines = $("machines");
  const row = (k: string, v: string) => `<dt>${k}</dt><dd>${v}</dd>`;
  const render = () => {
    requestAnimationFrame(render);
    window.motion.frames++;
    const s = player.stats;
    if (window.motion.frames % 10 === 0) {
      hud.innerHTML =
        row("FPS", s.fps.toFixed(0)) +
        row("frame", `${s.frameMs.toFixed(2)} ms`) +
        row("wasm (CPU)", `${s.cpuMs.toFixed(2)} ms`) +
        row("draw calls", String(s.drawCalls)) +
        row("instances", String(s.instances)) +
        row("culled", String(s.culled)) +
        row("particles", String(s.particles)) +
        row("text nodes", String(s.textNodes)) +
        row("revision", String(s.revision)) +
        row("backend", player.backend);
      machines.innerHTML = Object.entries(player.machineStates())
        .map(([k, v]) => row(k, v))
        .join("");
      if (player.playing) scrub.value = String(player.time % Number(scrub.max));
    }
  };
  requestAnimationFrame(render);
}

main();
