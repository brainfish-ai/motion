// Mirrors crates/studio-db and crates/studio-cmd. Field names match the JSON.

export type Vec3 = [number, number, number];

export type ObjectKind = "root" | "group" | "mesh" | "floor" | "light" | "camera" | "svg" | "text";
export type ModifierKind = "bevel" | "radial_knurl" | "subdivision" | "mirror" | "array";
/** `path_trace` is the saved name of the final raster mode; it predates the honest label. */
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

export type LightKind = "directional" | "spot" | "point" | "area";
export type Easing = "linear" | "ease_in" | "ease_out" | "ease_in_out" | "hold";

export type Vec2 = [number, number];

export interface Shape2d {
  type: "shape";
  rect?: Vec2;
  circle?: number;
  ellipse?: Vec2;
  polygon?: Vec2[];
  bezier?: Vec2[];
  line?: Vec2[];
  closed?: boolean;
  radius?: number;
  smooth?: boolean;
  stroke?: number;
  round?: boolean;
  trim?: Vec2;
  contours?: Vec2[][];
  evenodd?: boolean;
  morph?: Vec2[][];
  taper?: Vec2;
  pressure?: number[];
  wobble?: number;
  seed?: number;
}

export interface SvgBone {
  pivot?: Vec2;
  base?: Vec2;
  joints?: Vec2[];
  parent?: string;
}

export interface SvgProps {
  src: string;
  width?: number;
  anchor?: Vec2;
  material?: string;
  bones?: Record<string, SvgBone>;
  morph?: Record<string, string[]>;
}

export type FontFamily =
  | "inter"
  | "inter_bold"
  | "space_grotesk"
  | "jetbrains_mono"
  | "playfair_display"
  | "display_black";

export type TextAlign = "left" | "center" | "right";

export type TextAnimationPreset =
  | "typewriter"
  | "fade_up"
  | "pop_in"
  | "blur_in"
  | "split_flip"
  | "flip_in"
  | "drop_in"
  | "spin_in"
  | "tumble_in";

export interface TextAnimation {
  preset: TextAnimationPreset;
  start?: number;
  stagger?: number;
}

export interface TextStroke {
  color?: string;
  width: number;
}

export type TextDynamic =
  | {
      counter: {
        from?: number;
        to: number;
        start?: number;
        duration?: number;
        decimals?: number;
        prefix?: string;
        suffix?: string;
        separator?: string;
        easing?: string;
      };
    }
  | { scramble: { start?: number; duration?: number; rate?: number; glitch?: number; charset?: string } }
  | { swap: { words: string[]; start?: number; every?: number; loop?: boolean } };

export interface TextProps {
  content: string;
  font?: FontFamily;
  size?: number;
  max_width?: number;
  align?: TextAlign;
  depth?: number;
  letter_spacing?: number;
  material?: string;
  stroke?: TextStroke;
  animate_in?: TextAnimation;
  dynamic?: TextDynamic;
}

export interface ClipRect {
  rect: Vec2;
  radius?: number;
  offset?: Vec2;
}

export type Projection = "perspective" | "orthographic";

export interface MotionBlur {
  samples?: number;
  shutter?: number;
}

export interface ShotCamera {
  position?: Vec3;
  target?: Vec3;
  fov?: number;
  focal_length?: number;
  projection?: Projection;
  ortho_height?: number;
}

export type ShotTransition =
  | { flash: { color?: string; duration?: number } }
  | { fade: { color?: string; duration?: number } }
  | { wipe: { angle?: number; color?: string; duration?: number } }
  | { whip: { angle?: number; distance?: number; duration?: number } };

export interface Shot {
  name?: string;
  duration: number;
  camera?: ShotCamera;
  to?: ShotCamera;
  easing?: string;
  transition?: ShotTransition;
  motion_blur?: MotionBlur;
}

/** One train of parallel crests across a height field. */
export interface Wave {
  /** Direction of travel in degrees from +x toward +z. */
  angle: number;
  length: number;
  amplitude: number;
  /** 0 is a sine; towards 1 the lee side steepens into a dune crest. */
  sharpness?: number;
  /** In wavelengths. */
  phase?: number;
}

/** Seeded value noise over a height field. */
export interface FieldNoise {
  amplitude: number;
  /** Size of the largest features, in metres. */
  scale: number;
  seed?: number;
  /** How far the noise bends wave crests, in metres. */
  warp?: number;
}

