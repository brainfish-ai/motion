/**
 * @motion-sdk/core: run a Motion SDK scene in a canvas.
 *
 * ```ts
 * const player = await createPlayer(canvas, sceneJson);
 * player.patch({ op: "replace", path: "/nodes/orb/transform/position", value: [0, 1, 0] });
 * ```
 *
 * The renderer is Rust compiled to WebAssembly. WebGPU is used when the
 * browser can create an adapter; otherwise the WebGL2 build is loaded instead
 * (a separate, lazily fetched bundle). Each animation frame makes exactly one
 * call into wasm: input is written to shared memory and patches are batched
 * as NDJSON.
 */
import type { Engine } from "../wasm/webgpu/motion_sdk.js";

export type Backend = "webgpu" | "webgl2";

export interface PlayerOptions {
  /** Force a backend; default picks WebGPU when an adapter is available. */
  backend?: "auto" | Backend;
  /** Base URL for the font files (default `/fonts/`). Fonts load on demand. */
  fontBase?: string;
  /** Start playing immediately (default true). */
  autoplay?: boolean;
  /** Cap for devicePixelRatio (default 2). */
  maxPixelRatio?: number;
  /** Map page scroll to the scene's scroll input (default true). */
  trackScroll?: boolean;
  /** Called for rejected patches/messages with the engine's explanation. */
  onError?: (message: string) => void;
}

export interface FrameStats {
  drawCalls: number;
  instances: number;
  culled: number;
  particles: number;
  textNodes: number;
  /** Committed patches since the scene was loaded. */
  revision: number;
  rejected: number;
  hovering: boolean;
  /** Smoothed time between animation frames, ms. */
  frameMs: number;
  /** Smoothed time spent in the wasm frame call (CPU side), ms. */
  cpuMs: number;
  fps: number;
}

type Patch = object | object[] | string;

const KIND_MOVE = 1;
const KIND_CLICK = 2;
const KIND_LEAVE = 3;
const KIND_SCROLL = 4;

/** Whether this browser can give us a WebGPU adapter. */
export async function detectBackend(): Promise<Backend> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return "webgl2";
  try {
    return (await gpu.requestAdapter()) ? "webgpu" : "webgl2";
  } catch {
    return "webgl2";
  }
}

async function loadBundle(backend: Backend) {
  // Two literal imports so bundlers emit two chunks; only one is fetched.
  const mod =
    backend === "webgpu"
      ? await import("../wasm/webgpu/motion_sdk.js")
      : await import("../wasm/webgl/motion_sdk.js");
  const wasm = await mod.default();
  return { Engine: mod.Engine, memory: wasm.memory };
}

/** Create a player for `scene` (a scene object or JSON text) in `canvas`. */
export async function createPlayer(
  canvas: HTMLCanvasElement,
  scene: object | string,
  options: PlayerOptions = {},
): Promise<Player> {
  const json = typeof scene === "string" ? scene : JSON.stringify(scene);
  const wanted = options.backend ?? "auto";
  const backend = wanted === "auto" ? await detectBackend() : wanted;
  sizeCanvas(canvas, options.maxPixelRatio ?? 2);
  try {
    const b = await loadBundle(backend);
    return new Player(canvas, await b.Engine.create(canvas, json), b, backend, options);
  } catch (e) {
    if (backend !== "webgpu" || wanted === "webgpu") throw e;
    // The canvas may now hold a WebGPU context; WebGL2 needs a fresh one.
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    sizeCanvas(fresh, options.maxPixelRatio ?? 2);
    const b = await loadBundle("webgl2");
    return new Player(fresh, await b.Engine.create(fresh, json), b, "webgl2", options);
  }
}

function sizeCanvas(canvas: HTMLCanvasElement, maxRatio: number): [number, number] {
  const ratio = Math.min(window.devicePixelRatio || 1, maxRatio);
  const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
  const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return [w, h];
}

export class Player {
  readonly stats: FrameStats = {
    drawCalls: 0,
    instances: 0,
    culled: 0,
    particles: 0,
    textNodes: 0,
    revision: 0,
    rejected: 0,
    hovering: false,
    frameMs: 0,
    cpuMs: 0,
    fps: 0,
  };
  /** Playback time in seconds. */
  time = 0;
  playing: boolean;

