/**
 * @motion-sdk/core/fur: opt-in Motion SDK player with pure-Rust
 * `EXT_meshopt_compression` glTF decoding, multi-layer shell/fin fur with wind
 * sway (`material.fur`), real-topology quad-preserving wireframes
 * (`material.wireframe: true`), and GPU compute skinning on WebGPU.
 *
 * Separate entry with its own wasm bundles (`webgpu-fur`, `webgl-fur`), so the
 * default `@motion-sdk/core` JS and WASM bundles add 0 bytes.
 */
import type { PatchOp, Scene } from "@motion-sdk/scene";
import type { Engine } from "../wasm/webgpu-fur/motion_sdk.js";
import type { Backend, FrameStats } from "./index";

export type { Backend, FrameStats, PatchOp, Scene };

const OVERRIDE_LEN = 10;

async function detectBackend(): Promise<Backend> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (gpu) {
    try {
      if (await gpu.requestAdapter()) return "webgpu";
    } catch {
      /* fall back to WebGL2 */
    }
  }
  return "webgl2";
}

export interface FurPlayerOptions {
  /** Force a backend; default picks WebGPU when an adapter is available. */
  backend?: "auto" | Backend;
  /** Accepted for parity with PlayerOptions (`webgpu-fur`/`webgl-fur` always include authoring). */
  authoring?: boolean;
  /** Accepted for parity with PlayerOptions. */
  audio?: boolean;
  /** Base URL that relative texture and model `src` paths resolve against. */
  textureBase?: string;
  /** Base URL for on-demand font files (default `/fonts/`). */
  fontBase?: string;
  /** Start playing immediately (default true). */
  autoplay?: boolean;
  /** Cap for devicePixelRatio (default 2). */
  maxPixelRatio?: number;
  /** Called every animation frame before rendering. */
  onFrame?: (dt: number, player: FurPlayer) => void;
  /** Called for rejected patches or load/GPU errors. */
  onError?: (message: string) => void;
}

type Patch = PatchOp | PatchOp[] | string;
type Bundle = Awaited<ReturnType<typeof loadFurBundle>>;

const TEXTURES_MISSING = 1 << 30;
const MODELS_MISSING = 1 << 29;

function fetchBytes(url: string, prefix = ""): Promise<ArrayBuffer> {
  return fetch(url).then((r) => {
    if (!r.ok) throw new Error(prefix + r.status);
    return r.arrayBuffer();
  });
}

async function decodeImage(url: string, n: number) {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const ctx = new OffscreenCanvas(n, n).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, n, n);
  bitmap.close();
  return { width: n, height: n, data: new Uint8Array(ctx.getImageData(0, 0, n, n).data.buffer) };
}

async function loadFurBundle(backend: Backend) {
  const mod =
    backend === "webgl2"
      ? await import("../wasm/webgl-fur/motion_sdk.js")
      : await import("../wasm/webgpu-fur/motion_sdk.js");
  const wasm = await mod.default();
  return { Engine: mod.Engine as typeof import("../wasm/webgpu-fur/motion_sdk.js").Engine, memory: wasm.memory };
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

function freshCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
  canvas.replaceWith(fresh);
  return fresh;
}

/** Whether a scene JSON uses `fur` or `wireframe: true` (opt-in `webgpu-fur` / `webgl-fur`). */
export function needsFur(json: string): boolean {
  return /"fur"\s*:|"wireframe"\s*:\s*true/.test(json);
}

/** Create a player backed by the opt-in `webgpu-fur` / `webgl-fur` wasm bundles. */
export async function createFurPlayer(
  canvas: HTMLCanvasElement,
  scene: Scene | string,
  options: FurPlayerOptions = {},
): Promise<FurPlayer> {
  const json = typeof scene === "string" ? scene : JSON.stringify(scene);
  const wanted = options.backend ?? "auto";
  const backend = wanted === "auto" ? await detectBackend() : wanted;
  sizeCanvas(canvas, options.maxPixelRatio ?? 2);
  try {
    const bundle = await loadFurBundle(backend);
    return new FurPlayer(canvas, await bundle.Engine.create(canvas, json), bundle, backend, options, wanted);
  } catch (e) {
    if (backend !== "webgpu" || wanted === "webgpu") throw e;
    const fresh = freshCanvas(canvas);
    sizeCanvas(fresh, options.maxPixelRatio ?? 2);
    const bundle = await loadFurBundle("webgl2");
    return new FurPlayer(fresh, await bundle.Engine.create(fresh, json), bundle, "webgl2", options, wanted);
  }
}

