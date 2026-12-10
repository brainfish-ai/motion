/**
 * The night exterior: the pyramid's four faces, the north entrance with its
 * chevron of gabled beams set into the face, a terrace of blocks and two
 * torches, the sand and a star field.
 *
 * The faces are single-sided triangles facing out, so from inside the
 * pyramid they vanish and the passages are all that is drawn.
 */
import type { Node, Vec3 } from "@motion-sdk/scene";
import { PYRAMID, WORLD_LAYOUT } from "./world-layout.ts";

const D2R = Math.PI / 180;

/**
 * The doorway in face coordinates (metres across, and up the slope from the
 * base): just larger than the Descending Passage where it meets the face.
 */
const DOOR = { half: 0.56, bottom: 2.4, top: 3.82 };

/** Tiles of the course texture (six uneven courses) across one face, in metres. */
export const COURSE_TILE = { width: 12, height: 14 };

/** Sand ripple tile, in metres. */
const SAND_TILE = 4;

/** One strip of sand around the footprint and the texture placement it needs. */
export interface GroundTile {
  material: string;
  repeat: [number, number];
  offset: [number, number];
}

export const ENTRANCE_TORCHES: Vec3[] = [
  [-1.7, 3.55, 1.15],
  [1.7, 3.55, 1.15],
];

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function buildExterior(): {
  nodes: Record<string, Node>;
  faceRepeat: [number, number];
  ground: GroundTile[];
} {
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
    const hole: [number, number][] = [
      [-DOOR.half, DOOR.bottom],
      [-DOOR.half, DOOR.top],
      [DOOR.half, DOOR.top],
      [DOOR.half, DOOR.bottom],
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

  // The entrance, built in the north face's own frame (x across, y up the
  // slope, z out of the face) so it is part of the masonry rather than a
  // porch on it: great jamb blocks and a lintel framing the mouth of the
  // Descending Passage, and above them two pairs of gabled beams leaning on
  // each other, the chevron, the upper pair set back behind the lower. Nothing
  // stands more than 0.2 m proud of the courses. Blocks run 0.6 m back into
  // the face, which is drawn from outside only, so from inside nothing shows.
  const ez = entrance.z;
  const back = -0.6;
  const block = (id: string, x0: number, x1: number, y0: number, y1: number, z1: number, z0 = back, material = "limestone") => {
    nodes[id] = {
      parent: "pyramid_face_north",
      transform: { position: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], scale: [x1 - x0, y1 - y0, z1 - z0] },
      mesh: { geometry: { box: {} }, material, cast_shadows: true, receive_shadows: true },
    };
  };
  const jambOuter = 2.1;
  const jambCourses = [-0.4, 1.5, DOOR.top];
  for (let c = 0; c < 2; c++) {
    block(`portal_jamb_w${c}`, -jambOuter, -DOOR.half, jambCourses[c], jambCourses[c + 1], 0.12 + 0.04 * c, back, `limestone_${c}`);
    block(`portal_jamb_e${c}`, DOOR.half, jambOuter, jambCourses[c], jambCourses[c + 1], 0.14 - 0.04 * c, back, `limestone_${2 + c}`);
  }
  // The lintel sits forward of the passage roof only, so it never hangs
  // into the passage where the roof slopes back up the face.
  const lintelTop = DOOR.top + 1.0;
  block("portal_lintel", -jambOuter - 0.2, jambOuter + 0.2, DOOR.top, lintelTop, 0.2, -0.1, "limestone_1");
  const pitch = 40;
  const [cs, sn] = [Math.cos(pitch * D2R), Math.sin(pitch * D2R)];
  const pair = (id: string, length: number, thick: number, apex: number, z1: number, material: string) => {
    for (const side of [-1, 1]) {
      const cx = side * (length / 2) * cs;
      const cy = apex - (length / 2) * sn;
      nodes[`${id}_${side < 0 ? "w" : "e"}`] = {
        parent: "pyramid_face_north",
        transform: { position: [cx, cy, (z1 + back) / 2], rotation: [0, 0, -side * pitch], scale: [length, thick, z1 - back] },
        mesh: { geometry: { box: {} }, material, cast_shadows: true, receive_shadows: true },
      };
    }
  };
  const lower = { length: 4.8, thick: 1.4 };
  const upper = { length: 6.6, thick: 1.8 };
  const apex = lintelTop + lower.thick / 2 + lower.length * sn;
  pair("portal_chevron_lower", lower.length, lower.thick, apex, 0.15, "limestone_2");
  pair("portal_chevron_upper", upper.length, upper.thick, apex + (lower.thick + upper.thick) / 2 / cs, 0.06, "limestone_3");

  const box = (id: string, size: Vec3, position: Vec3, rotation: Vec3 = [0, 0, 0], material = "limestone") => {
    nodes[id] = {
      transform: { position, rotation, scale: size },
      mesh: { geometry: { box: {} }, material, cast_shadows: true, receive_shadows: true },
    };
  };

  // A broad terrace of rough blocks up to the threshold (top at the passage
  // floor), each course laid a little off square.
  const rise = entrance.y / 4;
  const terrace = rng(91);
  for (let i = 0; i < 4; i++) {
    const top = rise * (i + 1);
    const z0 = i === 3 ? ez : ez + 1.5 + 1.0 * (2 - i);
    const z1 = i === 3 ? ez + 1.5 : z0 + 1.0;
    const shift = (terrace() - 0.5) * 0.5;
    const yaw = (terrace() - 0.5) * 3;
    box(`entrance_step_${i}`, [4.6 + (3 - i) * 1.0, top, z1 - z0], [shift, top / 2, (z0 + z1) / 2], [0, yaw, 0], `limestone_${i}`);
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

  // The sand frames the footprint instead of running under it: one plane at
  // y = 0 would cut through the Descending Passage once it drops below ground.
  // The tile offsets keep the ripples continuous across the strip seams.
  const inner = half - 0.3;
  const [x0, x1, z0, z1] = [-700, 700, center.z - 700, center.z + 700];
  const [fx0, fx1, fz0, fz1] = [center.x - inner, center.x + inner, center.z - inner, center.z + inner];
  const strips: [string, number, number, number, number][] = [
    ["north", x0, x1, fz1, z1],
    ["south", x0, x1, z0, fz0],
    ["west", x0, fx0, fz0, fz1],
    ["east", fx1, x1, fz0, fz1],
  ];
  const ground: GroundTile[] = strips.map(([side, ax, bx, az, bz]) => {
    const material = `sand_ground_${side}`;
    nodes[`sand_${side}`] = {
      transform: { position: [(ax + bx) / 2, 0, (az + bz) / 2], rotation: [-90, 0, 0] },
      mesh: { geometry: { plane: { size: [bx - ax, bz - az] } }, material, cast_shadows: false, receive_shadows: true },
    };
    const phase = (v: number) => Math.round((((v / SAND_TILE) % 1) + 1) % 1 * 1000) / 1000;
    return {
      material,
      repeat: [(bx - ax) / SAND_TILE, (bz - az) / SAND_TILE],
      offset: [phase(ax), phase(az)],
    };
  });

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

  return { nodes, faceRepeat: [base / COURSE_TILE.width, slant / COURSE_TILE.height], ground };
}
