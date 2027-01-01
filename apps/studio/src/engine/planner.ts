// Deterministic prompt-to-command rules, used when no model is configured. It only knows the
// edits listed here and says so when a prompt asks for anything else.

import { fixedOnSample } from "./apply";
import type { Command, SceneDocument, SceneObject, Vec3 } from "./types";

export interface Plan {
  commands: Command[];
  title: string | null;
  reply: string;
}

/** Prompts the rules can act on in this scene, quoted for a sentence. */
export function examples(doc: SceneDocument): string {
  const knurled = doc.objects.find((o) => o.modifiers?.some((m) => m.kind === "radial_knurl"));
  const editable = doc.materials.filter((m) => !doc.objects.some((o) => o.locked && o.material === m.id));
  const material = editable.find((m) => m.id === knurled?.material) ?? editable[0];
  const prompts = [
    material && `${material.name.toLowerCase().split(" ").at(-1)} roughness 0.4`,
    knurled && "knurl pitch 1.2 mm",
    doc.objects.some((o) => o.id === "softbox_key") && "move the softbox left",
    "AO 0.6",
    "exposure 0.3",
  ]
    .filter((p): p is string => !!p)
    .slice(0, 4)
    .map((p) => `“${p}”`);
  return `${prompts.slice(0, -1).join(", ")} or ${prompts.at(-1)}`;
}

const round = (v: number, places = 2) => Math.round(v * 10 ** places) / 10 ** places;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const NUMBER = String.raw`([+-]?\d*\.?\d+)`;

function numberAfter(text: string, keyword: string): number | null {
  const after = new RegExp(`(?:${keyword})[^0-9+\\-.]{0,16}${NUMBER}`).exec(text);
  if (after) return Number(after[1]);
  const before = new RegExp(`${NUMBER}\\s*(?:mm|k)?\\s*(?:${keyword})`).exec(text);
  return before ? Number(before[1]) : null;
}

const has = (text: string, pattern: RegExp) => pattern.test(text);

interface Step {
  command: Command;
  title: string;
  sentence: string;
}

function materialSteps(text: string, doc: SceneDocument, selected: SceneObject | undefined): Step[] {
  const named = doc.materials.find((m) =>
    m.name
      .toLowerCase()
      .split(" ")
      .some((word) => word.length > 3 && !["brushed", "matte", "honed"].includes(word) && text.includes(word)),
  );
  const material = named ?? doc.materials.find((m) => m.id === selected?.material);
  if (!material) return [];
  const steps: Step[] = [];
  const set = (param: "roughness" | "metallic" | "anisotropy" | "bump", value: number) => {
    const next = round(clamp(value, 0, 1));
    steps.push({
      command: { type: "SetMaterialParam", material: material.id, param, value: next },
      title: `${material.name} ${param}`,
      sentence: `set ${material.name} ${param} to \`${next}\``,
    });
  };
  for (const param of ["roughness", "metallic", "anisotropy", "bump"] as const) {
    const value = numberAfter(text, param === "metallic" ? "metallic|metalness" : param);
    if (value !== null && value >= 0 && value <= 1) set(param, value);
  }
  if (steps.length === 0) {
    if (has(text, /\brougher\b|\bmore matte\b|\bsatin\b/)) set("roughness", material.roughness + 0.14);
    else if (has(text, /\bsmoother\b|\bglossier\b|\bshinier\b|\bpolish(ed)?\b/)) set("roughness", material.roughness - 0.1);
    else if (has(text, /knurled brushed brass|brushed brass/) && material.id === "brass") set("roughness", 0.24);
  }
  if (has(text, /\bwarm(th|er)?\b/) && !has(text, /light|softbox|key|rim|kelvin/)) {
    const hex = material.id === "travertine" ? "#e0d2b8" : "#d3aa63";
    steps.push({
      command: { type: "SetMaterialParam", material: material.id, param: "base_color", value: hex },
      title: `${material.name} warmth`,
      sentence: `warmed the ${material.name} base colour to \`${hex}\``,
    });
  }
  return steps;
}

