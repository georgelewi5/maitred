# Adapters

Each example uses the `bouncer` from the README's shared setup.

## Hono

```ts
import { hono } from "maitred/adapters/hono";
import { bouncer } from "./access.js";

app.use("*", hono(bouncer));
```

## Next.js

In `proxy.ts`:

```ts
import { next } from "maitred/adapters/next";
import { bouncer } from "./access.js";

export const proxy = next(bouncer);
```

For versions using `middleware.ts`, export `middleware`.

## Cloudflare Workers

```ts
import { workers } from "maitred/adapters/workers";
import { bouncer } from "./access.js";

export default { fetch: workers(bouncer, fetchPage) };
```

`fetchPage` is your page function. It receives the request, bindings and execution context.

## Express

```ts
import { express } from "maitred/adapters/express";
import { bouncer } from "./access.js";

app.use(express(bouncer));
```

Mount it before your routes.

## Client IPs

Hono and Next.js accept an optional second argument: `(request: Request) => clientIp`.
Express defaults to the socket peer; its extractor receives the Express request.
Workers uses Cloudflare's `CF-Connecting-IP`.

Only read forwarded headers from a proxy you trust. Hono and Next.js skip network
verification unless you provide an IP.
For DNS, pass `dns: nodeDns` after importing `nodeDns` from `maitred/node`.
Preserve the public URL, method and headers through proxies so signatures still match.
