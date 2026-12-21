import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { stillShot } from "./capture";
import { decodePng, lumaSpread } from "./png";

// Set SCREENSHOT_DIR to keep the screenshots somewhere (CI uploads them).
const outDir = process.env.SCREENSHOT_DIR ?? join(import.meta.dirname, "..", "test-results", "screenshots");
mkdirSync(outDir, { recursive: true });

const EXAMPLES = ["viral-x-loop", "slide-hero", "interactive-state-machine"];

const logs: string[] = [];

/** 8x8 PNG: a red/blue checker of 4px squares. */
const CHECKER =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHUlEQVR42mP4r6DwHxkrOPxHwQx0UIAugK6BDgoA3a2TgW3VlccAAAAASUVORK5CYII=";

/** 8x8 hand-authored normal map (tangent space): 2px ridges tilting left, then right. */
const RIDGES_NORMAL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAF0lEQVR4nGMwbnhm3PDsDBghsxmGlgQAGgl5YVx+9e8AAAAASUVORK5CYII=";

/** 8x8 hand-authored metal/rough map (G rough, B metal): glossy-metal / rough-dielectric checker. */
const CHECKER_MR =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAGklEQVR4nGNg+M+AQBr/EYiaEsgcZEXUkwAAvW5EwVXPIRIAAAAASUVORK5CYII=";

/** A 2x2 quad as a .glb (one mesh, positions and indices). */
const QUAD_GLB =
  "data:model/gltf-binary;base64,Z2xURgIAAAAMAgAAtAEAAEpTT057ImFzc2V0Ijp7InZlcnNpb24iOiIyLjAifSwic2NlbmVzIjpbeyJub2RlcyI6WzBdfV0sIm5vZGVzIjpbeyJtZXNoIjowfV0sIm1lc2hlcyI6W3sicHJpbWl0aXZlcyI6W3siYXR0cmlidXRlcyI6eyJQT1NJVElPTiI6MH0sImluZGljZXMiOjF9XX1dLCJidWZmZXJzIjpbeyJieXRlTGVuZ3RoIjo2MH1dLCJidWZmZXJWaWV3cyI6W3siYnVmZmVyIjowLCJieXRlTGVuZ3RoIjo0OH0seyJidWZmZXIiOjAsImJ5dGVPZmZzZXQiOjQ4LCJieXRlTGVuZ3RoIjoxMn1dLCJhY2Nlc3NvcnMiOlt7ImJ1ZmZlclZpZXciOjAsImNvbXBvbmVudFR5cGUiOjUxMjYsImNvdW50Ijo0LCJ0eXBlIjoiVkVDMyIsIm1pbiI6Wy0xLC0xLDBdLCJtYXgiOlsxLDEsMF19LHsiYnVmZmVyVmlldyI6MSwiY29tcG9uZW50VHlwZSI6NTEyMywiY291bnQiOjYsInR5cGUiOiJTQ0FMQVIifV19ICAgPAAAAEJJTgAAAIC/AACAvwAAAAAAAIA/AACAvwAAAAAAAIA/AACAPwAAAAAAAIC/AACAPwAAAAAAAAEAAgAAAAIAAwA=";

/** A hand-authored two-bone arm (.gltf, buffer inline): a 0.2 wide strip from
 * y = 0 to 2, skinned to a shoulder and an elbow at y = 1, with one 1 s clip,
 * "bend", that turns the elbow +90 degrees about z. */
const ARM_BUFFER =
  "zczMvQAAAAAAAAAAzczMPQAAAAAAAAAAzczMvQAAgD8AAAAAzczMPQAAgD8AAAAAzczMvQAAAEAAAAAAzczMPQAAAEAAAAAAAAABAAMAAAADAAIAAgADAAUAAgAFAAQAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAAA/AAAAPwAAAAAAAAAAAAAAPwAAAD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAAAAAACAPwAAgD8AAAAAAAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAIC/AAAAAAAAgD8AAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAPMENT/zBDU/";
