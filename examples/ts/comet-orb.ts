/**
 * Comet orb: the Motion SDK logo in motion, as a 6-second seamless loop.
 *
 * Direction: a pearl orb circles the "motion sdk" wordmark on a tilted orbit
 * and leaves a fading comet trail. When it passes behind the
 * wordmark it slips out of sight for a moment, so the orbit reads as 3D.
 * Every motion is periodic over 6 s (one orbit, a slow camera drift), so the
 * loop has no seam.
 */
import { defineScene, mesh, text, type Node, type Vec3 } from "@motion-sdk/scene";

const D = 6;
const NAVY_INNER = "#1a2747";
const NAVY_OUTER = "#05070f";

// Orbit in the XY plane, tilted around X so the top half runs behind the
// wordmark (negative z) and the bottom half in front of it.
const RX = 5.9;
const RY = 2.95;
const TILT = (38 * Math.PI) / 180;
const orbit: Vec3[] = Array.from({ length: 96 }, (_, i) => {
  const a = (2 * Math.PI * i) / 96;
  const x = RX * Math.cos(a);
  const y = RY * Math.sin(a);
  return [x, y * Math.cos(TILT), y * Math.sin(TILT)];
});


/** Beads behind the comet: `phase` steps back along the orbit, fading out. */
function tailBeads(): Record<string, Node> {
  const beads: Record<string, Node> = {};
  const n = 90;
  for (let i = 1; i <= n; i++) {
    const u = i / n; // 0 at the head, 1 at the tail's end
    beads[`tail_${i}`] = {
      follow: { path: "orbit", duration: D, phase: -0.2 * u },
      mesh: mesh(
        { sphere: { radius: 0.085 * (1 - u) ** 1.2 + 0.004 } },
        { material: `tail_${Math.min(5, Math.floor(u * 6))}` },
      ),
    };
  }
  return beads;
}

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Comet orb",
    description:
      "The logo in motion: a pearl orb circles the wordmark on a tilted orbit, passing behind it, and draws a fading comet trail. A seamless 6 second loop.",
  },
  seed: 11,
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: {
    position: [0, 0.2, 13],
    target: [0, 0, 0],
    fov: 36,
    move: { preset: "arc", amount: 0.35, easing: "ease_in_out_sine" },
  },
  environment: {
    background: { radial_gradient: { inner: NAVY_INNER, outer: NAVY_OUTER } },
    reflections: "night",
  },
  lighting: { rig: "studio_soft", rig_intensity: 1.1 },
  post: { bloom: 0.9, vignette: 0.38, grain: 0.03, tone_mapping: "agx", msaa: 4 },
  materials: {
    pearl: { color: "#f6f3ec", metalness: 0.15, roughness: 0.18, emissive: "#cfd9ff", emissive_intensity: 0.9 },
    // Six steps from bright at the head to faint at the end of the tail.
    ...Object.fromEntries(
      Array.from({ length: 6 }, (_, k) => {
        const u = k / 5;
        return [
          `tail_${k}`,
          {
            color: "#dfe6ff",
            unlit: true,
            emissive: "#b9c8ff",
            emissive_intensity: 2.4 - 1.4 * u,
            opacity: 0.38 * (1 - u) ** 1.5 + 0.02,
          },
        ];
      }),
    ),
    word: { color: "#f3f1ec", unlit: true },
    tag: { color: "#a9b6d6", unlit: true },
  },
  paths: { orbit: { polyline: { points: orbit, closed: true, corner_radius: 0.2 } } },
  nodes: {
    stars: {
      transform: { position: [0, 0, -6] },
      particles: { preset: "starfield", count: 700, emitter: { box: { size: [34, 20, 2] } }, size: 0.035 },
    },
    lockup: {},
    word: {
      parent: "lockup",
      transform: { position: [0, 0.2, 0] },
      text: text("motion sdk", { font: "space_grotesk", size: 1.6, material: "word", letter_spacing: -0.02 }),
    },
    tagline: {
      parent: "lockup",
      transform: { position: [0, -1.1, 0] },
      text: text("SCENES YOUR AGENTS CAN WRITE", {
        font: "jetbrains_mono",
        size: 0.34,
        material: "tag",
        letter_spacing: 0.16,
      }),
    },
    comet: {
      follow: { path: "orbit", duration: D },
      mesh: mesh({ sphere: { radius: 0.26 } }, { material: "pearl" }),
    },
    // The tail is a chain of glowing beads that follow the same orbit a
    // little behind the head, shrinking and fading. Unlike emitted particles
    // it is already drawn out at t = 0, so the loop has no seam.
    ...tailBeads(),
  },
  timeline: {
    duration: D,
    loop: "loop",
    tracks: {},
  },
  exports: {
    landscape: { preset: "x_16x9" },
    gif: { preset: "x_gif", quality: "standard" },
  },
});

export default scene;
