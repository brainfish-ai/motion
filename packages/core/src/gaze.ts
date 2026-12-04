/**
 * @motion-sdk/core/gaze: eyes (and a frame) that follow the pointer, touch or
 * phone tilt. Opt-in: a separate entry, so pages that never import it load
 * nothing extra.
 *
 * ```ts
 * import { createPlayer } from "@motion-sdk/core";
 * import { gazeControls } from "@motion-sdk/core/gaze";
 * import { gaze } from "./mona-lisa-eyes";
 * const player = await createPlayer(canvas, scene);
 * const eyes = gazeControls(player, canvas, gaze);
 * ```
 *
 * Desktop: the eyes follow the mouse anywhere over the page (relative to the
 * canvas centre). Mobile: they follow a finger on the canvas; a drag scrolls
 * the page as usual unless `touchAction: "none"` is set. Phone tilt is opt-in:
 * iOS asks for permission, so call `enableTilt()` from a tap.
 *
 * Motion is smoothed, with tiny saccades, occasional blinks (eyelid nodes) and
 * a gentle return to centre once nothing steers it (the mouse left the page,
 * or a finger was lifted). With a `head`, the eyes lead and the head turns,
 * nods and tilts after them on a critically damped spring. Nodes move through runtime overrides
 * (`Player.setTransforms`), which never change the scene document.
 */
import type { GazeLid, GazeTarget, GazeVec3, PointerGaze } from "@motion-sdk/scene/gaze";

export type { GazeEye, GazeHead, GazeLid, GazeTarget, PointerGaze } from "@motion-sdk/scene/gaze";

export interface GazeControlsOptions extends PointerGaze {
  /**
   * Where to listen for the mouse (default `window`, so the eyes follow the
   * pointer across the page). Touch is always read from `canvas`.
   */
  pointerTarget?: HTMLElement | Window;
  /** `touch-action` for the canvas while touch-following (default: unchanged, the page scrolls). */
  touchAction?: string;
  /** How far (in canvas half-sizes) the pointer must be for a full turn (default 1: the canvas edge). */
  reach?: number;
}

export interface GazeControls {
  /** Current smoothed gaze, each in -1..1 (x right, y down). */
  gaze(): { x: number; y: number };
  /** Current head turn in degrees (all 0 without a `head`). */
  head(): { yaw: number; pitch: number; roll: number };
  /** Point the eyes at a canvas-relative position, each -1..1. Counts as input. */
  lookAt(x: number, y: number): void;
  /** Ask for phone-tilt access (iOS shows a prompt; must be called from a tap) and follow it. */
  enableTilt(): Promise<"granted" | "denied" | "unsupported">;
  /** Stop following phone tilt. */
  disableTilt(): void;
  /** Blink once now. */
  blink(): void;
  /** Pause or resume following (the eyes ease back to centre when paused). */
  enabled: boolean;
  /** Stop listening and clear the overrides. */
  dispose(): void;
}

