# maitred

The maître d' decides which agent gets a table.

A small TypeScript library for choosing which bots can visit your site.
Block training crawlers, welcome search bots, limit the rest.
Your rules live in `agents.json`.

## Try it


```sh
git clone https://github.com/georgelewi5/maitred.git
cd maitred
npm ci
npm pack
```

In your website's directory:

```sh
npm install /path/to/maitred/maitred-0.1.0.tgz
npx maitred init
```

Setup writes your policy and registry, then prints the middleware and robots.txt snippets.
[Watch a setup recording](docs/init.cast) with `asciinema play docs/init.cast`.

## Use it

```ts
import { createBouncer } from "maitred";
import { parseRegistry } from "maitred/registry";
import policy from "./agents.json" with { type: "json" };
import registry from "./agent-registry.json" with { type: "json" };

export const bouncer = createBouncer(policy, { registry: parseRegistry(registry) });
```

Create it once. Pass it to a [Hono, Next.js, Workers or Express adapter](docs/adapters.md),
or call `bouncer.respond(request, clientIp)`. Send its response if present; otherwise continue.
Adapters also serve `/.well-known/agent-policy.json`.

```sh
npx maitred list --operator OpenAI
npx maitred deny training
npx maitred allow search
npx maitred limit perplexity-bot 20/min
npx maitred check https://your-site.invalid/ --as openai-chatgpt-agent
npx maitred doctor https://your-site.invalid/
npx maitred update
```

Use your own site URL. `check` is a local simulation.
See the [policy example](examples/agents.json) and [reference](docs/reference.md).

## Who's at the door?

| Trust | Evidence |
| --- | --- |
| `signed` | A verified Ed25519 Web Bot Auth signature. |
| `network` | Published IP ranges or forward-confirmed reverse DNS. |
| `claimed` | A recognised name without proof. |
| `unknown` | No recognised identity. |

Humans and unidentified bots are allowed by default. Bots can hide their names;
agents inside someone's browser can look exactly like that person.
This project only controls traffic it recognises.

Counters, replay records and reputation live in memory, separately in each instance.
Reputation is a simple heuristic. Signatures identify a key; they don't grant account access.
See the reference for verification limits.

## Contribute

The registry has 30 entries, each with a vendor source. To add one, read
[CONTRIBUTING.md](CONTRIBUTING.md). To work on the code, read [AGENTS.md](AGENTS.md).

```sh
npm run check
npm test
npm run build
```
