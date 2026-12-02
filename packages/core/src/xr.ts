/// <reference types="webxr" />
/**
 * @motion-sdk/core/xr: Motion SDK scenes in WebXR headsets. Opt-in: a
 * separate entry with its own wasm bundles (`webgpu-xr`, `webgl-xr`), so
 * pages that never import it load nothing extra.
 *
 * ```ts
 * import { createXRPlayer, VRButton } from "@motion-sdk/core/xr";
 * const player = await createXRPlayer(canvas, defineXRScene({ ... }));
 * document.body.append(VRButton(player));
 * ```
 *
 * Until the user enters XR the canvas shows a normal preview from the scene
 * camera. In a session every eye is rendered with the headset's own view and
 * projection (asymmetric frusta included) and copied into the session's
 * `XRWebGLLayer`, so the engine can run on WebGPU or WebGL2 alike.
 * Controllers and hands drive the `xr_*` nodes from `defineXRScene` /
 * `xrRig` in `@motion-sdk/scene`, and select/squeeze reach the scene's state
 * machines as `xr_select`, `xr_select_left`, ... events.
 */
import type { PatchOp, Scene } from "@motion-sdk/scene";
import { XR_HAND_JOINTS, xrNodeId, type XRHandedness } from "@motion-sdk/scene/xr";
import type { Engine } from "../wasm/webgpu-xr/motion_sdk.js";
import { detectBackend, needsAuthoring, OVERRIDE_LEN, type Backend } from "./index";
import { writeClear, writePose } from "./xr-math";

export type XRMode = "immersive-vr" | "immersive-ar";

export interface XRPlayerOptions {
  /** Force a backend for the engine; default picks WebGPU when available. */
  backend?: "auto" | Backend;
  /** Base URL for relative texture and model `src` paths (default: the page). */
  textureBase?: string;
  /** Base URL for the font files (default `/fonts/`). */
  fontBase?: string;
  /** Start playing immediately (default true). */
  autoplay?: boolean;
  /** Cap for devicePixelRatio in the preview (default 2). */
  maxPixelRatio?: number;
  /** Reference space; default `"local-floor"` (floor at y = 0), falling back to `"local"`. */
  referenceSpace?: XRReferenceSpaceType;
  /** `XRWebGLLayer` framebuffer scale (default 1: the headset's recommended size). */
  framebufferScale?: number;
  /** Extra optional session features (`"local-floor"` and `"hand-tracking"` are always asked for). */
  optionalFeatures?: string[];
  /** Drive the scene's `xr_*` controller and hand nodes (default true). */
  rig?: boolean;
  /** Called every frame before rendering; `frame` is set while in XR. */
  onFrame?: (dt: number, player: XRPlayer, frame?: XRFrame) => void;
  onSessionStart?: (session: XRSession) => void;
  onSessionEnd?: () => void;
  /** Rejected patches, load failures and XR errors. */
  onError?: (message: string) => void;
}

type Bundle = Awaited<ReturnType<typeof loadBundle>>;

/** Bit of `Engine.frame`'s result: mapped textures wait for loading. */
const TEXTURES_MISSING = 1 << 30;
/** Bit of `Engine.frame`'s result: glTF models wait for loading. */
const MODELS_MISSING = 1 << 29;
const TEXTURE_EDGE = 1024;
const HANDS: XRHandedness[] = ["left", "right"];
/** Override records per frame at most: two rays, two grips, 2 x 25 joints. */
const RIG_RECORDS = 4 + 2 * XR_HAND_JOINTS.length;
const NONE = new Float32Array(0);

async function loadBundle(backend: Backend) {
  // Literal imports so bundlers emit one chunk each; only one is fetched.
  const mod = backend === "webgl2" ? await import("../wasm/webgl-xr/motion_sdk.js") : await import("../wasm/webgpu-xr/motion_sdk.js");
  const wasm = await mod.default();
  return { Engine: mod.Engine as typeof import("../wasm/webgpu-xr/motion_sdk.js").Engine, memory: wasm.memory };
}

/** Whether this browser offers `mode` (false without WebXR or outside a secure context). */
export async function isXRSupported(mode: XRMode = "immersive-vr"): Promise<boolean> {
  try {
    return (await navigator.xr?.isSessionSupported(mode)) ?? false;
  } catch {
    return false;
  }
}

