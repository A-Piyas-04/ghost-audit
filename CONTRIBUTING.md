# Contributing

## Setup

```bash
npm ci
npm run setup     # Playwright Chromium
npm run check     # types (engine + dashboard) and unit tests
npm run verify    # real end-to-end suite (builds the demo, runs browser scans; ~7 min)
```

Optional: `npm run build && npm run dashboard:test` (dashboard), `npm run pack:smoke` (installs the packed CLI into a fresh project), `GHOSTAUDIT_PG_BIN=<postgres bin dir> npm run verify:postgres`.

## Ground rules

- **Evidence or nothing.** Every finding must come from recorded evidence in a real run. Do not add canned data, hardcoded fixture answers or scores that are not derived from evidence.
- **The scanner stays independent.** Nothing in `src/` may reference `demo/`, `demo-repair/`, `examples/` or test expectations. Fixture knowledge belongs in configs and tests.
- **`src/verdict.mjs` is the single classifier.** Changing it needs tests in `tests/verdict.test.mjs`.
- **Never weaken a test to make it pass.** If a check is wrong, explain why in the PR.
- **Reports are history.** Never change how existing `report.json` files are read without a migration and a test.

## Adding a rule

1. Add the rule to `src/rules/registry.ts` (id, version, title, severity, precedence, descriptions, repair hint) and its pure logic to `src/rules/evaluate.ts`.
2. Add positive, negative and ambiguous tests to `tests/rules.test.ts`.
3. Add a real browser reproduction: a control in `examples/taskpad/server.mjs` (with a paired negative) and an assertion in `tests/e2e/verify.ts` section [10].
4. Add a benchmark case to `benchmarks/manifest.json` and regenerate the rules doc with `npm run docs:rules`.
5. Bump the rule version when you change what an existing rule matches.

## Pull requests

Describe what changed, how you verified it (commands and results), and what you could not verify. Keep generated files (`artifacts/`, `verify-artifacts/`, `dist/`, `.ghost/`) out of commits.
