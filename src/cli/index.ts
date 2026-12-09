#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { initialise } from "./init.js";

const HELP = [
  "maitred decides which AI agents get access to your site.",
  "",
  "Commands:",
  "  init                         Choose an agent policy interactively.",
  "",
  "Run commands from your website's project directory.",
].join("\n");

export async function main(arguments_ = process.argv.slice(2)) {
  const [command = "help"] = arguments_;
  switch (command) {
    case "init": return initialise();
    case "help":
    case "--help":
    case "-h": return console.log(HELP);
    default: throw new Error(`unknown command "${command}"`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
