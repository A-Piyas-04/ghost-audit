# Next.js integration example

Template files for adding GhostAudit to an existing Next.js (App Router) project. The fully working reference is the repository's own `demo/` app, which `npm run audit:demo` builds, starts and scans in deep mode. The files in this folder are not built or executed by the test suite.

## 1. Static mode (no changes to the app)

```bash
npx ghostaudit init          # writes ghost.config.json with scanMode "static"
npx ghostaudit scan          # analyzes ./src without a browser
```

Static scans report **advisories** (controls with no or empty click bindings, sinks behind guards). They never claim that a click is broken.

## 2. Browser mode (local app, no reset)

1. Copy `app/api/audit-ready/route.ts` into your app. It answers only when `GHOST_AUDIT_NONCE` is set.
2. Render `<AuditReady />` from `components/AuditReady.tsx` in `app/layout.tsx`.
3. Mark the controls that are safe to click repeatedly without a reset, for example `<button data-ghostaudit-safe>`. Browser mode probes **only** controls matched by `interactions.allow`.
4. Start the app on loopback (`next start -H 127.0.0.1 -p 3000`) with a throwaway account and data, then:

```bash
npx ghostaudit scan --config ghost.config.browser.json
```

Isolation is reported as `partial`: each probe gets a fresh browser context, but server state carries over. Rules whose conclusions depend on server state lower their confidence and say so.

## 3. Deep mode (verified reset)

Deep mode needs a storage adapter that can verify a reset (`identity`, `reset`, `resetVerification`, `snapshot`, `diff`). Use one of:

- **fixture-json**: the app reads and writes `db.json` in a disposable temp directory named by an env var (see `demo/lib/store.ts`).
- **postgres**: a disposable loopback database with a `ghostaudit_fixture` identity marker table (see `examples/taskpad/postgres/` and `docs/adapters.md`).

GhostAudit refuses to start a deep scan if any capability is missing; it never silently falls back to browser mode.
