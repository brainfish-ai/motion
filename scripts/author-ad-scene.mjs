// Authors a product-ad test project from the empty stage: procedural textures (all drawn here),
// then typed edits through the MCP server, the same path an agent takes.
//
//   node scripts/author-ad-scene.mjs <project dir>
//
// Builds `motion-studio-mcp` with cargo first. Set CHROME_PATH to use a particular Chrome.
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { launch, ROOT } from "./lib/app.mjs";

const SEED = `${ROOT}crates/studio-db/seeds/empty/`;
const FPS = 24;
const FRAMES = 120;

/** The empty sample written in the on-disk project layout. */
async function emptyProject(dir, name) {
  const seed = JSON.parse(await readFile(`${SEED}project.json`, "utf8"));
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, "scene"), { recursive: true });
  await mkdir(join(dir, "assets"), { recursive: true });
  await writeFile(
    join(dir, "project.motion.json"),
    JSON.stringify({ schema_version: 1, id: "solstice-cola", name, branch: "main", roles: {}, scripts: seed.script_files }, null, 2),
  );
  await writeFile(join(dir, "scene/scene.json"), JSON.stringify({ ...seed.document, id: "solstice-cola", name, scripts: [] }, null, 2));
  for (const script of seed.script_files) await writeFile(join(dir, "scene", script), await readFile(SEED + script));
}

