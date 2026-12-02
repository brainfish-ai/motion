// The plugin contract: definePlugin validation with fixes, registerPlugins
// merging and conflicts, and the AGENTS.md note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checks, expect } from "../src/index.ts";
import { definePlugin, PluginError, registerPlugins, type MotionPlugin } from "../src/plugin.ts";

const spin = definePlugin({
  name: "spin",
  version: "0.1.0",
  description: "Spins things",
  package: "@acme/motion-plugin-spin",
  skills: [{ name: "motion-sdk-spin", path: "skills/motion-sdk-spin/SKILL.md", description: "Load to spin a prop" }],
  helpers: { turns: (n: number) => n * 360 },
  cli: { bin: "motion-sdk-spin", commands: [{ name: "go", usage: "motion-sdk spin go scene.json", description: "Spin it" }] },
  checks: { inFrame: (node: string) => expect(node).staysInFrame() },
});

test("definePlugin keeps helpers and checks callable and freezes the plugin", () => {
  assert.equal(spin.helpers?.turns(2), 720);
  assert.deepEqual(spin.checks?.inFrame("cube"), { stays_in_frame: { node: "cube" } });
  assert.ok(Object.isFrozen(spin));
});

test("definePlugin rejects contract violations with a fix", () => {
  const bad = (p: Partial<MotionPlugin>, match: RegExp) =>
    assert.throws(() => definePlugin({ name: "ok", version: "1.0.0", description: "d", ...p } as never), (e: unknown) => {
      assert.ok(e instanceof PluginError);
      assert.match(e.message, match);
      assert.ok(e.fix.length > 0);
      return true;
    });
  bad({ name: "Bad Name" }, /name "Bad Name" is not valid/);
  bad({ version: "1" }, /not semver/);
  bad({ description: " " }, /description is empty/);
  bad({ skills: [{ name: "spin" as never, path: "skills/spin/SKILL.md", description: "x" }] }, /skill "spin"/);
  bad({ skills: [{ name: "motion-sdk-a", path: "/abs/SKILL.md", description: "x" }] }, /relative/);
  bad({ cli: { bin: "motion-sdk-other", commands: [] } }, /motion-sdk-ok/);
  bad({ cli: { bin: "motion-sdk-ok", commands: [{ name: "go", usage: "spin go", description: "x" }] } }, /start it with "motion-sdk ok go"/);
  bad({ helpers: { x: 1 as never } }, /helper x/);
});

test("registerPlugins namespaces helpers and checks, and lists skills and commands", () => {
  const other = definePlugin({ name: "other", version: "1.2.3", description: "Other things" });
  const motion = registerPlugins(spin, other);
  assert.equal(motion.helpers.spin.turns(1), 360);
  assert.deepEqual(motion.helpers.other, {});
  assert.deepEqual(checks([motion.checks.spin.inFrame("a")]).checks, [{ stays_in_frame: { node: "a" } }]);
  assert.equal(motion.get("other").version, "1.2.3");
  assert.throws(() => motion.get("nope" as never), /registered: spin, other/);
  assert.deepEqual(motion.skills().map((s) => [s.plugin, s.name, s.package]), [["spin", "motion-sdk-spin", "@acme/motion-plugin-spin"]]);
  assert.deepEqual(motion.commands(), [{ name: "go", usage: "motion-sdk spin go scene.json", description: "Spin it", plugin: "spin", bin: "motion-sdk-spin" }]);
  const note = motion.agentsNote();
  assert.match(note, /^## Motion SDK plugins/);
  assert.match(note, /node_modules\/@acme\/motion-plugin-spin\/skills\/motion-sdk-spin\/SKILL\.md/);
  assert.match(note, /`motion-sdk spin go scene.json`: Spin it/);
});

test("registerPlugins refuses duplicate names and skills", () => {
  assert.throws(() => registerPlugins(spin, spin), /also provided by plugin "spin"/);
  const clash = definePlugin({
    name: "clash",
    version: "0.0.1",
    description: "Clashes",
    skills: [{ name: "motion-sdk-spin", path: "skills/motion-sdk-spin/SKILL.md", description: "Same skill" }],
  });
  assert.throws(() => registerPlugins(spin, clash), /skill motion-sdk-spin is also provided/);
});
