import type { PublishedFiles } from "./published-files.js";
import type { RegistryAgent } from "./registry.js";

export type Dns = {
  reverse: (address: string) => Promise<string[]>;
  lookup: (hostname: string) => Promise<string[]>;
};

export async function verifyNetwork(
  agent: RegistryAgent,
  address: string,
  files: PublishedFiles,
  dns?: Dns,
) {
  if (agent.verify.ipRanges) {
    try {
      const ranges = ipRanges(await files.get(agent.verify.ipRanges));
      if (ranges.some((range) => inCidr(address, range))) return true;
    } catch {
      // DNS can still verify the operator when its range file is unavailable.
    }
  }
  if (!dns || !agent.verify.rdns) return false;

  try {
    const suffix = agent.verify.rdns.toLowerCase().replace(/\.$/, "");
    for (const hostname of await dns.reverse(address)) {
      const name = hostname.toLowerCase().replace(/\.$/, "");
      if (name !== suffix && !name.endsWith(`.${suffix}`)) continue;
      const addresses = await dns.lookup(name);
      if (addresses.some((resolved) => inCidr(address, resolved))) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function inCidr(address: string, range: string) {
  const [prefix, length, extra] = range.split("/");
  const network = ipNumber(prefix);
  let client = ipNumber(address);
  if (network.bits === 32 && client.bits === 128 && client.value >> 32n === 65535n) {
    client = { bits: 32, value: client.value & 0xffffffffn };
  }
  const width = length === undefined ? network.bits : Number(length);
  if (extra !== undefined || !/^\d+$/.test(length ?? String(width))
    || width < 0 || width > network.bits) {
    throw new Error(`invalid CIDR "${range}"`);
  }

  if (client.bits !== network.bits) return false;
  const shift = BigInt(network.bits - width);
  return client.value >> shift === network.value >> shift;
}

export function ipRanges(value: unknown): string[] {
  const published = value as { prefixes?: { ipv4Prefix?: string; ipv6Prefix?: string }[] };
  if (!published || !Array.isArray(published.prefixes)) {
    throw new Error("IP file must contain a prefixes array");
  }

  const ranges: string[] = [];
  for (const prefix of published.prefixes) {
    const range = prefix?.ipv4Prefix ?? prefix?.ipv6Prefix;
    if (typeof range !== "string") throw new Error("IP prefix requires ipv4Prefix or ipv6Prefix");
    inCidr(range.split("/")[0], range);
    ranges.push(range);
  }
  return ranges;
}

function ipNumber(address: string) {
  if (address.includes(":")) {
    if (!/^[a-f0-9:.]+$/i.test(address)) {
      throw new Error(`invalid IP address "${address}"`);
    }

    let canonical: string;
    try {
      canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1);
    } catch {
      throw new Error(`invalid IP address "${address}"`);
    }
    const [left, right] = canonical.split("::");
    const first = left ? left.split(":") : [];
    const last = right ? right.split(":") : [];
    const groups = [...first, ...Array(8 - first.length - last.length).fill("0"), ...last];
    let value = 0n;
    for (const group of groups) value = (value << 16n) + BigInt(`0x${group}`);
    return { bits: 128, value };
  }

  const octets = address.split(".");
  if (octets.length !== 4 || octets.some((octet) => !/^(0|[1-9]\d{0,2})$/.test(octet)
    || Number(octet) > 255)) {
    throw new Error(`invalid IP address "${address}"`);
  }

  let value = 0n;
  for (const octet of octets) value = (value << 8n) + BigInt(octet);
  return { bits: 32, value };
}
