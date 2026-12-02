import { test } from "node:test";
import assert from "node:assert/strict";
import { html, htmlIds, key, parts, track } from "../src/index.ts";

const card = `<div id="card" style="display:flex;padding:24px;background:#0f172a"><button id="cta" data-depth="0.14">Launch</button><span id='badge'>LIVE</span></div>`;

test("html() builds an html node and parts() targets ids", () => {
  const node = html(card, {
    width: 4.5,
    viewport: [800, 0],
    depth: 0.08,
    layer_step: 0.03,
    with: { cta: { interactive: true } },
    parent: "stage",
  });
  assert.deepEqual(node, {
    parent: "stage",
    html: { src: card, width: 4.5, viewport: [800, 0], depth: 0.08, layer_step: 0.03 },
    with: { cta: { interactive: true } },
  });
  assert.deepEqual(html(card), { html: { src: card } });
  assert.deepEqual(htmlIds(card), ["card", "cta", "badge"]);
  const p = parts("ui", node);
  assert.equal(p("cta"), "ui#cta");
  assert.equal(p("badge"), "ui#badge");
  assert.deepEqual(track(p("cta"), "position", [key(0, [0, 0, 0]), key(1, [0, 0, 0.2])]).target, "ui#cta");
});
