import { describe, expect, it } from "vitest";
import {
  applyPreset,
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
});
