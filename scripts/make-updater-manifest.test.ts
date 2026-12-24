import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeManifest } from "./make-updater-manifest.mjs";

const SCRIPT = fileURLToPath(new URL("./make-updater-manifest.mjs", import.meta.url));
const MAC = "motion-studio-macos/Motion.Studio.app.tar.gz";
const WINDOWS = "motion-studio-windows/Motion.Studio_0.8.0_x64-setup.exe";
const LINUX = "motion-studio-linux/Motion.Studio_0.8.0_amd64.AppImage";
const release = { version: "0.8.0", tag: "v0.8.0", repo: "owner/releases" };

let dir: string;
const put = (file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "updater-manifest-"));
  for (const [file, signature] of [[MAC, "mac-sig"], [WINDOWS, "windows-sig"], [LINUX, "linux-sig"]]) {
    put(file, "bundle");
    put(`${file}.sig`, `${signature}\n`);
  }
  put("motion-studio-linux/Motion.Studio_0.8.0_amd64.deb", "bundle");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const url = (file: string) => `https://github.com/owner/releases/releases/download/v0.8.0/${file.split("/")[1]}`;

describe("updater manifest", () => {
  it("lists a signed bundle for each platform", () => {
    const now = new Date("2026-12-24T00:00:00Z");
    expect(makeManifest({ dir, ...release, notes: "Fixes", now })).toEqual({
      version: "0.8.0",
      notes: "Fixes",
      pub_date: "2026-12-24T00:00:00.000Z",
      platforms: {
        "darwin-aarch64": { signature: "mac-sig", url: url(MAC) },
        "windows-x86_64": { signature: "windows-sig", url: url(WINDOWS) },
        "linux-x86_64": { signature: "linux-sig", url: url(LINUX) },
      },
    });
  });

  it("writes latest.json from the command line", () => {
    const out = join(dir, "latest.json");
    const flags = ["--dir", dir, "--version", "0.8.0", "--tag", "v0.8.0", "--repo", "owner/releases"];
    execFileSync(process.execPath, [SCRIPT, ...flags], { stdio: "pipe" });
    expect(Object.keys(JSON.parse(readFileSync(out, "utf8")).platforms)).toHaveLength(3);
    expect(() => execFileSync(process.execPath, [SCRIPT, "--dir", dir], { stdio: "pipe" })).toThrow(/--version is required/);
  });

  it("fails when a platform's bundle is missing", () => {
    rmSync(join(dir, WINDOWS));
    expect(() => makeManifest({ dir, ...release })).toThrow("no windows-x86_64 bundle");
  });

  it("fails when a signature is missing or empty", () => {
    rmSync(join(dir, `${LINUX}.sig`));
    expect(() => makeManifest({ dir, ...release })).toThrow("missing signature Motion.Studio_0.8.0_amd64.AppImage.sig");
    put(`${LINUX}.sig`, " \n");
    expect(() => makeManifest({ dir, ...release })).toThrow("empty signature Motion.Studio_0.8.0_amd64.AppImage.sig");
  });

  it("refuses names GitHub would change, and two bundles for one platform", () => {
    put("stale/Other_0.7.0_amd64.AppImage", "bundle");
    expect(() => makeManifest({ dir, ...release })).toThrow("more than one linux-x86_64 bundle");
    rmSync(join(dir, "stale"), { recursive: true });
    rmSync(join(dir, LINUX));
    put("motion-studio-linux/Motion Studio.AppImage", "bundle");
    expect(() => makeManifest({ dir, ...release })).toThrow("has spaces");
  });
});