/** Draws every texture on canvases in the page, seeded so a rebuild is identical. */
async function textures() {
  const font = await readFile(`${ROOT}node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2`);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    return await page.evaluate(async (fontData) => {
      const face = new FontFace("Label", `url(data:font/woff2;base64,${fontData})`, { weight: "100 900" });
      document.fonts.add(await face.load());
      let seed = 7;
      const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
      const surface = (w, h) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        return [c, c.getContext("2d")];
      };

      // Label: cream paper with a dark band, set in type. u = 0.5 faces the camera.
      const [label, l] = surface(2048, 640);
      l.fillStyle = "#efe6d2";
      l.fillRect(0, 0, 2048, 640);
      l.fillStyle = "#8c1d18";
      l.fillRect(0, 40, 2048, 14);
      l.fillRect(0, 586, 2048, 14);
      l.textAlign = "center";
      l.fillStyle = "#8c1d18";
      l.font = "800 150px Label";
      l.fillText("SOLSTICE", 1024, 330);
      l.fillStyle = "#1d1a17";
      l.font = "500 58px Label";
      l.letterSpacing = "18px";
      l.fillText("CRAFT COLA", 1024, 430);
      l.font = "400 36px Label";
      l.letterSpacing = "6px";
      l.fillText("CANE SUGAR · KOLA NUT · CITRUS", 1024, 510);
      l.fillText("330 ML", 1024, 170);
      for (const x of [180, 1868]) {
        l.strokeStyle = "#8c1d18";
        l.lineWidth = 6;
        l.beginPath();
        l.arc(x, 320, 74, 0, Math.PI * 2);
        l.stroke();
        l.font = "700 54px Label";
        l.letterSpacing = "0px";
        l.fillStyle = "#8c1d18";
        l.fillText("S", x, 339);
      }

      // Condensation: a height field of droplets, turned into normal and roughness maps.
      const N = 1024;
      const height = new Float32Array(N * N);
      const drop = (cx, cy, r, h, stretch = 1) => {
        for (let y = Math.floor(cy - r * stretch); y <= cy + r * stretch; y++) {
          for (let x = Math.floor(cx - r); x <= cx + r; x++) {
            const d = ((x - cx) / r) ** 2 + ((y - cy) / (r * stretch)) ** 2;
            if (d >= 1) continue;
            const i = ((y + N) % N) * N + ((x + N) % N);
            height[i] = Math.max(height[i], h * Math.sqrt(1 - d));
          }
        }
      };
      for (let i = 0; i < 2600; i++) drop(random() * N, random() * N, 1.5 + random() * 3.5, 2 + random() * 2);
      for (let i = 0; i < 260; i++) drop(random() * N, random() * N, 6 + random() * 9, 5 + random() * 4, 1.1 + random() * 0.3);
      for (let i = 0; i < 14; i++) {
        const x = random() * N;
        const y = random() * N;
        for (let k = 0; k < 40; k++) drop(x + Math.sin(k / 7) * 2, y + k * 3, 3, 1.5);
        drop(x, y + 122, 9, 7, 1.35);
      }
      const [normal, n] = surface(N, N);
      const [rough, r] = surface(N, N);
      const nd = n.createImageData(N, N);
      const rd = r.createImageData(N, N);
      const at = (x, y) => height[((y + N) % N) * N + ((x + N) % N)];
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const dx = (at(x + 1, y) - at(x - 1, y)) / 2;
          const dy = (at(x, y + 1) - at(x, y - 1)) / 2;
          // Green points up the image, the OpenGL convention.
          const len = Math.hypot(dx, dy, 1);
          const i = (y * N + x) * 4;
          nd.data[i] = 127.5 - (127.5 * dx) / len;
          nd.data[i + 1] = 127.5 + (127.5 * dy) / len;
          nd.data[i + 2] = 127.5 + 127.5 / len;
          nd.data[i + 3] = 255;
          const value = at(x, y) > 0.2 ? 30 : 190 + random() * 30;
          rd.data[i] = rd.data[i + 1] = rd.data[i + 2] = value;
          rd.data[i + 3] = 255;
        }
      }
      n.putImageData(nd, 0, 0);
      r.putImageData(rd, 0, 0);

      // Brushed metal: long horizontal streaks.
      const [metal, m] = surface(1024, 1024);
      m.fillStyle = "#c9a96a";
      m.fillRect(0, 0, 1024, 1024);
      for (let i = 0; i < 5000; i++) {
        const shade = 140 + random() * 115;
        m.fillStyle = `rgba(${shade},${shade * 0.86},${shade * 0.58},0.35)`;
        m.fillRect(random() * 1024, random() * 1024, 60 + random() * 300, 1);
      }

      // Studio sky: a dim room with two soft boxes.
      const [sky, s] = surface(2048, 1024);
      const floor = s.createLinearGradient(0, 0, 0, 1024);
      floor.addColorStop(0, "#4a423c");
      floor.addColorStop(0.55, "#201b19");
      floor.addColorStop(1, "#0c0a09");
      s.fillStyle = floor;
      s.fillRect(0, 0, 2048, 1024);
      s.filter = "blur(24px)";
      s.fillStyle = "#fff4e6";
      s.fillRect(420, 180, 260, 300);
      s.fillStyle = "#cfe0ff";
      s.fillRect(1420, 220, 140, 380);

      return Object.fromEntries(
        Object.entries({ "label-solstice": label, "normal-condensation": normal, "roughness-condensation": rough, "albedo-brushed-brass": metal, "sky-studio": sky }).map(
          ([name, canvas]) => [name, canvas.toDataURL("image/png")],
        ),
      );
    }, font.toString("base64"));
  } finally {
    await browser.close();
  }
}

/** Sends ops through `motion-studio-mcp --stdio`, which saves the project after each turn. */
async function apply(dir, batches) {
  execFileSync("cargo", ["build", "-q", "-p", "studio-mcp"], { cwd: ROOT, stdio: "inherit" });
  const server = spawn(join(process.env.CARGO_TARGET_DIR ?? `${ROOT}target`, "debug/motion-studio-mcp"), ["--stdio", "--project", dir], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: server.stdout });
  const replies = lines[Symbol.asyncIterator]();
  let id = 0;
  const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const call = async (method, params) => {
    send({ id: ++id, method, params });
    const { value } = await replies.next();
    return JSON.parse(value);
  };
  await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "author-ad-scene", version: "1" } });
  send({ method: "notifications/initialized" });
  for (const [title, ops] of batches) {
    const reply = await call("tools/call", { name: "scene_apply_ops", arguments: { title, ops } });
    if (reply.error || reply.result.isError) throw new Error(`${title}: ${JSON.stringify(reply.error ?? reply.result.content)}`);
    console.log(`  applied ${title} (${ops.length} ops)`);
  }
  server.stdin.end();
  await new Promise((done) => server.on("exit", done));
}

