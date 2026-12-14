import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bayerDither,
  blueprintMaterial,
  cel,
  celPost,
  defineScene,
  halftone,
  hiddenLine,
  inkLines,
  isometricPixelCam,
  lineBoil,
  oneBitDither,
  onTwos,
  pixelArtPost,
  pixelRamp,
  riso,
  threeToneRamp,
  tiltShift,
  wetStreet,
} from "../src/index.ts";

test("all 10 visual-language helpers produce valid Motion SDK scene fragments", () => {
  const cam = isometricPixelCam({ target: [0, 1, 0], height: 10, elevation: 30 });
  assert.equal(cam.projection, "orthographic");
  assert.equal(cam.ortho_height, 10);
  assert.ok(cam.position && cam.position[1] > 1);

  const ramp = pixelRamp("#c85a42");
  assert.equal(ramp.length, 3);
  assert.equal(ramp[1], "#c85a42");
  assert.deepEqual(threeToneRamp("#111", "#888", "#eee"), ["#111", "#888", "#eee"]);

  const scene = defineScene({
    camera: cam,
    materials: {
      hero: cel({ color: "#e63946", ramp, specular_cutoff: 0.6, rim: 0.4, outline: 0.03 }),
      wire: hiddenLine({ divisions: [14, 10] }),
      bp: blueprintMaterial(),
      road: wetStreet({ ripples: 1.2, roughnessStretch: 2.0 }),
    },
    post: {
      dof: tiltShift({ tilt: [0.05, 0.85], maxBlur: 0.045 }),
      pixel_art: pixelArtPost({ size: 3, depthContour: 0.9 }),
      stylise: {
        ...inkLines({ width: 2.4, pressure: 0.5 }),
        ...halftone({ mode: "object", scale: 6 }),
        ...lineBoil(8, 0.35),
      },
    },
    timeline: { duration: 6, ...onTwos(12) },
  });

  assert.equal(scene.materials?.hero.cel?.specular_cutoff, 0.6);
  assert.equal(scene.materials?.bp.hidden_line?.mode, "blueprint");
  assert.equal(scene.materials?.road.water?.ripples, 1.2);
  assert.equal(scene.post?.dof?.tilt?.[1], 0.85);
  assert.equal(scene.post?.pixel_art?.depth_contour, 0.9);
  assert.equal(scene.timeline?.hold_fps, 12);

  assert.equal(oneBitDither({ matrix: 8 }).dither_mode, "one_bit_bayer8");
  assert.equal(bayerDither({ matrix: 4, levels: 6 }).dither_mode, "bayer4");
  assert.equal(riso().riso?.ink_a, "#2a52be");
  assert.equal(celPost({ width: 3 }).ink_mode, "depth_normal");
});
