// Browser preview: the session lives in memory, apart from copies of the games made here for
// the recent list. Nothing is sent over the network and no API key is ever accepted here.

import { assetIntent, previewAssetTurn } from "../agent/assets";
import { defaultRouting, providerOf, restore, validate, type ConnectionReport, type Routing } from "../agent/routing";
import { Studio } from "../engine/engine";
import { sceneBundle } from "../engine/bundle";
import { plan } from "../engine/planner";
import { loadSeed } from "../engine/seeds";
import { fromTemplate, type Template } from "../engine/templates";
import type { Command, Seed, Snapshot } from "../engine/types";
import { loadCopy, saveCopy } from "../store/recents";
import type { ExportFormat, McpInfo, Transport } from "./types";

const ROUTING_KEY = "motion-studio.routing";

export function download(name: string, contents: string | Blob, type = "text/plain") {
  const url = URL.createObjectURL(contents instanceof Blob ? contents : new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Images bundled with the app, which sample projects and the preview can bind. */
const BUNDLED_IMAGES = [
  "assets/four-view.jpg",
  "assets/hero-lamp.jpg",
  "assets/pavilion.jpg",
  "assets/speaker.jpg",
  "assets/watch.jpg",
];

interface Folder {
  seed: Seed;
  assets: Map<string, File>;
}

/** Reads a project folder chosen with the browser's directory picker. */
async function readFolder(): Promise<Folder | null> {
  const files = await new Promise<File[]>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.webkitdirectory = true;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
  if (files.length === 0) return null;
  const byPath = new Map(files.map((f) => [f.webkitRelativePath.split("/").slice(1).join("/"), f]));
  const projectFile = byPath.get("project.motion.json");
  const sceneFile = byPath.get("scene/scene.json");
  if (!projectFile || !sceneFile) throw new Error("That folder has no Motion Studio project");
  const project = JSON.parse(await projectFile.text());
  const scene = JSON.parse(await sceneFile.text());
  scene.scripts = await Promise.all(
    (project.scripts as string[]).map(async (name) => {
      const file = byPath.get(`scene/${name}`);
      if (!file) throw new Error(`Missing script ${name}`);
      return { name, source: await file.text() };
    }),
  );
  const assets = new Map([...byPath].filter(([path, file]) => path.startsWith("assets/") && file.type.startsWith("image/")));
  return {
    seed: {
      branch: "main",
      document: scene,
      main_branch_script: null,
      threads: [{ id: "thread_main", title: project.name }],
      turns: [],
    },
    assets,
  };
}

export class PreviewTransport implements Transport {
  readonly kind = "preview" as const;
  private studio = new Studio(loadSeed("architectural-desk-lamp")!);
  private routing: Routing | null = null;
  private files = new Map<string, File>();
  /** The open project, when it was made here and so is kept for the recent list. */
  private kept: string | null = null;
  readonly canExportMp4 = false;

  constructor() {
    if (typeof window !== "undefined") window.addEventListener("pagehide", () => this.keep());
  }

  private keep() {
    if (!this.kept) return;
    const { branch, document, threads, turns } = this.studio.snapshot();
    saveCopy(this.kept, { branch, document, threads, turns, main_branch_script: null });
  }

  private open(seed: Seed, files = new Map<string, File>()): Snapshot {
    this.keep();
    this.kept = null;
    this.studio = new Studio(seed);
    this.files = files;
    return this.studio.snapshot();
  }

  async reopen(id: string) {
    this.keep();
    const seed = loadCopy(id);
    if (!seed) return null;
    const snapshot = this.open(seed);
    this.kept = id;
    return snapshot;
  }

  async openSample(id: string) {
    const seed = loadSeed(id);
    if (!seed) throw new Error(`Unknown project ${id}`);
    return this.open(seed);
  }

  async openFolder() {
    const folder = await readFolder();
    return folder ? this.open(folder.seed, folder.assets) : null;
  }

  async pickFolder() {
    return null;
  }

  async createProject(template: Template, prompt: string, name: string) {
    const snapshot = this.open(fromTemplate(template, prompt, name));
    this.kept = snapshot.document.id;
    this.keep();
    return snapshot;
  }

  async dispatch(command: Command, coalesce?: string) {
    this.studio.dispatch(command, coalesce);
    return this.studio.snapshot();
  }

  async undo() {
    this.studio.undo();
    return this.studio.snapshot();
  }

  async redo() {
    this.studio.redo();
    return this.studio.snapshot();
  }

  async botTurn(thread: string, prompt: string) {
    const image = assetIntent(prompt);
    if (image) {
      this.studio.runTurn(previewAssetTurn(await this.getRouting(), thread, prompt, image));
      return this.studio.snapshot();
    }
    const snapshot = this.studio.snapshot();
    const proposal = plan(prompt, snapshot.document, snapshot.selection);
    this.studio.runTurn({
      thread,
      prompt,
      reply: proposal.reply,
      commands: proposal.commands,
      title: proposal.title,
      provider: "local rules",
      verify_source: "scene rule check · local",
      cost_usd: 0,
    });
    return this.studio.snapshot();
  }

  // Preview turns finish at once, so there is never one to stop or steer.
  async cancelTurn() {
    return false;
  }

  async steerTurn() {
    return false;
  }

  async assetPreview(path: string) {
    const file = this.files.get(path);
    if (!file) return null;
    return new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  async listAssets() {
    return [...new Set([...this.files.keys(), ...BUNDLED_IMAGES])].sort();
  }

  async exportStill(name: string, image: string) {
    const file = `${name}.png`;
    download(file, await (await fetch(image)).blob());
    return `Downloaded ${file}`;
  }

  async exportVideoFrame(): Promise<void> {
    throw new Error("MP4 export needs the desktop app and ffmpeg. Export WebM instead.");
  }

  async exportVideo(_job: string, _fps: number, format: "webm" | "mp4", name: string, video: Blob | null) {
    if (format !== "webm" || !video) throw new Error("MP4 export needs the desktop app and ffmpeg. Export WebM instead.");
    const file = `${name}.${video.type.includes("mp4") ? "mp4" : "webm"}`;
    download(file, video);
    return `Downloaded ${file}`;
  }

  async createThread(title: string) {
    const id = this.studio.createThread(title);
    return { id, snapshot: this.studio.snapshot() };
  }

  async getRouting() {
    if (!this.routing) {
      try {
        this.routing = restore(JSON.parse(localStorage.getItem(ROUTING_KEY) ?? "null"));
      } catch {
        this.routing = defaultRouting();
      }
    }
    return structuredClone(this.routing);
  }

  async saveRouting(routing: Routing) {
    const error = validate(routing);
    if (error) throw new Error(error);
    this.routing = structuredClone(routing);
    localStorage.setItem(ROUTING_KEY, JSON.stringify(routing));
  }

  async setApiKey(): Promise<void> {
    throw new Error("API keys can only be stored by the desktop app, in the OS keychain");
  }

  async deleteApiKey(): Promise<void> {
    throw new Error("API keys can only be managed by the desktop app");
  }

  async keyStatus(): Promise<Record<string, boolean>> {
    return {};
  }

  async testConnection(routing: Routing, id: string): Promise<ConnectionReport> {
    const provider = providerOf(routing, id);
    if (!provider) return { ok: false, message: "Unknown provider", latency_ms: 0 };
    const error = validate(routing);
    if (error) return { ok: false, message: error, latency_ms: 0 };
    await new Promise((resolve) => setTimeout(resolve, 450));
    return provider.needs_key
      ? {
          ok: false,
          message: "No API key in this browser preview, so nothing was sent. Test from the desktop app.",
          latency_ms: 0,
        }
      : {
          ok: true,
          message: "Simulated offline check: the endpoint URL is well formed. No network call was made.",
          latency_ms: 0,
        };
  }

  async mcpInfo(): Promise<McpInfo> {
    return { running: false, url: "http://127.0.0.1:7420/mcp", token: null };
  }

  async setMcpEnabled(): Promise<McpInfo> {
    throw new Error("The MCP server runs in the desktop app");
  }

  async exportBundle(format: ExportFormat) {
    if (format !== "ts") throw new Error(`${format.toUpperCase()} export is not implemented yet`);
    const { document: doc } = this.studio.snapshot();
    const name = `${doc.id}.scene-bundle.ts`;
    download(name, sceneBundle(doc));
    return `Downloaded ${name}`;
  }

  onSceneChanged() {
    return () => {};
  }
}
