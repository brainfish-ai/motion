import { describe, expect, it } from "vitest";
import { connectionKey, defaultRouting } from "../agent/routing";
import { modelStatus } from "./model-status";

describe("model status pill", () => {
  it("never shows a connected model without a usable key", () => {
    const routing = defaultRouting();
    const tested = { [connectionKey(routing, "anthropic")]: true };
    const status = modelStatus(routing, {}, tested, true);
    expect(status).toMatchObject({ connected: false, local: true, name: "Local rules", hint: "Set up a model" });
  });

  it("names the provider to connect when the active one has no key", () => {
    const routing = { ...defaultRouting(), active_provider: "vercel_gateway" };
    const status = modelStatus(routing, { anthropic: true }, {}, true);
    expect(status).toMatchObject({ local: true, hint: "Connect Vercel" });
    expect(status.title).toContain("No API key is stored for Vercel AI Gateway");
  });

  it("follows the route to the first model with a key, green only once it answered", () => {
    const routing = defaultRouting();
    const keys = { vercel_gateway: true };
    const before = modelStatus(routing, keys, {}, true);
    expect(before).toMatchObject({ connected: false, local: false, name: "Opus 5.6" });
    expect(before.target?.provider).toBe("vercel_gateway");
    const after = modelStatus(routing, keys, { [connectionKey(routing, "vercel_gateway")]: true }, true);
    expect(after.connected).toBe(true);
  });

  it("answers with the built-in rules in the browser preview", () => {
    expect(modelStatus(defaultRouting(), { anthropic: true }, {}, false)).toMatchObject({ local: true, name: "Local rules" });
  });
});
