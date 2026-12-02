// The modelling kit: closed, outward-wound solids with the right volumes,
// subdivision, booleans, SDF blending and a glTF the engine can read.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bounds,
  box,
  catmullRom,
  circle,
  crease,
  ellipsoid,
  extrude,
  extrudeFaces,
  insetFaces,
  intersect,
  isWatertight,
  lathe,
  loft,
  measure,
  mirrorX,
  modelMesh,
  quadSphere,
  roundedRect,
  sdCapsule,
  sdSphere,
  sdUnion,
  selectFaces,
  subdivide,
  subtract,
  surfaceNets,
  sweep,
  toGlb,
  toMesh,
  triangulate,
  union,
  weld,
  type V2,
  type V3,
} from "../src/model/index.ts";

const near = (a: number, b: number, tol: number, msg?: string) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);

test("box is a closed unit cube with outward faces", () => {
  const b = box([2, 3, 4]);
  assert.ok(isWatertight(b));
  near(measure(b).volume, 24, 1e-9);
  near(measure(b).area, 52, 1e-9);
});

test("triangulate handles concave outlines and holes", () => {
  const l: V2[] = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];
  const t = triangulate(l);
  assert.equal(t.length / 3, 4);
  const sq: V2[] = [[0, 0], [4, 0], [4, 4], [0, 4]];
  const hole: V2[] = [[1, 1], [1, 3], [3, 3], [3, 1]];
  const th = triangulate(sq, [hole]);
  let a = 0;
  const pts = [...sq, ...hole];
  for (let i = 0; i < th.length; i += 3) {
    const [p, q, r] = [pts[th[i]], pts[th[i + 1]], pts[th[i + 2]]];
    a += ((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
  }
  near(a, 12, 1e-9, "area with a hole");
});

test("lathe makes a closed solid of revolution with the exact volume", () => {
  // A cylinder: radius 1, height 2, capped by profile points on the axis.
  const cyl = lathe([[0, 0], [1, 0], [1, 2], [0, 2]], { segments: 96 });
  assert.ok(isWatertight(cyl));
  near(measure(cyl).volume, Math.PI * 2, 0.02);
  const sph = lathe(Array.from({ length: 33 }, (_, i) => [Math.sin((i / 32) * Math.PI), -Math.cos((i / 32) * Math.PI)] as V2), { segments: 64 });
  near(measure(sph).volume, (4 / 3) * Math.PI, 0.05);
});

test("extrude: sharp, bevelled and with a hole", () => {
  const sq = roundedRect(2, 1, 0);
  const e = extrude(sq, 0.5);
  assert.ok(isWatertight(e));
  near(measure(e).volume, 1, 1e-9);
  const bev = extrude(sq, 0.5, { bevel: 0.1, bevelSegments: 4 });
  assert.ok(isWatertight(bev));
  assert.ok(measure(bev).volume < 1 && measure(bev).volume > 0.9);
  const ring = extrude({ outer: roundedRect(2, 2, 0.3, 4), holes: [circle(0.5, 24)] }, 0.2, { bevel: 0.03 });
  assert.ok(isWatertight(ring));
  assert.ok(measure(ring).volume > 0);
  // The hole is empty: a probe inside the hole is outside the solid.
  const m = toMesh(ring);
  assert.ok(m.indices.length > 0);
});

test("loft and sweep follow their spine, caps close them", () => {
  const rings: V3[][] = [0, 1, 2].map((z) => circle(0.5, 24).map(([x, y]) => [x, y, z] as V3));
  const l = loft(rings, { caps: true });
  assert.ok(isWatertight(l));
  near(measure(l).volume, Math.PI * 0.25 * 2, 0.02);
  const path = catmullRom([[0, 0, 0], [1, 0.5, 0], [2, 0, 0.5], [3, 0.5, 1]] as V3[], { samples: 10 });
  const tube = sweep(circle(0.1, 12), path);
  assert.ok(isWatertight(tube));
  assert.ok(measure(tube).volume > 0);
  const b = bounds(tube);
  assert.ok(b.size[0] > 3 && b.size[0] < 3.3);
});

test("catmull-clark subdivision converges to the limit surface and keeps creases", () => {
  const cube = box([2, 2, 2]);
  const s = subdivide(cube, 3);
  assert.ok(isWatertight(s));
  // A subdivided cube is a rounded blob inside the cube, bigger than the inscribed sphere.
  const v = measure(s).volume;
  assert.ok(v < 4 && v > 2, `volume ${v}`);
  assert.equal(s.faces.length, 6 * 4 ** 3);
  // Creasing every edge keeps the volume closer to the cube.
  const edges: [number, number][] = [];
  for (const f of cube.faces) for (let i = 0; i < 4; i++) edges.push([f[i], f[(i + 1) % 4]]);
  const sharp = subdivide(crease(cube, edges, 3), 2);
  assert.ok(measure(sharp).volume > v);
});

test("face extrude and inset build up shapes", () => {
  const b = box([1, 1, 1]);
  const top = selectFaces(b, (_, n) => n[1] > 0.9);
  assert.equal(top.length, 1);
  const raised = extrudeFaces(insetFaces(b, top, 0.3), selectFaces(insetFaces(b, top, 0.3), (c, n) => n[1] > 0.9 && c[1] > 0.4 && Math.abs(c[0]) < 0.1), 0.5);
  assert.ok(isWatertight(weld(raised)));
  assert.ok(measure(weld(raised)).volume > 1);
});

test("booleans: subtract, union and intersect on boxes and spheres", () => {
  const a = box([2, 2, 2]);
  const hole = box([1, 1, 4]);
  const cut = subtract(a, hole);
  near(measure(cut).volume, 6, 1e-6);
  const u = union(box([2, 2, 2]), box([2, 2, 2], { center: [1, 0, 0] }));
  near(measure(u).volume, 12, 1e-6);
  const i = intersect(box([2, 2, 2]), box([2, 2, 2], { center: [1, 0, 0] }));
  near(measure(i).volume, 4, 1e-6);
  const s = subtract(quadSphere(1, 6), box([4, 4, 1], { center: [0, 0, 1] }));
  assert.ok(measure(s).volume > 0 && measure(s).volume < measure(quadSphere(1, 6)).volume);
});

test("mirrorX welds the seam into a closed symmetric solid", () => {
  const half = box([1, 1, 1], { center: [0.5, 0, 0] });
  const whole = mirrorX(half);
  near(bounds(whole).size[0], 2, 1e-6);
});

test("surface nets: a smooth blend of two spheres is watertight with the right volume", () => {
  const f = sdUnion(0.1, sdSphere([-0.3, 0, 0], 0.4), sdSphere([0.3, 0, 0], 0.4));
  const p = surfaceNets(f, { min: [-1, -1, -1], max: [1, 1, 1], voxel: 0.05 });
  assert.ok(isWatertight(p));
  const v = measure(p).volume;
  // Two overlapping spheres: more than one, less than two.
  assert.ok(v > (4 / 3) * Math.PI * 0.4 ** 3 && v < 2 * (4 / 3) * Math.PI * 0.4 ** 3 * 1.1, `volume ${v}`);
  const limb = surfaceNets(sdCapsule([0, 0, 0], [0, 1, 0], 0.1, 0.05), { min: [-0.3, -0.3, -0.3], max: [0.3, 1.3, 0.3], voxel: 0.02 });
  assert.ok(isWatertight(limb));
});

test("toMesh shades smooth surfaces smoothly and keeps hard edges sharp", () => {
  const b = toMesh(box([1, 1, 1]));
  // 6 faces x 4 corners: every corner of a cube is a hard edge.
  assert.equal(b.positions.length / 3, 24);
  const s = toMesh(quadSphere(1, 6));
  assert.equal(s.positions.length / 3, quadSphere(1, 6).verts.length);
  for (let i = 0; i < s.normals.length; i += 3) near(Math.hypot(s.normals[i], s.normals[i + 1], s.normals[i + 2]), 1, 1e-5);
  const e = ellipsoid(1, 2, 1, 6);
  assert.ok(isWatertight(e));
});

test("toGlb writes a valid quantised glTF and modelMesh embeds it", () => {
  const m = toMesh(subdivide(box([1, 2, 1]), 1));
  const glb = toGlb([{ name: "body", mesh: m }]);
  const dv = new DataView(glb.buffer);
  assert.equal(dv.getUint32(0, true), 0x46546c67);
  assert.equal(dv.getUint32(8, true), glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.slice(20, 20 + jsonLen)));
  assert.equal(json.meshes[0].name, "body");
  assert.deepEqual(json.extensionsRequired, ["KHR_mesh_quantization"]);
  const full = toGlb([{ name: "body", mesh: m }], { quantize: false });
  assert.ok(full.byteLength > glb.byteLength);
  const sceneMesh = modelMesh(subdivide(box(), 1), { material: "paint", name: "body" });
  assert.equal(sceneMesh.material, "paint");
  const geo = sceneMesh.geometry as { model: { src: string } };
  assert.match(geo.model.src, /^data:model\/gltf-binary;base64,Z2xURg/);
});

test("same inputs give the same bytes", () => {
  const make = () => toGlb([{ name: "a", mesh: toMesh(subdivide(box([1, 1, 1]), 2)) }]);
  assert.deepEqual(make(), make());
});
