/**
 * Native HTML + CSS to 3D object showcase.
 *
 * Writes a real SaaS telemetry card in familiar HTML + CSS Flexbox/Grid,
 * expanded natively by `motion-sdk-spec` (`taffy`) into extruded 3D
 * `rounded_box` slabs and 3D `text` nodes. Individual elements (`id="cta"`,
 * `id="m1"`, `id="m2"`, `id="m3"`, `id="pill"`) pop forward in Z and animate
 * independently via `parts("ui", card)(...)`.
 */
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { defineScene, html, key, parts, spring, track } from "@motion-sdk/scene";

const markup = `
<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 32px;
    background: linear-gradient(135deg, #0f172a, #1e293b);
    border: 2px solid #334155;
    border-radius: 22px;
    color: #f8fafc;
    font-family: "Inter", sans-serif;
  }
  .header {
    display: flex;
    flex-direction: row;
    justify-content: space-between;
    align-items: center;
  }
  .title-col {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .title {
    font-size: 30px;
    font-weight: 700;
    color: #f8fafc;
  }
  .sub {
    font-size: 15px;
    color: #94a3b8;
  }
  .pill {
    padding: 8px 16px;
    background: #064e3b;
    border: 1px solid #10b981;
    border-radius: 99px;
    color: #6ee7b7;
    font-size: 13px;
    font-weight: 700;
    font-family: "JetBrains Mono", monospace;
  }
  .metrics {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
  }
  .metric {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 20px;
    background: #1e293b;
    border: 1px solid #475569;
    border-radius: 14px;
  }
  .metric-label {
    font-size: 13px;
    color: #94a3b8;
    font-family: "JetBrains Mono", monospace;
  }
  .metric-val {
    font-size: 32px;
    font-weight: 700;
    color: #ffffff;
  }
  .footer {
    display: flex;
    flex-direction: row;
    justify-content: space-between;
    align-items: center;
    padding-top: 6px;
  }
  .hint {
    font-size: 14px;
    color: #cbd5e1;
  }
  .cta {
    padding: 14px 28px;
    background: #3b82f6;
    border-radius: 12px;
    color: #ffffff;
    font-size: 16px;
    font-weight: 700;
  }
</style>
<div id="panel" class="card" data-depth="0.14">
  <div class="header">
    <div class="title-col">
      <div class="title">Motion Cloud</div>
      <div class="sub">Deterministic WebGPU Render Fleet</div>
    </div>
    <div id="pill" class="pill" data-depth="0.06" data-z="0.05" data-emissive="#10b981" data-emissive-intensity="0.4">LIVE 99.98%</div>
  </div>
  <div class="metrics">
    <div id="m1" class="metric" data-depth="0.10" data-z="0.06">
      <div class="metric-label">FPS</div>
      <div class="metric-val">120</div>
    </div>
    <div id="m2" class="metric" data-depth="0.10" data-z="0.06">
      <div class="metric-label">LATENCY</div>
      <div class="metric-val">8.2ms</div>
    </div>
    <div id="m3" class="metric" data-depth="0.10" data-z="0.06">
      <div class="metric-label">NODES</div>
      <div class="metric-val">4,096</div>
    </div>
  </div>
  <div class="footer">
    <div class="hint">HTML + CSS Flexbox/Grid -&gt; Real 3D</div>
    <button id="cta" class="cta" data-depth="0.14" data-z="0.10" data-emissive="#3b82f6" data-emissive-intensity="0.55">Deploy Scene</button>
  </div>
</div>
`;

const card = html(markup, {
  width: 5.2,
  viewport: [760, 0],
  depth: 0.08,
  layer_step: 0.03,
});

const p = parts("ui", card);

const scene = defineScene({
  canvas: { width: 1280, height: 720 },
  environment: { background: { solid: "#060913" } },
  camera: {
    position: [0.0, 0.25, 6.2],
    target: [0.0, 0.0, 0.0],
    fov: 38,
  },
  exports: {
    preview: { width: 1280, height: 720, fps: 30, format: "mp4" },
  },
  lighting: { rig: "studio_soft" },
  post: { bloom: 0.25 },
  nodes: {
    ui: card,
  },
  timeline: {
    duration: 4.0,
    loop: "loop",
    tracks: {
      card_tilt: track("ui", "rotation", [
        key(0.0, [-6, -16, 0]),
        key(2.0, [4, 16, 0], "ease_in_out_cubic"),
        key(4.0, [-6, -16, 0], "ease_in_out_cubic"),
      ]),
      m1_pop: track(p("m1"), "position", [
        key(0.0, [0, 0, 0]),
        key(0.6, [0, 0, 0.22], spring({ stiffness: 220, damping: 16 })),
        key(2.4, [0, 0, 0.22]),
        key(3.2, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      m2_pop: track(p("m2"), "position", [
        key(0.2, [0, 0, 0]),
        key(0.85, [0, 0, 0.28], spring({ stiffness: 220, damping: 16 })),
        key(2.6, [0, 0, 0.28]),
        key(3.4, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      m3_pop: track(p("m3"), "position", [
        key(0.4, [0, 0, 0]),
        key(1.1, [0, 0, 0.22], spring({ stiffness: 220, damping: 16 })),
        key(2.8, [0, 0, 0.22]),
        key(3.6, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      cta_pulse: track(p("cta"), "position", [
        key(0.0, [0, 0, 0]),
        key(1.6, [0, 0, 0.26], spring({ stiffness: 200, damping: 14 })),
        key(3.2, [0, 0, 0], "ease_in_out_cubic"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  console.log(JSON.stringify(scene));
}
