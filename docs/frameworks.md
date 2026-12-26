# Frameworks and supported subset

## Static analysis (all modes)

- TypeScript / JavaScript with JSX (`.tsx`, `.jsx`, `.ts`, `.js`) via ts-morph. Generated folders (`node_modules`, `.next*`, `dist`, `build`, `coverage`, tests) are skipped.
- Click bindings: `onClick` on intrinsic elements and components, submit controls inside a `<form>` (native submission) and native links with `href`. Inline handlers and local or imported functions are followed up to call depth 3. Calls to prop callbacks are recorded but not followed.
- Recognised sinks: `fetch`, `axios`, Supabase client calls, Next.js server actions, router `push`/`replace`/`back`/`forward`/`refresh`, `redirect`, `window.location` assignment and methods, `window.open`, and `form.submit()`/`requestSubmit()`. React state setters are recorded as local effects. Downloads, clipboard writes and dialogs are observed at runtime only.
- Guards (`if (!x) return`, conditional branches) on the path to a sink are recorded. A guard alone never proves a gap.
- Generated and test folders are skipped (`node_modules`, `.next*`, `dist`, `build`, `out`, `coverage`, `test`, `tests`, `__tests__`, plus `*.test.*`, `*.spec.*` and `.d.ts` files).
- Route scopes for Next.js App Router (`app/**/page.tsx`, layouts and the files they import transitively). Other routers work, with less precise "not reached" coverage.

Not resolved statically: listeners added with `addEventListener`, handlers built at runtime, prop callbacks, spread props without a visible `onClick`, and non-JSX templates. A child element inside an ancestor with `onClick` is reported as delegated. These controls are reported as `UNRESOLVED` source matches and can still be probed at runtime.

## Runtime (browser / deep)

Works with any web app served on loopback. The app must:

1. Expose a readiness marker after hydration (`readySelector`).
2. For deep mode: answer `GET /api/audit-ready` with `{ ready, nonce, mode: "disposable-fixture", storage, fixture }` and keep its data in a store an adapter can reset.

Controls are located by `data-testid`, else by unique role + accessible name. GhostAudit never clicks by index. Duplicates are excluded and listed.

## Next.js

- `demo/` is a complete App Router integration, verified end to end by `npm run audit:demo` and `npm run verify`.
- `examples/nextjs-integration/` holds template files (readiness route, hydration marker, configs) for adding GhostAudit to an existing app. They are not executed by the suite.

## Plain Node / other stacks

`examples/taskpad/` is a dependency-free Node server with inline HTML. It shows that runtime scans do not depend on React or Next.js. Static analysis finds no JSX there, so its controls are matched by runtime identity only.