/**
 * Load `scene` into `canvas` for WebXR. The WebGPU XR bundle is the lean
 * player; scenes that need authoring features (and browsers without WebGPU)
 * get the WebGL2 XR bundle, which has everything.
 */
export async function createXRPlayer(canvas: HTMLCanvasElement, scene: Scene | string, options: XRPlayerOptions = {}): Promise<XRPlayer> {
  const json = typeof scene === "string" ? scene : JSON.stringify(scene);
  const wanted = options.backend ?? "auto";
  let backend: Backend = wanted === "auto" ? await detectBackend() : wanted;
  if (backend === "webgpu" && wanted === "auto" && needsAuthoring(json)) backend = "webgl2";
  sizeCanvas(canvas, options.maxPixelRatio ?? 2);
  try {
    const bundle = await loadBundle(backend);
    return new XRPlayer(canvas, await bundle.Engine.create(canvas, json), bundle, backend, options);
  } catch (e) {
    if (backend !== "webgpu" || wanted === "webgpu") throw e;
    const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
    canvas.replaceWith(fresh);
    sizeCanvas(fresh, options.maxPixelRatio ?? 2);
    const bundle = await loadBundle("webgl2");
    return new XRPlayer(fresh, await bundle.Engine.create(fresh, json), bundle, "webgl2", options);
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

/** Copies the engine's canvas into one eye's viewport of the XR layer. */
class Blit {
  private readonly program: WebGLProgram;
  private readonly texture: WebGLTexture;

  constructor(private readonly gl: WebGL2RenderingContext) {
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, `#version 300 es\nprecision mediump float;\n${src}`);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!;
    // One triangle covering the viewport; uv 0..1 across it.
    gl.attachShader(p, shader(gl.VERTEX_SHADER, "out vec2 uv; void main() { vec2 v = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; uv = v; gl_Position = vec4(v * 2.0 - 1.0, 0.0, 1.0); }"));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, "in vec2 uv; uniform sampler2D t; out vec4 o; void main() { o = texture(t, uv); }"));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`XR blit: ${gl.getProgramInfoLog(p)}`);
    this.program = p;
    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  }

  draw(source: HTMLCanvasElement, framebuffer: WebGLFramebuffer | null, vp: XRViewport): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(vp.x, vp.y, vp.width, vp.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

/** Live counters, like `Player.stats`. */
export interface XRStats {
  drawCalls: number;
  instances: number;
  /** Views rendered in the last XR frame (2 on a stereo headset). */
  views: number;
  /** XR frames rendered since the session started. */
  xrFrames: number;
  /** Controllers and hands tracked in the last XR frame. */
  controllers: number;
  hands: number;
  rejected: number;
}

export class XRPlayer {
  /** Playback time in seconds. */
  time = 0;
  playing: boolean;
  /** The active session, or null outside XR. */
  session: XRSession | null = null;
  mode: XRMode | null = null;
  readonly stats: XRStats = { drawCalls: 0, instances: 0, views: 0, xrFrames: 0, controllers: 0, hands: 0, rejected: 0 };

  private messages: string[] = [];
  private raf = 0;
  private last = 0;
  private refSpace: XRReferenceSpace | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private blit: Blit | null = null;
  private overrideView = new Float32Array(0);
  private statsView = new Float32Array(0);
  private readonly records = new Float32Array(RIG_RECORDS * OVERRIDE_LEN);
  /** Rig node indices by id (-1 when the scene has no such node); refreshed after patches. */
  private nodes = new Map<string, number>();
  private shown = new Set<string>();
  private loadingFonts = 0;
  private loading = new Set<string>();
  private rejectedSeen = 0;
  private readonly cleanup: (() => void)[] = [];
  private captureWaiters: { resolve: (url: string) => void; reject: (e: Error) => void }[] = [];

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly engine: Engine,
    private readonly bundle: Bundle,
    readonly backend: Backend,
    private readonly options: XRPlayerOptions,
  ) {
    this.playing = options.autoplay ?? true;
    this.raf = requestAnimationFrame(this.tick);
  }

  /** Queue a JSON patch (op, array of ops or JSON text) for the next frame. */
  patch(patch: PatchOp | PatchOp[] | string): void {
    this.messages.push(typeof patch === "string" ? patch.replace(/\n/g, " ") : JSON.stringify(patch));
  }

  /** Send a custom event to the scene's state machines. */
  event(name: string): void {
    this.messages.push(JSON.stringify({ event: name }));
  }

  key(key: string): void {
    this.messages.push(JSON.stringify({ key }));
  }

  /** Replace the scene (keeps the GPU device and any XR session). */
  load(scene: Scene | string): void {
    this.engine.load(typeof scene === "string" ? scene : JSON.stringify(scene));
    this.messages = [];
    this.time = 0;
    this.nodes.clear();
    this.shown.clear();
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

  /** Node index for {@link XRPlayer.setTransforms}, or -1. */
  nodeIndex(id: string): number {
    return this.engine.node_index(id);
  }

  /** Same as `Player.setTransforms`: records of `[node, px, py, pz, rx, ry, rz, sx, sy, sz]`. */
  setTransforms(records: Float32Array, count = records.length / OVERRIDE_LEN): void {
    const cap = this.engine.override_capacity();
    for (let done = 0; done < count; ) {
      const n = Math.min(count - done, cap);
      this.overrides().set(records.subarray(done * OVERRIDE_LEN, (done + n) * OVERRIDE_LEN));
      this.engine.apply_overrides(n);
      done += n;
    }
  }

  machineStates(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const pair of this.engine.machine_states().split(",")) {
      const i = pair.indexOf(":");
      if (i > 0) out[pair.slice(0, i)] = pair.slice(i + 1);
    }
    return out;
  }

  adapter(): string {
    return this.engine.backend();
  }

  /** The current scene document (JSON), including committed patches. */
  document(): string {
    return this.engine.document();
  }

  /** The canvas whose WebGL2 context backs the XR layer (null outside XR); handy for mirroring and tests. */
  get xrCanvas(): HTMLCanvasElement | null {
    return (this.gl?.canvas as HTMLCanvasElement | undefined) ?? null;
  }

  /**
   * PNG data URL of the next XR frame's layer (both eyes, as blitted into
   * the `XRWebGLLayer`). Resolves after that frame is drawn, so it stays
   * correct even if the runtime reparents the canvas (IWER does, for the
   * fullscreen preview) or the drawing buffer is cleared after present.
   * Rejects outside a session.
   */
  snapshot(): Promise<string> {
    if (!this.session || !this.gl) return Promise.reject(new Error("not in an XR session"));
    return new Promise((resolve, reject) => this.captureWaiters.push({ resolve, reject }));
  }

  gpuError(): string {
    return this.engine.gpu_error();
  }

  /**
   * Start an XR session. Call it from a user gesture (a click): browsers
   * refuse sessions otherwise. Resolves once the first frame is scheduled.
   */
  async enter(mode: XRMode = "immersive-vr"): Promise<XRSession> {
    if (this.session) return this.session;
    if (!navigator.xr) throw new Error("WebXR is not available (it needs a secure context and a supporting browser)");
    const session = await navigator.xr.requestSession(mode, {
      optionalFeatures: ["local-floor", "hand-tracking", ...(this.options.optionalFeatures ?? [])],
    });
    try {
      const canvas = document.createElement("canvas");
      canvas.dataset.motionXr = "";
      const gl = canvas.getContext("webgl2", { xrCompatible: true, antialias: false, depth: false, alpha: true });
      if (!gl) throw new Error("WebXR needs a WebGL2 context for the XR layer");
      const layer = new XRWebGLLayer(session, gl, {
        antialias: false,
        depth: false,
        alpha: mode === "immersive-ar",
        framebufferScaleFactor: this.options.framebufferScale ?? 1,
      });
      await session.updateRenderState({ baseLayer: layer, depthNear: 0.05, depthFar: 500 });
      const wantedSpace = this.options.referenceSpace ?? "local-floor";
      this.refSpace = await session.requestReferenceSpace(wantedSpace).catch(() => session.requestReferenceSpace("local"));
      this.gl = gl;
      this.blit = new Blit(gl);
    } catch (e) {
      await session.end().catch(() => {});
      throw e;
    }
    this.session = session;
    this.mode = mode;
    this.stats.xrFrames = 0;
    cancelAnimationFrame(this.raf);
    const on = (type: string, fn: (e: XRInputSourceEvent) => void) => {
      session.addEventListener(type, fn as EventListener);
      this.cleanup.push(() => session.removeEventListener(type, fn as EventListener));
    };
    for (const kind of ["select", "squeeze"]) {
      on(kind, (e) => {
        this.event(`xr_${kind}`);
        const h = e.inputSource.handedness;
        if (h === "left" || h === "right") this.event(`xr_${kind}_${h}`);
      });
    }
    session.addEventListener("end", this.ended, { once: true });
    session.requestAnimationFrame(this.xrTick);
    this.options.onSessionStart?.(session);
    return session;
  }

  /** End the XR session (the preview resumes). */
  async exit(): Promise<void> {
    await this.session?.end();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    if (this.session) {
      this.session.removeEventListener("end", this.ended);
      void this.session.end().catch(() => {});
    }
    for (const off of this.cleanup.splice(0)) off();
    this.engine.free();
  }

  private readonly ended = (): void => {
    for (const off of this.cleanup.splice(0)) off();
    this.session = null;
    this.mode = null;
    this.refSpace = null;
    this.blit = null;
    this.gl = null;
    const pending = this.captureWaiters.splice(0);
    for (const w of pending) w.reject(new Error("XR session ended"));
    this.engine.set_view(NONE, NONE);
    this.hideRig();
    this.last = 0;
    this.raf = requestAnimationFrame(this.tick);
    this.options.onSessionEnd?.();
  };

  private overrides(): Float32Array {
    const buf = this.bundle.memory.buffer;
    if (this.overrideView.buffer !== buf || this.overrideView.length === 0) {
      this.overrideView = new Float32Array(buf, this.engine.override_ptr(), this.engine.override_capacity() * OVERRIDE_LEN);
    }
    return this.overrideView;
  }

  private advance(now: number, frame?: XRFrame): string | undefined {
    const dt = this.last ? Math.min(now - this.last, 250) : 16.7;
    this.last = now;
    if (this.playing) this.time += dt / 1000;
    this.options.onFrame?.(dt / 1000, this, frame);
    const batch = this.messages.length ? this.messages.join("\n") : undefined;
    this.messages = [];
    if (batch) this.nodes.clear();
    return batch;
  }

  private readonly tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    const batch = this.advance(now);
    const [w, h] = sizeCanvas(this.canvas, this.options.maxPixelRatio ?? 2);
    this.after(this.engine.frame(this.time, w, h, 0, batch));
  };

  private readonly xrTick = (now: number, frame: XRFrame): void => {
    const session = frame.session;
    session.requestAnimationFrame(this.xrTick);
    const pose = this.refSpace && frame.getViewerPose(this.refSpace);
    const layer = session.renderState.baseLayer;
    if ((this.options.rig ?? true) && this.refSpace) this.updateRig(frame, this.refSpace);
    let batch = this.advance(now, frame);
    if (!pose || !layer || !this.blit) return;
    let missing = 0;
    for (const view of pose.views) {
      const vp = layer.getViewport(view);
      if (!vp || vp.width < 1 || vp.height < 1) continue;
      if (this.canvas.width !== vp.width || this.canvas.height !== vp.height) {
        this.canvas.width = vp.width;
        this.canvas.height = vp.height;
      }
      this.engine.set_view(view.transform.inverse.matrix, view.projectionMatrix);
      missing |= this.engine.frame(this.time, vp.width, vp.height, 0, batch);
      batch = undefined;
      this.blit.draw(this.canvas, layer.framebuffer, vp);
    }
    this.stats.views = pose.views.length;
    this.stats.xrFrames++;
    this.after(missing);
    this.fulfillSnapshots(layer);
  };

  /** Read the layer after this frame's blits and resolve {@link XRPlayer.snapshot} waiters. */
  private fulfillSnapshots(layer: XRWebGLLayer): void {
    const waiters = this.captureWaiters;
    if (!waiters.length || !this.gl) return;
    this.captureWaiters = [];
    try {
      const url = this.layerPng(layer);
      for (const w of waiters) w.resolve(url);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      for (const w of waiters) w.reject(err);
    }
  }

  /** PNG of the XR layer's framebuffer, origin at the top left. */
  private layerPng(layer: XRWebGLLayer): string {
    const gl = this.gl!;
    const w = layer.framebufferWidth;
    const h = layer.framebufferHeight;
    if (w < 1 || h < 1) throw new Error("XR layer has no framebuffer");
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    const src = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src);
    const data = new Uint8ClampedArray(w * h * 4);
    const stride = w * 4;
    for (let y = 0; y < h; y++) data.set(src.subarray((h - 1 - y) * stride, (h - y) * stride), y * stride);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("could not encode the XR frame");
    ctx.putImageData(new ImageData(data, w, h), 0, 0);
    return canvas.toDataURL("image/png");
  }

  /** The index of rig node `id` (cached), or -1. */
  private node(id: string): number {
    let i = this.nodes.get(id);
    if (i === undefined) {
      i = this.engine.node_index(id);
      this.nodes.set(id, i);
    }
    return i;
  }

  /**
   * Place the rig nodes from this frame's input sources and show the tracked
   * ones. Visibility goes through `add` patches (`replace` fails once the
   * document omits a default `visible: true`), sent only on changes.
   */
  private updateRig(frame: XRFrame, space: XRReferenceSpace): void {
    const recs = this.records;
    let n = 0;
    const visible = new Set<string>();
    let controllers = 0;
    let hands = 0;
    for (const source of frame.session.inputSources) {
      const h = source.handedness;
      if (h !== "left" && h !== "right") continue;
      if (source.hand) {
        const group = xrNodeId.hand(h);
        if (this.node(group) < 0) continue;
        let tracked = false;
        for (const joint of XR_HAND_JOINTS) {
          const jointSpace = source.hand.get(joint);
          const pose = jointSpace && frame.getJointPose?.(jointSpace, space);
          const node = this.node(xrNodeId.joint(h, joint));
          if (!pose || node < 0) continue;
          n = writePose(recs, n, node, pose.transform, pose.radius ?? 0.008);
          tracked = true;
        }
        if (tracked) {
          visible.add(group);
          hands++;
        }
        continue;
      }
      controllers++;
      const ray = frame.getPose(source.targetRaySpace, space);
      const rayNode = this.node(xrNodeId.ray(h));
      if (ray && rayNode >= 0) {
        n = writePose(recs, n, rayNode, ray.transform);
        visible.add(xrNodeId.ray(h));
      }
      const grip = source.gripSpace && frame.getPose(source.gripSpace, space);
      const gripNode = this.node(xrNodeId.grip(h));
      if (grip && gripNode >= 0) {
        n = writePose(recs, n, gripNode, grip.transform);
        visible.add(xrNodeId.grip(h));
      }
    }
    if (n) this.setTransforms(recs, n);
    for (const id of visible) if (!this.shown.has(id)) this.patch({ op: "add", path: `/nodes/${id}/visible`, value: true });
    for (const id of this.shown) if (!visible.has(id)) this.patch({ op: "add", path: `/nodes/${id}/visible`, value: false });
    this.shown = visible;
    this.stats.controllers = controllers;
    this.stats.hands = hands;
  }

  /** Hide every rig node and drop its overrides (session over). */
  private hideRig(): void {
    for (const id of this.shown) this.patch({ op: "add", path: `/nodes/${id}/visible`, value: false });
    this.shown.clear();
    let n = 0;
    for (const h of HANDS) {
      for (const id of [xrNodeId.ray(h), xrNodeId.grip(h), ...XR_HAND_JOINTS.map((j) => xrNodeId.joint(h, j))]) {
        const i = this.node(id);
        if (i >= 0) n = writeClear(this.records, n, i);
      }
    }
    if (n) this.setTransforms(this.records, n);
  }

  /** Stats, errors and on-demand fonts/textures/models after a frame. */
  private after(missing: number): void {
    if (this.statsView.buffer !== this.bundle.memory.buffer || this.statsView.length === 0) {
      this.statsView = new Float32Array(this.bundle.memory.buffer, this.engine.stats_ptr(), 9);
    }
    const s = this.statsView;
    this.stats.drawCalls = s[0];
    this.stats.instances = s[1];
    this.stats.rejected = s[6];
    if (s[6] > this.rejectedSeen) {
      this.rejectedSeen = s[6];
      this.options.onError?.(this.engine.last_error());
    }
    const fonts = missing & ~(TEXTURES_MISSING | MODELS_MISSING) & ~this.loadingFonts;
    if (fonts) this.loadFonts(fonts);
    if (missing & TEXTURES_MISSING) this.loadTextures();
    if (missing & MODELS_MISSING) this.loadModels();
  }

  private fail = (what: string) => (e: unknown) => this.options.onError?.(`could not load ${what}: ${e}`);

  private fetchBytes(src: string): Promise<ArrayBuffer> {
    return fetch(new URL(src, this.options.textureBase ?? document.baseURI).href).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
      return r.arrayBuffer();
    });
  }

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
        .catch(this.fail("font"));
    }
  }

  private loadModels(): void {
    for (const src of this.engine.missing_models().split("\n")) {
      if (!src || this.loading.has(`m${src}`)) continue;
      this.loading.add(`m${src}`);
      this.fetchBytes(src)
        .then((buf) => this.engine.load_model(src, new Uint8Array(buf)))
        .catch(this.fail(`model ${src}`));
    }
  }

  private loadTextures(): void {
    for (const line of this.engine.missing_textures().split("\n")) {
      if (!line || this.loading.has(`t${line}`)) continue;
      this.loading.add(`t${line}`);
      const [name, src] = line.split("\t");
      this.fetchBytes(src)
        .then((buf) => createImageBitmap(new Blob([buf]), { premultiplyAlpha: "none", colorSpaceConversion: "none" }))
        .then((bitmap) => {
          const n = TEXTURE_EDGE;
          const ctx = new OffscreenCanvas(n, n).getContext("2d")!;
          ctx.drawImage(bitmap, 0, 0, n, n);
          bitmap.close();
          this.engine.load_texture(name, n, n, new Uint8Array(ctx.getImageData(0, 0, n, n).data.buffer));
        })
        .catch(this.fail(`texture ${name}`));
    }
  }
}

