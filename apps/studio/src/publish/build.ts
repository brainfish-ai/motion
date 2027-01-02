// Puts a game build together in the browser: the project's files beside the prebuilt player.

import type { SceneDocument } from "../engine/types";
import { compileScene } from "../viewport3d/compile";
import { loadAsset } from "../viewport3d/load";
import { prepareTextures } from "../viewport3d/textures";
import { budgetOf, type Budget, type PlayerManifest } from "./budget";
import { rendererProblems } from "./compat";
import { projectFiles, type ProjectFiles } from "./project-files";
import { compress, zip, type ZipEntry } from "./zip";

export interface ProjectBuild {
  files: ProjectFiles;
  budget: Budget;
  /** Reasons this build would not run in the player. */
  problems: string[];
}

export async function buildProject(doc: SceneDocument, manifest: PlayerManifest): Promise<ProjectBuild> {
  const library = await prepareTextures(doc, loadAsset);
  const scene = compileScene(doc, { aspect: 16 / 9, outputAspect: 16 / 9, library });
  const files = projectFiles(doc, scene, manifest);
  const sizes: Record<string, number> = {};
  for (const [path, contents] of Object.entries(files)) {
    sizes[path] = (await compress(new TextEncoder().encode(contents), "gzip")).length;
  }
  const problems = rendererProblems(doc, files["scene.json"]);
  for (const path of library.missing) problems.push(`The asset ${path} could not be read.`);
  return { files, budget: budgetOf(manifest, sizes), problems };
}

const entries = (files: ProjectFiles): ZipEntry[] => Object.entries(files).map(([path, data]) => ({ path, data }));

export const webBuild = (files: ProjectFiles, player: ZipEntry[]) => zip([...entries(files), ...player]);

export interface PortalInfo {
  title: string;
  description: string;
  controls: Control[];
  orientation: "landscape";
  size: { width: number; height: number; downloadBytes: number };
  cover: "cover.png";
}

export interface Control {
  action: string;
  keys: string[];
  touch?: boolean;
}

export const portalBuild = (files: ProjectFiles, player: ZipEntry[], info: PortalInfo, cover: Uint8Array) =>
  zip([...entries(files), ...player, { path: "portal.json", data: `${JSON.stringify(info, null, 2)}\n` }, { path: "cover.png", data: cover }]);

export const slugOf = (title: string): string =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "") || "game";
