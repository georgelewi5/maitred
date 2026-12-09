import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import * as prompts from "@clack/prompts";
import { createBouncer } from "../bouncer.js";
import { parsePolicy, parseRate, resolvePolicy, type Policy, type Rule } from "../policy.js";
import { CATEGORIES, capability, parseRegistry, registry, type RegistryAgent } from "../registry.js";
import { ipRanges } from "../network.js";
import { PublishedFiles } from "../published-files.js";
import { thumbprint } from "../signatures.js";

const REGISTRY_URL =
  "https://raw.githubusercontent.com/georgelewi5/maitred/main/registry/agents.json";
export type CommandOptions = {
  category?: string; operator?: string; as?: string; "signed-key"?: string;
};

export async function runCommand(
  command: string,
  commandArguments: string[],
  options: CommandOptions = {},
  directory = process.cwd(),
) {
  const agents = await loadRegistry(directory);
  const policy = await loadPolicy(directory);
  const allowedOptions = command === "list" ? ["category", "operator"]
    : command === "check" ? ["as", "signed-key"] : [];
  for (const option of Object.keys(options)) {
    if (!allowedOptions.includes(option)) throw new Error(`"${command}" does not accept --${option}`);
  }
  switch (command) {
    case "list":
      requireCount(commandArguments, 0, "list");
      return list(agents, policy, options);
    case "allow":
    case "deny":
    case "limit": {
      requireCount(commandArguments, command === "limit" ? 2 : 1,
        command === "limit" ? "limit <agent> <rate>" : `${command} <agent-or-category>`);
      const [target, rate] = commandArguments;
      const category = CATEGORIES.find((category) => category === target);
      const agent = agents.find((agent) => agent.id === target);
      if (!category && !agent) throw new Error(`unknown agent or category "${target}"`);
      if (command === "limit" && !agent) throw new Error("limit requires an agent id");
      if (rate) parseRate(rate);
      const rules = category ? policy.categories : policy.agents;
      const previous = agent ? policy.agents[target] ?? policy.categories[agent.category]
        : policy.categories[category!];
      (rules as Record<string, Rule>)[target] = {
        ...previous, action: command, ...(rate ? { rate } : {}),
      };
      await savePolicy(directory, policy);
      console.log(`Saved the ${command} rule for ${target}.`);
      return;
    }
    case "update":
      requireCount(commandArguments, 0, "update");
      return update(directory, agents);
    case "check":
      requireCount(commandArguments, 1, "check <url> --as <agent-id>");
      return simulate(commandArguments[0], agents, policy, options, directory);
    case "doctor":
      if (commandArguments.length > 1) throw new Error("usage: doctor [site-url]");
      if (await readJson(join(directory, "agents.json")) === undefined) {
        throw new Error("agents.json is missing; run maitred init");
      }
      return doctor(commandArguments[0], agents, policy);
    default:
      throw new Error(`unknown command "${command}"`);
  }
}

export async function loadPolicy(directory: string) {
  const value = await readJson(join(directory, "agents.json"));
  return parsePolicy(value === undefined ? {} : value);
}

export async function loadRegistry(directory: string) {
  const value = await readJson(join(directory, "agent-registry.json"));
  return value === undefined ? registry : parseRegistry(value);
}

export async function savePolicy(directory: string, policy: Policy, replace = true) {
  await writeFile(join(directory, "agents.json"), `${JSON.stringify(parsePolicy(policy), null, 2)}\n`, {
    flag: replace ? "w" : "wx",
  });
}

export async function saveRegistry(directory: string, agents: RegistryAgent[]) {
  await writeFile(join(directory, "agent-registry.json"), `${JSON.stringify(agents, null, 2)}\n`, {
    flag: "wx",
  });
}

export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function list(agents: RegistryAgent[], policy: Policy, options: CommandOptions) {
  if (options.category && !CATEGORIES.includes(options.category as typeof CATEGORIES[number])) {
    throw new Error(`unknown category "${options.category}"`);
  }

  const rows = [["Operator", "Agent ID", "Category", "Verification", "Policy"]];
  for (const agent of agents.toSorted((left, right) => left.operator.localeCompare(right.operator))) {
    if (options.category && agent.category !== options.category) continue;
    if (options.operator && !agent.operator.toLowerCase().includes(options.operator.toLowerCase())) continue;
    const proof = capability(agent);
    const trustLevel = proof === "signed" || proof === "network" ? proof : "claimed";
    const decision = resolvePolicy(policy, new Request("https://maitred.invalid/"), {
      id: agent.id, name: agent.name, category: agent.category, trustLevel,
    });
    rows.push([agent.operator, agent.id, agent.category, proof, decision.action]);
  }
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  for (const row of rows) {
    console.log(row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd());
  }
}

