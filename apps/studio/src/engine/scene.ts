// Commands that build and animate a scene. Mirrors crates/studio-cmd/src/scene.rs.

import { checkTransform, CommandError, editable, range, unit, type Applied } from "./apply";
import * as fmt from "./format";
import type {
  Components,
  ClipRect,
  FieldNoise,
  Geometry,
  GeometryInput,
  Keyframe,
  Material,
  MaterialFields,
  ObjectKind,
  Projection,
  SceneCommand,
  SceneDocument,
  SceneObject,
  ScatterItem,
  ScatterShape,
  Shape2d,
  Shot,
  ShotCamera,
  SvgProps,
  TextProps,
  TextureSet,
  TextureSlot,
  Track,
  Vec2,
  Vec3,
  Wave,
} from "./types";

const MAX_OBJECTS = 500;
const MAX_MATERIALS = 200;
const MAX_TRACKS = 200;
const MAX_KEYS = 500;
export const MAX_FRAMES = 3600;
const MAX_LATHE_POINTS = 128;
const MAX_FIELD_SEGMENTS = 320;
const MAX_WAVES = 8;
const MAX_OUTLINE_POINTS = 256;
const MAX_HOLES = 16;
const MAX_EXTENT = 100;
const ROOT_ID = "scene_root";
export const TEXTURE_SLOTS: TextureSlot[] = ["albedo", "normal", "roughness", "metallic", "decal"];

const invalid = (message: string) => new CommandError(message);
const unknownObject = (id: string) => invalid(`unknown object \`${id}\``);
const unknownMaterial = (id: string) => invalid(`unknown material \`${id}\``);

function validId(id: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw invalid(`\`${id}\` is not a valid id: use letters, digits, \`_\` and \`-\``);
  }
}

function validLabel(label: string) {
  // eslint-disable-next-line no-control-regex
  if (!label.trim() || [...label].length > 64 || /[\u0000-\u001f\u007f-\u009f"\\]/.test(label)) {
    throw invalid("a name is 1 to 64 characters without quotes or backslashes");
  }
}

function color(name: string, value: string): string {
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) throw invalid(`${name} expects #rrggbb`);
  return value.toLowerCase();
}

/** An image inside the project's `assets/` folder, and nowhere else. */
export function assetPath(path: string) {
  const ok =
    path.length <= 200 &&
    path.startsWith("assets/") &&
    path
      .slice("assets/".length)
      .split("/")
      .every((s) => s !== "" && s !== "." && s !== ".." && /^[A-Za-z0-9._ -]+$/.test(s)) &&
    /\.(png|jpe?g|webp)$/i.test(path);
  if (!ok) throw invalid(`\`${path}\` is not an image under the project's assets/ folder`);
}

/** An SVG file inside the project's `assets/` folder. */
export function svgAssetPath(path: string) {
  const ok =
    path.length <= 200 &&
    path.startsWith("assets/") &&
    path
      .slice("assets/".length)
      .split("/")
      .every((s) => s !== "" && s !== "." && s !== ".." && /^[A-Za-z0-9._ -]+$/.test(s)) &&
    /\.svg$/i.test(path);
  if (!ok) throw invalid(`\`${path}\` is not an .svg file under the project's assets/ folder`);
}

/** Procedural gradient or pattern strings evaluated by the engine. */
export function isProceduralTexture(src: string): boolean {
  const s = src.trim();
  return (
    s.endsWith(")") &&
    (s.startsWith("linear-gradient(") ||
      s.startsWith("radial-gradient(") ||
      s.startsWith("paper(") ||
      s.startsWith("watercolor(") ||
      s.startsWith("bristle("))
  );
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      if (depth === 0) throw invalid("unexpected `)` in procedural texture");
      depth--;
    } else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (depth !== 0) throw invalid("unclosed `(` in procedural texture");
  parts.push(input.slice(start).trim());
  return parts;
}

const isHexColor = (tok: string) => /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(tok);
const CSS_NAMED_COLORS = new Set([
  "transparent",
  "black",
  "white",
  "red",
  "green",
  "blue",
  "yellow",
  "cyan",
  "magenta",
  "aqua",
  "fuchsia",
  "gray",
  "grey",
  "silver",
  "maroon",
  "olive",
  "lime",
  "teal",
  "navy",
  "purple",
  "orange",
  "pink",
  "brown",
  "gold",
  "coral",
  "salmon",
  "indigo",
  "violet",
  "beige",
  "ivory",
  "tan",
  "khaki",
  "crimson",
  "tomato",
  "skyblue",
  "steelblue",
  "slategray",
  "slategrey",
  "darkgray",
  "darkgrey",
  "lightgray",
  "lightgrey",
  "lightblue",
  "darkblue",
  "lightgreen",
  "darkgreen",
]);
const isColorToken = (tok: string) =>
  isHexColor(tok) || /^(?:rgb|rgba|hsl|hsla)\(.+\)$/.test(tok) || CSS_NAMED_COLORS.has(tok.toLowerCase());
const isAngleToken = (tok: string) => /^-?\d+(?:\.\d+)?(?:deg|rad|turn|grad)$/.test(tok);
const isDirectionToken = (tok: string) => /^to (?:top|bottom|left|right)(?: (?:top|bottom|left|right))?$/.test(tok);
const isRadialPosition = (tok: string) => {
  if (!tok.startsWith("at ")) return false;
  const words = tok.slice(3).trim().split(/\s+/);
  return (
    words.length >= 1 &&
    words.length <= 2 &&
    words.every((w) => /^(?:left|right|top|bottom|center)$/.test(w) || /^-?\d+(?:\.\d+)?%?$/.test(w))
  );
};

function checkColorStop(stop: string, full: string) {
  if (!stop) throw invalid(`invalid gradient \`${full}\`: empty colour stop`);
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < stop.length; i++) {
    const ch = stop[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (/\s/.test(ch) && depth === 0) {
      if (i > start) parts.push(stop.slice(start, i));
      start = i + 1;
    }
  }
  if (start < stop.length) parts.push(stop.slice(start));
  if (!parts.length || !isColorToken(parts[0])) {
    throw invalid(
      `invalid gradient \`${full}\`: \`${stop}\` is not a valid colour stop; expected CSS like linear-gradient(90deg, #0a84ff, #ffffff00 80%) or radial-gradient(at 50% 50%, #fff, #0a84ff)`,
    );
  }
  if (parts.length === 2 && !/^-?\d+(?:\.\d+)?(?:%|px)$/.test(parts[1])) {
    throw invalid(`invalid gradient \`${full}\`: \`${parts[1]}\` is not a valid stop position`);
  }
  if (parts.length > 2) throw invalid(`invalid gradient \`${full}\`: unexpected extra token in stop \`${stop}\``);
}

