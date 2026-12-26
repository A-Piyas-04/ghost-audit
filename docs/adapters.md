# Storage adapters

Deep mode needs to put the app's data back into a known state before every attempt, and to prove it did. That is the adapter's job.

## Capability contract

```ts
interface StorageAdapter {
  name: string
  capabilities: { identity; reset; snapshot; diff; cleanup; resetVerification } // booleans
  identity: string    // must match the running fixture's handshake
  seedDigest: string  // canonical digest of the seed
  checkIdentity(): void | Promise<void>      // refuse anything that is not the opted-in fixture
  reset(): ResetEvidence | Promise<…>        // restore the seed, read it back, verify the digest
  snapshot(): Json | Promise<Json>
  digestOf(value: Json): string
  diff(before: Json, after: Json): FieldDelta[]
  cleanup(): void | Promise<void>
}
```

Deep mode requires `identity`, `reset`, `resetVerification`, `snapshot` and `diff`. If one is missing, the scan stops with a `CapabilityError` (exit 2). It never falls back to browser mode.

## fixture-json (built in, verified)

The app keeps its state in `db.json` inside a disposable directory named by an env var (`fixtureJson.storeDirEnv`). The directory must sit in the OS temp folder and start with `ghostaudit-`. Reset writes the seed atomically, reads it back and compares canonical digests (keys sorted, `volatileKeys` removed). Used by `demo/` and Taskpad (`STORAGE=fixture-json`).

## postgres (built in, verified locally with a disposable cluster)

- Loopback host only. Connection settings come from config; the password comes from `passwordEnv`; `portEnv` can override the port.
- The database must contain `<schema>.ghostaudit_fixture(identity text)` holding exactly the configured identity. Without it, the adapter refuses to touch the database.
- Reset runs in one transaction: `truncate` the configured tables (no `cascade`), insert the seed rows, commit, then read every table back ordered by its key and verify the digest.
- Requires the optional `pg` package (`npm install pg`).

`npm run verify:postgres` creates a throwaway cluster with `initdb` in a temp dir on a free loopback port (`GHOSTAUDIT_PG_BIN` points at the binaries), applies `examples/taskpad/postgres/schema.sql`, runs a deep scan of Taskpad with `STORAGE=postgres`, and removes the cluster. CI runs the same test against a Postgres service container (`GHOSTAUDIT_PG_EXTERNAL=1`).

`examples/taskpad/postgres/docker-compose.yml` is provided for local use, but it is **unverified**: Docker was not available in the environment where this was built.

## Local Supabase profile (unverified)

A local Supabase stack is a Postgres database on loopback, so the postgres adapter applies to it:

1. `supabase start` (Supabase CLI), then read the local DB URL from `supabase status` (usually `127.0.0.1:54322`, user `postgres`).
2. Create a dedicated schema for the app's test data and the marker table, for example by adapting `examples/taskpad/postgres/schema.sql`.
3. Point `postgres.port`, `user`, `passwordEnv`, `schema` and `tables` at it, and run the app against the local stack with the GhostAudit nonce set.

Never point the adapter at a hosted Supabase project: the loopback check rejects it, and the marker table should exist only in disposable databases. This profile has **not** been executed (the Supabase CLI was not installed).

## Writing an adapter

Implement the interface above and pass it with `scan({ adapterFactory })` when embedding the engine. Declare only capabilities you actually provide; deep mode trusts the flags and verifies the reset digests itself.
