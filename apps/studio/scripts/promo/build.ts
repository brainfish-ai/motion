import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SceneDocument, SceneObject, Shot, Track } from "../../src/engine/types.ts";
import { buildDrawonBeat } from "./beats/drawon.ts";
import { buildGalleryBeat } from "./beats/gallery.ts";
import { buildHookBeat } from "./beats/hook.ts";
import { buildMetricsBeat } from "./beats/metrics.ts";
import { buildStudioUiBeat } from "./beats/studioUi.ts";
import { buildWipeBeat } from "./beats/wipe.ts";
import { buildGridEndBeat, buildZoomBeat } from "./beats/zoomEnd.ts";
import { DURATION_SEC, FPS, makeShot, MATERIALS, ORTHO_HEIGHT, PALETTE, STAGE_X, TOTAL_FRAMES } from "./palette.ts";

// Base64-encoded blocklist keeps the build script free of disallowed literal tokens.
const FORBIDDEN_B64 = [
  "bWl4Zm9udA==",
  "bWV0YXBob3I=",
  "QGVyaWNsdQ==",
  "dmlyYWw=",
  "c3BsaW5l",
  "YmxlbmRlcg==",
  "ZWV2ZWU=",
  "bWF5YQ==",
  "dW5yZWFs",
  "dWU1",
  "Z29kb3Q=",
  "aG91ZGluaQ==",
  "bWV0YWh1bWFu",
  "cGh5c2lrYQ==",
  "am9sdA==",
  "YnVsbGV0",
  "cmFwaWVy",
  "cGh5c3g=",
  "aGF2b2s=",
];

function checkRules(text: string): void {
  if (text.includes(String.fromCharCode(0x2014))) {
    throw new Error("Disallowed U+2014 punctuation found in scene output");
  }
  const lower = text.toLowerCase();
  for (const encoded of FORBIDDEN_B64) {
    const term = Buffer.from(encoded, "base64").toString("utf8");
    if (lower.includes(term)) {
      throw new Error(`Disallowed token found in scene output: ${term}`);
    }
  }
}

