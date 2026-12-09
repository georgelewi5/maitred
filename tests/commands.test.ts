import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "../src/cli/commands.js";
import { parsePolicy } from "../src/policy.js";
import { registry } from "../src/registry.js";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "maitred-commands-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe("CLI commands", () => {
  it("rejects a null policy rather than treating it as a missing file", async () => {
    await writePolicy(null);
    await expect(runCommand("list", [], {}, directory)).rejects.toThrow("policy must be an object");
  });

  it("edits rules without discarding trust requirements and rejects unknown targets", async () => {
    await writePolicy({ categories: {
      "browser-agent": { action: "allow", minTrust: "signed", methods: ["GET", "POST"] },
    } });
    await runCommand("limit", ["openai-chatgpt-agent", "10/min"], {}, directory);
    const policy = JSON.parse(await readFile(join(directory, "agents.json"), "utf8"));
    expect(policy.agents["openai-chatgpt-agent"]).toEqual({
      action: "limit", minTrust: "signed", methods: ["GET", "POST"], rate: "10/min",
    });
    await runCommand("deny", ["training"], {}, directory);
    await expect(runCommand("allow", ["not-an-agent"], {}, directory)).rejects.toThrow("unknown");
    await expect(runCommand("limit", ["search", "20/min"], {}, directory)).rejects.toThrow("agent id");
  });

  it("lists only agents matching the requested category and operator", async () => {
    await runCommand("list", [], { category: "search", operator: "OpenAI" }, directory);
    const output = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(output).toContain("openai-searchbot");
    expect(output).not.toContain("openai-gptbot");
    expect(output).not.toContain("perplexity-bot");
  });

  it("simulates a claimed request locally, including undetectable browser agents", async () => {
    await writePolicy({ categories: { "browser-agent": { action: "allow", minTrust: "signed" } } });
    const read = vi.fn();
    vi.stubGlobal("fetch", read);
    const decision = await runCommand("check", ["https://example.test/"], {
      as: "openai-chatgpt-agent",
    }, directory);
    expect(decision).toMatchObject({ action: "limit", agent: { trustLevel: "claimed" } });
    expect(read).not.toHaveBeenCalled();
  });

  it("verifies a locally generated signing key without claiming vendor authentication", async () => {
    const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const privateKey = await crypto.subtle.exportKey("jwk", keys.privateKey);
    await writeFile(join(directory, "key.json"), JSON.stringify(privateKey));
    await writePolicy({ categories: { "browser-agent": { action: "allow", minTrust: "signed" } } });
    const decision = await runCommand("check", ["https://example.test/"], {
      as: "openai-chatgpt-agent", "signed-key": "key.json",
    }, directory);
    expect(decision).toMatchObject({ action: "allow", agent: { trustLevel: "signed" } });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("does not authenticate the vendor"));
  });

  it("checks the served policy and warns when training is allowed but search is blocked", async () => {
    const policy = parsePolicy({ categories: {
      training: { action: "allow" }, search: { action: "deny" },
    } });
    await writePolicy(policy);
    vi.stubGlobal("fetch", async () => Response.json(policy));
    await runCommand("doctor", ["https://example.test"], {}, directory);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Training is allowed"));
    vi.stubGlobal("fetch", async () => Response.json(parsePolicy({})));
    await expect(runCommand("doctor", ["https://example.test"], {}, directory))
      .rejects.toThrow("different policy");
  });

  it("refreshes sourced registry entries and vendor ranges and prints the changes", async () => {
    const original = registry[0];
    await writeFile(join(directory, "agent-registry.json"), JSON.stringify([original]));
    const next = [{ ...original, notes: "Updated source review." }, registry[1]];
    vi.stubGlobal("fetch", async (address: string) => {
      return String(address).includes("raw.githubusercontent.com")
        ? Response.json(next)
        : Response.json({ prefixes: [{ ipv4Prefix: "192.0.2.0/24" }] });
    });
    await runCommand("update", [], {}, directory);
    expect(JSON.parse(await readFile(join(directory, "agent-registry.json"), "utf8"))).toEqual(next);
    const cache = JSON.parse(await readFile(join(directory, ".maitred/ip-ranges.json"), "utf8"));
    expect(cache[original.verify.ipRanges!]).toEqual(["192.0.2.0/24"]);
    expect(console.log).toHaveBeenCalledWith(`Changed ${original.id}.`);
    expect(console.log).toHaveBeenCalledWith(`Added ${registry[1].id}.`);
  });

  it("keeps an existing registry when the refresh contains an unsourced entry", async () => {
    await writeFile(join(directory, "agent-registry.json"), JSON.stringify([registry[0]]));
    vi.stubGlobal("fetch", async () => Response.json([{ ...registry[0], source: undefined }]));
    await expect(runCommand("update", [], {}, directory)).rejects.toThrow("source");
    expect(JSON.parse(await readFile(join(directory, "agent-registry.json"), "utf8")))
      .toEqual([registry[0]]);
  });
});

async function writePolicy(policy: unknown) {
  await writeFile(join(directory, "agents.json"), JSON.stringify(policy));
}