const ARM_GLTF = `data:model/gltf+json;base64,${Buffer.from(
  JSON.stringify({"asset": {"version": "2.0"}, "scenes": [{"nodes": [0, 1]}], "nodes": [{"name": "arm", "mesh": 0, "skin": 0}, {"name": "shoulder", "children": [2]}, {"name": "elbow", "translation": [0, 1, 0]}], "meshes": [{"name": "Arm", "primitives": [{"attributes": {"POSITION": 0, "JOINTS_0": 2, "WEIGHTS_0": 3}, "indices": 1}]}], "skins": [{"joints": [1, 2], "inverseBindMatrices": 4}], "animations": [{"name": "bend", "samplers": [{"input": 5, "output": 6}], "channels": [{"sampler": 0, "target": {"node": 2, "path": "rotation"}}]}], "buffers": [{"byteLength": 384, "uri": "data:application/octet-stream;base64,ARM_BUFFER"}], "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 72}, {"buffer": 0, "byteOffset": 72, "byteLength": 24}, {"buffer": 0, "byteOffset": 96, "byteLength": 24}, {"buffer": 0, "byteOffset": 120, "byteLength": 96}, {"buffer": 0, "byteOffset": 216, "byteLength": 128}, {"buffer": 0, "byteOffset": 344, "byteLength": 8}, {"buffer": 0, "byteOffset": 352, "byteLength": 32}], "accessors": [{"bufferView": 0, "componentType": 5126, "count": 6, "type": "VEC3"}, {"bufferView": 1, "componentType": 5123, "count": 12, "type": "SCALAR"}, {"bufferView": 2, "componentType": 5121, "count": 6, "type": "VEC4"}, {"bufferView": 3, "componentType": 5126, "count": 6, "type": "VEC4"}, {"bufferView": 4, "componentType": 5126, "count": 2, "type": "MAT4"}, {"bufferView": 5, "componentType": 5126, "count": 2, "type": "SCALAR"}, {"bufferView": 6, "componentType": 5126, "count": 2, "type": "VEC4"}]}).replace("ARM_BUFFER", ARM_BUFFER),
).toString("base64")}`;

/** The same quad (toGlb) with one morph target, `lift`, that raises its top edge by 2. */
const MORPH_QUAD_GLB =
  "data:model/gltf-binary;base64,Z2xURgIAAABMBAAAlAMAAEpTT057ImFzc2V0Ijp7InZlcnNpb24iOiIyLjAiLCJnZW5lcmF0b3IiOiJtb3Rpb24tc2RrIG1vZGVsIn0sInNjZW5lIjowLCJzY2VuZXMiOlt7Im5vZGVzIjpbMF19XSwibm9kZXMiOlt7Im5hbWUiOiJxdWFkIiwibWVzaCI6MH1dLCJtZXNoZXMiOlt7Im5hbWUiOiJxdWFkIiwicHJpbWl0aXZlcyI6W3siYXR0cmlidXRlcyI6eyJQT1NJVElPTiI6MCwiTk9STUFMIjoxfSwiaW5kaWNlcyI6MiwibW9kZSI6NCwidGFyZ2V0cyI6W3siUE9TSVRJT04iOjN9XX1dLCJ3ZWlnaHRzIjpbMF0sImV4dHJhcyI6eyJ0YXJnZXROYW1lcyI6WyJsaWZ0Il19fV0sImFjY2Vzc29ycyI6W3siYnVmZmVyVmlldyI6MCwiY29tcG9uZW50VHlwZSI6NTEyNiwiY291bnQiOjQsInR5cGUiOiJWRUMzIiwibWluIjpbLTEsLTEsMF0sIm1heCI6WzEsMSwwXX0seyJidWZmZXJWaWV3IjoxLCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6NCwidHlwZSI6IlZFQzMifSx7ImJ1ZmZlclZpZXciOjIsImNvbXBvbmVudFR5cGUiOjUxMjMsImNvdW50Ijo2LCJ0eXBlIjoiU0NBTEFSIn0seyJidWZmZXJWaWV3IjozLCJjb21wb25lbnRUeXBlIjo1MTI2LCJjb3VudCI6NCwidHlwZSI6IlZFQzMiLCJtaW4iOlswLDAsMF0sIm1heCI6WzAsMiwwXX1dLCJidWZmZXJWaWV3cyI6W3siYnVmZmVyIjowLCJieXRlT2Zmc2V0IjowLCJieXRlTGVuZ3RoIjo0OCwidGFyZ2V0IjozNDk2Mn0seyJidWZmZXIiOjAsImJ5dGVPZmZzZXQiOjQ4LCJieXRlTGVuZ3RoIjo0OCwidGFyZ2V0IjozNDk2Mn0seyJidWZmZXIiOjAsImJ5dGVPZmZzZXQiOjk2LCJieXRlTGVuZ3RoIjoxMiwidGFyZ2V0IjozNDk2M30seyJidWZmZXIiOjAsImJ5dGVPZmZzZXQiOjEwOCwiYnl0ZUxlbmd0aCI6NDgsInRhcmdldCI6MzQ5NjJ9XSwiYnVmZmVycyI6W3siYnl0ZUxlbmd0aCI6MTU2fV19nAAAAEJJTgAAAIC/AACAvwAAAAAAAIA/AACAvwAAAAAAAIA/AACAPwAAAAAAAIC/AACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAgD8AAAEAAgAAAAIAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAQAAAAAA=";

