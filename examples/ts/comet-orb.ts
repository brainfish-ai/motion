/**
 * Comet orb: the Motion SDK mark as a 6-second seamless loop, in the launch
 * film's ink-on-paper look (brief: examples/briefs/launch-film.md, shot 7).
 *
 * Direction: the one thing to remember is "the comet IS the logo". So the
 * comet does the acting: it brakes into frame (squash on the stop), the
 * wordmark stamps on its arrival, the lock-up breathes, then the comet winds
 * up (anticipation) and tears off frame right, wiping the words with it. The
 * loop starts and ends on the same empty paper, so it is seamless; line boil
 * is off so frame 0 and frame 180 are identical.
 */
import { defineScene, key, shape, track, type Node, type Stylise, type Track, type Vec3 } from "@motion-sdk/scene";

const PAPER = "#f4ecd8";
const INK = "#16121a";
const RED = "#ff3b1f";
const F = 1 / 30;
const D = 6;

const nodes: Record<string, Node> = {};
const tracks: Record<string, Track> = {};

const text = (content: string, at: Vec3, size: number, material = "ink", font: "display_black" | "jetbrains_mono" = "display_black"): Node => ({
  parent: "lockup",
  transform: { position: at },
  text: { content, font, size, align: "left", material },
});

/** Hidden until `t`, lands from 1.5x in 3 frames, gone again after `out`. */
function stamp(id: string, t: number, out: number) {
  tracks[`${id}_in`] = track(id, "opacity", [key(0, 0, "linear"), key(t - F, 0, "linear"), key(t, 1, "linear"), key(out, 1, "linear"), key(out + F, 0)]);
  // Reset to 1.5x once hidden, so the last key matches the first (seamless loop).
  tracks[`${id}_stamp`] = track(id, "scale", [
    key(0, [1.5, 1.5, 1], "linear"),
    key(t, [1.5, 1.5, 1], "ease_out_expo"),
    key(t + 3 * F, [0.97, 0.97, 1], "spring_snappy"),
    key(t + 12 * F, [1, 1, 1], "linear"),
    key(out + F, [1, 1, 1], "linear"),
    key(out + 2 * F, [1.5, 1.5, 1], "linear"),
    key(D, [1.5, 1.5, 1]),
  ]);
}

// Flat ink on paper, no boil (a boiling line can't loop seamlessly).
const LOOK: Stylise = { ink: 0.85, ink_width: 2, ink_color: INK, posterize: 5, paper: 0.45, halftone: 0.12, boil: 0 };

// Beats (s): arrive 0.15–0.75 · stamp 0.8 / 0.93 · tagline 1.5 · breathe · wind-up 4.6 · exit 4.9–5.25 · empty paper to 6.
const ORB: Vec3 = [-5.0, 0.35, 0];
const k = 0.26; // the docs-header mark is a 26 x 16 viewBox

nodes.lockup = {};
nodes.orb = { parent: "lockup", transform: { position: [-12, 0.35, 0] }, layer: 4, mesh: shape({ circle: 5.5 * k }, { material: "ink" }) };
nodes.trail = {
  parent: "orb",
  layer: 3,
  mesh: shape({ polygon: [[(1 - 19) * k, 0], [(18 - 19) * k, 5.4 * k], [(18 - 19) * k, -5.4 * k]], alpha: 0.45 }, { material: "ink" }),
};
nodes.spark = { parent: "orb", layer: 5, transform: { position: [0.42, 0.42, 0] }, mesh: shape({ circle: 0.22 }, { material: "red" }) };

