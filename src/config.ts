// Scanner configuration: loading, validation and policy checks.
// Any problem here is an infrastructure error (exit code 2).
import { readFileSync } from 'node:fs'
import path from 'node:path'

export class InfraError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InfraError'
  }
}

export interface FixtureJsonOptions {
  /** Seed document, relative to the config file. */
  seedFile: string
  /** Environment variable holding the disposable store directory. */
  storeDirEnv: string
  /** Key whose value identifies the fixture; checked before every overwrite. */
  identityKey: string
  /** Object keys ignored when comparing persisted state (timestamps, etc.). */
  volatileKeys: string[]
}

export interface GhostConfig {
  project: string
  origin: string
  routes: string[]
  sourceRoot: string
  readySelector: string
  mode: 'disposable-fixture'
  adapter: 'fixture-json'
  fixtureJson: FixtureJsonOptions
  windowMs: number
  baselineMs: number
  actionTimeoutMs: number
  attemptCapMs: number
  readyTimeoutMs: number
  maxControls: number
  repeatSilent: number
  exclude: string[]
  approvedSubmit: string[]
  ignoreRequests: string[]
  nonceEnv: string
  outDir: string
  /** Absolute directory of the config file; relative paths resolve from here. */
  baseDir: string
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function validateOrigin(origin: unknown): string {
  if (typeof origin !== 'string') throw new InfraError('origin must be a string')
  let u: URL
  try {
    u = new URL(origin)
  } catch {
    throw new InfraError(`origin is not a valid URL: ${origin}`)
  }
  if (u.protocol !== 'http:') throw new InfraError('origin must use http on loopback')
  if (!LOOPBACK_HOSTS.has(u.hostname)) throw new InfraError(`origin must be a loopback host, got ${u.hostname}`)
  if (!u.port) throw new InfraError('origin must name an explicit port')
  if (u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) {
    throw new InfraError('origin must be scheme://host:port with nothing else')
  }
  return u.origin
}

/** Resolves a declared route against the origin and refuses anything that leaves it. */
export function resolveRoute(origin: string, route: unknown): string {
  if (typeof route !== 'string' || !route.startsWith('/') || route.startsWith('//')) {
    throw new InfraError(`route must be an absolute path: ${String(route)}`)
  }
  const u = new URL(route, origin)
  if (u.origin !== origin) throw new InfraError(`route resolves outside the fixture origin: ${route}`)
  if (u.search || u.hash) throw new InfraError(`routes may not carry query strings or hashes: ${route}`)
  return u.pathname
}

function num(v: unknown, def: number, min: number, max: number, name: string): number {
  if (v === undefined) return def
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new InfraError(`${name} must be a number between ${min} and ${max}`)
  }
  return v
}

function strList(v: unknown, name: string): string[] {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw new InfraError(`${name} must be a list of strings`)
  return v as string[]
}

export function parseConfig(raw: unknown, baseDir: string): GhostConfig {
  if (!raw || typeof raw !== 'object') throw new InfraError('config must be a JSON object')
  const c = raw as Record<string, unknown>
  if (c.mode !== 'disposable-fixture') {
    throw new InfraError('config.mode must be "disposable-fixture"; GhostAudit only runs against an opted-in local fixture')
  }
  if (c.adapter !== 'fixture-json') throw new InfraError('config.adapter must be "fixture-json" (the only supported adapter)')
  for (const forbidden of ['resetCommand', 'databaseUrl', 'connectionString']) {
    if (forbidden in c) throw new InfraError(`config.${forbidden} is not supported: resets go through the fixture adapter only`)
  }
  const origin = validateOrigin(c.origin)
  const routes = strList(c.routes, 'routes')
  if (!routes.length) throw new InfraError('config.routes must list at least one route')
  const resolvedRoutes = routes.map(r => resolveRoute(origin, r))
  if (typeof c.sourceRoot !== 'string') throw new InfraError('config.sourceRoot is required')
  if (typeof c.readySelector !== 'string' || !c.readySelector.trim()) throw new InfraError('config.readySelector is required')
  const fj = (c.fixtureJson ?? {}) as Record<string, unknown>
  if (typeof fj.seedFile !== 'string') throw new InfraError('config.fixtureJson.seedFile is required')
  const windowMs = num(c.windowMs, 1800, 300, 15000, 'windowMs')
  return {
    project: typeof c.project === 'string' ? c.project : path.basename(path.resolve(baseDir, c.sourceRoot)),
    origin,
    routes: resolvedRoutes,
    sourceRoot: path.resolve(baseDir, c.sourceRoot),
    readySelector: c.readySelector,
    mode: 'disposable-fixture',
    adapter: 'fixture-json',
    fixtureJson: {
      seedFile: path.resolve(baseDir, fj.seedFile),
      storeDirEnv: typeof fj.storeDirEnv === 'string' ? fj.storeDirEnv : 'GHOST_FIXTURE_DIR',
      identityKey: typeof fj.identityKey === 'string' ? fj.identityKey : 'fixture',
      volatileKeys: fj.volatileKeys === undefined ? ['updatedAt', 'createdAt', 'lastSyncedAt'] : strList(fj.volatileKeys, 'fixtureJson.volatileKeys'),
    },
    windowMs,
    baselineMs: num(c.baselineMs, 500, 100, 5000, 'baselineMs'),
    actionTimeoutMs: num(c.actionTimeoutMs, 3000, 250, 15000, 'actionTimeoutMs'),
    attemptCapMs: num(c.attemptCapMs, windowMs + 20000, windowMs + 2000, 120000, 'attemptCapMs'),
    readyTimeoutMs: num(c.readyTimeoutMs, 15000, 1000, 60000, 'readyTimeoutMs'),
    maxControls: num(c.maxControls, 30, 1, 200, 'maxControls'),
    repeatSilent: num(c.repeatSilent, 1, 0, 3, 'repeatSilent'),
    exclude: strList(c.exclude, 'exclude'),
    approvedSubmit: strList(c.approvedSubmit, 'approvedSubmit'),
    ignoreRequests: strList(c.ignoreRequests, 'ignoreRequests'),
    nonceEnv: typeof c.nonceEnv === 'string' ? c.nonceEnv : 'GHOST_AUDIT_NONCE',
    outDir: path.resolve(baseDir, typeof c.outDir === 'string' ? c.outDir : 'artifacts'),
    baseDir,
  }
}

export function loadConfig(file: string, overrides: Record<string, unknown> = {}): GhostConfig {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new InfraError(`cannot read config ${file}: ${(err as Error).message}`)
  }
  return parseConfig({ ...(raw as object), ...overrides }, path.dirname(path.resolve(file)))
}