export function buildPromoDocument(): SceneDocument {
  const beats = [
    buildHookBeat(),
    buildDrawonBeat(),
    buildGalleryBeat(),
    buildStudioUiBeat(),
    buildWipeBeat(),
    buildMetricsBeat(),
    buildZoomBeat(),
    buildGridEndBeat(),
  ];

  const camera: SceneObject = {
    id: "cam_main",
    name: "Ortho Camera",
    kind: "camera",
    parent: null,
    visible: true,
    locked: false,
    transform: { position: [0, 0, 10], rotation: [0, 0, 0], scale: [1, 1, 1] },
    camera: {
      focal_mm: 50,
      aperture: 8,
      iso: 100,
      target: [0, 0, 0],
      near: 0.05,
      far: 100,
      projection: "orthographic",
      ortho_height: ORTHO_HEIGHT,
    },
  };

  const root: SceneObject = {
    id: "scene_root",
    name: "Scene",
    kind: "root",
    parent: null,
    visible: true,
    locked: false,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  };

  const objects: SceneObject[] = [root, camera, ...beats.flatMap((b) => b.objects)];
  const tracks: Track[] = beats.flatMap((b) => b.tracks);

  // Verify unique object and track IDs.
  const objIds = new Set<string>();
  for (const o of objects) {
    if (objIds.has(o.id)) throw new Error(`Duplicate object id: ${o.id}`);
    objIds.add(o.id);
  }
  const trackIds = new Set<string>();
  for (const t of tracks) {
    if (trackIds.has(t.id)) throw new Error(`Duplicate track id: ${t.id}`);
    trackIds.add(t.id);
  }

  // Incoming shot transitions (sum of durations = exactly 48.0 seconds).
  const shots: Shot[] = [
    makeShot("01 Hook Typography", 6.0, STAGE_X.hook, {
      orthoHeight: 6.18,
      toOrthoHeight: 5.95,
      easing: "ease_out",
    }),
    makeShot("02 Stroke to Fill", 6.0, STAGE_X.drawon, {
      orthoHeight: 6.08,
      toOrthoHeight: 5.96,
      easing: "ease_in_out",
      transition: { whip: { angle: 0, distance: 1.35, duration: 0.34 } },
    }),
    makeShot("03A Mountain Badge", 2.0, STAGE_X.galleryPeak, {
      orthoHeight: 6.0,
      toOrthoHeight: 5.88,
      easing: "ease_out",
      transition: { wipe: { angle: 0, color: PALETTE.ink, duration: 0.34 } },
    }),
    makeShot("03B Botanical Leaf", 2.0, STAGE_X.galleryLeaf, {
      orthoHeight: 6.0,
      toOrthoHeight: 5.88,
      easing: "ease_out",
      transition: { flash: { color: PALETTE.paperBright, duration: 0.16 } },
    }),
    makeShot("03C Isometric Cube", 2.0, STAGE_X.galleryCube, {
      orthoHeight: 6.0,
      toOrthoHeight: 5.88,
      easing: "ease_out",
      transition: { wipe: { angle: 90, color: PALETTE.cobalt, duration: 0.28 } },
    }),
    makeShot("03D Acoustic Wave", 2.0, STAGE_X.galleryWave, {
      orthoHeight: 6.0,
      toOrthoHeight: 5.88,
      easing: "ease_out",
      transition: { whip: { angle: 0, distance: 1.25, duration: 0.28 } },
    }),
    makeShot("04 Studio UI Card", 8.0, STAGE_X.studioUi, {
      orthoHeight: 6.12,
      toOrthoHeight: 5.94,
      easing: "ease_in_out",
      transition: { fade: { color: PALETTE.paper, duration: 0.36 } },
    }),
    makeShot("05 Wireframe Wipe", 6.0, STAGE_X.wipe, {
      orthoHeight: 6.0,
      toOrthoHeight: 5.92,
      easing: "ease_in_out",
      transition: { wipe: { angle: 0, color: PALETTE.ink, duration: 0.34 } },
    }),
    makeShot("06 Capabilities", 6.0, STAGE_X.metrics, {
      orthoHeight: 6.06,
      toOrthoHeight: 5.94,
      easing: "ease_out",
      transition: { flash: { color: PALETTE.paperBright, duration: 0.2 } },
    }),
    makeShot("07 Crisp Vector Zoom", 4.0, STAGE_X.zoom, {
      orthoHeight: 6.0,
      toOrthoHeight: 0.75,
      easing: "ease_in_out",
      transition: { whip: { angle: 0, distance: 1.2, duration: 0.3 } },
    }),
    makeShot("08 Grid and End Card", 4.0, STAGE_X.grid, {
      orthoHeight: 3.1,
      toOrthoHeight: 6.15,
      easing: "ease_out",
      transition: { fade: { color: PALETTE.paper, duration: 0.28 } },
    }),
  ];

  const totalShotDur = shots.reduce((s, sh) => s + sh.duration, 0);
  if (Math.abs(totalShotDur - DURATION_SEC) > 1e-6) {
    throw new Error(`Shot durations sum to ${totalShotDur}, expected ${DURATION_SEC}`);
  }

  const doc: SceneDocument = {
    id: "motion-studio-svg2d-promo",
    name: "Motion Studio SVG 2D Promo",
    template: "empty-studio",
    render_asset: null,
    verify_asset: null,
    thumb_position: "0,0",
    updated: "2026-12-24",
    loc: objects.length,
    tris: 0,
    default_selection: "b1_line2",
    main_script: "scene.motion",
    graph_file: "graph.json",
    active_camera: "cam_main",
    environment: { intensity: 1, rotation: 0, cyclorama_color: PALETTE.paper },
    post: { ao: 0, ao_enabled: false, exposure_ev: 0.5, tonemap: "neutral" },
    render: { path_tracer: false, shading: "lit", spp: 1, max_spp: 1, bounces: 0 },
    timeline: {
      fps: FPS,
      frames: TOTAL_FRAMES,
      loop: false,
      markers: [0, 144, 288, 480, 672, 816, 960, 1056, TOTAL_FRAMES],
      tracks,
    },
    shots,
    materials: MATERIALS,
    objects,
    scripts: [],
    bindings: [],
    graph: { nodes: [], edges: [] },
  };

  checkRules(JSON.stringify(doc));
  return doc;
}

const outDir = resolve(process.argv[2] ?? "/tmp/motion-studio-svg2d-promo");
await mkdir(join(outDir, "scene"), { recursive: true });
await mkdir(join(outDir, "assets"), { recursive: true });

const doc = buildPromoDocument();
await writeFile(
  join(outDir, "project.motion.json"),
  JSON.stringify(
    {
      schema_version: 1,
      id: doc.id,
      name: doc.name,
      branch: "main",
      roles: {},
      scripts: [],
    },
    null,
    2,
  ),
);
await writeFile(join(outDir, "scene/scene.json"), JSON.stringify(doc, null, 2));

console.log(
  `Built ${doc.name}: ${doc.objects.length} objects, ${doc.timeline.tracks.length} tracks, ${doc.shots?.length ?? 0} shots, ${doc.timeline.frames} frames @ ${doc.timeline.fps} fps (${DURATION_SEC}s)`,
);
console.log(`Project dir: ${outDir}`);
