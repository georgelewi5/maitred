import { describe, expect, it } from "vitest";
import { updateReputation } from "../src/reputation.js";

describe("reputation", () => {
  it("starts at the strength of the available proof", () => {
    expect(updateReputation(undefined, "signed", "observe", 24, 0).score).toBe(70);
    expect(updateReputation(undefined, "network", "observe", 24, 0).score).toBe(60);
    expect(updateReputation(undefined, "claimed", "observe", 24, 0).score).toBe(40);
  });

  it("halves the distance to the starting score after one half-life", () => {
    expect(updateReputation({ score: 10, updatedAt: 0 }, "signed", "observe", 24, 86400000)
      .score).toBe(40);
    expect(updateReputation({ score: 100, updatedAt: 0 }, "signed", "observe", 24, 86400000)
      .score).toBe(85);
  });

  it("penalises abuse promptly and rewards good behaviour slowly", () => {
    const abused = updateReputation(undefined, "signed", "abuse", 24, 0);
    expect(abused.score).toBe(55);
    expect(updateReputation(abused, "signed", "ok", 24, 0).score).toBe(55.5);
    expect(updateReputation({ score: 99.9, updatedAt: 0 }, "signed", "ok", 24, 0).score).toBe(100);
    expect(updateReputation({ score: 1, updatedAt: 0 }, "claimed", "early", 24, 0).score).toBe(0);
  });
});
