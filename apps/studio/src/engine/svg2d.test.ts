import { describe, expect, it } from "vitest";
import { diff } from "./diff";
import { Studio } from "./engine";
import { loadSeed } from "./seeds";
import type { SceneDocument } from "./types";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path id="arc" d="M10 80 Q50 10 90 80"/><path id="arc_flat" d="M10 50 Q50 50 90 50"/></svg>`;

function emptyStudio() {
  return new Studio(loadSeed("empty-studio")!);
}

describe("SVG & 2D engine parity", () => {
  it("applies orthographic camera, unlit procedural material, svg, text, shape, clip, node#part keys, and shots", () => {
    const studio = emptyStudio();
    const before: SceneDocument = structuredClone(studio.document);

    studio.dispatch({
      type: "SetActiveCamera",
      id: "camera_hero",
      position: [0, 0, 8],
      target: [0, 0, 0],
      projection: "orthographic",
      ortho_height: 5,
    });
    studio.dispatch({
      type: "SetCameraParam",
      camera: "camera_hero",
      param: "ortho_height",
      value: 6,
    });
    studio.dispatch({
      type: "AddMaterial",
      id: "backdrop_mat",
      label: "Backdrop",
    });
    studio.dispatch({
      type: "UpdateMaterial",
      id: "backdrop_mat",
      unlit: true,
      textures: { albedo: "paper(0.25)" },
    });
    studio.dispatch({
      type: "AddObject",
      id: "badge_svg",
      label: "Badge SVG",
      svg: {
        src: SVG,
        width: 2.5,
        anchor: [0.5, 0.5],
        morph: { arc: ["arc_flat"] },
        bones: { arc: { pivot: [50, 50], joints: [[50, 20], [50, 80]] } },
      },
      layer: 5,
      clip: { rect: [3, 2], radius: 0.15 },
      opacity: 0.9,
      color: "#d9a441",
      with: { arc: { visible: false } },
    });
    studio.dispatch({
      type: "AddObject",
      id: "headline",
      label: "Headline",
      text: {
        content: "Motion 2D",
        font: "space_grotesk",
        size: 0.7,
        align: "center",
        animate_in: { preset: "fade_up", start: 0, stagger: 0.04 },
      },
      layer: 10,
    });
    studio.dispatch({
      type: "AddObject",
      id: "rule_line",
      label: "Rule",
      geometry: { type: "shape", line: [[-2, -0.5], [2, -0.5]], stroke: 0.06, round: true, trim: [0, 0.2] },
      layer: 2,
    });
    studio.dispatch({ type: "SetKeyframe", object_id: "rule_line", property: "trim_end", frame: 24, value: 1 });
    studio.dispatch({ type: "SetKeyframe", object_id: "badge_svg#arc", property: "rot.z", frame: 18, value: 30 });
    studio.dispatch({
      type: "SetShots",
      shots: [
        { name: "Intro", duration: 2, transition: { wipe: { angle: 0, duration: 0.4 } }, motion_blur: { samples: 4, shutter: 0.5 } },
        { name: "Hold", duration: 1.5 },
      ],
    });

    const d = diff(before, studio.document);
    const keys = d.lines.flatMap((l) => l.fields.map((f) => f.key));
    expect(keys).toContain("camera.projection");
    expect(keys).toContain("camera.orthoHeight");
    expect(keys).toContain("shots");

    // Undo / redo for SetShots and SetNode2d clear_clip
    studio.dispatch({ type: "SetNode2d", id: "badge_svg", clear_clip: true, layer: 12 });
    expect(studio.document.objects.find((o) => o.id === "badge_svg")?.clip).toBeUndefined();
    studio.undo();
    expect(studio.document.objects.find((o) => o.id === "badge_svg")?.clip?.rect).toEqual([3, 2]);
  });

  it("rejects malformed SVG, invalid asset paths, and out-of-range layer with readable messages", () => {
    const studio = emptyStudio();
    expect(() =>
      studio.dispatch({
        type: "AddObject",
        id: "bad_svg",
        svg: { src: "<svg viewBox='0 0 10 10'><path d='M0 0'/>" },
      }),
    ).toThrow(/<\/svg>/);

    expect(() =>
      studio.dispatch({
        type: "AddObject",
        id: "bad_path",
        svg: { src: "not/valid.png" },
      }),
    ).toThrow(/svg|assets/i);

    expect(() => studio.dispatch({ type: "SetNode2d", id: "camera_hero", layer: 9999 })).toThrow(/layer|1000/i);
    expect(() => studio.dispatch({ type: "SetNode2d", id: "camera_hero", layer: 1.5 })).toThrow(/whole number/i);
    expect(() =>
      studio.dispatch({
        type: "AddObject",
        id: "broken_tag",
        svg: { src: "<svg><path d='M0 0'</svg>" },
      }),
    ).toThrow(/does not parse/i);
    expect(() =>
      studio.dispatch({
        type: "AddObject",
        id: "bad_with",
        svg: { src: SVG },
        with: { arc: 2 },
      }),
    ).toThrow(/node-override object/i);
    expect(() =>
      studio.dispatch({
        type: "AddMaterial",
        id: "bad_pat",
        textures: { albedo: "paper(#f4f1ea, 0.25)" },
      }),
    ).toThrow(/not a number/i);
    expect(() =>
      studio.dispatch({
        type: "AddMaterial",
        id: "bad_grad",
        textures: { albedo: "linear-gradient(banana)" },
      }),
    ).toThrow(/expected an angle/i);
    expect(() =>
      studio.dispatch({
        type: "SetShots",
        shots: [{ duration: 1, easing: "not_a_curve" }],
      }),
    ).toThrow(/easing/i);
    expect(() =>
      studio.dispatch({
        type: "SetShots",
        shots: [{ duration: 1, motion_blur: { samples: 1 } }],
      }),
    ).toThrow(/samples/i);
  });
});
