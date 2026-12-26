// Demo fixture harness: prepares an isolated production build of demo/ (with an
// optional repair overlay), creates a disposable store, starts `next start` on
// loopback and shuts down only the processes it started.
// The scanner never imports this module.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { InfraError } from '../config.ts'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEMO_DIR = path.join(REPO_ROOT, 'demo')
const REPAIR_DIR = path.join(REPO_ROOT, 'demo-repair')
const BUILDS_DIR = path.join(REPO_ROOT, '.ghost', 'builds')
const SKIP = new Set(['.next', 'node_modules', 'next-env.d.ts', 'tsconfig.tsbuildinfo'])

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry) || entry.startsWith('.next')) continue
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...listFiles(full, base))
    else out.push(path.relative(base, full).split(path.sep).join('/'))
  }
  return out.sort()
}

export interface BuildRequest {
  variant: string
  repair?: boolean
  /** Optional source transform (used by verification to rename a control in a temporary copy). */
  transform?: (rel: string, content: string) => string
  log?: (msg: string) => void
}

export interface PreparedBuild {
  variant: string
  dir: string
  sourceHash: string
  reused: boolean
}

export function prepareBuild(req: BuildRequest): PreparedBuild {
  const log = req.log ?? (() => {})
  const files = new Map<string, string>()
  for (const rel of listFiles(DEMO_DIR)) files.set(rel, readFileSync(path.join(DEMO_DIR, rel), 'utf8'))
  if (req.repair) {
    for (const rel of listFiles(REPAIR_DIR)) {
      if (rel === 'README.md') continue
      files.set(rel, readFileSync(path.join(REPAIR_DIR, rel), 'utf8'))
    }
  }
  if (req.transform) for (const [rel, content] of files) files.set(rel, req.transform(rel, content))
  files.delete('lib/build-info.json')
  const h = createHash('sha256')
  const nextVersion = JSON.parse(readFileSync(path.join(REPO_ROOT, 'node_modules', 'next', 'package.json'), 'utf8')).version
  h.update(`next@${nextVersion}\n`)
  for (const [rel, content] of [...files].sort(([a], [b]) => a.localeCompare(b))) h.update(`${rel}\n${content}\n`)
  const sourceHash = h.digest('hex').slice(0, 16)
  files.set('lib/build-info.json', JSON.stringify({ variant: req.variant, sourceHash }, null, 2) + '\n')

  const dir = path.join(BUILDS_DIR, req.variant)
  const stampFile = path.join(BUILDS_DIR, `${req.variant}.stamp.json`)
  if (existsSync(stampFile) && existsSync(path.join(dir, '.next', 'BUILD_ID'))) {
    try {
      const stamp = JSON.parse(readFileSync(stampFile, 'utf8'))
      if (stamp.sourceHash === sourceHash) {
        log(`[fixture] reusing ${req.variant} build ${sourceHash}`)
        return { variant: req.variant, dir, sourceHash, reused: true }
      }
    } catch {
      /* rebuild */
    }
  }
  log(`[fixture] building ${req.variant} (${sourceHash}) in ${path.relative(REPO_ROOT, dir)}`)
  rmSync(stampFile, { force: true })
  rmSync(dir, { recursive: true, force: true })
  for (const [rel, content] of files) {
    const target = path.join(dir, rel)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content, 'utf8')
  }
  const env = cleanEnv({ NODE_ENV: 'production', GHOST_DIST_DIR: '.next' })
  const r = spawnSync(process.execPath, [nextBin(), 'build'], { cwd: dir, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) {
    const tail = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.split('\n').slice(-40).join('\n')
    throw new InfraError(`next build failed for ${req.variant}:\n${tail}`)
  }
  writeFileSync(stampFile, JSON.stringify({ sourceHash, builtAt: new Date().toISOString() }, null, 2))
  return { variant: req.variant, dir, sourceHash, reused: false }
}

function nextBin(): string {
  return path.join(REPO_ROOT, 'node_modules', 'next', 'dist', 'bin', 'next')
}

/** Environment for fixture processes: no inherited NEXT_PUBLIC_* or GHOST_* values can change build behaviour. */
function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('NEXT_PUBLIC_') || k.startsWith('GHOST_') || k === 'NODE_OPTIONS' || k === '__NEXT_PRIVATE_ORIGIN') continue
    env[k] = v
  }
  return { ...env, NEXT_TELEMETRY_DISABLED: '1', ...extra }
}

