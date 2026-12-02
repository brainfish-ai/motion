// Hand-optimized Three.js versions of the same scenes. `three` is the classic
// build on the WebGL2 page and is aliased to three/webgpu on the WebGPU page.
import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CCDIKSolver } from "three/addons/animation/CCDIKSolver.js";
import { CUBE, LIGHTS, PBR_CAMERA, PBR_MATS, W, H, crowdOffsets, cubeCamera, gridPositions, pbrObjects, vectorSvg, wallPositions, WALL_CAMERA, wallUpdate } from "./common.js";

const DEG = Math.PI / 180;
function persp(c) {
  const cam = new THREE.PerspectiveCamera(c.fov, W / H, 0.1, 200);
  cam.position.set(...c.position); cam.lookAt(...c.target);
  return cam;
}
function ortho(h) {
  const w = h * (W / H);
  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0.1, 100);
  cam.position.set(0, 0, 10); cam.lookAt(0, 0, 0);
  return cam;
}
function baseScene(renderer, bg = "#10131a", env = true) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(bg);
  if (env) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  }
  return scene;
}
function addLights(scene, shadow) {
  for (const l of LIGHTS) {
    if (l.kind === "ambient") { scene.add(new THREE.AmbientLight(l.color, l.intensity)); continue; }
    const d = new THREE.DirectionalLight(l.color, l.intensity);
    d.position.set(-l.direction[0] * 10, -l.direction[1] * 10, -l.direction[2] * 10);
    if (shadow && l.shadow) {
      d.castShadow = true;
      d.shadow.mapSize.set(2048, 2048);
      Object.assign(d.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 40 });
    }
    scene.add(d);
  }
}
const cubeMat = () => new THREE.MeshStandardMaterial({ color: CUBE.color, metalness: CUBE.metalness, roughness: CUBE.roughness });

export function cubesInstanced(renderer, n) {
  const scene = baseScene(renderer); addLights(scene, false);
  const s = CUBE.size, mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(s, s, s), cubeMat(), n);
  const m = new THREE.Matrix4();
  gridPositions(n).forEach((p, i) => mesh.setMatrixAt(i, m.makeTranslation(...p)));
  scene.add(mesh);
  return { scene, camera: persp(cubeCamera(n)), update: (t) => { mesh.rotation.y = ((t % 4) / 4) * 360 * DEG; } };
}
export function cubesSeparate(renderer, n) {
  const scene = baseScene(renderer); addLights(scene, false);
  const s = CUBE.size, geo = new THREE.BoxGeometry(s, s, s), mat = cubeMat(), g = new THREE.Group();
  for (const p of gridPositions(n)) { const c = new THREE.Mesh(geo, mat); c.position.set(...p); g.add(c); }
  scene.add(g);
  return { scene, camera: persp(cubeCamera(n)), update: (t) => { g.rotation.y = ((t % 4) / 4) * 360 * DEG; } };
}
export function pbr(renderer) {
  const scene = baseScene(renderer); addLights(scene, true);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const mats = PBR_MATS.map((m) => new THREE.MeshStandardMaterial(m));
  const ground = new THREE.Mesh(new THREE.BoxGeometry(20, 0.02, 20), new THREE.MeshStandardMaterial({ color: "#808890", metalness: 0, roughness: 0.9 }));
  ground.position.y = -0.01; ground.receiveShadow = true; ground.castShadow = true; scene.add(ground);
  // Same tessellation as Motion: sphere 96x48, torus knot 256x24.
  const sphere = new THREE.SphereGeometry(0.5, 96, 48), knot = new THREE.TorusKnotGeometry(0.5, 0.15, 256, 24, 2, 3);
  const g = new THREE.Group();
  for (const o of pbrObjects()) {
    const m = new THREE.Mesh(o.kind === "sphere" ? sphere : knot, mats[o.mat]);
    m.position.set(...o.pos); m.castShadow = m.receiveShadow = true; g.add(m);
  }
  scene.add(g);
  return { scene, camera: persp(PBR_CAMERA), update: (t) => { g.rotation.y = ((t % 12) / 12) * 360 * DEG; } };
}
/** `merged`: every fill and stroke merged into one vertex-coloured mesh (hand-optimized); otherwise one mesh per fill/stroke (SVGLoader example style). */
export function vector(renderer, p, merged) {
  const scene = baseScene(renderer, "#f4efe6", false);
  const data = new SVGLoader().parse(vectorSvg(p));
  const group = new THREE.Group(), geos = [];
  const k = 10 / 1000; // viewBox 1000 -> 10 world units, y down -> up, centred
  let z = 0;
  for (const path of data.paths) {
    const style = path.userData.style;
    const fill = new THREE.Color().setStyle(style.fill), stroke = new THREE.Color().setStyle(style.stroke);
    const parts = [];
    for (const shape of SVGLoader.createShapes(path)) parts.push([new THREE.ShapeGeometry(shape), fill]);
    for (const sub of path.subPaths) {
      const sg = SVGLoader.pointsToStroke(sub.getPoints(), style);
      if (sg) parts.push([sg, stroke]);
    }
    for (const [geo, col] of parts) {
      geo.translate(-500, -500, (z += 0.001) * 1000);
      geo.scale(k, -k, 0.001);
      if (merged) {
        const c = new Float32Array(geo.attributes.position.count * 3);
        for (let i = 0; i < c.length; i += 3) { c[i] = col.r; c[i + 1] = col.g; c[i + 2] = col.b; }
        geo.setAttribute("color", new THREE.BufferAttribute(c, 3));
        geo.deleteAttribute("uv"); geo.deleteAttribute("normal");
        geos.push(geo.index ? geo.toNonIndexed() : geo);
      } else {
        group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })));
      }
    }
  }
  if (merged) group.add(new THREE.Mesh(mergeGeometries(geos), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  scene.add(group);
  return { scene, camera: ortho(11), update: (t) => { group.rotation.z = ((t % 20) / 20) * 360 * DEG; } };
}
/** Agent-edit stream: k cube positions change per frame. `json`: the edit arrives as RFC 6902 JSON text and is parsed and applied (what streaming agent edits into Three.js needs); otherwise direct mutation. */
export function wall(renderer, k, json) {
  const scene = baseScene(renderer); addLights(scene, false);
  const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2), mat = cubeMat(), byId = {}, list = [];
  wallPositions().forEach((p, i) => { const c = new THREE.Mesh(geo, mat); c.position.set(...p); byId[`c${i}`] = c; list.push(c); scene.add(c); });
  let frame = 0;
  return { scene, camera: persp(WALL_CAMERA), update: (t) => {
    frame++;
    if (json) {
      const ops = [];
      wallUpdate(frame, k, t, (i, x, y, z) => ops.push({ op: "replace", path: `/nodes/c${i}/transform/position`, value: [x, y, z] }));
      for (const op of JSON.parse(JSON.stringify(ops))) {
        const [, , id, , prop] = op.path.split("/");
        if (op.op === "replace" && prop === "position") byId[id].position.fromArray(op.value);
      }
    } else wallUpdate(frame, k, t, (i, x, y, z) => list[i].position.set(x, y, z));
  } };
}

