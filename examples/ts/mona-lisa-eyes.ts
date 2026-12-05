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
 * iris, a reflection of the gallery light on the cornea, travels half as far
 * as the iris. Behind each eyeball a dark cup stands in for the back of the
 * socket, so a turned eye never shows what is behind the painting.
 *
 * Her head follows the eyes, and it turns like a head, not a picture: her
 * figure is cut free of the landscape along the outline of her hair, and it
 * has depth in realistic proportion (estimated offline with a monocular depth
 * model and face landmarks): her face stands about 0.3 units in front of the
 * edge of her hair, on a head about 0.6 wide. A procedural rig (`mesh.skin`)
 * turns the whole head rigidly with a `head` bone, whose pivot sits at the
 * depth of that outline, so as she turns, the near side of her face swings
 * toward the pointer, the far side foreshortens and her nose crosses her far
 * cheek, while the outline itself barely moves. Down her neck and hair the
 * weight fades to the painting's still anchor bone. Where the head uncovers
 * the landscape behind it, a backdrop shows the landscape painted in
 * (inpainted) instead of a stretched edge. From the front the picture looks
 * exactly as painted. The meshes and weights come from
 * examples/gen/gen_mona_lisa_painting.py, the depth, outline and backdrop from
 * examples/gen/gen_mona_lisa_depth.py.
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
import { DEPTH_CAMERA_Z, EYE_DEPTH, HEAD_VERTEX_COUNT, HEAD_WEIGHTS_BASE64, OUTLINE_DEPTH } from "./mona-lisa-head.ts";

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
const CUP_R = 0.072; // the dark back of the socket, just outside the eyeball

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
 * The back of an eye socket: a dark cup just outside the eyeball, open toward
 * the viewer. Looking into the corner of an opening at an angle (her far eye,
 * as she turns away) sees past the edge of the ball; the cup shows the
 * shadowed corner of the eye there instead of what is behind the painting.
 */
function socketCup(R: number): Mesh {
  const nu = 48, nv = 20, zMax = 0.3; // up to 0.3 R in front of the ball's centre
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const z = -R + ((zMax * R + R) * j) / nv;
    const rr = Math.sqrt(Math.max(0, R * R - z * z));
    for (let i = 0; i <= nu; i++) {
      const a = (i / nu) * 2 * Math.PI;
      pos.push(rr * Math.cos(a), rr * Math.sin(a), z);
      nor.push((-rr * Math.cos(a)) / R, (-rr * Math.sin(a)) / R, -z / R); // inward: seen from inside
      uv.push(i / nu, j / nv);
    }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, b, c, b, d, c, a, c, b, b, c, d); // both windings: it is seen from inside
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
 * The head bone's pivot: below her chin (about where her neck turns), centred
 * on her head, at the depth of the outline of her hair. Turning around it
 * swings her face across while the outline (about where her ears are) stays
 * nearly in place; nodding and tilting swing the head around her neck.
 */
const HEAD_PIVOT: Vec3 = [...px2world(1760, 2150), OUTLINE_DEPTH];
const rel = (p: Vec3): Vec3 => [p[0] - HEAD_PIVOT[0], p[1] - HEAD_PIVOT[1], p[2] - HEAD_PIVOT[2]];

/** `skin.weights` for painting-head.glb: each vertex blends `painting_anchor` (0) and `head` (1). */
function headWeights(): [number, number][] {
  const bytes = Uint8Array.from(atob(HEAD_WEIGHTS_BASE64), (c) => c.charCodeAt(0));
  if (bytes.length !== HEAD_VERTEX_COUNT) throw new Error("mona-lisa-head.ts does not match painting-head.glb");
  return Array.from(bytes, (w, i) => [i, Math.round((w / 255) * 1000) / 1000]);
}

/**
 * The landscape behind her head (examples/gen/gen_mona_lisa_depth.py's
 * BACKDROP box, in image pixels), with her head painted out. It hangs just
 * behind the painting, scaled out by the perspective that costs, so it lines
 * up with the landscape around her; only where her head moves aside is it seen.
 */
