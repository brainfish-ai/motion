/** Prompt: data / bar-chart-rise. A 3D bar chart where bars grow in one after another with counting labels. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const data = [
  { label: "Jan", value: 32 },
  { label: "Feb", value: 41 },
  { label: "Mar", value: 38 },
  { label: "Apr", value: 56 },
  { label: "May", value: 63 },
  { label: "Jun", value: 79 },
];
const max = Math.max(...data.map((d) => d.value));
const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [40, 20] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
  title: { transform: { position: [0, 6.2, 0] }, text: { content: "Monthly active users", font: "inter_bold", size: 0.45 } },
};
const tracks: Record<string, Track> = {};
data.forEach((d, i) => {
  const x = (i - (data.length - 1) / 2) * 1.7;
  const h = (d.value / max) * 5;
  const t0 = 0.3 + i * 0.25;
  nodes[`bar${i}`] = { transform: { position: [x, 0, 0], scale: [1, 0.001, 1] } };
  nodes[`body${i}`] = { parent: `bar${i}`, transform: { position: [0, 0.5, 0] }, mesh: mesh({ box: { size: [1.1, 1, 1.1] } }, { material: i === data.length - 1 ? "hot" : "bar" }) };
  nodes[`label${i}`] = { transform: { position: [x, 0.02, 1.4], rotation: [-90, 0, 0] }, text: { content: d.label, font: "inter_bold", size: 0.34 } };
  nodes[`value${i}`] = { transform: { position: [x, h + 0.6, 0] }, text: { content: String(d.value), font: "inter_bold", size: 0.4, dynamic: { counter: { from: 0, to: d.value, duration: 1.2 } } }, opacity: 0 };
  tracks[`grow${i}`] = track(`bar${i}`, "scale", [key(t0, [1, 0.001, 1], "ease_out_back"), key(t0 + 0.9, [1, h, 1])]);
  tracks[`show${i}`] = track(`value${i}`, "opacity", [key(t0 + 0.6, 0, "ease_out_quad"), key(t0 + 1.0, 1)]);
});

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 4.2, 15], target: [0, 3.1, 0], fov: 38 },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#1c2540", outer: "#070a14" } } },
  post: { tone_mapping: "agx", vignette: 0.25 },
  materials: {
    floor: { preset: "matte_clay", color: "#161b2b" },
    bar: { preset: "glossy_plastic", color: "#4c8dff" },
    hot: { preset: "glossy_plastic", color: "#ffb02e", emissive: "#ff8a00", emissive_intensity: 0.4 },
  },
  nodes,
  timeline: { duration: 5, loop: "once", tracks },
});

export default scene;