const key = (object_id, property, frame, value, easing) => ({
  type: "SetKeyframe",
  object_id,
  property,
  frame,
  value,
  ...(easing && { easing }),
});

/** Keys for a light or camera position at a few frames. */
const path = (object, prefix, points) =>
  points.flatMap(([frame, at]) => ["x", "y", "z"].map((axis, i) => key(object, `${prefix}.${axis}`, frame, at[i])));

const BOTTLE = [
  [0, 0], [0.13, 0], [0.152, 0.014], [0.158, 0.05], [0.158, 0.165], [0.15, 0.19], [0.15, 0.5], [0.158, 0.522],
  [0.157, 0.56], [0.143, 0.62], [0.112, 0.675], [0.078, 0.728], [0.062, 0.775], [0.056, 0.83], [0.056, 0.86],
  [0.065, 0.866], [0.065, 0.882], [0, 0.882],
];
const CAP = [[0, 0.866], [0.07, 0.866], [0.074, 0.872], [0.072, 0.912], [0.064, 0.922], [0, 0.924]];

const BATCHES = [
  [
    "Materials for the bottle",
    [
      { type: "AddMaterial", id: "cola_glass", label: "Cola Glass", base_color: "#3a1207", roughness: 0.55, metallic: 0, clearcoat: 1, clearcoat_roughness: 0.04,
        textures: { normal: "assets/normal-condensation.png", roughness: "assets/roughness-condensation.png" } },
      { type: "AddMaterial", id: "label_paper", label: "Label", base_color: "#ffffff", roughness: 0.62, clearcoat: 0.5, clearcoat_roughness: 0.2,
        textures: { albedo: "assets/label-solstice.png", normal: "assets/normal-condensation.png" } },
      { type: "AddMaterial", id: "brass_cap", label: "Brushed Brass", base_color: "#ffffff", metallic: 1, roughness: 0.3,
        textures: { albedo: "assets/albedo-brushed-brass.png" } },
      { type: "AddMaterial", id: "plinth_stone", label: "Black Stone", base_color: "#17130f", roughness: 0.38, clearcoat: 0.4 },
      { type: "AddMaterial", id: "ice", label: "Ice", base_color: "#e8f2f6", roughness: 0.08, transmission: 0.92, ior: 1.31 },
    ],
  ],
  [
    "Hero product and set",
    [
      { type: "UpdateMaterial", id: "cyclorama", base_color: "#3a0c09", roughness: 0.9 },
      { type: "AddObject", id: "plinth", label: "Plinth", geometry: { type: "cylinder", radius: 0.36, height: 0.07 }, transform: { position: [0, 0.035, 0] }, material_id: "plinth_stone" },
      { type: "AddObject", id: "bottle", label: "Cola_Bottle", geometry: { type: "lathe", points: BOTTLE, segments: 96 }, transform: { position: [0, 0.07, 0] }, material_id: "cola_glass" },
      { type: "AddObject", id: "label", label: "Bottle_Label", parent: "bottle", geometry: { type: "lathe", points: [[0.1515, 0.2], [0.1515, 0.49]], segments: 96 }, material_id: "label_paper" },
      { type: "AddObject", id: "cap", label: "Crown_Cap", parent: "bottle", geometry: { type: "lathe", points: CAP, segments: 64 }, material_id: "brass_cap" },
      { type: "AddObject", id: "ice_a", label: "Ice_A", geometry: { type: "box", size: [0.1, 0.1, 0.1] }, transform: { position: [-0.66, 0.05, -0.04], rotation: [0, 28, 0] }, material_id: "ice" },
      { type: "AddObject", id: "ice_b", label: "Ice_B", geometry: { type: "box", size: [0.08, 0.08, 0.08] }, transform: { position: [-0.6, 0.04, 0.16], rotation: [0, -12, 0] }, material_id: "ice" },
      { type: "AddObject", id: "ice_c", label: "Ice_C", geometry: { type: "box", size: [0.09, 0.09, 0.09] }, transform: { position: [0.64, 0.045, -0.04], rotation: [0, 41, 0] }, material_id: "ice" },
    ],
  ],
  [
    "Studio lights, camera and sky",
    [
      { type: "RemoveLight", id: "softbox_key" },
      { type: "RemoveLight", id: "rim_fill" },
      { type: "AddLight", id: "softbox_key", label: "Softbox_Key", kind: "area", position: [-1.6, 2.1, 1.7], target: [0, 0.45, 0], kelvin: 4800, intensity: 0.75 },
      { type: "AddLight", id: "rim_warm", label: "Rim_Warm", kind: "spot", position: [1.3, 1.1, -0.9], target: [0, 0.55, 0], kelvin: 3600, intensity: 1.3, angle: 26 },
      { type: "AddLight", id: "rim_cool", label: "Rim_Cool", kind: "spot", position: [-1.3, 0.9, -0.8], target: [0, 0.5, 0], kelvin: 8200, intensity: 0.8, angle: 26 },
      { type: "AddLight", id: "backdrop_wash", label: "Backdrop_Wash", kind: "spot", position: [0, 2.6, 0.6], target: [0, 0.5, -3], kelvin: 3400, intensity: 0.55, angle: 34 },
      { type: "AddCamera", id: "cam_hero", label: "Camera_Ad_55mm", position: [-1.2, 1.0, 3.55], target: [0, 0.5, 0], focal_mm: 55, aperture: 4 },
      { type: "SetActiveCamera", id: "cam_hero" },
      { type: "SetEnvironment", sky_asset: "assets/sky-studio.png", intensity: 1, rotation: 20, cyclorama_color: "#3a0c09" },
      { type: "SetPostParam", param: "ao", value: 0.55 },
      { type: "SetPostParam", param: "exposure_ev", value: 0.15 },
    ],
  ],
  [
    "Five second camera move and light sweep",
    [
      { type: "SetTimeline", fps: FPS, frames: FRAMES, loop: false, markers: [0, 48, 96, FRAMES] },
      ...path("cam_hero", "cam.pos", [
        [0, [-1.2, 1.0, 3.55]],
        [60, [-0.3, 0.84, 3.4]],
        [119, [0.55, 0.8, 3.2]],
      ]),
      key("cam_hero", "cam.target.y", 0, 0.5),
      key("cam_hero", "cam.target.y", 119, 0.48),
      key("bottle", "rot.y", 0, -34, "ease_out"),
      key("bottle", "rot.y", 96, 6, "ease_in_out"),
      key("bottle", "rot.y", 119, 10),
      ...path("rim_warm", "pos", [
        [0, [0.4, 1.3, -1.5]],
        [60, [1.3, 1.1, -0.9]],
        [119, [1.6, 1.0, 0.2]],
      ]),
      ...path("rim_cool", "pos", [
        [0, [-1.6, 0.9, 0.1]],
        [119, [-0.8, 1.2, -1.3]],
      ]),
      key("softbox_key", "light.intensity", 0, 0.35, "ease_out"),
      key("softbox_key", "light.intensity", 36, 0.75),
    ],
  ],
];

const dir = resolve(process.argv[2] ?? `${ROOT}artifacts/ad-project`);
await emptyProject(dir, "Solstice Cola");
for (const [name, url] of Object.entries(await textures())) {
  await writeFile(join(dir, "assets", `${name}.png`), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
}
console.log(`textures written to ${join(dir, "assets")}`);
await apply(dir, BATCHES);
console.log(`project ready: ${dir}`);
