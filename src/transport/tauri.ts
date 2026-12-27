// Desktop: every call goes to the Rust core over Tauri IPC.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ConnectionReport, Routing } from "../agent/routing";
import type { TurnEvent, TurnUpdate } from "../agent/stream";
import { sceneBundle } from "../engine/bundle";
import { plan } from "../engine/planner";
import type { Template } from "../engine/templates";
import type { Command, Snapshot } from "../engine/types";
import { createFrameSource } from "../viewport3d/frames";
import { bundledAsset } from "../viewport3d/bundled";
import type { ExportAudioOptions, ExportFormat, FilmBackend, FilmFrame, McpInfo, Transport } from "./types";

interface RenderRequest {
  id: number;
  document: Snapshot["document"];
  frame: number;
  width: number;
  height: number;
}

/** Draws the agent's work in progress so it, or the vision reviewer, can look at it. */
async function answerRender(request: RenderRequest, preview: (path: string) => Promise<string | null>) {
  const { id, document, frame, width, height } = request;
  let image: string | null = null;
  try {
    const source = await createFrameSource(document, async (path) => (await preview(path)) ?? bundledAsset(path), {
      width,
      height,
    });
    try {
      image = await source.render(frame);
    } finally {
      source.dispose();
    }
  } catch (error) {
    console.warn("could not draw a review frame", error);
  }
  await invoke("submit_render", { id, image });
}

async function blobUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

type TurnOutcome =
  | { status: "applied"; snapshot: Snapshot }
  | { status: "needs_local"; snapshot: Snapshot; reason: string; blocked: "no_model" | "budget" };

export class TauriTransport implements Transport {
  readonly kind = "tauri" as const;

  openSample = (id: string) => invoke<Snapshot>("open_sample", { id });
  openFolder = () => invoke<Snapshot | null>("open_folder");
  pickFolder = () => invoke<string | null>("pick_folder");
  createProject = (template: Template, prompt: string, name: string, folder: string | null) =>
    invoke<Snapshot>("create_project", { template, prompt, name, folder });
  dispatch = (command: Command, coalesce?: string) =>
    invoke<Snapshot>("dispatch", { command, coalesce: coalesce ?? null });
  undo = () => invoke<Snapshot>("undo");
  redo = () => invoke<Snapshot>("redo");

  async botTurn(thread: string, prompt: string, onEvent?: (event: TurnEvent) => void): Promise<Snapshot> {
    const turnId = crypto.randomUUID();
    const stops = await Promise.all([
      listen<RenderRequest>("render-request", (event) => void answerRender(event.payload, this.assetPreview)),
      listen<TurnUpdate>("turn-event", ({ payload }) => {
        const { thread: from, turn_id, ...event } = payload;
        // Another thread's turn, or an earlier one, must never write into this one.
        if (from === thread && turn_id === turnId) onEvent?.(event as TurnEvent);
      }),
    ]);
    const outcome = await invoke<TurnOutcome>("propose_turn", { thread, prompt, turnId }).finally(() => {
      // Not awaited: a stuck unlisten must not keep the turn looking busy.
      for (const stop of stops) void Promise.resolve(stop()).catch(() => {});
    });
    if (outcome.status === "applied") return outcome.snapshot;
    // No model is usable: fall back to the built-in rules and say why.
    const proposal = plan(prompt, outcome.snapshot.document, outcome.snapshot.selection);
    return invoke<Snapshot>("apply_turn", {
      request: {
        thread,
        prompt,
        reply: `${proposal.reply} (${outcome.reason})`,
        commands: proposal.commands,
        title: proposal.title,
        provider: "local rules",
        verify_source: "scene rule check · local",
        cost_usd: 0,
        no_model: outcome.blocked === "no_model" ? outcome.reason : null,
      },
    });
  }

  cancelTurn = (thread: string) => invoke<boolean>("cancel_turn", { thread });
  steerTurn = (thread: string, text: string) => invoke<boolean>("steer_turn", { thread, text });

  assetPreview = (path: string) => invoke<string>("asset_preview", { path }).catch(() => null);

  createThread = (title: string) => invoke<{ id: string; snapshot: Snapshot }>("create_thread", { title });
  getRouting = () => invoke<Routing>("get_routing");
  saveRouting = (routing: Routing) => invoke<void>("save_routing", { routing });
  setApiKey = (provider: string, key: string) => invoke<void>("set_api_key", { provider, key });
  deleteApiKey = (provider: string) => invoke<void>("delete_api_key", { provider });
  keyStatus = () => invoke<Record<string, boolean>>("key_status");
  testConnection = (routing: Routing, provider: string) =>
    invoke<ConnectionReport>("test_connection", { routing, provider });
  mcpInfo = () => invoke<McpInfo>("mcp_info");
  setMcpEnabled = (enabled: boolean) => invoke<McpInfo>("mcp_set_enabled", { enabled });
  listAssets = () => invoke<string[]>("list_assets");
  exportStill = (name: string, image: string) => invoke<string>("export_still", { name, image });
  readonly canExportMp4 = true;
  exportVideoFrame = (job: string, index: number, image: string) =>
    invoke<void>("export_video_frame", { job, index, image });
  pickAudioFile = () => invoke<string | null>("pick_audio_file");
  readonly film: FilmBackend = {
    render: async (request, onSample) => {
      const stop = await listen<{ job: string; done: number; total: number }>("film-progress", ({ payload }) => {
        if (payload.job === request.job) onSample(payload.done, payload.total);
      });
      try {
        return await invoke<FilmFrame>("render_film_frame", { request });
      } finally {
        stop();
      }
    },
    cancel: (job) => invoke<void>("cancel_film_render", { job }),
  };
  async exportVideo(
    job: string,
    fps: number,
    format: "webm" | "mp4",
    name: string,
    video: Blob | null,
    audio?: ExportAudioOptions,
  ) {
    return invoke<string>("export_video", {
      request: {
        job,
        fps,
        format,
        name,
        video: video && (await blobUrl(video)),
        audioPath: audio?.audioPath ?? null,
        fadeOutSec: audio?.fadeOutSec ?? null,
        beatMarkers: audio?.beatMarkers ?? null,
      },
    });
  }

  async exportBundle(format: ExportFormat) {
    const contents = format === "ts" ? sceneBundle((await invoke<Snapshot>("get_snapshot")).document) : "";
    return invoke<string>("export_bundle", { format, contents });
  }

  onSceneChanged(listener: (snapshot: Snapshot) => void) {
    const stop = listen("scene-changed", async () => listener(await invoke<Snapshot>("get_snapshot")));
    return () => void stop.then((off) => off());
  }
}
