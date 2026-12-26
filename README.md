# GhostAudit

GhostAudit finds clicks that do nothing, and clicks that say they worked when they didn't.

It finds the buttons and links on the routes you declare, clicks each one in a real Chromium from a known state, and records what actually happened: requests, errors, notifications, spinners, navigation, downloads, DOM changes and, in deep mode, the database. It compares that evidence with what the source code says the control can reach. Then it reports findings such as *"Save shows 'Saved' while the request returned HTTP 500"* together with the evidence, how sure it is, and what it could not see.

It is deterministic and runs offline. No LLM decides anything, and no data is canned. Every number in a report comes from the run that wrote it.

> **Scope.** Runtime scans only run against an app you explicitly opt in (`"mode": "disposable-fixture"`) on a loopback origin. Deep mode only resets stores it can prove are disposable fixtures. Static scans need no browser and no running app.

## Quickstart

Requirements: Node.js 22.5+ and npm. The first install needs network access. Docker is not needed.

```bash
npm ci
npm run setup          # Playwright Chromium (Linux CI: npm run setup -- --with-deps)
npm run audit:demo     # build the Next.js demo → start on 127.0.0.1 → deep scan → report → stop
npm run audit:fixed    # the same, with the developer repair applied: the findings disappear
```

Each audit prints `artifacts/<run-id>/index.html`, a self-contained report you can open from disk.

### In your own project

The CLI is packaged as `ghostaudit` (bin `dist/ghostaudit.mjs`). It is not published to a registry yet. Build a tarball with `npm run build && npm pack` and install that. Inside this repository, `npm run ghostaudit -- <command>` runs the CLI from source.

```bash
npx ghostaudit init                  # writes ghost.config.json (static mode)
npx ghostaudit doctor                # Node, Chromium, config, app reachability
npx ghostaudit scan                  # static: source analysis only, no browser
npx ghostaudit scan --mode browser   # after opting in: real clicks, no server reset, allow-listed controls only
npx ghostaudit scan --mode deep      # with a storage adapter: verified reset before every attempt
```

| Command | Purpose |
|---|---|
| `init`, `doctor` | Starter config; environment and config checks. |
| `scan [--mode static\|browser\|deep]` | Run a scan. `--format json,html,md,sarif`, `--json` summary on stdout, `--compare <baseline>`, `--fail-on none\|findings\|new-findings`. |
| `baseline create --from <run> --out <file>` | Freeze a run's findings. Never overwrites without `--replace`. |
| `compare <base> <head>` | new / persistent / resolved / regressed / unverified. |
| `report --from <run>` | Re-export HTML, Markdown or SARIF into `<run>/export` (the original is never rewritten). |
| `dashboard` | Local web UI on 127.0.0.1 with a session token. |
| `pr-comment`, `notify` | Render a PR comment body or Slack/Discord payloads. Dry run unless explicitly sent. |

**Exit codes:** `0` the scan completed (findings alone never fail), `1` a policy was violated, `2` invalid input or incomplete run. `2` takes precedence over `1`.

## What it finds

Ten rules, each with positive, negative and ambiguous unit tests, plus a real browser reproduction. Details are in [docs/rules.md](docs/rules.md).

| Rule | Finding | What it means |
|---|---|---|
| GA001 | Inert interaction | Nothing observable happened, and the source has no binding or an empty one |
| GA002 | Possible runtime execution gap | The handler can reach an effect that never ran (for example an early return) |
| GA003 | Failed operation | A request caused by the click failed |
| GA004 | Apparent false success | A success message appeared while a request failed |
| GA005 | Persistence mismatch | The UI state disagrees with the stored state (declared persist expectation) |
| GA006 | Unresolved loading state | A busy indicator never resolves |
| GA007 | Possible duplicate submission | One click sent equivalent mutations twice |
| GA008 | Runtime exception | The click threw a page error |
| GA009 | Unexpected navigation | The click went somewhere outside the declared allow-list |
| GA010 | Success response without the expected write | A mutation succeeded but the declared write never happened |

Each control gets one primary finding, chosen by precedence. Other matching rules are listed as related signals. Findings are separate from the per-control verdict (`src/verdict.mjs`, the single classifier): *likely inert*, *possible runtime gap*, *error observed*, *effect observed*, *review*, *inconclusive*.

## What the demo shows

`demo/` is a small Next.js App Router task board, seeded and labelled as a test fixture. On `/tasks`:

