// Scan orchestration: handshake → source index → discovery → isolated probes →
// correlation → report. Always writes whatever it has, even when stopping early.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { analyzeSource, type SourceIndex } from '../analyzer/source.ts'
import { InfraError, type GhostConfig } from '../config.ts'
import { classify, matchSource, reproSteps } from '../correlate.ts'
import { CancelledError, CapabilityError } from '../errors.ts'
import { expectationsFor } from '../expectations.ts'
import { FINGERPRINT_VERSION } from '../fingerprint.ts'
import {
  ANALYZER_VERSION,
  REPORT_SCHEMA,
  SCANNER_VERSION,
  emptyCounts,
  type Advisory,
  type AttemptRecord,
  type Isolation,
  type ControlLocator,
  type ControlResult,
  type Exclusion,
  type ExclusionReason,
  type ReportModel,
  type SensorStatus,
} from '../model.ts'
import { writeReport } from '../report/write.ts'
import { DEFAULT_FAILURE_PATTERNS, DEFAULT_SUCCESS_PATTERNS, evaluateFindings } from '../rules/evaluate.ts'
import { RULE_VERSIONS } from '../rules/registry.ts'
import { FixtureJsonAdapter, ResetError } from './adapters/fixtureJson.ts'
import { DEEP_REQUIRED, requireCapabilities, type StorageAdapter } from './adapters/types.ts'
import { NAME_SHIM, inventoryControls, type RawControl } from './inpage.ts'
import { runAttempt, sanitizeText, type SetupAction } from './probe.ts'

export type ScanEvent =
  | { type: 'phase'; phase: 'handshake' | 'source' | 'discover' | 'probe' | 'explore' | 'rules' | 'write'; detail: string }
  | { type: 'route'; route: string; discovered: number; eligible: number }
  | { type: 'attempt'; n: number; total: number; label: string; attempt: number; state: string }
  | { type: 'done'; status: 'complete' | 'partial'; reason: string | null }

export interface ScanOptions {
  config: GhostConfig
  env?: NodeJS.ProcessEnv
  reverse?: boolean
  log?: (msg: string) => void
  runId?: string
  /** Cancellation: stops between attempts and writes a partial report. */
  signal?: AbortSignal
  onEvent?: (e: ScanEvent) => void
  /** Overrides adapter construction (tests, custom adapters). */
  adapterFactory?: (config: GhostConfig, env: NodeJS.ProcessEnv) => StorageAdapter | Promise<StorageAdapter>
}

export interface ScanOutcome {
  report: ReportModel
  dir: string
  htmlPath: string
  jsonPath: string
}

interface Candidate {
  route: string
  raw: RawControl
  locator: ControlLocator
  id: string
  /** Prerequisite actions that reveal or prepare this control, replayed before its baseline. */
  setup?: SetupAction[]
  path?: string[]
}

const POLICY: [ExclusionReason, RegExp][] = [
  ['policy-destructive', /\b(delete|remove|destroy|erase|drop|wipe|revoke|archive)\b/i],
  ['policy-logout', /\b(log\s?out|sign\s?out)\b/i],
  ['policy-purchase', /\b(buy|purchase|checkout|pay|place order|subscribe)\b/i],
  ['policy-send', /\b(send|publish|submit order|email)\b/i],
  ['policy-upload', /\b(upload|attach file)\b/i],
]

export function policyReason(raw: RawControl, approvedSubmit: string[]): { reason: ExclusionReason; detail: string } | null {
  for (const [reason, re] of POLICY) {
    if (re.test(raw.name)) return { reason, detail: `label matches the ${reason.replace('policy-', '')} safety rule` }
  }
  const isSubmit = raw.type === 'submit' || ((raw.tag === 'button' || raw.tag === 'input') && raw.type === null && raw.inForm)
  if (isSubmit && !approvedSubmit.includes(raw.testId ?? '\0') && !approvedSubmit.includes(raw.name)) {
    return { reason: 'policy-submit', detail: 'form submit control not listed in approvedSubmit' }
  }
  return null
}

