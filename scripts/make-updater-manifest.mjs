#!/usr/bin/env node
// Writes the latest.json the Tauri updater reads, from the signed bundles of one release.
//   node scripts/make-updater-manifest.mjs --dir <bundles> --version <x.y.z> --tag <tag>
//     --repo <owner/name> [--notes <text>] [--out <file>]

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const BUNDLES = {
  "darwin-aarch64": ".app.tar.gz",
  "windows-x86_64": "-setup.exe",
  "linux-x86_64": ".AppImage",
};

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

function findBundle(files, platform, suffix) {
  const found = files.filter((file) => file.endsWith(suffix));
  if (found.length === 0) throw new Error(`no ${platform} bundle (*${suffix})`);
  if (found.length > 1) throw new Error(`more than one ${platform} bundle: ${found.join(", ")}`);
  return found[0];
}

function readSignature(path) {
  let text;
  try {
    text = readFileSync(`${path}.sig`, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new Error(`missing signature ${basename(path)}.sig`);
  }
  if (!text.trim()) throw new Error(`empty signature ${basename(path)}.sig`);
  return text.trim();
}

export function makeManifest({ dir, version, tag, repo, notes = "", now = new Date() }) {
  if (!SEMVER.test(version)) throw new Error(`version "${version}" is not semver`);
  if (!tag || /\s|\//.test(tag)) throw new Error(`tag "${tag}" is not usable in a download URL`);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`repo "${repo}" is not owner/name`);

  const files = readdirSync(dir, { recursive: true }).map(String).sort();
  const platforms = {};
  for (const [platform, suffix] of Object.entries(BUNDLES)) {
    const file = findBundle(files, platform, suffix);
    const name = basename(file);
    // GitHub renames assets that contain spaces, which would leave the URL pointing nowhere.
    if (/\s/.test(name)) throw new Error(`"${name}" has spaces; rename it (and its .sig) before upload`);
    platforms[platform] = {
      signature: readSignature(join(dir, file)),
      url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`,
    };
  }
  return { version, notes, pub_date: now.toISOString(), platforms };
}

function main(argv) {
  const string = { type: "string" };
  const { values } = parseArgs({
    args: argv,
    options: { dir: string, version: string, tag: string, repo: string, notes: string, out: string },
  });
  for (const name of ["dir", "version", "tag", "repo"]) {
    if (!values[name]) throw new Error(`--${name} is required`);
  }
  const out = values.out ?? join(values.dir, "latest.json");
  writeFileSync(out, `${JSON.stringify(makeManifest(values), null, 2)}\n`);
  console.log(`wrote ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`make-updater-manifest: ${error.message}`);
    process.exit(1);
  }
}
