// Desktop: every call goes to the Rust core over Tauri IPC.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ConnectionReport, Routing } from "../agent/routing";
import { sceneBundle } from "../engine/bundle";
import { plan } from "../engine/planner";
import type { Template } from "../engine/templates";
import type { Command, Snapshot } from "../engine/types";
import type { ExportFormat, McpInfo, Transport } from "./types";

type TurnOutcome = { status: "applied"; snapshot: Snapshot } | { status: "needs_local"; snapshot: Snapshot; reason: string };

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

  async botTurn(thread: string, prompt: string): Promise<Snapshot> {
    const outcome = await invoke<TurnOutcome>("propose_turn", { thread, prompt });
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
      },
    });
  }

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
  async exportBundle(format: ExportFormat) {
    const contents = format === "ts" ? sceneBundle((await invoke<Snapshot>("get_snapshot")).document) : "";
    return invoke<string>("export_bundle", { format, contents });
  }

  onSceneChanged(listener: (snapshot: Snapshot) => void) {
    const stop = listen("scene-changed", async () => listener(await invoke<Snapshot>("get_snapshot")));
    return () => void stop.then((off) => off());
  }
}
