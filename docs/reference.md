# Reference

## Policy

See [agents.json](../examples/agents.json) for a complete example.

Rules support `action` (`allow`, `limit`, `deny`), `rate` (`20/min`), `minTrust` and `methods`.
Rate units are `sec`, `min`, `hour` and `day`. Methods are uppercase.

Path blocks take precedence, then agent overrides, categories and the trust check.
An agent override replaces its category rule. Known bots default to minimum trust `network`.
Unknown visitors default to `allow`.

When proof falls below `minTrust`, `claimedButUnverified` applies: `limit` by default.
Unverified limits have at most 20 requests per window and a window of at least one minute.
Smaller counts and longer windows are preserved. Use `minTrust: "claimed"` to accept a name.

`paths.block` applies to everyone. `paths.agentsOnlyRead` permits identified bots to use only
GET, HEAD and OPTIONS. `*` matches any path characters; `/admin/*` also matches `/admin`.
The public policy endpoint stays readable.

`bouncer.check(request, clientIp)` returns a decision with `action`, `agent` and `reason`.
A `limit` decision can proceed unless it has `retryAfter`, the wait in seconds.
`respond` translates denials to HTTP 403 and exhausted limits to HTTP 429.

`bouncer.robotsTxt()` produces groups to merge into your robots.txt.
Robots directives cannot express trust checks or quotas.

## Behaviour

Scores start at 70 for signed bots, 60 for network matches and 40 for claims.
Blocked paths and exceeded quotas lower them; clean requests raise them slowly.
Scores decay towards their starting value, with a default half-life of 24 hours.
Below 40, allowances halve; below 15, access is denied.
Without an existing rate, throttled bots receive 60 requests per minute.
The example policy shows how to change these thresholds.

Call `bouncer.report(agentId, "abuse")` or `"ok"` for application feedback.
Report high client-error rates yourself; middleware cannot observe every later response.
Automatic scores and quotas are shared by agent ID and trust level within one instance.
Explicit reports affect all trust levels for that bot. Unknown visitors receive no score.

## CLI

`list` accepts `--category` and `--operator`. `allow` and `deny` accept an agent ID or category;
`limit` takes an agent ID and rate. Edits preserve existing restrictions.

`check <url> --as <id>` simulates locally, including agents without a detectable UA.
`--signed-key <jwk-file>` uses your private Ed25519 test key, without authenticating a vendor.
Keep private keys outside the repository.

`doctor [url]` compares your policy with the site's endpoint and flags a few common mistakes.
It cannot prove every route is protected.

`update` replaces `agent-registry.json` and prints vendor IP range changes.
Rebuild or restart afterwards. While the repo is private, supply `GITHUB_TOKEN` or `GH_TOKEN`
with read access. It is sent only to the registry URL.
Range snapshots in `.maitred` serve CLI diffs; serving instances fetch their own lists.
Failed range refreshes retain old snapshots and exit with an error.

## Verification

The verifier supports Ed25519, legacy and dictionary `Signature-Agent` headers, JWK
thumbprints, expiry and replay checks. It fetches only registered directories, without redirects.
Files have a five-second timeout and a one-MiB limit. Failed refreshes don't reuse expired keys.
Replay storage holds 10,000 records; when full, further signatures remain unverified.

Unsupported algorithms, nested signatures, query-parameter components and structured-field
transforms remain unverified. Body digests need application checks.
Authority-only signatures don't bind the method, path or body.
This implements a subset of RFC 9421; live vendor interoperability still needs testing.

State resets on restart and is separate across workers. A copied UA can affect other
unverified traffic claiming that bot; it cannot spend the verified bot's quota.

Registry notes record vendor-specific limits. Muse and Bytespider were omitted for lack of
established vendor documentation. DuckAssistBot has documented IP ranges, but no signing
origin in its source. AgentCore's signing origin is unset. Comet has no invented UA.
Manus cites its vendor-hosted key directory; Shopify's signatures are merchant-specific.
