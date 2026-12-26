// Configuration: loading, validation and policy checks. Any problem here is an
// infrastructure/config error (exit code 2).
//
// `mode` is the safety opt-in ("disposable-fixture"); `scanMode` is the analysis
// depth (static | browser | deep). Legacy configs without scanMode but with the
// fixture opt-in and a reset adapter default to deep; everything else to static.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseNotifyConfig, type NotifyConfig } from './automation/notify.ts'
import { InfraError } from './errors.ts'
import { parseExpectations, type Expectation } from './expectations.ts'
import { slug } from './fingerprint.ts'
import type { Confidence, ScanMode, Severity, Suppression } from './model.ts'
import { CONFIDENCE_ORDER, SEVERITY_ORDER } from './model.ts'

export { InfraError }

export interface FixtureJsonOptions {
  seedFile: string
  storeDirEnv: string
  identityKey: string
  volatileKeys: string[]
}

export interface PostgresOptions {
  host: string
  port: number
  portEnv?: string
  database: string
  user: string
  passwordEnv: string
  schema: string
  identity: string
  seedFile: string
  tables: { name: string; key: string; volatile?: string[] }[]
}

export interface FormStep {
  fill?: { testId: string; value: string }
  check?: { testId: string }
  select?: { testId: string; value: string }
}

export interface FormJourney {
  id: string
  route: string
  steps: FormStep[]
  submit: { testId: string }
}

export type OutputFormat = 'json' | 'html' | 'md' | 'sarif'

