/**
 * The night exterior: the pyramid's four faces, the north entrance with its
 * gabled portal, steps and two torches, the sand and a star field.
 *
 * The faces are single-sided triangles facing out, so from inside the
 * pyramid they vanish and the passages are all that is drawn.
 */
import type { Node, Vec3 } from "@motion-sdk/scene";
import { PYRAMID, WORLD_LAYOUT } from "./world-layout.ts";

const D2R = Math.PI / 180;

/** Entrance hole in the north face: half width and floor/top heights. */
const DOOR = { half: 1.25, bottom: 1.7, top: 4.6 };

/** Tiles of the course texture (3 blocks x 4 courses) across one face. */
export const COURSE_TILE = { width: 6.6, height: 5.6 };

export const ENTRANCE_TORCHES: Vec3[] = [
  [-1.9, 3.55, 0.75],
  [1.9, 3.55, 0.75],
];

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function buildExterior(): { nodes: Record<string, Node>; faceRepeat: [number, number] } {
  const nodes: Record<string, Node> = {};
  const { base, height, center } = PYRAMID;
  const half = base / 2;
  const slant = Math.hypot(height, half);
  const tilt = -Math.atan2(half, height) / D2R;
  const entrance = WORLD_LAYOUT.exterior.end;

  nodes.pyramid = { transform: { position: [center.x, center.y, center.z] } };
  const sides = ["north", "east", "south", "west"];
  sides.forEach((side, k) => {
    nodes[`pyramid_${side}`] = { parent: "pyramid", transform: { rotation: [0, k * 90, 0] } };
    const v = (y: number) => (y * slant) / height;
    const hole: [number, number][] = [
      [-DOOR.half, v(DOOR.bottom)],
      [-DOOR.half, v(DOOR.top)],
      [DOOR.half, v(DOOR.top)],
      [DOOR.half, v(DOOR.bottom)],
    ];
    nodes[`pyramid_face_${side}`] = {
      parent: `pyramid_${side}`,
      transform: { position: [0, 0, half], rotation: [tilt, 0, 0] },
      mesh: {
        geometry: {
          shape: {
            polygon: [
              [-half, 0],
              [half, 0],
              [0, slant],
            ],
            ...(side === "north" ? { contours: [hole], evenodd: true } : {}),
          },
        },
        material: "pyramid_face",
        cast_shadows: true,
        receive_shadows: true,
      },
    };
  });

  // Portal: jambs, lintel and the two gable slabs leaning on each other.
  const ez = entrance.z;
  const box = (id: string, size: Vec3, position: Vec3, rotation: Vec3 = [0, 0, 0], material = "limestone") => {
    nodes[id] = {
      transform: { position, rotation, scale: size },
      mesh: { geometry: { box: {} }, material, cast_shadows: true, receive_shadows: true },
    };
  };
  box("portal_jamb_w", [0.9, 3.0, 2.2], [-(DOOR.half + 0.45), DOOR.bottom + 1.5, ez - 0.7]);
  box("portal_jamb_e", [0.9, 3.0, 2.2], [DOOR.half + 0.45, DOOR.bottom + 1.5, ez - 0.7]);
  box("portal_lintel", [3.8, 0.7, 2.4], [0, DOOR.top + 0.35, ez - 1.4]);
  box("portal_gable_w", [3.0, 0.75, 2.6], [-1.1, DOOR.top + 1.55, ez - 2.0], [0, 0, 36]);
  box("portal_gable_e", [3.0, 0.75, 2.6], [1.1, DOOR.top + 1.55, ez - 2.0], [0, 0, -36]);

  // Steps up to the entrance platform (top at the passage floor).
  const rise = entrance.y / 4;
  for (let i = 0; i < 4; i++) {
    const top = rise * (i + 1);
    const z0 = i === 3 ? ez : ez + 1.5 + 1.2 * (2 - i);
    const z1 = i === 3 ? ez + 1.5 : z0 + 1.2;
    box(`entrance_step_${i}`, [5.2 - i * 0.3, top, z1 - z0], [0, top / 2, (z0 + z1) / 2]);
  }

  // Torches on stands either side of the entrance.
  ENTRANCE_TORCHES.forEach(([x, y, z], i) => {
    const id = `entrance_torch_${i}`;
    nodes[`${id}_pole`] = {
      transform: { position: [x, entrance.y + 0.7, z] },
      mesh: { geometry: { cylinder: { radius: 0.045, height: 1.4, segments: 8 } }, material: "torch_wood", cast_shadows: true },
    };
    nodes[`${id}_bowl`] = {
      transform: { position: [x, entrance.y + 1.45, z], rotation: [180, 0, 0] },
      mesh: { geometry: { cone: { radius: 0.2, height: 0.22, segments: 12 } }, material: "torch_wood" },
    };
    nodes[`${id}_flame`] = {
      transform: { position: [x, y + 0.08, z] },
      mesh: { geometry: { plane: { size: [0.5, 0.7] } }, material: "torch_flame", cast_shadows: false },
    };
    nodes[`${id}_embers`] = {
      transform: { position: [x, y + 0.2, z] },
      particles: {
        preset: "embers",
        count: 24,
        size: 0.012,
        lifetime: 1.6,
        speed: 0.5,
        emitter: { sphere: { radius: 0.08 } },
        direction: [0, 1, 0],
        spread: 25,
        gravity: [0, 0.3, 0],
        colors: ["#ffb060", "#ff6a20"],
        seed: 31 + i,
      },
    };
  });

  // Fallen casing blocks along the foot of the north and east faces.
  const r = rng(77);
  for (let i = 0; i < 28; i++) {
    const along = (r() - 0.5) * base * 0.9;
    const out = 2 + r() * 9;
    const east = i % 3 === 0;
    const sx = 1 + r() * 1.4;
    const sy = 0.6 + r() * 0.7;
    const sz = 0.9 + r() * 1.2;
    if (!east && Math.abs(along) < 7) continue;
    const position: Vec3 = east
      ? [center.x + half + out, sy / 2 - 0.08, center.z + along]
      : [center.x + along, sy / 2 - 0.08, center.z + half + out];
    box(`rubble_${i}`, [sx, sy, sz], position, [(r() - 0.5) * 8, r() * 180, (r() - 0.5) * 8]);
  }

  nodes.sand = {
    transform: { position: [0, 0, -40], rotation: [-90, 0, 0] },
    mesh: { geometry: { plane: { size: [1400, 1400] } }, material: "sand_ground", cast_shadows: false, receive_shadows: true },
  };

  // Stars: tiny emissive spheres on a dome, inside the fog's reach.
  const sr = rng(4242);
  for (let i = 0; i < 260; i++) {
    const az = sr() * 2 * Math.PI;
    const el = Math.asin(0.08 + 0.92 * Math.pow(sr(), 0.8));
    const dist = 290;
    const size = 0.8 + Math.pow(sr(), 5) * 1.6;
    nodes[`star_${i}`] = {
      transform: {
        position: [Math.cos(el) * Math.sin(az) * dist, Math.sin(el) * dist, center.z + Math.cos(el) * Math.cos(az) * dist],
        scale: [size, size, size],
      },
      mesh: { geometry: { sphere: {} }, material: i % 7 === 0 ? "star_warm" : "star", cast_shadows: false, receive_shadows: false },
    };
  }

  return { nodes, faceRepeat: [base / COURSE_TILE.width, slant / COURSE_TILE.height] };
}
