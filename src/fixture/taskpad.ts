// Runs the Taskpad example app on loopback, scans it, and stops it again.
// Used by npm run audit:taskpad and by the verify suite.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { loadConfig } from '../config.ts'
import { InfraError } from '../errors.ts'
import { scan, type ScanOutcome } from '../scanner/run.ts'
import { REPO_ROOT, assertPortFree, createDisposableStore, removeDisposableStore } from './harness.ts'

export const TASKPAD_DIR = path.join(REPO_ROOT, 'examples', 'taskpad')

export interface TaskpadServer {
  origin: string
  nonce: string
  storeDir: string | null
  child: ChildProcess
  stop(): Promise<void>
}

export async function startTaskpad(o: { storage: 'memory' | 'fixture-json' | 'postgres'; port: number; env?: NodeJS.ProcessEnv; log?: (m: string) => void }): Promise<TaskpadServer> {
  await assertPortFree('127.0.0.1', o.port)
  const nonce = randomBytes(18).toString('base64url')
  const storeDir = o.storage === 'fixture-json' ? createDisposableStore(path.join(TASKPAD_DIR, 'seed.json')) : null
  const env = { ...process.env, ...o.env, PORT: String(o.port), STORAGE: o.storage, GHOST_AUDIT_NONCE: o.storage === 'memory' ? '' : nonce, ...(storeDir ? { GHOST_FIXTURE_DIR: storeDir } : {}) }
  const child = spawn(process.execPath, [path.join(TASKPAD_DIR, 'server.mjs')], { cwd: TASKPAD_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let output = ''
  child.stdout!.on('data', d => (output += d))
  child.stderr!.on('data', d => (output += d))
  const origin = `http://127.0.0.1:${o.port}`
  const stop = async () => {
    if (child.exitCode === null) {
      child.kill()
      await new Promise(r => {
        const t = setTimeout(r, 3000)
        child.once('exit', () => {
          clearTimeout(t)
          r(null)
        })
      })
    }
    if (storeDir) removeDisposableStore(storeDir)
  }
  const deadline = Date.now() + 15000
  for (;;) {
    if (child.exitCode !== null) {
      await stop()
      throw new InfraError(`taskpad exited early: ${output.trim().slice(-300)}`)
    }
    try {
      const res = await fetch(`${origin}/api/audit-ready`, { signal: AbortSignal.timeout(1000) })
      if (res.ok) break
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) {
      await stop()
      throw new InfraError('taskpad did not become ready within 15 s')
    }
    await new Promise(r => setTimeout(r, 150))
  }
  o.log?.(`[taskpad] ${o.storage} storage on ${origin}`)
  return { origin, nonce, storeDir, child, stop }
}

export interface TaskpadAuditOptions {
  mode: 'browser' | 'deep'
  port?: number
  outDir?: string
  log?: (m: string) => void
  configOverrides?: Record<string, unknown>
}

export async function runTaskpadAudit(o: TaskpadAuditOptions): Promise<ScanOutcome> {
  const port = o.port ?? (o.mode === 'browser' ? 3520 : 3521)
  const server = await startTaskpad({ storage: o.mode === 'browser' ? 'memory' : 'fixture-json', port, log: o.log })
  try {
    const cfgFile = path.join(TASKPAD_DIR, o.mode === 'browser' ? 'ghost.browser.json' : 'ghost.deep.json')
    const config = loadConfig(cfgFile, { origin: server.origin, ...(o.outDir ? { outDir: o.outDir } : {}), ...o.configOverrides })
    const env: NodeJS.ProcessEnv = { ...process.env, ...(server.storeDir ? { GHOST_FIXTURE_DIR: server.storeDir } : {}) }
    if (o.mode === 'deep') env.GHOST_AUDIT_NONCE = server.nonce
    else delete env.GHOST_AUDIT_NONCE
    return await scan({ config, env, log: o.log })
  } finally {
    await server.stop()
  }
}