| Control | Broken fixture | Report |
|---|---|---|
| Export CSV | `type="button"` with no binding | GA001, likely inert |
| Sync tasks | A guard returns before a real `fetch` | GA002, possible runtime gap |
| Save preferences | Route returns 500 while the UI says "Preferences saved" | GA004, error observed |
| View details · Mark complete · Download sample · Help | Real effects | Effect observed (drawer, store delta, download, navigation) |
| Invite · Delete task | Disabled · destructive label | Excluded, never clicked |
| Refresh preview | Callback passed through a prop, no effect | Review |

`demo-repair/` is a developer repair, not an automatic fix. With it applied, all three findings disappear because their evidence changes. Test ids, labels and config stay the same. The expected answers live only in `tests/e2e/verify.ts`.

`examples/taskpad/` is a second app: plain Node, no framework. It reproduces GA003–GA010, each next to a look-alike negative (delayed write, no-op save, documented retry, background polling failure, quick spinner, allowed navigation, local toggle). It can run in deep mode (`fixture-json` or `postgres`) and in browser mode: `npm run audit:taskpad -- --mode deep|browser`.

A sample report from a real run is in [docs/sample-report/](docs/sample-report/index.html). A five-minute walkthrough is in [docs/demo.md](docs/demo.md).

## Architecture

```
src/
  config.ts            strict config validation, scanMode resolution, opt-in checks
  analyzer/source.ts   ts-morph: JSX controls, handler resolution (depth 3), sinks, guards, route scopes
  scanner/run.ts       engine: modes, discovery, exploration (BFS), form journeys, cancellation
  scanner/probe.ts     one attempt: fresh context, baseline, click, sensors, expectation checks
  scanner/adapters/    fixture-json, postgres; capability contract
  verdict.mjs          the single classifier
  correlate.ts         runtime ↔ source matching, repro steps
  rules/               GA001–GA010 (pure), registry, precedence, trace
  fingerprint.ts       fp1: project · route template · control key · rule
  compare.ts           baselines, compare states, policy gate
  report/              versioned reader (v1 migration), HTML renderer, atomic writer
  export/              Markdown, SARIF 2.1.0
  automation/          PR comment, notifications, repair explanations, offline AI mock
  dashboard/           loopback server, SQLite index
  cli/                 ghostaudit CLI, demo and Taskpad runners
dashboard-ui/          React + Vite + Tailwind dashboard
demo/, demo-repair/    Next.js fixture and its repair overlay
examples/              Taskpad, Next.js integration templates, Postgres schema
tests/                 unit (node:test), e2e/verify.ts, e2e/postgres.ts, dashboard/ui.ts
benchmarks/            manifest, review sheet, precision/recall
```

The scanner never imports the fixtures, the repair or the tests. Every presentation layer reads only `report.json` (`ghostaudit.report/2`). More in [docs/architecture.md](docs/architecture.md).

## Supported subset

- **Static analysis:** TS/JS with JSX via ts-morph. It follows `onClick` handlers through local and imported functions up to depth 3. Sinks: fetch, axios, Supabase, server actions, router and location navigation, `window.open`, form submit. Prop callbacks, `addEventListener` and runtime-built handlers are reported as unresolved. See [docs/frameworks.md](docs/frameworks.md).
- **Runtime:** any app served on loopback with a readiness marker. Deep mode also needs a handshake endpoint and a store an adapter can reset.
- **Storage adapters:** `fixture-json` and `postgres` (loopback, identity marker table), both verified. The Docker Compose example and the local Supabase profile are documented but **unverified**.
- **Interactions:** single clicks; approved form journeys (fill, check, select, then submit); controls revealed by other clicks, up to exploration depth 2. No drag, hover menus or keyboard-only actions.
- **Blind spots:** effects slower than `windowMs`, background jobs, server-to-server calls, toasts without live regions, clipboard contents. See [docs/limitations.md](docs/limitations.md).

## Reset protocol (deep mode)

1. Before overwriting anything, the adapter proves the target is the opted-in fixture. For fixture-json: a `ghostaudit-*` directory in the OS temp dir whose `db.json` carries the seed identity. For postgres: a loopback host and a `ghostaudit_fixture` row with the same identity.
2. It restores the seed: an atomic file rename, or one transaction that truncates the configured tables and inserts the seed rows.
3. It reads the store back and compares canonical digests (sorted keys, volatile keys removed). A mismatch stops the run with exit `2` and a partial report.
4. This happens before discovery and before **every** attempt. Each attempt records the seed digest, the observed digest, whether it was verified, and the time taken.
5. A fresh browser context per attempt clears cookies, storage and caches. External origins are blocked.

