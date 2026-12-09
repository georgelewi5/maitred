import { Resolver } from "node:dns/promises";
import type { Dns } from "./network.js";

const resolver = new Resolver({ timeout: 1000, tries: 1 });

export const nodeDns: Dns = {
  reverse: (address) => resolver.reverse(address),
  async lookup(hostname) {
    const answers = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)]);
    return answers.flatMap((answer) => answer.status === "fulfilled" ? answer.value : []);
  },
};
