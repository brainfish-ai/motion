/**
 * @motion-sdk/core/physics: live per-frame rigid body physics for games.
 *
 * ```ts
 * import { loadPhysics } from "@motion-sdk/core/physics";
 * const physics = await loadPhysics();
 * const world = physics.createWorld();
 * world.plane([0, 1, 0], 0, { material: { restitution: 0.75, friction: 0.65 } });
 * const ball = world.sphere(0.0335, {
 *   kind: "dynamic", mass: 0.0577, inertiaFactor: 0.55,
 *   drag: "tennis", lift: "tennis", position: [0, 1, 10], velocity: [0, 4, -24],
 * });
 * world.step(dt); // fixed 240 Hz ticks, whatever the frame rate
 * const state = world.state(ball); // position, velocity, spin, interpolated
 * ```
 *
 * Spheres and boxes can be dynamic. Dynamic boxes are rigid bodies with
 * their own box inertia; ones that come to rest fall asleep and stay exactly
 * still until something moving touches them or you move or push them.
 *
 * It is a separate wasm bundle (`live`) loaded on first use, so player bundles
 * never include it. The simulation has no clock and no randomness: the same
 * calls in the same order give the same bits, in the browser and natively.
 * Units are metres, kilograms, seconds and radians per second.
 *
 * Ball aerodynamics (`"tennis"` drag and lift) follow the fits to tennis ball
 * wind tunnel data in Stepanek, Am. J. Phys. 56, 138 (1988), as reviewed by
 * Cross and Lindsey, Sports Engineering 17, 89 (2014). Impacts use the grip
 * and slip model of Brody (Am. J. Phys. 52, 981, 1984) and Cross (Am. J.
 * Phys. 70, 1093, 2002). Boxes are solved by sequential impulses with warm
 * starting (Catto, "Iterative dynamics with temporal coherence", 2005).
 */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

/**
 * Contacts with a dynamic box use the lower restitution and the geometric mean
 * of the friction of the two bodies, and ignore the other two fields.
 */
export interface Material {
  /** Normal speed kept by a bounce, 0 to 1. */
  restitution?: number;
  /** Restitution lost per m/s of impact speed above 7 m/s. */
  restitutionFalloff?: number;
  /** Sliding friction coefficient. */
  friction?: number;
  /** Tangential speed reversed when the ball grips the surface. */
  tangentialRestitution?: number;
}

/** `"tennis"` uses the measured fits; a number is a constant coefficient. */
export type Coefficient = "none" | "tennis" | number;

export interface BodyOptions {
  /** `static` colliders never move, `kinematic` ones move only when you move them. */
  kind?: "static" | "kinematic" | "dynamic";
  position?: Vec3;
  rotation?: Quat;
  velocity?: Vec3;
  /** Angular velocity in rad/s. */
  spin?: Vec3;
  mass?: number;
  /** I / (m r²) of a sphere: 0.4 solid, 0.55 tennis ball, 0.667 thin shell. Boxes ignore it. */
  inertiaFactor?: number;
  material?: Material;
  drag?: Coefficient;
  lift?: Coefficient;
  /** Fraction of spin lost per second in flight. */
  spinDecay?: number;
  enabled?: boolean;
}

export type Shape =
  | { sphere: { radius: number } }
  /** Points with `dot(normal, p) >= offset` are above the plane. */
  | { plane: { normal: Vec3; offset: number } }
  | { box: { half: Vec3 } }
  /** Axis along local +Y. */
  | { capsule: { radius: number; halfHeight: number } }
  /** A net in the XY plane, sagging from `postHeight` to `centerHeight`. */
  | { net: { halfWidth: number; centerHeight: number; postHeight: number } };

export interface BodyState {
  position: Vec3;
  velocity: Vec3;
  spin: Vec3;
  rotation: Quat;
  /** Position between the last two ticks, for smooth rendering. */
  interpolated: Vec3;
  /** A dynamic box at rest that is no longer simulated. */
  asleep: boolean;
}

export type Surface = "plane" | "box" | "capsule" | "sphere" | "net" | "netCord";

