import { PublishedFiles } from "./published-files.js";
import { claimedSigner, verifyWebBotAuth } from "./signatures.js";
import type { AgentInfo, RegistryAgent, TrustLevel } from "./registry.js";

export function createIdentifier(registry: RegistryAgent[], read: typeof fetch = fetch) {
  const files = new PublishedFiles(read);
  const replays = new Map<string, number>();
  return async (request: Request): Promise<AgentInfo> => {
    const signed = await verifyWebBotAuth(request, registry, files, replays);
    if (signed) return agentInfo(signed, "signed");

    const claimed = claimedSigner(request, registry)?.agent;
    if (claimed) return agentInfo(claimed, "claimed");

    return { id: null, name: "Unknown visitor", category: null, trustLevel: "unknown" };
  };
}

function agentInfo(agent: RegistryAgent, trustLevel: TrustLevel): AgentInfo {
  return { id: agent.id, name: agent.name, category: agent.category, trustLevel };
}
