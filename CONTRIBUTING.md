# Contributing

Read [AGENTS.md](AGENTS.md).

To add a bot, copy a similar entry in `registry/agents.json` and open a pull request.
Keep its ID stable and include a vendor-owned `source` URL supporting the fields you fill in.
Leave anything unproven `null`. Explain quirks in `notes`.

Keep robots controls separate from user-agent tokens. Don't invent identifiers for browser
agents, or treat merchant-specific signing keys as a universal identity.
Check signing directories and IP lists against their documented formats.

```sh
npm run check
npm test
npm run build
```

Test behaviour through public functions. Use reserved domains and documentation IP ranges.
Never commit credentials. Keep each commit to one change, with a plain-English message.
