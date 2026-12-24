import { describe, expect, it } from "vitest";
import {
  applyPreset,
  chain,
  defaultRouting,
  fastLabel,
  modelName,
  PRESETS,
  price,
  providerOf,
  restore,
  turnEstimate,
  validate,
} from "./routing";

describe("routing", () => {
  it("has valid defaults with both Gemini vision models", () => {
    const routing = defaultRouting();
    expect(validate(routing)).toBeNull();
    expect(providerOf(routing, "google")!.models).toEqual(
      expect.arrayContaining(["gemini-3.8-flash", "gemini-helium"]),
    );
    expect(modelName(routing.roles.planner.model)).toBe("Opus 5.6");
    expect(fastLabel(routing)).toBe("0.5B Local");
    expect(turnEstimate(routing).toFixed(2)).toBe("0.04");
  });

  it("treats local models as free and unknown ones as expensive", () => {
    const routing = defaultRouting();
    expect(price(routing, { provider: "ollama", model: "anything" })).toEqual([0, 0]);
    expect(price(routing, { provider: "xai", model: "unlisted" })).toEqual([4, 20]);
  });

  it("rejects plain-text remote endpoints and credentials in URLs", () => {
    const routing = defaultRouting();
    routing.providers[1].base_url = "http://example.com/v1";
    expect(validate(routing)).toContain("must use https");
    routing.providers[1].base_url = "https://user:pass@example.com/v1";
    expect(validate(routing)).toContain("credentials");
  });

  it("restores saved roles and falls back on malformed input", () => {
    const saved = applyPreset(defaultRouting(), PRESETS[1]);
    expect(restore(saved).roles.planner.model).toBe("qwen3.8:27b");
    expect(restore({ providers: "nope" }).roles.planner.model).toBe("claude-opus-5-6");
    expect(restore(null).active_preset).toBe("balanced_hybrid");
  });

  const versionThree = () => {
    const old = defaultRouting();
    old.version = 3;
    old.models_without_temperature = [];
    providerOf(old, "vercel_gateway")!.models = ["google/gemini-nano-banana-3"];
    old.roles.planner.fallback = [{ provider: "anthropic", model: "claude-sonnet-5-6" }];
    old.roles.vision_reviewer.fallback = [];
    return old;
  };

  it("adds gateway chat to a version 3 routing whose fallbacks were untouched", () => {
    const next = restore(versionThree());
    expect(next.version).toBe(4);
    expect(next.roles.planner.fallback).toEqual(defaultRouting().roles.planner.fallback);
    expect(chain(next, "planner").map((r) => r.provider)).toEqual(
      expect.arrayContaining(["vercel_gateway", "openrouter"]),
    );
    expect(providerOf(next, "vercel_gateway")!.models).toContain("anthropic/claude-opus-5.6");
    expect(next.models_without_temperature).toContain("anthropic/claude-opus-5.6");
  });

  it("keeps a cleared fallback and a local choice when migrating", () => {
    const old = versionThree();
    old.roles.planner.fallback = [];
    old.roles.vision_reviewer = { ...old.roles.vision_reviewer, provider: "ollama", model: "gemma4:12b" };
    const next = restore(old);
    expect(next.roles.planner.fallback).toEqual([]);
    expect(next.roles.vision_reviewer.fallback).toEqual([]);
  });

  it("keeps shipped-only sections out of the saved routing", () => {
    expect(Object.keys(defaultRouting())).not.toEqual(expect.arrayContaining(["presets"]));
    expect(PRESETS.map((p) => p.id)).toEqual(["balanced_hybrid", "local_first", "frontier"]);
  });
});
