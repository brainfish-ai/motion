/**
 * Builds the Motion SDK scene document for a city: static geometry (roads,
 * blocks, buildings, neon) plus pools of rigs (cars, people, effects) whose
 * transforms the game drives every frame through runtime overrides.
 *
 * Every mesh is a unit box or sphere scaled per node, so the renderer draws
 * the whole city in a handful of instanced draw calls.
 */
import type { Color, Geometry, Material, Mesh, Node, Scene, Vec3 } from "@motion-sdk/scene";
import { BLOCK, LANE, N, NEON, ROAD, SIZE, WALK, type City } from "./city";

type V3 = Vec3;

export const POOLS = {
  cars: 46,
  police: 6,
  peds: 64,
  skids: 160,
  sparks: 48,
  smoke: 40,
  fires: 8,
  markers: 1,
  splats: 16,
} as const;

/** Car paint, picked per car. */
export const PAINT: Color[] = ["#d23a33", "#f2c230", "#2f6fdf", "#e8e8e8", "#1f9e6a", "#ff7a1a", "#7a3cff", "#20232b", "#9fb3c8", "#c2185b"];
export const CLOTHES: Color[] = ["#e25555", "#4a7bd8", "#e0c040", "#3bb273", "#b05ad8", "#e07b30", "#d8d8d8", "#2c2c34", "#e85fa8"];
const SKIN: Color[] = ["#f1c7a5", "#d9a37a", "#a8754f", "#7a4e33", "#5a3825"];

const BOX: Geometry = { box: {} };
const SPHERE: Geometry = { sphere: { radius: 0.5, segments: 12 } };

function mesh(material: string, geometry: Geometry = BOX, shadows = true): Mesh {
  return { geometry, material, ...(shadows ? {} : { cast_shadows: false }) };
}

function n(position: V3, scale: V3, material: string, extra: Node = {}, rotation?: V3): Node {
  const transform: Node["transform"] = { position, scale };
  if (rotation) transform.rotation = rotation;
  return { transform, mesh: mesh(material), interactive: false, ...extra };
}

