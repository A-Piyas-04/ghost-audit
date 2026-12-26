// npm run verify:postgres: deep mode with the postgres adapter against a
// disposable database.
//   Local: creates a throwaway cluster with initdb in a temp dir on a free
//          loopback port (binaries from GHOSTAUDIT_PG_BIN or PATH), then removes it.
//   CI:    GHOSTAUDIT_PG_EXTERNAL=1 uses the PG* env of a service container.
// Writes verify-artifacts/postgres/summary.json.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { loadConfig } from '../../src/config.ts'
import { REPO_ROOT } from '../../src/fixture/harness.ts'
import { TASKPAD_DIR, startTaskpad } from '../../src/fixture/taskpad.ts'
import { PostgresAdapter } from '../../src/scanner/adapters/postgres.ts'
import { scan } from '../../src/scanner/run.ts'

const OUT = path.join(REPO_ROOT, 'verify-artifacts', 'postgres')
const checks: { name: string; ok: boolean; detail: string }[] = []
async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn()
    checks.push({ name, ok: true, detail: '' })
    console.log(`  ✔ ${name}`)
  } catch (e) {
    const detail = (e as Error).message.split('\n').slice(0, 5).join(' | ')
    checks.push({ name, ok: false, detail })
    console.log(`  ✘ ${name}: ${detail}`)
  }
}

function findBin(name: string): string | null {
  const exe = process.platform === 'win32' ? `${name}.exe` : name
  const dirs = [process.env.GHOSTAUDIT_PG_BIN, ...(process.env.PATH ?? '').split(path.delimiter)].filter(Boolean) as string[]
  for (const d of dirs) if (existsSync(path.join(d, exe))) return path.join(d, exe)
  return null
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port
      s.close(() => resolve(p))
    })
  })
}

interface Pg {
  env: Record<string, string>
  stop(): void
  mode: string
}

