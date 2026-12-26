# GhostAudit

GhostAudit is a QA automation tool. It finds clicks that have no observable effect in a controlled local Next.js app.

It finds every visible button and link on the routes you declare. It clicks each one once, starting from a clean seeded state, and records what the browser and the fixture store actually did. It then compares that evidence with what the source code says the control can reach. The output is a JSON report and an offline HTML report for a developer to review.

GhostAudit does not know what any button is *supposed* to do. It flags controls where nothing observable happened, or where something failed, and it says how sure it is.

> **Scope.** The scanner only runs against an explicitly opted-in **disposable local fixture**. That means a loopback origin, a per-run handshake nonce and a JSON store in a temp directory. It never touches real data, remote databases or external services.

## Quickstart

Requirements: Node.js 22+, npm, and network access for the first install. Docker is not used.

```bash
npm ci                 # pinned dependencies (lockfile)
npm run setup          # downloads the Playwright Chromium build that matches the lockfile
npm run audit:demo     # build demo → start on 127.0.0.1:3417 → scan → render → stop
npm run audit:fixed    # the same, with the developer repair overlay applied
```

Each audit prints the report path, for example `artifacts/<run-id>/index.html`. Open it straight from disk; it needs no server. The pointer files `artifacts/latest-broken.txt` and `artifacts/latest-fixed.txt` name the newest run of each variant.

