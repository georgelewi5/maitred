import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as prompts from "@clack/prompts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialise } from "../src/cli/init.js";

vi.mock("@clack/prompts", async (original) => ({
  ...await original<typeof prompts>(),
  confirm: vi.fn(), select: vi.fn(), text: vi.fn(), groupMultiselect: vi.fn(),
  intro: vi.fn(), note: vi.fn(), outro: vi.fn(),
}));

let directory: string;
beforeEach(async () => {
  vi.clearAllMocks();
  directory = await mkdtemp(join(tmpdir(), "maitred-init-"));
  await writeFile(join(directory, "package.json"), JSON.stringify({ dependencies: { next: "*" } }));
});
afterEach(async () => rm(directory, { recursive: true, force: true }));

describe("interactive setup", () => {
  it("writes the expected policy and a sourced registry for the detected framework", async () => {
    for (const choice of [false, true, true, true, true, true, false]) {
      vi.mocked(prompts.confirm).mockResolvedValueOnce(choice);
    }
    const policy = await initialise(directory);
    expect(policy.categories.training).toEqual({ action: "deny" });
    expect(policy.categories.search).toEqual({ action: "allow", rate: "300/min" });
    expect(policy.categories["browser-agent"]).toEqual({
      action: "allow", minTrust: "signed", methods: ["GET", "POST"],
    });
    expect(JSON.parse(await readFile(join(directory, "agents.json"), "utf8"))).toEqual(policy);
    expect(JSON.parse(await readFile(join(directory, "agent-registry.json"), "utf8")).length)
      .toBeGreaterThan(20);
    expect(prompts.note).toHaveBeenCalledWith(expect.stringContaining("export const proxy"),
      "Connect Next.js.");
  });

  it("keeps existing policy intact when replacement is declined", async () => {
    const original = `{"unknown":{"action":"deny"}}\n`;
    await writeFile(join(directory, "agents.json"), original);
    vi.mocked(prompts.confirm).mockResolvedValueOnce(false);
    await expect(initialise(directory)).rejects.toThrow("cancelled");
    expect(await readFile(join(directory, "agents.json"), "utf8")).toBe(original);
  });

  it("stores individual limits selected from operator groups", async () => {
    for (const choice of [false, true, true, false, true, true]) {
      vi.mocked(prompts.confirm).mockResolvedValueOnce(choice);
    }
    vi.mocked(prompts.groupMultiselect).mockResolvedValueOnce(["perplexity-bot"]);
    vi.mocked(prompts.select).mockResolvedValueOnce("limit");
    vi.mocked(prompts.text).mockResolvedValueOnce("10/min");
    const policy = await initialise(directory);
    expect(policy.agents["perplexity-bot"]).toEqual({ action: "limit", rate: "10/min" });
  });
});
