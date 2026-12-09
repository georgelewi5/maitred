import { describe, expect, it } from "vitest";
import { parseRegistry, registry } from "../src/registry.js";

describe("registry", () => {
  it("ships sourced entries with unique identities", () => {
    expect(parseRegistry(registry)).toEqual(registry);
    expect(registry.length).toBeGreaterThan(20);
    for (const agent of registry) expect(new URL(agent.source).protocol).toBe("https:");
  });

  it("rejects missing sources and duplicate identities", () => {
    expect(() => parseRegistry([{ ...registry[0], source: undefined }])).toThrow("source");
    expect(() => parseRegistry([registry[0], registry[0]])).toThrow("duplicate");
  });

  it("keeps robots-only controls out of user-agent detection", () => {
    for (const id of ["google-extended", "applebot-extended"]) {
      const agent = registry.find((agent) => agent.id === id)!;
      expect(agent.ua).toBeNull();
      expect(agent.robotsToken).toBeTruthy();
    }
  });
});