export class FurPlayer {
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
  time = 0;
  playing: boolean;
  texturesLoaded = 0;
  modelsLoaded = 0;

  private messages: string[] = [];
  private statsPtr = 0;
  private statsView = new Float32Array(0);
  private overridePtr = 0;
  private overrideCapacity = 0;
  private overrideView = new Float32Array(0);
  private revisionBase = 0;
  private recovering = false;
  private raf = 0;
  private last = 0;
  private loadingFonts = 0;
  private loadingTextures = new Set<string>();
  private loadingModels = new Set<string>();
  private rejectedSeen = 0;

  constructor(
    public canvas: HTMLCanvasElement,
    private engine: Engine,
    private bundle: Bundle,
    public backend: Backend,
    private readonly options: FurPlayerOptions,
    private readonly wanted: "auto" | Backend,
  ) {
    this.playing = options.autoplay ?? true;
    this.attach();
    this.raf = requestAnimationFrame(this.tick);
  }

  private attach(): void {
    this.statsPtr = this.engine.stats_ptr();
    this.overridePtr = this.engine.override_ptr();
    this.overrideCapacity = this.engine.override_capacity();
    this.statsView = new Float32Array(0);
    this.overrideView = new Float32Array(0);
    this.loadingFonts = 0;
    this.loadingTextures.clear();
    this.loadingModels.clear();
  }

  private async recover(): Promise<void> {
    this.recovering = true;
    const reason = this.engine.gpu_error();
    const doc = this.engine.document();
    this.revisionBase += this.engine.revision();
    this.engine.free();
    const target: Backend = this.backend === "webgpu" && this.wanted !== "webgpu" ? "webgl2" : this.backend;
    try {
      const fresh = freshCanvas(this.canvas);
      sizeCanvas(fresh, this.options.maxPixelRatio ?? 2);
      const bundle = await loadFurBundle(target);
      this.canvas = fresh;
      this.engine = await bundle.Engine.create(fresh, doc);
      this.bundle = bundle;
      this.backend = target;
      this.attach();
      this.options.onError?.(`${reason}; continuing on ${target === "webgl2" ? "WebGL2" : "a new device"}`);
      this.recovering = false;
    } catch (e) {
      this.options.onError?.(`${reason}; recovery failed: ${e}`);
      cancelAnimationFrame(this.raf);
    }
  }

  patch(patch: Patch): void {
    this.messages.push(typeof patch === "string" ? patch.replace(/\n/g, " ") : JSON.stringify(patch));
  }

  nodeIndex(id: string): number {
    return this.recovering ? -1 : this.engine.node_index(id);
  }

  setTransforms(records: Float32Array, count = records.length / OVERRIDE_LEN): void {
    if (this.recovering) return;
    let done = 0;
    while (done < count) {
      const n = Math.min(count - done, this.overrideCapacity);
      this.views();
      this.overrideView.set(records.subarray(done * OVERRIDE_LEN, (done + n) * OVERRIDE_LEN));
      this.engine.apply_overrides(n);
      done += n;
    }
  }

  setCamera(position: [number, number, number] | null, target: [number, number, number] = [0, 0, 0], fov = 45): void {
    if (this.recovering) return;
    if (!position) this.engine.clear_camera();
    else this.engine.set_camera(position[0], position[1], position[2], target[0], target[1], target[2], fov);
  }

