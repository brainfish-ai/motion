/**
 * Live motion blur demo: examples/motion-blur.json on the opt-in
 * `webgpu-motion-blur` bundle (`webgl-motion-blur` without WebGPU), driven
 * directly so the default `@motion-sdk/core` loader stays untouched.
 *
 * `?blur=off` starts with blur off, `?backend=webgl2` (or `webgpu`) forces a
 * renderer. The toggle streams a patch that removes or restores
 * `post.motion_blur`, the way an agent would.
 */
import scene from "../../../examples/motion-blur.json";

type Backend = "webgpu" | "webgl2";
type Mod = typeof import("../../../packages/core/wasm/webgpu-motion-blur/motion_sdk.js");
type Engine = Awaited<ReturnType<Mod["Engine"]["create"]>>;

declare global {
  interface Window {
    motionBlurDemo: {
      frames: number;
      backend?: Backend;
      adapter?: string;
      blur: boolean;
      error?: string;
      /** For the Playwright test. */
      control?: { pause(): void; seek(t: number): void; setBlur(on: boolean): void };
    };
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const settings = { ...(scene.post.motion_blur as { shutter: number; samples: number }) };
const state = (window.motionBlurDemo = { frames: 0, blur: params.get("blur") !== "off" } as Window["motionBlurDemo"]);

function showError(msg: string) {
  const el = $("error");
  el.hidden = !msg;
  el.textContent = msg;
  if (msg) state.error = msg;
}

async function load(backend: Backend): Promise<Mod> {
  const mod: Mod =
    backend === "webgl2"
      ? ((await import("../../../packages/core/wasm/webgl-motion-blur/motion_sdk.js")) as unknown as Mod)
      : await import("../../../packages/core/wasm/webgpu-motion-blur/motion_sdk.js");
  await mod.default();
  return mod;
}

async function detect(): Promise<Backend> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  try {
    if (gpu && (await gpu.requestAdapter())) return "webgpu";
  } catch {
    /* WebGL2 below */
  }
  return "webgl2";
}

function size(canvas: HTMLCanvasElement): [number, number] {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  return [w, h];
}

function sceneJson(): string {
  const s = structuredClone(scene) as { post: Record<string, unknown> };
  if (state.blur) s.post.motion_blur = settings;
  else delete s.post.motion_blur;
  return JSON.stringify(s);
}

async function start(): Promise<{ engine: Engine; backend: Backend; canvas: HTMLCanvasElement }> {
  const forced = params.get("backend");
  const backend: Backend = forced === "webgl2" || forced === "webgpu" ? forced : await detect();
  let canvas = $<HTMLCanvasElement>("view");
  size(canvas);
  try {
    const mod = await load(backend);
    return { engine: await mod.Engine.create(canvas, sceneJson()), backend, canvas };
  } catch (e) {
    if (backend === "webgl2" || forced) throw e;
    // A WebGPU canvas can't switch context types: start over on a fresh one.
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    canvas = fresh;
    size(canvas);
    const mod = await load("webgl2");
    return { engine: await mod.Engine.create(canvas, sceneJson()), backend: "webgl2", canvas };
  }
}

async function main() {
  const { engine, backend, canvas } = await start();
  state.backend = backend;
  state.adapter = engine.backend();
  const bundle = backend === "webgpu" ? "webgpu-motion-blur" : "webgl-motion-blur";
  $("status").textContent = `Renderer: ${backend === "webgpu" ? "WebGPU" : "WebGL2"} (${bundle} bundle, engine reports ${state.adapter})`;
  const other = backend === "webgpu" ? "webgl2" : "webgpu";
  const link = $<HTMLAnchorElement>("switch");
  const next = new URLSearchParams(params);
  next.set("backend", other);
  link.href = `?${next}`;
  link.textContent = `Try ${other === "webgpu" ? "WebGPU" : "WebGL2"}`;

  let messages: string[] = [];
  let playing = true;
  let time = 0;
  let last = 0;
  let rejected = "";

  const blurButton = $<HTMLButtonElement>("blur");
  const render = () => {
    blurButton.setAttribute("aria-pressed", String(state.blur));
    blurButton.textContent = `Motion blur: ${state.blur ? "on" : "off"}`;
  };
  const toggle = () => {
    state.blur = !state.blur;
    messages.push(
      JSON.stringify(
        state.blur
          ? [{ op: "add", path: "/post/motion_blur", value: settings }]
          : [{ op: "remove", path: "/post/motion_blur" }],
      ),
    );
    render();
  };
  const pause = () => {
    playing = !playing;
    $("play").textContent = playing ? "Pause" : "Play";
  };
  blurButton.onclick = toggle;
  $("play").onclick = pause;
  const shutter = $<HTMLInputElement>("shutter");
  shutter.oninput = () => {
    settings.shutter = Number(shutter.value);
    $("shutter-value").textContent = settings.shutter.toFixed(1);
    if (state.blur) messages.push(JSON.stringify([{ op: "replace", path: "/post/motion_blur/shutter", value: settings.shutter }]));
  };
  addEventListener("keydown", (e) => {
    if (e.key === "b" || e.key === "B") toggle();
    else if (e.key === " ") {
      e.preventDefault();
      pause();
    }
  });
  render();
  state.control = {
    pause: () => playing && pause(),
    seek: (t) => void (time = t),
    setBlur: (on) => on !== state.blur && toggle(),
  };

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    // A small cap makes slow (software) renderers play in slow motion: a large
    // fixed step lands on the same phase of the looping spin every frame.
    const dt = last ? Math.min(now - last, 50) : 16.7;
    last = now;
    if (playing) time += dt / 1000;
    const [w, h] = size(canvas);
    const batch = messages.length ? messages.join("\n") : undefined;
    messages = [];
    engine.frame(time, w, h, 0, batch);
    state.frames++;
    const err = engine.last_error();
    if (err && err !== rejected) showError((rejected = err));
    const gpu = engine.gpu_error();
    if (gpu) showError(gpu);
  };
  requestAnimationFrame(tick);
}

main().catch((e) => {
  $("status").textContent = "Could not start";
  showError(String(e));
});