const BACKDROP = { x0: 1000, y0: 450, x1: 2950, y1: 2750, z: -0.01 };
function backdrop(): Mesh {
  const k = (DEPTH_CAMERA_Z - BACKDROP.z) / DEPTH_CAMERA_Z;
  const [x0, y0] = px2world(BACKDROP.x0, BACKDROP.y0), [x1, y1] = px2world(BACKDROP.x1, BACKDROP.y1);
  const pos = [x0, y1, 0, x1, y1, 0, x1, y0, 0, x0, y0, 0].map((v, i) => (i % 3 === 2 ? BACKDROP.z : v * k));
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
}

const nodes: Record<string, Node> = {
  // Everything hangs from `portrait`, which tilts a little toward the pointer.
  portrait: {},
  // Two bones bend her head and neck: the anchor never moves, the head turns.
  painting_anchor: { parent: "portrait" },
  head: { parent: "portrait", transform: { position: HEAD_PIVOT } },
  // The painting around her (landscape, body), flat and still.
  painting: { parent: "portrait", mesh: { geometry: { model: { src: `${MONA}/painting.glb` } }, material: "paint" } },
  // Her head and hair, cut free along their outline, with depth.
  painting_head: {
    parent: "portrait",
    mesh: {
      geometry: { model: { src: `${MONA}/painting-head.glb` } },
      material: "paint",
      skin: { bones: ["painting_anchor", "head"], weights: headWeights() },
    },
  },
  backdrop: { parent: "portrait", mesh: modelMesh(backdrop(), { material: "backdrop", name: "backdrop" }) },
  frame: { parent: "portrait", mesh: { geometry: { model: { src: `${MONA}/frame.glb` } }, material: "gold" } },
};
for (const s of ["l", "r"] as Side[]) {
  // Eyes, lids and catchlights turn with her head.
  const position = rel(eyePos(s));
  const scale = eyeScale(s);
  nodes[`eye_${s}`] = { parent: "head", transform: { position, scale }, mesh: { geometry: { sphere: { radius: EYE_R, segments: 64 } }, material: `eye_${s}` } };
  const lid = s === "l" ? eyelid(s, 100, 85, -124, -42, 6) : eyelid(s, 85, 105, -124, -42, 6);
  nodes[`lid_${s}`] = { parent: "head", transform: { position, scale }, mesh: modelMesh(lid, { material: "lid", name: `lid_${s}` }) };
  nodes[`socket_${s}`] = { parent: "head", transform: { position, scale }, mesh: modelMesh(socketCup(CUP_R), { material: "socket", name: `socket_${s}` }) };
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
    backdrop: { src: `${MONA}/backdrop.jpg`, size: 512 },
  },
  materials: {
    paint: { map: { texture: "mona" }, unlit: true },
    backdrop: { map: { texture: "backdrop" }, unlit: true },
    eye_l: { map: { texture: "eye_l" }, unlit: true },
    eye_r: { map: { texture: "eye_r" }, unlit: true },
    lid: { map: { texture: "mona" }, unlit: true },
    // The shadowed corners of her eyes (sampled from the painting).
    socket: { color: "#6a4228", unlit: true },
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
    { node: "eye_l", position: rel(eyePos("l")), scale: eyeScale("l"), maxYaw: 11, maxPitch: 7 },
    { node: "eye_r", position: rel(eyePos("r")), scale: eyeScale("r"), maxYaw: 11, maxPitch: 7 },
    // The catchlights are reflections on the cornea: they travel about half as
    // far as the iris, so they stay on the eye instead of sliding onto the lid.
    { node: "glint_l", position: rel(eyePos("l")), scale: eyeScale("l"), maxYaw: 5.5, maxPitch: 3.5 },
    { node: "glint_r", position: rel(eyePos("r")), scale: eyeScale("r"), maxYaw: 5.5, maxPitch: 3.5 },
  ],
  head: { node: "head", position: HEAD_PIVOT, maxYaw: 10, maxPitch: 6, maxRoll: 3, lag: 0.55 },
  lids: [
    { node: "lid_l", position: rel(eyePos("l")), scale: eyeScale("l"), closed: [58, 0, 0], followDown: 0.12 },
    { node: "lid_r", position: rel(eyePos("r")), scale: eyeScale("r"), closed: [58, 0, 0], followDown: 0.12 },
  ],
  tilt: { node: "portrait", maxYaw: 2.5, maxPitch: 1.5 },
  blinkEvery: [2.8, 6.5],
  idleAfter: 3,
  saccade: 0.5,
  smoothing: 0.1,
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
