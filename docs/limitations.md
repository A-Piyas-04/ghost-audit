# Limitations

GhostAudit reports what it observed under stated conditions. A clean run does not mean every feature works.

## Observation

- Effects later than `windowMs` (default 1.8 s), background jobs, emails, webhooks and server-side effects outside the configured store are not observed.
- Custom spinners without `aria-busy`, `role=progressbar` or an indeterminate `<progress>` are invisible to GA006.
- Notifications are read from live regions (`role=status`/`alert`, `aria-live`, `<output>`) and dialogs. Toasts rendered without these are not classified (GA004 cannot fire).
- Notification tone uses pattern lists. Unusual wording may be classified `neutral`; configure `successPatterns`/`failurePatterns`.
- Clipboard writes are detected as events only. Content is never read, so a wrong value is not detected.
- Attribution is by time window and origin: a concurrent failure from another source inside the window looks the same as one caused by the click. Requests that also ran during the baseline are treated as background.

## Isolation

- Browser mode does not reset server state. Earlier probes can change later results, so state-dependent rules lower their confidence. Only allow-listed controls are clicked.
- Deep mode resets only the store the adapter manages. Caches, queues or third-party services the app talks to are outside it (external origins are blocked during scans).

## Static analysis

- Syntax-level reachability only (see `frameworks.md`). A reachable sink does not prove the sink runs; a missing binding can be supplied at runtime by code the analyzer cannot follow.
- GA001 needs a matched source location; unresolved matches never produce it.

## Coverage

- Controls hidden on first load are reached only through exploration (depth, per-route and time budgets) or approved form journeys. Everything not tested is listed with a reason. Untested controls are never reported as healthy or broken.
- Destructive, logout, purchase, send and upload controls are excluded by policy.

## Comparison

- Fingerprints rely on stable test ids or stable source file + role + name. Renaming a control's label without a test id creates a new fingerprint (`new` + `unverified`/`resolved` for the old one).
- A rule version change can change which controls fire; comparisons warn when versions differ.

## Benchmarks

- The included benchmark labels are seeded by the fixture authors. Independent precision and recall require an independent reviewer to fill `benchmarks/out/review.csv` (see `BENCHMARKS.md`).

## Environment notes for this release

- The Docker Compose example and the local Supabase profile are unverified (no Docker daemon or Supabase CLI was available). The postgres adapter itself is verified against a disposable `initdb` cluster.