export function createDisposableStore(seedFile = path.join(DEMO_DIR, 'fixture', 'seed.json')): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ghostaudit-fixture-'))
  cpSync(seedFile, path.join(dir, 'db.json'))
  return dir
}

export function removeDisposableStore(dir: string): void {
  if (!path.basename(dir).startsWith('ghostaudit-') || path.dirname(dir) !== path.dirname(path.join(os.tmpdir(), 'x'))) return
  rmSync(dir, { recursive: true, force: true })
}

export async function assertPortFree(host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', (err: NodeJS.ErrnoException) =>
      reject(new InfraError(err.code === 'EADDRINUSE' ? `port ${port} on ${host} is already in use; GhostAudit will not stop processes it did not start` : `cannot bind ${host}:${port}: ${err.message}`)),
    )
    srv.listen({ host, port, exclusive: true }, () => srv.close(() => resolve()))
  })
}

export interface FixtureServer {
  origin: string
  nonce: string
  storeDir: string
  child: ChildProcess
  stop(): Promise<void>
}

const live = new Set<FixtureServer>()
let hooksInstalled = false
function installExitHooks() {
  if (hooksInstalled) return
  hooksInstalled = true
  const cleanup = () => {
    for (const s of live) killTree(s.child)
  }
  process.once('exit', cleanup)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(sig, () => {
      cleanup()
      process.exit(130)
    })
  }
}

function killTree(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
}

export interface StartRequest {
  build: PreparedBuild
  port: number
  host?: string
  storeDir: string
  nonce?: string
  log?: (msg: string) => void
  readyTimeoutMs?: number
}

export async function startFixtureServer(req: StartRequest): Promise<FixtureServer> {
  const host = req.host ?? '127.0.0.1'
  const log = req.log ?? (() => {})
  await assertPortFree(host, req.port)
  installExitHooks()
  const nonce = req.nonce ?? randomBytes(18).toString('base64url')
  const env = cleanEnv({ NODE_ENV: 'production', GHOST_DIST_DIR: '.next', GHOST_FIXTURE_DIR: req.storeDir, GHOST_AUDIT_NONCE: nonce })
  const child = spawn(process.execPath, [nextBin(), 'start', '-p', String(req.port), '-H', host], {
    cwd: req.build.dir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  })
  let output = ''
  child.stdout?.on('data', d => (output = (output + d).slice(-4000)))
  child.stderr?.on('data', d => (output = (output + d).slice(-4000)))
  const origin = `http://${host}:${req.port}`
  const server: FixtureServer = {
    origin,
    nonce,
    storeDir: req.storeDir,
    child,
    async stop() {
      live.delete(server)
      if (child.exitCode !== null) return
      const exited = new Promise<void>(r => child.once('exit', () => r()))
      killTree(child)
      await Promise.race([exited, new Promise(r => setTimeout(r, 5000))])
    },
  }
  live.add(server)
  log(`[fixture] started next (pid ${child.pid}) on ${origin}`)
  const deadline = Date.now() + (req.readyTimeoutMs ?? 60000)
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      live.delete(server)
      throw new InfraError(`fixture server exited early (code ${child.exitCode}):\n${output.slice(-1500)}`)
    }
    try {
      const res = await fetch(`${origin}/api/audit-ready`, { signal: AbortSignal.timeout(2000) })
      if (res.ok) {
        const body = (await res.json()) as { nonce?: string; build?: { sourceHash?: string; variant?: string } }
        if (body.nonce !== nonce) {
          await server.stop()
          throw new InfraError('fixture handshake answered with a different nonce; another server may own this port')
        }
        if (body.build?.sourceHash !== req.build.sourceHash) {
          await server.stop()
          throw new InfraError(`running build ${body.build?.sourceHash} does not match prepared source ${req.build.sourceHash}`)
        }
        log(`[fixture] ready: build ${body.build?.variant} ${body.build?.sourceHash}`)
        return server
      }
    } catch (err) {
      if (err instanceof InfraError) throw err
    }
    await new Promise(r => setTimeout(r, 250))
  }
  await server.stop()
  throw new InfraError(`fixture server did not become ready within ${req.readyTimeoutMs ?? 60000} ms`)
}
