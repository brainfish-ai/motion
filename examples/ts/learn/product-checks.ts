/**
 * Learn: the brief for product-scene.ts, written as checks an agent runs
 * after every edit (no GPU, no render):
 *
 *   npx tsx examples/ts/learn/product-checks.ts > checks.json
 *   motion-sdk verify product.json checks.json
 */
import { checks, expect } from "@motion-sdk/scene";

const brief = checks([
  expect("bud_l").movesUp({ during: [1.1, 2.2] }),
  expect("bud_r").movesUp({ during: [1.25, 2.35] }),
  expect("bud_l").staysInFrame(),
  expect("title").appearsBefore("sub"),
  expect("title").fadesIn({ during: [1.6, 2.4] }),
]);

if (import.meta.main) console.log(JSON.stringify(brief));

export default brief;