export function checkProceduralTexture(src: string) {
  const s = src.trim();
  for (const kind of ["paper", "watercolor", "bristle"] as const) {
    if (s.startsWith(`${kind}(`) && s.endsWith(")")) {
      const inner = s.slice(kind.length + 1, -1);
      const args = splitTopLevelCommas(inner);
      if (args.length < 1 || args.length > 2 || !args[0]) {
        throw invalid(`invalid pattern \`${s}\`: expected ${kind}(0.2) or ${kind}(0.2, 7)`);
      }
      const amount = Number(args[0]);
      if (!Number.isFinite(amount)) {
        throw invalid(
          `invalid pattern \`${s}\`: \`${args[0]}\` is not a number (the amount, 0..1); expected ${kind}(0.2) or ${kind}(0.2, 7)`,
        );
      }
      if (amount < 0 || amount > 1) throw invalid(`invalid pattern \`${s}\`: amount ${amount} is outside 0..1`);
      if (args[1] !== undefined && (!/^\d+$/.test(args[1]) || Number(args[1]) > 0xffffffff)) {
        throw invalid(`invalid pattern \`${s}\`: \`${args[1]}\` is not a whole-number seed (0..4294967295)`);
      }
      return;
    }
  }
  if (s.startsWith("linear-gradient(") && s.endsWith(")")) {
    const args = splitTopLevelCommas(s.slice("linear-gradient(".length, -1));
    let stops = args;
    if (args[0] && !isColorToken(args[0].split(/\s+/)[0] ?? "")) {
      if (isAngleToken(args[0]) || isDirectionToken(args[0])) stops = args.slice(1);
      else {
        throw invalid(
          `invalid gradient \`${s}\`: \`${args[0]}\`: expected an angle like \`90deg\` or a direction like \`to right\``,
        );
      }
    }
    if (stops.length < 2) throw invalid(`invalid gradient \`${s}\`: a gradient needs at least two colour stops`);
    stops.forEach((stop) => checkColorStop(stop, s));
    return;
  }
  if (s.startsWith("radial-gradient(") && s.endsWith(")")) {
    const args = splitTopLevelCommas(s.slice("radial-gradient(".length, -1));
    let stops = args;
    if (args[0] && !isColorToken(args[0].split(/\s+/)[0] ?? "")) {
      if (isRadialPosition(args[0])) stops = args.slice(1);
      else throw invalid(`invalid gradient \`${s}\`: radial-gradient takes \`at X% Y%\` or a colour first`);
    }
    if (stops.length < 2) throw invalid(`invalid gradient \`${s}\`: a gradient needs at least two colour stops`);
    stops.forEach((stop) => checkColorStop(stop, s));
    return;
  }
  throw invalid(
    `unsupported procedural texture \`${s}\`; use linear-gradient(...), radial-gradient(...), paper(0.2), watercolor(0.35) or bristle(0.5)`,
  );
}

const ENGINE_EASINGS = new Set([
  "linear",
  "ease_in",
  "ease_out",
  "ease_in_out",
  "hold",
  "ease_in_sine",
  "ease_out_sine",
  "ease_in_out_sine",
  "ease_in_quad",
  "ease_out_quad",
  "ease_in_out_quad",
  "ease_in_cubic",
  "ease_out_cubic",
  "ease_in_out_cubic",
  "ease_in_quart",
  "ease_out_quart",
  "ease_in_out_quart",
  "ease_in_expo",
  "ease_out_expo",
  "ease_in_out_expo",
  "ease_in_back",
  "ease_out_back",
  "ease_in_out_back",
  "ease_out_elastic",
  "ease_out_bounce",
  "spring_gentle",
  "spring_bouncy",
  "spring_snappy",
]);

function checkEasingName(name: string, context: string) {
  if (!ENGINE_EASINGS.has(name)) {
    throw invalid(
      `unknown ${context} easing \`${name}\`; use one of linear, ease_in, ease_out, ease_in_out, hold, ease_in_cubic, ease_out_cubic, ease_in_out_cubic, ease_in_sine, ease_out_sine, ease_in_out_sine, ease_in_quad, ease_out_quad, ease_in_out_quad, ease_in_quart, ease_out_quart, ease_in_out_quart, ease_in_expo, ease_out_expo, ease_in_out_expo, ease_in_back, ease_out_back, ease_in_out_back, ease_out_elastic, ease_out_bounce, spring_gentle, spring_bouncy or spring_snappy`,
    );
  }
}

function checkLayer(layer: number) {
  if (!Number.isInteger(layer)) throw invalid(`layer must be a whole number (got ${layer})`);
  range("layer", layer, -1000, 1000);
}

function collectSvgIdsAndCheck(src: string): Set<string> {
  const stack: string[] = [];
  const ids = new Set<string>();
  let sawRoot = false;
  let i = 0;
  while (i < src.length) {
    if (src[i] !== "<") {
      i++;
      continue;
    }
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end < 0) throw invalid("the SVG does not parse: unclosed XML comment");
      i = end + 3;
      continue;
    }
    if (src.startsWith("<?", i)) {
      const end = src.indexOf("?>", i + 2);
      if (end < 0) throw invalid("the SVG does not parse: unclosed XML declaration");
      i = end + 2;
      continue;
    }
    if (src.startsWith("<!", i)) {
      const end = src.indexOf(">", i + 2);
      if (end < 0) throw invalid("the SVG does not parse: unclosed declaration");
      i = end + 1;
      continue;
    }
    const closing = src[i + 1] === "/";
    const start = i + (closing ? 2 : 1);
    let j = start;
    let quote: string | null = null;
    while (j < src.length) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "<") throw invalid("the SVG does not parse: unexpected `<` inside a tag (missing `>`)");
      else if (ch === ">") break;
      j++;
    }
    if (j >= src.length) throw invalid("the SVG does not parse: unclosed tag");
    if (quote) throw invalid("the SVG does not parse: unclosed attribute quote");
    let inner = src.slice(start, j).trim();
    const selfClosing = !closing && inner.endsWith("/");
    if (selfClosing) inner = inner.slice(0, -1).trimEnd();
    const spaceAt = inner.search(/\s/);
    const tag = spaceAt < 0 ? inner : inner.slice(0, spaceAt);
    if (!tag) throw invalid("the SVG does not parse: empty tag name");
    if (closing) {
      if (stack.pop() !== tag) throw invalid(`the SVG does not parse: unexpected closing tag \`</${tag}>\``);
    } else {
      if (!sawRoot) {
        if (tag !== "svg" && !tag.endsWith(":svg")) {
          throw invalid(`the SVG does not parse: root element must be <svg>, found <${tag}>`);
        }
        sawRoot = true;
      }
      let k = spaceAt < 0 ? inner.length : spaceAt;
      while (k < inner.length) {
        while (k < inner.length && /\s/.test(inner[k])) k++;
        if (k >= inner.length) break;
        const anStart = k;
        while (k < inner.length && !/\s/.test(inner[k]) && inner[k] !== "=") k++;
        const attrName = inner.slice(anStart, k);
        while (k < inner.length && /\s/.test(inner[k])) k++;
        if (inner[k] !== "=") {
          throw invalid(`the SVG does not parse: <${tag}> attribute \`${attrName}\` is missing a value`);
        }
        k++;
        while (k < inner.length && /\s/.test(inner[k])) k++;
        const q = inner[k];
        if (q !== '"' && q !== "'") {
          throw invalid(`the SVG does not parse: <${tag}> attribute \`${attrName}\` value must be quoted`);
        }
        k++;
        const vStart = k;
        while (k < inner.length && inner[k] !== q) k++;
        if (k >= inner.length) {
          throw invalid(`the SVG does not parse: <${tag}> attribute \`${attrName}\` has an unclosed quote`);
        }
        if (attrName === "id" && k > vStart) ids.add(inner.slice(vStart, k));
        k++;
      }
      if (!selfClosing) stack.push(tag);
    }
    i = j + 1;
  }
  if (!sawRoot) throw invalid("the SVG does not parse: missing <svg> root element");
  if (stack.length) throw invalid(`the SVG does not parse: unclosed tag \`<${stack[stack.length - 1]}>\``);
  return ids;
}

function checkWithOverrides(withMap: Record<string, unknown>, svg?: SvgProps) {
  let inlineIds: Set<string> | null = null;
  const src = svg?.src.trim();
  if (src?.startsWith("<")) {
    try {
      inlineIds = collectSvgIdsAndCheck(src);
    } catch {
      inlineIds = null;
    }
  }
  for (const [part, val] of Object.entries(withMap)) {
    if (!validPartId(part)) throw invalid(`\`with\` key \`${part}\` is not a valid SVG element id`);
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      throw invalid(
        `\`with.${part}\` must be a node-override object such as {"visible": false}, not ${JSON.stringify(val)}`,
      );
    }
    if (inlineIds && !inlineIds.has(part)) {
      throw invalid(`\`with\` names \`${part}\`, which is not an id in the SVG`);
    }
  }
}

const validPartId = (part: string) => /^[A-Za-z0-9_.-]{1,64}$/.test(part);

function point(name: string, v: Vec3) {
  for (const c of v) range(name, c, -MAX_EXTENT, MAX_EXTENT);
}

