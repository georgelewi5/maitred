import { PublishedFiles } from "./published-files.js";
import { claimedSigner, verifyWebBotAuth } from "./signatures.js";
import { verifyNetwork, type Dns } from "./network.js";
import type { AgentInfo, RegistryAgent, TrustLevel } from "./registry.js";

export function createIdentifier(
  registry: RegistryAgent[],
  read: typeof fetch = fetch,
  dns?: Dns,
) {
  const files = new PublishedFiles(read);
  const replays = new Map<string, number>();
  return async (request: Request, clientIp?: string): Promise<AgentInfo> => {
    const signed = await verifyWebBotAuth(request, registry, files, replays);
    if (signed) return agentInfo(signed, "signed");

    const userAgent = request.headers.get("user-agent") ?? "";
    const matched = registry.find((agent) => agent.ua && matchesToken(userAgent, agent.ua));
    if (matched && clientIp && await verifyNetwork(matched, clientIp, files, dns)) {
      return agentInfo(matched, "network");
    }

    const claimed = claimedSigner(request, registry)?.agent ?? matched;
    if (claimed) return agentInfo(claimed, "claimed");

    return { id: null, name: "Unknown visitor", category: null, trustLevel: "unknown" };
  };
}

function matchesToken(userAgent: string, token: string) {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9_-])${escaped}(?=$|[^a-z0-9_-])`, "i").test(userAgent);
}

function agentInfo(agent: RegistryAgent, trustLevel: TrustLevel): AgentInfo {
  return { id: agent.id, name: agent.name, category: agent.category, trustLevel };
}