tracks.orb_path = track("orb", "position", [
  key(0, [-12, 0.35, 0], "linear"),
  key(0.15, [-12, 0.35, 0], "ease_out_expo"),
  key(0.65, [ORB[0] + 0.35, ORB[1], 0], "spring_snappy"), // overshoot, then settle
  key(1.0, ORB, "linear"),
  key(4.6, ORB, "ease_in_out_sine"),
  key(4.9, [ORB[0] - 0.6, ORB[1], 0], "ease_in_expo"), // wind-up: back off before the run
  // Far enough right that the stretched trail (~12 units) is off-frame too.
  key(5.35, [26, ORB[1], 0], "linear"),
  // Off right -> off left in one stepped frame: both are off-camera, so the seam is invisible.
  key(D - F, [26, ORB[1], 0], { steps: 1 }),
  key(D, [-12, 0.35, 0]),
]);
// Trail long while travelling, tucked while parked.
tracks.trail_len = track("trail", "scale", [
  key(0, [2.6, 0.7, 1], "linear"),
  key(0.5, [2.6, 0.7, 1], "ease_out_back"),
  key(0.95, [1, 1, 1], "linear"),
  key(4.85, [1, 1, 1], "ease_in_expo"),
  key(5.1, [3.2, 0.6, 1], "linear"),
  key(D, [2.6, 0.7, 1]),
]);
// Squash on the stop and on the wind-up; stretch on both runs (volume kept).
tracks.orb_squash = track("orb", "scale", [
  key(0, [1.25, 0.8, 1], "linear"),
  key(0.6, [1.25, 0.8, 1], "ease_out_quad"),
  key(0.7, [0.86, 1.16, 1], "spring_bouncy"),
  key(1.1, [1, 1, 1], "ease_in_out_sine"),
  key(2.6, [1.04, 1.04, 1], "ease_in_out_sine"),
  key(4.4, [1, 1, 1], "ease_in_out_sine"),
  key(4.9, [0.84, 1.18, 1], "ease_in_expo"),
  key(5.05, [1.3, 0.77, 1], "linear"),
  key(D, [1.25, 0.8, 1]),
]);
tracks.spark_orbit = track("spark", "position", [key(0, [0.42, 0.42, 0], "linear"), key(1.0, [0.42, 0.42, 0], "ease_in_out_sine"), key(2.8, [-0.15, 0.58, 0], "ease_in_out_sine"), key(4.6, [0.42, 0.42, 0], "linear"), key(D, [0.42, 0.42, 0])]);

// The wordmark: readable at feed size (tagline 5% of frame height, not 1%).
nodes.word = text("motion", [-3.0, -0.05, 0], 1.3);
nodes.word_sdk = text("sdk", [3.45, -0.05, 0], 1.3, "red");
nodes.tagline = text("scenes your agents can write", [-3.0, -1.6, 0], 0.5);
nodes.underline = { parent: "lockup", transform: { position: [1.7, -0.98, 0], scale: [0.001, 1, 1] }, mesh: shape({ rect: [9.4, 0.07] }, { material: "red" }) };
// The comet drags everything out with it: words leave a frame apart, right to left.
stamp("word", 0.8, 5.0);
stamp("word_sdk", 0.93, 4.97);
stamp("tagline", 1.5, 5.03);
tracks.underline_draw = track("underline", "scale", [key(0, [0.001, 1, 1], "linear"), key(1.1, [0.001, 1, 1], "ease_out_expo"), key(1.6, [1, 1, 1], "linear"), key(4.85, [1, 1, 1], "ease_in_expo"), key(5.05, [0.001, 1, 1], "linear"), key(D, [0.001, 1, 1])]);
// Never a frozen frame: the lock-up drifts in by 2.5% while parked.
tracks.lockup_breathe = track("lockup", "scale", [key(0, [1, 1, 1], "linear"), key(1.0, [1, 1, 1], "ease_in_out_sine"), key(4.6, [1.025, 1.025, 1], "ease_in_expo"), key(5.1, [1, 1, 1], "linear"), key(D, [1, 1, 1])]);

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Comet orb",
    description: "The Motion SDK mark acts: the comet brakes into frame, the wordmark stamps on its arrival, then it winds up and tears off with the words. Hand-inked on paper; a seamless 6 second loop.",
  },
  seed: 11,
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10], target: [0, 0, 0] },
  environment: { background: { solid: PAPER } },
  post: { msaa: 4, stylise: LOOK },
  materials: {
    ink: { color: INK, unlit: true },
    red: { color: RED, unlit: true },
  },
  nodes,
  timeline: { duration: D, loop: "loop", tracks },
  exports: {
    landscape: { preset: "x_16x9" },
    gif: { preset: "x_gif", quality: "standard" },
  },
});

export default scene;