async function provision(): Promise<Pg> {
  if (process.env.GHOSTAUDIT_PG_EXTERNAL === '1') {
    const env = { PGHOST: process.env.PGHOST ?? '127.0.0.1', PGPORT: process.env.PGPORT ?? '5432', PGUSER: process.env.PGUSER ?? 'ghostaudit', PGPASSWORD: process.env.PGPASSWORD ?? '', PGDATABASE: process.env.PGDATABASE ?? 'taskpad' }
    return { env, stop: () => {}, mode: 'external service' }
  }
  const initdb = findBin('initdb')
  const pgctl = findBin('pg_ctl')
  if (!initdb || !pgctl) throw new Error('PostgreSQL binaries not found: set GHOSTAUDIT_PG_BIN to the folder with initdb and pg_ctl, or GHOSTAUDIT_PG_EXTERNAL=1 with PG* env')
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ghostaudit-pg-'))
  const data = path.join(dir, 'data')
  const port = await freePort()
  const r1 = spawnSync(initdb, ['-D', data, '-U', 'ghostaudit', '--auth=trust', '-E', 'UTF8', '--no-locale'], { encoding: 'utf8', timeout: 120_000 })
  if (r1.status !== 0) throw new Error(`initdb failed: ${r1.stderr || r1.stdout}`)
  // Loopback only; unix sockets in the temp dir (ignored on Windows).
  writeFileSync(path.join(data, 'postgresql.auto.conf'), `listen_addresses = '127.0.0.1'\nport = ${port}\n${process.platform === 'win32' ? '' : `unix_socket_directories = '${dir}'\n`}`)
  // stdio must not be piped: the server inherits pg_ctl's handles and would keep spawnSync waiting.
  const r2 = spawnSync(pgctl, ['-D', data, '-l', path.join(dir, 'server.log'), '-w', '-t', '60', 'start'], { stdio: 'ignore', timeout: 90_000 })
  if (r2.status !== 0) throw new Error(`pg_ctl start failed (status ${r2.status}) ${existsSync(path.join(dir, 'server.log')) ? readFileSync(path.join(dir, 'server.log'), 'utf8').slice(-500) : ''}`)
  const env = { PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'ghostaudit', PGPASSWORD: '', PGDATABASE: 'taskpad' }
  return {
    env,
    mode: `disposable initdb cluster on 127.0.0.1:${port}`,
    stop: () => {
      spawnSync(pgctl, ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 60_000 })
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

async function sql(env: Record<string, string>, database: string, statements: string) {
  const { default: pg } = await import('pg')
  const c = new pg.Client({ host: env.PGHOST, port: Number(env.PGPORT), user: env.PGUSER, password: env.PGPASSWORD || undefined, database })
  await c.connect()
  try {
    await c.query(statements)
  } finally {
    await c.end()
  }
}

async function main() {
  console.log('GhostAudit verify:postgres')
  mkdirSync(OUT, { recursive: true })
  let pg: Pg | null = null
  let summaryExtra: Record<string, unknown> = {}
  try {
    pg = await provision()
    console.log(`  postgres: ${pg.mode}`)
    const env = pg.env
    if (process.env.GHOSTAUDIT_PG_EXTERNAL !== '1') await sql(env, 'postgres', 'create database taskpad')
    await sql(env, 'taskpad', readFileSync(path.join(TASKPAD_DIR, 'postgres', 'schema.sql'), 'utf8'))
    // An unrelated database without the identity marker, to prove the adapter refuses it.
    if (process.env.GHOSTAUDIT_PG_EXTERNAL !== '1') await sql(env, 'postgres', 'create database not_disposable')

    const pgOpts = (database: string) => ({ ...loadConfig(path.join(TASKPAD_DIR, 'ghost.postgres.json')).postgres!, database })
    await check('adapter refuses a database without the identity marker and a non-loopback host', async () => {
      if (process.env.GHOSTAUDIT_PG_EXTERNAL !== '1') {
        const a = await PostgresAdapter.connect(pgOpts('not_disposable'), env)
        try {
          await assert.rejects(() => a.checkIdentity(), /refusing to treat it as disposable/)
          await assert.rejects(async () => a.reset(), /reset refused/)
        } finally {
          await a.cleanup()
        }
      }
      await assert.rejects(() => PostgresAdapter.connect({ ...pgOpts('taskpad'), host: '10.0.0.5' }, env), /loopback/)
    })
    await check('reset restores the seed and verifies its digest', async () => {
      const a = await PostgresAdapter.connect(pgOpts('taskpad'), env)
      try {
        await a.checkIdentity()
        await sql(env, 'taskpad', "insert into taskpad.notes values ('zz', 'stray', true, true); update taskpad.notes set pinned = true where id = 'n1'")
        const ev = await a.reset()
        assert.ok(ev.verified)
        assert.equal(ev.observedDigest, a.seedDigest)
        const snap = (await a.snapshot()) as { notes: { id: string }[] }
        assert.deepEqual(snap.notes.map(n => n.id), ['n1', 'n2'])
      } finally {
        await a.cleanup()
      }
    })

    const server = await startTaskpad({ storage: 'postgres', port: 3522, env })
    try {
      await check('deep scan with the postgres adapter: verified resets, GA005 and GA010 from the database, delayed write met', async () => {
        const config = loadConfig(path.join(TASKPAD_DIR, 'ghost.postgres.json'), { origin: server.origin, outDir: OUT })
        const out = await scan({ config, env: { ...process.env, ...env, GHOST_AUDIT_NONCE: server.nonce }, log: () => {} })
        const r = out.report
        summaryExtra = { report: out.htmlPath, findings: r.findings.map(f => `${f.ruleId} ${f.controlLabel}`) }
        assert.equal(r.run.status, 'complete', r.run.partialReason ?? '')
        assert.equal(r.run.adapter, 'postgres')
        assert.deepEqual(r.run.adapterCapabilities, { identity: true, reset: true, snapshot: true, diff: true, cleanup: true, resetVerification: true })
        assert.ok(r.results.every(x => x.attempts.every(a => a.reset?.verified)), 'every attempt reset from the seed')
        const rule = (l: string) => r.findings.find(f => f.controlLabel === l)?.ruleId ?? null
        assert.equal(rule('Pin first note'), 'GA005')
        assert.equal(rule('Sync notes'), 'GA010')
        assert.equal(rule('Star first note'), null)
        const add = r.results.find(x => x.label === 'Duplicate note' || x.label === 'Give feedback')
        assert.ok(add)
      })
    } finally {
      await server.stop()
    }
  } catch (e) {
    checks.push({ name: 'provision disposable postgres', ok: false, detail: (e as Error).message })
    console.log(`  ✘ ${(e as Error).message}`)
  } finally {
    pg?.stop()
  }
  const failed = checks.filter(c => !c.ok).length
  writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ finishedAt: new Date().toISOString(), mode: pg?.mode ?? null, passed: checks.length - failed, failed, checks, ...summaryExtra }, null, 2))
  console.log(`\nverify:postgres: ${checks.length - failed}/${checks.length} checks passed`)
  process.exit(failed ? 1 : 0)
}

void main()
