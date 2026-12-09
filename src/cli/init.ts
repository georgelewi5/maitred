import { join } from "node:path";
import * as prompts from "@clack/prompts";
import { createBouncer } from "../bouncer.js";
import { parsePolicy, parseRate, type Rule } from "../policy.js";
import { CATEGORIES, type Category, type RegistryAgent } from "../registry.js";
import { loadRegistry, readJson, savePolicy, saveRegistry } from "./commands.js";

const QUESTIONS: Record<Category, string> = {
  training: "AI training crawlers use your content to train models.",
  search: "AI search helps assistants cite and link to your pages.",
  "user-fetch": "User-triggered fetches visit because a person asked about your page.",
  "browser-agent": "Browser agents can fill forms, book things and take actions.",
  crawler: "Other crawlers collect pages for indexing, research or product features.",
};
const RATES: Partial<Record<Category, string>> = {
  search: "300/min", "user-fetch": "120/min", crawler: "60/min",
};
const FRAMEWORKS = ["next", "hono", "express", "wrangler"] as const;

export async function initialise(directory = process.cwd()) {
  prompts.intro("Choose which agents get a table.");
  const existing = await readJson(join(directory, "agents.json"));
  if (existing !== undefined && !await answer(prompts.confirm({
    message: "An agents.json file already exists. Replace it?", initialValue: false,
  }))) {
    throw new Error("Setup was cancelled. No policy was written.");
  }

  const registry = await loadRegistry(directory);
  const manifest = await readJson(join(directory, "package.json")) as {
    dependencies?: Record<string, string>; devDependencies?: Record<string, string>;
  } | undefined;
  const dependencies = { ...manifest?.dependencies, ...manifest?.devDependencies };
  const framework = FRAMEWORKS.find((name) => name in dependencies) ?? await answer(prompts.select({
    message: "Which framework should the setup example use?",
    options: [...FRAMEWORKS.map((value) => ({ value, label: frameworkName(value) })),
      { value: "none" as const, label: "A Web Request directly" }],
  }));
  const policy = parsePolicy({});
  for (const category of CATEGORIES) {
    const examples = registry.filter((agent) => agent.category === category)
      .slice(0, 3).map((agent) => agent.name).join(", ");
    const allow = await answer(prompts.confirm({
      message: `${QUESTIONS[category]} Examples: ${examples || "ChatGPT agent, Browserbase"}. Allow them?`,
      initialValue: category !== "training",
    }));
    const rule: Rule = { action: allow ? category === "crawler" ? "limit" : "allow" : "deny" };
    if (allow && RATES[category]) rule.rate = RATES[category];
    if (allow && category === "browser-agent") {
      const signed = await answer(prompts.confirm({
        message: "Require browser agents to prove their identity with a signature?", initialValue: true,
      }));
      rule.minTrust = signed ? "signed" : "claimed";
      rule.methods = ["GET", "POST"];
    }
    policy.categories[category] = rule;
  }

  if (await answer(prompts.confirm({
    message: "Customise individual agents?", initialValue: false,
  }))) {
    const groups: Record<string, { value: string; label: string; hint: string }[]> = {};
    for (const agent of registry) {
      (groups[agent.operator] ??= []).push({
        value: agent.id, label: agent.name, hint: capability(agent),
      });
    }
    const chosen = await answer(prompts.groupMultiselect({
      message: "Choose agents to customise. Space selects; Enter continues.",
      options: groups, required: false,
    }));
    for (const id of chosen) {
      const action = await answer(prompts.select({
        message: `What should ${registry.find((agent) => agent.id === id)!.name} be allowed to do?`,
        options: [{ value: "allow" as const, label: "Allow" },
          { value: "deny" as const, label: "Deny" }, { value: "limit" as const, label: "Limit" }],
      }));
      const rule: Rule = { action };
      if (action === "limit") {
        rule.rate = await answer(prompts.text({
          message: 'What rate should apply? For example, "20/min".',
          defaultValue: "20/min", placeholder: "20/min",
          validate(value = "") {
            try { parseRate(value); } catch (error) { return (error as Error).message; }
          },
        }));
      }
      policy.agents[id] = rule;
    }
  }
  if (await readJson(join(directory, "agent-registry.json")) === undefined) {
    await saveRegistry(directory, registry);
  }
  await savePolicy(directory, policy, existing !== undefined);
  prompts.note(createBouncer(policy, { registry }).robotsTxt(), "Merge this block into robots.txt.");
  prompts.note(adapterSnippet(framework), `Connect ${frameworkName(framework)}.`);
  prompts.outro("Saved agents.json and agent-registry.json. Review and commit both files.");
  return policy;
}

export function adapterSnippet(framework: string) {
  const imports = [
    'import { createBouncer } from "maitred";',
    'import { parseRegistry } from "maitred/registry";',
    'import policy from "./agents.json" with { type: "json" };',
    'import registry from "./agent-registry.json" with { type: "json" };',
  ];
  const setup = "const bouncer = createBouncer(policy, { registry: parseRegistry(registry) });";
  switch (framework) {
    case "next":
      return [...imports, 'import { next } from "maitred/adapters/next";', "",
        setup, "export const proxy = next(bouncer);"].join("\n");
    case "hono":
      return [...imports, 'import { hono } from "maitred/adapters/hono";', "",
        setup, 'app.use("*", hono(bouncer));'].join("\n");
    case "express":
      return [...imports, 'import { express } from "maitred/adapters/express";', "",
        setup, "app.use(express(bouncer));"].join("\n");
    case "wrangler":
      return [...imports, 'import { workers } from "maitred/adapters/workers";', "",
        setup, "export default { fetch: workers(bouncer, fetchPage) };"].join("\n");
    default:
      return [...imports, "", setup, "const decision = await bouncer.check(request);"].join("\n");
  }
}

export function capability(agent: RegistryAgent) {
  if (agent.verify.signatureAgent) return "signed";
  if (agent.verify.ipRanges || agent.verify.rdns) return "network";
  if (agent.ua) return "claim only";
  return agent.robotsToken ? "robots only" : "no passive signal";
}

async function answer<Value>(prompt: Promise<Value>): Promise<Exclude<Value, symbol>> {
  const value = await prompt;
  if (prompts.isCancel(value)) throw new Error("Setup was cancelled. No policy was written.");
  return value as Exclude<Value, symbol>;
}

function frameworkName(framework: string) {
  return ({ next: "Next.js", hono: "Hono", express: "Express", wrangler: "Cloudflare Workers" })
    [framework as "next"] ?? framework;
}
