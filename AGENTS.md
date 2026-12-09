# How to write this code

Read this before anything else.

Write this the way George writes code. It should read like one person built it by hand,
carefully, over a few evenings. If a line would look out of place in a small, well-kept
open-source repo, don't write it.

## Shape

- Small files that each do one thing. Exported functions at the top, private helpers below.
- Guard clauses and early returns. Leave a blank line after each guard block.
- Keep code simple and avoid heavy nesting. Prefer straightforward constructs, such as
  `for` loops and `switch` statements, over alternatives chosen just to make code shorter.
- Prefer plain functions and plain data. Use a class only where state genuinely lives,
  such as a cache. Exactly the traits and interfaces the spec names, nothing speculative.
- Model decisions as discriminated unions:
  `type Decision = { action: "allow" } | { action: "deny"; reason: string } | ...`
- Constants in SCREAMING_CASE near the top of the file. Long messages built from a joined
  array of sentences.
- Name things after what they are in the domain (`keyDirectory`, `trustLevel`, `bid`),
  not after patterns (`Manager`, `Handler`, `Service`, `Util`, `Helper`, `Processor`).
- Use descriptive names for variables, parameters and API endpoints. Optimise for
  comprehension by humans and LLMs. Prefer `wait_until_save_completes` over `waittrue`.

## Principles

- Build functionality when it is needed. Avoid speculative features and abstractions.
- Extract shared patterns after the second duplication, not before. Wait for concrete
  repetition before introducing an abstraction.
- Fail fast. Detect invalid states early and provide clear, actionable errors.
- Write the obvious solution. Optimise only when needed.
- Remove unused, obsolete and redundant code within the scope of the work.

## Comments

- Almost none. Code should explain itself through names.
- When something is genuinely surprising, write one short paragraph explaining why,
  like a note to a colleague. For example: "Google sends Signature-Agent in dictionary
  form while OpenAI sends a plain string, so accept both before looking up the key directory."
- Never use section banners, "// Step 1", comments restating the code, JSDoc on every
  function, `@param` lists for obvious arguments, TODOs left behind, or commented-out code.

## Text

- British spelling everywhere: behaviour, initialise, serialise, licence as a noun.
- User-facing messages are full, friendly sentences ending in a full stop. For example:
  "This agent hasn't proven who it is, so it's limited to 20 requests a minute."
- Developer errors are short and specific:
  `invalid rate "30/mins", expected e.g. "30/min"`.
- No emoji in code, logs, CLI output or docs. No exclamation marks.
- README voice: plain, direct, confident. Short paragraphs. Explain what it does, why it
  exists, how to use it, and its limits honestly.
- No "blazing fast", "seamless", "powerful", "robust", "leverage", "unlock", "supercharge",
  or "effortlessly".

## Avoid generated-code habits

- Defensive checks for things the types already guarantee.
- Wrapping every call in try/catch. Catch only where you can do something useful.
- Config options nobody asked for. Feature flags. Plugin systems beyond the spec.
- Redundant type annotations where inference is obvious.
- Generic names such as `data`, `result`, `item`, `obj`, `handleX`, or `processY`.
- Logging on every line. Log decisions and failures, nothing else.
- Perfectly uniform files following the same template. Let each file be the shape its job needs.
- Tests asserting implementation details or mocking everything. Test behaviour through
  public functions, with a few well-chosen cases each.
- Fake benchmark numbers, placeholder URLs that look real, or invented registry entries.

## Formatting

- TypeScript: double quotes, semicolons, trailing commas, 2-space indent.
- Rust: rustfmt defaults.
- Lines up to about 100 characters. Break long signatures one parameter per line.
- ESM imports with explicit `.js` extensions in TypeScript.

## Commits

- One logical change per commit. Commit as you go; don't batch everything at the end.
- Messages are plain-English sentences describing the outcome, sentence case, no prefix,
  no full stop. Examples:
  - "Verify Web Bot Auth signatures against cached key directories"
  - "Fall back to the next bid when a judge rejects the answer"
  - "Let site owners pick agents by category in the init flow"
  - "Keep unverified agents limited even when they claim a known user agent"
- Never use "feat:", "chore:", "refactor:", "Initial commit", "Update file", "Fix bug",
  "Add comprehensive...", or "Implement robust...".

## Before finishing

- Re-read every file top to bottom as a reviewer. Delete anything that isn't pulling its weight.
- Check the line budget and report the count per file.
- If the spec forced something clunky, say so plainly rather than hiding it.

## Email approval

Before sending any email, show the user the complete final draft and all recipients
(To, Cc and Bcc), then wait for explicit approval of that specific email. A general
request to respond by email only authorises preparing the draft.
