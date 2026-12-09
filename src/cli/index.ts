#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { initialise } from "./init.js";
import { runCommand } from "./commands.js";

const HELP = [
  "maitred decides which AI agents get access to your site.",
  "",
  "Commands:",
  "  init                         Choose an agent policy interactively.",
  "  list [--category|--operator]  List agents and their current policy.",
  "  allow <agent|category>       Allow an agent or category.",
  "  deny <agent|category>        Deny an agent or category.",
  "  limit <agent> <rate>         Limit an agent, for example 20/min.",
  "  update                       Refresh the registry and vendor IP lists.",
  "  check <url> --as <agent>      Simulate a claimed request.",
  "    [--signed-key <jwk-file>]   Simulate proof with a local test key.",
  "  doctor [site-url]            Validate policy and check your live site.",
  "",
  "Run commands from your website's project directory.",
].join("\n");

export async function main(arguments_ = process.argv.slice(2)) {
  const { positionals, values } = parseArgs({
    args: arguments_, allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      category: { type: "string" }, operator: { type: "string" },
      as: { type: "string" }, "signed-key": { type: "string" },
    },
  });
  const [command = "help", ...parameters] = positionals;
  if (values.help || command === "help") return console.log(HELP);

  const { help: _, ...options } = values;
  switch (command) {
    case "init":
      if (parameters.length || Object.keys(options).length) throw new Error("usage: init");
      return initialise();
    default:
      return runCommand(command, parameters, options);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