function checkShape(s: Shape2d) {
  const kinds =
    Number(s.rect !== undefined) +
    Number(s.circle !== undefined) +
    Number(s.ellipse !== undefined) +
    Number(s.polygon !== undefined) +
    Number(s.bezier !== undefined) +
    Number(s.line !== undefined);
  if (kinds !== 1) {
    throw invalid("a 2D shape needs exactly one of rect, circle, ellipse, polygon, bezier or line");
  }
  const size = (name: string, v: number) => range(name, v, 0.001, MAX_EXTENT);
  const pt2 = (name: string, p: Vec2) => {
    range(name, p[0], -MAX_EXTENT, MAX_EXTENT);
    range(name, p[1], -MAX_EXTENT, MAX_EXTENT);
  };
  if (s.rect) {
    size("shape rect width", s.rect[0]);
    size("shape rect height", s.rect[1]);
  }
  if (s.circle !== undefined) size("shape circle radius", s.circle);
  if (s.ellipse) {
    size("shape ellipse rx", s.ellipse[0]);
    size("shape ellipse ry", s.ellipse[1]);
  }
  for (const [name, pts, minLen] of [
    ["polygon", s.polygon, 3],
    ["bezier", s.bezier, 2],
    ["line", s.line, 2],
  ] as const) {
    if (pts) {
      if (pts.length < minLen || pts.length > 256) {
        throw invalid(`shape ${name} needs ${minLen} to 256 points`);
      }
      pts.forEach((p) => pt2(`shape ${name}`, p));
    }
  }
  if (s.radius !== undefined) range("shape radius", s.radius, 0, MAX_EXTENT);
  if (s.stroke !== undefined) range("shape stroke", s.stroke, 0.0001, MAX_EXTENT);
  if (s.trim) {
    range("shape trim start", s.trim[0], 0, 1);
    range("shape trim end", s.trim[1], 0, 1);
  }
  if (s.contours) {
    if (s.contours.length > 64) throw invalid("shape contours holds at most 64 loops");
    for (const c of s.contours) {
      if (c.length < 2 || c.length > 256) throw invalid("each shape contour needs 2 to 256 points");
      c.forEach((p) => pt2("shape contour", p));
    }
  }
  if (s.morph) {
    if (s.morph.length > 16) throw invalid("shape morph holds at most 16 targets");
    for (const m of s.morph) {
      if (m.length < 2 || m.length > 256) throw invalid("each shape morph target needs 2 to 256 points");
      m.forEach((p) => pt2("shape morph", p));
    }
  }
  if (s.taper) {
    range("shape taper start", s.taper[0], 0, 1);
    range("shape taper end", s.taper[1], 0, 1);
  }
  if (s.pressure) {
    if (s.pressure.length > 256) throw invalid("shape pressure holds at most 256 values");
    s.pressure.forEach((p) => range("shape pressure", p, 0, 4));
  }
  if (s.wobble !== undefined) range("shape wobble", s.wobble, 0, 1);
}

function checkSvg(svg: SvgProps) {
  const trimmed = svg.src.trim();
  if (!trimmed) {
    throw invalid("svg.src is empty: supply inline <svg>...</svg> markup or an assets/*.svg path");
  }
  let inlineIds: Set<string> | null = null;
  if (trimmed.startsWith("<")) {
    if (!trimmed.includes("<svg") || !trimmed.includes("</svg>")) {
      throw invalid("inline svg.src must contain both <svg ...> and </svg>");
    }
    inlineIds = collectSvgIdsAndCheck(trimmed);
  } else {
    svgAssetPath(trimmed);
  }
  if (svg.width !== undefined) range("svg width", svg.width, 0.001, MAX_EXTENT);
  if (svg.anchor) {
    range("svg anchor x", svg.anchor[0], -10, 10);
    range("svg anchor y", svg.anchor[1], -10, 10);
  }
  if (svg.bones) {
    for (const [name, bone] of Object.entries(svg.bones)) {
      if (!validPartId(name)) throw invalid(`\`${name}\` is not a valid svg bone id`);
      if (bone.pivot) {
        range("bone pivot x", bone.pivot[0], -10000, 10000);
        range("bone pivot y", bone.pivot[1], -10000, 10000);
      }
      if (bone.base) {
        range("bone base x", bone.base[0], -10000, 10000);
        range("bone base y", bone.base[1], -10000, 10000);
      }
      for (const j of bone.joints ?? []) {
        range("bone joint x", j[0], -10000, 10000);
        range("bone joint y", j[1], -10000, 10000);
      }
    }
  }
  if (svg.morph) {
    for (const [part, targets] of Object.entries(svg.morph)) {
      if (!validPartId(part)) throw invalid(`\`${part}\` is not a valid svg part id`);
      if (inlineIds && !inlineIds.has(part)) throw invalid(`svg morph source \`${part}\` is not an id in the SVG`);
      for (const t of targets) {
        if (!validPartId(t)) {
          throw invalid(`svg morph target \`${t}\` must be an element id in the SVG, not path data`);
        }
        if (inlineIds && !inlineIds.has(t)) throw invalid(`svg morph target \`${t}\` is not an id in the SVG`);
      }
    }
  }
}

function checkText(t: TextProps) {
  if (new TextEncoder().encode(t.content).length > 2000) throw invalid("text content is at most 2000 bytes");
  if (t.size !== undefined) range("text size", t.size, 0.001, MAX_EXTENT);
  if (t.max_width !== undefined) range("text max_width", t.max_width, 0.001, MAX_EXTENT);
  if (t.depth !== undefined) range("text depth", t.depth, 0, MAX_EXTENT);
  if (t.letter_spacing !== undefined) range("text letter_spacing", t.letter_spacing, -2, 2);
  if (t.stroke) {
    if (!Number.isFinite(t.stroke.width) || t.stroke.width <= 0 || t.stroke.width > MAX_EXTENT) {
      throw invalid(`text stroke width must be greater than 0 and at most ${MAX_EXTENT} (got ${t.stroke.width})`);
    }
    if (t.stroke.color !== undefined) color("text stroke color", t.stroke.color);
  }
  if (t.animate_in) {
    if (t.animate_in.start !== undefined) range("text animate_in start", t.animate_in.start, 0, MAX_FRAMES);
    if (t.animate_in.stagger !== undefined) range("text animate_in stagger", t.animate_in.stagger, 0, 10);
  }
  if (t.dynamic) {
    if ("counter" in t.dynamic) {
      if (!Number.isFinite(t.dynamic.counter.to)) throw invalid("text counter `to` must be finite");
      if (t.dynamic.counter.duration !== undefined) {
        range("text counter duration", t.dynamic.counter.duration, 0, MAX_FRAMES);
      }
      if (t.dynamic.counter.decimals !== undefined) {
        range("text counter decimals", t.dynamic.counter.decimals, 0, 8);
      }
      if (t.dynamic.counter.easing !== undefined) {
        checkEasingName(t.dynamic.counter.easing, "text counter");
      }
    } else if ("scramble" in t.dynamic) {
      if (t.dynamic.scramble.duration !== undefined) {
        range("text scramble duration", t.dynamic.scramble.duration, 0, MAX_FRAMES);
      }
      if (t.dynamic.scramble.rate !== undefined) range("text scramble rate", t.dynamic.scramble.rate, 0.1, 240);
      if (t.dynamic.scramble.glitch !== undefined) range("text scramble glitch", t.dynamic.scramble.glitch, 0, 1);
    } else if ("swap" in t.dynamic) {
      if (!t.dynamic.swap.words.length || t.dynamic.swap.words.length > 64) {
        throw invalid("text swap needs 1 to 64 words");
      }
      if (t.dynamic.swap.every !== undefined) range("text swap every", t.dynamic.swap.every, 0.05, MAX_FRAMES);
    }
  }
}