/** Mirrors `studio_db::Geometry`. Sizes are metres. */
export type Geometry =
  /** `bevel` rounds the edges (metres); `irregularity` 0..1 makes a faceted block shaped by `seed`. */
  | { type: "box"; size: Vec3; bevel?: number; irregularity?: number; seed?: number }
  | { type: "sphere"; radius: number }
  | { type: "cylinder"; radius: number; height: number }
  | { type: "cone"; radius: number; height: number }
  | { type: "torus"; radius: number; tube: number }
  | { type: "plane"; size: [number, number] }
  | { type: "capsule"; radius: number; length: number }
  | { type: "lathe"; points: [number, number][]; segments: number }
  | { type: "cyclorama"; width: number; depth: number; height: number; radius: number }
  | { type: "heightfield"; size: [number, number]; segments: number; waves?: Wave[]; noise?: FieldNoise; slope?: [number, number] }
  | { type: "extrude"; points: [number, number][]; depth: number; bevel?: number; holes?: [number, number][][] }
  | { type: "scatter"; shape: ScatterShape; items: ScatterItem[] }
  | Shape2d;

export type ScatterShape = "pebble" | "rock" | "strata" | "coral" | "kelp" | "fish" | "fastener";
/** `[x, y, z, rx, ry, rz, sx, sy, sz, seed]` with rotations in degrees. */
export type ScatterItem = [number, number, number, number, number, number, number, number, number, number];

export type TextureSlot = "albedo" | "normal" | "roughness" | "metallic" | "decal";
export type TextureSet = Partial<Record<TextureSlot, string>>;

export interface LightProps {
  intensity: number;
  kelvin: number;
  kind?: LightKind;
  color?: string;
  target?: Vec3;
  angle?: number;
}

export interface CameraProps {
  focal_mm: number;
  aperture: number;
  iso: number;
  target?: Vec3;
  near?: number;
  far?: number;
  projection?: Projection;
  ortho_height?: number;
}

export interface Environment {
  sky_asset?: string;
  intensity: number;
  rotation: number;
  cyclorama_color?: string;
  /** Built-in studio reflections and fill. `none` leaves only the scene's own lights. */
  reflections?: "studio" | "none";
  /** A gradient sky in place of the backdrop colour; it also lights the scene. */
  sky?: SkyColors;
  /** Distance haze, which the Film renderer scatters light through. */
  haze?: Haze;
  /** Volumetric dust/plume puffs rendered by the Film path tracer. */
  puffs?: FilmPuff[];
  /** Underwater optics for the Film path tracer. */
  underwater?: FilmUnderwater;
  /** Weather changes on the timeline, each holding from its frame until the next. */
  cues?: SkyCue[];
}

export interface SkySun {
  azimuth: number;
  elevation: number;
  color: string;
  size: number;
  glow: number;
  intensity: number;
}

export interface SkyColors {
  zenith: string;
  horizon: string;
  ground: string;
  sun?: SkySun | null;
  haze?: number;
}

export interface FilmPuff {
  center: Vec3;
  radii: Vec3;
  color: string | Vec3;
  density: number;
  anisotropy?: number;
  emission?: Vec3;
  noise?: number;
  noise_scale?: number;
  falloff?: number;
}

export interface FilmUnderwater {
  enabled: boolean;
  water_y: number;
  water_abs?: Vec3;
  scatter_color?: Vec3;
  scatter_density?: number;
  caustic_strength?: number;
  caustic_scale?: number;
  ior?: number;
}

export interface Haze {
  color: string;
  /** Extinction per metre, 0..1. */
  density: number;
}

export interface SkyCue {
  frame: number;
  sky?: SkyColors;
  haze?: Haze;
  puffs?: FilmPuff[];
  underwater?: FilmUnderwater;
}