function group(position: V3 = [0, -100, 0], parent?: string): Node {
  return { transform: { position }, interactive: false, ...(parent ? { parent } : {}) };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function buildScene(city: City, seed = city.seed): Scene {
  const nodes: Record<string, Node> = {};
  const half = ROAD / 2;
  const span = SIZE + ROAD + 8;

  // Ground: water around the city, asphalt under it.
  nodes.water = n([SIZE / 2, -0.6, SIZE / 2], [SIZE * 4, 0.2, SIZE * 4], "water", { mesh: mesh("water", BOX, false) });
  nodes.asphalt = n([SIZE / 2, -0.05, SIZE / 2], [span, 0.1, span], "asphalt", { mesh: mesh("asphalt", BOX, false) });

  // Lane markings: dashed center lines between intersections, stop bars at junctions.
  let d = 0;
  for (let k = 0; k <= N; k++) {
    const c = k * BLOCK;
    for (let s = 0; s < N; s++) {
      const a = s * BLOCK + half + 2;
      const b = (s + 1) * BLOCK - half - 2;
      for (let t = a; t < b - 2; t += 7) {
        const m = t + 1.5;
        nodes[`dash${d++}`] = n([m, 0.02, c], [3, 0.02, 0.25], "paint", { mesh: mesh("paint", BOX, false) });
        nodes[`dash${d++}`] = n([c, 0.02, m], [0.25, 0.02, 3], "paint", { mesh: mesh("paint", BOX, false) });
      }
    }
  }
  // Crosswalk stripes at every junction mouth (zebra, 5 stripes).
  let z = 0;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const [cx, cz] = [i * BLOCK, j * BLOCK];
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const ex = cx + dx * (half + 1.2);
        const ez = cz + dz * (half + 1.2);
        if (ex < -1 || ex > SIZE + 1 || ez < -1 || ez > SIZE + 1) continue;
        for (let st = 0; st < 4; st++) {
          const o = -ROAD / 2 + 2.2 + st * 2.9;
          nodes[`zebra${z++}`] =
            dx !== 0
              ? n([ex, 0.025, cz + o], [1.8, 0.02, 1.4], "zebra", { mesh: mesh("zebra", BOX, false) })
              : n([cx + o, 0.025, ez], [1.4, 0.02, 1.8], "zebra", { mesh: mesh("zebra", BOX, false) });
        }
      }
    }

  // Blocks: sidewalks, parks, plazas.
  for (const b of city.blocks) {
    const id = `blk${b.i}_${b.j}`;
    const o = b.outer;
    nodes[`${id}_walk`] = n([(o.x0 + o.x1) / 2, 0.12, (o.z0 + o.z1) / 2], [o.x1 - o.x0, 0.24, o.z1 - o.z0], "sidewalk", {
      mesh: mesh("sidewalk", BOX, false),
    });
    const l = b.lot;
    const lotMat = b.kind === "park" ? "grass" : b.kind === "plaza" ? "plaza" : "lot";
    nodes[`${id}_lot`] = n([(l.x0 + l.x1) / 2, 0.26, (l.z0 + l.z1) / 2], [l.x1 - l.x0, 0.06, l.z1 - l.z0], lotMat, {
      mesh: mesh(lotMat, BOX, false),
    });
    // Street lamps on the four corners.
    let q = 0;
    for (const [lx, lz] of [
      [o.x0 + 1, o.z0 + 1],
      [o.x1 - 1, o.z0 + 1],
      [o.x0 + 1, o.z1 - 1],
      [o.x1 - 1, o.z1 - 1],
    ]) {
      nodes[`${id}_pole${q}`] = n([lx, 2.4, lz], [0.18, 4.8, 0.18], "metal");
      nodes[`${id}_lamp${q++}`] = n([lx, 4.9, lz], [0.7, 0.25, 0.7], "lamp", { mesh: mesh("lamp", BOX, false) });
    }
  }

  // Trees.
  city.trees.forEach((t, k) => {
    nodes[`tree${k}_trunk`] = n([t.x, 1.2, t.z], [0.5, 2.4, 0.5], "bark");
    nodes[`tree${k}_top`] = { ...n([t.x, 3.2, t.z], [t.r * 2, t.r * 1.6, t.r * 2], "leaf"), mesh: mesh("leaf", SPHERE) };
  });

  // Buildings: body, roof cap, rooftop units, window bands and the odd neon sign.
  city.buildings.forEach((b, k) => {
    const id = `bld${k}`;
    const [w, dd] = [b.x1 - b.x0, b.z1 - b.z0];
    const [cx, cz] = [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2];
    nodes[id] = { ...n([cx, b.h / 2, cz], [w, b.h, dd], "facade"), color: b.color };
    nodes[`${id}_roof`] = { ...n([cx, b.h + 0.25, cz], [w - 0.8, 0.5, dd - 0.8], "roof"), color: b.roof };
    nodes[`${id}_rim`] = { ...n([cx, b.h + 0.08, cz], [w + 0.2, 0.16, dd + 0.2], "facade"), color: b.color };
    b.units.forEach((u, m) => {
      const uh = 0.8 + ((k * 7 + m * 3) % 5) * 0.25;
      nodes[`${id}_unit${m}`] = n([(u.x0 + u.x1) / 2, b.h + 0.5 + uh / 2, (u.z0 + u.z1) / 2], [u.x1 - u.x0, uh, u.z1 - u.z0], "unit");
    });
    const floors = Math.max(1, Math.floor((b.h - 2) / 3.2));
    const bands = Math.min(floors, b.h > 20 ? 3 : 2);
    for (let f = 0; f < bands; f++) {
      const y = 2.2 + ((f + 0.5) * (b.h - 3)) / bands;
      nodes[`${id}_win${f}`] = n([cx, r2(y), cz], [w + 0.08, 0.7, dd + 0.08], (k + f) % 3 === 0 ? "window_cool" : "window", {
        mesh: mesh((k + f) % 3 === 0 ? "window_cool" : "window", BOX, false),
      });
    }
    if (b.neon) {
      const s = b.neon.side;
      const along = s < 2 ? w * 0.7 : dd * 0.7;
      const y = Math.min(b.h - 1.2, 6 + (k % 4) * 2);
      const off = 0.25;
      const pos: V3 =
        s === 0 ? [cx, y, b.z1 + off] : s === 1 ? [cx, y, b.z0 - off] : s === 2 ? [b.x1 + off, y, cz] : [b.x0 - off, y, cz];
      const scale: V3 = s < 2 ? [along, 1.1, 0.25] : [0.25, 1.1, along];
      const mat = `neon${NEON.indexOf(b.neon.color)}`;
      nodes[`${id}_neon`] = n(pos, scale, mat, { mesh: mesh(mat, BOX, false) });
      // A glowing rooftop billboard on the tallest ones.
      if (b.h > 26) {
        const bb: V3 = s < 2 ? [Math.min(w - 2, 10), 2.4, 0.3] : [0.3, 2.4, Math.min(dd - 2, 10)];
        nodes[`${id}_board`] = n([cx, b.h + 2.1, cz], bb, mat, { mesh: mesh(mat, BOX, false) });
      }
    }
  });

  // Phone booths: a glass box, a glowing roof sign and a pulsing ring when a job is waiting.
  city.booths.forEach(([x, z], k) => {
    nodes[`booth${k}`] = n([x, 1.3, z], [1.1, 2.6, 1.1], "booth_glass");
    nodes[`booth${k}_frame`] = n([x, 2.7, z], [1.25, 0.22, 1.25], "booth_sign", { mesh: mesh("booth_sign", BOX, false) });
    nodes[`booth${k}_ring`] = { ...n([x, 0.3, z], [4, 0.03, 4], "booth_ring", { mesh: mesh("booth_ring", { cylinder: { radius: 0.5, height: 1 } }, false) }) };
  });

  // Pools of rigs driven by overrides; parked far below the city until used.
  for (let i = 0; i < POOLS.cars; i++) carRig(nodes, `car${i}`, PAINT[i % PAINT.length], false);
  for (let i = 0; i < POOLS.police; i++) carRig(nodes, `cop${i}`, "#f4f6fa", true);
  for (let i = 0; i < POOLS.peds; i++) pedRig(nodes, `ped${i}`, CLOTHES[i % CLOTHES.length], SKIN[(i * 7) % SKIN.length]);
  pedRig(nodes, "me", "#ffd21f", SKIN[1]);
  nodes["me_halo"] = { ...n([0, 0.05, 0], [1.6, 0.02, 1.6], "halo", { mesh: mesh("halo", { cylinder: { radius: 0.5, height: 1 } }, false) }), parent: "me" };
  for (let i = 0; i < POOLS.skids; i++)
    nodes[`skid${i}`] = { ...n([0, -100, 0], [0.35, 0.01, 0.9], "skid", { mesh: mesh("skid", BOX, false) }) };
  for (let i = 0; i < POOLS.splats; i++)
    nodes[`splat${i}`] = n([0, -100, 0], [2.2, 0.02, 1.6], "splat", { mesh: mesh("splat", { cylinder: { radius: 0.5, height: 1 } }, false) });
  for (let i = 0; i < POOLS.sparks; i++) nodes[`spark${i}`] = n([0, -100, 0], [0.25, 0.25, 0.25], "spark", { mesh: mesh("spark", BOX, false) });
  for (let i = 0; i < POOLS.smoke; i++) nodes[`smoke${i}`] = n([0, -100, 0], [1, 1, 1], "smoke", { mesh: mesh("smoke", SPHERE, false) });
  for (let i = 0; i < POOLS.fires; i++) {
    nodes[`fire${i}`] = group();
    nodes[`fire${i}_a`] = { ...n([0, 0.9, 0], [1.6, 1.4, 1.6], "fire", { mesh: mesh("fire", SPHERE, false) }), parent: `fire${i}` };
    nodes[`fire${i}_b`] = { ...n([0.3, 1.7, -0.2], [0.9, 1.2, 0.9], "flame", { mesh: mesh("flame", SPHERE, false) }), parent: `fire${i}` };
  }
  for (let i = 0; i < POOLS.markers; i++) {
    nodes[`marker${i}`] = group();
    nodes[`marker${i}_beam`] = {
      ...n([0, 6, 0], [2.2, 12, 2.2], "marker", { mesh: mesh("marker", { cylinder: { radius: 0.5, height: 1 } }, false) }),
      parent: `marker${i}`,
    };
    nodes[`marker${i}_ring`] = {
      ...n([0, 0.06, 0], [6, 0.04, 6], "marker", { mesh: mesh("marker", { cylinder: { radius: 0.5, height: 1 } }, false) }),
      parent: `marker${i}`,
    };
  }

  const mat = (color: Color, extra: Material = {}): Material => ({ color, ...extra });
  const glow = (color: Color, intensity: number): Material => ({ color, emissive: color, emissive_intensity: intensity, unlit: true });
  const materials: Record<string, Material> = {
    asphalt: mat("#1c1e26", { roughness: 0.9, shading: "flat" }),
    water: mat("#0b1e3a", { roughness: 0.25, metalness: 0.1 }),
    paint: glow("#e8d27a", 0.6),
    zebra: mat("#c9ccd6", { shading: "flat" }),
    sidewalk: mat("#4a4e5c", { shading: "flat" }),
    lot: mat("#3a3d48", { shading: "flat" }),
    plaza: mat("#6a5d73", { shading: "flat" }),
    grass: mat("#2f6b3a", { shading: "flat" }),
    bark: mat("#4a3222", { shading: "flat" }),
    leaf: mat("#2f8a4a", { shading: "toon", bands: 3 }),
    facade: mat("#ffffff", { shading: "flat" }),
    roof: mat("#ffffff", { shading: "flat" }),
    unit: mat("#5b5f6b", { shading: "flat" }),
    metal: mat("#2a2c33", { shading: "flat" }),
    lamp: glow("#ffe2a8", 2.5),
    window: glow("#ffcf7a", 1.1),
    window_cool: glow("#8fd8ff", 1.0),
    paintwork: mat("#ffffff", { roughness: 0.35, metalness: 0.3, clearcoat: 0.6 }),
    glass: mat("#141a24", { roughness: 0.15, metalness: 0.6 }),
    tyre: mat("#111216", { shading: "flat" }),
    headlight: glow("#fff6d8", 3),
    taillight: glow("#ff2a2a", 2.5),
    siren_r: glow("#ff1a3c", 6),
    siren_b: glow("#2a6bff", 6),
    cloth: mat("#ffffff", { shading: "flat" }),
    skin: mat("#ffffff", { shading: "flat" }),
    halo: glow("#ffd21f", 1.6),
    skid: mat("#08080a", { opacity: 0.55, shading: "flat" }),
    splat: mat("#5a0710", { roughness: 0.3, opacity: 0.9 }),
    spark: glow("#ffb347", 5),
    smoke: mat("#3a3c44", { roughness: 1, opacity: 0.55, shading: "flat" }),
    fire: { ...glow("#ff5a1a", 5), opacity: 0.85 },
    flame: { ...glow("#ffd24a", 6), opacity: 0.8 },
    marker: { ...glow("#3dff8b", 2.2), opacity: 0.45 },
    booth_glass: mat("#2a6f9e", { roughness: 0.1, metalness: 0.2, opacity: 0.75 }),
    booth_sign: glow("#22e6ff", 3),
    booth_ring: { ...glow("#22e6ff", 1.6), opacity: 0.5 },
  };
  NEON.forEach((c, i) => (materials[`neon${i}`] = glow(c, 4)));

  return {
    version: "0.1",
    meta: { title: "Motion City", description: "An original top-down open-city game on Motion SDK." },
    seed,
    canvas: { width: 1280, height: 720, fps: 60 },
    camera: { position: [SIZE / 2, 44, SIZE / 2 + 10], target: [SIZE / 2, 0, SIZE / 2], fov: 50, near: 0.5, far: 900 },
    lighting: {
      shadows: { softness: 1.2, strength: 0.6 },
      lights: {
        sky: { ambient: { color: "#7f8fc8", intensity: 1.0 } },
        moon: { directional: { direction: [-0.35, -1, -0.55], color: "#ffd9b0", intensity: 1.5, cast_shadows: true } },
      },
    },
    environment: { background: { radial_gradient: { inner: "#1a1f3a", outer: "#06070d" } }, reflections: "none" },
    post: { bloom: 0.55, vignette: 0.3, tone_mapping: "aces", msaa: 4 },
    materials,
    nodes,
  };
}