function knurlSteps(text: string, doc: SceneDocument): Step[] {
  if (!has(text, /knurl|teeth|tooth/)) return [];
  const object = doc.objects.find((o) => o.modifiers?.some((m) => m.kind === "radial_knurl"));
  const knurl = object?.modifiers?.find((m) => m.kind === "radial_knurl");
  if (!object || !knurl) return [];
  const base = { object: object.id, modifier: knurl.id };

  if (has(text, /\b(remove|disable|turn off|without)\b/)) {
    return [
      {
        command: { type: "SetModifierEnabled", ...base, enabled: false },
        title: "Knurl off",
        sentence: `disabled the radial knurl on \`${object.name}\``,
      },
    ];
  }

  let pitch = numberAfter(text, "pitch");
  if (pitch === null && has(text, /\bfiner\b|\btighter\b/)) pitch = round(knurl.params.pitch_mm * 0.75);
  if (pitch === null && has(text, /\bcoarser\b|\bchunkier\b|\bwider\b/)) pitch = round(knurl.params.pitch_mm * 1.3);
  let teeth = numberAfter(text, "teeth|tooth count");
  if (pitch === null && teeth === null && has(text, /\bmore teeth\b/)) teeth = knurl.params.teeth + 12;
  if (pitch === null && teeth === null && has(text, /\bfewer teeth\b/)) teeth = knurl.params.teeth - 12;

  const steps: Step[] = [];
  if (!knurl.enabled) {
    steps.push({
      command: { type: "SetModifierEnabled", ...base, enabled: true },
      title: "Knurl on",
      sentence: `enabled the radial knurl on \`${object.name}\``,
    });
  }
  const size = object.size_mm;
  const nextPitch = pitch === null ? knurl.params.pitch_mm : clamp(pitch, 0.1, 3);
  let nextTeeth = teeth === null ? knurl.params.teeth : clamp(Math.round(teeth), 3, 200);
  let fitted = false;
  if (size && nextPitch * nextTeeth > Math.PI * size.diameter) {
    nextTeeth = Math.floor((Math.PI * size.diameter) / nextPitch);
    fitted = true;
  }
  if (nextTeeth !== knurl.params.teeth) {
    steps.push({
      command: { type: "SetModifierParam", ...base, param: "teeth", value: nextTeeth },
      title: "Knurl teeth",
      sentence: fitted
        ? `reduced the tooth count to \`${nextTeeth}\` so the teeth still fit \`${object.name}\``
        : `set the tooth count to \`${nextTeeth}\``,
    });
  }
  if (nextPitch !== knurl.params.pitch_mm) {
    steps.push({
      command: { type: "SetModifierParam", ...base, param: "pitch_mm", value: nextPitch },
      title: "Knurl pitch",
      sentence: `set the knurl pitch to \`${nextPitch}mm\``,
    });
  }
  return steps;
}