interface Driven {
  index: number;
  position: GazeVec3;
  rotation: GazeVec3;
  scale: GazeVec3;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const OVERRIDE_LEN = 10;

/**
 * One step of a critically damped spring toward `target` (exact for any
 * `dt`, so slow frames never overshoot or blow up). Returns [x, v].
 */
export function dampedStep(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const y = x - target;
  const k = v + omega * y;
  const e = Math.exp(-omega * dt);
  return [target + (y + k * dt) * e, (v - omega * k * dt) * e];
}

/** Make `gaze.eyes` follow the pointer over `canvas` on a live `player`. */
export function gazeControls(
  player: { nodeIndex(id: string): number; setTransforms(records: Float32Array, count?: number): void },
  canvas: HTMLElement,
  options: GazeControlsOptions,
): GazeControls {
  const o = {
    blinkEvery: options.blinkEvery ?? [2.6, 6.2],
    idleAfter: options.idleAfter ?? 2.5,
    saccade: options.saccade ?? 0.6,
    smoothing: options.smoothing ?? 0.12,
    reach: options.reach ?? 1,
  };
  const resolve = (t: GazeTarget): Driven => ({
    index: player.nodeIndex(t.node),
    position: t.position ?? [0, 0, 0],
    rotation: t.rotation ?? [0, 0, 0],
    scale: t.scale ?? [1, 1, 1],
  });
  const eyes = options.eyes.map((e) => ({ ...resolve(e), maxYaw: e.maxYaw ?? 12, maxPitch: e.maxPitch ?? 7 }));
  const tilt = options.tilt ? { ...resolve(options.tilt), maxYaw: options.tilt.maxYaw ?? 5, maxPitch: options.tilt.maxPitch ?? 3.5 } : null;
  const h = options.head;
  const head = h
    ? { ...resolve(h), maxYaw: h.maxYaw ?? 7, maxPitch: h.maxPitch ?? 4.5, maxRoll: h.maxRoll ?? 3, omega: 4 / Math.max(0.05, h.lag ?? 0.7) }
    : null;
  const lids = (options.lids ?? []).map((l: GazeLid) => ({ ...resolve(l), closed: l.closed ?? ([40, 0, 0] as GazeVec3), followDown: l.followDown ?? 0 }));
  const count = eyes.length + (tilt ? 1 : 0) + (head ? 1 : 0) + lids.length;
  const records = new Float32Array(count * OVERRIDE_LEN);

  // Target gaze from input (-1..1), smoothed eye gaze, head spring, saccade offset.
  let tx = 0, ty = 0;
  let gx = 0, gy = 0;
  let hx = 0, hy = 0, hvx = 0, hvy = 0;
  let sx = 0, sy = 0;
  let lastInput = -Infinity;
  // Something is steering the gaze right now: a mouse over the page or a finger down.
  let mouseIn = false;
  let nextSaccade = 1.5;
  let saccadeUntil = 0;
  // Blink: phase 0 open, closing/opening via `blinkT`.
  let blinkT = -1; // seconds into the blink, -1 = not blinking
  let nextBlink = rand(o.blinkEvery);
  let clock = 0;
  let enabled = true;
  let tiltOn = false;
  let tiltBase: { beta: number; gamma: number } | null = null;
  let tiltX = 0, tiltY = 0;
  const cleanups: (() => void)[] = [];

  function rand([a, b]: [number, number]) {
    return a + Math.random() * (b - a);
  }

  const setFromClient = (cx: number, cy: number) => {
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    tx = clamp(((cx - (r.left + r.width / 2)) / (r.width / 2)) / o.reach, -1, 1);
    ty = clamp(((cy - (r.top + r.height / 2)) / (r.height / 2)) / o.reach, -1, 1);
    lastInput = clock;
  };

  const listen = <K extends string>(target: EventTarget, type: K, fn: (e: PointerEvent) => void, opts?: AddEventListenerOptions) => {
    target.addEventListener(type, fn as EventListener, opts);
    cleanups.push(() => target.removeEventListener(type, fn as EventListener, opts));
  };
  const pointerTarget: EventTarget = options.pointerTarget ?? (typeof window !== "undefined" ? window : canvas);
  const touches = new Set<number>();
  // Mouse: follow everywhere. Touch/pen: follow while touching the canvas.
  listen(pointerTarget, "pointermove", (e) => {
    if (e.pointerType === "mouse") mouseIn = true;
    if (e.pointerType === "mouse" || touches.has(e.pointerId)) setFromClient(e.clientX, e.clientY);
  }, { passive: true });
  listen(canvas, "pointerdown", (e) => {
    if (e.pointerType !== "mouse") touches.add(e.pointerId);
    setFromClient(e.clientX, e.clientY);
  }, { passive: true });
  const end = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (e.pointerType !== "mouse") lastInput = clock;
  };
  listen(canvas, "pointerup", end, { passive: true });
  listen(canvas, "pointercancel", end, { passive: true });
  listen(pointerTarget, "pointerup", end, { passive: true });
  // The mouse leaving the page (no element it moved to) or the window losing
  // focus starts the idle countdown.
  const leave = () => { mouseIn = false; lastInput = clock; };
  listen(pointerTarget, "pointerout", (e) => {
    if (e.pointerType === "mouse" && !e.relatedTarget) leave();
  }, { passive: true });
  if (typeof window !== "undefined" && pointerTarget === window) listen(window, "blur", leave);
  const prevTouch = canvas.style.touchAction;
  if (options.touchAction !== undefined) canvas.style.touchAction = options.touchAction;

  const onOrient = (e: DeviceOrientationEvent) => {
    if (!tiltOn || e.beta === null || e.gamma === null) return;
    if (!tiltBase) tiltBase = { beta: e.beta, gamma: e.gamma };
    // Tilting the phone right (gamma > 0) moves the "viewer" left of the
    // painting, so she looks to her right: same sign as the pointer.
    tiltX = clamp((e.gamma - tiltBase.gamma) / 25, -1, 1);
    tiltY = clamp((e.beta - tiltBase.beta) / 25, -1, 1);
  };

  let raf = 0;
  let then = performance.now();
  const write = (slot: number, d: Driven, rx: number, ry: number, rz: number) => {
    const i = slot * OVERRIDE_LEN;
    records[i] = d.index;
    records[i + 1] = d.position[0];
    records[i + 2] = d.position[1];
    records[i + 3] = d.position[2];
    records[i + 4] = d.rotation[0] + rx;
    records[i + 5] = d.rotation[1] + ry;
    records[i + 6] = d.rotation[2] + rz;
    records[i + 7] = d.scale[0];
    records[i + 8] = d.scale[1];
    records[i + 9] = d.scale[2];
  };

  let headYaw = 0, headPitch = 0, headRoll = 0;
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    // Slow frames (software GPUs) still advance in real time; every step below is stable for any dt.
    const dt = Math.min(0.25, Math.max(0, (now - then) / 1000));
    then = now;
    clock += dt;

