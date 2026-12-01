import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { bones, file, parts, svg, svgIds } from "../src/index.ts";

const face = `<svg viewBox="0 0 10 10"><circle id="head" r="4"/><g id="eyes"><circle id='pupil' r="1"/></g></svg>`;

test("svg() builds an svg node", () => {
  const node = svg(face, { width: 2, bones: { eyes: { pivot: [5, 5], parent: "head" } }, with: { pupil: { opacity: 0.5 } }, parent: "hero" });
  assert.deepEqual(node, {
    parent: "hero",
    svg: { src: face, width: 2, bones: { eyes: { pivot: [5, 5], parent: "head" } } },
    with: { pupil: { opacity: 0.5 } },
  });
  assert.deepEqual(svg(face), { svg: { src: face } });
  assert.deepEqual(svg(face, { morph: { head: ["pupil"] } }).svg.morph, { head: ["pupil"] });
  assert.deepEqual(svgIds(face), ["head", "eyes", "pupil"]);
  assert.equal(parts("face", node)("pupil"), "face#pupil");
  assert.deepEqual(bones(face, { pupil: { parent: "eyes" } }), { pupil: { parent: "eyes" } });
});

test("svg() reads files", () => {
  const path = fileURLToPath(new URL("../../../examples/svg/painter.svg", import.meta.url));
  const node = svg(file(path), { width: 8 });
  assert.match(node.svg.src, /id="beret"/);
  const rel = svg(file("../../../examples/svg/painter.svg", import.meta.url));
  assert.equal(rel.svg.src, node.svg.src);
});

test("svg() catches rig mistakes", () => {
  const bad = (opts: object, re: RegExp) => assert.throws(() => svg(face as string, opts), re);
  bad({ bones: { eyse: {} } }, /bone "eyse" is not an id in the SVG \(did you mean "eyes"\?\)/);
  bad({ bones: { eyes: { parent: "nose" } } }, /parent of bone "eyes", "nose"/);
  bad({ bones: { eyes: { pivot: [1, Number.NaN] } } }, /bad pivot/);
  bad({ bones: { eyes: { parent: "pupil" }, pupil: { parent: "eyes" } } }, /hangs from itself/);
  bad({ with: { mouth: {} } }, /`with` part "mouth"/);
  bad({ morph: { eyes: ["pupli"] } }, /morph target of "eyes", "pupli" .*did you mean "pupil"/);
});