async function update(directory: string, previous: RegistryAgent[]) {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const files = new PublishedFiles((address, options) => fetch(address, {
    ...options,
    headers: String(address) === REGISTRY_URL && token
      ? { ...options?.headers, authorization: `Bearer ${token}` } : options?.headers,
  }));
  const next = parseRegistry(await files.get(REGISTRY_URL));
  const previousById = new Map(previous.map((agent) => [agent.id, agent]));
  const nextById = new Map(next.map((agent) => [agent.id, agent]));
  let changes = 0;
  for (const agent of next) {
    if (isDeepStrictEqual(previousById.get(agent.id), agent)) continue;
    console.log(`${previousById.has(agent.id) ? "Changed" : "Added"} ${agent.id}.`);
    changes++;
  }
  for (const agent of previous) {
    if (nextById.has(agent.id)) continue;
    console.log(`Removed ${agent.id}.`);
    changes++;
  }
  if (!changes) console.log("The registry has not changed.");
  const cache = await readJson(
    join(directory, ".maitred", "ip-ranges.json"),
  ) as Record<string, string[]> | undefined;
  const ranges = { ...cache };
  const addresses = [...new Set(next.flatMap((agent) => agent.verify.ipRanges ?? []))];
  const refreshed = await Promise.allSettled(addresses.map(async (address) => {
    const current = ipRanges(await files.get(address));
    const old = new Set(cache?.[address] ?? []);
    const added = current.filter((range) => !old.has(range)).length;
    const removed = [...old].filter((range) => !current.includes(range)).length;
    ranges[address] = current;
    console.log(`IP ranges: ${added} added, ${removed} removed (${address}).`);
  }));
  await mkdir(join(directory, ".maitred"), { recursive: true });
  await writeFile(join(directory, "agent-registry.json"), `${JSON.stringify(next, null, 2)}\n`);
  await writeFile(join(directory, ".maitred", "ip-ranges.json"), `${JSON.stringify(ranges, null, 2)}\n`);
  const failed = refreshed.filter((refresh) => refresh.status === "rejected");
  for (const failure of failed) console.error(`Could not refresh an IP file: ${failure.reason.message}.`);
  if (failed.length) throw new Error(`${failed.length} IP files could not be refreshed`);
  console.log("Saved agent-registry.json. Rebuild or restart your site to use it.");
}

async function simulate(
  address: string,
  agents: RegistryAgent[],
  policy: Policy,
  options: CommandOptions,
  directory: string,
) {
  const agent = agents.find((agent) => agent.id === options.as);
  if (!agent) throw new Error(`unknown agent "${options.as ?? ""}"; use --as <agent-id>`);
  const url = httpUrl(address);
  const simulated = { ...agent, ua: "maitred-simulation" };
  const request = new Request(url, { headers: { "user-agent": simulated.ua } });
  let read: typeof fetch | undefined;
  if (options["signed-key"]) {
    const path = options["signed-key"];
    const key = (path.startsWith("{") ? JSON.parse(path)
      : await readJson(resolve(directory, path))) as JsonWebKey;
    if (!key || key.kty !== "OKP" || key.crv !== "Ed25519" || !key.d) {
      throw new Error("--signed-key requires a private Ed25519 JWK or a path to one");
    }

    const publicKey = { kty: key.kty, crv: key.crv, x: key.x };
    simulated.verify = { signatureAgent: "https://maitred.invalid", ipRanges: null, rdns: null };
    request.headers.set("signature-agent", `sim="https://maitred.invalid"`);
    const now = Math.floor(Date.now() / 1000);
    const parameters = [
      `("@method" "@target-uri" "signature-agent";key="sim")`,
      `;created=${now};expires=${now + 60};keyid="${await thumbprint(key)}"`,
      `;nonce="${crypto.randomUUID()}";alg="ed25519";tag="web-bot-auth"`,
    ].join("");
    const base = [
      `"@method": GET`, `"@target-uri": ${url.href}`,
      `"signature-agent";key="sim": "https://maitred.invalid"`,
      `"@signature-params": ${parameters}`,
    ].join("\n");
    const signingKey = await crypto.subtle.importKey("jwk", key, "Ed25519", false, ["sign"]);
    const signature = new Uint8Array(await crypto.subtle.sign(
      "Ed25519", signingKey, new TextEncoder().encode(base),
    ));
    request.headers.set("signature-input", `sim=${parameters}`);
    request.headers.set("signature", `sim=:${btoa(String.fromCharCode(...signature))}:`);
    read = async () => Response.json({ keys: [publicKey] });
    console.log([
      "This local signature proves possession of your test key.",
      "It does not authenticate the vendor.",
    ].join(" "));
  }
  const bouncer = createBouncer(policy, { registry: [simulated], fetch: read });
  const decision = await bouncer.check(request);
  console.log("This checks your local policy. No request was sent to the URL.");
  console.log(JSON.stringify(decision, null, 2));
  return decision;
}

async function doctor(address: string | undefined, agents: RegistryAgent[], policy: Policy) {
  if (!address) {
    if (!process.stdin.isTTY) throw new Error("provide the site URL: maitred doctor <url>");
    const chosen = await prompts.text({ message: "What is your site's URL?" });
    if (prompts.isCancel(chosen)) throw new Error("The policy check was cancelled.");
    address = chosen;
  }
  const url = new URL("/.well-known/agent-policy.json", httpUrl(address));
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  if (response.status !== 200 || !response.headers.get("content-type")?.includes("json")) {
    throw new Error(`policy endpoint did not return JSON with HTTP 200 (received ${response.status})`);
  }

  if (!isDeepStrictEqual(parsePolicy(await response.json()), policy)) {
    throw new Error("the site is serving a different policy; deploy the current agents.json");
  }

  console.log("Your policy is valid, and the site's policy endpoint matches it.");
  const googlebot = agents.find((agent) => agent.id === "google-googlebot");
  if (googlebot && resolvePolicy(policy, new Request(httpUrl(address)), {
    id: googlebot.id, name: googlebot.name, category: googlebot.category, trustLevel: "network",
  }).action === "deny") console.log("Googlebot is blocked. This may affect your search visibility.");
  if (policy.categories.training?.action === "allow" && policy.categories.search?.action === "deny") {
    console.log("Training is allowed while AI search is blocked. Check that this is what you intended.");
  }
  if (policy.unknown.action === "deny") {
    console.log("Unknown traffic is blocked. This also blocks ordinary visitors.");
  }
}

function httpUrl(address: string) {
  const url = new URL(address);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("expected an HTTP or HTTPS URL without credentials");
  }

  url.hash = "";
  return url;
}

function requireCount(commandArguments: string[], count: number, usage: string) {
  if (commandArguments.length !== count) throw new Error(`usage: ${usage}`);
}