export interface Contact {
  /** Simulation time of the contact in seconds. */
  time: number;
  /**
   * The dynamic body that hit. Impacts involving a dynamic box name a box
   * (the faster of two), and `surface` is the shape of `other`. They are
   * reported when a contact starts faster than about 0.4 m/s, not while resting.
   */
  body: number;
  other: number;
  surface: Surface;
  point: Vec3;
  normal: Vec3;
  /** Approach speed along the normal. */
  speed: number;
  /** Velocity after the response. */
  velocity: Vec3;
  spin: Vec3;
}

export interface RayHit {
  body: number;
  distance: number;
  point: Vec3;
  normal: Vec3;
}

export interface Strike {
  /** The struck surface's outward normal (a racket face), any length. */
  normal: Vec3;
  /** Velocity of the striking surface at the contact point. */
  velocity?: Vec3;
  material: Material;
}

export interface StrikeResult {
  impulse: Vec3;
  /** Closing speed along the normal. */
  speed: number;
  /** Whether the ball gripped the surface rather than sliding across it. */
  gripped: boolean;
}

export interface PredictOptions {
  position?: Vec3;
  velocity?: Vec3;
  spin?: Vec3;
  /** Seconds to look ahead. Default 3. */
  maxTime?: number;
  /** Stop after this many floor bounces. Default 2. */
  maxBounces?: number;
  /** Keep every n-th tick. Default 4. */
  sampleEvery?: number;
}

export interface Sample {
  /** Seconds after the start of the prediction. */
  time: number;
  position: Vec3;
  velocity: Vec3;
  spin: Vec3;
}

export interface Prediction {
  samples: Sample[];
  contacts: Contact[];
}

export interface WorldConfig {
  /** Default [0, -9.81, 0]. */
  gravity?: Vec3;
  airDensity?: number;
  wind?: Vec3;
  /** Fixed tick in seconds. Default 1/240. */
  step?: number;
  /** Most ticks one `step` may run before it drops time. Default 60. */
  maxSubsteps?: number;
}

export interface PhysicsWorld {
  add(shape: Shape, options?: BodyOptions): number;
  sphere(radius: number, options?: BodyOptions): number;
  plane(normal: Vec3, offset: number, options?: BodyOptions): number;
  box(half: Vec3, options?: BodyOptions): number;
  capsule(radius: number, halfHeight: number, options?: BodyOptions): number;
  net(net: { halfWidth: number; centerHeight: number; postHeight: number }, options?: BodyOptions): number;
  remove(id: number): void;
  enable(id: number, enabled: boolean): void;
  state(id: number): BodyState | undefined;
  setState(id: number, state: Partial<Pick<BodyState, "position" | "velocity" | "spin" | "rotation">>): void;
  /** An impulse in N·s at a world point (default: the centre of mass). */
  applyImpulse(id: number, impulse: Vec3, at?: Vec3): void;
  /** Hit a sphere with a moving surface, such as a racket face. */
  strike(id: number, strike: Strike): StrikeResult;
  /** Advance by a frame time; returns the fixed ticks run. */
  step(dt: number): number;
  /** Contacts since the last call. */
  contacts(): Contact[];
  raycast(origin: Vec3, direction: Vec3, maxDistance: number, ignore?: number): RayHit | null;
  /** Integrate a dynamic sphere forward against the static colliders, without changing the world. */
  predict(id: number, options?: PredictOptions): Prediction;
  readonly time: number;
  /** Fraction of a tick left over after the last `step`. */
  readonly alpha: number;
  /** A hash of the whole state, for replay checks. */
  hash(): string;
  free(): void;
}

export interface Physics {
  createWorld(config?: WorldConfig): PhysicsWorld;
}

/** Where to load the wasm from. Default: next to this module. */
export type WasmSource = BufferSource | URL | Response | string;

interface RawWorld {
  add(d: Float64Array): number;
  remove(id: number): void;
  enable(id: number, enabled: boolean): void;
  state(id: number): Float64Array;
  set_state(id: number, s: Float64Array): void;
  apply_impulse(id: number, args: Float64Array): void;
  strike(id: number, args: Float64Array): Float64Array;
  step(dt: number): number;
  take_contacts(): Float64Array;
  raycast(args: Float64Array, ignore: number): Float64Array;
  predict(id: number, from: Float64Array, maxTime: number, maxBounces: number, every: number): Float64Array;
  time(): number;
  alpha(): number;
  hash(): string;
  free(): void;
}

