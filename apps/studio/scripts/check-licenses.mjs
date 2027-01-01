#!/usr/bin/env node
// Fails on any dependency whose license is not on the permissive list, except the
// few named below, which are always printed so they stay visible.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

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
  "@fontsource-variable/geist": "OFL-1.1, the Geist font files",
  "@fontsource-variable/jetbrains-mono": "OFL-1.1, the JetBrains Mono font files",
};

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

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"));
  return Object.entries(lock.packages)
    .filter(([path]) => path)
    .map(([path, entry]) => ({
      name: path.split("node_modules/").at(-1),
      license: entry.license ?? "",
    }));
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
    if (EXCEPTIONS[name]) console.log(`  exception  ${name}: ${EXCEPTIONS[name]}`);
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
