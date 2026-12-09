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
  const categories: Policy["categories"] = {};
  const agents: Policy["agents"] = {};
  for (const [name, rule] of Object.entries(object(policy.categories, "categories", {}))) {
    const category = CATEGORIES.find((category) => category === name);
    if (!category) throw new Error(`unknown category "${name}"`);

    validateRule(rule, `categories.${name}`);
    categories[category] = rule;
  }
  for (const [id, rule] of Object.entries(object(policy.agents, "agents", {}))) {
    validateRule(rule, `agents.${id}`);
    agents[id] = rule;
  }
  const unknown = policy.unknown === undefined ? { action: "allow" } : policy.unknown;
  validateRule(unknown, "unknown");
  const unverified = policy.claimedButUnverified === undefined ? "limit" : policy.claimedButUnverified;
  if (unverified !== "allow" && unverified !== "limit" && unverified !== "deny") {
    throw new Error(`claimedButUnverified must be "allow", "limit" or "deny"`);
  }

  const paths = object(policy.paths, "paths", {});
  fields(paths, ["block", "agentsOnlyRead"], "paths");
  const block = paths.block === undefined ? [] : paths.block;
  const agentsOnlyRead = paths.agentsOnlyRead === undefined ? [] : paths.agentsOnlyRead;
  validatePaths(block, "paths.block");
  validatePaths(agentsOnlyRead, "paths.agentsOnlyRead");
  const reputation = object(policy.reputation, "reputation", {});
  fields(reputation, ["throttleBelow", "denyBelow", "halfLifeHours"], "reputation");
  const { throttleBelow = 40, denyBelow = 15, halfLifeHours = 24 } = reputation;
  if (typeof throttleBelow !== "number" || !Number.isFinite(throttleBelow)
    || typeof denyBelow !== "number" || !Number.isFinite(denyBelow)
    || typeof halfLifeHours !== "number" || !Number.isFinite(halfLifeHours)
    || denyBelow < 0 || throttleBelow > 100 || denyBelow >= throttleBelow || halfLifeHours <= 0) {
    throw new Error("reputation requires 0 <= denyBelow < throttleBelow <= 100 and halfLifeHours > 0");
  }

  return {
    categories, agents, unknown, claimedButUnverified: unverified,
    paths: { block, agentsOnlyRead },
    reputation: { throttleBelow, denyBelow, halfLifeHours },
  };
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
      reason: "Your policy blocks this path.",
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
    return { action: "deny" as const, reason: "Your policy blocks this bot." };
  }

  if (rule.methods && !rule.methods.includes(request.method)) {
    return { action: "deny" as const, reason: "This bot cannot use this request method." };
  }

  const allowed = {
    ...rule,
    rate: rule.rate ?? (rule.action === "limit" ? "60/min" : undefined),
    reason: "Your policy allows this request.",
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
      reason: action === "deny" ? "This bot has not provided the required proof."
        : "This bot is unverified, so its access is limited.",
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

function validateRule(value: unknown, name: string): asserts value is Rule {
  const rule = object(value, name);
  fields(rule, RULE_FIELDS, name);
  if (rule.action !== "allow" && rule.action !== "limit" && rule.action !== "deny") {
    throw new Error(`${name}.action must be "allow", "limit" or "deny"`);
  }

  if (rule.rate !== undefined) {
    if (typeof rule.rate !== "string") throw new Error(`${name}.rate must be a string`);
    parseRate(rule.rate);
  }
  if (rule.minTrust !== undefined && !TRUST_LEVELS.some((level) => level === rule.minTrust)) {
    throw new Error(`${name}.minTrust must be ${TRUST_LEVELS.join(", ")}`);
  }

  if (rule.methods !== undefined && (!Array.isArray(rule.methods) || !rule.methods.length
    || rule.methods.some((method: unknown) => typeof method !== "string" || !/^[A-Z]+$/.test(method)))) {
    throw new Error(`${name}.methods must contain uppercase HTTP methods`);
  }
}

function validatePaths(value: unknown, name: string): asserts value is string[] {
  if (!Array.isArray(value) || value.some((path) => typeof path !== "string"
    || !path.startsWith("/") || /[?#\\]/.test(path))) {
    throw new Error(`${name} must contain absolute path patterns without queries or fragments`);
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
): Record<string, unknown> {
  if (value === undefined && fallback !== undefined) return fallback;

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }

  return value as Record<string, unknown>;
}

function fields(value: Record<string, unknown>, allowed: string[], name: string) {
  for (const field of Object.keys(value)) {
    if (!allowed.includes(field)) throw new Error(`unknown policy field "${name}.${field}"`);
  }
}
