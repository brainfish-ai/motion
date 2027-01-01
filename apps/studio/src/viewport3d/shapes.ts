// Things an artist can add by hand, as the commands that add them.

import type { Command, Geometry, SceneDocument, Vec3 } from "../engine/types";

export type ShapeId =
  | "box"
  | "ice"
  | "sphere"
  | "cylinder"
  | "cone"
  | "torus"
  | "capsule"
  | "plane"
  | "bottle"
  | "can"
  | "glass"
  | "rect2d"
  | "circle2d"
  | "line2d"
  | "text2d"
  | "svg2d"
  | "area_light"
  | "spot_light"
  | "camera";

export const SHAPES: { id: ShapeId; label: string; group: string }[] = [
  { id: "bottle", label: "Bottle (lathe)", group: "Product" },
  { id: "can", label: "Can (lathe)", group: "Product" },
  { id: "glass", label: "Glass (lathe)", group: "Product" },
  { id: "box", label: "Box", group: "Primitive" },
  { id: "ice", label: "Ice cube", group: "Product" },
  { id: "sphere", label: "Sphere", group: "Primitive" },
  { id: "cylinder", label: "Cylinder", group: "Primitive" },
  { id: "cone", label: "Cone", group: "Primitive" },
  { id: "torus", label: "Torus", group: "Primitive" },
  { id: "capsule", label: "Capsule", group: "Primitive" },
  { id: "plane", label: "Plane", group: "Primitive" },
  { id: "rect2d", label: "Rounded rect", group: "2D & Motion" },
  { id: "circle2d", label: "Circle", group: "2D & Motion" },
  { id: "line2d", label: "Stroke line", group: "2D & Motion" },
  { id: "text2d", label: "Kinetic text", group: "2D & Motion" },
  { id: "svg2d", label: "SVG drawing", group: "2D & Motion" },
  { id: "area_light", label: "Area light", group: "Studio" },
  { id: "spot_light", label: "Spot light", group: "Studio" },
  { id: "camera", label: "Camera", group: "Studio" },
];

const lathe = (points: [number, number][]): Geometry => ({ type: "lathe", points, segments: 72 });

const GEOMETRY: Record<string, { geometry: Geometry; base: number; color: string; roughness: number }> = {
  box: { geometry: { type: "box", size: [0.3, 0.3, 0.3] }, base: 0.15, color: "#b4b6ba", roughness: 0.45 },
  sphere: { geometry: { type: "sphere", radius: 0.18 }, base: 0.18, color: "#b4b6ba", roughness: 0.35 },
  cylinder: { geometry: { type: "cylinder", radius: 0.15, height: 0.4 }, base: 0.2, color: "#b4b6ba", roughness: 0.4 },
  ice: {
    geometry: { type: "box", size: [0.14, 0.13, 0.14], bevel: 0.022, irregularity: 0.35 },
    base: 0.065,
    color: "#eaf4f8",
    roughness: 0.05,
  },
  cone: { geometry: { type: "cone", radius: 0.18, height: 0.36 }, base: 0.18, color: "#b4b6ba", roughness: 0.45 },
  torus: { geometry: { type: "torus", radius: 0.2, tube: 0.05 }, base: 0.05, color: "#b4b6ba", roughness: 0.3 },
  capsule: { geometry: { type: "capsule", radius: 0.1, length: 0.25 }, base: 0.225, color: "#b4b6ba", roughness: 0.45 },
  plane: { geometry: { type: "plane", size: [0.8, 0.8] }, base: 0.002, color: "#8d8f94", roughness: 0.6 },
  bottle: {
    geometry: lathe([
      [0, 0], [0.13, 0], [0.152, 0.014], [0.158, 0.05], [0.158, 0.5], [0.157, 0.56], [0.14, 0.63],
      [0.1, 0.69], [0.068, 0.75], [0.056, 0.83], [0.056, 0.87], [0.065, 0.876], [0.065, 0.9], [0, 0.9],
    ]),
    base: 0,
    color: "#2f5d46",
    roughness: 0.12,
  },
  can: {
    geometry: lathe([
      [0, 0.012], [0.1, 0], [0.118, 0.018], [0.12, 0.03], [0.12, 0.39], [0.112, 0.41], [0.098, 0.42], [0, 0.415],
    ]),
    base: 0,
    color: "#c3c6cb",
    roughness: 0.28,
  },
  glass: {
    geometry: lathe([
      [0, 0], [0.085, 0], [0.092, 0.01], [0.11, 0.3], [0.103, 0.3], [0.086, 0.03], [0, 0.028],
    ]),
    base: 0,
    color: "#eef4f6",
    roughness: 0.04,
  },
};