function lightSteps(text: string, doc: SceneDocument): Step[] {
  const rim = has(text, /rim (fill|light)/);
  if (!rim && !has(text, /softbox|key light|\bkey\b/)) return [];
  const light = doc.objects.find((o) => o.id === (rim ? "rim_fill" : "softbox_key"));
  if (!light?.light) return [];
  const steps: Step[] = [];
  const [x, y, z] = light.transform.position;
  let next: Vec3 = [x, y, z];
  const directions: [RegExp, Vec3, string][] = [
    [/\bleft\b/, [-0.5, 0, 0], "left"],
    [/\bright\b(?! side of the)/, [0.5, 0, 0], "right"],
    [/\b(up|higher|raise)\b/, [0, 0.3, 0], "up"],
    [/\b(down|lower)\b/, [0, -0.3, 0], "down"],
    [/\b(forward|front)\b/, [0, 0, 0.4], "forward"],
    [/\b(back|behind)\b/, [0, 0, -0.4], "back"],
  ];
  const moved: string[] = [];
  if (has(text, /\b(move|pull|push|shift|slide|nudge|raise|lower)\b/)) {
    for (const [pattern, delta, word] of directions) {
      if (pattern.test(text)) {
        next = [
          round(clamp(next[0] + delta[0], -5, 5)),
          round(clamp(next[1] + delta[1], 0.4, 5)),
          round(clamp(next[2] + delta[2], -5, 5)),
        ];
        moved.push(word);
      }
    }
  }
  if (moved.length) {
    steps.push({
      command: { type: "MoveLight", light: light.id, position: next },
      title: rim ? "Rim light" : "Key light",
      sentence: `moved \`${light.name}\` ${moved.join(" and ")}`,
    });
  }
  let kelvin: number | null = null;
  const explicit = /(\d{4,5})\s*k\b/.exec(text);
  if (explicit) kelvin = Number(explicit[1]);
  else if (has(text, /\bwarm(er|th)?\b/)) kelvin = light.light.kelvin - 600;
  else if (has(text, /\bcool(er)?\b(?! fill)/) && !has(text, /cool fill/)) kelvin = light.light.kelvin + 600;
  if (kelvin !== null) {
    const value = clamp(kelvin, 1000, 12000);
    steps.push({
      command: { type: "SetLightParam", light: light.id, param: "kelvin", value },
      title: "Light colour",
      sentence: `set \`${light.name}\` to \`${value}K\``,
    });
  }
  let intensity = numberAfter(text, "intensity");
  if (intensity === null && has(text, /\bbrighter\b|\bstronger\b/)) intensity = light.light.intensity + 0.25;
  if (intensity === null && has(text, /\bdimmer\b(?! dial)|\bsofter\b|\bweaker\b/)) intensity = light.light.intensity - 0.25;
  if (intensity !== null) {
    const value = round(clamp(intensity, 0, 10));
    steps.push({
      command: { type: "SetLightParam", light: light.id, param: "intensity", value },
      title: "Light intensity",
      sentence: `set \`${light.name}\` intensity to \`${value}\``,
    });
  }
  return steps;
}

function postSteps(text: string, doc: SceneDocument): Step[] {
  const steps: Step[] = [];
  if (has(text, /\bao\b|occlusion|contact shadow/)) {
    let value = numberAfter(text, "ao|occlusion|strength");
    const now = doc.post.ao ?? 0;
    if (has(text, /\b(disable|turn off|remove|no)\b/)) {
      steps.push({
        command: { type: "SetPostParam", param: "ao_enabled", value: false },
        title: "Contact AO off",
        sentence: "turned contact AO off",
      });
    } else {
      if (value === null) value = has(text, /\b(less|reduce|weaker|lighter|softer)\b/) ? now - 0.15 : now + 0.15;
      const next = round(clamp(value, 0, 1));
      if (!doc.post.ao_enabled) {
        steps.push({
          command: { type: "SetPostParam", param: "ao_enabled", value: true },
          title: "Contact AO on",
          sentence: "turned contact AO on",
        });
      }
      steps.push({
        command: { type: "SetPostParam", param: "ao", value: next },
        title: "Contact AO",
        sentence: `set contact AO to \`${next}\``,
      });
    }
  }
  let exposure = numberAfter(text, "exposure|ev");
  if (exposure === null && has(text, /\b(brighten|brighter scene|more exposure)\b/)) exposure = doc.post.exposure_ev + 0.3;
  if (exposure === null && has(text, /\b(darken|darker|moodier|less exposure)\b/)) exposure = doc.post.exposure_ev - 0.3;
  if (exposure !== null) {
    const next = round(clamp(exposure, -4, 4));
    steps.push({
      command: { type: "SetPostParam", param: "exposure_ev", value: next },
      title: "Exposure",
      sentence: `set exposure to \`${next} EV\``,
    });
  }
  return steps;
}

