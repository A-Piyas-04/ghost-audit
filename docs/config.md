# Configuration reference

`ghost.config.json` is validated strictly: unknown keys, out-of-range numbers and unsafe origins are errors (exit 2). Paths are resolved relative to the config file.

## Core

| Key | Default | Notes |
|---|---|---|
| `project` | folder name | Display name. |
| `projectId` | slug of `project` | Part of every fingerprint; lowercase letters, digits, dashes. Keep it stable. |
| `scanMode` | `static` (legacy: `deep`) | `static` \| `browser` \| `deep`. CLI `--mode` overrides it. |
| `sourceRoot` | – (required) | Source analyzed by ts-morph. |
| `outDir` | `artifacts` | One folder per run: `report.json`, `index.html`, `shots/`, exports. |
| `formats` | `["json","html"]` | Add `md`, `sarif`. `json` is always written. |

## Runtime scans (browser and deep)

| Key | Default | Notes |
|---|---|---|
| `mode` | – | Must be `"disposable-fixture"`: the explicit opt-in. |
| `origin` | – | `http://127.0.0.1:<port>`, `localhost` or `[::1]`; nothing else. |
| `routes` | – | Absolute paths on the origin; no query strings. |
| `readySelector` | – | Present only after hydration, e.g. `[data-audit-ready=true]`. |
| `nonceEnv` | `GHOST_AUDIT_NONCE` | Env var holding the per-run handshake nonce (required in deep mode). |
| `windowMs` / `baselineMs` | 1800 / 500 | Observation window after each click, quiet period before it. |
| `actionTimeoutMs` / `attemptCapMs` / `readyTimeoutMs` | 3000 / window+20000 / 15000 | Bounds per action, per attempt, per page load. |
| `repeatSilent` | 1 | Extra attempts when the first shows nothing. |
| `maxControls` | 30 | Per-run cap on first-load controls. |
| `exclude` | `[]` | CSS selectors never clicked. |
| `approvedSubmit` | `[]` | Test ids or names of submit buttons that may be clicked bare. |
| `ignoreRequests` | `[]` | Path prefixes treated as telemetry. |
| `interactions.allow` | – | **Browser mode only, required.** Selectors of controls safe to click without a reset, or `"*"`. |
| `explore` | `{ depth: 2, maxControlsPerRoute: 30, budgetMs: 600000 }` | Legacy configs default to depth 1. |
| `forms` | `[]` | Approved journeys: `{ id, route, steps: [{ fill \| check \| select }], submit: { testId } }`. |
| `loadingDeadlineMs` | min(1000, window−100) | GA006 deadline. |
| `settleMs` | 400 | Wait before the fresh store read for expectations. |
| `successPatterns` / `failurePatterns` | built-in lists | Regex sources used to classify notification tone. |

## Deep mode adapters

| Key | Notes |
|---|---|
| `adapter` | `fixture-json` \| `postgres` \| `none` (default). Deep mode requires a real adapter; browser mode requires `none`. |
| `fixtureJson` | `{ seedFile, storeDirEnv, identityKey, volatileKeys }`. The store dir must be a `ghostaudit-*` folder in the OS temp dir. |
| `postgres` | `{ host, port, portEnv?, database, user, passwordEnv, schema, identity, seedFile, tables: [{ name, key, volatile? }] }`. Loopback only; the database must contain `<schema>.ghostaudit_fixture` with the same identity. |

## Expectations (optional, typed)

Expectations let a team state what a control should do, so rules can check it. They never change how a control is clicked.

```json
"expectations": [
  { "id": "pin-persists", "control": { "testId": "pin" }, "persist": [{ "path": "notes[n1].pinned", "ui": "[data-testid=pin]" }], "settleMs": 600 },
  { "id": "sync-writes", "route": "/lab", "control": { "role": "button", "name": "Sync notes" }, "expectWrite": [{ "path": "meta.syncedAt" }] },
  { "id": "settings-nav", "control": { "testId": "go-settings" }, "navigation": { "allowed": ["/settings", "/settings/*"] } },
  { "id": "report-spinner", "control": { "testId": "report" }, "loadingDeadlineMs": 1500 },
  { "id": "batch", "control": { "testId": "send-batch" }, "allowDuplicateRequests": [{ "method": "POST", "path": "/api/batch" }] },
  { "id": "conflict", "control": { "testId": "save" }, "expectFailure": [{ "method": "PUT", "path": "/api/item/*" }] },
  { "id": "density", "control": { "testId": "compact" }, "localOnly": true }
]
```

Store paths address arrays of objects by their `id` (or `key`) field: `notes[n1].pinned`, `meta[syncedAt].value`. `localOnly` cannot be combined with `persist` or `expectWrite`.

## Policy and suppressions

```json
"policy": { "failOn": "new-findings", "minSeverity": "medium", "minConfidence": "medium", "maxFindings": 0 },
"suppressions": [{ "fingerprint": "fp1:…", "reason": "tracked in ISSUE-42", "owner": "web-team", "expires": "2027-03-31" }]
```

`suppressions` may also be a path to a JSON file holding that list. Expired suppressions are ignored and produce a warning. CLI flags (`--fail-on`, `--min-severity`, `--min-confidence`, `--max-findings`) override the config.

## Notifications (disabled by default)

```json
"notifications": { "slack": { "enabled": true, "webhookEnv": "SLACK_WEBHOOK_URL", "onlyOnFailure": true } }
```

Nothing is sent unless the channel is enabled, its env var is set, **and** `ghostaudit notify --send` is run. Payloads contain counts and rule titles only.