| Command | What it does |
| --- | --- |
| `npm run setup` | Installs Chromium for Playwright. On Linux CI, `npm run setup -- --with-deps` also installs system libraries. |
| `npm run audit:demo` | Builds the production demo (or reuses a build whose source hash matches), starts it on loopback with a fresh store and nonce, waits for the handshake, scans, renders and shuts down. Flags: `--port`, `--reverse-order`, `--fail-on findings`. |
| `npm run audit:fixed` | The same against the repaired fixture (`demo-repair/` overlaid on `demo/`). |
| `npm run scan -- --config ghost.config.json` | Scans a fixture that is **already running**. See [Standalone scan](#standalone-scan). |
| `npm run fixture:start` | Starts the demo fixture for a standalone scan and writes `.ghost/fixture.env`. |
| `npm run render -- artifacts/<run-id>` | Re-renders `index.html` from an existing `report.json`. |
| `npm run check` | Runs the TypeScript type check and the unit tests. |
| `npm run verify` | Runs the real end-to-end regression suite: CLI subprocesses, production builds, report UI in Chromium. |

**Exit codes** (for `scan`, `audit:demo` and `audit:fixed`):

- `0`: the scan completed. This holds even when there are findings.
- `1`: `--fail-on findings` was given and at least one headline finding exists.
- `2`: infrastructure was invalid or the run is incomplete. Examples: bad config, failed handshake, reset failure, occupied port, missing browser. A partial report is still written when the run got far enough to have an output directory.

## What the demo shows

`demo/` is a small task board for a fictional clinic project, built with the Next App Router and route handlers. It is seeded and labelled as a controlled test fixture. On `/tasks`, the expected outcomes are:

| Control | Implementation in the broken fixture | Report |
| --- | --- | --- |
| Export CSV | `type="button"` with no binding | **Likely inert** after two probes |
| Sync tasks | A guard returns before a real `fetch` because the integration is disabled | **Possible runtime gap** after two probes |
| Save preferences | Route returns 500 while the UI shows "Preferences saved" | **Error observed**, with the status |
| View details | Opens a React drawer | Effect observed |
| Mark complete | PATCH persists `status` | Effect observed, with field delta `tasks[T-104].status` |
| Download sample | Blob download, no HTTP | Effect observed (download event) |
| Help | Native link to `/help` | Effect observed (URL change) |
| Invite | Disabled | Skipped: `disabled` |
| Delete task | Destructive label | Skipped: `policy-destructive` (never clicked) |
| Refresh preview | Callback passed through a prop, no effect | **Review** |

`npm run audit:fixed` applies `demo-repair/`, which is a developer repair, not an automatic fix:

- Export now downloads a real CSV of the seeded tasks.
- The sync integration is enabled and the route returns a real response.
- The preferences route reads the payload shape the panel actually posts.

The test IDs, labels and scanner config are unchanged. The three findings disappear because their evidence changes. Refresh preview stays in Review.

These expected answers live only in `tests/e2e/verify.ts`. The scanner, config and renderer contain no labels, selectors or fixture imports used for classification.

## Architecture

```
src/
  model.ts               versioned report schema (ghostaudit.report/1), shared by CLI and renderer
  verdict.mjs            the single classifier (supplied) + verdict.d.mts declarations
  config.ts              config parsing, loopback/route/mode validation → InfraError (exit 2)
  analyzer/source.ts     ts-morph: JSX control index, binding resolution, sink reachability, route scopes
  correlate.ts           runtime↔source matching, verdict(), plain-language statements, repro steps
  scanner/
    run.ts               handshake → source index → discovery → probes → correlation → report
    probe.ts             one isolated attempt (reset, fresh context, baseline, click, observe, evidence)
    summarize.ts         pure: observation → {complete, effect, error, ambiguous} for verdict.mjs
    inpage.ts            serialized in-page code: inventory, semantic snapshot, MutationObserver
    adapters/fixtureJson.ts  disposable JSON store: identity check, atomic reset, digest, field diff
  report/                render.ts (escaped HTML), style.ts, client.ts (small vanilla JS), write.ts (atomic)
  fixture/               demo-only harness: build copies, server lifecycle, one-command audit
  cli/                   scan, audit-demo, fixture-start, render
demo/                    Next.js fixture (the broken variant)
demo-repair/             developer repair overlay for the fixed variant
tests/                   unit tests (node:test) and e2e/verify.ts
```

The scanner (`src/scanner`, `src/analyzer`, `src/correlate.ts`) never imports `src/fixture`, the demo or the tests. The renderer depends only on `model.ts`, so a future React UI can read the same `report.json`.

### Browser loop (per control, per attempt)

1. **Reset.** Write the seed into the disposable store atomically, read it back and verify the canonical digest. A mismatch stops the run.
2. **Isolate.** Open a fresh Chromium context with service workers blocked. Every request to another origin is aborted and logged as `blocked`. Popups that leave the origin are closed.
3. **Load.** Open the route and wait for the `readySelector`, which marks real hydration. Check the landed URL. Re-locate the control by unique `data-testid`, or else by unique role plus accessible name. It never locates by index.
4. **Baseline.** Record a quiet baseline (`baselineMs`), then capture the URL, a semantic UI snapshot, a store snapshot and a screenshot.
5. **Click.** Click once, with no `force` and a bounded actionability timeout. Observe for the whole `windowMs`. The sensors are: same-origin fetch/XHR with status, request failures, page exceptions, console errors, URL changes, dialogs (dismissed immediately), popups, downloads (contents discarded), MutationObserver text and state changes (including transient toasts), and store field deltas.
6. **Classify.** A successful request alone counts as *activity*, not effect. A failed call or page exception sets *error*. Any of these makes the attempt *ambiguous*: a noisy baseline, requests still pending, blocked external calls, or store drift before the click. Click failures, lost pages, missing required sensors or the hard time cap make it *incomplete*. Silent attempts are repeated from a clean seed. `src/verdict.mjs` decides the verdict.

Each attempt gets a hard cap (`attemptCapMs`). Contexts are closed in `finally`. Owned child processes are killed on exit, SIGINT and SIGTERM. GhostAudit never kills a process it did not start.

### Source analysis

- Scans owned `.ts/.tsx` files under `sourceRoot`, excluding `node_modules`, `.next*`, tests and `.d.ts` files. Indexes JSX buttons, anchors, `Link`, `role="button"` elements and anything with `onClick`, with relative file and 1-based line.
- Follows inline functions and resolved local or imported functions (aliases, re-exports, `useCallback`) up to **3 calls**, with cycle protection. Calls inside nested callbacks (timers, `.then`) count as reachable syntax.
- **Kinds:**
  - `NO_HANDLER`: only after excluding native links, form submission, labels, `<summary>`, spread props, delegated ancestors and components.
  - `EMPTY`: empty, or only logging and `preventDefault`.
  - `LOCAL_ONLY`: only React state setters.
  - `REACHES_SINK`: `fetch`, axios, `supabase.*`, `router.push/replace/…`, `redirect`, `location` changes, `window.open`, `form.submit`, server actions (`'use server'`), native links and form submission. Early-return guards are recorded in the chain.
  - `UNRESOLVED`: prop callbacks, dynamic handlers, unknown calls and the depth limit.
- **Matching:** a unique literal test ID first, then a unique literal role and name. The search is limited to files imported by the route's `page.tsx` and its layouts. An ambiguous match stays `UNRESOLVED`, and the report records the match method.
- Static-only controls are never findings. GhostAudit makes no claims about orphan routes or unused APIs.

### Report

`artifacts/<run-id>/report.json`, `index.html` and `shots/<opaque-id>-<attempt>-before|after.png`. All writes are atomic.

The report includes the run ID, UTC start time, duration, fixture mode, analyzer version, routes, timing, sensor availability, coverage (discovered, eligible, tested, attempts, skipped, inconclusive), exclusions with reasons, and per-control results. Each result has its chain, verdict, rationale, limitation, reproduction steps and full attempts.

Headline findings are: possible runtime gap, error observed and likely inert. Review and inconclusive results are shown separately.

Privacy rules:

- Query strings, fragments, request bodies, cookies and raw records are never logged.
- Field deltas show only paths and short enum-like values. Free text is shown as `‹text›`.
- Password, email and `[data-sensitive]` fields are masked in screenshots.
- Every app string is HTML-escaped when rendered.

## Supported subset

- One Next.js App Router fixture with route handlers and client components. Pages Router, tRPC, React Query, Prisma and similar stacks are not modelled.
- Storage: the `fixture-json` adapter only. There is no PostgreSQL or Docker adapter, no Supabase, and no authentication or RLS validation.
- Controls that are visible on first load of each declared route. Controls inside closed drawers or menus are counted as "not visible at runtime" and are not tested.
- Single clicks with no input. There are no multi-step forms, typing, drag, hover menus or keyboard-only actions.
- **Blind spots** (documented, and exercised in `/lab`): effects later than `windowMs`, clipboard-only effects, background jobs, server-side calls (browser routing cannot see them), and listeners attached outside JSX.

## Configuration

`ghost.config.json` is the demo config. Paths are relative to the config file.

| Key | Meaning |
| --- | --- |
| `mode` | Must be `"disposable-fixture"`. |
| `origin` | An exact loopback origin with a port (`http://127.0.0.1:3417`). Anything else is refused. |
| `routes` | Absolute paths. Each is resolved against the origin and refused if it leaves it. |
| `sourceRoot` | The project to analyze statically. |
| `readySelector` | An element the app adds only after hydration. |
| `adapter`, `fixtureJson` | `fixture-json` with `seedFile`, `storeDirEnv` (default `GHOST_FIXTURE_DIR`), `identityKey` and `volatileKeys` (ignored in diffs, for example timestamps). |
| `nonceEnv` | The environment variable holding the per-run nonce (default `GHOST_AUDIT_NONCE`). |
| `windowMs`, `baselineMs`, `actionTimeoutMs`, `attemptCapMs`, `readyTimeoutMs` | Timing. |
| `maxControls`, `repeatSilent` | Coverage cap and the number of repeat probes for silent controls. |
| `exclude` | Selectors to skip, recorded as exclusions. |
| `approvedSubmit` | Test IDs or names of form-submit controls that may be clicked. |
| `ignoreRequests` | Path prefixes treated as telemetry noise. |

`resetCommand`, `databaseUrl` and `connectionString` are rejected on purpose.

## Standalone scan

The scanner can run against a fixture that is already running. Two processes share two environment values: `GHOST_AUDIT_NONCE` (the per-run nonce returned by `GET /api/audit-ready`) and `GHOST_FIXTURE_DIR` (the disposable store directory).

```bash
# terminal 1: builds the demo, creates a temp store, starts next on 127.0.0.1:3417
npm run fixture:start                    # or: npm run fixture:start -- --variant fixed

# terminal 2: the env file was written by fixture:start
npm run scan -- --config ghost.config.json --env-file .ghost/fixture.env --source-root .ghost/builds/broken
npm run scan -- --config ghost.config.json --env-file .ghost/fixture.env --fail-on findings   # CI policy
```

`fixture:start` prints the exact scan command. If you start the fixture with `--port`, pass the matching `--origin http://127.0.0.1:<port>` to `scan`. It is validated like the config value. If the fixture is stopped forcibly rather than with Ctrl+C, its `ghostaudit-fixture-*` temp directory may be left behind and can be deleted.

### Adapter instructions: making your own fixture scannable

1. **Seed.** Commit a seed JSON document with an identity key, for example `{ "fixture": "my-app-fixture", ... }`.
2. **Disposable store.** Before starting the app, create a directory directly inside the OS temp dir whose name starts with `ghostaudit-`. Copy the seed to `db.json` inside it, and pass the directory to the app through `GHOST_FIXTURE_DIR`.
3. **Fresh reads.** The app must read `db.json` fresh on every request and replace it atomically on write. The scanner resets it between probes.
4. **Handshake.** Expose `GET /api/audit-ready` returning `{ "ready": true, "nonce": process.env.GHOST_AUDIT_NONCE, "mode": "disposable-fixture", "storage": "fixture-json", "fixture": <identity> }`.
5. **Readiness marker.** Set a readiness marker after hydration, for example `data-audit-ready="true"` set in a `useEffect`.
6. **Run.** Start the app on loopback with both environment variables, then run `npm run scan` with the same values.

GhostAudit refuses to reset a store whose identity does not match the seed. It refuses any store path outside the temp directory and any non-loopback origin.

## Extension example

The kinds of effect sink live in one place: `SourceAnalyzer.classifyCall` in `src/analyzer/source.ts`. To recognise a project's own API client, for example `api.post(...)` from `@/lib/api`, as a network sink:

```ts
// inside classifyCall, next to the axios rule
if (root === 'api' && Node.isPropertyAccessExpression(callee) && ['get', 'post', 'put', 'patch', 'delete'].includes(callee.getName())) {
  return this.sink(call, st, 'api client request')
}
```

Then add a unit test in `tests/analyzer.test.ts` with a tiny TSX project, following the existing cases.

A new storage adapter should implement the same surface as `FixtureJsonAdapter`: `checkIdentity`, `reset` returning `ResetEvidence`, `snapshot`, `digestOf` and `diff`. Only reset local, disposable resources.

## CI

`.github/workflows/ghostaudit.yml` runs `npm ci`, then `npm run setup -- --with-deps`, then `npm run check` and `npm run verify`. It uploads `verify-artifacts/` even when a step fails. Those are reports from the synthetic seeded fixture only, plus UI screenshots and `summary.json`.

The seeded findings are expected, so they do not fail `verify`. To gate your own fixture, run `npm run scan -- --config <cfg> --env-file <env> --fail-on findings` and treat exit code `1` as a policy failure and `2` as broken infrastructure.

## Reset protocol

1. Before overwriting anything, the adapter checks that `db.json` exists and carries the seed's identity value.
2. It writes the seed to a temporary file in the same directory and renames it over `db.json` (with retries for transient Windows locks).
3. It reads the store back and compares the canonical digest (sorted keys, volatile keys removed) with the seed digest. A mismatch throws `ResetError`, which stops the run with exit `2` and a partial report.
4. This runs before discovery and before **every** attempt. Each attempt records `reset.seedDigest`, `reset.observedDigest`, `verified` and the time taken.
5. A fresh browser context per attempt clears cookies, storage and caches on the client side. The store reset covers the server side.

## Troubleshooting

- **`Chromium could not start`**: run `npm run setup`. On Linux, use `npm run setup -- --with-deps`.
- **`port 3417 … is already in use`**: something else is listening. GhostAudit will not stop it. Use `npm run audit:demo -- --port 3517`.
- **`fixture handshake: nonce mismatch`**: the running server was started with a different nonce. Restart `fixture:start` and use the new `.ghost/fixture.env`.
- **`fixture store directory must sit directly inside the OS temp directory`**: `GHOST_FIXTURE_DIR` points somewhere unsafe. Create it with the `ghostaudit-` prefix inside the temp dir.
- **`next build failed`**: the last 40 lines of build output are printed. Delete `.ghost/builds/` to force a clean rebuild.
- **Everything is Inconclusive**: open an attempt's *Failures* in the report. Typical causes are a `readySelector` that never appears, or a control that cannot be re-located uniquely.
- **Many Review results**: check the attempt timelines for baseline noise, such as polling, timers or clocks. Add telemetry paths to `ignoreRequests`, or stop background activity in the fixture.