export interface XRButtonOptions {
  /** Button text outside XR (default "Enter VR" / "Enter AR"). */
  label?: string;
  /** Skip the default inline styles (position it yourself). */
  unstyled?: boolean;
  /** Called when the session cannot start (default: console.error). */
  onError?: (message: string) => void;
}

function xrButton(player: XRPlayer, mode: XRMode, options: XRButtonOptions): HTMLButtonElement {
  const button = document.createElement("button");
  const kind = mode === "immersive-ar" ? "AR" : "VR";
  const enterLabel = options.label ?? `Enter ${kind}`;
  if (!options.unstyled) {
    Object.assign(button.style, {
      position: "absolute",
      bottom: "20px",
      left: "50%",
      transform: "translateX(-50%)",
      padding: "12px 20px",
      border: "1px solid #fff",
      borderRadius: "6px",
      background: "rgba(0, 0, 0, 0.5)",
      color: "#fff",
      font: "600 13px system-ui, sans-serif",
      cursor: "pointer",
      zIndex: "999",
    });
  }
  button.disabled = true;
  button.textContent = `Checking ${kind}...`;
  const idle = () => {
    button.textContent = enterLabel;
  };
  void isXRSupported(mode).then((ok) => {
    button.disabled = !ok;
    if (ok) idle();
    else button.textContent = window.isSecureContext ? `${kind} not supported` : `${kind} needs HTTPS`;
  });
  button.addEventListener("click", () => {
    if (player.session) {
      void player.exit();
      return;
    }
    player
      .enter(mode)
      .then((session) => {
        button.textContent = `Exit ${kind}`;
        session.addEventListener("end", idle, { once: true });
      })
      .catch((e) => {
        idle();
        (options.onError ?? console.error)(`could not start ${kind}: ${e}`);
      });
  });
  return button;
}

/** A button that enters and exits `immersive-vr` (disabled when unsupported). Append it yourself. */
export function VRButton(player: XRPlayer, options: XRButtonOptions = {}): HTMLButtonElement {
  return xrButton(player, "immersive-vr", options);
}

/**
 * A button that enters and exits `immersive-ar`. Use a scene with a
 * transparent background (`defineXRScene(scene, { passthrough: true })`) so
 * the room shows through.
 */
export function ARButton(player: XRPlayer, options: XRButtonOptions = {}): HTMLButtonElement {
  return xrButton(player, "immersive-ar", options);
}
