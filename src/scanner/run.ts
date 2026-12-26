// Scan orchestration: handshake → source index → discovery → isolated probes →
// correlation → report. Always writes whatever it has, even when stopping early.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { analyzeSource, type SourceIndex } from '../analyzer/source.ts'
import { InfraError, type GhostConfig } from '../config.ts'
import { classify, matchSource, reproSteps } from '../correlate.ts'
import {
  ANALYZER_VERSION,
  REPORT_SCHEMA,
  emptyCounts,
  type ControlLocator,
  type ControlResult,
  type Exclusion,
  type ExclusionReason,
  type ReportModel,
  type SensorStatus,
} from '../model.ts'
import { writeReport } from '../report/write.ts'
import { FixtureJsonAdapter, ResetError } from './adapters/fixtureJson.ts'
import { NAME_SHIM, inventoryControls, type RawControl } from './inpage.ts'
import { runAttempt, sanitizeText } from './probe.ts'

export interface ScanOptions {
  config: GhostConfig
  env?: NodeJS.ProcessEnv
  reverse?: boolean
  log?: (msg: string) => void
  runId?: string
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

async function handshake(config: GhostConfig, env: NodeJS.ProcessEnv): Promise<{ fixture: string; detail: string }> {
  const nonce = env[config.nonceEnv]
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
  adapter: FixtureJsonAdapter,
  route: string,
  exclusions: Exclusion[],
): Promise<{ candidates: Candidate[]; discovered: number }> {
  adapter.reset()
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
    for (const sel of config.exclude) {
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
      const id = controlId(route, locator)
      if (seen.has(id)) {
        ex(raw, 'duplicate-locator', 'same locator already inventoried')
        continue
      }
      seen.add(id)
      candidates.push({ route, raw, locator, id })
    }
    return { candidates, discovered: raws.length }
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

export async function scan(opts: ScanOptions): Promise<ScanOutcome> {
  const { config } = opts
  const env = opts.env ?? process.env
  const log = opts.log ?? (() => {})
  const runId = opts.runId ?? newRunId()
  const dir = path.join(config.outDir, runId)
  const shotsDir = path.join(dir, 'shots')
  mkdirSync(shotsDir, { recursive: true })
  const started = Date.now()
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
      handshake: { ok: false, fixture: null, detail: 'not attempted' },
    },
    coverage: { discovered: 0, eligible: 0, tested: 0, attempts: 0, skipped: 0, inconclusive: 0, sourceControls: 0, sourceControlsNotSeen: 0 },
    counts: emptyCounts(),
    exclusions: [],
    results: [],
    notes: [],
  }
  let browser: Browser | null = null
  let index: SourceIndex | null = null
  const candidates: Candidate[] = []
  try {
    log(`[scan] run ${runId} against ${config.origin}`)
    const hs = await handshake(config, env)
    const adapter = new FixtureJsonAdapter(config.fixtureJson, env)
    adapter.checkIdentity()
    if (hs.fixture !== adapter.identity) throw new InfraError('fixture handshake: running fixture identity does not match the configured seed')
    report.run.handshake = { ok: true, fixture: hs.fixture, detail: hs.detail }
    log(`[scan] handshake ok (fixture ${hs.fixture}); seed digest ${adapter.seedDigest}`)

    if (!existsSync(config.sourceRoot)) throw new InfraError(`sourceRoot does not exist: ${config.sourceRoot}`)
    index = analyzeSource(config.sourceRoot)
    report.coverage.sourceControls = index.controls.length
    log(`[scan] source: ${index.files.length} owned files, ${index.controls.length} JSX controls`)

    try {
      browser = await chromium.launch({ headless: true })
    } catch (err) {
      throw new InfraError(`Chromium could not start (run npm run setup): ${(err as Error).message.split('\n')[0]}`)
    }

    for (const route of config.routes) {
      const d = await discover(browser, config, adapter, route, report.exclusions)
      report.coverage.discovered += d.discovered
      candidates.push(...d.candidates)
      log(`[scan] ${route}: ${d.discovered} visible controls, ${d.candidates.length} eligible`)
    }
    let eligible = candidates
    if (eligible.length > config.maxControls) {
      for (const c of eligible.slice(config.maxControls)) {
        report.exclusions.push({ route: c.route, role: c.raw.role, label: sanitizeText(c.raw.name, 80), testId: c.raw.testId ?? undefined, reason: 'capped', detail: `beyond maxControls=${config.maxControls}` })
      }
      eligible = eligible.slice(0, config.maxControls)
    }
    report.coverage.eligible = eligible.length
    const order = opts.reverse ? [...eligible].reverse() : eligible

    const probeEnv = { browser, config, adapter, shotsDir, log }
    let n = 0
    for (const c of order) {
      n++
      const opaqueId = createHash('sha256').update(`${runId}|${c.id}`).digest('hex').slice(0, 10)
      const attempts = []
      const label = `${c.route} ${c.locator.role} “${sanitizeText(c.locator.name, 40)}”`
      for (let i = 1; i <= 1 + config.repeatSilent; i++) {
        const a = await runAttempt(probeEnv, { route: c.route, locator: c.locator, opaqueId }, i)
        attempts.push(a)
        const state = !a.complete ? `incomplete (${a.failures[0]})` : a.error ? 'error' : a.ambiguous ? 'ambiguous' : a.effect === true ? 'effect' : a.effect === null ? 'activity only' : 'quiet'
        log(`[scan] ${n}/${order.length} ${label} attempt ${i}: ${state}  reset ${a.reset?.verified ? 'verified ' + a.reset.observedDigest : 'n/a'}  ${a.durationMs} ms`)
        const silent = a.complete && a.effect === false && !a.error && !a.ambiguous
        if (!silent) break
      }
      const m = index ? matchSource({ route: c.route, role: c.locator.role, name: c.locator.name, testId: c.locator.testId ?? null }, index) : null
      const match = m?.match ?? { method: 'none' as const, status: 'UNRESOLVED' as const, candidates: 0, note: 'no source index' }
      const cl = classify(m?.control ?? null, match, attempts, config.windowMs)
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
        repro: reproSteps(c.route, c.locator, config.readySelector, config.windowMs),
        attempts,
      }
      report.results.push(result)
    }
    report.run.status = 'complete'
    report.run.partialReason = null
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    report.run.status = 'partial'
    report.run.partialReason = err instanceof ResetError ? `reset failed: ${msg}` : msg
    log(`[scan] stopped: ${msg}`)
  } finally {
    if (browser) await browser.close().catch(() => {})
  }

  // Results are stored in discovery order regardless of probe order.
  const pos = new Map(candidates.map((c, i) => [c.id, i]))
  report.results.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0))
  for (const r of report.results) report.counts[r.verdict]++
  report.coverage.tested = report.results.filter(r => r.attempts.length > 0).length
  report.coverage.attempts = report.results.reduce((s, r) => s + r.attempts.length, 0)
  report.coverage.skipped = report.exclusions.length
  report.coverage.inconclusive = report.counts.INCONCLUSIVE
  if (index) {
    const matched = new Set(report.results.filter(r => r.source.status === 'MATCHED').map(r => `${r.source.file}:${r.source.line}`))
    const scoped = new Set(config.routes.flatMap(rt => [...(index!.routeScopes.get(rt) ?? [])]))
    report.coverage.sourceControlsNotSeen = index.controls.filter(c => scoped.has(c.file) && !matched.has(`${c.file}:${c.line}`)).length
  }
  report.run.sensors = andSensors(report.results.flatMap(r => r.attempts.map(a => a.sensors)))
  report.run.durationMs = Date.now() - started
  if (report.coverage.sourceControlsNotSeen) {
    report.notes.push(`${report.coverage.sourceControlsNotSeen} JSX controls in the scanned routes' source were not visible on first load (for example inside closed drawers). They were not tested and are not findings.`)
  }
  report.notes.push('Effects later than the observation window, clipboard-only effects, background jobs and multi-step flows are not observed.')
  const { htmlPath, jsonPath } = writeReport(dir, report)
  return { report, dir, htmlPath, jsonPath }
}
