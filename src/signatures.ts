import type { RegistryAgent } from "./registry.js";
import type { PublishedFiles } from "./published-files.js";

const DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";
const ENCODER = new TextEncoder();
const MAX_REPLAYS = 10000;
const PARAMETER = /;([a-z][a-z0-9_-]*)(?:=("(?:[^"\\]|\\["\\])*"|-?\d+|\?[01]))?/gy;

export async function verifyWebBotAuth(
  request: Request,
  registry: RegistryAgent[],
  files: PublishedFiles,
  replays: Map<string, number>,
) {
  try {
    const inputs = dictionary(request.headers.get("signature-input") ?? "");
    const signatures = dictionary(request.headers.get("signature") ?? "");
    for (const [label, input] of inputs) {
      const claim = claimedSigner(request, registry, label);
      if (!claim) continue;

      try {
        const end = input.indexOf(")");
        const covered: string[] =
          input.slice(1, end).match(/"[@a-z0-9_-]+"(?:;key="[a-z0-9_.*-]+")?/g) ?? [];
        if (input[0] !== "(" || covered.join(" ") !== input.slice(1, end).replace(/ +/g, " ")) {
          continue;
        }

        const parameters = parseParameters(input.slice(end + 1));
        const now = Date.now() / 1000;
        const { created, expires, keyid, tag, alg, nonce } = Object.fromEntries(parameters);
        const agentComponent = `"signature-agent";key="${label}"`;
        if (tag !== "web-bot-auth" || (alg !== undefined && alg !== "ed25519")) continue;
        if (typeof keyid !== "string" || typeof created !== "number" || typeof expires !== "number") {
          continue;
        }

        if (!Number.isSafeInteger(created) || !Number.isSafeInteger(expires)) continue;
        if (created > now + 30 || expires <= now) continue;
        if (expires <= created || new Set(covered).size !== covered.length) continue;
        if (nonce !== undefined && typeof nonce !== "string") continue;
        // Nested signatures need component-union checks, so leave those signatures unverified.
        if (covered.some((component) => /^"signature(?:-input)?"/.test(component))) continue;
        if (!covered.includes(`"@authority"`) && !covered.includes(`"@target-uri"`)) continue;
        if (!covered.includes(agentComponent) && !covered.includes(`"signature-agent"`)) continue;

        const jwks = await files.get(claim.directory) as { keys?: JsonWebKey[] };
        if (!Array.isArray(jwks.keys)) continue;

        for (const jwk of jwks.keys) {
          if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || !jwk.x) continue;
          if (jwk.use !== undefined && jwk.use !== "sig") continue;
          if (jwk.alg !== undefined && jwk.alg !== "EdDSA" && jwk.alg !== "ed25519") continue;
          const lifetime = jwk as JsonWebKey & { nbf?: number; exp?: number };
          if ((lifetime.nbf ?? -Infinity) > now || (lifetime.exp ?? Infinity) <= now) continue;
          if (await thumbprint(jwk) !== keyid) continue;

          const encoded = signatures.get(label);
          if (!encoded || !/^:[A-Za-z0-9+/]+={0,2}:$/.test(encoded)) continue;

          const base = covered.map((component) => `${component}: ${componentValue(request, component)}`);
          base.push(`"@signature-params": (${covered.join(" ")})${serialiseParameters(parameters)}`);
          const key = await crypto.subtle.importKey("jwk", jwk, "Ed25519", false, ["verify"]);
          const valid = await crypto.subtle.verify(
            "Ed25519", key, decodeBase64(encoded.slice(1, -1)), ENCODER.encode(base.join("\n")),
          );
          if (!valid) continue;

          for (const [replay, expiry] of replays) if (expiry <= now) replays.delete(replay);
          const replay = `${claim.directory}:${keyid}:${nonce ?? encoded}`;
          if (replays.has(replay) || replays.size >= MAX_REPLAYS) continue;

          replays.set(replay, expires);
          return claim.agent;
        }
      } catch {
        // A broken directory or unsupported signature must leave the request unverified.
      }
    }
  } catch {
    // Malformed structured fields cannot establish an identity.
  }
}

