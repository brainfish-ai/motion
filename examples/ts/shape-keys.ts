/**
 * Morph targets (Blender shape keys), hand-authored in TypeScript: a jelly
 * creature whose body squashes and stretches and whose mouth opens and
 * smiles. Each shape is the same mesh moved vertex by vertex, written to
 * the glTF as a named morph target; the `bounce` clip keys the weights and
 * `model.animation` plays it like any glTF clip. `model.morph` would pin a
 * weight instead, and in the browser `player.setMorphWeights("jelly_mouth",
 * { smile: 1 })` drives one every frame without patches.
 *
 *   node examples/ts/shape-keys.ts > shape-keys.json
 */
import { defineScene, key, track } from "@motion-sdk/scene";
import { deform, ellipsoid, glbDataUri, toGlb, toMesh, weld, type Mesh, type Poly, type V3 } from "@motion-sdk/scene/model";

const smooth = { crease: 180, uv: false as const };
/** A shape key: the base poly moved by `fn`, positions and normals only. */
const shape = (base: Poly, name: string, fn: (v: V3) => V3) => {
  const m: Mesh = toMesh(deform(base, fn), smooth);
  return { name, positions: m.positions, normals: m.normals };
};

const body = weld(ellipsoid(0.9, 1, 0.85, 10));
const squash = shape(body, "squash", ([x, y, z]) => [x * 1.22, (y + 1) * 0.72 - 1, z * 1.22]);
const stretch = shape(body, "stretch", ([x, y, z]) => [x * 0.86, (y + 1) * 1.25 - 1, z * 0.86]);

// The mouth: a thin lens on the front of the body, 0.22 up.
const mouth = weld(ellipsoid(0.34, 0.06, 0.05, 8));
const open = shape(mouth, "open", ([x, y, z]) => [x * 0.8, y * 3.4, z]);
const smile = shape(mouth, "smile", ([x, y, z]) => [x * 1.08, y + 0.9 * x * x - 0.04, z]);

const glb = toGlb(
  [
    { name: "body", mesh: toMesh(body, smooth), targets: [squash, stretch] },
    { name: "mouth", mesh: toMesh(mouth, smooth), targets: [open, smile], weights: [0, 0.6] },
  ],
  {
    clips: [
      {
        name: "bounce",
        times: [0, 0.35, 0.6, 0.95, 1.4, 2],
        weights: {
          // [squash, stretch]
          body: [[0, 0], [1, 0], [0, 0.9], [0, 0.2], [0.5, 0], [0, 0]],
          // [open, smile]
          mouth: [[0, 0.6], [0.2, 0.2], [1, 0], [0.6, 0.4], [0, 1], [0, 0.6]],
        },
      },
    ],
  },
);
const src = glbDataUri(glb);
const bounce = { clip: "bounce", loop: true };

export const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 0.9, 5.2], target: [0, 0.4, 0], fov: 38 },
  environment: { background: { radial_gradient: { inner: "#2b3350", outer: "#0b0d16" } } },
  lighting: { rig: "three_point" },
  materials: {
    jelly: { color: "#5fd39b", roughness: 0.25, clearcoat: 0.6 },
    mouth: { color: "#2a0d18", roughness: 0.6 },
    eye: { color: "#ffffff", roughness: 0.3 },
    pupil: { color: "#101018", roughness: 0.2 },
    floor: { color: "#1b2033", roughness: 0.9 },
  },
  nodes: {
    floor: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [12, 12] } }, material: "floor" } },
    jelly: { transform: { position: [0, 1, 0] } },
    jelly_body: { parent: "jelly", mesh: { geometry: { model: { src, mesh: "body", animation: bounce } }, material: "jelly", cast_shadows: true } },
    jelly_mouth: {
      parent: "jelly",
      transform: { position: [0, -0.22, 0.8] },
      mesh: { geometry: { model: { src, mesh: "mouth", animation: bounce } }, material: "mouth" },
    },
    eye_l: { parent: "jelly", transform: { position: [-0.3, 0.25, 0.72] }, mesh: { geometry: { sphere: { radius: 0.16 } }, material: "eye" } },
    eye_r: { parent: "jelly", transform: { position: [0.3, 0.25, 0.72] }, mesh: { geometry: { sphere: { radius: 0.16 } }, material: "eye" } },
    pupil_l: { parent: "eye_l", transform: { position: [0, 0, 0.12] }, mesh: { geometry: { sphere: { radius: 0.07 } }, material: "pupil" } },
    pupil_r: { parent: "eye_r", transform: { position: [0, 0, 0.12] }, mesh: { geometry: { sphere: { radius: 0.07 } }, material: "pupil" } },
  },
  timeline: {
    duration: 2,
    tracks: {
      // The face rides the squash: it drops as the body flattens and lifts as it stretches.
      face: track("jelly", "position", [
        key(0, [0, 1, 0]),
        key(0.35, [0, 0.82, 0]),
        key(0.6, [0, 1.12, 0]),
        key(0.95, [0, 1.03, 0]),
        key(1.4, [0, 0.9, 0]),
        key(2, [0, 1, 0]),
      ]),
      // The mouth stays on the surface as the body widens and narrows.
      mouth: track("jelly_mouth", "position", [
        key(0, [0, -0.22, 0.8]),
        key(0.35, [0, -0.12, 1.02]),
        key(0.6, [0, -0.3, 0.7]),
        key(0.95, [0, -0.24, 0.78]),
        key(1.4, [0, -0.17, 0.92]),
        key(2, [0, -0.22, 0.8]),
      ]),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
