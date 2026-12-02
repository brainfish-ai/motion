#!/usr/bin/env node
// Pack `@motion-sdk/plugin-*` and check the tarball. Used by CI and the
// publish-plugin workflow. Does not publish.
//
//   node scripts/pack-plugin.mjs                  # every packages/plugin-*
//   node scripts/pack-plugin.mjs plugin-img2scene
//   node scripts/pack-plugin.mjs --expect-version 0.1.0 plugin-img2scene
//
// The tarball must include the package manifest, README, sources and every
// skill. It must not include demos (reference photos and sheets stay in the
// repo), tests, or a native CLI binary: `motion-sdk <plugin>` is a separate
// crate, found next to `motion-sdk` or on PATH.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");

const args = process.argv.slice(2);
let expectVersion;
const names = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--expect-version") {
    expectVersion = args[++i];
    if (!expectVersion) fail("--expect-version needs a semver");
  } else if (args[i].startsWith("-")) {
    fail(`unknown flag ${args[i]}`);
  } else {
    names.push(args[i].replace(/^packages\//, ""));
  }
}

const all = readdirSync(join(root, "packages"))
  .filter((d) => d.startsWith("plugin-") && statSync(join(root, "packages", d)).isDirectory())
  .sort();
const targets = names.length ? names : all;
if (!targets.length) fail("no packages/plugin-* to pack");

let failed = 0;
for (const name of targets) {
  try {
    pack(name);
  } catch (e) {
    failed++;
    console.error(`\n${name}: ${e instanceof Error ? e.message : e}`);
  }
}
if (failed) process.exit(1);

function pack(name) {
  if (!/^plugin-[a-z0-9-]+$/.test(name)) fail(`invalid package directory "${name}"`);
  const dir = join(root, "packages", name);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) fail(`${dir} is not a package`);
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };

  check(typeof manifest.name === "string" && manifest.name.startsWith("@motion-sdk/"), `name must be under @motion-sdk/ (got ${manifest.name})`);
  check(!manifest.private, "drop `private` (the publish pipeline ships this package)");
  check(typeof manifest.version === "string" && /^\d+\.\d+\.\d+/.test(manifest.version), `version must be semver (got ${manifest.version})`);
  if (expectVersion) check(manifest.version === expectVersion, `version ${manifest.version} does not match the tag version ${expectVersion}`);
  check(typeof manifest.license === "string" && manifest.license.length > 0, "license is missing");
  const repo = manifest.repository;
  const repoUrl = typeof repo === "string" ? repo : repo?.url;
  check(typeof repoUrl === "string" && /github\.com\/brainfish-ai\/motion/.test(repoUrl), "repository.url must point at github.com/brainfish-ai/motion (needed for npm provenance)");
  check(manifest.publishConfig?.access === "public", 'publishConfig.access must be "public"');
  check(Array.isArray(manifest.files) && manifest.files.includes("src") && manifest.files.includes("skills"), 'files must include "src" and "skills"');
  check(manifest.exports && manifest.exports["."], "exports[\".\"] is missing");
  if (problems.length) fail(problems.join("\n  "));

  const out = mkdtempSync(join(tmpdir(), `pack-${name}-`));
  let packed;
  try {
    const log = execFileSync("npm", ["pack", "-w", manifest.name, "--pack-destination", out, "--json"], {
      cwd: root,
      encoding: "utf8",
    });
    const info = JSON.parse(log);
    packed = (Array.isArray(info) ? info[0] : info) ?? {};
    const tarball = packed.filename ? join(out, basename(packed.filename)) : join(out, readdirSync(out).find((f) => f.endsWith(".tgz")));
    const listing = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((f) => f.replace(/^package\//, ""))
      .filter(Boolean)
      .sort();

    const has = (re) => listing.some((f) => re.test(f));
    const forbidden = listing.filter((f) => /^(demos|test|tests|node_modules)\b/.test(f) || /\.(png|jpg|jpeg|wasm|exe)$/i.test(f) || /(^|\/)motion-sdk-[a-z0-9-]+$/.test(f));
    const skills = listing.filter((f) => /^skills\/.+\/SKILL\.md$/.test(f));
    const errors = [];
    if (!listing.includes("package.json")) errors.push("tarball is missing package.json");
    if (!listing.includes("README.md")) errors.push("tarball is missing README.md");
    if (!has(/^src\/index\.ts$/)) errors.push("tarball is missing src/index.ts");
    if (!skills.length) errors.push("tarball is missing skills/*/SKILL.md");
    if (forbidden.length) errors.push(`tarball includes files that should stay out of the package:\n    ${forbidden.join("\n    ")}`);
    if (errors.length) fail(errors.join("\n  "));

    // A dry-run publish, without provenance (that flag only works on a CI runner).
    execFileSync("npm", ["publish", "-w", manifest.name, "--dry-run", "--access", "public"], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const size = packed.size ?? statSync(tarball).size;
    const unpacked = packed.unpackedSize ?? "";
    console.log(`${manifest.name}@${manifest.version}  ${basename(tarball)}  ${kb(size)} packed${unpacked ? `, ${kb(unpacked)} unpacked` : ""}`);
    for (const f of listing) console.log(`  ${f}`);
    console.log(
      `ok: ${skills.length} skill${skills.length === 1 ? "" : "s"} included; demos, tests and the native CLI binary are not (install motion-sdk-${name.replace(/^plugin-/, "")} from crates/)`,
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function kb(n) {
  return `${(Number(n) / 1024).toFixed(1)} kB`;
}

function fail(msg) {
  throw msg instanceof Error ? msg : new Error(msg);
}
