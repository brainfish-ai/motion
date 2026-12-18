import { createPlayer, needsOutdoor, needsPhysics, needsSplats, type Player } from "@motion-sdk/core";
import { DEMO_BY_ID, DEMO_CATEGORIES, DEMOS, type DemoEntry } from "./demos";
import { toPatches } from "./stream";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
let current = params.get("example") ?? "viral-x-loop";
if (!DEMO_BY_ID.has(current)) current = "viral-x-loop";

const getDemo = (id: string): DemoEntry => DEMO_BY_ID.get(id) ?? DEMOS[0];

/**
 * The wasm bundle a demo needs: splat, outdoor and physics scenes get their
 * own opt-in bundles; everything else the authoring one. A player keeps the
 * bundle it started with, so switching to a demo that needs another one
 * reloads the page.
 */
const bundleKind = (demo: DemoEntry) => {
  if (demo.fur) return "fur";
  if (demo.controlnet) return "controlnet";
  const json = JSON.stringify(demo.scene);
  return needsSplats(json)
    ? "splat"
    : needsOutdoor(json)
      ? "outdoor"
      : needsPhysics(json)
        ? "physics"
        : "authoring";
};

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

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const TS_KEYWORDS = new Set([
  "import",
  "export",
  "from",
  "const",
  "let",
  "var",
  "for",
  "of",
  "in",
  "while",
  "if",
  "else",
  "return",
  "function",
  "type",
  "interface",
  "as",
  "default",
  "new",
  "true",
  "false",
  "null",
  "undefined",
  "break",
  "continue",
]);

const TOKEN_RE =
  /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Z][A-Za-z0-9_]*\b|\b[a-z_][A-Za-z0-9_]*\b)/g;

function wrapToken(cls: string, raw: string): string {
  return raw
    .split("\n")
    .map((part) => `<span class="${cls}">${escapeHtml(part)}</span>`)
    .join("\n");
}

/** Lightweight, zero-dependency TypeScript highlighter returning numbered HTML lines. */
function highlightTypeScript(source: string): string {
  let highlighted = "";
  let lastIndex = 0;
  for (const match of source.matchAll(TOKEN_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) highlighted += escapeHtml(source.slice(lastIndex, idx));
    const token = match[0];
    if (token.startsWith("//") || token.startsWith("/*")) highlighted += wrapToken("tok-com", token);
    else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) {
      highlighted += wrapToken("tok-str", token);
    } else if (/^\d/.test(token)) highlighted += `<span class="tok-num">${escapeHtml(token)}</span>`;
    else if (TS_KEYWORDS.has(token)) highlighted += `<span class="tok-kw">${escapeHtml(token)}</span>`;
    else if (/^[A-Z]/.test(token)) highlighted += `<span class="tok-typ">${escapeHtml(token)}</span>`;
    else highlighted += escapeHtml(token);
    lastIndex = idx + token.length;
  }
  if (lastIndex < source.length) highlighted += escapeHtml(source.slice(lastIndex));

  const lines = highlighted.split("\n");
  return lines
    .map(
      (line, i) =>
        `<span class="code-line"><span class="code-ln">${i + 1}</span><span class="code-src">${line || " "}</span></span>`,
    )
    .join("");
}

