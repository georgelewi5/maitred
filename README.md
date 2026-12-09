# maitred

The maître d' decides who gets a table.

Let good AI agents in, keep bad ones out. One command to set it up.

Maitred identifies an agent, checks your policy and adjusts access as its behaviour changes.
You keep the policy and registry in your own project. The library uses WebCrypto and fetch,
with no runtime dependencies. The CLI uses `@clack/prompts`.

## Set up


```sh
git clone https://github.com/georgelewi5/maitred.git
cd maitred
npm ci
npm run build
npm pack
```

From your website's directory, install the resulting tarball and run setup.

```sh
npm install /path/to/maitred/maitred-0.1.0.tgz
npx maitred init
```

Setup detects your framework, asks about categories, offers individual overrides and writes
`agents.json` and `agent-registry.json`. Commit both files with your website.
It prints a robots.txt block and a middleware example.

[Watch the recorded setup](docs/init.cast) with `asciinema play docs/init.cast`.
The recording uses the actual CLI from a local package build.

## Trust levels

| Level | Evidence |
| --- | --- |
| `signed` | An Ed25519 Web Bot Auth signature verified against the vendor's published keys. |
| `network` | A published IP range or forward-confirmed reverse DNS. |
| `claimed` | A known UA token or a recognised but unverified signing claim. |
| `unknown` | No recognised evidence. This may be a person or an unidentified agent. |

A signature establishes possession of a signing key. It does not establish a user's consent,
replace login, grant access to an account or authorise a transaction.

## Library

Put this shared setup in `access.ts`:

```ts
import { createBouncer } from "maitred";
import { parseRegistry } from "maitred/registry";
import policy from "./agents.json" with { type: "json" };
import registry from "./agent-registry.json" with { type: "json" };

export const bouncer = createBouncer(policy, { registry: parseRegistry(registry) });
```

Create one bouncer per application instance so quotas, replay records and reputation survive
between requests. Omitting `registry` uses the package's bundled registry.

```ts
const decision = await bouncer.check(request, clientIp);

if (decision.action === "deny") {
  return Response.json(decision, { status: 403 });
}

if (decision.action === "limit" && decision.retryAfter !== undefined) {
  return Response.json(decision, {
    status: 429,
    headers: { "retry-after": String(decision.retryAfter) },
  });
}
```

`limit` means a restricted allowance. Requests within it can proceed.
`retryAfter` appears when the allowance is exhausted and gives the wait in seconds.
The adapters handle these responses and serve `/.well-known/agent-policy.json`.
`bouncer.respond(request, clientIp)` returns a response to send, or `undefined` to continue.

Use `bouncer.report(agentId, "abuse")` for confirmed abuse, including a high rate of client errors.
Use `"ok"` for confirmed useful requests. The library cannot observe your application's later
responses, so you must feed those outcomes back yourself.
Automatic penalties and quotas are separate for each agent ID and trust level.
Explicit `report` feedback applies to every trust level for that agent.
No reputation is assigned to unknown visitors.

## Frameworks

Each example imports the shared bouncer above. Adjust the JSON import paths if your middleware
lives in another directory.

### Hono

```ts
import { Hono } from "hono";
import { hono } from "maitred/adapters/hono";
import { bouncer } from "./access.js";

const app = new Hono();
app.use("*", hono(bouncer));
app.get("/", (context) => context.text("The page is ready."));
export default app;
```

### Next.js

In `proxy.ts`:

```ts
import { next } from "maitred/adapters/next";
import { bouncer } from "./access.js";

export const proxy = next(bouncer);
```

For Next.js versions using `middleware.ts`, export `middleware` instead of `proxy`.

### Cloudflare Workers

```ts
import { workers } from "maitred/adapters/workers";
import { bouncer } from "./access.js";

export default {
  fetch: workers(bouncer, () => new Response("The page is ready.")),
};
```

The adapter passes your bindings and execution context through to the page function.

### Express

