import { createIdentifier } from "./identify.js";
import { parsePolicy, parseRate, resolvePolicy } from "./policy.js";
import { registry as bundledRegistry, TRUST_LEVELS } from "./registry.js";
import { updateReputation, type Reputation, type ReputationEvent } from "./reputation.js";
import type { AgentInfo, RegistryAgent } from "./registry.js";
import type { Dns } from "./network.js";

export type { AgentInfo, RegistryAgent, TrustLevel, Category } from "./registry.js";
export type { Policy, Rule } from "./policy.js";
export { parsePolicy } from "./policy.js";
export type Decision =
  | { action: "allow"; agent: AgentInfo; reason: string }
  | { action: "limit"; agent: AgentInfo; reason: string; retryAfter?: number }
  | { action: "deny"; agent: AgentInfo; reason: string };
export type Bouncer = ReturnType<typeof createBouncer>;
const POLICY_PATH = "/.well-known/agent-policy.json";
const MAX_WINDOWS = 10000;

export function createBouncer(
  value: unknown,
  options: { registry?: RegistryAgent[]; dns?: Dns; fetch?: typeof fetch } = {},
) {
  const policy = parsePolicy(structuredClone(value));
  const registry = options.registry ?? bundledRegistry;
  const identify = createIdentifier(registry, options.fetch, options.dns);
  const reputations = new Map<string, Reputation>();
  const windows = new Map<string, { count: number; resetAt: number; limited: boolean }>();

  async function check(request: Request, clientIp?: string): Promise<Decision> {
    const agent = await identify(request, clientIp);
    const rule = resolvePolicy(policy, request, agent);
    // Copied user agents must not spend a verified agent's quota or damage its reputation.
    const identity = `${agent.id ?? `unknown:${clientIp ?? "shared"}`}:${agent.trustLevel}`;
    const remember = (event: ReputationEvent) => {
      if (!agent.id) return undefined;
      const reputation = updateReputation(
        reputations.get(identity), agent.trustLevel, event, policy.reputation.halfLifeHours,
      );
      reputations.set(identity, reputation);
      return reputation;
    };
    const reputation = remember("observe");
    if (rule.action === "deny") {
      if ("violation" in rule) remember("blocked");
      return { action: "deny", agent, reason: rule.reason };
    }

    if (reputation && reputation.score < policy.reputation.denyBelow) {
      return { action: "deny", agent, reason: "This agent has lost access because of its behaviour." };
    }

    const throttled = reputation !== undefined && reputation.score < policy.reputation.throttleBelow;
    const rate = rule.rate ?? (throttled ? "120/min" : undefined);
    if (rate) {
      const now = Date.now();
      for (const [key, window] of windows) if (window.resetAt <= now) windows.delete(key);
      const allowance = parseRate(rate);
      const maximum = Math.max(1, Math.floor(allowance.requests / (throttled ? 2 : 1)));
      const seconds = allowance.seconds * (throttled && allowance.requests === 1 ? 2 : 1);
      let window = windows.get(identity);
      if (!window) {
        if (windows.size >= MAX_WINDOWS) {
          return {
            action: "limit", agent, retryAfter: 60,
            reason: "The request counter is full. Please try again in a minute.",
          };
        }

        window = { count: 0, resetAt: now + seconds * 1000, limited: false };
        windows.set(identity, window);
      }
      if (window.count >= maximum) {
        remember(window.limited ? "early" : "rate");
        window.limited = true;
        return {
          action: "limit", agent, retryAfter: Math.max(1, Math.ceil((window.resetAt - now) / 1000)),
          reason: "This agent has reached its request limit. Please wait before trying again.",
        };
      }

      window.count++;
    }
    remember("clean");
    return { action: throttled ? "limit" : rule.action, agent, reason: rule.reason };
  }

  function report(agentId: string, verdict: "ok" | "abuse") {
    if (!registry.some((agent) => agent.id === agentId)) {
      throw new Error(`unknown agent "${agentId}"`);
    }

    for (const trustLevel of TRUST_LEVELS) {
      if (trustLevel === "unknown") continue;
      const identity = `${agentId}:${trustLevel}`;
      reputations.set(identity, updateReputation(
        reputations.get(identity), trustLevel, verdict, policy.reputation.halfLifeHours,
      ));
    }
  }

  function robotsTxt() {
    const groups = [
      "# Managed by maitred.", "", "User-agent: *",
      policy.unknown.action === "deny" ? "Disallow: /" : "Allow: /",
      ...policy.paths.block.map((path) => `Disallow: ${path}`),
    ];
    for (const agent of registry) {
      if (!agent.robotsToken) continue;
      const rule = resolvePolicy(policy, new Request("https://maitred.invalid/"), {
        id: agent.id, name: agent.name, category: agent.category, trustLevel: "signed",
      });
      groups.push("", `User-agent: ${agent.robotsToken}`);
      if (rule.action === "deny") {
        groups.push("Disallow: /");
        continue;
      }

      groups.push("Allow: /", ...policy.paths.block.map((path) => `Disallow: ${path}`));
    }
    return `${groups.join("\n")}\n`;
  }

  async function respond(request: Request, clientIp?: string) {
    if (new URL(request.url).pathname === POLICY_PATH) {
      const headers = { "content-type": "application/json", allow: "GET, HEAD" };
      if (!["GET", "HEAD"].includes(request.method)) {
        return Response.json({ reason: "Use GET or HEAD to read the agent policy." }, {
          status: 405, headers,
        });
      }

      return new Response(request.method === "HEAD" ? null : JSON.stringify(policy), { headers });
    }

    const decision = await check(request, clientIp);
    if (decision.action === "deny") return Response.json(decision, { status: 403 });
    if (decision.action === "limit" && decision.retryAfter !== undefined) {
      return Response.json(decision, {
        status: 429, headers: { "retry-after": String(decision.retryAfter) },
      });
    }
    return undefined;
  }

  return { check, report, robotsTxt, respond };
}