test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) {
    const gpu = await page.evaluate(() => window.motion?.player?.gpuError() ?? "").catch(() => "");
    console.log(`--- browser console (${info.title}) ---\n${logs.join("\n")}\ngpuError: ${gpu}`);
  }
  logs.length = 0;
});

async function open(page: Page, backend: string, example: string, extra = "") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    logs.push(`${m.type()}: ${m.text()}`);
    if (m.type() === "error" || /Invalid|error/i.test(m.text())) errors.push(m.text());
  });
  await page.goto(`/?example=${example}&backend=${backend}${extra}`);
  await page.waitForFunction(() => window.motion?.error || (window.motion?.frames ?? 0) > 3);
  expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
  expect(await page.evaluate(() => window.motion.player!.backend)).toBe(backend);
  return errors;
}

/** A 4x4 flat normal map (rgb 128,128,255) as a PNG data URI. */
const FLAT_NORMAL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGNoaPgPRwzEcQA20R/x6taOpAAAAABJRU5ErkJggg==";

async function shoot(page: Page, name: string) {
  const png = await stillShot(page, "main", { path: join(outDir, `${name}.png`) });
  return lumaSpread(png);
}

test.describe("playground", () => {
  for (const example of EXAMPLES) {
    test(`renders ${example}`, async ({ page }, info) => {
      const backend = info.project.metadata.backend as string;
      const errors = await open(page, backend, example);
      const stats = await page.evaluate(() => window.motion.player!.stats);
      expect(stats.drawCalls).toBeGreaterThan(0);
      expect(stats.instances).toBeGreaterThan(0);
      await page.waitForTimeout(1500);
      // A blank or single-color canvas has almost no luma variation.
      expect(await shoot(page, `${backend}-${example}`)).toBeGreaterThan(8);
      expect(errors).toEqual([]);
    });
  }

  test("plays an SVG scene expanded by the CLI", async ({ page }, info) => {
    // `motion-sdk expand examples/svg-painter.json`: SVG parts become plain
    // shape nodes with generated ids (`painter#arm-right.rest`), which the
    // authoring bundle draws like any 2D shapes.
    const backend = info.project.metadata.backend as string;
    const scene = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "svg-painter.player.json"), "utf8"));
    const errors = await open(page, backend, "viral-x-loop");
    const viral = await page.evaluate(() => window.motion.player!.stats.drawCalls);
    await page.evaluate((s) => window.motion.player!.load(s), scene);
    const loaded = await page.evaluate(() => window.motion.frames);
    await page.waitForFunction((f) => window.motion.frames > f + 3, loaded);
    await page.waitForTimeout(1500);
    const stats = await page.evaluate(() => window.motion.player!.stats);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(stats.rejected).toBe(0);
    expect(stats.drawCalls).toBeGreaterThanOrEqual(30);
    expect(stats.drawCalls).not.toBe(viral);
    expect(await shoot(page, `${backend}-svg-painter`)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("grounds resting objects with post.ao on WebGL2", async ({ page }, info) => {
    test.skip(info.project.metadata.backend !== "webgl2", "every WebGL2 bundle carries post.ao; the lean WebGPU ones do not");
    const scene = (ao?: object) => ({
      camera: { position: [0, 1.5, 4.4], target: [0, 0.55, 0], fov: 40 },
      environment: { background: { solid: "#9aa4b0" } },
      lighting: {
        rig: null,
        lights: {
          amb: { ambient: { color: "#ffffff", intensity: 0.75 } },
          sun: { directional: { color: "#fff5e0", intensity: 1.5, direction: [-0.5, -1.0, -0.3], cast_shadows: false } },
        },
      },
      materials: { m: { color: "#e6e2da", roughness: 0.9 } },
      nodes: {
        floor: { mesh: { geometry: { plane: { size: [12, 12] } }, material: "m" }, transform: { rotation: [-90, 0, 0] } },
        plinth: { mesh: { geometry: { box: { size: [1, 0.8, 1] } }, material: "m" }, transform: { position: [0, 0.4, 0] } },
        ball: { mesh: { geometry: { sphere: { radius: 0.35 } }, material: "m" }, transform: { position: [0, 1.15, 0] } },
        foot: { mesh: { geometry: { cylinder: { radius: 0.22, height: 0.5 } }, material: "m" }, transform: { position: [1.15, 0.25, 0.3] } },
      },
      post: { bloom: 0, vignette: 0, tone_mapping: "neutral", ...(ao ? { ao } : {}) },
    });
    const errors = await open(page, "webgl2", "viral-x-loop");
    const frame = async (s: object, name: string) => {
      await page.evaluate((s) => window.motion.player!.load(s), s);
      const loaded = await page.evaluate(() => window.motion.frames);
      await page.waitForFunction((f) => window.motion.frames > f + 3, loaded);
      expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
      expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
      return decodePng(await stillShot(page, "main", { path: join(outDir, `${name}.png`) }));
    };
    const flat = await frame(scene(), "webgl2-ao-off");
    const off = await frame(scene({ strength: 0, contact_shadows: 0 }), "webgl2-ao-zero");
    const grounded = await frame(scene({ strength: 1.1, radius: 0.8, contact_shadows: 0.8, contact_length: 0.6 }), "webgl2-ao-on");
    const luma = (img: ReturnType<typeof decodePng>, i: number) =>
      0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2];
    let darker = 0;
    let lighter = 0;
    let zeroDiff = 0;
    for (let i = 0; i < flat.data.length; i += flat.channels) {
      const d = luma(flat, i) - luma(grounded, i);
      if (d > 12) darker++;
      if (d < -3) lighter++;
      zeroDiff = Math.max(zeroDiff, Math.abs(luma(flat, i) - luma(off, i)));
    }
    const pixels = flat.data.length / flat.channels;
    // Contact darkening is local: a visible band under the objects, nothing brightened, open floor and sky untouched.
    expect(darker / pixels).toBeGreaterThan(0.002);
    expect(darker / pixels).toBeLessThan(0.15);
    expect(lighter / pixels).toBeLessThan(0.001);
    expect(zeroDiff).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test("plays an SVG drawing on the default bundles", async ({ page }, info) => {
    // examples/svg-painter.json as written: the authoring bundle and the
    // WebGL2 fallback both carry the SVG reader, so no `motion-sdk expand`.
    const backend = info.project.metadata.backend as string;
    const scene = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "examples", "svg-painter.json"), "utf8"));
    const errors = await open(page, backend, "viral-x-loop");
    const viral = await page.evaluate(() => window.motion.player!.stats.drawCalls);
    await page.evaluate((s) => window.motion.player!.load(s), scene);
    const loaded = await page.evaluate(() => window.motion.frames);
    await page.waitForFunction((f) => window.motion.frames > f + 3, loaded);
    await page.waitForTimeout(1500);
    const stats = await page.evaluate(() => window.motion.player!.stats);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(stats.rejected).toBe(0);
    expect(stats.drawCalls).toBeGreaterThanOrEqual(30);
    expect(stats.drawCalls).not.toBe(viral);
    expect(await shoot(page, `${backend}-svg-drawing`)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("look_at turns a node in 3D toward a goal at runtime", async ({ page }, info) => {
    // `constrain: [{look_at}]` (authoring bundle and WebGL2): the head's +z
    // nose follows the goal when a patch moves it.
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "viral-x-loop");
    const scene = JSON.stringify({
      camera: { position: [0, 0, 8], target: [0, 0, 0], fov: 40 },
      environment: { background: { solid: "#000000" }, reflections: "none" },
      materials: { ink: { unlit: true, color: "#ffffff" } },
      nodes: {
        head: { mesh: { geometry: { box: { size: [0.6, 0.6, 0.6] } }, material: "ink" }, constrain: [{ look_at: { at: "goal" } }] },
        nose: { parent: "head", transform: { position: [0, 0, 1.2] }, mesh: { geometry: { box: { size: [0.3, 0.3, 1.2] } }, material: "ink" } },
        goal: { transform: { position: [3, 0, 0] } },
      },
    });
    await page.evaluate((s) => window.motion.player!.load(s), scene);
    await page.waitForTimeout(800);
    await shoot(page, `${backend}-look-right`);
    const right = readFileSync(join(outDir, `${backend}-look-right.png`));
    await page.evaluate(() => window.motion.player!.patch([{ op: "replace", path: "/nodes/goal/transform/position", value: [0, 3, 0] }]));
    await page.waitForTimeout(800);
    await shoot(page, `${backend}-look-up`);
    const up = readFileSync(join(outDir, `${backend}-look-up.png`));
    expect(up.equals(right)).toBe(false);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("plays a rigged walk on the default bundles", async ({ page }, info) => {
    // examples/rig-walk.json: IK legs on planted goals, a spear carried with
    // `attach` and a hand reaching for its grip. The authoring bundle and the
    // WebGL2 fallback both carry the rig solver.
    const backend = info.project.metadata.backend as string;
    const scene = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "examples", "rig-walk.json"), "utf8"));
    const errors = await open(page, backend, "viral-x-loop");
    await page.evaluate((s) => window.motion.player!.load(s), scene);
    const loaded = await page.evaluate(() => window.motion.frames);
    await page.waitForFunction((f) => window.motion.frames > f + 3, loaded);
    await page.waitForTimeout(1500);
    const stats = await page.evaluate(() => window.motion.player!.stats);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(stats.rejected).toBe(0);
    expect(stats.drawCalls).toBeGreaterThanOrEqual(30);
    expect(await shoot(page, `${backend}-rig-walk`)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("plays a stylised scene on the default bundles", async ({ page }, info) => {
    // An SVG drawing expanded by the CLI, with `post.stylise` (hatch, ink,
    // paper, posterize, boil) and light rays: the authoring bundle and the
    // WebGL2 fallback both carry the stylise pass.
    const backend = info.project.metadata.backend as string;
    const scene = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "stylise.player.json"), "utf8"));
    const errors = await open(page, backend, "viral-x-loop");
    await page.evaluate((s) => window.motion.player!.load(s), scene);
    const loaded = await page.evaluate(() => window.motion.frames);
    await page.waitForFunction((f) => window.motion.frames > f + 3, loaded);
    await page.waitForTimeout(1500);
    const stats = await page.evaluate(() => window.motion.player!.stats);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(stats.rejected).toBe(0);
    expect(stats.drawCalls).toBeGreaterThan(0);
    expect(await shoot(page, `${backend}-stylise`)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("plays a pixel-art scene on the default bundles", async ({ page }, info) => {
    // `post.pixel_art` (low-resolution scene, palette vote, dither, outline,
    // nearest-neighbour blit): the authoring bundle and the WebGL2 fallback
    // both carry it, and Tint accepts the composite shader.
    const backend = info.project.metadata.backend as string;
    const scene = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "apps", "docs", "examples", "pixel-art.json"), "utf8"));
    const errors = await open(page, backend, "viral-x-loop");
    await page.evaluate((s) => window.motion.player!.load(s), scene);
    const loaded = await page.evaluate(() => window.motion.frames);
    await page.waitForFunction((f) => window.motion.frames > f + 3, loaded);
    await page.waitForTimeout(1500);
    const stats = await page.evaluate(() => window.motion.player!.stats);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(stats.rejected).toBe(0);
    expect(stats.drawCalls).toBeGreaterThan(0);
    expect(await shoot(page, `${backend}-pixel-art`)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("plays a Gaussian splat scene from the opt-in splat bundle", async ({ page }, info) => {
    // A `splats` node makes the loader fetch the separate splat bundle for
    // the backend (webgpu-splat / webgl-splat): SDF shapes sampled and lit
    // at load, drawn as splats.
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "splat-corner");
    await page.waitForTimeout(1500);
    const stats = await page.evaluate(() => window.motion.player!.stats);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(stats.rejected).toBe(0);
    expect(stats.drawCalls).toBeGreaterThan(0);
    expect(await shoot(page, `${backend}-splats`)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("splat meshes follow their model's skinned clip", async ({ page }, info) => {
    // `splats.meshes[].animation`: splats sampled from a skinned glTF stay on
    // its surface as the clip bends it (placed on the CPU each frame).
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "splat-corner");
    const scene = JSON.stringify({
      camera: { position: [0, 1, 6], target: [0, 1, 0], fov: 40 },
      post: { bloom: 0, vignette: 0, grain: 0 },
      environment: { background: { solid: "#000000" }, reflections: "none" },
      nodes: {
        arm: {
          splats: {
            falloff: 1,
            spacing: 0.04,
            meshes: [{ src: ARM_GLTF, parts: { Arm: { color: "#ffffff" } }, animation: { clip: "bend", loop: false } }],
          },
        },
      },
    });
    await page.evaluate((s) => window.motion.player!.load(s), scene);
    await page.evaluate(() => window.motion.player!.pause());
    const frame = async (t: number, name: string) => {
      await page.evaluate((t) => window.motion.player!.seek(t), t);
      await page.waitForTimeout(600);
      await shoot(page, `${backend}-${name}`);
      return readFileSync(join(outDir, `${backend}-${name}.png`));
    };
    const rest = await frame(0, "splat-arm-rest");
    expect(lumaSpread(rest)).toBeGreaterThan(1);
    const bent = await frame(1, "splat-arm-bent");
    expect(bent.equals(rest)).toBe(false);
    // Scrubbing back puts the splats back where they were sampled.
    const again = await frame(0, "splat-arm-again");
    expect(Math.abs(lumaSpread(again) - lumaSpread(rest))).toBeLessThan(0.5);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("streams an example as patches with partial renders", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "slide-hero", "&interval=250");
    await page.click("#stream");
    // Sample a rendered revision while the stream is still running. Poll on a
    // timer, not on animation frames: on a software GPU a frame can take longer
    // than the whole stream.
    const partial = (await (
      await page.waitForFunction(
        () => {
          // The status line reads "<sent>/<total> <patch>" while streaming.
          const total = Number(/^\d+\/(\d+) /.exec(document.getElementById("patch")?.textContent ?? "")?.[1] ?? 0);
          const revision = window.motion.player!.stats.revision;
          return window.motion.streaming && revision > 0 && revision < total ? revision : 0;
        },
        undefined,
        { polling: 50 },
      )
    ).jsonValue()) as number;
    await shoot(page, `${backend}-stream-partial`);
    await page.waitForFunction(() => !window.motion.streaming);
    await page.waitForFunction(() => window.motion.player!.stats.revision === window.motion.streamed);
    const s = await page.evaluate(() => ({ ...window.motion.player!.stats, streamed: window.motion.streamed }));
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(s.streamed);
    expect(s.rejected).toBe(0);
    await page.waitForTimeout(800);
    expect(await shoot(page, `${backend}-stream-done`)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("loads a patched-in texture map", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "slide-hero");
    const before = await shoot(page, `${backend}-texture-before`);
    await page.evaluate((src) => {
      window.motion.player!.patch([
        { op: "add", path: "/textures", value: { checker: { src } } },
        { op: "add", path: "/materials/floor/map", value: { texture: "checker", repeat: [6, 6] } },
      ]);
    }, CHECKER);
    await page.waitForFunction(() => window.motion.player!.texturesLoaded >= 1);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
    expect(await shoot(page, `${backend}-texture-after`)).not.toBe(before);
    expect(errors).toEqual([]);
  });

  test("shades with patched-in normal and metallic-roughness maps", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "slide-hero");
    await page.evaluate(() => window.motion.player!.pause());
    await page.waitForTimeout(400);
    const before = await shoot(page, `${backend}-pbr-maps-before`);
    await page.evaluate(([normal, mr]) => {
      window.motion.player!.patch([
        { op: "add", path: "/textures", value: { ridges: { src: normal }, mr: { src: mr } } },
        { op: "add", path: "/materials/floor/normal_map", value: { texture: "ridges", repeat: [8, 8] } },
        { op: "add", path: "/materials/floor/metallic_roughness_map", value: { texture: "mr", repeat: [4, 4] } },
        { op: "add", path: "/materials/floor/metalness", value: 1 },
      ]);
    }, [RIDGES_NORMAL, CHECKER_MR]);
    await page.waitForFunction(() => window.motion.player!.texturesLoaded >= 2);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
    const after = await shoot(page, `${backend}-pbr-maps-after`);
    expect(after).not.toBe(before);
    // normal_scale 0 flattens the ridges again.
    await page.evaluate(() => window.motion.player!.patch([{ op: "add", path: "/materials/floor/normal_scale", value: 0 }]));
    await page.waitForTimeout(600);
    expect(await shoot(page, `${backend}-pbr-maps-flat`)).not.toBe(after);
    expect(errors).toEqual([]);
  });

  test("loads a patched-in glTF model", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "slide-hero");
    const before = await shoot(page, `${backend}-model-before`);
    const draws = await page.evaluate(() => window.motion.player!.stats.drawCalls);
    await page.evaluate((src) => {
      window.motion.player!.patch([
        {
          op: "add",
          path: "/nodes/card",
          value: {
            transform: { position: [-2.5, 0.6, 1] },
            mesh: { geometry: { model: { src, fit: 1.4 } }, material: "trim" },
          },
        },
      ]);
    }, QUAD_GLB);
    await page.waitForFunction(() => window.motion.player!.modelsLoaded >= 1);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
    expect(await page.evaluate(() => window.motion.player!.stats.drawCalls)).toBe(draws + 1);
    expect(await shoot(page, `${backend}-model-after`)).not.toBe(before);
    expect(errors).toEqual([]);
  });

  test("plays a film() short and scrubs between its shots", async ({ page }, info) => {
    // examples/film-little-star.json (examples/ts/film-little-star.ts): 13
    // shots on one 60 s timeline, sets and takes switched by stepped scale
    // keys, the fox models served from the docs site's public folder.
    // SwiftShader draws this scene at well under one frame per second, so
    // give it time and leave out the post stack, the particle systems and the
    // instanced set dressing (grass, flowers, bushes): this test is about the
    // cuts (sets and takes switching on the timeline).
    test.setTimeout(360_000);
    // Render small: the software rasteriser's cost scales with the pixel count.
    await page.setViewportSize({ width: 640, height: 360 });
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "slide-hero");
    const repo = join(import.meta.dirname, "..", "..", "..");
    // Each take references the same few fox files dozens of times, so inlining
    // them as data URIs would make a ~130 MB scene that crashes the page. Serve
    // the docs site's /showcase/fox/ files from disk instead.
    await page.route("**/showcase/fox/*", (route) => {
      const file = new URL(route.request().url()).pathname.split("/").pop()!;
      return route.fulfill({
        body: readFileSync(join(repo, "apps", "docs", "public", "showcase", "fox", file)),
        contentType: file.endsWith(".jpg") ? "image/jpeg" : "model/gltf-binary",
      });
    });
    const film = JSON.parse(readFileSync(join(repo, "examples", "film-little-star.json"), "utf8"));
    // Keep the cuts, drop the expensive look: no post stack, no shadow passes,
    // no procedural clouds, and a tiny flat normal map instead of the fur texture.
    delete film.post;
    for (const light of Object.values(film.lighting?.lights ?? {}) as Record<string, { cast_shadows?: boolean }>[]) {
      for (const kind of Object.values(light)) if (kind && typeof kind === "object" && "cast_shadows" in kind) kind.cast_shadows = false;
    }
    delete film.environment?.background?.sky?.clouds;
    if (film.textures?.fox_fur) film.textures.fox_fur.src = FLAT_NORMAL;
    for (const node of Object.values(film.nodes) as { particles?: unknown }[]) delete node.particles;
    for (const [id, node] of Object.entries(film.nodes) as [string, { mesh?: { instances?: unknown } }][]) if (node.mesh?.instances) delete film.nodes[id];
    await page.evaluate((s) => window.motion.player!.load(s), film);
    await page.evaluate(() => window.motion.player!.pause());
    // Fox GLBs over the docs route can take >60s under a contended SwiftShader runner.
    await page.waitForFunction(() => window.motion.player!.modelsLoaded >= 3, undefined, { timeout: 120_000 });
    const shots: Record<string, number> = { hill: 3, meet: 23, rise: 44 };
    const frames: Record<string, Buffer> = {};
    for (const [name, t] of Object.entries(shots)) {
      await page.evaluate((t) => window.motion.player!.seek(t), t);
      await page.waitForFunction((f) => window.motion.frames > f + 1, await page.evaluate(() => window.motion.frames), { timeout: 90_000 });
      const png = await stillShot(page, "main", { path: join(outDir, `${backend}-film-${name}.png`), pause: true });
      expect(lumaSpread(png)).toBeGreaterThan(8);
      frames[name] = readFileSync(join(outDir, `${backend}-film-${name}.png`));
    }
    // Every cut shows a different setup.
    const names = Object.keys(frames);
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) expect(frames[names[i]].equals(frames[names[j]])).toBe(false);
    expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
    expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("drives glTF morph targets with setMorphWeights", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "slide-hero");
    await page.evaluate((src) => {
      window.motion.player!.patch([
        { op: "add", path: "/nodes/face", value: { transform: { position: [-2.5, 0.2, 1] }, mesh: { geometry: { model: { src } }, material: "trim" } } },
      ]);
    }, MORPH_QUAD_GLB);
    await page.waitForFunction(() => window.motion.player!.modelsLoaded >= 1);
    await page.evaluate(() => window.motion.player!.pause());
    await page.waitForTimeout(600);
    const rest = await shoot(page, `${backend}-morph-rest`);
    expect(await page.evaluate(() => window.motion.player!.setMorphWeights("face", { lift: 1 }))).toBe(true);
    expect(await page.evaluate(() => window.motion.player!.setMorphWeights("nope", { lift: 1 }))).toBe(false);
    await page.waitForTimeout(600);
    const lifted = await shoot(page, `${backend}-morph-lifted`);
    expect(lifted).not.toBe(rest);
    await page.evaluate(() => window.motion.player!.setMorphWeights("face", null));
    await page.waitForTimeout(600);
    // Back to the rest shape (within readback noise, far below the lift's change).
    const cleared = await shoot(page, `${backend}-morph-cleared`);
    expect(Math.abs(cleared - rest)).toBeLessThan(Math.abs(lifted - rest) / 10);
    expect(await page.evaluate(() => window.motion.player!.stats.rejected)).toBe(0);
    expect(errors).toEqual([]);
  });

  test("pointer hover and click drive the state machine", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend, "interactive-state-machine");
    const state = () => page.evaluate(() => window.motion.player!.machineStates().cta);
    expect(await state()).toBe("idle");
    const box = (await page.locator("canvas").boundingBox())!;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(cx, cy);
    await expect.poll(state).toBe("hover");
    await page.mouse.click(cx, cy);
    await expect.poll(state).toBe("pressed");
    await shoot(page, `${backend}-interactive-pressed`);
    await page.mouse.move(box.x + 10, box.y + 10);
    await expect.poll(state).toBe("idle");
    expect(errors).toEqual([]);
  });
});
