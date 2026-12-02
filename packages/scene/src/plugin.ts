/**
 * @motion-sdk/scene/plugin: the plugin contract.
 *
 * A plugin is an opt-in package (`@motion-sdk/plugin-<name>`) that adds to
 * Motion SDK without touching the engine or its browser bundles. It can
 * contribute four things, all optional:
 *
 * - **skills**: `SKILL.md` files agents load (shipped in the package's
 *   `skills/` folder, listed for `npx skills add`).
 * - **helpers**: typed functions that build `@motion-sdk/scene` values.
 * - **cli**: a native `motion-sdk-<name>` executable, run as
 *   `motion-sdk <name> <command> ...`.
 * - **checks**: functions returning verify checks (`expect(...)` or
 *   `custom(...)`) for `checks([...])`.
 *
 * ```ts
 * import { definePlugin, registerPlugins } from "@motion-sdk/scene/plugin";
 *
 * export default definePlugin({
 *   name: "img2scene",
 *   version: "0.1.0",
 *   description: "Rebuild a prop from a photo",
 *   package: "@motion-sdk/plugin-img2scene",
 *   skills: [{ name: "motion-sdk-img2scene", path: "skills/motion-sdk-img2scene/SKILL.md", description: "..." }],
 *   helpers: { referenceCamera },
 *   cli: { bin: "motion-sdk-img2scene", commands: [{ name: "compare", usage: "...", description: "..." }] },
 *   checks: { propInFrame },
 * });
 *
 * const motion = registerPlugins(img2scene);
 * motion.helpers.img2scene.referenceCamera({ distance: 6 }); // typed
 * console.log(motion.agentsNote()); // paste into AGENTS.md
 * ```
 *
 * Browser-safe and dependency-free: nothing here runs a process.
 */
import type { Check } from "./generated.ts";
import type { CustomCheck } from "./index.ts";

/** A skill the plugin ships. `path` is relative to the plugin package root. */
export interface PluginSkill {
  /** Folder name and frontmatter `name`; skills are prefixed `motion-sdk-`. */
  readonly name: `motion-sdk-${string}`;
  readonly path: string;
  /** When an agent should load it (the frontmatter `description`). */
  readonly description: string;
}

/** One subcommand of a plugin's executable. */
export interface PluginCommand {
  readonly name: string;
  /** A full example invocation, starting `motion-sdk <plugin> <command>`. */
  readonly usage: string;
  readonly description: string;
}

/** A native executable named `motion-sdk-<plugin>`, found next to `motion-sdk` or on PATH. */
export interface PluginCli {
  readonly bin: `motion-sdk-${string}`;
  readonly commands: readonly PluginCommand[];
}

/** Any typed function the plugin exports for authoring. */
export type PluginHelper = (...args: never[]) => unknown;
/** A function that returns checks for `checks([...])`. */
export type PluginCheck = (...args: never[]) => Check | CustomCheck | readonly (Check | CustomCheck)[];

/** What a plugin can contribute. Everything but the identity is optional. */
export interface MotionPlugin<
  N extends string = string,
  H extends Record<string, PluginHelper> = Record<string, PluginHelper>,
  C extends Record<string, PluginCheck> = Record<string, PluginCheck>,
> {
  /** Lowercase letters, digits and dashes; the CLI name (`motion-sdk <name>`). */
  readonly name: N;
  /** Semver. */
  readonly version: string;
  readonly description: string;
  /** The npm package that ships it, so agents can find `skills` paths under node_modules. */
  readonly package?: string;
  readonly skills?: readonly PluginSkill[];
  readonly helpers?: H;
  readonly cli?: PluginCli;
  readonly checks?: C;
}

type BadChar = " " | "_" | "/" | "." | "@" | ":";
/** `N` when it is a valid plugin name, else a readable type error. */
export type PluginName<N extends string> = N extends `${string}${BadChar}${string}` | "" | `-${string}`
  ? `invalid plugin name "${N}": use lowercase letters, digits and dashes`
  : N extends Lowercase<N>
    ? N
    : `invalid plugin name "${N}": use lowercase letters, digits and dashes`;

/** A contract violation, with the fix. */
export class PluginError extends Error {
  readonly plugin: string;
  readonly fix: string;
  constructor(plugin: string, message: string, fix: string) {
    super(`plugin "${plugin}": ${message} (fix: ${fix})`);
    this.name = "PluginError";
    this.plugin = plugin;
    this.fix = fix;
  }
}