function checkClip(clip: ClipRect) {
  range("clip width", clip.rect[0], 0.001, MAX_EXTENT);
  range("clip height", clip.rect[1], 0.001, MAX_EXTENT);
  if (clip.radius !== undefined) range("clip radius", clip.radius, 0, MAX_EXTENT);
  if (clip.offset) {
    range("clip offset x", clip.offset[0], -MAX_EXTENT, MAX_EXTENT);
    range("clip offset y", clip.offset[1], -MAX_EXTENT, MAX_EXTENT);
  }
}

function checkShotCamera(cam: ShotCamera) {
  if (cam.position) point("shot camera position", cam.position);
  if (cam.target) point("shot camera target", cam.target);
  if (cam.fov !== undefined) range("shot camera fov", cam.fov, 1, 170);
  if (cam.focal_length !== undefined) range("shot camera focal_length", cam.focal_length, 10, 200);
  if (cam.ortho_height !== undefined) range("shot camera ortho_height", cam.ortho_height, 0.001, 200);
}

function checkShots(shots: Shot[]) {
  if (shots.length > 64) throw invalid("a scene holds at most 64 shots");
  for (const shot of shots) {
    range("shot duration", shot.duration, 0.05, MAX_FRAMES);
    if (shot.camera) checkShotCamera(shot.camera);
    if (shot.to) checkShotCamera(shot.to);
    if (shot.easing !== undefined) checkEasingName(shot.easing, "shot");
    if (shot.transition) {
      const tr = shot.transition as Record<string, Record<string, unknown>>;
      if ("dissolve" in tr || "dip" in tr) {
        throw invalid(
          "shot transitions `dissolve` and `dip` are not supported by @motion-sdk/core 0.8.0 webgl WASM; use flash, fade, wipe or whip",
        );
      }
      const key = Object.keys(tr)[0];
      const val = tr[key];
      if (val) {
        if (typeof val.color === "string") color("transition color", val.color);
        if (typeof val.duration === "number") range("transition duration", val.duration, 0.01, 10);
        if (typeof val.angle === "number") range(`${key} angle`, val.angle, -360, 360);
        if (typeof val.distance === "number") range("whip distance", val.distance, 0, 10);
      }
    }
    if (shot.motion_blur) {
      if (shot.motion_blur.samples !== undefined) range("motion_blur samples", shot.motion_blur.samples, 2, 64);
      if (shot.motion_blur.shutter !== undefined) range("motion_blur shutter", shot.motion_blur.shutter, 0, 1);
    }
  }
}

/** Fills the defaults the Rust core fills when it reads a geometry. */
export function normalizeGeometry(input: GeometryInput): Geometry {
  const g = input as Record<string, unknown>;
  const n = (key: string, fallback: number) => (g[key] === undefined ? fallback : (g[key] as number));
  switch (input.type) {
    case "box": {
      const shape: Geometry = { type: "box", size: (g.size as Vec3 | undefined) ?? [1, 1, 1] };
      for (const key of ["bevel", "irregularity", "seed"] as const) if (g[key] != null) shape[key] = g[key] as number;
      return shape;
    }
    case "sphere":
      return { type: "sphere", radius: n("radius", 0.5) };
    case "cylinder":
    case "cone":
      return { type: input.type, radius: n("radius", 0.5), height: n("height", 1) };
    case "torus":
      return { type: "torus", radius: n("radius", 0.5), tube: n("tube", 0.25) };
    case "plane":
      return { type: "plane", size: (g.size as [number, number] | undefined) ?? [1, 1] };
    case "capsule":
      return { type: "capsule", radius: n("radius", 0.25), length: n("length", 1) };
    case "lathe":
      return { type: "lathe", points: (g.points as [number, number][]) ?? [], segments: n("segments", 64) };
    case "cyclorama":
      return {
        type: "cyclorama",
        width: n("width", 12),
        depth: n("depth", 9),
        height: n("height", 6),
        radius: n("radius", 1.6),
      };
    case "heightfield": {
      const shape: Geometry = {
        type: "heightfield",
        size: (g.size as [number, number] | undefined) ?? [1, 1],
        segments: n("segments", 96),
      };
      if (g.waves) shape.waves = (g.waves as Wave[]).map((w) => ({ sharpness: 0, phase: 0, ...w }));
      if (g.noise) shape.noise = { seed: 0, warp: 0, ...(g.noise as FieldNoise) };
      if (g.slope) shape.slope = g.slope as [number, number];
      return shape;
    }
    case "extrude": {
      const shape: Geometry = { type: "extrude", points: (g.points as [number, number][]) ?? [], depth: n("depth", 0.25) };
      if (g.bevel != null) shape.bevel = g.bevel as number;
      if ((g.holes as unknown[] | undefined)?.length) shape.holes = g.holes as [number, number][][];
      return shape;
    }
    case "scatter":
      return {
        type: "scatter",
        shape: (g.shape as ScatterShape) ?? "pebble",
        items: (g.items as ScatterItem[]) ?? [],
      };
    case "shape": {
      const out: Shape2d = { type: "shape" };
      for (const key of [
        "rect",
        "circle",
        "ellipse",
        "polygon",
        "bezier",
        "line",
        "closed",
        "radius",
        "smooth",
        "stroke",
        "round",
        "trim",
        "contours",
        "evenodd",
        "morph",
        "taper",
        "pressure",
        "wobble",
        "seed",
      ] as const) {
        if (g[key] !== undefined) (out as unknown as Record<string, unknown>)[key] = structuredClone(g[key]);
      }
      return out;
    }
    default:
      throw invalid(`unknown geometry \`${String(g.type)}\``);
  }
}

function checkGeometry(g: Geometry) {
  const size = (name: string, v: number) => range(name, v, 0.001, MAX_EXTENT);
  switch (g.type) {
    case "box":
      g.size.forEach((v) => size("box size", v));
      if (g.bevel !== undefined) range("bevel", g.bevel, 0, MAX_EXTENT);
      if (g.irregularity !== undefined) range("irregularity", g.irregularity, 0, 1);
      return;
    case "sphere":
      size("radius", g.radius);
      return;
    case "cylinder":
    case "cone":
      size("radius", g.radius);
      size("height", g.height);
      return;
    case "torus":
      size("radius", g.radius);
      size("tube", g.tube);
      return;
    case "plane":
      g.size.forEach((v) => size("plane size", v));
      return;
    case "capsule":
      size("radius", g.radius);
      size("length", g.length);
      return;
    case "lathe":
      if (g.points.length < 2 || g.points.length > MAX_LATHE_POINTS) {
        throw invalid(`a lathe profile needs 2 to ${MAX_LATHE_POINTS} points`);
      }
      range("segments", g.segments, 3, 256);
      for (const [radius, height] of g.points) {
        range("lathe radius", radius, 0, MAX_EXTENT);
        range("lathe height", height, -MAX_EXTENT, MAX_EXTENT);
      }
      if (g.points.every((p) => p[0] === 0)) throw invalid("a lathe profile needs a radius above zero");
      return;
    case "cyclorama":
      size("width", g.width);
      size("depth", g.depth);
      size("height", g.height);
      size("radius", g.radius);
      return;
    case "shape":
      checkShape(g);
      return;
    case "heightfield":
      g.size.forEach((v) => size("heightfield size", v));
      range("segments", g.segments, 2, MAX_FIELD_SEGMENTS);
      if ((g.waves?.length ?? 0) > MAX_WAVES) throw invalid(`a height field takes at most ${MAX_WAVES} waves`);
      for (const wave of g.waves ?? []) {
        range("wave angle", wave.angle, -360, 360);
        range("wave length", wave.length, 0.01, MAX_EXTENT);
        range("wave amplitude", wave.amplitude, 0, MAX_EXTENT);
        range("wave sharpness", wave.sharpness ?? 0, 0, 1);
        range("wave phase", wave.phase ?? 0, -1, 1);
      }
      if (g.noise) {
        range("noise amplitude", g.noise.amplitude, 0, MAX_EXTENT);
        range("noise scale", g.noise.scale, 0.01, MAX_EXTENT);
        range("noise warp", g.noise.warp ?? 0, 0, MAX_EXTENT);
      }
      g.slope?.forEach((v) => range("slope", v, -10, 10));
      return;
    case "extrude":
      size("depth", g.depth);
      if (g.bevel !== undefined) range("bevel", g.bevel, 0, MAX_EXTENT);
      if ((g.holes?.length ?? 0) > MAX_HOLES) throw invalid(`an outline takes at most ${MAX_HOLES} holes`);
      for (const outline of [g.points, ...(g.holes ?? [])]) {
        if (outline.length < 3 || outline.length > MAX_OUTLINE_POINTS) {
          throw invalid(`an outline needs 3 to ${MAX_OUTLINE_POINTS} points`);
        }
        outline.flat().forEach((c) => range("outline point", c, -MAX_EXTENT, MAX_EXTENT));
      }
      return;
    case "scatter":
      if (!["pebble", "rock", "strata", "coral", "kelp", "fish", "fastener"].includes(g.shape)) {
        throw invalid(`unknown scatter shape '${g.shape}'`);
      }
      if (!g.items.length || g.items.length > 8000) throw invalid("scatter needs 1 to 8000 items");
  }
}

