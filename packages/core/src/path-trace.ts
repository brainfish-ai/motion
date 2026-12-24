/**
 * @motion-sdk/core/path-trace: path-traced stills of a scene on the CPU, in
 * Node or the browser, with no GPU, canvas or DOM.
 *
 * ```ts
 * import { renderPathTracedPng } from "@motion-sdk/core/path-trace";
 * const png = await renderPathTracedPng(scene, { width: 512, height: 512, samples: 64 });
 * await writeFile("still.png", png);
 * ```
 *
 * It is the native path tracer's integrator compiled to its own wasm bundle
 * (`path-trace`), loaded on first use; the player bundles never include it.
 * The background lights the scene, bounces follow the GGX/Lambert material
 * model and the result is tone mapped like the raster output. Every pixel
 * seeds its own random numbers, so the same scene and options give the same
 * pixels on every machine.
 *
 * Tracing runs on the calling thread. In a browser, call it from a Worker
 * for large stills or high sample counts.
 */
import type { Scene } from "@motion-sdk/scene";

export type { Scene };

export type Vec3 = [number, number, number];

export interface PathTraceOptions {
  /** Output width in pixels, 1 to 8192. Default: the scene's `canvas.width`. */
  width?: number;
  /** Output height in pixels, 1 to 8192. Default: the scene's `canvas.height`. */
  height?: number;
  /**
   * Samples per pixel, 1 to 65536. The first is the pixel centre, the rest
   * are jittered for anti-aliasing; more is smoother and slower. Default 16.
   */
  samples?: number;
  /** Bounces per path, 1 to 64. 1 is direct background light only. Default 4. */
  bounces?: number;
  /** Scene time in seconds (timeline, camera moves, paths). Default 0. */
  time?: number;
  /** Replace parts of the scene's camera at `time`; missing fields keep the scene's. */
  camera?: {
    position?: Vec3;
    target?: Vec3;
    /** Vertical field of view in degrees, between 0 and 180. */
    fov?: number;
  };
  /**
   * Where to load the path-trace wasm from (bytes, a URL or a Response).
   * Default: next to this module (fetched in browsers, read from disk in
   * Node). Only the first call's value is used.
   */
  wasm?: BufferSource | URL | Response | string;
}

/** A traced still. */
export interface PathTracedImage {
  width: number;
  height: number;
  /** sRGB RGBA8, row 0 at the top, `width * height * 4` bytes, fully opaque. */
  data: Uint8Array;
}

interface Still {
  readonly width: number;
  readonly height: number;
  rgba(): Uint8Array;
  png(): Uint8Array;
  free(): void;
}
type Render = (
  scene: string,
  width: number,
  height: number,
  samples: number,
  bounces: number,
  time: number,
  camera: Float32Array,
) => Still;
interface PathTraceModule {
  default(init?: { module_or_path: NonNullable<PathTraceOptions["wasm"]> }): Promise<unknown>;
  render: Render;
}
let loaded: Promise<Render> | undefined;

async function load(wasm: PathTraceOptions["wasm"]): Promise<Render> {
  // @ts-ignore: built by scripts/build-wasm.sh, so absent where only types are checked.
  const mod = (await import("../wasm/path-trace/motion_sdk.js")) as PathTraceModule;
  let source = wasm;
  const node = !!(globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node;
  if (source === undefined && node && typeof window === "undefined") {
    // A variable specifier keeps bundlers from pulling `fs` into browser builds.
    const fs = "node:fs/promises";
    const { readFile } = (await import(/* @vite-ignore */ fs)) as { readFile(path: URL): Promise<Uint8Array<ArrayBuffer>> };
    source = await readFile(new URL("../wasm/path-trace/motion_sdk_bg.wasm", import.meta.url));
  }
  await mod.default(source === undefined ? undefined : { module_or_path: source });
  return mod.render;
}

async function trace<T>(scene: Scene | object | string, options: PathTraceOptions, read: (still: Still) => T): Promise<T> {
  for (const key of ["width", "height", "samples", "bounces"] as const) {
    const v = options[key];
    // wasm-bindgen would truncate fractions and wrap negatives silently.
    if (v !== undefined && !(Number.isInteger(v) && v > 0)) throw new RangeError(`${key} must be a positive integer, got ${v}`);
  }
  if (loaded === undefined) {
    loaded = load(options.wasm);
    // A failed load (wrong path, no network) can be retried with other options.
    loaded.catch(() => (loaded = undefined));
  }
  const render = await loaded;
  const json = typeof scene === "string" ? scene : JSON.stringify(scene);
  const cam = options.camera;
  // [px, py, pz, tx, ty, tz, fov]; NaN keeps the scene's value.
  const camera = cam
    ? new Float32Array([...(cam.position ?? [NaN, NaN, NaN]), ...(cam.target ?? [NaN, NaN, NaN]), cam.fov ?? NaN])
    : new Float32Array();
  const still = render(
    json,
    options.width ?? 0,
    options.height ?? 0,
    options.samples ?? 16,
    options.bounces ?? 4,
    options.time ?? 0,
    camera,
  );
  try {
    return read(still);
  } finally {
    still.free();
  }
}

/**
 * Path trace `scene` (a typed object, any parsed JSON, or JSON text) into
 * RGBA pixels. Rejects with one line per error (`code /path: message (fix:
 * ...)`) when the scene does not parse, or when an option is out of range;
 * validator warnings never block a render (see `@motion-sdk/core/validate`).
 */
export function renderPathTraced(scene: Scene | object | string, options: PathTraceOptions = {}): Promise<PathTracedImage> {
  return trace(scene, options, (s) => ({ width: s.width, height: s.height, data: s.rgba() }));
}

/** {@link renderPathTraced}, encoded as a PNG file (sRGB, 8-bit RGBA). */
export function renderPathTracedPng(scene: Scene | object | string, options: PathTraceOptions = {}): Promise<Uint8Array> {
  return trace(scene, options, (s) => s.png());
}