const NAME = /^[a-z][a-z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function check(p: MotionPlugin): void {
  const fail = (message: string, fix: string): never => {
    throw new PluginError(String(p.name), message, fix);
  };
  if (typeof p.name !== "string" || !NAME.test(p.name)) {
    fail(`name ${JSON.stringify(p.name)} is not valid`, "lowercase letters, digits and dashes, starting with a letter");
  }
  if (!SEMVER.test(p.version)) fail(`version ${JSON.stringify(p.version)} is not semver`, 'use "major.minor.patch", like "0.1.0"');
  if (!p.description?.trim()) fail("description is empty", "say what the plugin adds in one sentence");
  const skills = new Set<string>();
  for (const s of p.skills ?? []) {
    if (!/^motion-sdk-[a-z0-9-]+$/.test(s.name)) fail(`skill ${JSON.stringify(s.name)} is not valid`, 'name skills "motion-sdk-<topic>"');
    if (!s.path.endsWith("SKILL.md") || s.path.startsWith("/")) fail(`skill ${s.name} path ${JSON.stringify(s.path)}`, "a SKILL.md path relative to the package root");
    if (!s.description?.trim()) fail(`skill ${s.name} has no description`, "say when an agent should load it");
    if (skills.has(s.name)) fail(`skill ${s.name} is listed twice`, "list each skill once");
    skills.add(s.name);
  }
  if (p.cli) {
    if (p.cli.bin !== `motion-sdk-${p.name}`) fail(`cli.bin is ${JSON.stringify(p.cli.bin)}`, `name the executable "motion-sdk-${p.name}" so \`motion-sdk ${p.name}\` finds it`);
    const cmds = new Set<string>();
    for (const c of p.cli.commands) {
      if (!NAME.test(c.name)) fail(`command ${JSON.stringify(c.name)} is not valid`, "lowercase letters, digits and dashes");
      if (cmds.has(c.name)) fail(`command ${c.name} is listed twice`, "list each command once");
      if (!c.usage.startsWith(`motion-sdk ${p.name} ${c.name}`)) fail(`command ${c.name} usage ${JSON.stringify(c.usage)}`, `start it with "motion-sdk ${p.name} ${c.name}"`);
      cmds.add(c.name);
    }
  }
  for (const [k, v] of Object.entries(p.helpers ?? {})) if (typeof v !== "function") fail(`helper ${k} is not a function`, "export functions as helpers");
  for (const [k, v] of Object.entries(p.checks ?? {})) if (typeof v !== "function") fail(`check ${k} is not a function`, "export functions that return checks");
}

/**
 * Declare a plugin: checks the contract at the type level (the name) and at
 * runtime (everything else, with a fix in the error), and returns it with
 * its exact types so helpers and checks stay typed.
 */
export function definePlugin<
  const N extends string,
  const H extends Record<string, PluginHelper> = Record<never, PluginHelper>,
  const C extends Record<string, PluginCheck> = Record<never, PluginCheck>,
>(plugin: MotionPlugin<N, H, C> & { readonly name: PluginName<N> }): MotionPlugin<N, H, C> {
  check(plugin);
  return Object.freeze({ ...plugin });
}

type ByName<P extends readonly MotionPlugin[], K extends "helpers" | "checks"> = {
  readonly [M in P[number] as M["name"]]: NonNullable<M[K]>;
};

/** Plugins in use, with their contributions merged and namespaced. */
export interface PluginRegistry<P extends readonly MotionPlugin[]> {
  readonly plugins: P;
  /** Helpers by plugin name: `registry.helpers.img2scene.referenceCamera(...)`. */
  readonly helpers: ByName<P, "helpers">;
  /** Check factories by plugin name. */
  readonly checks: ByName<P, "checks">;
  /** A plugin by name; throws with the installed names when missing. */
  get<N extends P[number]["name"]>(name: N): Extract<P[number], { name: N }>;
  /** Every skill, with its plugin and package. */
  skills(): (PluginSkill & { plugin: string; package?: string })[];
  /** Every CLI command, with its plugin and executable. */
  commands(): (PluginCommand & { plugin: string; bin: string })[];
  /** A Markdown section for AGENTS.md: the plugins, their skills and commands. */
  agentsNote(): string;
}

/**
 * Use plugins together (the Vite `plugins: [...]` idea). Names, skill names
 * and executables must be unique across plugins.
 */
export function registerPlugins<const P extends readonly MotionPlugin[]>(...plugins: P): PluginRegistry<P> {
  const seen = new Map<string, string>();
  const claim = (key: string, owner: string, what: string) => {
    const prev = seen.get(key);
    if (prev) throw new PluginError(owner, `${what} is also provided by plugin "${prev}"`, "use one of them, or rename");
    seen.set(key, owner);
  };
  const helpers: Record<string, unknown> = {};
  const checks: Record<string, unknown> = {};
  for (const p of plugins) {
    check(p);
    claim(`plugin:${p.name}`, p.name, `the name "${p.name}"`);
    for (const s of p.skills ?? []) claim(`skill:${s.name}`, p.name, `skill ${s.name}`);
    helpers[p.name] = Object.freeze({ ...(p.helpers ?? {}) });
    checks[p.name] = Object.freeze({ ...(p.checks ?? {}) });
  }
  const skills = () => plugins.flatMap((p) => (p.skills ?? []).map((s) => ({ ...s, plugin: p.name, package: p.package })));
  const commands = () =>
    plugins.flatMap((p) => (p.cli ? p.cli.commands.map((c) => ({ ...c, plugin: p.name, bin: p.cli!.bin })) : []));
  return {
    plugins,
    helpers: helpers as ByName<P, "helpers">,
    checks: checks as ByName<P, "checks">,
    get(name) {
      const p = plugins.find((x) => x.name === name);
      if (!p) throw new Error(`no plugin "${name}" (registered: ${plugins.map((x) => x.name).join(", ") || "none"})`);
      return p as Extract<P[number], { name: typeof name }>;
    },
    skills,
    commands,
    agentsNote() {
      const lines = ["## Motion SDK plugins", ""];
      for (const p of plugins) {
        lines.push(`- **${p.name}** ${p.version}${p.package ? ` (\`${p.package}\`)` : ""}: ${p.description}`);
        for (const s of p.skills ?? []) {
          const at = p.package ? `node_modules/${p.package}/${s.path}` : s.path;
          lines.push(`  - skill \`${s.name}\` (\`${at}\`): ${s.description}`);
        }
        for (const c of p.cli?.commands ?? []) lines.push(`  - \`${c.usage}\`: ${c.description}`);
      }
      return lines.join("\n") + "\n";
    },
  };
}