export function controlId(route: string, loc: ControlLocator): string {
  const key = loc.strategy === 'testid' ? `tid:${loc.testId}` : `${loc.role}:${loc.name}`
  return 'c-' + createHash('sha256').update(`${route}|${key}`).digest('hex').slice(0, 12)
}

export function newRunId(): string {
  const d = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  return `${d}-${randomBytes(3).toString('hex')}`
}

async function reachable(config: GhostConfig): Promise<void> {
  try {
    const res = await fetch(new URL(config.routes[0], config.origin), { signal: AbortSignal.timeout(5000), redirect: 'manual' })
    await res.body?.cancel()
  } catch (err) {
    throw new InfraError(`app is not reachable at ${config.origin}: ${(err as Error).message}`)
  }
}

async function handshake(config: GhostConfig, env: NodeJS.ProcessEnv): Promise<{ fixture: string; detail: string }> {
  const nonce = env[config.nonceEnv]
  if (config.scanMode === 'browser' && !nonce) {
    await reachable(config)
    return { fixture: '', detail: 'no nonce handshake (browser mode); opt-in comes from the config and the loopback origin' }
  }
  if (!nonce || nonce.length < 16) throw new InfraError(`${config.nonceEnv} is not set (or too short); the fixture handshake needs the per-run nonce`)
  let body: Record<string, unknown>
  try {
    const res = await fetch(`${config.origin}/api/audit-ready`, { signal: AbortSignal.timeout(5000), redirect: 'manual' })
    if (res.status !== 200) throw new InfraError(`fixture handshake returned HTTP ${res.status}`)
    body = (await res.json()) as Record<string, unknown>
  } catch (err) {
    if (err instanceof InfraError) throw err
    throw new InfraError(`fixture handshake failed at ${config.origin}/api/audit-ready: ${(err as Error).message}`)
  }
  if (body.ready !== true) throw new InfraError('fixture handshake: fixture is not ready')
  if (body.nonce !== nonce) throw new InfraError('fixture handshake: nonce mismatch; this server was not started for this run')
  if (body.mode !== 'disposable-fixture') throw new InfraError('fixture handshake: server does not declare disposable-fixture mode')
  if (body.storage !== config.adapter) throw new InfraError(`fixture handshake: storage ${String(body.storage)} does not match adapter ${config.adapter}`)
  return { fixture: String(body.fixture ?? ''), detail: 'nonce, mode and storage matched' }
}

