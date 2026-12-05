/**
 * HAND-AUTHORED scene (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * Mona Lisa, with eyes that follow you. The painting sits in a gilded frame
 * under a gallery spotlight. Her eyes are real 3D eyeballs: spheres textured
 * with the painted eyes, set just behind almond-shaped openings cut into the
 * painting, so they turn to follow the pointer (mouse), a finger on the
 * canvas, or the phone's tilt. Now and then she blinks: painted eyelids on
 * the same sphere swing down over the eyeballs. A small catchlight on each
 * iris stays put while the eyes move, like a reflection of the gallery light.
 *
 * Her head follows the eyes: the painting is a tessellated sheet bent by a
 * procedural rig (`mesh.skin`) with a `head` bone. The sheet has depth over
 * her head: a height map (estimated offline with a monocular depth model and
 * face landmarks) brings her nose, cheeks, brow and hair forward by different
 * amounts, so as the head turns they move at different rates, like a head in
 * 3D, while from the front the picture looks exactly as painted. Over her face the sheet
 * moves rigidly with the bone (so the eye openings and the eyeballs, which
 * hang from it, stay together); across her hair, neck and the landscape the
 * weight fades to the painting's own anchor bone, so a turn, nod or tilt of
 * a few degrees bends the picture without a seam. The bone's pivot sits
 * behind the picture, about where her neck would be, so a turn slides the
 * face sideways like a head turning rather than a card spinning. The mesh
 * and weights come from examples/gen/gen_mona_lisa_painting.py, the height
 * map from examples/gen/gen_mona_lisa_depth.py.
 *
 * The `gaze` export says which nodes follow the pointer. The page attaches it
 * with `gazeControls(player, canvas, gaze)` from `@motion-sdk/core/gaze`.
 *
 * Painting: "Mona Lisa" by Leonardo da Vinci, public domain. Source: Wikimedia
 * Commons, "Mona Lisa, by Leonardo da Vinci, from C2RMF retouched.jpg"
 * (https://commons.wikimedia.org/wiki/File:Mona_Lisa,_by_Leonardo_da_Vinci,_from_C2RMF_retouched.jpg).
 * See apps/docs/public/showcase/mona-lisa/LICENSE.md.
 *
 *   node examples/ts/mona-lisa-eyes.ts
 */
import { defineScene, type Node, type Vec3 } from "@motion-sdk/scene";
import { pointerGaze, type PointerGaze } from "@motion-sdk/scene/gaze";
import { modelMesh, type Mesh } from "@motion-sdk/scene/model";
import { DEPTH_CAMERA_Z, EYE_DEPTH, HEAD_VERTEX_COUNT, HEAD_WEIGHTS_BASE64 } from "./mona-lisa-head.ts";

/** Where the painting and its derived textures live on the docs site. */
export const MONA = "/showcase/mona-lisa";

// Pixel coordinates below are in the original 3840 x 5723 C2RMF scan. The
// file we ship is a 1718 x 2560 downscale of that scan (same aspect). The
// painting is 3 units tall in the scene.
const IMG_W = 3840, IMG_H = 5723;
const PH = 3, PW = (PH * IMG_W) / IMG_H;
const PX = PH / IMG_H; // world units per image pixel
/** Image pixel -> world xy (image y points down, world y up). */
const px2world = (px: number, py: number): [number, number] => [(px / IMG_W - 0.5) * PW, (0.5 - py / IMG_H) * PH];

// Eye centres in image pixels, and the eyeballs behind the openings.
const EYES = {
  l: { px: 1568, py: 1323 }, // her right eye, on the image's left
  r: { px: 1932, py: 1320 }, // her left eye, on the image's right
} as const;
type Side = keyof typeof EYES;
const EYE_R = 0.06; // eyeball radius
const EYE_Z = -0.0665; // eyeball centre: its front (z = -0.0065) stays behind the painting
const LID_R = 0.0655; // eyelid shell, just outside the eyeball
const GLINT_R = 0.0652; // catchlight, between the eyeball and the eyelid

/**
 * The painted surface around each eye opening sits `EYE_DEPTH` forward of the
 * picture plane (her face has depth, see below). The eyeball, lid and
 * catchlight move forward with it, and in toward the camera axis (and shrink)
 * by the perspective that adds, so at rest they line up with the painted eye.
 */
const eyeK = (s: Side) => (DEPTH_CAMERA_Z - EYE_DEPTH[s]) / DEPTH_CAMERA_Z;
const eyeScale = (s: Side): Vec3 => [eyeK(s), eyeK(s), eyeK(s)];
const eyePos = (s: Side): Vec3 => {
  const [x, y] = px2world(EYES[s].px, EYES[s].py);
  return [x * eyeK(s), y * eyeK(s), EYE_Z + EYE_DEPTH[s]];
};

