// In-app updates for the desktop app. The browser preview and tests get no ports, so no plugin
// API is ever called there. Nothing is downloaded or restarted until `installUpdate` is called.

import type { DownloadEvent } from "@tauri-apps/plugin-updater";
import { createStore, useStore } from "zustand";
import { isDesktop } from "../transport";

export const STARTUP_DELAY_MS = 5_000;
const CHECK_TIMEOUT_MS = 15_000;

/** The parts of the plugin's `Update` this app uses. */
export interface PendingUpdate {
  version: string;
  body?: string;
  date?: string;
  downloadAndInstall(onEvent: (event: DownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
}

export interface UpdaterPorts {
  check(): Promise<PendingUpdate | null>;
  /** How this copy was packaged, or null for a build that was not bundled. */
  bundleType(): Promise<string | null>;
  relaunch(): Promise<void>;
}

export interface AvailableUpdate {
  status: "available";
  version: string;
  notes: string;
  date: string | null;
  /** Why this copy cannot install the update itself, or null when it can. */
  cannotInstall: string | null;
}

export type CheckResult =
  | AvailableUpdate
  | { status: "up-to-date" }
  | { status: "unsupported"; message: string }
  | { status: "error"; message: string };

export type InstallState =
  | { phase: "downloading"; received: number; total: number | null }
  | { phase: "installing" }
  | { phase: "failed"; message: string }
  | { phase: "restart-needed"; message: string };

export interface UpdaterState {
  supported: boolean;
  checking: boolean;
  result: CheckResult | null;
  install: InstallState | null;
  /** The user chose "Later", so the banner stays away for this session. */
  dismissed: boolean;
  checkSilently(): Promise<void>;
  checkNow(): Promise<CheckResult>;
  installUpdate(): Promise<void>;
  later(): void;
}

const DESKTOP_ONLY = "Updates run in the desktop app.";

function cannotInstall(bundle: string | null): string | null {
  if (bundle === "deb" || bundle === "rpm")
    return `This .${bundle} install cannot update itself. Download the new .${bundle} from the Motion Studio releases page and install it over this one.`;
  if (!bundle) return "This build cannot update itself. Download the latest installer from the Motion Studio releases page.";
  return null;
}

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

function checkFailure(error: unknown): CheckResult {
  const raw = text(error);
  if (/fallback platforms|not found in the response `platforms`|unsupported (os|application architecture)/i.test(raw))
    return { status: "unsupported", message: "No update is published for this platform, so this copy cannot update itself." };
  if (/valid release json/i.test(raw))
    return { status: "error", message: "No published release could be read. Try again later." };
  if (/error sending request|network|timed? ?out|dns|connect/i.test(raw))
    return { status: "error", message: "Could not reach the update server. Check your connection and try again." };
  return { status: "error", message: "The update check failed. Try again later." };
}

function installFailure(error: unknown): string {
  const raw = text(error);
  if (/signature|signed for version|minisign/i.test(raw))
    return "The download did not pass signature verification, so it was not installed.";
  if (/permission denied|read-only|same mount point|authentication failed|os error (1|13|30)\b/i.test(raw))
    return "Motion Studio is not allowed to replace itself here. Move it to a folder you can write to, such as Applications, and try again.";
  if (/error sending request|error decoding response|download request failed|network|timed? ?out|connect/i.test(raw))
    return "The download was interrupted. Check your connection and try again.";
  return "The update could not be installed. Try again, or download it from the Motion Studio releases page.";
}

export function createUpdater(ports: UpdaterPorts | null) {
  let pending: PendingUpdate | null = null;
  let inflight: Promise<CheckResult> | null = null;

  const replacePending = (next: PendingUpdate | null) => {
    void pending?.close().catch(() => {});
    pending = next;
  };

  const ask = async ({ check, bundleType }: UpdaterPorts): Promise<CheckResult> => {
    try {
      const update = await check();
      replacePending(update);
      if (!update) return { status: "up-to-date" };
      return {
        status: "available",
        version: update.version,
        notes: update.body?.trim() ?? "",
        date: update.date ?? null,
        cannotInstall: cannotInstall(await bundleType()),
      };
    } catch (error) {
      console.warn("update check failed", error);
      return checkFailure(error);
    }
  };

  /** A manual check that arrives during the startup one shares its answer. */
  const lookUp = (live: UpdaterPorts) => (inflight ??= ask(live).finally(() => (inflight = null)));

  return createStore<UpdaterState>((set, get) => {
    /** Once a download starts, a new check must not pull the update out from under it. */
    const installing = () => {
      const phase = get().install?.phase;
      return phase === "downloading" || phase === "installing" || phase === "restart-needed";
    };

    return {
      supported: ports !== null,
      checking: false,
      result: null,
      install: null,
      dismissed: false,

      async checkSilently() {
        if (!ports || installing()) return;
        const result = await lookUp(ports);
        if (result.status === "available" && !installing()) set({ result, install: null });
      },

      async checkNow() {
        if (!ports) return { status: "unsupported", message: DESKTOP_ONLY };
        const current = get().result;
        if (installing() && current) return current;
        set({ checking: true });
        const result = await lookUp(ports);
        set({ checking: false, result, install: null });
        return result;
      },

      async installUpdate() {
        const { result } = get();
        if (!ports || !pending || installing()) return;
        if (result?.status !== "available" || result.cannotInstall) return;

        let received = 0;
        let total: number | null = null;
        let shown = -1;
        set({ install: { phase: "downloading", received, total }, dismissed: false });
        try {
          await pending.downloadAndInstall((event) => {
            if (event.event === "Started") total = event.data.contentLength ?? null;
            else if (event.event === "Progress") received += event.data.chunkLength;
            else return set({ install: { phase: "installing" } });
            // One render per percent, or per half megabyte when the size is unknown.
            const step = total ? Math.floor((received / total) * 100) : Math.floor(received / 524_288);
            if (step === shown) return;
            shown = step;
            set({ install: { phase: "downloading", received, total } });
          });
        } catch (error) {
          console.warn("update install failed", error);
          set({ install: { phase: "failed", message: installFailure(error) } });
          return;
        }

        // Windows never gets here: the installer closes the app and opens the new one.
        set({ install: { phase: "installing" } });
        try {
          await ports.relaunch();
        } catch (error) {
          console.warn("relaunch failed", error);
          set({ install: { phase: "restart-needed", message: "Quit and reopen Motion Studio to finish updating." } });
        }
      },

      later: () => set({ dismissed: true }),
    };
  });
}

function tauriPorts(): UpdaterPorts {
  return {
    check: async () => (await import("@tauri-apps/plugin-updater")).check({ timeout: CHECK_TIMEOUT_MS }),
    bundleType: async () => (await import("@tauri-apps/api/app")).getBundleType(),
    relaunch: async () => (await import("@tauri-apps/plugin-process")).relaunch(),
  };
}

export const updater = createUpdater(isDesktop ? tauriPorts() : null);

export const useUpdater = <T>(select: (state: UpdaterState) => T): T => useStore(updater, select);

/** Waits so launch stays instant. A failed check is silent. Returns a cancel function. */
export function scheduleStartupCheck(store = updater, delay = STARTUP_DELAY_MS): () => void {
  if (!store.getState().supported) return () => {};
  const timer = setTimeout(() => void store.getState().checkSilently(), delay);
  return () => clearTimeout(timer);
}

/** "42%" when the size is known, otherwise the megabytes received. */
export function progressLabel({ received, total }: { received: number; total: number | null }): string {
  return total ? `${Math.min(100, Math.floor((received / total) * 100))}%` : `${(received / 1_048_576).toFixed(1)} MB`;
}