    const steering = mouseIn || touches.size > 0;
    const idle = !steering && clock - lastInput > o.idleAfter;
    let ax = enabled && !idle ? tx : 0;
    let ay = enabled && !idle ? ty : 0;
    if (tiltOn && enabled) {
      // Tilt adds to the pointer; when idle the tilt alone leads.
      ax = clamp(ax + tiltX, -1, 1);
      ay = clamp(ay + tiltY, -1, 1);
    }
    // Eyes: quick first-order follow. Head: a slower critically damped spring.
    const k = 1 - Math.exp(-dt / Math.max(1e-3, o.smoothing));
    gx += (ax - gx) * k;
    gy += (ay - gy) * k;
    if (head) {
      [hx, hvx] = dampedStep(hx, hvx, ax, head.omega, dt);
      [hy, hvy] = dampedStep(hy, hvy, ay, head.omega, dt);
      headYaw = hx * head.maxYaw;
      headPitch = hy * head.maxPitch;
      // Lean toward the pointer's side: pointer right -> top of the head right (clockwise, -z).
      headRoll = -hx * head.maxRoll;
    }

    // Saccades: tiny quick offsets every second or two.
    if (clock >= nextSaccade) {
      sx = (Math.random() * 2 - 1) * o.saccade;
      sy = (Math.random() * 2 - 1) * o.saccade * 0.5;
      saccadeUntil = clock + 0.12 + Math.random() * 0.1;
      nextSaccade = clock + 1.2 + Math.random() * 2.2;
    }
    if (clock > saccadeUntil) {
      const d = 1 - Math.exp(-dt / 0.25);
      sx -= sx * d;
      sy -= sy * d;
    }

    // Blinks.
    let lid = 0;
    if (blinkT < 0) {
      nextBlink -= dt;
      if (nextBlink <= 0) blinkT = 0;
    }
    if (blinkT >= 0) {
      blinkT += dt;
      const close = 0.07, hold = 0.03, open = 0.13;
      if (blinkT < close) lid = blinkT / close;
      else if (blinkT < close + hold) lid = 1;
      else if (blinkT < close + hold + open) lid = 1 - (blinkT - close - hold) / open;
      else {
        blinkT = -1;
        nextBlink = rand(o.blinkEvery);
      }
      lid = lid * lid * (3 - 2 * lid);
    }

    let slot = 0;
    for (const e of eyes) {
      // Where the eye points in the painting: its own range plus the head's.
      // Relative to the (lagging) head it turns further at first, then
      // settles back as the head catches up: the eyes lead.
      const yawW = gx * (e.maxYaw + (head?.maxYaw ?? 0));
      const pitchW = gy * (e.maxPitch + (head?.maxPitch ?? 0));
      const yaw = clamp(yawW - headYaw, -1.35 * e.maxYaw, 1.35 * e.maxYaw);
      const pitch = clamp(pitchW - headPitch, -1.35 * e.maxPitch, 1.35 * e.maxPitch);
      write(slot++, e, pitch + sy, yaw + sx, 0);
    }
    if (tilt) write(slot++, tilt, gy * tilt.maxPitch, gx * tilt.maxYaw, 0);
    if (head) write(slot++, head, headPitch, headYaw, headRoll);
    const down = clamp(gy, 0, 1);
    for (const l of lids) {
      const c = lid + (1 - lid) * l.followDown * down;
      write(slot++, l, l.closed[0] * c, l.closed[1] * c, l.closed[2] * c);
    }
    player.setTransforms(records, slot);
  };
  raf = requestAnimationFrame(tick);

  const controls: GazeControls = {
    gaze: () => ({ x: gx, y: gy }),
    head: () => ({ yaw: headYaw, pitch: headPitch, roll: headRoll }),
    lookAt: (x, y) => { tx = clamp(x, -1, 1); ty = clamp(y, -1, 1); lastInput = clock; },
    async enableTilt() {
      if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") return "unsupported";
      const doe = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<"granted" | "denied"> };
      if (typeof doe.requestPermission === "function") {
        try {
          if ((await doe.requestPermission()) !== "granted") return "denied";
        } catch {
          return "denied";
        }
      }
      if (!tiltOn) {
        tiltOn = true;
        tiltBase = null;
        window.addEventListener("deviceorientation", onOrient);
      }
      return "granted";
    },
    disableTilt() {
      if (!tiltOn) return;
      tiltOn = false;
      window.removeEventListener("deviceorientation", onOrient);
      tiltX = tiltY = 0;
    },
    blink: () => { if (blinkT < 0) blinkT = 0; },
    enabled: true,
    dispose() {
      cancelAnimationFrame(raf);
      for (const c of cleanups) c();
      controls.disableTilt();
      if (options.touchAction !== undefined) canvas.style.touchAction = prevTouch;
      // Clear overrides.
      let slot = 0;
      const clear = (d: Driven) => { write(slot, d, 0, 0, 0); records[slot * OVERRIDE_LEN + 1] = NaN; slot++; };
      for (const e of eyes) clear(e);
      if (tilt) clear(tilt);
      if (head) clear(head);
      for (const l of lids) clear(l);
      player.setTransforms(records, slot);
    },
  };
  Object.defineProperty(controls, "enabled", {
    get: () => enabled,
    set: (v: boolean) => { enabled = v; },
  });
  return controls;
}
