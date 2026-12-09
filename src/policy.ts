import { CATEGORIES, TRUST_LEVELS, type AgentInfo, type Category } from "./registry.js";

const SECONDS = { sec: 1, min: 60, hour: 3600, day: 86400 };
const READ_METHODS = ["GET", "HEAD", "OPTIONS"];
const RULE_FIELDS = ["action", "rate", "minTrust", "methods"];
export type Rule = {
  action: "allow" | "limit" | "deny";
  rate?: string;
  minTrust?: AgentInfo["trustLevel"];
  methods?: string[];
};
export type Policy = {
  categories: Partial<Record<Category, Rule>>;
  agents: Record<string, Rule>;
  unknown: Rule;
  claimedButUnverified: Rule["action"];
  paths: { block: string[]; agentsOnlyRead: string[] };
  reputation: { throttleBelow: number; denyBelow: number; halfLifeHours: number };
};

export function parsePolicy(value: unknown): Policy {
  const policy = object(value, "policy");
  fields(policy, [
    "categories", "agents", "unknown", "claimedButUnverified", "paths", "reputation",
  ], "policy");
  const categories = object(policy.categories, "categories", {});
  const agents = object(policy.agents, "agents", {});
  for (const [category, rule] of Object.entries(categories)) {
    if (!CATEGORIES.includes(category as Category)) throw new Error(`unknown category "${category}"`);
    validateRule(rule, `categories.${category}`);
  }
  for (const [id, rule] of Object.entries(agents)) validateRule(rule, `agents.${id}`);
  const unknown = policy.unknown === undefined ? { action: "allow" } : policy.unknown;
  validateRule(unknown, "unknown");
  const unverified = policy.claimedButUnverified === undefined ? "limit" : policy.claimedButUnverified;
  if (!["allow", "limit", "deny"].includes(String(unverified))) {
    throw new Error(`claimedButUnverified must be "allow", "limit" or "deny"`);
  }

  const paths = object(policy.paths, "paths", {});
  fields(paths, ["block", "agentsOnlyRead"], "paths");
  for (const name of ["block", "agentsOnlyRead"]) {
    const patterns = paths[name] === undefined ? [] : paths[name];
    if (!Array.isArray(patterns) || patterns.some((path) => typeof path !== "string"
      || !path.startsWith("/") || /[?#\\]/.test(path))) {
      throw new Error(`paths.${name} must contain absolute path patterns without queries or fragments`);
    }
  }
  const reputation = {
    throttleBelow: 40, denyBelow: 15, halfLifeHours: 24,
    ...object(policy.reputation, "reputation", {}),
  };
  fields(reputation, ["throttleBelow", "denyBelow", "halfLifeHours"], "reputation");
  if (Object.values(reputation).some((number) => typeof number !== "number" || !Number.isFinite(number))
    || reputation.denyBelow < 0 || reputation.throttleBelow > 100
    || reputation.denyBelow >= reputation.throttleBelow || reputation.halfLifeHours <= 0) {
    throw new Error("reputation requires 0 <= denyBelow < throttleBelow <= 100 and halfLifeHours > 0");
  }

  return {
    categories, agents, unknown, claimedButUnverified: unverified,
    paths: { block: paths.block ?? [], agentsOnlyRead: paths.agentsOnlyRead ?? [] },
    reputation,
  } as Policy;
}

export function resolvePolicy(policy: Policy, request: Request, agent: AgentInfo) {
  let pathname: string;
  try {
    const url = new URL(request.url);
    url.pathname = decodeURIComponent(url.pathname).replaceAll("\\", "/").replace(/\/+/g, "/");
    pathname = url.pathname;
  } catch {
    return { action: "deny" as const, reason: "This request has an invalid path." };
  }

  if (policy.paths.block.some((pattern) => matchesPath(pathname, pattern))) {
    return {
      action: "deny" as const, violation: "blocked" as const,
      reason: "This path is blocked by your agent policy.",
    };
  }

  if (agent.id && !READ_METHODS.includes(request.method)
    && policy.paths.agentsOnlyRead.some((pattern) => matchesPath(pathname, pattern))) {
    return {
      action: "deny" as const, violation: "blocked" as const,
      reason: "Agents can only read this path.",
    };
  }

  const override = agent.id && Object.hasOwn(policy.agents, agent.id) ? policy.agents[agent.id] : null;
  const rule = override ?? (agent.category ? policy.categories[agent.category] : policy.unknown)
    ?? { action: "allow" };
  if (rule.action === "deny") {
    return { action: "deny" as const, reason: "Your policy does not allow this agent." };
  }

  if (rule.methods && !rule.methods.includes(request.method)) {
    return { action: "deny" as const, reason: "This agent is not allowed to use this request method." };
  }

  const allowed = {
    ...rule,
    rate: rule.rate ?? (rule.action === "limit" ? "60/min" : undefined),
    reason: "This request follows your agent policy.",
  };
  const minimum = rule.minTrust ?? (agent.id ? "network" : "unknown");
  if (TRUST_LEVELS.indexOf(agent.trustLevel) < TRUST_LEVELS.indexOf(minimum)) {
    const action = policy.claimedButUnverified;
    if (action === "allow") return { ...allowed, reason: "Your policy allows this unverified claim." };

    const maximum = rule.rate ? parseRate(rule.rate).requests : 20;
    const unit = rule.rate?.split("/")[1] ?? "min";
    const rate = `${Math.min(20, maximum)}/${unit === "sec" ? "min" : unit}`;
    return {
      action, rate,
      reason: action === "deny" ? "This agent has not provided the proof your policy requires."
        : "This agent has not provided the proof your policy requires, so its access is reduced.",
    };
  }

  return allowed;
}

export function parseRate(rate: string) {
  const match = /^([1-9]\d*)\/(sec|min|hour|day)$/.exec(rate);
  if (!match || !Number.isSafeInteger(Number(match[1]))) {
    throw new Error(`invalid rate "${rate}", expected e.g. "30/min"`);
  }

  return { requests: Number(match[1]), seconds: SECONDS[match[2] as keyof typeof SECONDS] };
}

function validateRule(value: unknown, name: string) {
  const rule = object(value, name);
  fields(rule, RULE_FIELDS, name);
  if (!["allow", "limit", "deny"].includes(rule.action)) {
    throw new Error(`${name}.action must be "allow", "limit" or "deny"`);
  }

  if (rule.rate !== undefined) {
    if (typeof rule.rate !== "string") throw new Error(`${name}.rate must be a string`);
    parseRate(rule.rate);
  }
  if (rule.minTrust !== undefined && !TRUST_LEVELS.includes(rule.minTrust)) {
    throw new Error(`${name}.minTrust must be ${TRUST_LEVELS.join(", ")}`);
  }

  if (rule.methods !== undefined && (!Array.isArray(rule.methods) || !rule.methods.length
    || rule.methods.some((method: unknown) => typeof method !== "string" || !/^[A-Z]+$/.test(method)))) {
    throw new Error(`${name}.methods must contain uppercase HTTP methods`);
  }
}

function matchesPath(pathname: string, pattern: string) {
  const escaped = pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${escaped.join(".*")}$`).test(pathname)
    || (pattern.endsWith("/*") && pathname === pattern.slice(0, -2));
}

function object(
  value: unknown,
  name: string,
  fallback?: Record<string, unknown>,
): Record<string, any> {
  if (value === undefined && fallback !== undefined) return fallback;

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }

  return value as Record<string, any>;
}

function fields(value: Record<string, unknown>, allowed: string[], name: string) {
  for (const field of Object.keys(value)) {
    if (!allowed.includes(field)) throw new Error(`unknown policy field "${name}.${field}"`);
  }
}
