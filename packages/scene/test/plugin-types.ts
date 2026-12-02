// Type-level tests for @motion-sdk/scene/plugin (compiled, never run).
import { expect } from "../src/index.ts";
import { definePlugin, registerPlugins } from "../src/plugin.ts";

const p = definePlugin({
  name: "typed",
  version: "0.1.0",
  description: "Typed helpers",
  helpers: { double: (n: number) => n * 2 },
  checks: { inFrame: (node: string) => expect(node).staysInFrame() },
});
const motion = registerPlugins(p);
export const four: number = motion.helpers.typed.double(2);
// @ts-expect-error helpers keep their parameter types.
motion.helpers.typed.double("2");
// @ts-expect-error no such helper.
motion.helpers.typed.triple(2);
// @ts-expect-error no such plugin.
export const missing = motion.helpers.untyped;
export const same: "typed" = motion.get("typed").name;
// @ts-expect-error get() only takes registered names.
motion.get("nope");

// @ts-expect-error names are lowercase letters, digits and dashes.
definePlugin({ name: "Bad Name", version: "0.1.0", description: "x" });
// @ts-expect-error skills are named motion-sdk-*.
definePlugin({ name: "ok", version: "0.1.0", description: "x", skills: [{ name: "ok", path: "skills/ok/SKILL.md", description: "x" }] });
// @ts-expect-error the executable is motion-sdk-<something>.
definePlugin({ name: "ok", version: "0.1.0", description: "x", cli: { bin: "ok", commands: [] } });
// @ts-expect-error checks return verify checks.
definePlugin({ name: "ok", version: "0.1.0", description: "x", checks: { bad: () => 42 } });
