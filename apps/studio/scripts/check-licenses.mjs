#!/usr/bin/env node
// Fails on any dependency whose license is not on the permissive list, except the
// few named below, which are always printed so they stay visible.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MONOREPO = join(ROOT, "../..");

const ALLOWED = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "Zlib",
  "ISC",
  "CC0-1.0",
  "Unlicense",
  // Permissive data license carried by the Unicode tables inside many Rust crates.
  "Unicode-3.0",
]);

const EXCEPTIONS = {
  cssparser: "MPL-2.0, required by tauri-utils",
  "cssparser-macros": "MPL-2.0, required by tauri-utils",
  "dtoa-short": "MPL-2.0, required by tauri-utils",
  selectors: "MPL-2.0, required by tauri-utils",
  "option-ext": "MPL-2.0, required by Tauri's directory lookup",
  // Vite (and the react-swc plugin's peer vite) pull lightningcss for CSS transforms at build time.
  lightningcss: "MPL-2.0, required by Vite (build-time CSS)",
  "@fontsource-variable/geist": "OFL-1.1, the Geist font files",
  "@fontsource-variable/jetbrains-mono": "OFL-1.1, the JetBrains Mono font files",
};

function exceptionFor(name) {
  if (EXCEPTIONS[name]) return EXCEPTIONS[name];
  if (name.startsWith("lightningcss-")) return EXCEPTIONS.lightningcss;
  return null;
}

/** Workspace packages often omit `license` from the lockfile entry; read package.json. */
function packageJsonLicense(name) {
  const candidates = [
    join(MONOREPO, "node_modules", ...name.split("/"), "package.json"),
    join(ROOT, "node_modules", ...name.split("/"), "package.json"),
    join(ROOT, "package.json"),
  ];
  if (name.startsWith("@motion-sdk/")) {
    const folder = name === "@motion-sdk/studio" ? ROOT : join(MONOREPO, "packages", name.slice("@motion-sdk/".length));
    candidates.unshift(join(folder, "package.json"));
  }
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const license = JSON.parse(readFileSync(path, "utf8")).license;
      if (typeof license === "string" && license) return license;
    } catch {
      // ignore malformed package.json
    }
  }
  return "";
}

/** True when the SPDX expression can be satisfied using only allowed licenses. */
function permitted(expression) {
  const tokens = expression.replaceAll("/", " OR ").match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  const atom = () => {
    if (tokens[at] === "(") {
      at++;
      const value = either();
      at++;
      return value;
    }
    let id = tokens[at++];
    if (tokens[at] === "WITH") {
      id += ` WITH ${tokens[at + 1]}`;
      at += 2;
    }
    return ALLOWED.has(id);
  };
  const both = () => {
    let value = atom();
    while (tokens[at] === "AND") {
      at++;
      value = atom() && value;
    }
    return value;
  };
  const either = () => {
    let value = both();
    while (tokens[at] === "OR") {
      at++;
      value = both() || value;
    }
    return value;
  };
  return tokens.length > 0 && either();
}

/** Collect every package name that appears under a npm dependency tree node. */
function walkNpm(node, out, name = node?.name) {
  if (!node || typeof node !== "object") return;
  if (typeof name === "string" && name) out.add(name);
  for (const [childName, child] of Object.entries(node.dependencies ?? {})) {
    walkNpm(child, out, childName);
  }
}

function npmPackages() {
  // Prefer the monorepo lockfile; fall back to a local one for standalone checkouts.
  const lockPath = [
    join(ROOT, "package-lock.json"),
    join(MONOREPO, "package-lock.json"),
  ].find((path) => existsSync(path));
  if (!lockPath) throw new Error("package-lock.json not found");

  // Only packages reachable from this workspace member (not the whole monorepo).
  const tree = JSON.parse(
    execFileSync("npm", ["ls", "--all", "--json", "--package-lock-only"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  const names = new Set();
  // `npm ls` at a workspace package still roots at the monorepo; walk from our member.
  const studio = tree.dependencies?.["@motion-sdk/studio"] ?? tree;
  walkNpm(studio, names, "@motion-sdk/studio");

  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  const packages = Object.entries(lock.packages)
    .filter(([path]) => path)
    .map(([path, entry]) => {
      const name = path.split("node_modules/").at(-1);
      return {
        name,
        license: entry.license || packageJsonLicense(name),
      };
    })
    .filter((pkg) => names.has(pkg.name));
  if (packages.length === 0) {
    throw new Error("npm license check found no packages for @motion-sdk/studio");
  }
  return packages;
}

/** Crates that are actually built for this machine's target. */
function cargoPackages() {
  const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: (.+)$/m)[1];
  const metadata = JSON.parse(
    execFileSync("cargo", ["metadata", "--format-version", "1", "--filter-platform", host], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  const used = new Set(metadata.resolve.nodes.map((node) => node.id));
  return metadata.packages
    .filter((p) => used.has(p.id))
    .map((p) => ({ name: p.name, license: p.license ?? "" }));
}

let failed = 0;
for (const [ecosystem, packages] of [
  ["npm", npmPackages()],
  ["cargo", cargoPackages()],
]) {
  const flagged = packages.filter((p) => !permitted(p.license));
  console.log(`${ecosystem}: ${packages.length} packages checked`);
  for (const { name, license } of flagged) {
    const exception = exceptionFor(name);
    if (exception) console.log(`  exception  ${name}: ${exception}`);
    else {
      console.log(`  NOT ALLOWED  ${name}: ${license || "no license field"}`);
      failed++;
    }
  }
}

if (failed) {
  console.error(`${failed} package(s) have a license that is not allowed`);
  process.exit(1);
}
console.log("No unexpected licenses.");
