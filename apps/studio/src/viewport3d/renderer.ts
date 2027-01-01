// Drives one engine player: patches changes in, draws only when something changed, and
// captures finished frames.

import { createPlayer, type PatchOp, type Player } from "@motion-sdk/core";
import type { Scene } from "@motion-sdk/scene";

type ValidatorBundle = { bundle?: { validate?: (json: string, finalDoc?: boolean) => string } };

function validateWithPlayer(player: Player, scene: SceneRecord): string[] {
  const run = (player as unknown as ValidatorBundle).bundle?.validate;
  if (!run) return [];
  try {
    const raw = run(JSON.stringify(scene), false);
    const parsed = JSON.parse(raw) as { issues?: { severity?: string; path?: string; message?: string }[] };
    return (parsed.issues ?? [])
      .filter((issue) => issue.severity === "error")
      .map((issue) => (issue.path ? `${issue.path}: ${issue.message ?? "invalid scene"}` : (issue.message ?? "invalid scene")));
  } catch {
    return [];
  }
}

/** Engine internals the on-demand loop needs; absent ones leave it drawing continuously. */
interface Loop {
  raf?: number;
  tick?: FrameRequestCallback;
}

type SceneRecord = Record<string, unknown>;

/** Equality as JSON would see it. Shared values, such as cached mesh data, are not walked. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as SceneRecord, b as SceneRecord];
  const keys = (o: SceneRecord) => Object.keys(o).filter((key) => o[key] !== undefined);
  const own = keys(left);
  return own.length === keys(right).length && own.every((key) => same(left[key], right[key]));
}

const SECTIONS = ["materials", "nodes"] as const;

/** RFC 6902 operations that turn `before` into `after`. Textures are named by content. */
export function diffScene(before: SceneRecord, after: SceneRecord): PatchOp[] {
  const ops: PatchOp[] = [];
  const escape = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");
  const compare = (path: string, a: Record<string, unknown>, b: Record<string, unknown>, equal: (x: unknown, y: unknown) => boolean) => {
    for (const key of Object.keys(a)) if (!(key in b)) ops.push({ op: "remove", path: `${path}/${escape(key)}` });
    for (const [key, value] of Object.entries(b)) {
      if (!(key in a)) ops.push({ op: "add", path: `${path}/${escape(key)}`, value } as PatchOp);
      else if (!equal(a[key], value)) ops.push({ op: "replace", path: `${path}/${escape(key)}`, value } as PatchOp);
    }
  };
  compare("/textures", (before.textures ?? {}) as SceneRecord, (after.textures ?? {}) as SceneRecord, () => true);
  for (const section of SECTIONS) {
    compare(`/${section}`, (before[section] ?? {}) as SceneRecord, (after[section] ?? {}) as SceneRecord, same);
  }
  for (const key of ["camera", "environment", "lighting", "post", "timeline"] as const) {
    if (!same(before[key], after[key])) {
      if (after[key] === undefined) ops.push({ op: "remove", path: `/${key}` });
      else if (before[key] === undefined) ops.push({ op: "add", path: `/${key}`, value: after[key] } as PatchOp);
      else ops.push({ op: "replace", path: `/${key}`, value: after[key] } as PatchOp);
    }
  }
  if (!same(before.shots, after.shots)) {
    if (after.shots === undefined) ops.push({ op: "remove", path: "/shots" });
    else if (before.shots === undefined) ops.push({ op: "add", path: "/shots", value: after.shots } as PatchOp);
    else ops.push({ op: "replace", path: "/shots", value: after.shots } as PatchOp);
  }
  return ops;
}