/** What a game reads from an object, edited in the component inspector. */
export interface Components {
  rigid_body?: { type: "static" | "kinematic" | "dynamic"; mass?: number; friction?: number; restitution?: number };
  /** `size` is the full extents in metres before scale; the mesh size when absent. */
  collider?: { shape: "box" | "sphere" | "capsule" | "plane"; size?: Vec3 };
  controller?: { type: string; params?: Record<string, number> };
  script?: { file: string };
  /** Marks a group as one level of the game. */
  level?: { order: number };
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
  light?: LightProps;
  camera?: CameraProps;
  anchor?: [number, number];
  /** `diameter` holds the width when `rectangular`. */
  size_mm?: { diameter: number; height: number; rectangular?: boolean };
  diff_key?: string;
  geometry?: Geometry;
  svg?: SvgProps;
  text?: TextProps;
  layer?: number;
  clip?: ClipRect;
  opacity?: number;
  color?: string;
  with?: Record<string, unknown>;
  /** Part of a pre-rendered sample picture, so it cannot be moved on that picture. */
  baked?: boolean;
  /** Copies of the mesh, each placed in the object's own space. */
  instances?: MeshInstance[];
  cast_shadows?: boolean;
  components?: Components;
}

export interface MeshInstance {
  position: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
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
  clearcoat?: number;
  clearcoat_roughness?: number;
  transmission?: number;
  ior?: number;
  opacity?: number;
  /** Strength of the normal map, 0..10; 1 as baked. */
  normal_scale?: number;
  emissive?: string;
  emissive_intensity?: number;
  textures?: TextureSet;
  /** `[u0, v0, u1, v1]` region the decal covers, v from the top. */
  decal_rect?: [number, number, number, number];
  unlit?: boolean;
  /** Surface detail the engine adds under these values, such as brushing or weathering. */
  preset?: "brushed_metal" | "gold" | "ceramic" | "rock";
  /** Film path tracer procedural surface metadata. */
  film?: FilmMaterialSpec;
}

export interface FilmMaterialSpec {
  surface_kind?:
    | "standard"
    | "rock"
    | "sand"
    | "wet_beach"
    | "metal"
    | "ceramic"
    | "panel"
    | "coral"
    | "kelp"
    | "water";
  pattern_scale?: number;
  bump_strength?: number;
  waterline_y?: number;
  brushed?: number;
  weathering?: number;
  absorption?: Vec3;
}

export interface PostSettings {
  ao: number | null;
  ao_enabled: boolean;
  exposure_ev: number;
  tonemap: string;
}

export interface RenderSettings {
  /** Saved with the project, like `spp`, `max_spp` and `bounces`; the renderer reads none of them. */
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
  keys: Keyframe[];
}

export interface Keyframe {
  frame: number;
  value: number;
  easing?: Easing;
}

export interface Timeline {
  fps: number;
  frames: number;
  markers: number[];
  tracks: Track[];
  loop?: boolean;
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
  environment?: Environment;
  active_camera?: string;
  shots?: Shot[];
}

export interface MaterialFields {
  base_color?: string;
  metallic?: number;
  roughness?: number;
  clearcoat?: number;
  clearcoat_roughness?: number;
  transmission?: number;
  ior?: number;
  opacity?: number;
  normal_scale?: number;
  emissive?: string;
  emissive_intensity?: number;
  textures?: Partial<Record<TextureSlot, string | null>>;
  decal_rect?: [number, number, number, number];
  unlit?: boolean;
}

export interface TransformPatch {
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
}

export interface RemovedObject {
  index: number;
  object: SceneObject;
}

export interface RemovedTrack {
  index: number;
  track: Track;
}

/** Geometry as a command gives it: omitted sizes take the defaults. */
export type GeometryInput = Geometry | { type: Geometry["type"]; [key: string]: unknown };

