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
 * (a separate, lazily fetched bundle). On WebGPU, scenes that use prefabs,
 * repeats, models or 2D motion graphics (gradients, vector shapes, dynamic
 * text, clips, shot transitions, SVG drawings) load the larger authoring bundle; plain scenes get the lean player.
 * Each animation frame makes exactly one
 * call into wasm: input is written to shared memory and patches are batched
 * as NDJSON.
 */
import type { PatchOp, Scene } from "@motion-sdk/scene";
import type { Engine } from "../wasm/webgpu/motion_sdk.js";
import type { AudioSync } from "./audio";
import { needsAuthoring } from "./needs-authoring";
import { needsOutdoor } from "./needs-outdoor";
import { needsMotionBlur } from "./needs-motion-blur";
import { needsPrint } from "./needs-print";

export type { PatchOp, Scene };

export type Backend = "webgpu" | "webgl2";

export interface PlayerOptions {
  /** Force a backend; default picks WebGPU when an adapter is available. */
  backend?: "auto" | Backend;
  /**
   * Load the authoring bundle (prefabs, repeats, glTF models, full
   * validation with JSON Pointer paths). `"auto"` (default) picks it when the
   * initial scene uses templates or models; pass `true` when you will stream
   * them in later (agents, editors). The WebGL2 fallback always includes
   * authoring.
   */
  authoring?: boolean | "auto";
  /**
   * Load the Gaussian splat bundle (`splats` nodes, `.ply` / `.splat`
   * files). It is a separate, larger download that includes authoring,
   * so `"auto"` (default) picks it only when the initial scene has a
   * `splats` node; pass `true` when you will stream them in later.
   */
  splats?: boolean | "auto";
  /**
   * Load the physics bundle (rigid `body`, `shatter`, `cloth`, `flood`,
   * `joint` and `soft` nodes, simulated on load). It is a separate, larger
   * download that includes authoring, so `"auto"` (default) picks it only
   * when the initial scene uses physics; pass `true` when you will stream
   * physics nodes in later. Without it those nodes are drawn but never move.
   * A scene with both splats and physics gets the splat bundle (no physics).
   */
  physics?: boolean | "auto";
  /**
   * Load the outdoor bundle (`blade` geometry, `mesh.wind`, hemisphere
   * lights, height fog, terrain valleys/bowls, grass transmission/rim,
   * spectral haze, dual-lobe water glitter). Separate download that includes
   * authoring; `"auto"` (default) picks it when the initial scene uses those
   * fields. Priority when several opt-ins match: splats > outdoor > print >
   * motion blur > physics.
   */
  outdoor?: boolean | "auto";
  /** Real-time `post.motion_blur` bundle; `"auto"` when the scene sets it. */
  motionBlur?: boolean | "auto";
  /**
   * Load the print/visual-language bundle (G-buffer ink, cel, halftone/riso,
   * 1-bit/Bayer dither, tilt-shift DOF, hidden-line wireframes, wet streets,
   * on-twos hold, post-stage shaders). `"auto"` (default) picks it when the
   * scene uses those fields.
   */
  print?: boolean | "auto";
  /** Base URL that relative texture and model `src` paths resolve against (default: the page). */
  textureBase?: string;
  /** Base URL for the font files (default `/fonts/`). Fonts load on demand. */
  fontBase?: string;
  /** Start playing immediately (default true). */
  autoplay?: boolean;
  /**
   * Play the scene's WAV `audio` clips in sync with playback (default true;
   * browsers hold sound back until the user interacts with the page).
   * `src` paths resolve like textures.
   */
  audio?: boolean;
  /** Cap for devicePixelRatio (default 2). */
  maxPixelRatio?: number;
  /** Map page scroll to the scene's scroll input (default true). */
  trackScroll?: boolean;
  /**
   * Called every animation frame before the engine renders, with the frame's
   * elapsed time in seconds. Games and simulations update overrides here.
   */
  onFrame?: (dt: number, player: Player) => void;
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

/** A patch: one RFC 6902 op, an array of ops, or JSON text (see `patch` in `@motion-sdk/scene` for path-checked ops). */
type Patch = PatchOp | PatchOp[] | string;

/** Floats per transform override record: node, position xyz, rotation xyz (degrees), scale xyz. */
export const OVERRIDE_LEN = 10;

/** Morph weights, in the authoring, WebGL2, splat and physics bundles (the lean player has no models). */
interface MorphEngine {
  set_morph_weight?(node: number, target: string, weight: number): void;
}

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

/** Bit of `Engine.frame`'s result: mapped textures wait for loading. */
const TEXTURES_MISSING = 1 << 30;
/** Bit of `Engine.frame`'s result: glTF models wait for loading. */
const MODELS_MISSING = 1 << 29;
/** Bit of `Engine.frame`'s result: splat files wait for loading (splat bundles). */
const SPLATS_MISSING = 1 << 28;
/** Fetch `url` as bytes; a non-OK status rejects with `${prefix}${status}`. */
function fetchBytes(url: string, prefix = ""): Promise<ArrayBuffer> {
  return fetch(url).then((r) => {
    if (!r.ok) throw new Error(prefix + r.status);
    return r.arrayBuffer();
  });
}

/** Fetch and decode an image (PNG, JPEG, WebP, data URI or URL) to RGBA8 at `n`² (the engine's texture edge). */
async function decodeImage(url: string, n: number) {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob, {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  // CPU-backed canvas: the pixels are read straight back, and a GPU canvas
  // makes that a slow readback (seconds for a 4096 atlas on software GL).
  const ctx = new OffscreenCanvas(n, n).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, n, n);
  bitmap.close();
  return { width: n, height: n, data: new Uint8Array(ctx.getImageData(0, 0, n, n).data.buffer) };
}

export { needsAuthoring } from "./needs-authoring";
export { needsOutdoor } from "./needs-outdoor";
export { needsMotionBlur } from "./needs-motion-blur";
export { needsPrint } from "./needs-print";

/** Whether a scene has Gaussian splats (cheap, may over-report). */
export function needsSplats(json: string): boolean {
  return /"splats"\s*:/.test(json);
}

const PHYSICS_FIELDS = ["body", "shatter", "cloth", "flood", "joint", "soft"];

/**
 * Whether a scene has a node (or prefab template node) with a rigid `body`,
 * `shatter`, `cloth`, `flood`, `joint` or `soft` field. Reads only the node
 * maps, so a material or node merely named `body` doesn't count.
 */
export function needsPhysics(json: string): boolean {
  type Nodes = Record<string, Record<string, unknown> | null> | undefined;
  let scene: { nodes?: Nodes; prefabs?: Record<string, { nodes?: Nodes }> };
  try {
    scene = JSON.parse(json);
  } catch {
    return false;
  }
  const maps = [scene?.nodes, ...Object.values(scene?.prefabs ?? {}).map((p) => p?.nodes)];
  return maps.some((nodes) => Object.values(nodes ?? {}).some((n) => PHYSICS_FIELDS.some((f) => n?.[f] != null)));
}

async function loadBundle(
  backend: Backend,
  authoring: boolean,
  splats = false,
  physics = false,
  outdoor = false,
  print = false,
  motionBlur = false,
) {
  // Literal imports so bundlers emit one chunk each; only one is fetched.
  // Priority: splats > outdoor > print > motion blur > physics > authoring > lean.
  const mod =
    backend === "webgl2"
      ? splats
        ? await import("../wasm/webgl-splat/motion_sdk.js")
        : outdoor
          ? await import("../wasm/webgl-outdoor/motion_sdk.js")
          : print
            ? await import("../wasm/webgl-print/motion_sdk.js")
            : motionBlur
              ? await import("../wasm/webgl-motion-blur/motion_sdk.js")
              : physics
                ? await import("../wasm/webgl-physics/motion_sdk.js")
                : await import("../wasm/webgl/motion_sdk.js")
      : splats
        ? await import("../wasm/webgpu-splat/motion_sdk.js")
        : outdoor
          ? await import("../wasm/webgpu-outdoor/motion_sdk.js")
          : print
            ? await import("../wasm/webgpu-print/motion_sdk.js")
            : motionBlur
              ? await import("../wasm/webgpu-motion-blur/motion_sdk.js")
              : physics
                ? await import("../wasm/webgpu-physics/motion_sdk.js")
                : authoring
                  ? await import("../wasm/webgpu-authoring/motion_sdk.js")
                  : await import("../wasm/webgpu/motion_sdk.js");
  const wasm = await mod.default();
  return { Engine: mod.Engine, memory: wasm.memory };
}

/**
 * Create a player for `scene` in `canvas`: a typed `Scene` (see
 * `@motion-sdk/scene`) or JSON text. Objects are serialized here, so the
 * wasm player is the same either way.
 */
export async function createPlayer(
  canvas: HTMLCanvasElement,
  scene: Scene | string,
  options: PlayerOptions = {},
): Promise<Player> {
  const json = typeof scene === "string" ? scene : JSON.stringify(scene);
  const wanted = options.backend ?? "auto";
  const backend = wanted === "auto" ? await detectBackend() : wanted;
  try {
    const started = await startEngine(canvas, json, backend, options);
    return new Player(started, options, wanted);
  } catch (e) {
    if (backend !== "webgpu" || wanted === "webgpu") throw e;
    const started = await startEngine(freshCanvas(canvas), json, "webgl2", options);
    return new Player(started, options, wanted);
  }
}

interface Started {
  json: string;
  canvas: HTMLCanvasElement;
  engine: Engine;
  bundle: Bundle;
  backend: Backend;
}

type Bundle = Awaited<ReturnType<typeof loadBundle>>;

async function startEngine(
  canvas: HTMLCanvasElement,
  json: string,
  backend: Backend,
  options: PlayerOptions,
): Promise<Started> {
  sizeCanvas(canvas, options.maxPixelRatio ?? 2);
  const pick = (v: boolean | "auto" | undefined, fn: (s: string) => boolean) =>
    v === "auto" || v === undefined ? fn(json) : v;
  const bundle = await loadBundle(
    backend,
    pick(options.authoring, needsAuthoring),
    pick(options.splats, needsSplats),
    pick(options.physics, needsPhysics),
    pick(options.outdoor, needsOutdoor),
    pick(options.print, needsPrint),
    pick(options.motionBlur, needsMotionBlur),
  );
  return { json, canvas, engine: await bundle.Engine.create(canvas, json), bundle, backend };
}

/** A canvas holding a WebGPU context cannot get a WebGL2 one: swap in a clone. */
function freshCanvas(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
  canvas.replaceWith(fresh);
  return fresh;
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

  canvas: HTMLCanvasElement;
  backend: Backend;

  private engine: Engine;
  private bundle: Bundle;
  private readonly records: number[] = [];
  private messages: string[] = [];
  private capacity = 0;
  private inputPtr = 0;
  private statsPtr = 0;
  private inputView = new Float32Array(0);
  private statsView = new Float32Array(0);
  private overridePtr = 0;
  private overrideCapacity = 0;
  private overrideView = new Float32Array(0);
  private revisionBase = 0;
  private recovering = false;
  private raf = 0;
  private last = 0;
  private loadingFonts = 0;
  /** Textures decoded and handed to the engine so far. */
  texturesLoaded = 0;
  /** Models loaded so far (glTF `src`s fetched and handed to the engine). */
  modelsLoaded = 0;
  /** `name\u0000src` of textures being fetched (a changed src reloads). */
  private loadingTextures = new Set<string>();
  private loadingModels = new Set<string>();
  private loadingSplats = new Set<string>();
  private rejectedSeen = 0;
  private readonly cleanup: (() => void)[] = [];
  private sound: AudioSync | null = null;
  /** Bumped by every `listen` and by `destroy`, so a late audio chunk can tell it is stale. */
  private soundGen = 0;

  constructor(
    started: Started,
    private readonly options: PlayerOptions,
    private readonly wanted: "auto" | Backend,
  ) {
    this.playing = options.autoplay ?? true;
    this.canvas = started.canvas;
    this.engine = started.engine;
    this.bundle = started.bundle;
    this.backend = started.backend;
    this.attach();
    this.listen(started.json);
    this.raf = requestAnimationFrame(this.tick);
  }

  /** Audio sync lives in its own chunk, fetched only for scenes with `audio` clips. */
  private listen(json: string): void {
    this.sound?.stop();
    this.sound = null;
    const gen = ++this.soundGen;
    if ((this.options.audio ?? true) && json.includes('"audio"'))
      void import("./audio").then(({ AudioSync }) => {
        if (gen === this.soundGen) this.sound = new AudioSync(json, this.options.textureBase ?? document.baseURI);
      });
  }

  private attach(): void {
    this.capacity = this.engine.input_capacity();
    this.inputPtr = this.engine.input_ptr();
    this.statsPtr = this.engine.stats_ptr();
    this.overridePtr = this.engine.override_ptr();
    this.overrideCapacity = this.engine.override_capacity();
    this.overrideView = new Float32Array(0);
    this.inputView = new Float32Array(0);
    this.statsView = new Float32Array(0);
    this.loadingFonts = 0;
    this.loadingTextures.clear();
    this.loadingModels.clear();
    this.loadingSplats.clear();
    this.bindInput();
  }

  /**
   * The WebGPU device was lost (driver reset, or a browser that cannot
   * present WebGPU canvases): move the current document to a WebGL2 engine on
   * a fresh canvas and keep playing.
   */
  private async recover(): Promise<void> {
    this.recovering = true;
    const reason = this.engine.gpu_error();
    const doc = this.engine.document();
    this.revisionBase += this.engine.revision();
    for (const off of this.cleanup.splice(0)) off();
    this.engine.free();
    const target: Backend = this.backend === "webgpu" && this.wanted !== "webgpu" ? "webgl2" : this.backend;
    try {
      const started = await startEngine(freshCanvas(this.canvas), doc, target, this.options);
      this.canvas = started.canvas;
      this.engine = started.engine;
      this.bundle = started.bundle;
      this.backend = started.backend;
      this.attach();
      this.options.onError?.(`${reason}; continuing on ${target === "webgl2" ? "WebGL2" : "a new device"}`);
      this.recovering = false;
    } catch (e) {
      this.options.onError?.(`${reason}; recovery failed: ${e}`);
      cancelAnimationFrame(this.raf);
    }
  }

  /** Queue a JSON patch (op object, array of ops, or JSON text). Applied atomically on the next frame. */
  patch(patch: Patch): void {
    this.messages.push(typeof patch === "string" ? patch.replace(/\n/g, " ") : JSON.stringify(patch));
  }

  /**
   * Index of node `id` (after prefab/repeat expansion, e.g. `"car.3"`) for
   * {@link Player.setTransforms}, or -1. Look indices up again after a
   * structural patch.
   */
  nodeIndex(id: string): number {
    return this.recovering ? -1 : this.engine.node_index(id);
  }

  /**
   * Set node transforms directly for this and later frames, bypassing patches.
   * `records` holds `count` records of {@link OVERRIDE_LEN} floats:
   * `[node, px, py, pz, rx, ry, rz, sx, sy, sz]` (rotation in degrees). A NaN
   * `px` clears that node's override. Overrides win over the timeline and
   * state machines and never change the scene document.
   */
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

  /**
   * Set morph target (Blender shape key) weights on node `id`'s glTF model for this and later
   * frames, without patches: `{ smile: 0.8, "2": 0.1 }` by target name (glTF
   * `extras.targetNames`) or index. A `null` weight clears that target and `null` clears them
   * all, falling back to `model.morph`, the playing clip and the file. Wins over all three and
   * never changes the scene document; cleared when the scene's structure changes. Models need
   * the authoring bundle (picked automatically for scenes with models), so the lean player
   * ignores this. Returns false when `id` is not a node or the bundle has no models.
   */
  setMorphWeights(id: string, weights: Record<string, number | null> | null): boolean {
    const engine = this.engine as Engine & MorphEngine;
    const node = this.nodeIndex(id);
    if (node < 0 || !engine.set_morph_weight) return false;
    // An empty target name clears all of the node's weights.
    for (const [target, w] of Object.entries(weights ?? { "": null })) engine.set_morph_weight(node, target, w ?? NaN);
    return true;
  }

  /** Place the camera directly (replaces the scene camera, moves and shots); `null` restores it. */
  setCamera(position: [number, number, number] | null, target: [number, number, number] = [0, 0, 0], fov = 45): void {
    if (this.recovering) return;
    if (!position) this.engine.clear_camera();
    else this.engine.set_camera(position[0], position[1], position[2], target[0], target[1], target[2], fov);
  }

  /** Send a key press to the scene's state machines (e.g. "Escape"). */
  key(key: string): void {
    this.messages.push(JSON.stringify({ key }));
  }

  /** Send a custom event to the scene's state machines. */
  event(name: string): void {
    this.messages.push(JSON.stringify({ event: name }));
  }

  /** Replace the scene (a typed `Scene` or JSON text; keeps the GPU device). */
  load(scene: Scene | string): void {
    if (this.recovering) throw new Error("the player is moving to a new GPU device; try again");
    const json = typeof scene === "string" ? scene : JSON.stringify(scene);
    this.engine.load(json);
    this.listen(json);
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

  /** Current state per state machine, e.g. `{ cta: "hover" }`. */
  machineStates(): Record<string, string> {
    const out: Record<string, string> = {};
    if (this.recovering) return out;
    for (const pair of this.engine.machine_states().split(",")) {
      const i = pair.indexOf(":");
      if (i > 0) out[pair.slice(0, i)] = pair.slice(i + 1);
    }
    return out;
  }

  /** Adapter and backend, e.g. "NVIDIA ... (BrowserWebGpu)". */
  adapter(): string {
    return this.recovering ? "" : this.engine.backend();
  }

  lastError(): string {
    return this.recovering ? "" : this.engine.last_error();
  }

  /** The first uncaptured GPU error or device loss, if any. */
  gpuError(): string {
    return this.recovering ? "" : this.engine.gpu_error();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.soundGen++;
    this.sound?.stop();
    for (const off of this.cleanup.splice(0)) off();
    if (!this.recovering) this.engine.free();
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
    if (this.inputView.buffer !== buf || this.inputView.length === 0 || this.statsView.byteOffset !== this.statsPtr) {
      this.inputView = new Float32Array(buf, this.inputPtr, this.capacity * 3);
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
    this.sound?.sync(this.time, this.playing);
    this.options.onFrame?.(dt / 1000, this);
    if (this.recovering) return;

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
    st.revision = this.revisionBase + s[5];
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
    if (s[8] > 0) {
      void this.recover();
      return;
    }
    const fonts = missing & ~(TEXTURES_MISSING | MODELS_MISSING | SPLATS_MISSING) & ~this.loadingFonts;
    if (fonts) this.loadFonts(fonts);
    if (missing & TEXTURES_MISSING) this.loadTextures();
    if (missing & MODELS_MISSING) this.loadModels();
    if (missing & SPLATS_MISSING) this.loadSplats();
  };

  /** `src` resolved against `textureBase` (default: the page). */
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

  /** Splat bundles only: fetch each `.ply` / `.splat` the scene names. */
  private loadSplats(): void {
    const engine = this.engine as Engine & { missing_splats(): string; load_splat(src: string, bytes: Uint8Array): void };
    for (const src of engine.missing_splats().split("\n")) {
      if (!src || this.loadingSplats.has(src)) continue;
      this.loadingSplats.add(src);
      fetchBytes(this.resolve(src))
        .then((buf) => {
          if (engine !== this.engine) return;
          engine.load_splat(src, new Uint8Array(buf));
        })
        .catch((e) => this.options.onError?.(`could not load splats ${src}: ${e}`));
    }
  }

  private loadTextures(): void {
    for (const line of this.engine.missing_textures().split("\n")) {
      if (!line) continue;
      const [name, src] = line.split("\t");
      // A larger `size` in the scene re-requests every image at the new edge.
      const edge = this.engine.texture_edge(name);
      const key = `${name}\u0000${src}\u0000${edge}`;
      if (this.loadingTextures.has(key)) continue;
      this.loadingTextures.add(key);
      const engine = this.engine;
      decodeImage(this.resolve(src), edge)
        .then(({ width, height, data }) => {
          // Skip if the engine was replaced (device-loss recovery) or the
          // texture edge changed meanwhile (the new edge reloads it).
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