function sceneSteps(text: string, doc: SceneDocument): Step[] {
  const steps: Step[] = [];
  if (has(text, /\bdusk\b|\bsunset\b|\bgolden hour\b/)) {
    const key = doc.objects.find((o) => o.id === "softbox_key");
    if (key?.light) {
      steps.push({
        command: { type: "SetLightParam", light: key.id, param: "kelvin", value: 3400 },
        title: "Dusk lighting",
        sentence: "warmed the key light to `3400K`",
      });
    }
    steps.push({
      command: { type: "SetPostParam", param: "exposure_ev", value: -0.2 },
      title: "Dusk lighting",
      sentence: "set exposure to `-0.2 EV`",
    });
  }
  const camera = doc.objects.find((o) => o.camera);
  const focal = /(\d{2,3})\s*mm\s*(lens|focal|camera)|(?:focal length|lens)\s*(?:to\s*)?(\d{2,3})/.exec(text);
  if (camera && focal) {
    const value = clamp(Number(focal[1] ?? focal[3]), 10, 200);
    steps.push({
      command: { type: "SetCameraParam", camera: camera.id, param: "focal_mm", value },
      title: "Camera lens",
      sentence: `set the lens to \`${value}mm\``,
    });
  }
  const visibility = /\b(hide|show)\b/.exec(text);
  if (visibility) {
    const target = doc.objects.find((o) =>
      o.name
        .toLowerCase()
        .split("_")
        .some((word) => word.length > 2 && new RegExp(`\\b${word}\\b`).test(text)),
    );
    if (target) {
      steps.push({
        command: { type: "SetVisibility", object: target.id, visible: visibility[1] === "show" },
        title: `${visibility[1] === "show" ? "Show" : "Hide"} ${target.name}`,
        sentence: `${visibility[1] === "show" ? "showed" : "hid"} \`${target.name}\``,
      });
    }
  }
  return steps;
}

const TRANSFORM = /\b(move|rotate|scale|resize|shift|slide|nudge|tilt|spin|drag|reposition|enlarge|shrink|lift|raise|lower)\b/;
const NOT_A_TRANSFORM = /roughness|metal|anisotropy|bump|colou?r|light|softbox|rim|\bao\b|exposure|intensity|kelvin|knurl|pitch|teeth|camera|lens/;

/**
 * A request to transform a part that is fixed in the sample image becomes a no-op transform,
 * which the turn then refuses with the engine's message.
 */
function transformSteps(clause: string, doc: SceneDocument): Step[] {
  if (!TRANSFORM.test(clause) || NOT_A_TRANSFORM.test(clause)) return [];
  const part = doc.objects.find(
    (o) =>
      fixedOnSample(doc, o) &&
      o.kind !== "root" &&
      o.name
        .toLowerCase()
        .split("_")
        .some((word) => new RegExp(`\\b${word}\\b`).test(clause)),
  );
  if (!part) return [];
  return [
    {
      command: { type: "SetTransform", object: part.id, position: part.transform.position },
      title: `Move ${part.name}`,
      sentence: `left \`${part.name}\` where it is`,
    },
  ];
}

export function plan(prompt: string, doc: SceneDocument, selection: string | null): Plan {
  const selected = doc.objects.find((o) => o.id === selection);
  // Numbers keep their decimal point; sentence punctuation separates clauses.
  const clauses = prompt
    .toLowerCase()
    .split(/\band\b|\bthen\b|[,;]|\.(?!\d)/)
    .map((c) => c.trim())
    .filter(Boolean);
  const steps: Step[] = [];
  const whole = prompt.toLowerCase();
  steps.push(...sceneSteps(whole, doc));
  for (const clause of clauses) {
    steps.push(...transformSteps(clause, doc));
    steps.push(...knurlSteps(clause, doc));
    steps.push(...lightSteps(clause, doc));
    steps.push(...postSteps(clause, doc));
    if (!/softbox|key light|rim (fill|light)|occlusion|\bao\b|knurl pitch/.test(clause)) {
      steps.push(...materialSteps(clause, doc, selected));
    }
  }

  const seen = new Set<string>();
  const unique = steps.filter((s) => {
    const c = s.command as unknown as Record<string, unknown>;
    const key = `${c.type}:${c.material ?? c.object ?? c.light ?? c.camera ?? ""}:${c.param ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (unique.length === 0) {
    return {
      commands: [],
      title: null,
      reply: `No model is connected, and the built-in rules don't cover that request. Try ${examples(doc)}.`,
    };
  }
  const sentences = unique.map((s) => s.sentence);
  const joined =
    sentences.length === 1
      ? sentences[0]
      : `${sentences.slice(0, -1).join(", ")} and ${sentences.at(-1)}`;
  return {
    commands: unique.map((s) => s.command),
    title: [...new Set(unique.map((s) => s.title))].slice(0, 2).join(" + "),
    reply: `${joined[0].toUpperCase()}${joined.slice(1)}.`,
  };
}