function carRig(nodes: Record<string, Node>, id: string, paint: Color, police: boolean) {
  nodes[id] = group();
  const p = (k: string, v: Node) => (nodes[`${id}_${k}`] = { ...v, parent: id });
  p("body", { ...n([0, 0.62, 0], [2.0, 0.62, 4.4], "paintwork"), color: paint });
  p("hood", { ...n([0, 0.95, 1.45], [1.84, 0.08, 1.3], "paintwork"), color: paint });
  p("cabin", n([0, 1.18, -0.25], [1.72, 0.52, 2.1], "glass"));
  p("top", { ...n([0, 1.46, -0.3], [1.6, 0.06, 1.7], "paintwork"), color: police ? "#14161c" : paint });
  for (const [k, x, zz] of [
    ["w0", 0.95, 1.35],
    ["w1", -0.95, 1.35],
    ["w2", 0.95, -1.35],
    ["w3", -0.95, -1.35],
  ] as const)
    p(k, n([x, 0.38, zz], [0.34, 0.76, 0.76], "tyre"));
  p("hl", { ...n([0, 0.72, 2.21], [1.6, 0.18, 0.05], "headlight"), mesh: mesh("headlight", BOX, false) });
  p("tl", { ...n([0, 0.78, -2.21], [1.6, 0.16, 0.05], "taillight"), mesh: mesh("taillight", BOX, false) });
  if (police) {
    p("stripe", { ...n([0, 0.66, 0], [2.04, 0.18, 2.6], "paintwork"), color: "#1d3d8f" });
    p("sr", { ...n([0.45, 1.58, -0.3], [0.7, 0.2, 0.4], "siren_r"), mesh: mesh("siren_r", BOX, false) });
    p("sb", { ...n([-0.45, 1.58, -0.3], [0.7, 0.2, 0.4], "siren_b"), mesh: mesh("siren_b", BOX, false) });
  }
}

function pedRig(nodes: Record<string, Node>, id: string, cloth: Color, skin: Color) {
  nodes[id] = group();
  const p = (k: string, v: Node) => (nodes[`${id}_${k}`] = { ...v, parent: v.parent ?? id });
  p("torso", { ...n([0, 1.2, 0], [0.62, 0.72, 0.36], "cloth"), color: cloth });
  p("head", { ...n([0, 1.78, 0], [0.36, 0.36, 0.36], "skin"), color: skin, mesh: mesh("skin", SPHERE) });
  p("armL", { ...n([0.4, 1.2, 0], [0.16, 0.62, 0.18], "cloth"), color: cloth });
  p("armR", { ...n([-0.4, 1.2, 0], [0.16, 0.62, 0.18], "cloth"), color: cloth });
  p("hipL", group([0.16, 0.86, 0]));
  p("hipR", group([-0.16, 0.86, 0]));
  p("legL", { ...n([0, -0.42, 0], [0.22, 0.84, 0.24], "cloth"), color: "#24262e", parent: `${id}_hipL` });
  p("legR", { ...n([0, -0.42, 0], [0.22, 0.84, 0.24], "cloth"), color: "#24262e", parent: `${id}_hipR` });
}

export { LANE, WALK };
