// A project's scripts only turn input into poses, so the worker that runs them
// gives up every way out: network, storage, and new threads that would have
// their own copy of those.

const SEALED = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "WebTransport",
  "EventSource",
  "importScripts",
  "indexedDB",
  "caches",
  "BroadcastChannel",
  "Worker",
  "SharedWorker",
];

export function sealScope(scope: object): void {
  for (const name of SEALED) {
    // Most of these live on a prototype, where shadowing would leave the original in reach.
    for (let at: object | null = scope; at; at = Object.getPrototypeOf(at)) {
      if (Object.getOwnPropertyDescriptor(at, name)?.configurable) delete (at as Record<string, unknown>)[name];
    }
    Object.defineProperty(scope, name, { value: undefined, configurable: false, writable: false });
  }
}
