# Working on maitred

- Use British English. Keep documentation short and direct.
- Write small files with exported functions first and private functions below.
- Prefer plain functions and data. Use classes for state, such as a cache.
- Use guard clauses and leave a blank line after guard blocks.
- Keep branches and loops straightforward. Model decisions as discriminated unions.
- Name things after the domain. Avoid generic names and pattern names such as `Manager`.
- Keep constants near the top in SCREAMING_CASE.
- Build only what is needed. Extract shared code after repetition appears.
- Reject invalid input early. Catch errors where recovery is possible.
- Delete unused code. Avoid redundant types and checks the types already guarantee.
- Comment only to explain surprising behaviour or vendor quirks.
- User-facing messages are full sentences. Developer errors are short and specific.
- No emoji, exclamation marks, promotional language or invented claims.
- TypeScript uses double quotes, semicolons, trailing commas and two-space indentation.
- Keep lines around 100 characters and use explicit `.js` extensions in ESM imports.

## Checks

```sh
npm run check
npm test
npm run build
```

Test behaviour through public functions. Use a few well-chosen cases and real integrations
where practical. Re-read changed files and report their line counts before finishing.

## Commits

Commit one logical change at a time. Use plain sentence-case messages describing the outcome,
without prefixes or a final full stop.