Browser mode has no reset, which is why it probes only `interactions.allow` controls and lowers the confidence of state-dependent rules.

## Configuration

Every key, with defaults, expectations, policy and suppressions, is in [docs/config.md](docs/config.md). A minimal browser-mode opt-in:

```json
{
  "project": "my-app",
  "scanMode": "browser",
  "mode": "disposable-fixture",
  "origin": "http://127.0.0.1:3000",
  "routes": ["/", "/settings"],
  "sourceRoot": "./src",
  "readySelector": "[data-audit-ready=true]",
  "interactions": { "allow": ["[data-testid^=nav-]", "[data-testid=refresh]"] }
}
```

Unknown keys are errors. Legacy configs (with `mode` and `adapter` but no `scanMode`) keep running as deep scans. To scan the demo while it is already running: `npm run fixture:start` in one terminal, then `npm run scan -- --config ghost.config.json --env-file .ghost/fixture.env` in another.

To make your own app deep-scannable, see [docs/adapters.md](docs/adapters.md) and [examples/nextjs-integration/](examples/nextjs-integration/).

## Extension example

Sinks are recognised in one place: `SourceAnalyzer.classifyCall` in `src/analyzer/source.ts`. To treat a project's own API client (`api.post(...)`) as a network sink:

```ts
// inside classifyCall, next to the axios rule
if (root === 'api' && Node.isPropertyAccessExpression(callee) && ['get', 'post', 'put', 'patch', 'delete'].includes(callee.getName())) {
  return this.sink(call, st, 'api client request')
}
```

Add a case to `tests/analyzer.test.ts`. New rules and adapters are covered in [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/adapters.md](docs/adapters.md).

## CI

```bash
npx ghostaudit baseline create --from ghostaudit-reports/<run> --out ghostaudit.baseline.json   # on main
npx ghostaudit scan --compare ghostaudit.baseline.json --fail-on new-findings --format json,html,md,sarif   # on PRs
```

The workflows in `.github/workflows/`:

- `ghostaudit.yml` is this repository's CI: check, verify, dashboard tests and pack smoke, plus a Postgres job. Reports are uploaded even on failure.
- `ghostaudit-reusable.yml` is for adopting projects.
- `ghostaudit-scheduled.yml` is an opt-in scheduled scan.

Seeded findings are expected and do not fail `verify`. Details in [docs/ci.md](docs/ci.md).

## Development

| Command | What it runs |
|---|---|
| `npm run check` | TypeScript (engine and dashboard) and unit tests |
| `npm run verify` | End-to-end suite: production builds, real browser scans, CLI exit codes, report UI |
| `npm run build` | CLI bundle (`dist/ghostaudit.mjs`) and dashboard UI |
| `npm run dashboard:test` | Dashboard in Chromium at 390, 768 and 1440 px, with screenshots and a GIF |
| `npm run pack:smoke` | `npm pack`, then install into a fresh project and run the CLI there |
| `npm run verify:postgres` | Deep scan against a disposable Postgres cluster (`GHOSTAUDIT_PG_BIN`) |
| `npm run bench` | Benchmark review sheet and seeded agreement ([BENCHMARKS.md](BENCHMARKS.md)) |

## Troubleshooting

- **`Chromium could not start`**: run `npm run setup` (Linux: `-- --with-deps`). Run `ghostaudit doctor` to see what is missing.
- **`port … is already in use`**: GhostAudit never stops processes it did not start. Pass `--port`.
- **`fixture handshake: nonce mismatch`**: the running app has a different nonce. Restart it and use the new env file.
- **`deep mode needs a storage adapter` / `requires adapter capabilities`**: no adapter is configured, or it cannot reset and verify. Use browser mode, or configure a real adapter.
- **`baseline … already exists`**: baselines are never replaced silently. Pass `--replace` on purpose.
- **Everything is Inconclusive**: open an attempt's *Failures*. Usually `readySelector` never appears, or a control cannot be re-located uniquely.
- **Many Review results**: background polling or timers during the baseline. Add telemetry paths to `ignoreRequests`.
- **`next build failed`**: the last 40 lines are printed. Delete `.ghost/builds/` to force a clean build.

## Project status

Version 0.2.0, prepared locally and not published. **No license has been selected yet.** That is the owner's decision (see [docs/release-checklist.md](docs/release-checklist.md)). Security: [SECURITY.md](SECURITY.md). Changes: [CHANGELOG.md](CHANGELOG.md).
