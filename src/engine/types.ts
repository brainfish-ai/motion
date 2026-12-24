// Mirrors crates/studio-db and crates/studio-cmd. Field names match the JSON.

export type Vec3 = [number, number, number];

export type ObjectKind = "root" | "group" | "mesh" | "floor" | "light" | "camera";
export type ModifierKind = "bevel" | "radial_knurl" | "subdivision" | "mirror" | "array";
export type Shading = "solid" | "lit" | "path_trace";

export interface Transform {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export interface Modifier {
  id: string;
  kind: ModifierKind;
  label: string;
  enabled: boolean;
  params: Record<string, number>;
}

export interface SceneObject {
  id: string;
  name: string;
  kind: ObjectKind;
  parent: string | null;
  visible: boolean;
  locked: boolean;
  transform: Transform;
  material?: string;
  modifiers?: Modifier[];
  light?: { intensity: number; kelvin: number };
  camera?: { focal_mm: number; aperture: number; iso: number };
  anchor?: [number, number];
  /** `diameter` holds the width when `rectangular`. */
  size_mm?: { diameter: number; height: number; rectangular?: boolean };
  diff_key?: string;
}

export interface Material {
  id: string;
  name: string;
  kind: string;
  base_color: string;
  metallic: number;
  roughness: number;
  anisotropy: number;
  bump?: number;
  diff_key?: string;
}

export interface PostSettings {
  ao: number | null;
  ao_enabled: boolean;
  exposure_ev: number;
  tonemap: string;
}

export interface RenderSettings {
  path_tracer: boolean;
  shading: Shading;
  spp: number;
  max_spp: number;
  bounces: number;
}

export interface Track {
  id: string;
  object: string;
  property: string;
  label: string;
  keys: { frame: number; value: number }[];
}

export interface Timeline {
  fps: number;
  frames: number;
  markers: number[];
  tracks: Track[];
}

export type BindingTarget =
  | { kind: "material"; material: string; param: string }
  | { kind: "modifier"; object: string; modifier: string; param: string }
  | { kind: "position"; object: string }
  | { kind: "light"; light: string; param: string }
  | { kind: "camera"; camera: string; param: string }
  | { kind: "post"; param: string }
  | { kind: "size"; object: string; dim: string };

export interface ScriptBinding {
  script: string;
  block: string;
  key: string;
  min_decimals: number;
  target: BindingTarget;
}

export interface GraphRow {
  k: string;
  v?: string;
  fmt?: "mm1" | "mm" | "int" | "f2" | "color" | "tris" | "vec2" | "camera" | "spp" | "ev";
  target?: BindingTarget;
  hot?: boolean;
}

export interface GraphPort {
  id: string;
  at: number;
  kind?: PortKind;
}

export type PortKind = "geo" | "mat" | "scene" | "post";

export interface GraphNode {
  id: string;
  title: string;
  tag: string;
  kind: PortKind;
  x: number;
  y: number;
  w: number;
  block: string;
  highlight?: boolean;
  cursor_key?: string;
  inputs?: GraphPort[];
  outputs?: GraphPort[];
  rows: GraphRow[];
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: PortKind;
  width: number;
  route?: "bus";
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface Script {
  name: string;
  source: string;
}

export interface SceneDocument {
  id: string;
  name: string;
  template: string;
  render_asset: string | null;
  verify_asset: string | null;
  thumb_position: string;
  updated: string;
  loc: number;
  tris: number;
  default_selection: string | null;
  main_script: string;
  graph_file: string;
  objects: SceneObject[];
  materials: Material[];
  post: PostSettings;
  render: RenderSettings;
  timeline: Timeline;
  scripts: Script[];
  bindings: ScriptBinding[];
  graph: Graph;
}

export type MaterialParam = "roughness" | "metallic" | "anisotropy" | "bump" | "base_color";
export type LightParam = "intensity" | "kelvin";
export type CameraParam = "focal_mm" | "aperture" | "iso";
export type PostParam = "ao" | "ao_enabled" | "exposure_ev";
export type RenderParam = "shading" | "path_tracer" | "bounces" | "max_spp";

export type Command =
  | { type: "SetMaterialParam"; material: string; param: MaterialParam; value: number | string | null }
  | { type: "SetTransform"; object: string; position?: Vec3; rotation?: Vec3; scale?: Vec3 }
  | { type: "MoveLight"; light: string; position: Vec3 }
  | { type: "SetLightParam"; light: string; param: LightParam; value: number }
  | { type: "SetCameraParam"; camera: string; param: CameraParam; value: number }
  | { type: "AddModifier"; object: string; kind: ModifierKind }
  | { type: "RemoveModifier"; object: string; modifier: string }
  | { type: "RestoreModifier"; object: string; modifier: Modifier; index: number }
  | { type: "SetModifierParam"; object: string; modifier: string; param: string; value: number }
  | { type: "SetModifierEnabled"; object: string; modifier: string; enabled: boolean }
  | { type: "SetVisibility"; object: string; visible: boolean }
  | { type: "SetLocked"; object: string; locked: boolean }
  | { type: "SetPostParam"; param: PostParam; value: number | boolean | null }
  | { type: "SetRenderParam"; param: RenderParam; value: number | boolean | string }
  | { type: "SelectNode"; object: string | null }
  | { type: "UpdateSceneScript"; file: string; source: string }
  | { type: "RevertTurn"; turn_id: string }
  | { type: "CreateBranch"; name: string }
  | { type: "SwitchBranch"; name: string };

export type TurnStatus = "applied" | "reverted" | "undone" | "rejected";

export interface VerifyCheck {
  label: string;
  value: string;
  tone: "ok" | "val" | "fail";
}

export interface VerifyReport {
  passed: boolean;
  clips: number;
  checks: VerifyCheck[];
}

export interface DiffField {
  key: string;
  value: string;
}

export interface DiffLine {
  sign: "+" | "-";
  fields: DiffField[];
  comment?: string;
}

export interface Turn {
  id: string;
  thread: string;
  branch: string;
  label: string;
  prompt: string;
  reply: string;
  status: TurnStatus;
  ops: string[];
  duration_ms: number;
  provider: string;
  verify_source: string;
  verify: VerifyReport;
  file: string;
  added: number;
  removed: number;
  diff: DiffLine[];
  inverse: Command[];
  cost_usd?: number;
  assets?: AssetStep[];
}

export type AssetKind =
  | "albedo"
  | "normal"
  | "roughness"
  | "metallic"
  | "detail"
  | "texture"
  | "sky"
  | "decal"
  | "concept";

export type AssetStatus = "generated" | "cached" | "needs_key" | "failed";

/** An image requested during a bot turn. Mirrors `studio_cmd::AssetStep`. */
export interface AssetStep {
  kind: AssetKind;
  prompt: string;
  status: AssetStatus;
  provider: string;
  model: string;
  /** Project-relative path under `assets/`. */
  path: string | null;
  width: number;
  height: number;
  /** `null` when the provider did not report a price. */
  cost_usd: number | null;
  latency_ms: number;
  message: string | null;
}

export interface TurnRequest {
  thread: string;
  prompt: string;
  reply: string;
  commands: Command[];
  title?: string | null;
  provider: string;
  verify_source: string;
  cost_usd?: number;
  assets?: AssetStep[];
}

export interface Thread {
  id: string;
  title: string;
}

export interface Diagnostic {
  file: string;
  line: number;
  message: string;
}

export interface Snapshot {
  document: SceneDocument;
  selection: string | null;
  branch: string;
  branches: string[];
  undo: string[];
  redo: string[];
  turns: Turn[];
  threads: Thread[];
  base_script: string;
  hash: string;
  diagnostics: Diagnostic[];
}

export interface Seed {
  branch: string;
  document: SceneDocument;
  main_branch_script: string | null;
  threads: Thread[];
  turns: Turn[];
}
