import agents from "../registry/agents.json" with { type: "json" };

export const CATEGORIES = ["training", "search", "user-fetch", "browser-agent", "crawler"] as const;
export const TRUST_LEVELS = ["unknown", "claimed", "network", "signed"] as const;
export type Category = (typeof CATEGORIES)[number];
export type TrustLevel = (typeof TRUST_LEVELS)[number];
export type RegistryAgent = {
  id: string;
  operator: string;
  name: string;
  category: Category;
  ua: string | null;
  verify: { signatureAgent: string | null; ipRanges: string | null; rdns: string | null };
  robotsToken: string | null;
  acts: boolean;
  source: string;
  notes?: string;
};
export type AgentInfo = {
  id: string | null;
  name: string;
  category: Category | null;
  trustLevel: TrustLevel;
};

export function parseRegistry(value: unknown): RegistryAgent[] {
  if (!Array.isArray(value)) {
    throw new Error("registry must be an array");
  }

  const identities = new Set<string>();
  for (const agent of value) {
    if (!agent || typeof agent !== "object") {
      throw new Error("registry entry must be an object");
    }

    for (const field of ["id", "operator", "name", "source"]) {
      if (typeof agent[field] !== "string" || !agent[field].trim()) {
        throw new Error(`registry entry requires ${field}`);
      }
    }

    if (identities.has(agent.id) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(agent.id)) {
      throw new Error(`invalid or duplicate agent id "${agent.id}"`);
    }

    identities.add(agent.id);
    if (!CATEGORIES.includes(agent.category) || typeof agent.acts !== "boolean") {
      throw new Error(`invalid category or acts for "${agent.id}"`);
    }

    for (const field of ["ua", "robotsToken", "notes"]) {
      if (agent[field] !== null && agent[field] !== undefined && typeof agent[field] !== "string") {
        throw new Error(`invalid ${field} for "${agent.id}"`);
      }
    }

    if (agent.ua === undefined || agent.robotsToken === undefined || !agent.verify) {
      throw new Error(`missing identification fields for "${agent.id}"`);
    }

    for (const field of ["signatureAgent", "ipRanges", "rdns"]) {
      const address = agent.verify[field];
      if (address !== null && (typeof address !== "string" || !address)) {
        throw new Error(`invalid verify.${field} for "${agent.id}"`);
      }

      if (address && field !== "rdns") httpsUrl(address);
    }
    httpsUrl(agent.source);
  }
  return value;
}

export const registry = parseRegistry(agents);

export function capability(agent: RegistryAgent) {
  if (agent.verify.signatureAgent) return "signed";
  if (agent.verify.ipRanges || agent.verify.rdns) return "network";
  if (agent.ua) return "claim only";
  return agent.robotsToken ? "robots only" : "no passive signal";
}

function httpsUrl(address: string) {
  const url = new URL(address);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error(`expected an HTTPS URL without credentials or fragment: "${address}"`);
  }
}
