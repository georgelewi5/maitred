# Contributing

Read [AGENTS.md](AGENTS.md) before writing code.

## Add an agent

Edit `registry/agents.json` and open a pull request.
Use a stable, lowercase ID with hyphens. Keep existing IDs stable so policies still apply.

Each entry needs:

- `id`, `operator` and `name`.
- A category: `training`, `search`, `user-fetch`, `browser-agent` or `crawler`.
- `ua`: the vendor-documented token, or `null`.
- `verify.signatureAgent`: the documented HTTPS signing origin or exact directory URL, or `null`.
- `verify.ipRanges`: the vendor's published range URL, or `null`.
- `verify.rdns`: the vendor's documented reverse-DNS suffix, or `null`.
- `robotsToken`: the documented robots.txt token, or `null`.
- `acts`: whether the agent can submit forms or take other actions.
- `source`: an HTTPS URL owned by the operator that documents the entry.
- `notes` when a limitation or vendor inconsistency needs explaining.

Link the vendor source in the PR and explain which fields it establishes.
A vendor-hosted key directory can establish a signing key when narrative documentation is
unavailable; say so in `notes`. Do not use a third-party bot list as the only source.
Leave unproven fields `null`. Remove entries whose provenance cannot be established.

Keep robots-only controls separate from HTTP user agents.
Do not invent tokens for agents in a person's browser.
Do not turn merchant-scoped credentials into a universal identity.

For signing entries, check the live directory as well as the docs. It must serve a JWKS over
HTTPS without a redirect. The current verifier supports Ed25519. Its `keyid` must be the public
key's SHA-256 JWK thumbprint, including when the directory omits `kid`.
Origins use `/.well-known/http-message-signatures-directory`; full URLs must match exactly.

Range files use a `prefixes` array with `ipv4Prefix` or `ipv6Prefix` in each entry.
Single IPs and CIDRs are accepted. Amazon's HTML-wrapped JSON is also supported.
Add a behaviour test for any different vendor format before recording its URL.
Reverse DNS is always confirmed forwards, with a hostname suffix boundary check.

## Check the change

```sh
npm ci
npm run check
npm test
npm run build
```

Validation rejects missing sources, duplicate IDs and malformed identification fields.
Source ownership and whether a document supports a claim still need human review.
Keep fixtures small and test through exported functions.
Use reserved `.test` or `.invalid` domains and documentation IP ranges in tests.
Never commit private keys or live credentials.

Make one logical change per commit. Use a sentence-case outcome without a prefix or full stop.
Include changed source files' line counts and explain any departure from the brief.