  private readonly records: number[] = [];
  private messages: string[] = [];
  private readonly capacity: number;
  private readonly inputPtr: number;
  private readonly statsPtr: number;
  private inputView: Float32Array;
  private statsView: Float32Array;
  private raf = 0;
  private last = 0;
  private loadingFonts = 0;
  private rejectedSeen = 0;
  private readonly cleanup: (() => void)[] = [];

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly engine: Engine,
    private readonly bundle: { Engine: typeof Engine; memory: WebAssembly.Memory },
    readonly backend: Backend,
    private readonly options: PlayerOptions,
  ) {
    this.playing = options.autoplay ?? true;
    this.capacity = engine.input_capacity();
    this.inputPtr = engine.input_ptr();
    this.statsPtr = engine.stats_ptr();
    this.inputView = new Float32Array(0);
    this.statsView = new Float32Array(0);
    this.bindInput();
    this.raf = requestAnimationFrame(this.tick);
  }

  /** Queue a JSON patch (op object, array of ops, or JSON text). Applied atomically on the next frame. */
  patch(patch: Patch): void {
    this.messages.push(typeof patch === "string" ? patch.replace(/\n/g, " ") : JSON.stringify(patch));
  }

  /** Send a key press to the scene's state machines (e.g. "Escape"). */
  key(key: string): void {
    this.messages.push(JSON.stringify({ key }));
  }

  /** Send a custom event to the scene's state machines. */
  event(name: string): void {
    this.messages.push(JSON.stringify({ event: name }));
  }

  /** Replace the scene (keeps the GPU device). */
  load(scene: object | string): void {
    this.engine.load(typeof scene === "string" ? scene : JSON.stringify(scene));
    this.messages = [];
    this.time = 0;
  }

  play(): void {
    this.playing = true;
  }

  pause(): void {
    this.playing = false;
  }

  seek(t: number): void {
    this.time = Math.max(0, t);
  }

  /** Current state per state machine, e.g. `{ cta: "hover" }`. */
  machineStates(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const pair of this.engine.machine_states().split(",")) {
      const i = pair.indexOf(":");
      if (i > 0) out[pair.slice(0, i)] = pair.slice(i + 1);
    }
    return out;
  }

  /** Adapter and backend, e.g. "NVIDIA ... (BrowserWebGpu)". */
  adapter(): string {
    return this.engine.backend();
  }

  lastError(): string {
    return this.engine.last_error();
  }

  /** The first uncaptured GPU error or device loss, if any. */
  gpuError(): string {
    return this.engine.gpu_error();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    for (const off of this.cleanup) off();
    this.engine.free();
  }

  private bindInput(): void {
    const c = this.canvas;
    const at = (e: PointerEvent | MouseEvent): [number, number] => {
      const r = c.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    };
    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
    ) => {
      target.addEventListener(type, fn as EventListener, { passive: true });
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener));
    };
    on(c, "pointermove", (e) => this.records.push(KIND_MOVE, ...at(e)));
    on(c, "pointerleave", () => this.records.push(KIND_LEAVE, 0, 0));
    on(c, "click", (e) => this.records.push(KIND_CLICK, ...at(e)));
    if (this.options.trackScroll ?? true) {
      const scroll = () => {
        const r = c.getBoundingClientRect();
        const vh = window.innerHeight;
        const p = Math.min(1, Math.max(0, (vh - r.top) / (vh + r.height)));
        this.records.push(KIND_SCROLL, p, 0);
      };
      on(window, "scroll", scroll);
      scroll();
    }
  }

  private views(): void {
    const buf = this.bundle.memory.buffer;
    if (this.inputView.buffer !== buf || this.inputView.length === 0) {
      this.inputView = new Float32Array(buf, this.inputPtr, this.capacity * 3);
      this.statsView = new Float32Array(buf, this.statsPtr, 8);
    }
  }

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = this.last ? Math.min(now - this.last, 250) : 16.7;
    this.last = now;
    if (this.playing) this.time += dt / 1000;

    const [w, h] = sizeCanvas(this.canvas, this.options.maxPixelRatio ?? 2);
    this.views();
    const n = Math.min(this.records.length / 3, this.capacity);
    if (n > 0) this.inputView.set(this.records.slice(0, n * 3));
    this.records.length = 0;
    const batch = this.messages.length ? this.messages.join("\n") : undefined;
    this.messages = [];

    const start = performance.now();
    const missing = this.engine.frame(this.time, w, h, n, batch);
    const cpu = performance.now() - start;

    this.views();
    const s = this.statsView;
    const st = this.stats;
    st.drawCalls = s[0];
    st.instances = s[1];
    st.culled = s[2];
    st.particles = s[3];
    st.textNodes = s[4];
    st.revision = s[5];
    st.rejected = s[6];
    st.hovering = s[7] > 0;
    st.frameMs = st.frameMs ? st.frameMs * 0.9 + dt * 0.1 : dt;
    st.cpuMs = st.cpuMs ? st.cpuMs * 0.9 + cpu * 0.1 : cpu;
    st.fps = 1000 / st.frameMs;
    this.canvas.style.cursor = st.hovering ? "pointer" : "";
    if (st.rejected > this.rejectedSeen) {
      this.rejectedSeen = st.rejected;
      this.options.onError?.(this.engine.last_error());
    }
    if (missing & ~this.loadingFonts) this.loadFonts(missing & ~this.loadingFonts);
  };

  private loadFonts(mask: number): void {
    const base = this.options.fontBase ?? "/fonts/";
    for (let slot = 0; slot < this.bundle.Engine.font_count(); slot++) {
      if (!(mask & (1 << slot))) continue;
      this.loadingFonts |= 1 << slot;
      fetch(base + this.bundle.Engine.font_file(slot))
        .then((r) => {
          if (!r.ok) throw new Error(`font ${r.status}`);
          return r.arrayBuffer();
        })
        .then((buf) => this.engine.load_font(slot, new Uint8Array(buf)))
        .catch((e) => this.options.onError?.(`could not load font: ${e}`));
    }
  }
}
