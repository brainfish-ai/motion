import { PreviewTransport } from "./preview";
import { TauriTransport } from "./tauri";
import type { Transport } from "./types";

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const transport: Transport = isDesktop ? new TauriTransport() : new PreviewTransport();