export function claimedSigner(request: Request, registry: RegistryAgent[], label?: string) {
  const header = request.headers.get("signature-agent") ?? "";
  if (header.length > 8192) return undefined;

  try {
    const claims = header.startsWith(`"`)
      ? new Map([[label ?? "sig", header]])
      : dictionary(header);
    for (const [name, value] of claims) {
      if (label && name !== label) continue;
      const address: unknown = JSON.parse(value);
      if (typeof address !== "string") continue;

      const url = new URL(address);
      if (url.protocol !== "https:" || url.username || url.password || url.hash) continue;
      for (const agent of registry) {
        if (!agent.verify.signatureAgent) continue;
        const registered = new URL(agent.verify.signatureAgent);
        const directory = registered.pathname === "/" && !registered.search
          ? new URL(DIRECTORY_PATH, registered).href
          : registered.href;
        if (url.href === registered.href || url.href === directory) return { agent, directory };
      }
    }
  } catch {
    return undefined;
  }
}

export async function thumbprint(jwk: JsonWebKey) {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x });
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", ENCODER.encode(canonical)));
  return btoa(String.fromCharCode(...digest)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function componentValue(request: Request, component: string) {
  const [, name, member] = /^"([^"]+)"(?:;key="([^"]+)")?$/.exec(component)!;
  const url = new URL(request.url);
  const derived: Record<string, string> = {
    "@authority": url.host,
    "@target-uri": `${url.origin}${url.pathname}${url.search}`,
    "@method": request.method,
    "@path": url.pathname,
    "@query": url.search || "?",
    "@scheme": url.protocol.slice(0, -1),
    "@request-target": `${url.pathname}${url.search}`,
  };
  if (name.startsWith("@")) {
    if (!(name in derived) || member) throw new Error(`unsupported signature component "${component}"`);
    return derived[name];
  }

  const header = request.headers.get(name);
  if (header === null) throw new Error(`missing signed header "${name}"`);
  if (!member) return header.trim();

  const value = dictionary(header).get(member);
  if (value === undefined) throw new Error(`missing signed dictionary member "${member}"`);
  return value;
}

function dictionary(header: string) {
  if (header.length > 8192) throw new Error("signature header exceeds 8192 characters");
  const members = new Map<string, string>();
  let quoted = false;
  let start = 0;
  for (let position = 0; position <= header.length; position++) {
    if (header[position] === "\\" && quoted) {
      position++;
      continue;
    }
    if (header[position] === `"`) quoted = !quoted;
    if ((header[position] !== "," || quoted) && position !== header.length) continue;

    const field = header.slice(start, position).trim();
    start = position + 1;
    if (!field) continue;
    const match = /^([a-z*][a-z0-9_.*-]*)=(.+)$/.exec(field);
    if (!match || members.has(match[1]) || quoted) throw new Error("invalid signature dictionary");
    members.set(match[1], match[2]);
  }
  return members;
}

function parseParameters(encoded: string) {
  const parameters = new Map<string, string | number | boolean>();
  let offset = 0;
  while (offset < encoded.length) {
    PARAMETER.lastIndex = offset;
    const match = PARAMETER.exec(encoded);
    if (!match || parameters.has(match[1])) throw new Error("invalid signature parameters");
    const encodedValue = match[2];
    let value: string | number | boolean = true;
    if (encodedValue !== undefined) {
      if (encodedValue[0] === `"`) value = JSON.parse(encodedValue);
      else if (encodedValue[0] === "?") value = encodedValue === "?1";
      else value = Number(encodedValue);
    }
    parameters.set(match[1], value);
    offset = PARAMETER.lastIndex;
  }
  return parameters;
}

function serialiseParameters(parameters: Map<string, string | number | boolean>) {
  return [...parameters].map(([name, value]) => {
    const encoded = typeof value === "string" ? JSON.stringify(value) : value === false ? "?0" : value;
    return `;${name}${value === true ? "" : `=${encoded}`}`;
  }).join("");
}

function decodeBase64(encoded: string) {
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
}