/**
 * An eyelid: a patch of the sphere around the eyeball, above the eye opening.
 * Its texture is the painting projected straight on, so it matches the
 * painted lid. At rest its lower edge hides behind the painting above the
 * opening; swung down around the eyeball centre it covers the eye.
 * Offsets `aL`, `aR`, `yTop`, `yBot`, `dip` are image pixels.
 */
function eyelid(s: Side, aL: number, aR: number, yTop: number, yBot: number, dip: number): Mesh {
  const [ex, ey] = px2world(EYES[s].px, EYES[s].py);
  const nx = 40, ny = 14;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= ny; j++) {
    const t = j / ny; // 0 at the top edge, 1 at the lower edge
    for (let i = 0; i <= nx; i++) {
      const u = (i / nx) * 2 - 1; // -1 left .. 1 right
      const x = (u < 0 ? aL : aR) * u;
      // The lower edge dips a little in the middle, like a lid line.
      const yb = yBot + dip * Math.sqrt(Math.max(0, 1 - Math.abs(u) ** 2.2));
      const y = yTop + (yb - yTop) * t;
      const wx = x * PX, wy = -y * PX;
      const z = Math.sqrt(Math.max(1e-9, LID_R * LID_R - wx * wx - wy * wy));
      const l = Math.hypot(wx, wy, z);
      pos.push(wx, wy, z);
      nor.push(wx / l, wy / l, z / l);
      uv.push((ex + wx) / PW + 0.5, 0.5 - (ey + wy) / PH);
    }
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), uvs: new Float32Array(uv), indices: new Uint32Array(idx) };
}

/**
 * A catchlight: a small disc on a sphere of radius `R` around the eyeball
 * centre, `ax` degrees to the side and `ay` degrees up from straight ahead.
 */
function catchlight(R: number, axDeg: number, ayDeg: number, radius: number): Mesh {
  const ax = (axDeg * Math.PI) / 180, ay = (ayDeg * Math.PI) / 180;
  const c: Vec3 = [R * Math.sin(ax) * Math.cos(ay), R * Math.sin(ay), R * Math.cos(ax) * Math.cos(ay)];
  const n = c.map((v) => v / R) as Vec3;
  let t1: Vec3 = [n[1], -n[0], 0];
  const l1 = Math.hypot(...t1);
  t1 = t1.map((v) => v / l1) as Vec3;
  const t2: Vec3 = [n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0]];
  const N = 24, rings = 3;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const push = (p: Vec3, u: number, v: number) => {
    const l = Math.hypot(...p);
    pos.push(...p);
    nor.push(p[0] / l, p[1] / l, p[2] / l);
    uv.push(u, v);
  };
  push(c, 0.5, 0.5);
  for (let r = 1; r <= rings; r++) for (let i = 0; i < N; i++) {
    const th = (i / N) * 2 * Math.PI, rr = (radius * r) / rings;
    const p = c.map((v, k) => v + rr * (Math.cos(th) * t1[k] + Math.sin(th) * t2[k])) as Vec3;
    const l = Math.hypot(...p);
    push(p.map((v) => (v / l) * R) as Vec3, 0.5 + (0.5 * rr * Math.cos(th)) / radius, 0.5 + (0.5 * rr * Math.sin(th)) / radius);
  }
  for (let i = 0; i < N; i++) idx.push(0, 1 + i, 1 + ((i + 1) % N));
  for (let r = 1; r < rings; r++) for (let i = 0; i < N; i++) {
    const a = 1 + (r - 1) * N + i, b = 1 + (r - 1) * N + ((i + 1) % N), cc = 1 + r * N + i, d = 1 + r * N + ((i + 1) % N);
    idx.push(a, cc, b, b, cc, d);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), uvs: new Float32Array(uv), indices: new Uint32Array(idx) };
}

/**
 * The head bone's pivot: behind the picture, below her chin (about where her
 * neck turns), centred on her face. Turning around it slides the face toward
 * the pointer; nodding and tilting swing it around her neck.
 */
const HEAD_PIVOT: Vec3 = [...px2world(1745, 2150), -0.3];
const rel = (p: Vec3): Vec3 => [p[0] - HEAD_PIVOT[0], p[1] - HEAD_PIVOT[1], p[2] - HEAD_PIVOT[2]];

/** `skin.weights` for painting.glb: each vertex blends `painting_anchor` (0) and `head` (1). */
function headWeights(): [number, number][] {
  const bytes = Uint8Array.from(atob(HEAD_WEIGHTS_BASE64), (c) => c.charCodeAt(0));
  if (bytes.length !== HEAD_VERTEX_COUNT) throw new Error("mona-lisa-head.ts does not match painting.glb");
  return Array.from(bytes, (w, i) => [i, Math.round((w / 255) * 1000) / 1000]);
}

