import { describe, expect, it } from "vitest";
import { parsePolicy, parseRate, resolvePolicy } from "../src/policy.js";
import type { AgentInfo } from "../src/registry.js";

const AGENT: AgentInfo = {
  id: "openai-chatgpt-agent", name: "ChatGPT agent",
  category: "browser-agent", trustLevel: "signed",
};

describe("policy", () => {
  it("applies paths before agent overrides and overrides before categories", () => {
    const policy = parsePolicy({
      categories: { "browser-agent": { action: "deny" } },
      agents: { [AGENT.id!]: { action: "allow" } },
      paths: { block: ["/admin/*"], agentsOnlyRead: ["/checkout/*"] },
    });
    expect(resolvePolicy(policy, request("/"), AGENT).action).toBe("allow");
    expect(resolvePolicy(policy, request("/admin/settings"), AGENT).action).toBe("deny");
    expect(resolvePolicy(policy, request("/admin"), AGENT).action).toBe("deny");
    expect(resolvePolicy(policy, request("/%61dmin/settings"), AGENT).action).toBe("deny");
    expect(resolvePolicy(policy, request("/checkout/pay", "POST"), AGENT).action).toBe("deny");
    expect(resolvePolicy(policy, request("/checkout/pay"), AGENT).action).toBe("allow");
  });

  it("limits a claimed ChatGPT agent rather than granting signed access", () => {
    const policy = parsePolicy({
      categories: { "browser-agent": { action: "allow", minTrust: "signed" } },
    });
    expect(resolvePolicy(policy, request("/"), { ...AGENT, trustLevel: "claimed" }))
      .toMatchObject({ action: "limit", rate: "20/min" });
    expect(resolvePolicy(policy, request("/"), AGENT).action).toBe("allow");
  });

  it("preserves stricter explicit limits and explicit denials", () => {
    const policy = parsePolicy({ agents: { [AGENT.id!]: { action: "limit", rate: "2/hour" } } });
    expect(resolvePolicy(policy, request("/"), { ...AGENT, trustLevel: "claimed" }))
      .toMatchObject({ action: "limit", rate: "2/hour" });
    policy.agents[AGENT.id!] = { action: "deny", minTrust: "signed" };
    expect(resolvePolicy(policy, request("/"), { ...AGENT, trustLevel: "claimed" }).action).toBe("deny");
  });

  it("never increases the request count or shortens the window when proof is missing", () => {
    const claimed = { ...AGENT, trustLevel: "claimed" as const };
    const policy = parsePolicy({ agents: { [AGENT.id!]: { action: "allow", rate: "1/sec" } } });
    expect(resolvePolicy(policy, request("/"), claimed)).toMatchObject({ rate: "1/min" });
    policy.agents[AGENT.id!].rate = "300/hour";
    expect(resolvePolicy(policy, request("/"), claimed)).toMatchObject({ rate: "20/hour" });
    policy.claimedButUnverified = "allow";
    policy.agents[AGENT.id!] = { action: "limit" };
    expect(resolvePolicy(policy, request("/"), claimed)).toMatchObject({ rate: "60/min" });
  });

  it("allows unknown visitors and their checkout actions by default", () => {
    const unknown: AgentInfo = {
      id: null, name: "Unknown visitor", category: null, trustLevel: "unknown",
    };
    const policy = parsePolicy({ paths: { agentsOnlyRead: ["/checkout/*"] } });
    expect(resolvePolicy(policy, request("/checkout/pay", "POST"), unknown).action).toBe("allow");
  });

  it("enforces methods and rejects malformed rules rather than ignoring them", () => {
    const policy = parsePolicy({ categories: { "browser-agent": {
      action: "allow", methods: ["GET", "POST"],
    } } });
    expect(resolvePolicy(policy, request("/", "DELETE"), AGENT).action).toBe("deny");
    expect(() => parsePolicy({ categories: { serach: { action: "allow" } } })).toThrow("category");
    expect(() => parsePolicy({ unknown: { action: "alow" } })).toThrow("action");
    expect(() => parsePolicy({ agents: [], paths: {} })).toThrow("agents");
    expect(() => parsePolicy({ categories: null })).toThrow("categories");
    expect(() => parsePolicy({ unknown: null })).toThrow("unknown");
    expect(() => parsePolicy({ claimedButUnverified: ["allow"] })).toThrow("claimedButUnverified");
    expect(() => parsePolicy({ paths: { block: null } })).toThrow("paths.block");
    expect(() => parsePolicy({ reputation: { halfLifeHours: 0 } })).toThrow("halfLifeHours");
    expect(() => parsePolicy({ unknown: { action: "allow", rat: "30/min" } })).toThrow("rat");
    expect(() => parseRate("30/mins")).toThrow(`invalid rate "30/mins"`);
  });
});

function request(path: string, method = "GET") {
  return new Request(`https://example.test${path}`, { method });
}
