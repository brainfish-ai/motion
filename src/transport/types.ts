import type { ConnectionReport, Routing } from "../agent/routing";
import type { Command, Snapshot } from "../engine/types";
import type { Template } from "../engine/templates";

export interface McpInfo {
  running: boolean;
  url: string;
  token: string | null;
}

export type ExportFormat = "ts" | "glb" | "usd" | "mp4";

export interface Transport {
  kind: "preview" | "tauri";
  openSample(id: string): Promise<Snapshot>;
  openFolder(): Promise<Snapshot | null>;
  pickFolder(): Promise<string | null>;
  createProject(template: Template, prompt: string, name: string, folder: string | null): Promise<Snapshot>;
  dispatch(command: Command, coalesce?: string): Promise<Snapshot>;
  undo(): Promise<Snapshot>;
  redo(): Promise<Snapshot>;
  botTurn(thread: string, prompt: string): Promise<Snapshot>;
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
  onSceneChanged(listener: (snapshot: Snapshot) => void): () => void;
}
