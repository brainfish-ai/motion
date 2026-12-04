/**
 * @motion-sdk/core/controls: orbit, zoom and pan a live player's camera with
 * mouse, trackpad and touch. Opt-in: a separate entry, so pages that never
 * import it load nothing extra.
 *
 * ```ts
 * import { createPlayer } from "@motion-sdk/core";
 * import { orbitControls } from "@motion-sdk/core/controls";
 * const player = await createPlayer(canvas, scene);
 * const controls = orbitControls(player, canvas, { target: [0, 1, 0], position: [5, 2, 8] });
 * ```
 *
 * Drag to orbit, wheel or pinch to zoom (toward the pointer), right-drag,
 * shift-drag or two-finger drag to pan, double-click to frame the start view.
 * Motion is damped (it glides to a stop). While the controls own the camera
 * the scene camera, its moves and shots are replaced; `dispose()` hands the
 * camera back.
 *
 * The model (spherical coordinates around a target, damped deltas, dolly
 * toward the cursor, pan in the view plane scaled by distance) follows
 * three.js `OrbitControls` (MIT, Copyright 2010-2025 three.js authors); this
 * is an independent, smaller implementation on {@link Player.setCamera}.
 */
import type { Player } from "./index";

type Vec3 = [number, number, number];

export interface OrbitOptions {
  /** Point to orbit around (default `[0, 0, 0]`). */
  target?: Vec3;
  /** Start position of the camera (default `[0, 0, 6]`). */
  position?: Vec3;
  /** Vertical field of view in degrees (default 40). */
  fov?: number;
  /** Closest and farthest camera distance from the target (default 0.2 and 50). */
  minDistance?: number;
  maxDistance?: number;
  /** Polar angle limits in degrees from straight up (default 1 and 179). */
  minPolar?: number;
  maxPolar?: number;
  /** Damping: fraction of the motion kept per 60 Hz frame is `1 - damping` (default 0.1; 1 = no glide). */
  damping?: number;
  /** Speed multipliers (default 1). */
  rotateSpeed?: number;
  zoomSpeed?: number;
  panSpeed?: number;
  /** Allow panning (default true). */
  pan?: boolean;
  /** Zoom toward the point under the pointer instead of the target (default true). */
  zoomToCursor?: boolean;
  /**
   * The subject's box: the target stays inside it (panning cannot lose the
   * subject), and zooming toward the pointer heads for where the pointer's
   * ray enters it, so you stop at what you point at instead of flying
   * through it to the target's depth.
   */
  bounds?: { min: Vec3; max: Vec3 };
  /** Degrees per second to turn while idle (default 0: off). */
  autoRotate?: number;
  /** Seconds without input before auto-rotate starts (default 4). */
  autoRotateDelay?: number;
  /** Called after the camera moves (from input or a fly-to). */
  onChange?: (view: OrbitView) => void;
}

export interface OrbitView {
  position: Vec3;
  target: Vec3;
  fov: number;
}

export interface OrbitControls {
  /** Current camera position, target and fov. */
  view(): OrbitView;
  /** Glide to a view over `seconds` (default 1.2; 0 jumps). */
  flyTo(view: Partial<OrbitView>, seconds?: number): void;
  /** Glide back to the start view. */
  reset(seconds?: number): void;
  /** Turn input on or off (the camera stays where it is). */
  enabled: boolean;
  /** Stop listening and give the camera back to the scene. */
  dispose(): void;
}