interface LiveModule {
  default(init?: { module_or_path: WasmSource }): Promise<unknown>;
  LiveWorld: new (config: Float64Array) => RawWorld;
}

const SURFACES: Surface[] = ["plane", "box", "capsule", "sphere", "net", "netCord"];
const CONTACT_LEN = 17;

const vec = (a: Float64Array, i: number): Vec3 => [a[i]!, a[i + 1]!, a[i + 2]!];

function describe(shape: Shape, o: BodyOptions): Float64Array {
  let head: number[];
  if ("sphere" in shape) head = [0, shape.sphere.radius, 0, 0, 0];
  else if ("plane" in shape) head = [1, ...shape.plane.normal, shape.plane.offset];
  else if ("box" in shape) head = [2, ...shape.box.half, 0];
  else if ("capsule" in shape) head = [3, shape.capsule.radius, shape.capsule.halfHeight, 0, 0];
  else head = [4, shape.net.halfWidth, shape.net.centerHeight, shape.net.postHeight, 0];
  const coefficient = (c: Coefficient | undefined): [number, number] =>
    c === undefined || c === "none" ? [0, 0] : c === "tennis" ? [2, 0] : [1, c];
  const m = o.material ?? {};
  const d = new Float64Array([
    o.kind === "dynamic" ? 2 : o.kind === "kinematic" ? 1 : 0,
    ...head,
    ...(o.position ?? [0, 0, 0]),
    ...(o.rotation ?? [0, 0, 0, 1]),
    ...(o.velocity ?? [0, 0, 0]),
    ...(o.spin ?? [0, 0, 0]),
    o.mass ?? 1,
    o.inertiaFactor ?? 0.4,
    m.restitution ?? 0.75,
    m.restitutionFalloff ?? 0,
    m.friction ?? 0.6,
    m.tangentialRestitution ?? 0.1,
    ...coefficient(o.drag),
    ...coefficient(o.lift),
    o.spinDecay ?? 0,
    o.enabled === false ? 0 : 1,
  ]);
  if (d.some((v) => !Number.isFinite(v))) throw new RangeError("physics body values must be finite");
  return d;
}

function contactAt(a: Float64Array, i: number): Contact {
  return {
    time: a[i]!,
    body: a[i + 1]!,
    other: a[i + 2]!,
    surface: SURFACES[a[i + 3]!]!,
    point: vec(a, i + 4),
    normal: vec(a, i + 7),
    speed: a[i + 10]!,
    velocity: vec(a, i + 11),
    spin: vec(a, i + 14),
  };
}

class World implements PhysicsWorld {
  #raw: RawWorld;

  constructor(raw: RawWorld) {
    this.#raw = raw;
  }

