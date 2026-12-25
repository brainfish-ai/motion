import type { ConnectionReport, Routing } from "../agent/routing";
import type { TurnEvent } from "../agent/stream";
import type { Command, Snapshot } from "../engine/types";
import type { Template } from "../engine/templates";

export interface McpInfo {
  running: boolean;
  url: string;
  token: string | null;
}

export type ExportFormat = "ts" | "glb" | "usd" | "mp4";

export interface ExportAudioOptions {
  audioPath?: string | null;
  fadeOutSec?: number;
  beatMarkers?: number[];
}

export interface Transport {
  kind: "preview" | "tauri";
  openSample(id: string): Promise<Snapshot>;
  openFolder(): Promise<Snapshot | null>;
  pickFolder(): Promise<string | null>;
  createProject(template: Template, prompt: string, name: string, folder: string | null): Promise<Snapshot>;
  dispatch(command: Command, coalesce?: string): Promise<Snapshot>;
  undo(): Promise<Snapshot>;
  redo(): Promise<Snapshot>;
  /** Runs a turn, reporting what the model does while it works where it can. */
  botTurn(thread: string, prompt: string, onEvent?: (event: TurnEvent) => void): Promise<Snapshot>;
  /** Stops the turn running on `thread`. `false` when none is. */
  cancelTurn(thread: string): Promise<boolean>;
  /** Adds a note to the running turn's next step. `false` when it can no longer take one. */
  steerTurn(thread: string, text: string): Promise<boolean>;
  /** A saved asset as a data URL, or `null` where none can be read. */
  assetPreview(path: string): Promise<string | null>;
  createThread(title: string): Promise<{ id: string; snapshot: Snapshot }>;
  getRouting(): Promise<Routing>;
  saveRouting(routing: Routing): Promise<void>;
  setApiKey(provider: string, key: string): Promise<void>;
  deleteApiKey(provider: string): Promise<void>;
  keyStatus(): Promise<Record<string, boolean>>;
  testConnection(routing: Routing, provider: string): Promise<ConnectionReport>;
  mcpInfo(): Promise<McpInfo>;
  setMcpEnabled(enabled: boolean): Promise<McpInfo>;
  exportBundle(format: ExportFormat): Promise<string>;
  /** The image files a material or the sky can use. */
  listAssets(): Promise<string[]>;
  /** Saves one rendered PNG. Resolves to a message saying where. */
  exportStill(name: string, image: string): Promise<string>;
  /** Whether H.264 MP4 can be written, which needs the desktop app and ffmpeg. */
  readonly canExportMp4: boolean;
  /** Stages a PNG frame for an MP4 export. */
  exportVideoFrame(job: string, index: number, image: string): Promise<void>;
  /** Writes the recorded WebM, or with no recording encodes the staged frames to MP4. */
  exportVideo(
    job: string,
    fps: number,
    format: "webm" | "mp4",
    name: string,
    video: Blob | null,
    audio?: ExportAudioOptions,
  ): Promise<string>;
  pickAudioFile?(): Promise<string | null>;
  onSceneChanged(listener: (snapshot: Snapshot) => void): () => void;
}