// A skinned soldier-sized character: 17 bones, rigid-ish skinning with blended
// joints, a keyframed walk clip on AnimationMixer and CCD IK planting both feet.
function makeCharacter() {
  const bones = {}, mk = (name, parent, pos) => { const b = new THREE.Bone(); b.name = name; b.position.set(...pos); (parent ? bones[parent] : null)?.add(b); bones[name] = b; return b; };
  mk("root", null, [0, 0, 0]); mk("hips", "root", [0, 1.0, 0]); mk("spine", "hips", [0, 0.25, 0]); mk("chest", "spine", [0, 0.25, 0]); mk("head", "chest", [0, 0.35, 0]);
  for (const [s, x] of [["L", -0.12], ["R", 0.12]]) {
    mk(`thigh${s}`, "hips", [x, -0.05, 0]); mk(`shin${s}`, `thigh${s}`, [0, -0.45, 0]); mk(`foot${s}`, `shin${s}`, [0, -0.45, 0]);
    mk(`arm${s}`, "chest", [x * 2.2, 0.2, 0]); mk(`fore${s}`, `arm${s}`, [0, -0.3, 0]); mk(`hand${s}`, `fore${s}`, [0, -0.28, 0]);
    mk(`ik${s}`, "root", [x, 0.05, 0]);
  }
  const order = Object.keys(bones), idx = (n) => order.indexOf(n);
  const skeleton = new THREE.Skeleton(order.map((n) => bones[n]));
  bones.root.updateMatrixWorld(true);
  const wp = (n) => new THREE.Vector3().setFromMatrixPosition(bones[n].matrixWorld);
  // Segments: [bone, child-end, radius]; capsule from bone to its child, skinned to bone (blend to parent near the joint).
  const segs = [["hips", "spine", 0.17], ["spine", "chest", 0.16], ["chest", "head", 0.2], ["head", null, 0.14],
    ...["L", "R"].flatMap((s) => [[`thigh${s}`, `shin${s}`, 0.08], [`shin${s}`, `foot${s}`, 0.065], [`foot${s}`, null, 0.06],
      [`arm${s}`, `fore${s}`, 0.055], [`fore${s}`, `hand${s}`, 0.045], [`hand${s}`, null, 0.045]])];
  const geos = [];
  for (const [b, e, r] of segs) {
    const a = wp(b), z = e ? wp(e) : a.clone().add(new THREE.Vector3(0, b === "head" ? 0.25 : -0.08, b.startsWith("foot") ? 0.08 : 0));
    const len = Math.max(0.01, a.distanceTo(z));
    const g = new THREE.CapsuleGeometry(r, len, 6, 16);
    g.translate(0, len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), z.clone().sub(a).normalize());
    g.applyQuaternion(q); g.translate(a.x, a.y, a.z);
    const parent = bones[b].parent?.isBone ? bones[b].parent.name : b;
    const n = g.attributes.position.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(g.attributes.position, i);
      const w = Math.min(1, v.distanceTo(a) / 0.1);
      si[i * 4] = idx(b); si[i * 4 + 1] = idx(parent); sw[i * 4] = 0.5 + 0.5 * w; sw[i * 4 + 1] = 0.5 - 0.5 * w;
    }
    g.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    geos.push(g);
  }
  const mesh = new THREE.SkinnedMesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color: "#b8322a", roughness: 0.7 }));
  mesh.add(bones.root); mesh.bind(skeleton);
  const iks = ["L", "R"].map((s) => ({ target: idx(`ik${s}`), effector: idx(`foot${s}`), links: [{ index: idx(`shin${s}`), rotationMin: new THREE.Vector3(0, 0, 0), rotationMax: new THREE.Vector3(2.4, 0, 0) }, { index: idx(`thigh${s}`) }] }));
  const ik = new CCDIKSolver(mesh, iks);
  return { mesh, bones, ik };
}
function walkClip() {
  const T = [0, 0.25, 0.5, 0.75, 1], rx = (a) => new THREE.Quaternion().setFromEuler(new THREE.Euler(a, 0, 0)).toArray();
  const quat = (name, angles) => new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, T, angles.flatMap(rx));
  return new THREE.AnimationClip("walk", 1, [
    new THREE.VectorKeyframeTrack("hips.position", T, [0, 1.0, 0, 0, 1.04, 0, 0, 1.0, 0, 0, 1.04, 0, 0, 1.0, 0]),
    quat("armL", [0.4, 0, -0.4, 0, 0.4]), quat("armR", [-0.4, 0, 0.4, 0, -0.4]),
    quat("foreL", [-0.3, -0.1, -0.2, -0.1, -0.3]), quat("foreR", [-0.2, -0.1, -0.3, -0.1, -0.2]),
    quat("head", [0.03, -0.03, 0.03, -0.03, 0.03]),
  ]);
}
export function crowd(renderer, n) {
  const scene = baseScene(renderer, "#f1dfbd", false);
  scene.add(new THREE.AmbientLight("#ffffff", 0.6));
  const sun = new THREE.DirectionalLight("#ffffff", 2); sun.position.set(2, 4, 6); scene.add(sun);
  const { out, orthoHeight } = crowdOffsets(n), clip = walkClip(), chars = [];
  out.forEach(([x, y], i) => {
    const c = makeCharacter();
    c.mesh.position.set(x, y - 1.1, 0); c.mesh.scale.setScalar(1.25); c.mesh.frustumCulled = false;
    const mixer = new THREE.AnimationMixer(c.mesh); mixer.clipAction(clip).play();
    scene.add(c.mesh); chars.push({ ...c, mixer });
  });
  let last = 0;
  return { scene, camera: ortho(orthoHeight), update: (t) => {
    const dt = t - last; last = t;
    for (const c of chars) {
      c.mixer.update(dt);
      // Planted feet: each foot holds still for the stance half, lifts and comes toward camera in the swing.
      for (const [s, ph] of [["L", 0], ["R", 0.5]]) {
        const p = (t + ph) % 1, swing = p > 0.5 ? (p - 0.5) * 2 : 0;
        const b = c.bones[`ik${s}`];
        b.position.y = 0.05 + Math.sin(swing * Math.PI) * 0.3;
        b.position.z = p > 0.5 ? -0.2 + swing * 0.4 : 0.2 - (p * 2) * 0.4;
      }
      c.ik.update();
    }
  } };
}
/** Diagnostic: no geometry at all, to expose fixed per-frame cost. */
export function empty(renderer) {
  const scene = baseScene(renderer); addLights(scene, false);
  return { scene, camera: persp({ position: [0, 0, 10], target: [0, 0, 0], fov: 45 }), update: () => {} };
}