const kindFor = (g: Geometry | undefined): ObjectKind => (g?.type === "cyclorama" ? "floor" : g ? "mesh" : "group");
const kindForFull = (g: Geometry | undefined, svg: SvgProps | undefined, text: TextProps | undefined): ObjectKind =>
  svg ? "svg" : text ? "text" : kindFor(g);

const findObject = (doc: SceneDocument, id: string) => doc.objects.find((o) => o.id === id);
const findMaterial = (doc: SceneDocument, id: string) => doc.materials.find((m) => m.id === id);

function freeObject(doc: SceneDocument, id: string) {
  validId(id);
  if (findObject(doc, id)) throw invalid(`an object \`${id}\` already exists`);
  if (doc.objects.length >= MAX_OBJECTS) throw invalid(`a scene holds at most ${MAX_OBJECTS} objects`);
}

const defaultParent = (doc: SceneDocument) => (findObject(doc, ROOT_ID) ? ROOT_ID : null);

function blank(id: string, label: string | undefined, kind: ObjectKind): SceneObject {
  const name = label ?? id;
  validLabel(name);
  return {
    id,
    name,
    kind,
    parent: null,
    visible: true,
    locked: false,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  };
}

function checkObject(object: SceneObject) {
  validId(object.id);
  checkTransform(object.transform.position, object.transform.rotation, object.transform.scale);
  if (object.geometry) checkGeometry(object.geometry);
  if (object.svg) checkSvg(object.svg);
  if (object.text) checkText(object.text);
  if (object.clip) checkClip(object.clip);
  if (object.layer !== undefined) checkLayer(object.layer);
  if (object.opacity !== undefined) unit("opacity", object.opacity);
  if (object.color !== undefined) color("color", object.color);
  if (object.with) checkWithOverrides(object.with, object.svg);
}

/** The object and everything parented to it, in outliner order. */
function subtree(doc: SceneDocument, id: string): string[] {
  const ids = new Set([id]);
  for (;;) {
    const next = doc.objects.filter((o) => !ids.has(o.id) && o.parent && ids.has(o.parent));
    if (!next.length) break;
    next.forEach((o) => ids.add(o.id));
  }
  return doc.objects.filter((o) => ids.has(o.id)).map((o) => o.id);
}

function remove(doc: SceneDocument, id: string, force: boolean): Applied {
  const target = findObject(doc, id);
  if (!target) throw unknownObject(id);
  if (target.kind === "root") throw invalid("the scene root cannot be deleted");
  const ids = subtree(doc, id);
  const locked = !force && ids.map((i) => findObject(doc, i)!).find((o) => o.locked);
  if (locked) throw invalid(`\`${locked.name}\` is locked`);
  const objects = ids.map((i) => {
    const index = doc.objects.findIndex((o) => o.id === i);
    return { index, object: structuredClone(doc.objects[index]) };
  });
  doc.objects = doc.objects.filter((o) => !ids.includes(o.id));
  const tracks = doc.timeline.tracks
    .map((track, index) => ({ index, track: structuredClone(track) }))
    .filter((t) => ids.includes(t.track.object.split("#")[0]));
  doc.timeline.tracks = doc.timeline.tracks.filter((t) => !ids.includes(t.object.split("#")[0]));
  const active = doc.active_camera ?? null;
  if (active !== null && ids.includes(active)) delete doc.active_camera;
  return { label: `Delete ${target.name}`, inverse: { type: "RestoreObjects", objects, tracks, active_camera: active } };
}

function checkLockedMaterial(doc: SceneDocument, id: string) {
  const holder = doc.objects.find((o) => o.locked && o.material === id);
  const material = findMaterial(doc, id);
  if (holder && material) {
    throw invalid(`\`${holder.name}\` is locked, so its material \`${material.name}\` cannot change`);
  }
}

function setFields(material: Material, fields: MaterialFields) {
  if (fields.base_color != null) material.base_color = color("base_color", fields.base_color);
  if (fields.metallic != null) material.metallic = unit("metallic", fields.metallic);
  if (fields.roughness != null) material.roughness = unit("roughness", fields.roughness);
  if (fields.clearcoat != null) material.clearcoat = unit("clearcoat", fields.clearcoat);
  if (fields.clearcoat_roughness != null) {
    material.clearcoat_roughness = unit("clearcoat_roughness", fields.clearcoat_roughness);
  }
  if (fields.transmission != null) material.transmission = unit("transmission", fields.transmission);
  if (fields.ior != null) material.ior = range("ior", fields.ior, 1, 3);
  if (fields.opacity != null) material.opacity = unit("opacity", fields.opacity);
  if (fields.normal_scale != null) material.normal_scale = range("normal_scale", fields.normal_scale, 0, 10);
  if (fields.emissive != null) material.emissive = color("emissive", fields.emissive);
  if (fields.emissive_intensity != null) {
    material.emissive_intensity = range("emissive_intensity", fields.emissive_intensity, 0, 100);
  }
  if (fields.textures != null) {
    const set: TextureSet = { ...material.textures };
    // The Rust core reads the slots in sorted order, so errors agree.
    for (const slot of Object.keys(fields.textures).sort() as TextureSlot[]) {
      const path = fields.textures[slot];
      if (!TEXTURE_SLOTS.includes(slot)) {
        throw invalid(`unknown texture slot \`${slot}\`; use ${TEXTURE_SLOTS.join(", ")}`);
      }
      if (!path) delete set[slot];
      else {
        if (slot === "albedo" && isProceduralTexture(path)) {
          checkProceduralTexture(path);
          set[slot] = path.trim();
        } else {
          assetPath(path);
          set[slot] = path;
        }
      }
    }
    if (Object.keys(set).length) material.textures = set;
    else delete material.textures;
  }
  if (fields.decal_rect != null) {
    const [u0, v0, u1, v1] = fields.decal_rect;
    fields.decal_rect.forEach((v) => unit("decal_rect", v));
    if (u1 <= u0 || v1 <= v0) throw invalid("decal_rect is [u0, v0, u1, v1] with u1 > u0 and v1 > v0");
    material.decal_rect = [u0, v0, u1, v1];
  }
  if (fields.unlit !== undefined) {
    if (fields.unlit) material.unlit = true;
    else delete material.unlit;
  }
}

function newMaterial(id: string, label: string | undefined): Material {
  const name = label ?? id;
  validLabel(name);
  return { id, name, kind: "physical", base_color: "#b4b6ba", metallic: 0, roughness: 0.5, anisotropy: 0 };
}

interface Aim {
  position?: Vec3;
  target?: Vec3;
  focal_mm?: number;
  aperture?: number;
  projection?: Projection;
  ortho_height?: number;
}