function freeId(used: Set<string>, base: string) {
  let n = 1;
  while (used.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

const title = (id: string) =>
  id
    .split("_")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("_");

/** The commands that add `shape`, and the id of the new object. */
export function addShape(doc: SceneDocument, shape: ShapeId): { commands: Command[]; id: string } {
  const objectIds = new Set(doc.objects.map((o) => o.id));
  const id = freeId(objectIds, shape);
  const label = title(id);
  const aim: Vec3 = [0, 0.4, 0];
  if (shape === "camera") {
    return { id, commands: [{ type: "AddCamera", id, label, position: [1.2, 0.9, 2.4], target: aim, focal_mm: 70 }] };
  }
  if (shape === "area_light" || shape === "spot_light") {
    return {
      id,
      commands: [
        { type: "AddLight", id, label, kind: shape === "area_light" ? "area" : "spot", position: [1.3, 1.8, 1.2], target: aim },
      ],
    };
  }
  if (shape === "text2d") {
    return {
      id,
      commands: [
        {
          type: "AddObject",
          id,
          label,
          text: { content: "Motion Studio", font: "space_grotesk", size: 0.45, align: "center", animate_in: { preset: "fade_up", start: 0, stagger: 0.04 } },
          color: "#f4f6fa",
          layer: 20,
          transform: { position: [0, 0, 0] },
        },
      ],
    };
  }
  if (shape === "svg2d") {
    return {
      id,
      commands: [
        {
          type: "AddObject",
          id,
          label,
          svg: {
            src: '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg"><circle id="ring" cx="60" cy="60" r="44" fill="none" stroke="#38bdf8" stroke-width="6"/><polygon id="mark" points="60,28 88,78 32,78" fill="#f59e0b"/></svg>',
            width: 1.6,
          },
          layer: 10,
          transform: { position: [0, 0, 0] },
        },
      ],
    };
  }
  if (shape === "rect2d" || shape === "circle2d" || shape === "line2d") {
    const materialIds = new Set(doc.materials.map((m) => m.id));
    const material = freeId(materialIds, `${shape}_mat`);
    const geometry: Geometry =
      shape === "rect2d"
        ? { type: "shape", rect: [1.8, 1.0], radius: 0.14 }
        : shape === "circle2d"
          ? { type: "shape", circle: 0.55 }
          : { type: "shape", line: [[-1.0, 0], [1.0, 0]], stroke: 0.06, round: true, trim: [0, 1] };
    return {
      id,
      commands: [
        { type: "AddMaterial", id: material, label: `${title(id)} material`, base_color: shape === "line2d" ? "#38bdf8" : "#6366f1", unlit: true },
        { type: "AddObject", id, label, geometry, material_id: material, layer: 5, transform: { position: [0, 0, 0] } },
      ],
    };
  }
  const found = GEOMETRY[shape];
  const materialIds = new Set(doc.materials.map((m) => m.id));
  const material = freeId(materialIds, `${shape}_mat`);
  // Each new object goes beside the ones already on the stage.
  const meshes = doc.objects.filter((o) => o.kind === "mesh" && !o.parent?.startsWith(shape)).length;
  const x = meshes ? (meshes % 2 ? 1 : -1) * 0.38 * Math.ceil(meshes / 2) : 0;
  const extra =
    shape === "glass"
      ? { transmission: 0.95, ior: 1.5 }
      : shape === "can"
        ? { metallic: 1 }
        : shape === "bottle"
          ? { clearcoat: 1 }
          : shape === "ice"
            ? // Anything short of full transmission is lit as solid white, which reads as milk.
              { transmission: 1, ior: 1.31, clearcoat: 0.9, clearcoat_roughness: 0.03 }
            : {};
  // Every cube gets its own uneven shape.
  const geometry = shape === "ice" ? { ...found.geometry, seed: Number(id.split("_").pop()) } : found.geometry;
  return {
    id,
    commands: [
      {
        type: "AddMaterial",
        id: material,
        label: `${title(id)} material`,
        base_color: found.color,
        roughness: found.roughness,
        ...extra,
      },
      {
        type: "AddObject",
        id,
        label,
        geometry,
        material_id: material,
        transform: { position: [x, found.base, 0] },
      },
    ],
  };
}