  add(shape: Shape, options: BodyOptions = {}): number {
    const id = this.#raw.add(describe(shape, options));
    if (id < 0) throw new Error("invalid physics body");
    return id;
  }
  sphere(radius: number, options?: BodyOptions): number {
    return this.add({ sphere: { radius } }, options);
  }
  plane(normal: Vec3, offset: number, options?: BodyOptions): number {
    return this.add({ plane: { normal, offset } }, options);
  }
  box(half: Vec3, options?: BodyOptions): number {
    return this.add({ box: { half } }, options);
  }
  capsule(radius: number, halfHeight: number, options?: BodyOptions): number {
    return this.add({ capsule: { radius, halfHeight } }, options);
  }
  net(net: { halfWidth: number; centerHeight: number; postHeight: number }, options?: BodyOptions): number {
    return this.add({ net }, options);
  }
  remove(id: number): void {
    this.#raw.remove(id);
  }
  enable(id: number, enabled: boolean): void {
    this.#raw.enable(id, enabled);
  }
  state(id: number): BodyState | undefined {
    const s = this.#raw.state(id);
    if (s.length === 0) return undefined;
    return {
      position: vec(s, 0),
      velocity: vec(s, 3),
      spin: vec(s, 6),
      rotation: [s[9]!, s[10]!, s[11]!, s[12]!],
      interpolated: vec(s, 13),
      asleep: s[16] === 1,
    };
  }
  setState(id: number, state: Partial<Pick<BodyState, "position" | "velocity" | "spin" | "rotation">>): void {
    const keep = [NaN, NaN, NaN];
    this.#raw.set_state(
      id,
      new Float64Array([
        ...(state.position ?? keep),
        ...(state.velocity ?? keep),
        ...(state.spin ?? keep),
        ...(state.rotation ?? [NaN, NaN, NaN, NaN]),
      ]),
    );
  }
  applyImpulse(id: number, impulse: Vec3, at?: Vec3): void {
    this.#raw.apply_impulse(id, new Float64Array([...impulse, ...(at ?? [])]));
  }
  strike(id: number, { normal, velocity = [0, 0, 0], material }: Strike): StrikeResult {
    const out = this.#raw.strike(
      id,
      new Float64Array([
        ...normal,
        ...velocity,
        material.restitution ?? 0.75,
        material.friction ?? 0.6,
        material.tangentialRestitution ?? 0.1,
      ]),
    );
    return { impulse: vec(out, 0), speed: out[3]!, gripped: out[4] === 1 };
  }
  step(dt: number): number {
    return this.#raw.step(dt);
  }
  contacts(): Contact[] {
    const a = this.#raw.take_contacts();
    const out: Contact[] = [];
    for (let i = 0; i < a.length; i += CONTACT_LEN) out.push(contactAt(a, i));
    return out;
  }
  raycast(origin: Vec3, direction: Vec3, maxDistance: number, ignore = -1): RayHit | null {
    const a = this.#raw.raycast(new Float64Array([...origin, ...direction, maxDistance]), ignore);
    return a.length === 0 ? null : { body: a[0]!, distance: a[1]!, point: vec(a, 2), normal: vec(a, 5) };
  }
  predict(id: number, o: PredictOptions = {}): Prediction {
    const now = o.position || o.velocity || o.spin ? this.state(id) : undefined;
    const from = now
      ? new Float64Array([...(o.position ?? now.position), ...(o.velocity ?? now.velocity), ...(o.spin ?? now.spin)])
      : new Float64Array();
    const a = this.#raw.predict(id, from, o.maxTime ?? 3, o.maxBounces ?? 2, o.sampleEvery ?? 4);
    const samples: Sample[] = [];
    const contacts: Contact[] = [];
    let i = 2;
    for (let n = 0; n < a[0]!; n++, i += 10) {
      samples.push({ time: a[i]!, position: vec(a, i + 1), velocity: vec(a, i + 4), spin: vec(a, i + 7) });
    }
    for (let n = 0; n < a[1]!; n++, i += CONTACT_LEN) contacts.push(contactAt(a, i));
    return { samples, contacts };
  }
  get time(): number {
    return this.#raw.time();
  }
  get alpha(): number {
    return this.#raw.alpha();
  }
  hash(): string {
    return this.#raw.hash();
  }
  free(): void {
    this.#raw.free();
  }
}

let loaded: Promise<Physics> | undefined;

async function load(source: WasmSource | undefined): Promise<Physics> {
  // @ts-ignore: built by scripts/build-wasm.sh, so absent where only types are checked.
  const mod = (await import("../wasm/live/motion_sdk.js")) as LiveModule;
  let wasm = source;
  const node = !!(globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node;
  if (wasm === undefined && node && typeof window === "undefined") {
    // A variable specifier keeps bundlers from pulling `fs` into browser builds.
    const fs = "node:fs/promises";
    const { readFile } = (await import(/* @vite-ignore */ fs)) as { readFile(path: URL): Promise<Uint8Array<ArrayBuffer>> };
    wasm = await readFile(new URL("../wasm/live/motion_sdk_bg.wasm", import.meta.url));
  }
  await mod.default(wasm === undefined ? undefined : { module_or_path: wasm });
  return {
    createWorld(c: WorldConfig = {}) {
      // NaN keeps the engine's default, so the defaults live in one place.
      const config = new Float64Array([
        ...(c.gravity ?? [NaN, NaN, NaN]),
        c.airDensity ?? NaN,
        ...(c.wind ?? [NaN, NaN, NaN]),
        c.step ?? NaN,
        c.maxSubsteps ?? NaN,
      ]);
      return new World(new mod.LiveWorld(config));
    },
  };
}

/** Load the live physics engine (once; later calls reuse it). */
export function loadPhysics(source?: WasmSource): Promise<Physics> {
  if (loaded === undefined) {
    loaded = load(source);
    loaded.catch(() => (loaded = undefined));
  }
  return loaded;
}