```ts
import express from "express";
import { express as agentAccess } from "maitred/adapters/express";
import { bouncer } from "./access.js";

const app = express();
app.use(agentAccess(bouncer));
app.get("/", (_request, response) => response.send("The page is ready."));
app.listen(3000);
```

Mount the adapter before your routes.

### IP addresses and DNS

The core never trusts forwarded IP headers automatically. Pass the actual client IP to
`check` or `respond`. Hono and Next.js accept an optional second argument that extracts a
trusted IP from a `Request`. Without it, those adapters use signatures and claims only.

Express uses the socket peer by default. Behind a proxy this is the proxy's IP.
Its optional extractor receives the Express request. Configure Express's trusted proxies
before using `request.ip`. The Workers adapter uses Cloudflare's `CF-Connecting-IP`.

On Node.js, import `nodeDns` from `maitred/node` and pass it as
`createBouncer(policy, { registry: parseRegistry(registry), dns: nodeDns })`.
DNS is skipped when that option is absent. The edge entry point imports no Node.js modules.
Preserve the original method, public URL and signature headers through your proxy.
Rewriting signed components makes verification fail.

## Policy

See [the complete example](examples/agents.json). Rules can use:

| Field | Meaning |
| --- | --- |
| `action` | `allow`, `limit` or `deny`. |
| `rate` | A positive count per `sec`, `min`, `hour` or `day`, such as `120/min`. |
| `minTrust` | Minimum accepted proof. Known agents default to `network`. |
| `methods` | Allowed uppercase HTTP methods. Omit to allow any method. |

Resolution is path restrictions, per-agent rule, category rule, then the trust check.
An agent override replaces its category rule. CLI edits preserve existing restrictions.
Unknown visitors default to `allow`. Known agents without a rule are allowed subject to
the default trust check.

`claimedButUnverified` defaults to `limit` and applies when proof falls below `minTrust`.
An unverified allowance has at most 20 requests per window, with a window of at least one minute.
Longer windows and smaller counts are preserved. Set `minTrust: "claimed"` deliberately
if a rule should accept a name without verification.

`paths.block` applies to every visitor, including unknown visitors.
`paths.agentsOnlyRead` applies only to identified agents and permits GET, HEAD and OPTIONS.
Paths are decoded and normalised before matching. `*` matches any path characters;
`/admin/*` also covers `/admin`. The public policy endpoint remains readable.

Reputation starts at 70 for signed agents, 60 for network-verified agents and 40 for claims.
It falls for blocked paths, exceeded quotas, ignored Retry-After responses and reported abuse.
Clean requests raise it slowly. Scores decay towards their starting value with
`reputation.halfLifeHours`, defaulting to 24 hours.

Below `throttleBelow`, the allowance is halved. Previously uncapped agents receive 60 requests
per minute. Below `denyBelow`, access is denied. Defaults are 40 and 15 respectively.

### robots.txt

`bouncer.robotsTxt()` returns groups for the registry's robots tokens and unknown crawlers.
Merge or replace overlapping groups in your existing robots.txt. No file is overwritten.
Robots directives cannot express signatures, methods, reputation or request quotas.
Google-Extended and Applebot-Extended are robots controls, never HTTP user-agent matches.

## CLI

```sh
npx maitred list --category search
npx maitred list --operator OpenAI
npx maitred allow search
npx maitred deny training
npx maitred limit perplexity-bot 20/min
npx maitred check https://your-site.invalid/ --as openai-chatgpt-agent
npx maitred check https://your-site.invalid/ --as openai-chatgpt-agent --signed-key ./test-key.json
npx maitred doctor https://your-site.invalid/
npx maitred update
```

The `.invalid` addresses above are reserved examples; use your own site.
Run commands in your website's directory. `check` simulates locally and does not visit the URL.
It can simulate an undetectable agent's policy; that does not make the agent detectable.
`--signed-key` accepts an Ed25519 private JWK file or inline JSON. It verifies a local test
signature and does not authenticate a vendor. Keep private keys outside your repository.

`doctor` validates your file, compares it with the site's policy endpoint and warns about
blocking Googlebot, blocking ordinary visitors or allowing training while blocking search.
Without a URL it asks interactively. A matching endpoint does not prove every route is protected.