async function discover(
  browser: Browser,
  config: GhostConfig,
  adapter: StorageAdapter | null,
  route: string,
  exclusions: Exclusion[],
  setup: SetupAction[] = [],
  path: string[] = [],
): Promise<{ candidates: Candidate[]; discovered: number; raws: RawControl[] }> {
  if (adapter) await adapter.reset()
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 860 } })
  try {
    await context.route('**/*', r => (new URL(r.request().url()).origin === config.origin ? r.continue() : r.abort('blockedbyclient')))
    await context.addInitScript(NAME_SHIM)
    const page: Page = await context.newPage()
    await page.goto(new URL(route, config.origin).toString(), { waitUntil: 'domcontentloaded', timeout: config.readyTimeoutMs })
    try {
      await page.waitForSelector(config.readySelector, { state: 'attached', timeout: config.readyTimeoutMs })
    } catch {
      throw new InfraError(`route ${route} never reached readiness (${config.readySelector})`)
    }
    const landed = new URL(page.url())
    if (landed.origin !== config.origin || landed.pathname !== route) throw new InfraError(`route ${route} resolved to ${landed.origin === config.origin ? landed.pathname : 'another origin'}`)
    for (const step of setup) {
      if (step.kind !== 'click') continue
      const l = step.locator.strategy === 'testid' ? page.getByTestId(step.locator.testId!) : page.getByRole(step.locator.role as Parameters<Page['getByRole']>[0], { name: step.locator.name, exact: true })
      if ((await l.count()) !== 1) return { candidates: [], discovered: 0, raws: [] }
      await l.click({ timeout: config.actionTimeoutMs })
      await page.waitForTimeout(400)
    }
    for (const sel of [...config.exclude, ...(config.interactions?.allow.filter(a => a !== '*') ?? [])]) {
      const ok = await page.evaluate(s => {
        try {
          document.querySelector(s)
          return true
        } catch {
          return false
        }
      }, sel)
      if (!ok) throw new InfraError(`invalid exclude selector: ${sel}`)
    }
    const raws = await page.evaluate(inventoryControls, config.exclude)
    const candidates: Candidate[] = []
    const seen = new Set<string>()
    const ex = (raw: RawControl, reason: ExclusionReason, detail: string) =>
      exclusions.push({ route, role: raw.role, label: sanitizeText(raw.name || '(no name)', 80), testId: raw.testId ?? undefined, reason, detail })
    for (const raw of raws) {
      if (raw.disabled) {
        ex(raw, 'disabled', 'control is disabled')
        continue
      }
      if (raw.excluded) {
        ex(raw, 'excluded-by-config', 'matches a config exclude selector')
        continue
      }
      if (raw.role === 'link' && raw.hrefOrigin !== config.origin) {
        ex(raw, 'external-link', 'link leaves the fixture origin')
        continue
      }
      const pol = policyReason(raw, config.approvedSubmit)
      if (pol) {
        ex(raw, pol.reason, pol.detail)
        continue
      }
      if (config.scanMode === 'browser' && config.interactions && !config.interactions.allow.includes('*')) {
        const allowSel = config.interactions.allow
        const target = raw.testId && (await page.getByTestId(raw.testId).count()) === 1
          ? page.getByTestId(raw.testId)
          : raw.name && (await page.getByRole(raw.role as Parameters<Page['getByRole']>[0], { name: raw.name, exact: true }).count()) === 1
            ? page.getByRole(raw.role as Parameters<Page['getByRole']>[0], { name: raw.name, exact: true })
            : null
        const allowed = target ? await target.evaluate((el, sels) => sels.some(s => el.matches(s) || !!el.closest(s)), allowSel) : false
        if (!allowed) {
          ex(raw, 'not-allowed-without-reset', 'browser mode has no server reset; only controls in interactions.allow are probed')
          continue
        }
      }
      if (!raw.name && !raw.testId) {
        ex(raw, 'no-accessible-name', 'no accessible name or test ID to locate it by')
        continue
      }
      let locator: ControlLocator | null = null
      if (raw.testId && (await page.getByTestId(raw.testId).count()) === 1) {
        locator = { strategy: 'testid', testId: raw.testId, role: raw.role, name: raw.name }
      } else if (raw.name && (await page.getByRole(raw.role, { name: raw.name, exact: true }).count()) === 1) {
        locator = { strategy: 'role-name', role: raw.role, name: raw.name }
      }
      if (!locator) {
        const n = raw.name ? await page.getByRole(raw.role, { name: raw.name, exact: true }).count() : 0
        ex(raw, n > 1 || raw.testId ? 'duplicate-locator' : 'unlocatable', n > 1 || raw.testId ? 'no unique test ID or role/name; GhostAudit never guesses an index' : 'accessible name could not be resolved by the browser')
        continue
      }
      const id = setup.length ? controlId(route + ' > ' + path.join(' > '), locator) : controlId(route, locator)
      if (seen.has(id)) {
        ex(raw, 'duplicate-locator', 'same locator already inventoried')
        continue
      }
      seen.add(id)
      candidates.push(setup.length ? { route, raw, locator, id, setup, path } : { route, raw, locator, id })
    }
    return { candidates, discovered: raws.length, raws }
  } finally {
    await context.close().catch(() => {})
  }
}

function andSensors(list: SensorStatus[]): SensorStatus {
  const keys: (keyof SensorStatus)[] = ['network', 'console', 'pageErrors', 'dialogs', 'downloads', 'popups', 'dom', 'storage', 'screenshots']
  const out = {} as SensorStatus
  for (const k of keys) out[k] = list.length > 0 && list.every(s => s[k])
  return out
}