export type SceneCommand =
  | {
      type: "AddObject";
      id: string;
      label?: string;
      parent?: string;
      geometry?: GeometryInput;
      svg?: SvgProps;
      text?: TextProps;
      layer?: number;
      clip?: ClipRect;
      opacity?: number;
      color?: string;
      with?: Record<string, unknown>;
      transform?: TransformPatch;
      material_id?: string;
      visible?: boolean;
      locked?: boolean;
    }
  | { type: "DeleteObject"; id: string }
  | { type: "UndoAdd"; id: string }
  | { type: "UndoAddMaterial"; id: string }
  | { type: "RestoreObjects"; objects: RemovedObject[]; tracks: RemovedTrack[]; active_camera: string | null }
  | { type: "SetGeometry"; id: string; geometry: GeometryInput | null }
  | { type: "SetSvg"; id: string; svg: SvgProps | null }
  | { type: "SetText"; id: string; text: TextProps | null }
  | {
      type: "SetNode2d";
      id: string;
      layer?: number;
      clip?: ClipRect;
      clear_clip?: boolean;
      opacity?: number;
      color?: string;
      with?: Record<string, unknown>;
    }
  | { type: "SetShots"; shots: Shot[] }
  | { type: "SetComponents"; id: string; components: Components | null }
  | ({ type: "AddMaterial"; id: string; label?: string } & MaterialFields)
  | ({ type: "UpdateMaterial"; id: string; label?: string } & MaterialFields)
  | { type: "DeleteMaterial"; id: string }
  | { type: "RestoreMaterial"; material: Material; index: number }
  | { type: "AssignMaterial"; object_id: string; material_id: string | null }
  | {
      type: "AddLight";
      id: string;
      label?: string;
      kind?: LightKind;
      position: Vec3;
      target?: Vec3;
      kelvin?: number;
      color?: string;
      intensity?: number;
      angle?: number;
    }
  | { type: "RemoveLight"; id: string }
  | { type: "SetLight"; id: string; kind?: LightKind; target?: Vec3; color?: string; angle?: number }
  | {
      type: "AddCamera";
      id: string;
      label?: string;
      position: Vec3;
      target?: Vec3;
      focal_mm?: number;
      aperture?: number;
      projection?: Projection;
      ortho_height?: number;
    }
  | {
      type: "SetActiveCamera";
      id: string;
      label?: string;
      position?: Vec3;
      target?: Vec3;
      focal_mm?: number;
      aperture?: number;
      projection?: Projection;
      ortho_height?: number;
    }
  | { type: "RestoreObject"; object: SceneObject; active_camera: string | null }
  | { type: "SetEnvironment"; sky_asset?: string; intensity?: number; rotation?: number; cyclorama_color?: string }
  | { type: "RestoreEnvironment"; environment: Environment | null }
  | { type: "SetTimeline"; fps?: number; frames?: number; loop?: boolean; markers?: number[] }
  | { type: "RestoreTimeline"; fps: number; frames: number; loop: boolean | null; markers: number[] }
  | {
      type: "SetKeyframe";
      track_id?: string;
      object_id: string;
      property: string;
      frame: number;
      value: number;
      easing?: Easing;
    }
  | { type: "DeleteKeyframe"; track_id: string; frame: number }
  | { type: "RestoreTrack"; track_id: string; index: number; previous: Track | null };

export type MaterialParam = "roughness" | "metallic" | "anisotropy" | "bump" | "base_color";
export type LightParam = "intensity" | "kelvin";
export type CameraParam = "focal_mm" | "aperture" | "iso" | "ortho_height";
export type PostParam = "ao" | "ao_enabled" | "exposure_ev";
export type RenderParam = "shading" | "path_tracer" | "bounces" | "max_spp";

export type Command =
  | SceneCommand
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

/** The model's reasoning while it worked, kept short. */
export interface Thinking {
  text: string;
  ms: number;
}

/** A frame the agent rendered to look at its work. */
export interface PreviewShot {
  /** The frame shown, or the first one of a contact sheet. */
  frame: number;
  /** Every frame of a contact sheet, in reading order. Absent for a single still. */
  frames?: number[];
  view: string;
  width: number;
  height: number;
  thumbnail?: string;
  /** Who looked at it. Absent until a model answered after receiving it, and on older turns. */
  viewer?: "model" | "reviewer" | "nobody";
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
  memory?: TurnMemory;
  /** Why no model answered, when the built-in rules did instead. */
  no_model?: string;
  thinking?: Thinking;
  previews?: PreviewShot[];
  /** Why nothing looked at the scene as the agent's edits left it. */
  unreviewed?: string;
  project_skills?: string[];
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

/** What the agent carries forward from a turn beyond its prompt and reply. */
export interface TurnMemory {
  /** Notes the user added while the turn ran. */
  steers?: string[];
  /** Review findings, failed edits and why the turn stopped early. */
  findings?: string[];
  /** Prompt tokens the provider reported over the estimate for that request. */
  token_ratio?: number;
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
  memory?: TurnMemory;
  no_model?: string;
  thinking?: Thinking;
  previews?: PreviewShot[];
  unreviewed?: string | null;
  project_skills?: string[];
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