`update` fetches the registry from this repository's GitHub raw URL, prints entry changes,
then refreshes vendor IP files and prints range counts.
It replaces `agent-registry.json` after validation. Range snapshots in `.maitred/ip-ranges.json`
are used for CLI diffs; serving instances fetch and cache vendor lists themselves.
Rebuild or restart your site after a registry update.
While this repository is private, provide a `GITHUB_TOKEN` or `GH_TOKEN` with read access.
It is sent only to the registry URL. Vendor failures retain prior range snapshots and produce
a non-zero exit status.

## What can't be detected

An agent running in somebody's browser can look exactly like that person.
Claude in Chrome and Comet therefore cannot be reliably blocked by this library.
Comet has no documented reliable UA token in the source used here; its entry is descriptive
and ordinary Comet traffic remains unknown.

Most crawlers do not sign requests. A copied user-agent string proves nothing, and a network
match identifies infrastructure rather than a person. An agent can omit its identifiers and
become unknown. Allowing humans means accepting that limit.

The registry has 30 sourced entries. Muse and Bytespider are omitted because vendor documentation
could not be established during this build. DuckAssistBot uses its documented IP list;
its bot page does not publish a signing origin. AgentCore's docs describe signing but do not
publish a stable origin, so that field is unset. Read each entry's `notes` before relying on it.
Manus's source is its live, vendor-hosted key directory.

Shopify's crawler signatures apply to a merchant's selected domain. They do not identify a
universal Shopify crawler or grant access to other stores. Reusable, precomputed signatures
are rejected on replay within a serving instance.

## Verification limits

The verifier implements the Ed25519 path from the October 2026 Web Bot Auth draft.
It accepts legacy quoted origins and dictionary members, including registered direct directory
URLs. Keys are selected by their SHA-256 JWK thumbprint, scoped to their directory.
Only registry-listed directories are fetched. Redirects, expired keys and expired signatures
are rejected. A future `created` time has 30 seconds of clock tolerance.

This is not a general RFC 9421 implementation. RSA, ECDSA, nested countersignatures,
query-parameter components and structured-field transforms are left unverified.
Ordinary headers, dictionary member keys and common derived URL components are supported.
Body digests are not independently checked; use application authentication and body-integrity
checks where actions or payloads need protection. Authority-only signatures do not bind a
method, path or body.

Published files have a five-second timeout and a one-MiB limit. Cache lifetimes are capped at
one day, with a 30-second backoff after failed reads. A failed refresh does not reuse expired keys.
Replay records, quotas and reputation are held in one instance's memory, reset on restart and
are not shared between workers or regions. Replay storage is bounded to 10,000 entries;
when full, further signatures remain unverified. This is not distributed bot management.
Optional log statistics were left out of this build.

## Contribute

Read [AGENTS.md](AGENTS.md) before changing code, and [CONTRIBUTING.md](CONTRIBUTING.md)
before adding an agent. Every entry needs a source owned by its operator.
Never infer a UA token, signing origin or range from a product name.

```sh
npm ci
npm run check
npm test
npm run build
```

Tests cover IETF Ed25519 vectors, replay and expiry, CIDRs, forward-confirmed DNS, policy
precedence, reputation, real Hono and Express integration, interactive setup and CLI commands.
See [the build notes](docs/build-notes.md) for line counts and departures from the brief.

## Related work

- [Web Bot Auth](https://datatracker.ietf.org/wg/webbotauth/about/) standardises verifiable
  automated traffic identities; this library applies the site's policy to them.
- [Visa Trusted Agent Protocol](https://developer.visa.com/capabilities/trusted-agent-protocol)
  carries agent and commerce trust signals; this library does not validate TAP.
- [Cloudflare bot management](https://developers.cloudflare.com/bots/) provides managed
  detection at Cloudflare's edge; this library runs in your application.
- [Akamai bot management](https://www.akamai.com/products/bot-manager) provides managed
  detection and mitigation; this library keeps the access policy with the site owner.