export function gitInfo(cwd: string): RunInfoGit {
  const run = (args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim()
  try {
    const revision = run(['rev-parse', 'HEAD'])
    let branch: string | null = run(['rev-parse', '--abbrev-ref', 'HEAD'])
    if (branch === 'HEAD') branch = null
    const dirty = run(['status', '--porcelain', '--untracked-files=no']).length > 0
    return { revision, branch, dirty }
  } catch {
    return null
  }
}
type RunInfoGit = { revision: string | null; branch: string | null; dirty: boolean | null } | null

export async function createAdapter(config: GhostConfig, env: NodeJS.ProcessEnv): Promise<StorageAdapter | null> {
  if (config.adapter === 'none') return null
  if (config.adapter === 'fixture-json') return new FixtureJsonAdapter(config.fixtureJson, env)
  if (config.adapter === 'postgres') {
    if (!config.postgres) throw new InfraError('adapter postgres needs a postgres config block')
    const { PostgresAdapter } = await import('./adapters/postgres.ts')
    return PostgresAdapter.connect(config.postgres, env)
  }
  throw new InfraError(`unknown adapter ${String(config.adapter)}`)
}

function isolationFor(mode: GhostConfig['scanMode']): Isolation {
  return mode === 'deep' ? 'full' : mode === 'browser' ? 'partial' : 'none'
}

function locKey(loc: ControlLocator): string {
  return loc.strategy === 'testid' ? `tid:${loc.testId}` : `${loc.role}:${loc.name}`
}

/** Static-only observations: never findings, never verdicts. */
export function advisoriesFrom(index: SourceIndex): Advisory[] {
  const out: Advisory[] = []
  for (const c of index.controls) {
    const interesting = c.kind === 'NO_HANDLER' || c.kind === 'EMPTY' || (c.guarded && c.kind === 'REACHES_SINK')
    if (!interesting) continue
    const reason = c.kind === 'NO_HANDLER' || c.kind === 'EMPTY' ? c.kindReason : `Reaches a sink only past a guard: ${c.kindReason}`
    out.push({
      id: 'adv-' + createHash('sha256').update(`${c.file}:${c.line}:${c.tag}:${c.testId ?? ''}`).digest('hex').slice(0, 10),
      file: c.file,
      line: c.line,
      role: c.role,
      label: c.label,
      testId: c.testId,
      kind: c.kind,
      reason,
      chain: c.chain,
    })
  }
  return out
}

function stateOf(a: AttemptRecord): string {
  return !a.complete ? `incomplete (${a.failures[0]})` : a.error ? 'error' : a.ambiguous ? 'ambiguous' : a.effect === true ? 'effect' : a.effect === null ? 'activity only' : 'quiet'
}

export async function scan(opts: ScanOptions): Promise<ScanOutcome> {
  const { config } = opts
  const env = opts.env ?? process.env
  const log = opts.log ?? (() => {})
  const emit = (e: ScanEvent) => {
    try {
      opts.onEvent?.(e)
    } catch {
      /* listeners never break a scan */
    }
  }
  const runId = opts.runId ?? newRunId()
  const dir = path.join(config.outDir, runId)
  const shotsDir = path.join(dir, 'shots')
  mkdirSync(shotsDir, { recursive: true })
  const started = Date.now()
  const isolation = isolationFor(config.scanMode)
  const report: ReportModel = {
    schema: REPORT_SCHEMA,
    run: {
      runId,
      project: config.project,
      startedAt: new Date(started).toISOString(),
      durationMs: 0,
      status: 'partial',
      partialReason: 'scan did not finish',
      mode: config.mode,
      adapter: config.adapter,
      origin: config.origin,
      routes: config.routes,
      analyzerVersion: ANALYZER_VERSION,
      timing: { windowMs: config.windowMs, baselineMs: config.baselineMs, actionTimeoutMs: config.actionTimeoutMs, attemptCapMs: config.attemptCapMs, repeatSilent: config.repeatSilent },
      order: opts.reverse ? 'reverse' : 'discovery',
      sensors: andSensors([]),
      handshake: { ok: false, fixture: null, detail: config.scanMode === 'static' ? 'not applicable (static mode)' : 'not attempted' },
      scanMode: config.scanMode,
      isolation,
      projectId: config.projectId,
      scannerVersion: SCANNER_VERSION,
      ruleVersions: { ...RULE_VERSIONS },
      fingerprintVersion: FINGERPRINT_VERSION,
      git: gitInfo(config.baseDir),
      adapterCapabilities: null,
      explore: config.scanMode === 'static' ? null : { ...config.explore },
      expectations: config.expectations.length,
      configScope: { routes: config.routes, exclude: config.exclude, maxControls: config.maxControls },
    },
    coverage: { discovered: 0, eligible: 0, tested: 0, attempts: 0, skipped: 0, inconclusive: 0, sourceControls: 0, sourceControlsNotSeen: 0, unavailable: 0, bounded: 0 },
    counts: emptyCounts(),
    exclusions: [],
    results: [],
    findings: [],
    ruleTrace: [],
    advisories: [],
    warnings: [],
    notes: [],
  }
  let browser: Browser | null = null
  let index: SourceIndex | null = null
  let adapter: StorageAdapter | null = null
  const candidates: Candidate[] = []
  try {
    log(`[scan] run ${runId} (${config.scanMode} mode)${config.scanMode === 'static' ? '' : ` against ${config.origin}`}`)
    if (opts.signal?.aborted) throw new CancelledError()

    if (config.scanMode !== 'static') {
      emit({ type: 'phase', phase: 'handshake', detail: config.origin })
      const hs = await handshake(config, env)
      if (config.scanMode === 'deep') {
        adapter = opts.adapterFactory ? await opts.adapterFactory(config, env) : await createAdapter(config, env)
        if (!adapter) throw new CapabilityError('deep mode needs a storage adapter with verified reset; none is configured')
        report.run.adapterCapabilities = { ...adapter.capabilities }
        requireCapabilities(adapter, DEEP_REQUIRED, 'deep mode')
        await adapter.checkIdentity()
        if (hs.fixture !== adapter.identity) throw new InfraError('fixture handshake: running fixture identity does not match the configured seed')
        log(`[scan] handshake ok (fixture ${hs.fixture}); seed digest ${adapter.seedDigest}`)
      } else {
        log(`[scan] browser mode: ${hs.detail}; server state is not reset between probes (isolation: partial)`)
      }
      report.run.handshake = { ok: true, fixture: hs.fixture || null, detail: hs.detail }
    }

    emit({ type: 'phase', phase: 'source', detail: config.sourceRoot })
    if (!existsSync(config.sourceRoot)) throw new InfraError(`sourceRoot does not exist: ${config.sourceRoot}`)
    index = analyzeSource(config.sourceRoot)
    report.coverage.sourceControls = index.controls.length
    log(`[scan] source: ${index.files.length} owned files, ${index.controls.length} JSX controls`)

    if (config.scanMode === 'static') {
      report.advisories = advisoriesFrom(index)
      report.run.status = 'complete'
      report.run.partialReason = null
      log(`[scan] static mode: ${report.advisories.length} advisories (no browser, no runtime verdicts)`)
    } else {
      try {
        browser = await chromium.launch({ headless: true })
      } catch (err) {
        throw new InfraError(`Chromium could not start (run npm run setup): ${(err as Error).message.split('\n')[0]}`)
      }

      emit({ type: 'phase', phase: 'discover', detail: config.routes.join(', ') })
      const perRoute = new Map<string, number>()
      for (const route of config.routes) {
        const d = await discover(browser, config, adapter, route, report.exclusions)
        report.coverage.discovered += d.discovered
        candidates.push(...d.candidates)
        perRoute.set(route, d.candidates.length)
        log(`[scan] ${route}: ${d.discovered} visible controls, ${d.candidates.length} eligible`)
        emit({ type: 'route', route, discovered: d.discovered, eligible: d.candidates.length })
      }
      // Approved form journeys: the submit is probed after the declared fill steps.
      for (const f of config.forms) {
        if (!config.routes.includes(f.route)) {
          report.warnings.push(`form journey ${f.id} targets ${f.route}, which is not in routes; it was not run`)
          continue
        }
        const setup: SetupAction[] = f.steps.map(st =>
          st.fill ? { kind: 'fill', testId: st.fill.testId, value: st.fill.value } : st.check ? { kind: 'check', testId: st.check.testId } : { kind: 'select', testId: st.select!.testId, value: st.select!.value },
        )
        const locator: ControlLocator = { strategy: 'testid', testId: f.submit.testId, role: 'button', name: `form journey ${f.id}` }
        const raw = { role: 'button', name: locator.name, testId: f.submit.testId } as RawControl
        candidates.push({ route: f.route, raw, locator, id: controlId(`${f.route} form ${f.id}`, locator), setup, path: [`form journey ${f.id} (${setup.length} step${setup.length === 1 ? '' : 's'})`] })
      }

      const capEligible = (list: Candidate[]): Candidate[] => {
        if (list.length <= config.maxControls) return list
        for (const c of list.slice(config.maxControls)) {
          report.exclusions.push({ route: c.route, role: c.raw.role, label: sanitizeText(c.raw.name, 80), testId: c.raw.testId ?? undefined, reason: 'capped', detail: `beyond maxControls=${config.maxControls}` })
        }
        report.coverage.bounded = (report.coverage.bounded ?? 0) + list.length - config.maxControls
        return list.slice(0, config.maxControls)
      }
      let eligible = capEligible(candidates)
      report.coverage.eligible = eligible.length
      const probeEnv = { browser, config, adapter, shotsDir, log }
      const probed = new Set<string>()
      let n = 0
      const probe = async (c: Candidate, total: number) => {
        n++
        if (opts.signal?.aborted) throw new CancelledError()
        probed.add(c.id)
        const opaqueId = createHash('sha256').update(`${runId}|${c.id}`).digest('hex').slice(0, 10)
        const attempts: AttemptRecord[] = []
        const label = `${c.route}${c.path?.length ? ' › ' + c.path.join(' › ') : ''} ${c.locator.role} “${sanitizeText(c.locator.name, 40)}”`
        const exps = expectationsFor(config.expectations, c.route, { testId: c.locator.testId ?? null, role: c.locator.role, name: c.locator.name })
        for (let i = 1; i <= 1 + config.repeatSilent; i++) {
          const a = await runAttempt(probeEnv, { route: c.route, locator: c.locator, opaqueId }, i, { expectations: exps, isolation, signal: opts.signal, setup: c.setup })
          attempts.push(a)
          const state = stateOf(a)
          log(`[scan] ${n}/${total} ${label} attempt ${i}: ${state}  reset ${a.reset?.verified ? 'verified ' + a.reset.observedDigest : 'n/a'}  ${a.durationMs} ms`)
          emit({ type: 'attempt', n, total, label, attempt: i, state })
          const silent = a.complete && a.effect === false && !a.error && !a.ambiguous
          if (!silent) break
        }
        const m = index ? matchSource({ route: c.route, role: c.locator.role, name: c.locator.name, testId: c.locator.testId ?? null }, index) : null
        const match = m?.match ?? { method: 'none' as const, status: 'UNRESOLVED' as const, candidates: 0, note: 'no source index' }
        const cl = classify(m?.control ?? null, match, attempts, config.windowMs)
        const repro = reproSteps(c.route, c.locator, config.readySelector, config.windowMs, config.scanMode === 'browser' ? 'browser' : 'deep')
        if (c.setup?.length) repro.splice(2, 0, ...c.setup.map((st, k) => `Prerequisite ${k + 1}: ${st.kind === 'click' ? `click “${sanitizeText(st.label, 40)}”` : st.kind === 'fill' ? `fill test ID ${st.testId}` : st.kind === 'check' ? `check test ID ${st.testId}` : `select in test ID ${st.testId}`}.`))
        const result: ControlResult = {
          id: c.id,
          route: c.route,
          role: c.locator.role,
          label: sanitizeText(c.locator.name, 120),
          locator: c.locator,
          source: match,
          kind: cl.kind,
          kindReason: cl.kindReason,
          chain: cl.chain,
          verdict: cl.verdict,
          question: cl.question,
          rationale: cl.rationale,
          limitation: cl.limitation,
          repro,
          attempts,
        }
        if (c.path?.length) result.path = c.path
        report.results.push(result)
        return result
      }

      emit({ type: 'phase', phase: 'probe', detail: `${eligible.length} controls` })
      const order = opts.reverse ? [...eligible].reverse() : eligible
      for (const c of order) await probe(c, order.length)

      // Bounded breadth-first exploration: controls revealed by an effective click
      // on the same route, replayed from a fresh load each time.
      if (config.explore.depth > 1) {
        emit({ type: 'phase', phase: 'explore', detail: `depth ${config.explore.depth}` })
        const deadline = started + config.explore.budgetMs
        const seenKeys = new Map<string, Set<string>>()
        for (const c of eligible) {
          const set = seenKeys.get(c.route) ?? new Set<string>()
          set.add(locKey(c.locator))
          seenKeys.set(c.route, set)
        }
        let frontier = report.results.filter(r => !r.path && r.verdict === 'EFFECT_OBSERVED' && r.attempts.every(a => a.urlBefore === a.urlAfter))
        const byId = new Map(eligible.map(c => [c.id, c]))
        for (let depth = 2; depth <= config.explore.depth && frontier.length; depth++) {
          const next: ControlResult[] = []
          for (const parent of frontier) {
            const pc = byId.get(parent.id)
            if (!pc) continue
            const setup: SetupAction[] = [...(pc.setup ?? []), { kind: 'click', locator: pc.locator, label: pc.locator.name }]
            const pathLabels = [...(pc.path ?? []), pc.locator.name]
            const budgetLeft = () => Date.now() < deadline
            if (!budgetLeft()) {
              report.exclusions.push({ route: pc.route, role: pc.locator.role, label: sanitizeText(pc.locator.name, 80), testId: pc.locator.testId, reason: 'explore-budget', detail: `controls behind this one were not explored: wall-clock budget ${config.explore.budgetMs} ms reached` })
              report.coverage.bounded = (report.coverage.bounded ?? 0) + 1
              continue
            }
            const local: Exclusion[] = []
            const d = await discover(browser, config, adapter, pc.route, local, setup, pathLabels)
            const seen = seenKeys.get(pc.route)!
            const fresh: Candidate[] = []
            for (const nc of d.candidates) {
              const k = locKey(nc.locator)
              if (seen.has(k)) continue // cycle / already explored at a shallower depth
              seen.add(k)
              fresh.push(nc)
            }
            for (const e of local) if (!report.exclusions.some(x => x.route === e.route && x.label === e.label && x.reason === e.reason)) report.exclusions.push({ ...e, detail: `${e.detail} (behind ${sanitizeText(pc.locator.name, 40)})` })
            const room = Math.max(0, config.explore.maxControlsPerRoute - (perRoute.get(pc.route) ?? 0))
            for (const over of fresh.slice(room)) {
              report.exclusions.push({ route: over.route, role: over.locator.role, label: sanitizeText(over.locator.name, 80), testId: over.locator.testId, reason: 'capped', detail: `beyond explore.maxControlsPerRoute=${config.explore.maxControlsPerRoute}` })
              report.coverage.bounded = (report.coverage.bounded ?? 0) + 1
            }
            const take = fresh.slice(0, room)
            perRoute.set(pc.route, (perRoute.get(pc.route) ?? 0) + take.length)
            report.coverage.discovered += d.discovered ? take.length : 0
            log(`[scan] explore depth ${depth}: ${take.length} new control(s) behind “${sanitizeText(pc.locator.name, 40)}”`)
            for (const nc of take) {
              if (Date.now() >= deadline) {
                report.exclusions.push({ route: nc.route, role: nc.locator.role, label: sanitizeText(nc.locator.name, 80), testId: nc.locator.testId, reason: 'explore-budget', detail: `wall-clock budget ${config.explore.budgetMs} ms reached` })
                report.coverage.bounded = (report.coverage.bounded ?? 0) + 1
                continue
              }
              eligible = [...eligible, nc]
              report.coverage.eligible = eligible.length
              byId.set(nc.id, nc)
              candidates.push(nc)
              const r = await probe(nc, n + 1)
              if (r.verdict === 'EFFECT_OBSERVED' && r.attempts.every(a => a.urlBefore === a.urlAfter)) next.push(r)
            }
          }
          if (depth === config.explore.depth && next.length) {
            for (const r of next) report.exclusions.push({ route: r.route, role: r.role, label: r.label, testId: r.locator.testId, reason: 'explore-depth', detail: `controls behind this one are beyond explore.depth=${config.explore.depth}` })
          }
          frontier = next
        }
        report.coverage.eligible = eligible.length
      }
      report.coverage.eligible = eligible.length
      report.run.status = 'complete'
      report.run.partialReason = null
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    report.run.status = 'partial'
    report.run.partialReason = err instanceof CancelledError ? 'cancelled by user' : err instanceof ResetError ? `reset failed: ${msg}` : msg
    log(`[scan] stopped: ${report.run.partialReason}`)
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (adapter) await Promise.resolve(adapter.cleanup()).catch(() => {})
  }

  // Results are stored in discovery order regardless of probe order.
  const pos = new Map(candidates.map((c, i) => [c.id, i]))
  report.results.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0))
  for (const r of report.results) report.counts[r.verdict]++
  report.coverage.tested = report.results.filter(r => r.attempts.length > 0).length
  report.coverage.attempts = report.results.reduce((s, r) => s + r.attempts.length, 0)
  report.coverage.skipped = report.exclusions.length
  report.coverage.inconclusive = report.counts.INCONCLUSIVE
  report.coverage.unavailable = report.results.filter(r => r.attempts.some(a => !a.complete)).length
  if (index && config.scanMode !== 'static') {
    const matched = new Set(report.results.filter(r => r.source.status === 'MATCHED').map(r => `${r.source.file}:${r.source.line}`))
    const scoped = new Set(config.routes.flatMap(rt => [...(index!.routeScopes.get(rt) ?? [])]))
    report.coverage.sourceControlsNotSeen = index.controls.filter(c => scoped.has(c.file) && !matched.has(`${c.file}:${c.line}`)).length
  }
  report.run.sensors = andSensors(report.results.flatMap(r => r.attempts.map(a => a.sensors)))

  emit({ type: 'phase', phase: 'rules', detail: `${report.results.length} results` })
  const re = (list: string[], def: RegExp[]) => (list.length ? list.map(p => new RegExp(p, 'i')) : def)
  const ev = evaluateFindings(report.results, {
    projectId: config.projectId,
    expectations: config.expectations,
    scanMode: config.scanMode,
    isolation,
    settings: { loadingDeadlineMs: config.loadingDeadlineMs, windowMs: config.windowMs, successPatterns: re(config.successPatterns, DEFAULT_SUCCESS_PATTERNS), failurePatterns: re(config.failurePatterns, DEFAULT_FAILURE_PATTERNS) },
    suppressions: config.suppressions,
  })
  report.findings = ev.findings
  report.ruleTrace = ev.trace
  report.warnings.push(...ev.warnings)
  report.run.durationMs = Date.now() - started

  if (report.coverage.sourceControlsNotSeen) {
    report.notes.push(`${report.coverage.sourceControlsNotSeen} JSX controls in the scanned routes' source were not visible on first load${config.explore.depth > 1 ? ' or within the exploration depth' : ' (for example inside closed drawers)'}. They were not tested and are not findings.`)
  }
  if (config.scanMode === 'browser') report.notes.push('Browser mode: server state was not reset between probes (isolation: partial). State-dependent conclusions carry lower confidence.')
  if (config.scanMode === 'static') report.notes.push('Static mode: no browser was started. Advisories are source observations, not runtime verdicts or findings.')
  else report.notes.push('Effects later than the observation window, background jobs and unapproved multi-step flows are not observed. Clipboard writes are detected as events; their content is never read.')
  emit({ type: 'phase', phase: 'write', detail: dir })
  const { htmlPath, jsonPath } = writeReport(dir, report)
  emit({ type: 'done', status: report.run.status, reason: report.run.partialReason })
  return { report, dir, htmlPath, jsonPath }
}