const nodes: Record<string, Node> = {
  // Everything hangs from `portrait`, which tilts a little toward the pointer.
  portrait: {},
  // Two bones bend the painting: the anchor never moves, the head turns.
  painting_anchor: { parent: "portrait" },
  head: { parent: "portrait", transform: { position: HEAD_PIVOT } },
  painting: {
    parent: "portrait",
    mesh: {
      geometry: { model: { src: `${MONA}/painting.glb` } },
      material: "paint",
      skin: { bones: ["painting_anchor", "head"], weights: headWeights() },
    },
  },
  frame: { parent: "portrait", mesh: { geometry: { model: { src: `${MONA}/frame.glb` } }, material: "gold" } },
};
for (const s of ["l", "r"] as Side[]) {
  // Eyes, lids and catchlights turn with her head.
  const position = rel(eyePos(s));
  const scale = eyeScale(s);
  nodes[`eye_${s}`] = { parent: "head", transform: { position, scale }, mesh: { geometry: { sphere: { radius: EYE_R, segments: 64 } }, material: `eye_${s}` } };
  const lid = s === "l" ? eyelid(s, 100, 85, -124, -42, 6) : eyelid(s, 85, 105, -124, -42, 6);
  nodes[`lid_${s}`] = { parent: "head", transform: { position, scale }, mesh: modelMesh(lid, { material: "lid", name: `lid_${s}` }) };
  nodes[`glint_${s}`] = { parent: "head", transform: { position, scale }, mesh: modelMesh(catchlight(GLINT_R, -14, 8, 0.0035), { material: "glint", name: `glint_${s}` }) };
}

export const scene = defineScene({
  canvas: { width: 1600, height: 900 },
  camera: { position: [0, 0, 5.6], target: [0, 0, 0], fov: 40 },
  environment: {
    background: { radial_gradient: { inner: "#2b2320", outer: "#070606" } },
    reflections: "night",
  },
  lighting: {
    lights: {
      // A warm gallery spotlight from the upper left; it only lights the gold,
      // the painting and eyes are unlit so they keep their painted colours.
      key: { spot: { position: [-2.5, 3.5, 4], target: [0, 0.5, 0], angle: 30, penumbra: 0.6, intensity: 60, color: "#ffe2b0" } },
      fill: { ambient: { intensity: 0.3 } },
    },
  },
  textures: {
    mona: { src: `${MONA}/mona-lisa.jpg`, size: 4096 },
    eye_l: { src: `${MONA}/eye-l.jpg`, size: 1024 },
    eye_r: { src: `${MONA}/eye-r.jpg`, size: 1024 },
    catchlight: { src: `${MONA}/catchlight.png`, size: 256 },
  },
  materials: {
    paint: { map: { texture: "mona" }, unlit: true },
    eye_l: { map: { texture: "eye_l" }, unlit: true },
    eye_r: { map: { texture: "eye_r" }, unlit: true },
    lid: { map: { texture: "mona" }, unlit: true },
    glint: { map: { texture: "catchlight" }, unlit: true, blend: "add", opacity: 0.7, color: "#fff4dc" },
    // Rougher than the gold preset (0.18): at 0.18 the browser WebGL2 player
    // draws a bright specular streak along the frame's inner bottom edge that
    // the native renderer does not show.
    gold: { preset: "gold", roughness: 0.55 },
  },
  nodes,
  timeline: { duration: 6 },
  post: { tone_mapping: "none" },
});

/**
 * How her eyes, head, eyelids and the framed portrait follow the pointer.
 * The eyes lead; the head turns (up to 10°), nods (6°) and tilts toward the
 * pointer's side (3°) after them. Her upper lids lower a little when she
 * looks down, as real lids do.
 */
export const gaze: PointerGaze = pointerGaze({
  eyes: [
    { node: "eye_l", position: rel(eyePos("l")), scale: eyeScale("l"), maxYaw: 16, maxPitch: 10 },
    { node: "eye_r", position: rel(eyePos("r")), scale: eyeScale("r"), maxYaw: 16, maxPitch: 10 },
  ],
  head: { node: "head", position: HEAD_PIVOT, maxYaw: 10, maxPitch: 6, maxRoll: 3, lag: 0.7 },
  lids: [
    { node: "lid_l", position: rel(eyePos("l")), scale: eyeScale("l"), closed: [58, 0, 0], followDown: 0.3 },
    { node: "lid_r", position: rel(eyePos("r")), scale: eyeScale("r"), closed: [58, 0, 0], followDown: 0.3 },
  ],
  tilt: { node: "portrait", maxYaw: 2.5, maxPitch: 1.5 },
  blinkEvery: [2.8, 6.5],
  idleAfter: 3,
  saccade: 0.5,
  smoothing: 0.1,
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