/** Content the engine must fetch before a frame is complete. */
export function assetsOf(scene: SceneRecord) {
  const all = Object.entries((scene.textures ?? {}) as Record<string, { src: string; size?: number }>);
  // The engine draws gradients and procedural patterns itself, so they never count as loaded.
  const images = all.filter(([, texture]) => !/^(linear|radial)-gradient\(|^(paper|watercolor|bristle)\(/.test(texture.src));
  const textures = images.map(([name]) => name);
  const large = images.filter(([, texture]) => (texture.size ?? 0) > 1024).map(([name]) => name);
  const edge = Math.max(0, ...images.map(([, texture]) => texture.size ?? 0));
  const models = Object.values((scene.nodes ?? {}) as Record<string, { mesh?: { geometry?: { model?: { src: string } } } }>)
    .map((n) => n.mesh?.geometry?.model?.src)
    .filter((src): src is string => !!src);
  return { textures, models, large, edge };
}

/** Frames to wait for images and meshes before drawing without them. */
const MAX_WAIT_FRAMES = 600;

/** Wasm start-up is not reentrant, so players are created one at a time. */
let starting: Promise<unknown> = Promise.resolve();

export interface RendererOptions {
  maxPixelRatio?: number;
  onError?: (message: string) => void;
}

export class SceneRenderer {
  private current: SceneRecord;
  private readonly textures = new Set<string>();
  private readonly models = new Set<string>();
  private frames = 0;
  private running = true;
  private waiters: (() => void)[] = [];
  private captures: ((url: string) => void)[] = [];
  private errors = 0;
  private waited = 0;
  /** Downloads the engine repeats after the edge its large textures share grows. */
  private reloads = 0;
  private edge = 0;
  private readonly large = new Set<string>();
  private gpu = "";
  private destroyed = false;

  private constructor(
    private player: Player,
    scene: SceneRecord,
    private readonly onError?: (message: string) => void,
  ) {
    this.current = scene;
    this.track(scene);
  }

  static async create(canvas: HTMLCanvasElement, scene: Scene, options: RendererOptions = {}): Promise<SceneRenderer> {
    let renderer: SceneRenderer | null = null;
    const create = () =>
      createPlayer(canvas, scene, {
        backend: "webgl2",
        autoplay: false,
        audio: false,
        trackScroll: false,
        authoring: true,
        print: false,
        physics: false,
        outdoor: false,
        splats: false,
        maxPixelRatio: options.maxPixelRatio ?? 1.5,
        fontBase: `${import.meta.env.BASE_URL}fonts/`,
        onError: (message) => (renderer ? renderer.report(message) : options.onError?.(message)),
        onFrame: () => renderer?.onFrame(),
      });
    const next = starting.then(create, create);
    starting = next.catch(() => undefined);
    const player = await next;
    renderer = new SceneRenderer(player, scene as unknown as SceneRecord, options.onError);
    renderer.wake(3);
    return renderer;
  }

  private report(message: string) {
    if (!/^could not load font/i.test(message)) {
      this.errors++;
    }
    this.onError?.(message);
  }

  private track(scene: SceneRecord) {
    const { textures, models, large, edge } = assetsOf(scene);
    if (edge > this.edge) {
      this.reloads += this.large.size;
      this.edge = edge;
    }
    large.forEach((t) => this.large.add(t));
    textures.forEach((t) => this.textures.add(t));
    models.forEach((m) => this.models.add(m));
  }

  /** False once everything arrived, or a load failed and will not arrive. */
  private get loading() {
    if (this.errors > 0 || this.waited > MAX_WAIT_FRAMES) return false;
    return this.player.texturesLoaded < this.textures.size + this.reloads || this.player.modelsLoaded < this.models.size;
  }

  private onFrame() {
    // Pipeline failures only show up here, never as rejected patches.
    const gpu = this.player.gpuError();
    if (gpu && gpu !== this.gpu) {
      this.gpu = gpu;
      this.report(gpu);
    }
    const loading = this.loading;
    this.waited = loading ? this.waited + 1 : 0;
    // A patch is applied by the frame that draws it, so one draw is enough to capture.
    if (this.captures.length && !loading) {
      this.frames = Math.min(this.frames, 1);
      const waiting = this.captures.splice(0);
      // The engine draws after this callback, so read the canvas once its frame is done.
      queueMicrotask(() => {
        const url = this.player.canvas.toDataURL("image/png");
        waiting.forEach((resolve) => resolve(url));
      });
    }
    if (loading) return;
    this.frames = Math.max(0, this.frames - 1);
    if (this.frames === 0 && !this.captures.length) queueMicrotask(() => this.sleep());
  }

  private sleep() {
    const loop = this.player as unknown as Loop;
    if (this.running && this.frames === 0 && typeof loop.raf === "number") {
      cancelAnimationFrame(loop.raf);
      this.running = false;
    }
    this.waiters.splice(0).forEach((resolve) => resolve());
  }

  /** Draws at least `frames` more frames, and until new images and meshes are in. */
  wake(frames = 2) {
    if (this.destroyed) return;
    this.frames = Math.max(this.frames, frames);
    const loop = this.player as unknown as Loop;
    if (!this.running && loop.tick) {
      this.running = true;
      loop.raf = requestAnimationFrame(loop.tick);
    }
  }

  /** Moves the engine timeline clock (seconds) and draws the updated frame. */
  seek(seconds: number) {
    if (this.destroyed) return;
    this.player.seek(Math.max(0, seconds));
    this.wake(2);
  }

  /** Shows `scene`, patching only what changed. */
  update(scene: Scene) {
    if (this.destroyed) return;
    const given = scene as unknown as SceneRecord;
    // Textures are kept once sent: the engine would not reload one removed and added back.
    const next = { ...given, textures: { ...(this.current.textures as SceneRecord), ...(given.textures as SceneRecord) } };
    const ops = diffScene(this.current, next);
    if (!ops.length) return;
    const issues = validateWithPlayer(this.player, next);
    if (issues.length) {
      this.report(issues[0]);
      return;
    }
    this.current = next;
    this.track(next);
    this.player.patch(ops);
    this.wake(3);
  }

  /** Resolves once everything the scene uses has loaded and been drawn. */
  settled(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      this.wake(3);
    });
  }

  /** A PNG data URL of the current scene. */
  capture(): Promise<string> {
    return new Promise((resolve) => {
      this.captures.push(resolve);
      this.wake(2);
    });
  }

  get adapter() {
    return this.player.adapter();
  }

  /** Whether the GPU is emulated, where only a lighter preview keeps up. */
  get software() {
    return /swiftshader|llvmpipe|softpipe|software/i.test(this.adapter);
  }

  get drawCalls() {
    return this.player.stats.drawCalls;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    const canvas = this.player.canvas;
    this.player.destroy();
    // Frees the GL context now; browsers only allow a handful at once.
    canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
    this.waiters.splice(0).forEach((resolve) => resolve());
  }
}
