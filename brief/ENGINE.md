# Implementation contract

## Boundaries

Use a disposable local task board with a seeded demo identity and route handlers. Start with a small file-backed JSON store in a run-specific temp directory, atomically replace on write, serialize actions and read snapshots directly from the Node adapter. No real credentials. Mark storage as fixture JSON. A fresh browser context alone cannot reset server data. Optionally add isolated Docker PostgreSQL with the same reset/snapshot interface and sanitized write logs. Never imply Supabase, authentication or RLS validation without implementing and testing them.

Example ghost.config.json

    {
      "origin": "http://127.0.0.1:3417",
      "routes": ["/tasks"],
      "sourceRoot": "./demo",
      "readySelector": "[data-audit-ready=true]",
      "mode": "disposable-fixture",
      "adapter": "fixture-json",
      "windowMs": 1800,
      "maxControls": 30,
      "exclude": ["[data-audit-skip]"]
    }

Require explicit fixture mode, exact loopback origin and a matching fixture handshake (GET /api/audit-ready returns a per-run nonce shared via local environment with the runner). Document how to start both processes for standalone scan. Validate routes after URL resolution. Allow only fixture origin requests, block service workers, external redirects, popups leaving origin and external services. Use only trusted self-contained fixtures without external side effects. Browser routing cannot contain server-side calls. Reject arbitrary reset commands, remote databases and paths outside the disposable directory. Skip destructive, logout, purchase, send, file upload and unapproved submit actions. Record exclusions. Stop on seed mismatch, never kill unrelated processes. Clean owned children and contexts in finally and on interruption.

## Browser loop

1. Load each declared route after reset. Require actual hydration readiness. Inventory visible buttons, anchors with href and role=button. Record disabled, excluded, duplicate and capped items separately. Use stable data-testid when unique, otherwise unique role and accessible name. Never guess an index. Inventory unknown controls too. No per-control spec file.
2. For every eligible item restore seed, verify canonical business fields, create fresh context, visit route and re-locate uniquely. Wait for readiness and a short quiet baseline. Record pre-click URL, semantic UI snapshot, storage snapshot and screenshot. Start listeners before clicking. Timestamp with monotonic time. Separate baseline polling and framework noise.
3. Click once with a bounded actionability timeout and no force. Observe for the entire configured window after click. Capture same-origin fetch/XHR and response status, request failure, page errors, console errors, URL/hash changes, dialog, popup, download event, meaningful DOM changes and persisted field deltas. Handle dialogs immediately. Treat binary downloads as events and discard contents. Record transient notifications via MutationObserver. Compare normalized visible text, dialog presence, checked/expanded/selected states and values. Ignore focus, hover, ripple classes, animation and timestamps. Exclude known telemetry, prefetch and static assets. Avoid networkidle as a completion condition.
4. Save after image and evidence. A successful request counts as activity only. A failed call or new page exception sets error even when UI displays success. Ambiguous background events, noisy baseline, unresolved pending work or uncertain attribution downgrade to review. Failed click, unavailable required sensor, lost page or broken reset is incomplete. Record unknown separately from zero. Repeat silent candidates from clean seed. Use src/verdict.mjs. Hard cap each attempt, preserve partial output and explain missing coverage.
5. Store artifacts/<run-id>/report.json, index.html and relative shots/<opaque-id>-<attempt>-before.png and after.png. Use unique IDs and atomic writes. Never log tokens, request bodies, cookies, query strings or raw records. Mask sensitive screenshot fields. Escape all app strings when rendering. Keep raw screenshots local outside synthetic fixture CI.

## Source analysis

Scan owned TSX excluding dependencies, generated files and tests. Index JSX controls, forms and event bindings with relative file and 1-based line. Match runtime controls by exact unique literal test ID, else unique literal role/name in scope. Ambiguous matches stay UNRESOLVED. Record match method. Follow inline functions and resolved local/imported functions up to three calls with cycle protection. Save the chain and sink line.

Classify no binding as NO_HANDLER only after excluding native link, form, label, default toggle and delegated/spread uncertainty. EMPTY means empty or only logging/preventDefault. LOCAL_ONLY covers known React state setters. REACHES_SINK means reachable syntax for fetch, axios, Supabase calls, router navigation, form submission, location assignment or recognized server action imports. A guard may prevent execution. Dynamic props, unknown calls, depth limits and unsupported cases stay UNRESOLVED. Static-only controls never become headline findings. No claims about orphan routes or unused APIs.

## Report model

Version the schema. Share one typed model across CLI and renderer. Include run ID, UTC start, duration, fixture mode, analyzer version, routes, timing settings, sensor availability, coverage totals, exclusions with reasons and results. Each result contains stable control ID, route, role, accessible label, locator, source match, kind, chain, verdict, plain-language rationale, reproduction steps and attempts. Each attempt stores complete/effect/error/ambiguous flags, timestamps, sanitized event timeline, snapshot differences, image paths and failures. Count each control once. Distinguish tested controls from attempts. Headline findings include likely inert, possible runtime gap and error observed. Leave review and inconclusive visible separately.