export interface GhostConfig {
  project: string
  projectId: string
  scanMode: ScanMode
  scanModeSource: 'config' | 'legacy-default' | 'default' | 'cli'
  origin: string
  routes: string[]
  sourceRoot: string
  readySelector: string
  mode: 'disposable-fixture' | null
  adapter: 'fixture-json' | 'postgres' | 'none'
  fixtureJson: FixtureJsonOptions
  postgres: PostgresOptions | null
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
  expectations: Expectation[]
  interactions: { allow: string[] } | null
  explore: { depth: number; maxControlsPerRoute: number; budgetMs: number }
  forms: FormJourney[]
  policy: { failOn: 'none' | 'findings' | 'new-findings'; minSeverity: Severity; minConfidence: Confidence; maxFindings: number }
  formats: OutputFormat[]
  suppressions: Suppression[]
  loadingDeadlineMs: number
  settleMs: number
  successPatterns: string[]
  failurePatterns: string[]
  notifications: NotifyConfig
  baseDir: string
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export const ALLOWED_KEYS = [
  '$schema', 'project', 'projectId', 'scanMode', 'origin', 'routes', 'sourceRoot', 'readySelector', 'mode', 'adapter', 'fixtureJson', 'postgres',
  'nonceEnv', 'windowMs', 'baselineMs', 'actionTimeoutMs', 'attemptCapMs', 'readyTimeoutMs', 'maxControls', 'repeatSilent', 'exclude',
  'approvedSubmit', 'ignoreRequests', 'outDir', 'expectations', 'interactions', 'explore', 'forms', 'policy', 'formats', 'suppressions',
  'loadingDeadlineMs', 'settleMs', 'successPatterns', 'failurePatterns', 'notifications',
] as const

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

function obj(v: unknown, name: string, allowed: string[]): Record<string, unknown> {
  if (v === undefined) return {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new InfraError(`${name} must be an object`)
  for (const k of Object.keys(v)) if (!allowed.includes(k)) throw new InfraError(`${name}: unknown key "${k}" (allowed: ${allowed.join(', ')})`)
  return v as Record<string, unknown>
}

function parseSuppressions(v: unknown, baseDir: string): Suppression[] {
  if (v === undefined) return []
  let list: unknown = v
  if (typeof v === 'string') {
    const f = path.resolve(baseDir, v)
    if (!existsSync(f)) throw new InfraError(`suppressions file not found: ${v}`)
    try {
      list = JSON.parse(readFileSync(f, 'utf8')) as unknown
    } catch (err) {
      throw new InfraError(`suppressions file is not valid JSON: ${(err as Error).message}`)
    }
    if (list && typeof list === 'object' && !Array.isArray(list)) list = (list as { suppressions?: unknown }).suppressions
  }
  if (!Array.isArray(list)) throw new InfraError('suppressions must be a list or a path to a JSON file')
  return list.map((s, i) => {
    const o = s as Record<string, unknown>
    for (const k of ['fingerprint', 'reason', 'owner', 'expires']) if (typeof o?.[k] !== 'string' || !(o[k] as string).trim()) throw new InfraError(`suppressions[${i}].${k} is required (reviewed suppressions need fingerprint, reason, owner and expiry)`)
    if (Number.isNaN(new Date(o.expires as string).getTime())) throw new InfraError(`suppressions[${i}].expires is not a date`)
    return { fingerprint: o.fingerprint as string, reason: o.reason as string, owner: o.owner as string, expires: o.expires as string }
  })
}

function parseForms(v: unknown): FormJourney[] {
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new InfraError('forms must be a list of approved form journeys')
  return v.map((f, i) => {
    const o = obj(f, `forms[${i}]`, ['id', 'route', 'steps', 'submit'])
    if (typeof o.id !== 'string' || typeof o.route !== 'string' || !o.route.startsWith('/')) throw new InfraError(`forms[${i}] needs id and route`)
    if (!Array.isArray(o.steps)) throw new InfraError(`forms[${i}].steps must be a list`)
    const steps = o.steps.map((st, j) => {
      const s = obj(st, `forms[${i}].steps[${j}]`, ['fill', 'check', 'select'])
      if (Object.keys(s).length !== 1) throw new InfraError(`forms[${i}].steps[${j}] must have exactly one of fill, check, select`)
      return s as FormStep
    })
    const submit = o.submit as { testId?: unknown }
    if (!submit || typeof submit.testId !== 'string') throw new InfraError(`forms[${i}].submit.testId is required`)
    return { id: o.id, route: o.route, steps, submit: { testId: submit.testId } }
  })
}

export interface ParseOptions {
  /** CLI override for scanMode (CLI beats config beats documented defaults). */
  scanMode?: ScanMode
}

export function parseConfig(raw: unknown, baseDir: string, opts: ParseOptions = {}): GhostConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InfraError('config must be a JSON object')
  const c = raw as Record<string, unknown>
  for (const k of Object.keys(c)) {
    if (!(ALLOWED_KEYS as readonly string[]).includes(k)) {
      if (['resetCommand', 'databaseUrl', 'connectionString'].includes(k)) throw new InfraError(`config.${k} is not supported: resets go through the fixture adapter only`)
      throw new InfraError(`unknown config key "${k}"; allowed keys: ${ALLOWED_KEYS.filter(x => x !== '$schema').join(', ')}`)
    }
  }
  if (c.mode !== undefined && c.mode !== 'disposable-fixture') {
    throw new InfraError('config.mode must be "disposable-fixture"; browser and deep scans only run against an opted-in local fixture')
  }
  const adapter = (c.adapter ?? 'none') as GhostConfig['adapter']
  if (!['fixture-json', 'postgres', 'none'].includes(adapter)) throw new InfraError('config.adapter must be "fixture-json", "postgres" or "none"')

  let scanMode: ScanMode
  let scanModeSource: GhostConfig['scanModeSource']
  if (opts.scanMode) {
    scanMode = opts.scanMode
    scanModeSource = 'cli'
  } else if (c.scanMode !== undefined) {
    if (!['static', 'browser', 'deep'].includes(c.scanMode as string)) throw new InfraError('config.scanMode must be static, browser or deep')
    scanMode = c.scanMode as ScanMode
    scanModeSource = 'config'
  } else if (c.mode === 'disposable-fixture' && adapter !== 'none') {
    scanMode = 'deep'
    scanModeSource = 'legacy-default'
  } else {
    scanMode = 'static'
    scanModeSource = 'default'
  }

  if (typeof c.sourceRoot !== 'string' && scanMode === 'static') throw new InfraError('config.sourceRoot is required')
  const sourceRoot = path.resolve(baseDir, typeof c.sourceRoot === 'string' ? c.sourceRoot : '.')
  const project = typeof c.project === 'string' ? c.project : path.basename(sourceRoot)
  const projectId = typeof c.projectId === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(c.projectId) ? c.projectId : c.projectId === undefined ? slug(project) : (() => { throw new InfraError('projectId must be lowercase letters, digits and dashes') })()

  const runtime = scanMode !== 'static'
  let origin = ''
  let routes: string[] = []
  if (runtime) {
    if (c.mode !== 'disposable-fixture') throw new InfraError(`scanMode ${scanMode} requires "mode": "disposable-fixture" (explicit opt-in for a disposable local app)`)
    origin = validateOrigin(c.origin)
    const list = strList(c.routes, 'routes')
    if (!list.length) throw new InfraError('config.routes must list at least one route')
    routes = list.map(r => resolveRoute(origin, r))
    if (typeof c.readySelector !== 'string' || !c.readySelector.trim()) throw new InfraError('config.readySelector is required for browser and deep scans')
  } else if (c.origin !== undefined) {
    origin = validateOrigin(c.origin)
    routes = strList(c.routes, 'routes').map(r => resolveRoute(origin, r))
  }

  if (scanMode === 'deep' && adapter === 'none') throw new InfraError('scanMode deep needs a reset-capable adapter (fixture-json or postgres); use scanMode browser for apps without server reset')
  if (scanMode === 'browser' && adapter !== 'none') throw new InfraError(`scanMode browser does not use a storage adapter; remove "adapter": "${adapter}" or use scanMode deep`)

  const fj = obj(c.fixtureJson, 'fixtureJson', ['seedFile', 'storeDirEnv', 'identityKey', 'volatileKeys'])
  if (adapter === 'fixture-json' && typeof fj.seedFile !== 'string') throw new InfraError('config.fixtureJson.seedFile is required')

  let postgres: PostgresOptions | null = null
  if (adapter === 'postgres') {
    const pg = obj(c.postgres, 'postgres', ['host', 'port', 'portEnv', 'database', 'user', 'passwordEnv', 'schema', 'identity', 'seedFile', 'tables'])
    for (const k of ['database', 'user', 'passwordEnv', 'schema', 'identity', 'seedFile']) if (typeof pg[k] !== 'string') throw new InfraError(`postgres.${k} is required`)
    if (!Array.isArray(pg.tables) || !pg.tables.length) throw new InfraError('postgres.tables must list the business tables to reset and diff')
    postgres = {
      host: typeof pg.host === 'string' ? pg.host : '127.0.0.1',
      port: num(pg.port, 0, 0, 65535, 'postgres.port'),
      portEnv: typeof pg.portEnv === 'string' ? pg.portEnv : undefined,
      database: pg.database as string,
      user: pg.user as string,
      passwordEnv: pg.passwordEnv as string,
      schema: pg.schema as string,
      identity: pg.identity as string,
      seedFile: path.resolve(baseDir, pg.seedFile as string),
      tables: (pg.tables as Record<string, unknown>[]).map((t, i) => {
        if (typeof t?.name !== 'string' || typeof t?.key !== 'string') throw new InfraError(`postgres.tables[${i}] needs name and key`)
        return { name: t.name, key: t.key, volatile: strList(t.volatile, `postgres.tables[${i}].volatile`) }
      }),
    }
  }

  const inter = obj(c.interactions, 'interactions', ['allow'])
  const interactions = c.interactions === undefined ? null : { allow: strList(inter.allow, 'interactions.allow') }
  if (scanMode === 'browser' && (!interactions || !interactions.allow.length)) {
    throw new InfraError('scanMode browser has no server reset: list the disposable interactions to probe in interactions.allow (CSS selectors, or "*" to allow every safe control explicitly)')
  }

  const ex = obj(c.explore, 'explore', ['depth', 'maxControlsPerRoute', 'budgetMs'])
  const legacy = scanModeSource === 'legacy-default'
  const explore = {
    depth: num(ex.depth, legacy ? 1 : 2, 1, 4, 'explore.depth'),
    maxControlsPerRoute: num(ex.maxControlsPerRoute, 30, 1, 200, 'explore.maxControlsPerRoute'),
    budgetMs: num(ex.budgetMs, 10 * 60_000, 10_000, 3_600_000, 'explore.budgetMs'),
  }

  const pol = obj(c.policy, 'policy', ['failOn', 'minSeverity', 'minConfidence', 'maxFindings'])
  const failOn = (pol.failOn ?? 'none') as GhostConfig['policy']['failOn']
  if (!['none', 'findings', 'new-findings'].includes(failOn)) throw new InfraError('policy.failOn must be none, findings or new-findings')
  const minSeverity = (pol.minSeverity ?? 'info') as Severity
  if (!SEVERITY_ORDER.includes(minSeverity)) throw new InfraError(`policy.minSeverity must be one of ${SEVERITY_ORDER.join(', ')}`)
  const minConfidence = (pol.minConfidence ?? 'low') as Confidence
  if (!CONFIDENCE_ORDER.includes(minConfidence)) throw new InfraError(`policy.minConfidence must be one of ${CONFIDENCE_ORDER.join(', ')}`)
  const maxFindings = num(pol.maxFindings, 0, 0, 10_000, 'policy.maxFindings')

  const formats = (c.formats === undefined ? ['json', 'html'] : strList(c.formats, 'formats')) as OutputFormat[]
  for (const f of formats) if (!['json', 'html', 'md', 'sarif'].includes(f)) throw new InfraError(`unknown format ${f}; use json, html, md or sarif`)
  if (!formats.includes('json')) formats.unshift('json')

  const windowMs = num(c.windowMs, 1800, 300, 15000, 'windowMs')
  for (const k of ['successPatterns', 'failurePatterns'] as const) {
    for (const p of strList(c[k], k)) {
      try {
        new RegExp(p, 'i')
      } catch {
        throw new InfraError(`${k}: invalid regular expression ${p}`)
      }
    }
  }
  return {
    project,
    projectId,
    scanMode,
    scanModeSource,
    origin,
    routes,
    sourceRoot,
    readySelector: typeof c.readySelector === 'string' ? c.readySelector : '',
    mode: c.mode === 'disposable-fixture' ? 'disposable-fixture' : null,
    adapter,
    fixtureJson: {
      seedFile: path.resolve(baseDir, typeof fj.seedFile === 'string' ? fj.seedFile : 'seed.json'),
      storeDirEnv: typeof fj.storeDirEnv === 'string' ? fj.storeDirEnv : 'GHOST_FIXTURE_DIR',
      identityKey: typeof fj.identityKey === 'string' ? fj.identityKey : 'fixture',
      volatileKeys: fj.volatileKeys === undefined ? ['updatedAt', 'createdAt', 'lastSyncedAt'] : strList(fj.volatileKeys, 'fixtureJson.volatileKeys'),
    },
    postgres,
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
    expectations: parseExpectations(c.expectations),
    interactions,
    explore,
    forms: parseForms(c.forms),
    policy: { failOn, minSeverity, minConfidence, maxFindings },
    formats,
    suppressions: parseSuppressions(c.suppressions, baseDir),
    loadingDeadlineMs: num(c.loadingDeadlineMs, Math.min(1000, windowMs - 100), 100, 15000, 'loadingDeadlineMs'),
    settleMs: num(c.settleMs, 400, 0, 10000, 'settleMs'),
    successPatterns: strList(c.successPatterns, 'successPatterns'),
    failurePatterns: strList(c.failurePatterns, 'failurePatterns'),
    notifications: parseNotifyConfig(c.notifications),
    baseDir,
  }
}

export function loadConfig(file: string, overrides: Record<string, unknown> = {}, opts: ParseOptions = {}): GhostConfig {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new InfraError(`cannot read config ${file}: ${(err as Error).message}`)
  }
  return parseConfig({ ...(raw as object), ...overrides }, path.dirname(path.resolve(file)), opts)
}

/** Config for `scan --mode static --source-root <dir>` with no config file. */
export function staticConfig(sourceRoot: string, extra: Record<string, unknown> = {}): GhostConfig {
  return parseConfig({ sourceRoot, scanMode: 'static', outDir: path.join(sourceRoot, 'artifacts'), ...extra }, process.cwd())
}