function applyAim(camera: SceneObject, aim: Aim) {
  const props = camera.camera;
  if (!props) throw invalid(`\`${camera.id}\` is not a camera`);
  if (aim.position) {
    point("camera position", aim.position);
    camera.transform = { ...camera.transform, position: aim.position };
  }
  if (aim.target) {
    point("camera target", aim.target);
    props.target = aim.target;
  }
  if (aim.focal_mm != null) props.focal_mm = range("focal_mm", aim.focal_mm, 10, 200);
  if (aim.aperture != null) props.aperture = range("aperture", aim.aperture, 1, 32);
  if (aim.projection !== undefined) props.projection = aim.projection;
  if (aim.ortho_height !== undefined) props.ortho_height = range("ortho_height", aim.ortho_height, 0.001, 200);
}

/** The range a keyed value may take, or `null` when the object has no such property. */
export function propertyRange(object: SceneObject, property: string, isPart = false): [number, number] | null {
  const camera = !isPart && !!object.camera;
  const light = !isPart && !!object.light;
  const material = !isPart && !!object.material;
  const shape = !isPart && object.geometry?.type === "shape";
  const svg = !!object.svg;
  const position: [number, number] = [-MAX_EXTENT, MAX_EXTENT];
  const rotation: [number, number] = [-1e6, 1e6];
  switch (property) {
    case "pos.x":
    case "pos.y":
    case "pos.z":
      return position;
    case "rot.x":
    case "rot.y":
    case "rot.z":
    case "rotation.z":
      return rotation;
    case "scale":
    case "scale.x":
    case "scale.y":
    case "scale.z":
      return [0.01, 20];
    case "opacity":
      return !camera && !light ? [0, 1] : null;
    case "trim_start":
    case "trim_end":
      return shape || svg ? [0, 1] : null;
    case "morph":
      return shape || svg ? [0, 100] : null;
    case "bend":
      return svg ? [-720, 720] : null;
    case "cam.pos.x":
    case "cam.pos.y":
    case "cam.pos.z":
    case "cam.target.x":
    case "cam.target.y":
    case "cam.target.z":
      return camera ? position : null;
    case "cam.focal_mm":
      return camera ? [10, 200] : null;
    case "cam.aperture":
      return camera ? [1, 32] : null;
    case "cam.ortho_height":
      return camera ? [0.001, 200] : null;
    case "dolly":
      return camera ? [-1, 4] : null;
    case "light.intensity":
    case "intensity":
      return light ? [0, 10] : null;
    case "light.kelvin":
      return light ? [1000, 12000] : null;
    case "material.roughness":
    case "material.metallic":
    case "material.opacity":
    case "material.clearcoat":
    case "material.transmission":
      return material ? [0, 1] : null;
    case "material.emissive_intensity":
      return material ? [0, 100] : null;
    default:
      return null;
  }
}

function setKeyframe(doc: SceneDocument, command: Extract<SceneCommand, { type: "SetKeyframe" }>): Applied {
  const { object_id: objectId, property, track_id: trackId } = command;
  const hash = objectId.indexOf("#");
  const baseId = hash >= 0 ? objectId.slice(0, hash) : objectId;
  const part = hash >= 0 ? objectId.slice(hash + 1) : undefined;
  const object = findObject(doc, baseId);
  if (!object) throw unknownObject(baseId);
  if (part !== undefined) {
    if (!object.svg) throw invalid(`\`${objectId}\` targets a part, but \`${object.name}\` is not an SVG object`);
    if (!validPartId(part)) throw invalid(`\`${part}\` is not a valid SVG part id`);
  }
  const limits = propertyRange(object, property, part !== undefined);
  if (!limits) throw invalid(`\`${objectId}\` has no property \`${property}\``);
  range(property, command.value, limits[0], limits[1]);
  range("frame", command.frame, 0, MAX_FRAMES);
  const labelOwner = part !== undefined ? `${object.name}#${part}` : object.name;
  const tracks = doc.timeline.tracks;
  const index = tracks.findIndex((t) =>
    trackId !== undefined ? t.id === trackId : t.object === objectId && t.property === property,
  );
  const found = index >= 0 ? tracks[index] : undefined;
  const id = found?.id ?? trackId ?? `${objectId}:${property}`;
  if (found && (found.object !== objectId || found.property !== property)) {
    throw invalid(`track \`${id}\` animates something else`);
  }
  if (!found) {
    // eslint-disable-next-line no-control-regex
    if (!id || id.length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(id)) {
      throw invalid("a track id is 1 to 128 characters");
    }
    if (tracks.length >= MAX_TRACKS) throw invalid(`a timeline holds at most ${MAX_TRACKS} tracks`);
  }
  const previous = found ? structuredClone(found) : null;
  const at = found ? index : tracks.length;
  if (!found) tracks.push({ id, object: objectId, property, label: `${labelOwner}.${property}`, keys: [] });
  const keys = tracks[at].keys;
  const key: Keyframe = { frame: command.frame, value: command.value };
  if (command.easing) key.easing = command.easing;
  const existing = keys.findIndex((k) => Math.abs(k.frame - key.frame) < 1e-3);
  if (existing >= 0) {
    const easing = key.easing ?? keys[existing].easing;
    keys[existing] = easing ? { ...key, easing } : key;
  } else {
    if (keys.length >= MAX_KEYS) throw invalid(`a track holds at most ${MAX_KEYS} keys`);
    const insert = keys.findIndex((k) => k.frame > key.frame);
    keys.splice(insert < 0 ? keys.length : insert, 0, key);
  }
  return {
    label: `Key ${labelOwner} ${property} at frame ${fmt.num(command.frame)}`,
    inverse: { type: "RestoreTrack", track_id: id, index: at, previous },
  };
}

function deleteKeyframe(doc: SceneDocument, trackId: string, frame: number): Applied {
  const tracks = doc.timeline.tracks;
  const index = tracks.findIndex((t) => t.id === trackId);
  if (index < 0) throw invalid(`unknown track \`${trackId}\``);
  const previous: Track = structuredClone(tracks[index]);
  const key = tracks[index].keys.findIndex((k) => Math.abs(k.frame - frame) < 1e-3);
  if (key < 0) throw invalid(`track \`${trackId}\` has no key at frame ${fmt.num(frame)}`);
  tracks[index].keys.splice(key, 1);
  if (!tracks[index].keys.length) tracks.splice(index, 1);
  return {
    label: `Delete ${previous.label} key at frame ${fmt.num(frame)}`,
    inverse: { type: "RestoreTrack", track_id: trackId, index, previous },
  };
}

const BODY_TYPES = ["static", "kinematic", "dynamic"];
const COLLIDER_SHAPES = ["box", "sphere", "capsule", "plane"];

function checkComponents(c: Components): void {
  const positive = (v: number | undefined, name: string, max: number) => {
    if (v !== undefined && !(Number.isFinite(v) && v >= 0 && v <= max)) throw invalid(`${name} is 0 to ${max}`);
  };
  if (c.rigid_body) {
    if (!BODY_TYPES.includes(c.rigid_body.type)) throw invalid(`rigid body type is ${BODY_TYPES.join(", ")}`);
    positive(c.rigid_body.mass, "mass", 100000);
    positive(c.rigid_body.friction, "friction", 4);
    positive(c.rigid_body.restitution, "restitution", 1);
  }
  if (c.collider) {
    if (!COLLIDER_SHAPES.includes(c.collider.shape)) throw invalid(`collider shape is ${COLLIDER_SHAPES.join(", ")}`);
    for (const v of c.collider.size ?? []) positive(v, "collider size", 10000);
  }
  if (c.controller) {
    if (!c.controller.type) throw invalid("a controller needs a type");
    for (const [key, v] of Object.entries(c.controller.params ?? {})) if (!Number.isFinite(v)) throw invalid(`${key} must be a number`);
  }
  if (c.script && !c.script.file) throw invalid("a script component needs a file");
  if (c.level && !Number.isInteger(c.level.order)) throw invalid("level order is a whole number");
}

