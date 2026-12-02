// Minimal app: one lit, spinning cube. Bundle-size probe.
import { createPlayer } from "@motion-sdk/core";
const backend = new URLSearchParams(location.search).get("backend") ?? "auto";
createPlayer(document.querySelector("canvas"), {
  version: "0.1",
  nodes: { cube: { mesh: { geometry: { box: { size: [1, 1, 1] } }, material: "preset:glossy_plastic" } } },
  timeline: { duration: 4, tracks: { spin: { target: "cube", property: "rotation", keyframes: [{ t: 0, value: [0, 0, 0] }, { t: 4, value: [0, 360, 0] }] } } },
}, { backend }).then(() => (window.__ready = true));
