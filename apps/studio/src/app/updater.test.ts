import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STARTUP_DELAY_MS,
  createUpdater,
  progressLabel,
  scheduleStartupCheck,
  updater,
  type PendingUpdate,
  type UpdaterPorts,
} from "./updater";

const plugins = vi.hoisted(() => ({ check: vi.fn(), relaunch: vi.fn(), getBundleType: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: plugins.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: plugins.relaunch }));
vi.mock("@tauri-apps/api/app", () => ({ getBundleType: plugins.getBundleType }));

type Download = PendingUpdate["downloadAndInstall"];

const download: Download = async (onEvent) => {
  onEvent({ event: "Started", data: { contentLength: 200 } });
  onEvent({ event: "Progress", data: { chunkLength: 50 } });
  onEvent({ event: "Progress", data: { chunkLength: 150 } });
  onEvent({ event: "Finished" });
};

function fake(overrides: { bundle?: string | null; downloadAndInstall?: Download } = {}) {
  const update = {
    version: "0.8.2",
    body: "Faster exports",
    date: "2026-12-26T00:00:00Z",
    downloadAndInstall: vi.fn(overrides.downloadAndInstall ?? download),
    close: vi.fn(async () => {}),
  };
  const bundle = overrides.bundle === undefined ? "appimage" : overrides.bundle;
  const ports = {
    check: vi.fn<UpdaterPorts["check"]>(async () => update),
    bundleType: vi.fn<UpdaterPorts["bundleType"]>(async () => bundle),
    relaunch: vi.fn<UpdaterPorts["relaunch"]>(async () => {}),
  };
  return { update, ports, store: createUpdater(ports) };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("outside the desktop app", () => {
  it("never calls a plugin, from the startup check, a manual check or an install", async () => {
    vi.useFakeTimers();
    expect(updater.getState().supported).toBe(false);
    scheduleStartupCheck();
    await vi.advanceTimersByTimeAsync(STARTUP_DELAY_MS * 2);
    await updater.getState().checkSilently();
    expect(await updater.getState().checkNow()).toEqual({ status: "unsupported", message: "Updates run in the desktop app." });
    await updater.getState().installUpdate();
    expect(plugins.check).not.toHaveBeenCalled();
    expect(plugins.getBundleType).not.toHaveBeenCalled();
    expect(plugins.relaunch).not.toHaveBeenCalled();
  });
});

describe("startup check", () => {
  it("waits, then offers the update without installing it", async () => {
    vi.useFakeTimers();
    const { store, ports, update } = fake();
    scheduleStartupCheck(store);
    await vi.advanceTimersByTimeAsync(STARTUP_DELAY_MS - 1);
    expect(ports.check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().result).toMatchObject({ status: "available", version: "0.8.2" });
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
    expect(ports.relaunch).not.toHaveBeenCalled();
  });

  it("can be cancelled", async () => {
    vi.useFakeTimers();
    const { store, ports } = fake();
    scheduleStartupCheck(store)();
    await vi.advanceTimersByTimeAsync(STARTUP_DELAY_MS * 2);
    expect(ports.check).not.toHaveBeenCalled();
  });

  it("swallows errors and stays quiet when up to date", async () => {
    const failing = fake();
    failing.ports.check.mockRejectedValue("error sending request for url");
    await expect(failing.store.getState().checkSilently()).resolves.toBeUndefined();
    expect(failing.store.getState().result).toBeNull();

    const current = fake();
    current.ports.check.mockResolvedValue(null);
    await current.store.getState().checkSilently();
    expect(current.store.getState().result).toBeNull();
  });
});

describe("manual check", () => {
  it("returns the version, notes and date", async () => {
    const { store } = fake();
    expect(await store.getState().checkNow()).toEqual({
      status: "available",
      version: "0.8.2",
      notes: "Faster exports",
      date: "2026-12-26T00:00:00Z",
      cannotInstall: null,
    });
    expect(store.getState().checking).toBe(false);
  });

  it("returns up to date", async () => {
    const { store, ports } = fake();
    ports.check.mockResolvedValue(null);
    expect(await store.getState().checkNow()).toEqual({ status: "up-to-date" });
    expect(ports.bundleType).not.toHaveBeenCalled();
  });

  it.each([
    ["error sending request for url (https://github.com/x)", "error", /Check your connection/],
    ["Could not fetch a valid release JSON from the remote", "error", /No published release/],
    ['None of the fallback platforms `["linux-aarch64"]` were found in the response `platforms` object', "unsupported", /platform/],
    ["something odd", "error", /Try again later/],
  ])("explains %s", async (raw, status, message) => {
    const { store, ports } = fake();
    ports.check.mockRejectedValue(raw);
    const result = await store.getState().checkNow();
    expect(result).toMatchObject({ status, message: expect.stringMatching(message) });
  });

  it("shares one request with a check already running", async () => {
    const { store, ports } = fake();
    await Promise.all([store.getState().checkSilently(), store.getState().checkNow()]);
    expect(ports.check).toHaveBeenCalledTimes(1);
  });

  it("releases the previous update handle", async () => {
    const { store, update } = fake();
    await store.getState().checkNow();
    await store.getState().checkNow();
    expect(update.close).toHaveBeenCalledTimes(1);
  });
});

describe("installs that cannot update themselves", () => {
  it.each([
    ["deb", /\.deb install cannot update itself/],
    ["rpm", /\.rpm install cannot update itself/],
    [null, /This build cannot update itself/],
  ])("says so for bundle %s and never downloads", async (bundle, message) => {
    const { store, update, ports } = fake({ bundle });
    expect(await store.getState().checkNow()).toMatchObject({ cannotInstall: expect.stringMatching(message) });
    await store.getState().installUpdate();
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
    expect(ports.relaunch).not.toHaveBeenCalled();
  });
});

describe("install", () => {
  it("reports progress, then restarts", async () => {
    const { store, ports } = fake();
    const seen: unknown[] = [];
    store.subscribe((state) => state.install && seen.push(state.install));
    await store.getState().checkNow();
    await store.getState().installUpdate();
    expect(seen).toContainEqual({ phase: "downloading", received: 0, total: null });
    expect(seen).toContainEqual({ phase: "downloading", received: 50, total: 200 });
    expect(seen).toContainEqual({ phase: "downloading", received: 200, total: 200 });
    expect(seen.at(-1)).toEqual({ phase: "installing" });
    expect(ports.relaunch).toHaveBeenCalledTimes(1);
  });

  it("asks to reopen the app when the restart fails", async () => {
    const { store, ports, update } = fake();
    ports.relaunch.mockRejectedValue("not allowed");
    await store.getState().checkNow();
    await store.getState().installUpdate();
    expect(store.getState().install).toEqual({ phase: "restart-needed", message: "Quit and reopen Motion Studio to finish updating." });

    await store.getState().checkNow();
    await store.getState().installUpdate();
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["The signature verification failed", /signature verification/],
    ["Permission denied (os error 13)", /not allowed to replace itself/],
    ["Download request failed with status: 404 Not Found", /interrupted/],
    ["something odd", /could not be installed/],
  ])("keeps the app running after %s and allows a retry", async (raw, message) => {
    const { store, ports, update } = fake();
    update.downloadAndInstall.mockRejectedValueOnce(raw);
    await store.getState().checkNow();
    await store.getState().installUpdate();
    expect(store.getState().install).toMatchObject({ phase: "failed", message: expect.stringMatching(message) });
    expect(ports.relaunch).not.toHaveBeenCalled();
    await store.getState().installUpdate();
    expect(ports.relaunch).toHaveBeenCalledTimes(1);
  });

  it("starts one download for a double click and keeps it through a check", async () => {
    let finish = () => {};
    const { store, ports, update } = fake({ downloadAndInstall: () => new Promise<void>((resolve) => (finish = resolve)) });
    await store.getState().checkNow();
    const first = store.getState().installUpdate();
    await store.getState().installUpdate();
    await store.getState().checkNow();
    await store.getState().checkSilently();
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(ports.check).toHaveBeenCalledTimes(1);
    expect(update.close).not.toHaveBeenCalled();
    finish();
    await first;
  });

  it("hides the banner on Later and brings progress back on install", async () => {
    const { store } = fake();
    await store.getState().checkNow();
    store.getState().later();
    expect(store.getState().dismissed).toBe(true);
    await store.getState().installUpdate();
    expect(store.getState().dismissed).toBe(false);
  });
});

describe("progressLabel", () => {
  it("shows a percentage, or megabytes when the size is unknown", () => {
    expect(progressLabel({ received: 50, total: 200 })).toBe("25%");
    expect(progressLabel({ received: 3_145_728, total: null })).toBe("3.0 MB");
  });
});