  load(scene: Scene | string): void {
    if (this.recovering) throw new Error("the player is moving to a new GPU device; try again");
    const json = typeof scene === "string" ? scene : JSON.stringify(scene);
    this.engine.load(json);
    this.messages = [];
    this.time = 0;
    this.revisionBase = 0;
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

  adapter(): string {
    return this.recovering ? "" : this.engine.backend();
  }

  machineStates(): Record<string, string> {
    const out: Record<string, string> = {};
    if (this.recovering) return out;
    // "machine:state,machine:state", empty without state machines (not JSON).
    for (const pair of this.engine.machine_states().split(",")) {
      const i = pair.indexOf(":");
      if (i > 0) out[pair.slice(0, i)] = pair.slice(i + 1);
    }
    return out;
  }

  lastError(): string {
    return this.recovering ? "" : this.engine.last_error();
  }

  gpuError(): string {
    return this.recovering ? "" : this.engine.gpu_error();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    if (!this.recovering) this.engine.free();
  }

  private views(): void {
    const buf = this.bundle.memory.buffer;
    if (this.statsView.buffer !== buf || this.statsView.length === 0 || this.statsView.byteOffset !== this.statsPtr) {
      this.statsView = new Float32Array(buf, this.statsPtr, 9);
    }
    if (this.overrideView.buffer !== buf || this.overrideView.length === 0) {
      this.overrideView = new Float32Array(buf, this.overridePtr, this.overrideCapacity * OVERRIDE_LEN);
    }
  }

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.recovering) return;
    const dt = this.last ? Math.min(now - this.last, 250) : 16.7;
    this.last = now;
    if (this.playing) this.time += dt / 1000;
    this.options.onFrame?.(dt / 1000, this);
    if (this.recovering) return;

    const [w, h] = sizeCanvas(this.canvas, this.options.maxPixelRatio ?? 2);
    const batch = this.messages.length ? this.messages.join("\n") : undefined;
    this.messages = [];

    const start = performance.now();
    const missing = this.engine.frame(this.time, w, h, 0, batch);
    const cpu = performance.now() - start;

    this.views();
    const s = this.statsView;
    const st = this.stats;
    st.drawCalls = s[0];
    st.instances = s[1];
    st.culled = s[2];
    st.particles = s[3];
    st.textNodes = s[4];
    st.revision = this.revisionBase + s[5];
    st.rejected = s[6];
    st.hovering = s[7] > 0;
    st.frameMs = st.frameMs ? st.frameMs * 0.9 + dt * 0.1 : dt;
    st.cpuMs = st.cpuMs ? st.cpuMs * 0.9 + cpu * 0.1 : cpu;
    st.fps = 1000 / st.frameMs;
    if (st.rejected > this.rejectedSeen) {
      this.rejectedSeen = st.rejected;
      this.options.onError?.(this.engine.last_error());
    }
    if (s[8] > 0) {
      void this.recover();
      return;
    }
    const fonts = missing & ~(TEXTURES_MISSING | MODELS_MISSING) & ~this.loadingFonts;
    if (fonts) this.loadFonts(fonts);
    if (missing & TEXTURES_MISSING) this.loadTextures();
    if (missing & MODELS_MISSING) this.loadModels();
  };

  private resolve(src: string): string {
    return new URL(src, this.options.textureBase ?? document.baseURI).href;
  }

  private loadModels(): void {
    for (const src of this.engine.missing_models().split("\n")) {
      if (!src || this.loadingModels.has(src)) continue;
      this.loadingModels.add(src);
      const engine = this.engine;
      fetchBytes(this.resolve(src))
        .then((buf) => {
          if (engine !== this.engine) return;
          engine.load_model(src, new Uint8Array(buf));
          this.modelsLoaded++;
        })
        .catch((e) => this.options.onError?.(`could not load model ${src}: ${e}`));
    }
  }

  private loadTextures(): void {
    for (const line of this.engine.missing_textures().split("\n")) {
      if (!line) continue;
      const [name, src] = line.split("\t");
      const edge = this.engine.texture_edge(name);
      const key = `${name}\u0000${src}\u0000${edge}`;
      if (this.loadingTextures.has(key)) continue;
      this.loadingTextures.add(key);
      const engine = this.engine;
      decodeImage(this.resolve(src), edge)
        .then(({ width, height, data }) => {
          if (engine !== this.engine || engine.texture_edge(name) !== edge) return;
          engine.load_texture(name, width, height, data);
          this.texturesLoaded++;
        })
        .catch((e) => this.options.onError?.(`could not load texture ${name}: ${e}`));
    }
  }

  private loadFonts(mask: number): void {
    const base = this.options.fontBase ?? "/fonts/";
    for (let slot = 0; slot < this.bundle.Engine.font_count(); slot++) {
      if (!(mask & (1 << slot))) continue;
      this.loadingFonts |= 1 << slot;
      fetchBytes(base + this.bundle.Engine.font_file(slot), "font ")
        .then((buf) => this.engine.load_font(slot, new Uint8Array(buf)))
        .catch((e) => this.options.onError?.(`could not load font: ${e}`));
    }
  }
}