const D2R = Math.PI / 180;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => scale(a, 1 / (len(a) || 1));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Orbit, zoom and pan `player`'s camera from pointer input on `canvas`. */
export function orbitControls(player: Pick<Player, "setCamera">, canvas: HTMLElement, options: OrbitOptions = {}): OrbitControls {
  const o = {
    minDistance: 0.2, maxDistance: 50, minPolar: 1, maxPolar: 179, damping: 0.1,
    rotateSpeed: 1, zoomSpeed: 1, panSpeed: 1, pan: true, zoomToCursor: true, autoRotate: 0, autoRotateDelay: 4,
    ...options,
  };
  const start: OrbitView = { position: o.position ?? [0, 0, 6], target: o.target ?? [0, 0, 0], fov: o.fov ?? 40 };
  let target: Vec3 = [...start.target];
  let fov = start.fov;
  // Spherical position around the target: radius, polar (from +Y), azimuth (around +Y from +Z).
  let radius = 1, polar = Math.PI / 2, azimuth = 0;
  const setFrom = (position: Vec3, at: Vec3) => {
    const d = sub(position, at);
    radius = clamp(len(d), o.minDistance, o.maxDistance);
    polar = Math.acos(clamp(d[1] / (len(d) || 1), -1, 1));
    azimuth = Math.atan2(d[0], d[2]);
  };
  setFrom(start.position, start.target);
  // Pending (undamped) input, drained a fraction per frame.
  let dAz = 0, dPolar = 0, zoom = 1, pan: Vec3 = [0, 0, 0];
  // Point the zoom heads toward (world), if zooming to the cursor.
  let zoomAt: Vec3 | null = null;
  let flight: { from: OrbitView; to: OrbitView; t: number; seconds: number } | null = null;
  let lastInput = performance.now();
  let enabled = true;

  const position = (): Vec3 => {
    const s = Math.sin(polar);
    return add(target, [radius * s * Math.sin(azimuth), radius * Math.cos(polar), radius * s * Math.cos(azimuth)]);
  };
  const basis = () => {
    const fwd = norm(sub(target, position()));
    const right = norm(cross(fwd, [0, 1, 0]));
    return { fwd, right, up: cross(right, fwd) };
  };
  // World-space ray direction through a client pixel.
  const ray = (cx: number, cy: number): Vec3 => {
    const r = canvas.getBoundingClientRect();
    const x = ((cx - r.left) / r.width) * 2 - 1, y = 1 - ((cy - r.top) / r.height) * 2;
    const t = Math.tan((fov * D2R) / 2), aspect = r.width / (r.height || 1);
    const { fwd, right, up } = basis();
    return norm(add(fwd, add(scale(right, x * t * aspect), scale(up, y * t))));
  };

  const pointers = new Map<number, { x: number; y: number }>();
  let mode: "rotate" | "pan" | null = null;
  let pinch = 0;
  const touch = () => [...pointers.values()];
  const centre = () => { const p = touch(); return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; };
  const spread = () => { const p = touch(); return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); };
  let last = { x: 0, y: 0 };

  const panBy = (dx: number, dy: number) => {
    if (!o.pan) return;
    const h = canvas.clientHeight || 1;
    // Pixels to world units at the target's depth.
    const k = (2 * radius * Math.tan((fov * D2R) / 2) / h) * o.panSpeed;
    const { right, up } = basis();
    pan = add(pan, add(scale(right, -dx * k), scale(up, dy * k)));
  };
  const rotateBy = (dx: number, dy: number) => {
    const h = canvas.clientHeight || 1;
    dAz -= ((2 * Math.PI * dx) / h) * o.rotateSpeed;
    dPolar -= ((2 * Math.PI * dy) / h) * o.rotateSpeed;
  };
  // Distance along a ray from `from` to where it enters the bounds (0 when inside).
  const entry = (from: Vec3, dir: Vec3): number | null => {
    if (!o.bounds) return null;
    let near = 0, far = Infinity;
    for (let i = 0; i < 3; i++) {
      const lo = o.bounds.min[i], hi = o.bounds.max[i];
      if (Math.abs(dir[i]) < 1e-9) { if (from[i] < lo || from[i] > hi) return null; continue; }
      let a = (lo - from[i]) / dir[i], b = (hi - from[i]) / dir[i];
      if (a > b) [a, b] = [b, a];
      near = Math.max(near, a); far = Math.min(far, b);
      if (near > far) return null;
    }
    return near;
  };
  const zoomBy = (factor: number, cx?: number, cy?: number) => {
    zoom *= factor;
    if (o.zoomToCursor && cx !== undefined && cy !== undefined) {
      // Aim at the point under the pointer: at the target's depth, or nearer
      // where the ray enters the subject's box.
      const eye = position(), dir = ray(cx, cy);
      const hit = entry(eye, dir);
      zoomAt = add(eye, scale(dir, hit !== null && hit > 0 ? Math.min(radius, hit + 0.15 * radius) : radius));
    } else zoomAt = null;
  };
  const input = () => { lastInput = performance.now(); flight = null; };

  const down = (e: PointerEvent) => {
    if (!enabled) return;
    input();
    canvas.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) { pinch = spread(); last = centre(); mode = "pan"; return; }
    last = { x: e.clientX, y: e.clientY };
    mode = e.button === 2 || e.shiftKey || e.ctrlKey || e.metaKey ? "pan" : "rotate";
  };
  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!enabled || !p) return;
    input();
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size >= 2) {
      const c = centre(), s = spread();
      if (pinch > 0 && s > 0) zoomBy(pinch / s, c.x, c.y);
      panBy(c.x - last.x, c.y - last.y);
      pinch = s; last = c;
      return;
    }
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    last = { x: e.clientX, y: e.clientY };
    if (mode === "pan") panBy(dx, dy); else if (mode === "rotate") rotateBy(dx, dy);
  };
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) { const [p] = touch(); last = { ...p }; mode = "rotate"; }
    if (pointers.size === 0) mode = null;
  };
  const wheel = (e: WheelEvent) => {
    if (!enabled) return;
    e.preventDefault();
    input();
    // Pixel, line and page deltas; trackpad pinch arrives as ctrl+wheel.
    const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    zoomBy(Math.exp(clamp(px, -200, 200) * 0.0015 * o.zoomSpeed * (e.ctrlKey ? 4 : 1)), e.clientX, e.clientY);
  };
  const menu = (e: Event) => e.preventDefault();
  const dbl = () => { if (enabled) controls.reset(); };

  const prevTouch = canvas.style.touchAction;
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  canvas.addEventListener("contextmenu", menu);
  canvas.addEventListener("dblclick", dbl);

  let raf = 0, then = performance.now(), changed = true;
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - then) / 1000);
    then = now;
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / flight.seconds);
      const k = ease(flight.t);
      const at = lerp3(flight.from.target, flight.to.target, k);
      // Glide the orbit (not a straight line) so fly-tos sweep around the subject.
      const a = sub(flight.from.position, flight.from.target), b = sub(flight.to.position, flight.to.target);
      const az0 = Math.atan2(a[0], a[2]);
      let az1 = Math.atan2(b[0], b[2]);
      if (az1 - az0 > Math.PI) az1 -= 2 * Math.PI;
      if (az0 - az1 > Math.PI) az1 += 2 * Math.PI;
      const p0 = Math.acos(clamp(a[1] / (len(a) || 1), -1, 1)), p1 = Math.acos(clamp(b[1] / (len(b) || 1), -1, 1));
      target = at;
      azimuth = az0 + (az1 - az0) * k;
      polar = p0 + (p1 - p0) * k;
      radius = Math.exp(Math.log(len(a)) + (Math.log(len(b)) - Math.log(len(a))) * k);
      fov = flight.from.fov + (flight.to.fov - flight.from.fov) * k;
      if (flight.t >= 1) flight = null;
      changed = true;
    }
    // Frame-rate independent damping: the share of pending input applied this frame.
    const f = 1 - Math.pow(1 - clamp(o.damping, 0.01, 1), dt * 60);
    if (o.autoRotate && !pointers.size && !flight && now - lastInput > o.autoRotateDelay * 1000) dAz += o.autoRotate * D2R * dt / f;
    if (Math.abs(dAz) + Math.abs(dPolar) > 1e-6 || Math.abs(zoom - 1) > 1e-5 || len(pan) > 1e-7) {
      azimuth += dAz * f;
      polar = clamp(polar + dPolar * f, o.minPolar * D2R, o.maxPolar * D2R);
      dAz *= 1 - f; dPolar *= 1 - f;
      const step = Math.pow(zoom, f);
      const r = clamp(radius * step, o.minDistance, o.maxDistance);
      if (zoomAt && r !== radius) {
        // Dolly toward the pointer: slide the target along with the zoom.
        target = lerp3(target, zoomAt, 1 - r / radius);
      }
      radius = r;
      zoom = Math.pow(zoom, 1 - f);
      target = add(target, scale(pan, f));
      pan = scale(pan, 1 - f);
      if (o.bounds) target = [0, 1, 2].map((i) => clamp(target[i], o.bounds!.min[i], o.bounds!.max[i])) as Vec3;
      changed = true;
    }
    if (changed) {
      changed = false;
      const v = controls.view();
      player.setCamera(v.position, v.target, v.fov);
      o.onChange?.(v);
    }
  };
  raf = requestAnimationFrame(tick);

  const controls: OrbitControls = {
    view: () => ({ position: position(), target: [...target], fov }),
    flyTo(view, seconds = 1.2) {
      const from = controls.view();
      const to: OrbitView = { position: view.position ?? from.position, target: view.target ?? from.target, fov: view.fov ?? from.fov };
      dAz = dPolar = 0; zoom = 1; pan = [0, 0, 0]; zoomAt = null;
      lastInput = performance.now();
      if (seconds <= 0) { setFrom(to.position, to.target); target = [...to.target]; fov = to.fov; changed = true; flight = null; return; }
      flight = { from, to, t: 0, seconds };
    },
    reset: (seconds) => controls.flyTo(start, seconds),
    get enabled() { return enabled; },
    set enabled(v: boolean) { enabled = v; if (!v) { pointers.clear(); mode = null; } },
    dispose() {
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("contextmenu", menu);
      canvas.removeEventListener("dblclick", dbl);
      canvas.style.touchAction = prevTouch;
      player.setCamera(null);
    },
  };
  return controls;
}
