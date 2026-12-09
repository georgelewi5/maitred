import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parsePolicy, type Policy } from "../policy.js";
import { parseRegistry, registry, type RegistryAgent } from "../registry.js";

export async function loadPolicy(directory: string) {
  const value = await readJson(join(directory, "agents.json"));
  return parsePolicy(value ?? {});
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
