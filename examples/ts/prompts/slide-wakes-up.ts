/** Prompt: slides / slide-wakes-up. A plain bullet slide fills the frame, then the bullets drop away and the camera pulls back to show the slide is a card in a 3D world. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const bullets = ["Revenue up 12 percent", "Two new regions live", "Hiring three engineers"];
const nodes: Record<string, Node> = {
  slide: { mesh: mesh({ rounded_box: { size: [8, 4.5, 0.08], radius: 0.04 } }, { material: "paper" }) },
  title: { parent: "slide", transform: { position: [-3.4, 1.45, 0.06] }, text: { content: "Q3 update", font: "inter_bold", size: 0.44, align: "left", material: "ink" } },
  orb: { transform: { position: [0, -3.2, -2.5], scale: [0.2, 0.2, 0.2] }, mesh: mesh({ sphere: { radius: 1 } }, { material: "glow" }) },
  headline: { transform: { position: [0, 5.2, 0] }, text: { content: "Not another slide.", font: "display_black", size: 0.9, depth: 0.18, material: "preset:chrome", animate_in: { preset: "drop_in", start: 4.6, stagger: 0.04 } } },
  dust: { transform: { position: [0, 0, -1] }, particles: { preset: "sparkles", count: 140, lifetime: 4, size: 0.04, emitter: { sphere: { radius: 7 } }, glow: 3, speed: 0.1 } },
};
const tracks: Record<string, Track> = {};
bullets.forEach((b, i) => {
  const y = 0.45 - i * 0.7;
  const t = 2 + i * 0.15;
  nodes[`b${i}`] = { parent: "slide", transform: { position: [-3.4, y, 0.06] }, text: { content: `•  ${b}`, font: "inter", size: 0.28, align: "left", material: "ink" } };
  tracks[`drop${i}`] = track(`b${i}`, "position", [key(t, [-3.4, y, 0.06], "ease_in_cubic"), key(t + 0.8, [-3.4, y - 3, 0.6])]);
  tracks[`fade${i}`] = track(`b${i}`, "opacity", [key(t + 0.2, 1, "linear"), key(t + 0.8, 0)]);
});
tracks.camPos = track("$camera", "position", [key(2.4, [0, 0, 12], "ease_in_out_cubic"), key(5.6, [6, 2.5, 19])]);
tracks.camFov = track("$camera", "fov", [key(2.4, 20, "ease_in_out_cubic"), key(5.6, 36)]);
tracks.camLook = track("$camera", "look_at", [key(2.4, [0, 0, 0], "ease_in_out_cubic"), key(5.6, [0, 0.8, 0])]);
tracks.tilt = track("slide", "rotation", [key(2.6, [0, 0, 0], "ease_in_out_cubic"), key(5.6, [-6, -22, 0])]);
tracks.rise = track("orb", "position", [key(3.2, [0, -3.2, -2.5], "ease_out_back"), key(5.4, [3.2, 1.4, -2])]);
tracks.grow = track("orb", "scale", [key(3.2, [0.2, 0.2, 0.2], "ease_out_back"), key(5.4, [1, 1, 1])]);

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 0, 12], target: [0, 0, 0], fov: 20 },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#1b2340", outer: "#04050b" } } },
  post: { bloom: 0.7, vignette: 0.3, tone_mapping: "agx" },
  materials: {
    paper: { color: "#f5f4ef", roughness: 0.9, emissive: "#f5f4ef", emissive_intensity: 0.35 },
    ink: { color: "#1c1d22", unlit: true },
    glow: { preset: "neon", color: "#5aa2ff", emissive_intensity: 3 },
  },
  nodes,
  timeline: { duration: 8, loop: "once", tracks },
  exports: { x: { preset: "x_16x9", seamless_loop: false } },
});

export default scene;