async function main() {
  const backend = (params.get("backend") ?? "auto") as "auto" | "webgpu" | "webgl2";
  const initialDemo = getDemo(current);
  const startedWith = bundleKind(initialDemo);

  let player: Player;
  const onError = (msg: string) => {
    showError(msg);
    try {
      $("status").textContent = window.motion.player?.adapter() ?? "";
    } catch {
      // The engine is gone (recovery failed); keep the error visible.
    }
  };
  try {
    if (startedWith === "fur") {
      const { createFurPlayer } = await import("@motion-sdk/core/fur");
      player = (await createFurPlayer($("view"), initialDemo.scene, {
        backend,
        onError,
      })) as unknown as Player;
    } else if (startedWith === "controlnet") {
      const { createControlNetPlayer } = await import("@motion-sdk/core/controlnet");
      const view = (params.get("view") ?? "off") as "off" | "quad" | "clay" | "depth" | "normal" | "pose";
      player = (await createControlNetPlayer($("view"), initialDemo.scene, {
        backend,
        view,
        onError,
      })) as unknown as Player;
    } else {
      player = await createPlayer($("view"), initialDemo.scene, {
        backend,
        // Streams arbitrary agent output, which may use prefabs mid-stream.
        authoring: true,
        onError,
      });
    }
  } catch (e) {
    $("status").textContent = `Could not start: ${e}`;
    window.motion.error = String(e);
    throw e;
  }
  window.motion.player = player;
  $("status").textContent = player.adapter();

  const examples = $("examples");
  for (const category of DEMO_CATEGORIES) {
    const items = DEMOS.filter((d) => d.category === category);
    if (!items.length) continue;
    const group = document.createElement("div");
    const heading = document.createElement("div");
    heading.className = "demo-group-label";
    heading.textContent = category;
    const list = document.createElement("div");
    list.className = "buttons";
    for (const item of items) {
      const b = document.createElement("button");
      b.textContent = item.label;
      b.dataset.example = item.id;
      b.onclick = () => select(item.id);
      list.append(b);
    }
    group.append(heading, list);
    examples.append(group);
  }

  const play = $("play");
  const scrub = $<HTMLInputElement>("scrub");
  const timeReadout = $("time-readout");
  const codePanel = $("code-panel");
  const codeFile = $("code-file");
  const codeContent = $("code-content");
  const toggleCode = $("toggle-code");
  const copyCode = $("copy-code");
  const closeCode = $("close-code");

  const renderCodePanel = (demo: DemoEntry) => {
    codeFile.textContent = demo.file;
    codeContent.innerHTML = highlightTypeScript(demo.code);
  };

  const setCodeOpen = (open: boolean) => {
    codePanel.hidden = !open;
    document.body.classList.toggle("code-open", open);
    toggleCode.classList.toggle("active", open);
    toggleCode.setAttribute("aria-expanded", String(open));
  };

  toggleCode.onclick = () => setCodeOpen(codePanel.hidden !== false);
  closeCode.onclick = () => setCodeOpen(false);
  copyCode.onclick = async () => {
    const demo = getDemo(current);
    try {
      await navigator.clipboard.writeText(demo.code);
      copyCode.textContent = "Copied!";
      window.setTimeout(() => {
        copyCode.textContent = "Copy TS";
      }, 1400);
    } catch {
      copyCode.textContent = "Copy failed";
      window.setTimeout(() => {
        copyCode.textContent = "Copy TS";
      }, 1400);
    }
  };
  if (params.get("code") === "1") setCodeOpen(true);

  const renderCredit = (el: HTMLElement, credit: DemoEntry["credit"]) => {
    if (!credit) {
      el.hidden = true;
      el.replaceChildren();
      return;
    }
    const link = (text: string, href: string) => {
      const a = document.createElement("a");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = text;
      return a;
    };
    if (credit.author && credit.handle && credit.handleHref) {
      el.replaceChildren(
        `${credit.label ?? "Based on"} `,
        link(credit.project, credit.projectHref),
        ` by ${credit.author} (`,
        link(credit.handle, credit.handleHref),
        "), ",
        link(credit.license, credit.licenseHref),
        " licensed.",
      );
    } else {
      el.replaceChildren(
        `${credit.label ?? "Credits"}: `,
        link(credit.project, credit.projectHref),
        " · ",
        link(credit.license, credit.licenseHref),
        ...(credit.note ? [` · ${credit.note}`] : []),
      );
    }
    el.hidden = false;
  };

  const syncDemoUi = (demo: DemoEntry) => {
    for (const b of examples.querySelectorAll("button")) {
      b.classList.toggle("active", b.dataset.example === demo.id);
    }
    $("machines-section").hidden = demo.id !== "interactive-state-machine";
    scrub.max = String(demo.duration);
    scrub.value = "0";
    timeReadout.textContent = "0.0s";
    renderCredit($("demo-credit"), demo.credit);
    renderCredit($("viewport-credit"), demo.credit);
    renderCodePanel(demo);
  };

  let streamTimer = 0;
  const stopStream = () => {
    clearInterval(streamTimer);
    window.motion.streaming = false;
  };
  // Pointer gaze demos (Mona Lisa): the eyes follow the mouse or a finger.
  let gaze: { dispose(): void } | null = null;
  const attachGaze = async (demo: DemoEntry) => {
    gaze?.dispose();
    gaze = null;
    if (!demo.gaze) return;
    const { gazeControls } = await import("@motion-sdk/core/gaze");
    if (getDemo(current).id !== demo.id) return;
    gaze = gazeControls(player, $("view"), { ...demo.gaze, touchAction: "none" });
  };
  const select = (name: string) => {
    stopStream();
    const demo = getDemo(name);
    const codeParam = codePanel.hidden ? "" : "&code=1";
    const backendParam = backend !== "auto" ? `&backend=${backend}` : "";
    if (bundleKind(demo) !== startedWith) {
      location.search = `?example=${demo.id}${backendParam}${codeParam}`;
      return;
    }
    current = name;
    player.load(demo.scene);
    attachGaze(demo);
    showError("");
    $("patch").textContent = "-";
    history.replaceState(null, "", `?example=${demo.id}${backendParam}${codeParam}`);
    syncDemoUi(demo);
  };
  syncDemoUi(initialDemo);
  attachGaze(initialDemo);

  const stream = (interval: number) => {
    stopStream();
    showError("");
    const { skeleton, patches } = toPatches(getDemo(current).scene as Record<string, unknown>);
    player.load(skeleton);
    let i = 0;
    window.motion.streamed = 0;
    window.motion.streaming = true;
    const step = () => {
      if (i >= patches.length) {
        stopStream();
        $("patch").textContent = `done (${patches.length} patches)`;
        return;
      }
      const p = patches[i++];
      player.patch([p]);
      window.motion.streamed = i;
      $("patch").textContent = `${i}/${patches.length} ${JSON.stringify(p)}`;
    };
    step();
    streamTimer = window.setInterval(step, interval);
  };
  $("stream").onclick = () => stream(Number(params.get("interval") ?? 350));
  $("stream-fast").onclick = () => stream(16);

  play.onclick = () => {
    if (player.playing) player.pause();
    else player.play();
    play.textContent = player.playing ? "Pause" : "Play";
  };
  scrub.oninput = () => {
    player.pause();
    play.textContent = "Play";
    const t = Number(scrub.value);
    player.seek(t);
    timeReadout.textContent = `${t.toFixed(1)}s`;
  };

  const hud = $("hud");
  const machines = $("machines");
  // Text nodes, not innerHTML: machine and state names come from the loaded scene.
  const row = (k: string, v: string) => {
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = k;
    dd.textContent = v;
    return [dt, dd];
  };
  const render = () => {
    requestAnimationFrame(render);
    window.motion.frames++;
    const s = player.stats;
    if (window.motion.frames % 10 === 0) {
      hud.replaceChildren(
        ...row("FPS", s.fps.toFixed(0)),
        ...row("frame", `${s.frameMs.toFixed(2)} ms`),
        ...row("wasm (CPU)", `${s.cpuMs.toFixed(2)} ms`),
        ...row("draw calls", String(s.drawCalls)),
        ...row("instances", String(s.instances)),
        ...row("culled", String(s.culled)),
        ...row("particles", String(s.particles)),
        ...row("text nodes", String(s.textNodes)),
        ...row("revision", String(s.revision)),
        ...row("backend", player.backend),
      );
      machines.replaceChildren(...Object.entries(player.machineStates()).flatMap(([k, v]) => row(k, v)));
      if (player.playing) {
        const max = Number(scrub.max) || 1;
        const t = player.time % max;
        scrub.value = String(t);
        timeReadout.textContent = `${t.toFixed(1)}s`;
      }
    }
  };
  requestAnimationFrame(render);
}

main();
