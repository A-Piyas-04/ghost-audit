// PostgreSQL storage adapter for deep scans against a disposable, loopback-only
// database. The database must carry an identity marker table
// (<schema>.ghostaudit_fixture) whose single value matches the config, so the
// adapter can never be pointed at an arbitrary database and wipe it.
import { readFileSync } from 'node:fs'
import { InfraError, type PostgresOptions } from '../../config.ts'
import type { AdapterCapabilities, FieldDelta, ResetEvidence } from '../../model.ts'
import { ResetError, diffJson, digest } from './fixtureJson.ts'
import type { Json, StorageAdapter } from './types.ts'

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])

type PgClient = {
  connect(): Promise<unknown>
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
  end(): Promise<void>
}

function ident(name: string, what: string): string {
  if (!IDENT.test(name)) throw new InfraError(`postgres ${what} "${name}" must be a lower-case SQL identifier`)
  return `"${name}"`
}

export interface PostgresSeed {
  [table: string]: Record<string, Json>[]
}

function sortRows(rows: Record<string, Json>[], key: string): Record<string, Json>[] {
  return [...rows].sort((a, b) => String(a[key]).localeCompare(String(b[key]), 'en', { numeric: true }))
}

export class PostgresAdapter implements StorageAdapter {
  readonly name = 'postgres'
  readonly capabilities: AdapterCapabilities = { identity: true, reset: true, snapshot: true, diff: true, cleanup: true, resetVerification: true }
  readonly identity: string
  readonly seedDigest: string
  private readonly volatile: Set<string>
  private readonly seed: PostgresSeed
  private readonly schema: string

  private constructor(
    private readonly client: PgClient,
    private readonly opts: PostgresOptions,
  ) {
    this.identity = opts.identity
    this.schema = ident(opts.schema, 'schema')
    for (const t of opts.tables) {
      ident(t.name, 'table')
      ident(t.key, 'key column')
    }
    this.volatile = new Set(opts.tables.flatMap(t => t.volatile ?? []))
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(opts.seedFile, 'utf8'))
    } catch (err) {
      throw new InfraError(`cannot read postgres seed file: ${(err as Error).message}`)
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InfraError('postgres seed must be an object of table → rows')
    const seed = raw as PostgresSeed
    for (const t of opts.tables) {
      if (!Array.isArray(seed[t.name])) throw new InfraError(`postgres seed has no rows list for table ${t.name}`)
      for (const row of seed[t.name]) for (const col of Object.keys(row)) ident(col, `column in ${t.name}`)
    }
    this.seed = seed
    this.seedDigest = digest(this.normalize(seed), this.volatile)
  }

  static async connect(opts: PostgresOptions, env: NodeJS.ProcessEnv = process.env): Promise<PostgresAdapter> {
    if (!LOOPBACK.has(opts.host)) throw new InfraError(`postgres host must be loopback, got ${opts.host}`)
    const port = opts.portEnv && env[opts.portEnv] ? Number(env[opts.portEnv]) : opts.port
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new InfraError('postgres port is not a valid port number')
    let pg: { default?: { Client: new (o: object) => PgClient }; Client?: new (o: object) => PgClient }
    try {
      pg = (await import('pg')) as unknown as typeof pg
    } catch {
      throw new InfraError('the postgres adapter needs the optional "pg" package: npm install pg')
    }
    const Client = pg.Client ?? pg.default?.Client
    if (!Client) throw new InfraError('the installed "pg" package has no Client export')
    const client = new Client({ host: opts.host, port, database: opts.database, user: opts.user, password: env[opts.passwordEnv] ?? undefined, connectionTimeoutMillis: 5000, application_name: 'ghostaudit' })
    try {
      await client.connect()
    } catch (err) {
      throw new InfraError(`cannot connect to postgres at ${opts.host}:${port}/${opts.database}: ${(err as Error).message}`)
    }
    try {
      return new PostgresAdapter(client, opts)
    } catch (err) {
      await client.end().catch(() => {})
      throw err
    }
  }

  private normalize(data: PostgresSeed): Json {
    const out: { [k: string]: Json } = {}
    for (const t of this.opts.tables) out[t.name] = sortRows(data[t.name] ?? [], t.key)
    return out
  }

  async checkIdentity(): Promise<void> {
    let rows: Record<string, unknown>[]
    try {
      rows = (await this.client.query(`select identity from ${this.schema}.ghostaudit_fixture`)).rows
    } catch (err) {
      throw new InfraError(`database has no ${this.opts.schema}.ghostaudit_fixture identity table; refusing to treat it as disposable (${(err as Error).message})`)
    }
    if (rows.length !== 1 || rows[0].identity !== this.identity) throw new InfraError('database identity marker does not match the configured identity; refusing to reset it')
  }

  async snapshot(): Promise<Json> {
    const out: PostgresSeed = {}
    for (const t of this.opts.tables) {
      const q = `select coalesce(json_agg(r order by r.${ident(t.key, 'key')}), '[]'::json) as rows from ${this.schema}.${ident(t.name, 'table')} r`
      out[t.name] = (await this.client.query(q)).rows[0].rows as Record<string, Json>[]
    }
    return this.normalize(out)
  }

  /** Truncates the configured tables, re-inserts the seed in one transaction, then verifies the digest. */
  async reset(): Promise<ResetEvidence> {
    const t0 = performance.now()
    try {
      await this.checkIdentity()
    } catch (err) {
      throw new ResetError(`reset refused: ${(err as Error).message}`)
    }
    const tables = this.opts.tables.map(t => `${this.schema}.${ident(t.name, 'table')}`)
    try {
      await this.client.query('begin')
      await this.client.query(`set local lock_timeout = '3s'`)
      await this.client.query(`truncate ${tables.join(', ')} restart identity`)
      for (const t of this.opts.tables) {
        for (const row of this.seed[t.name]) {
          const cols = Object.keys(row)
          const values = cols.map(c => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]))
          await this.client.query(`insert into ${this.schema}.${ident(t.name, 'table')} (${cols.map(c => ident(c, 'column')).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, values)
        }
      }
      await this.client.query('commit')
    } catch (err) {
      await this.client.query('rollback').catch(() => {})
      throw new ResetError(`postgres reset failed: ${(err as Error).message}`)
    }
    const observed = this.digestOf(await this.snapshot())
    const evidence: ResetEvidence = { seedDigest: this.seedDigest, observedDigest: observed, verified: observed === this.seedDigest, ms: Math.round(performance.now() - t0) }
    if (!evidence.verified) throw new ResetError(`seed mismatch after postgres reset (expected ${this.seedDigest}, read ${observed})`)
    return evidence
  }

  digestOf(value: Json): string {
    return digest(value, this.volatile)
  }

  diff(before: Json, after: Json): FieldDelta[] {
    return diffJson(before, after, this.volatile)
  }

  async cleanup(): Promise<void> {
    await this.client.end().catch(() => {})
  }
}