export function applyScene(doc: SceneDocument, command: SceneCommand): Applied {
  switch (command.type) {
    case "AddObject": {
      freeObject(doc, command.id);
      const shape = command.geometry ? normalizeGeometry(command.geometry) : undefined;
      if (shape) checkGeometry(shape);
      if (command.svg) checkSvg(command.svg);
      if (command.text) checkText(command.text);
      if (command.clip) checkClip(command.clip);
      if (command.layer !== undefined) checkLayer(command.layer);
      if (command.opacity !== undefined) unit("opacity", command.opacity);
      const checkedColor = command.color !== undefined ? color("color", command.color) : undefined;
      if (command.with) checkWithOverrides(command.with, command.svg);
      const object = blank(command.id, command.label, kindForFull(shape, command.svg, command.text));
      if (command.parent != null) {
        if (!findObject(doc, command.parent)) throw unknownObject(command.parent);
        object.parent = command.parent;
      } else object.parent = defaultParent(doc);
      if (command.transform) {
        const { position, rotation, scale } = command.transform;
        checkTransform(position, rotation, scale);
        object.transform = {
          position: position ?? object.transform.position,
          rotation: rotation ?? object.transform.rotation,
          scale: scale ?? object.transform.scale,
        };
      }
      if (command.material_id != null) {
        if (!findMaterial(doc, command.material_id)) throw unknownMaterial(command.material_id);
        object.material = command.material_id;
      }
      if (shape) object.geometry = shape;
      if (command.svg) object.svg = structuredClone(command.svg);
      if (command.text) object.text = structuredClone(command.text);
      if (command.layer !== undefined) object.layer = command.layer;
      if (command.clip) object.clip = structuredClone(command.clip);
      if (command.opacity !== undefined) object.opacity = command.opacity;
      if (checkedColor !== undefined) object.color = checkedColor;
      if (command.with) object.with = structuredClone(command.with);
      object.visible = command.visible ?? true;
      object.locked = command.locked ?? false;
      doc.objects.push(object);
      return { label: `Add ${object.name}`, inverse: { type: "UndoAdd", id: command.id } };
    }
    case "DeleteObject":
      return remove(doc, command.id, false);
    case "UndoAdd":
      if (!findObject(doc, command.id)) return { label: `Remove ${command.id}`, inverse: command };
      return remove(doc, command.id, true);
    case "RestoreObjects": {
      const names: string[] = [];
      for (const { index, object } of command.objects) {
        checkObject(object);
        freeObject(doc, object.id);
        doc.objects.splice(Math.min(index, doc.objects.length), 0, structuredClone(object));
        names.push(object.name);
      }
      for (const { index, track } of command.tracks) {
        doc.timeline.tracks.splice(Math.min(index, doc.timeline.tracks.length), 0, structuredClone(track));
      }
      if (command.active_camera === null) delete doc.active_camera;
      else doc.active_camera = command.active_camera;
      const root = command.objects.find((o) => !command.objects.some((p) => p.object.id === o.object.parent));
      if (!root) throw invalid("nothing to restore");
      return { label: `Restore ${names.join(", ")}`, inverse: { type: "UndoAdd", id: root.object.id } };
    }
    case "SetGeometry": {
      const shape = command.geometry ? normalizeGeometry(command.geometry) : null;
      if (shape) checkGeometry(shape);
      const target = editable(doc, command.id);
      if (target.light || target.camera || target.kind === "root") {
        throw invalid(`\`${target.name}\` cannot have geometry`);
      }
      const previous = target.geometry ?? null;
      if (shape) {
        target.geometry = shape;
        target.kind = kindFor(shape);
      } else delete target.geometry;
      return { label: `Set ${target.name} geometry`, inverse: { type: "SetGeometry", id: command.id, geometry: previous } };
    }
    case "SetComponents": {
      const target = editable(doc, command.id);
      if (command.components) checkComponents(command.components);
      const previous = target.components ?? null;
      if (command.components && Object.keys(command.components).length) target.components = structuredClone(command.components);
      else delete target.components;
      return { label: `Set ${target.name} components`, inverse: { type: "SetComponents", id: command.id, components: previous } };
    }
    case "SetSvg": {
      if (command.svg) checkSvg(command.svg);
      const active = doc.active_camera ?? null;
      const target = editable(doc, command.id);
      if (target.light || target.camera || target.kind === "root") {
        throw invalid(`\`${target.name}\` cannot hold an SVG`);
      }
      const previous = structuredClone(target);
      if (command.svg) {
        target.svg = structuredClone(command.svg);
        target.kind = "svg";
      } else delete target.svg;
      return {
        label: `Set ${target.name} SVG`,
        inverse: { type: "RestoreObject", object: previous, active_camera: active },
      };
    }
    case "SetText": {
      if (command.text) checkText(command.text);
      const active = doc.active_camera ?? null;
      const target = editable(doc, command.id);
      if (target.light || target.camera || target.kind === "root") {
        throw invalid(`\`${target.name}\` cannot hold text`);
      }
      const previous = structuredClone(target);
      if (command.text) {
        target.text = structuredClone(command.text);
        target.kind = "text";
      } else delete target.text;
      return {
        label: `Set ${target.name} text`,
        inverse: { type: "RestoreObject", object: previous, active_camera: active },
      };
    }
    case "SetNode2d": {
      if (command.layer !== undefined) checkLayer(command.layer);
      if (command.clip) checkClip(command.clip);
      if (command.opacity !== undefined) unit("opacity", command.opacity);
      const checkedColor =
        command.color === undefined ? undefined : command.color === "" ? null : color("color", command.color);
      const active = doc.active_camera ?? null;
      const target = editable(doc, command.id);
      const previous = structuredClone(target);
      if (command.layer !== undefined) target.layer = command.layer;
      if (command.clear_clip) delete target.clip;
      else if (command.clip) target.clip = structuredClone(command.clip);
      if (command.opacity !== undefined) target.opacity = command.opacity;
      if (checkedColor !== undefined) {
        if (checkedColor === null) delete target.color;
        else target.color = checkedColor;
      }
      if (command.with !== undefined) {
        checkWithOverrides(command.with, target.svg);
        if (Object.keys(command.with).length) target.with = structuredClone(command.with);
        else delete target.with;
      }
      return {
        label: `Update ${target.name} 2D properties`,
        inverse: { type: "RestoreObject", object: previous, active_camera: active },
      };
    }
    case "SetShots": {
      checkShots(command.shots);
      const previous = doc.shots ? structuredClone(doc.shots) : [];
      if (command.shots.length) doc.shots = structuredClone(command.shots);
      else delete doc.shots;
      return {
        label: `Set ${command.shots.length} shot${command.shots.length === 1 ? "" : "s"}`,
        inverse: { type: "SetShots", shots: previous },
      };
    }
    case "AddMaterial": {
      validId(command.id);
      if (findMaterial(doc, command.id)) throw invalid(`a material \`${command.id}\` already exists`);
      if (doc.materials.length >= MAX_MATERIALS) throw invalid(`a scene holds at most ${MAX_MATERIALS} materials`);
      const material = newMaterial(command.id, command.label);
      setFields(material, command);
      doc.materials.push(material);
      return { label: `Add material ${material.name}`, inverse: { type: "UndoAddMaterial", id: command.id } };
    }
    case "UpdateMaterial": {
      checkLockedMaterial(doc, command.id);
      const index = doc.materials.findIndex((m) => m.id === command.id);
      if (index < 0) throw unknownMaterial(command.id);
      const material = doc.materials[index];
      const previous = structuredClone(material);
      if (command.label !== undefined) {
        validLabel(command.label);
        material.name = command.label;
      }
      setFields(material, command);
      return {
        label: `Update material ${material.name}`,
        inverse: { type: "RestoreMaterial", material: previous, index },
      };
    }
    case "DeleteMaterial":
    case "UndoAddMaterial": {
      const index = doc.materials.findIndex((m) => m.id === command.id);
      if (command.type === "UndoAddMaterial" && index < 0) {
        return { label: `Remove material ${command.id}`, inverse: command };
      }
      const user = doc.objects.find((o) => o.material === command.id);
      if (user) throw invalid(`\`${user.name}\` still uses \`${command.id}\``);
      if (index < 0) throw unknownMaterial(command.id);
      const [material] = doc.materials.splice(index, 1);
      return { label: `Delete material ${material.name}`, inverse: { type: "RestoreMaterial", material, index } };
    }
    case "RestoreMaterial": {
      validId(command.material.id);
      const at = doc.materials.findIndex((m) => m.id === command.material.id);
      let inverse: SceneCommand;
      if (at >= 0) {
        inverse = { type: "RestoreMaterial", material: doc.materials[at], index: command.index };
        doc.materials[at] = structuredClone(command.material);
      } else {
        doc.materials.splice(Math.min(command.index, doc.materials.length), 0, structuredClone(command.material));
        inverse = { type: "UndoAddMaterial", id: command.material.id };
      }
      return { label: `Restore material ${command.material.name}`, inverse };
    }
    case "AssignMaterial": {
      let name: string | null = null;
      if (command.material_id != null) {
        const material = findMaterial(doc, command.material_id);
        if (!material) throw unknownMaterial(command.material_id);
        name = material.name;
      }
      const target = editable(doc, command.object_id);
      if (target.light || target.camera) throw invalid(`\`${target.name}\` takes no material`);
      const previous = target.material ?? null;
      if (command.material_id != null) target.material = command.material_id;
      else delete target.material;
      return {
        label: name === null ? `Clear the material of ${target.name}` : `Assign ${name} to ${target.name}`,
        inverse: { type: "AssignMaterial", object_id: command.object_id, material_id: previous },
      };
    }
    case "AddLight": {
      freeObject(doc, command.id);
      point("light position", command.position);
      if (command.target) point("light target", command.target);
      const object = blank(command.id, command.label, "light");
      object.parent = defaultParent(doc);
      object.transform.position = command.position;
      object.light = {
        intensity: range("intensity", command.intensity ?? 1, 0, 10),
        kelvin: range("kelvin", command.kelvin ?? 5500, 1000, 12000),
        kind: command.kind ?? "area",
        target: command.target ?? [0, 0, 0],
      };
      if (command.color != null) object.light.color = color("color", command.color);
      if (command.angle != null) object.light.angle = range("angle", command.angle, 1, 89);
      doc.objects.push(object);
      return { label: `Add light ${object.name}`, inverse: { type: "UndoAdd", id: command.id } };
    }
    case "RemoveLight": {
      const target = findObject(doc, command.id);
      if (!target) throw unknownObject(command.id);
      if (!target.light) throw invalid(`\`${command.id}\` is not a light`);
      return remove(doc, command.id, false);
    }
    case "AddCamera": {
      freeObject(doc, command.id);
      const object = blank(command.id, command.label, "camera");
      object.parent = defaultParent(doc);
      object.camera = { focal_mm: 50, aperture: 4, iso: 100, target: [0, 0, 0] };
      applyAim(object, command);
      doc.objects.push(object);
      return { label: `Add camera ${object.name}`, inverse: { type: "UndoAdd", id: command.id } };
    }
    case "SetActiveCamera": {
      const previousActive = doc.active_camera ?? null;
      const camera = editable(doc, command.id);
      const previous = structuredClone(camera);
      if (!camera.camera) throw invalid(`\`${command.id}\` is not a camera`);
      if (command.label !== undefined) {
        validLabel(command.label);
        camera.name = command.label;
      }
      applyAim(camera, command);
      doc.active_camera = command.id;
      return {
        label: `Look through ${camera.name}`,
        inverse: { type: "RestoreObject", object: previous, active_camera: previousActive },
      };
    }
    case "RestoreObject": {
      checkObject(command.object);
      const previousActive = doc.active_camera ?? null;
      if (command.active_camera === null) delete doc.active_camera;
      else doc.active_camera = command.active_camera;
      const at = doc.objects.findIndex((o) => o.id === command.object.id);
      if (at < 0) throw unknownObject(command.object.id);
      const previous = doc.objects[at];
      doc.objects[at] = structuredClone(command.object);
      return {
        label: `Restore ${command.object.name}`,
        inverse: { type: "RestoreObject", object: previous, active_camera: previousActive },
      };
    }
    case "SetLight": {
      if (command.target) point("light target", command.target);
      const active = doc.active_camera ?? null;
      const object = editable(doc, command.id);
      const previous = structuredClone(object);
      const props = object.light;
      if (!props) throw invalid(`\`${command.id}\` is not a light`);
      if (command.kind) props.kind = command.kind;
      if (command.target) props.target = command.target;
      if (command.color != null) {
        if (command.color === "") delete props.color;
        else props.color = color("color", command.color);
      }
      if (command.angle != null) props.angle = range("angle", command.angle, 1, 89);
      return { label: `Set ${object.name}`, inverse: { type: "RestoreObject", object: previous, active_camera: active } };
    }
    case "SetEnvironment": {
      const previous = doc.environment ? structuredClone(doc.environment) : null;
      const next = previous ? structuredClone(previous) : { intensity: 1, rotation: 0 };
      const env: NonNullable<SceneDocument["environment"]> = next;
      if (command.sky_asset != null) {
        if (command.sky_asset === "") delete env.sky_asset;
        else {
          assetPath(command.sky_asset);
          env.sky_asset = command.sky_asset;
        }
      }
      if (command.intensity != null) env.intensity = range("environment intensity", command.intensity, 0, 8);
      if (command.rotation != null) env.rotation = range("environment rotation", command.rotation, -3600, 3600);
      if (command.cyclorama_color != null) env.cyclorama_color = color("cyclorama_color", command.cyclorama_color);
      doc.environment = env;
      return { label: "Set environment", inverse: { type: "RestoreEnvironment", environment: previous } };
    }
    case "RestoreEnvironment": {
      const previous = doc.environment ?? null;
      if (command.environment) doc.environment = structuredClone(command.environment);
      else delete doc.environment;
      return { label: "Restore environment", inverse: { type: "RestoreEnvironment", environment: previous } };
    }
    case "SetTimeline": {
      const t = doc.timeline;
      const inverse: SceneCommand = {
        type: "RestoreTimeline",
        fps: t.fps,
        frames: t.frames,
        loop: t.loop ?? null,
        markers: t.markers,
      };
      if (command.fps != null) t.fps = range("fps", command.fps, 1, 120);
      if (command.frames != null) t.frames = range("frames", command.frames, 1, MAX_FRAMES);
      if (command.loop != null) t.loop = command.loop;
      if (command.markers != null) {
        if (command.markers.length > 64) throw invalid("at most 64 markers");
        command.markers.forEach((m) => range("marker", m, 0, MAX_FRAMES));
        t.markers = [...command.markers];
      }
      return { label: `Set timeline to ${t.frames} frames at ${t.fps} fps`, inverse };
    }
    case "RestoreTimeline": {
      const t = doc.timeline;
      const inverse: SceneCommand = {
        type: "RestoreTimeline",
        fps: t.fps,
        frames: t.frames,
        loop: t.loop ?? null,
        markers: t.markers,
      };
      t.fps = command.fps;
      t.frames = command.frames;
      if (command.loop === null) delete t.loop;
      else t.loop = command.loop;
      t.markers = [...command.markers];
      return { label: "Restore timeline", inverse };
    }
    case "SetKeyframe":
      return setKeyframe(doc, command);
    case "DeleteKeyframe":
      return deleteKeyframe(doc, command.track_id, command.frame);
    case "RestoreTrack": {
      const tracks = doc.timeline.tracks;
      const current = tracks.findIndex((t) => t.id === command.track_id);
      const replaced = current >= 0 ? tracks.splice(current, 1)[0] : null;
      const at = current >= 0 ? current : command.index;
      if (command.previous) tracks.splice(Math.min(at, tracks.length), 0, structuredClone(command.previous));
      return {
        label: "Restore keyframes",
        inverse: { type: "RestoreTrack", track_id: command.track_id, index: at, previous: replaced },
      };
    }
  }
}
