// One isolated attempt: reset seed, fresh context, load, baseline, click once,
// observe the full window, collect evidence, close everything.
import path from 'node:path'
import type { Browser, BrowserContext, Locator, Page, Request } from 'playwright'
import type { GhostConfig } from '../config.ts'
import { CancelledError } from '../errors.ts'
import type { Expectation } from '../expectations.ts'
import type { AttemptRecord, BusyRecord, ControlLocator, EventCategory, ExpectationCheck, FieldDelta, Isolation, NotificationRecord, RequestRecord, ResetEvidence, SensorStatus, SnapshotDiff, TimelineEvent } from '../model.ts'
import { toneOf } from '../rules/evaluate.ts'
import { ResetError } from './adapters/fixtureJson.ts'
import { getPath, type Json, type StorageAdapter } from './adapters/types.ts'
import { NAME_SHIM, OBSERVER_INIT, busyCount, semanticSnapshot, uiState, type SemanticSnapshot } from './inpage.ts'
import { summarizeAttempt } from './summarize.ts'

const DEFAULT_IGNORED = ['/_vercel/insights', '/_vercel/speed-insights', '/monitoring', '/__nextjs', '/favicon.ico']
const STATIC_ASSET = /\.(js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|ico|webp|avif)$/i
const MASK_SELECTORS = 'input[type=password], input[type=email], [data-sensitive], [autocomplete^="cc-"]'

export interface ProbeEnv {
  browser: Browser
  config: GhostConfig
  /** Null in browser mode (no storage access). */
  adapter: StorageAdapter | null
  shotsDir: string
  log: (msg: string) => void
}

export interface ProbeTarget {
  route: string
  locator: ControlLocator
  opaqueId: string
}

interface RawEvent {
  at: number
  type: string
  category: EventCategory
  detail: string
}

export function sanitizePath(raw: string): string {
  try {
    const u = new URL(raw)
    return u.pathname + (u.search ? '?…' : '')
  } catch {
    return '‹unparseable url›'
  }
}

/** Path for display: query strings and fragments are never logged, only marked. */
export function displayUrl(raw: string): string {
  try {
    const u = new URL(raw)
    return u.pathname + (u.search ? '?…' : '') + (u.hash ? '#…' : '')
  } catch {
    return '‹unparseable url›'
  }
}

export function sanitizeText(raw: string, max = 160): string {
  let s = raw.replace(/https?:\/\/[^\s'")]+/g, m => {
    try {
      const u = new URL(m)
      return u.origin + u.pathname + (u.search ? '?…' : '')
    } catch {
      return '‹url›'
    }
  })
  s = s.replace(/\b(bearer|token|apikey|api_key|password|secret|cookie)\b\s*[:=]?\s*\S+/gi, '$1 ‹redacted›')
  s = s.replace(/[A-Za-z0-9_\-+/=]{32,}/g, '‹redacted›')
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

export function classifyRequest(
  url: string,
  headers: Record<string, string>,
  origin: string,
  ignore: string[],
): { category: EventCategory; note: string } {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { category: 'noise', note: 'non-http' }
  }
  if (u.origin !== origin) return { category: 'blocked', note: 'outside fixture origin' }
  if (u.pathname.startsWith('/_next/static') || u.pathname.startsWith('/_next/image') || STATIC_ASSET.test(u.pathname)) {
    return { category: 'noise', note: 'static asset' }
  }
  const purpose = `${headers['purpose'] ?? ''} ${headers['sec-purpose'] ?? ''}`
  if (headers['next-router-prefetch'] || headers['next-router-segment-prefetch'] || /prefetch/i.test(purpose)) {
    return { category: 'noise', note: 'framework prefetch' }
  }
  if ([...DEFAULT_IGNORED, ...ignore].some(p => u.pathname.startsWith(p))) return { category: 'noise', note: 'telemetry / ignored' }
  return { category: 'activity', note: headers['rsc'] ? 'framework navigation' : 'request' }
}

export function diffSnapshots(before: SemanticSnapshot | null, after: SemanticSnapshot | null, transientTexts: string[]): SnapshotDiff | null {
  if (!before || !after) return null
  const count = (lines: string[]) => {
    const m = new Map<string, number>()
    for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1)
    return m
  }
  const b = count(before.lines)
  const a = count(after.lines)
  const textAdded: string[] = []
  const textRemoved: string[] = []
  for (const [l, n] of a) if ((b.get(l) ?? 0) < n) textAdded.push(l)
  for (const [l, n] of b) if ((a.get(l) ?? 0) < n) textRemoved.push(l)
  const stateChanges: string[] = []
  const keys = new Set([...Object.keys(before.states), ...Object.keys(after.states)])
  for (const k of keys) {
    if (before.states[k] !== after.states[k]) stateChanges.push(`${k}: ${before.states[k] ?? '∅'} → ${after.states[k] ?? '∅'}`)
  }
  const afterText = after.lines.join('\n')
  const transient = [...new Set(transientTexts)].filter(t => t && !t.startsWith('<') && !afterText.includes(t.replace(/…$/, ''))).slice(0, 6)
  const clip = (xs: string[]) => xs.slice(0, 8).map(x => sanitizeText(x, 120))
  return {
    textAdded: clip(textAdded),
    textRemoved: clip(textRemoved),
    dialogsBefore: before.dialogs,
    dialogsAfter: after.dialogs,
    stateChanges: clip(stateChanges),
    transient: clip(transient),
  }
}

function locate(page: Page, loc: ControlLocator): Locator {
  return loc.strategy === 'testid' && loc.testId ? page.getByTestId(loc.testId) : page.getByRole(loc.role as 'button' | 'link', { name: loc.name, exact: true })
}

const NO_SENSORS: SensorStatus = { network: false, console: false, pageErrors: false, dialogs: false, downloads: false, popups: false, dom: false, storage: false, screenshots: false }

/** A prerequisite action replayed before the probed click (exploration paths and approved form journeys). */
export type SetupAction =
  | { kind: 'click'; locator: ControlLocator; label: string }
  | { kind: 'fill'; testId: string; value: string }
  | { kind: 'check'; testId: string }
  | { kind: 'select'; testId: string; value: string }

export interface ProbeOptions {
  expectations: readonly Expectation[]
  isolation: Isolation
  signal?: AbortSignal
  setup?: SetupAction[]
}

function aborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new CancelledError()
}

export async function runAttempt(env: ProbeEnv, target: ProbeTarget, index: number, opts: ProbeOptions = { expectations: [], isolation: 'full' }): Promise<AttemptRecord> {
  const { config, adapter } = env
  aborted(opts.signal)
  const startedAt = new Date().toISOString()
  const t0 = performance.now()
  const sensors: SensorStatus = { ...NO_SENSORS }
  const events: RawEvent[] = []
  const transientTexts: string[] = []
  const notices: { at: number; text: string; source: 'live-region' | 'dialog' }[] = []
  const busyChanges: { at: number; count: number }[] = []
  let clipboardWrites = 0
  interface RawRequest {
    at: number
    method: string
    url: string
    path: string
    resourceType: string
    status: number | null
    outcome: RequestRecord['outcome']
    framework: boolean
    ignored: boolean
    rawKey: string
  }
  const reqs: RawRequest[] = []
  const reqIndex = new Map<Request, number>()
  const pending = new Set<Request>()
  let recording = false
  let clickAt = Number.POSITIVE_INFINITY
  let windowEnd = Number.POSITIVE_INFINITY
  let reset: ResetEvidence | null = null
  let context: BrowserContext | null = null
  let setupFailure: string | undefined
  let setupRecord: AttemptRecord['setup'] = null
  let clickOk = false
  let clickError: string | undefined
  let pageLost = false
  let capped = false
  let pendingCount = 0
  let urlBefore: string | null = null
  let urlAfter: string | null = null
  let snapBefore: SemanticSnapshot | null = null
  let snapAfter: SemanticSnapshot | null = null
  let fieldDeltas: FieldDelta[] | null = null
  let storageDrift = false
  let busy: BusyRecord | null = null
  const checks: ExpectationCheck[] = []
  const shots: { before: string | null; after: string | null } = { before: null, after: null }
  const push = (type: string, category: EventCategory, detail: string) => {
    if (recording) events.push({ at: performance.now(), type, category, detail })
  }
  const deadlineMs = Math.min(
    config.windowMs - 50,
    opts.expectations.find(e => e.loadingDeadlineMs !== undefined)?.loadingDeadlineMs ?? config.loadingDeadlineMs,
  )
  const successRe = config.successPatterns.length ? config.successPatterns.map(p => new RegExp(p, 'i')) : undefined
  const failureRe = config.failurePatterns.length ? config.failurePatterns.map(p => new RegExp(p, 'i')) : undefined

  const work = async () => {
    // 1. reset from seed and verify canonical fields (throws ResetError → stops the run)
    if (adapter) reset = await adapter.reset()
    aborted(opts.signal)

    // 2. fresh, locked-down context
    context = await env.browser.newContext({ serviceWorkers: 'block', acceptDownloads: true, viewport: { width: 1280, height: 860 }, locale: 'en-US', timezoneId: 'UTC' })
    await context.route('**/*', async route => {
      const url = route.request().url()
      let origin = ''
      try {
        origin = new URL(url).origin
      } catch {
        /* ignore */
      }
      if (origin === config.origin) return route.continue()
      push('blocked request', 'blocked', `${origin || 'non-http'} ${sanitizePath(url)}`)
      return route.abort('blockedbyclient')
    })
    sensors.network = true
    context.on('request', req => {
      if (!recording) return
      const c = classifyRequest(req.url(), req.headers(), config.origin, config.ignoreRequests)
      if (c.category === 'blocked') return
      if (c.category === 'noise' && c.note === 'static asset') return
      const method = req.method()
      const rawKey = `${method} ${req.url()} ${req.postData() ?? ''}`
      reqIndex.set(req, reqs.length)
      reqs.push({
        at: performance.now(),
        method,
        url: req.url(),
        path: sanitizePath(req.url()),
        resourceType: req.resourceType(),
        status: null,
        outcome: 'pending',
        framework: c.category === 'noise' && c.note === 'framework prefetch',
        ignored: c.category === 'noise' && c.note === 'telemetry / ignored',
        rawKey,
      })
      if (c.category === 'activity') pending.add(req)
      else push('request', 'noise', `${method} ${sanitizePath(req.url())} (${c.note})`)
    })
    context.on('response', res => {
      const req = res.request()
      const i = reqIndex.get(req)
      if (i !== undefined) {
        reqs[i].status = res.status()
        reqs[i].outcome = res.status() >= 400 ? 'http-error' : 'ok'
      }
      if (!pending.has(req)) return
      pending.delete(req)
      const status = res.status()
      const loc = res.headers()['location']
      if (status >= 300 && status < 400 && loc) {
        try {
          if (new URL(loc, req.url()).origin !== config.origin) push('external redirect', 'blocked', `${sanitizePath(req.url())} → outside origin`)
        } catch {
          /* ignore */
        }
      }
      push(status >= 400 ? 'http error' : 'http', status >= 400 ? 'error' : 'activity', `${req.method()} ${sanitizePath(req.url())} → ${status}`)
    })
    context.on('requestfailed', req => {
      const failure = req.failure()?.errorText ?? 'failed'
      const i = reqIndex.get(req)
      if (i !== undefined && reqs[i].outcome === 'pending') reqs[i].outcome = /ERR_ABORTED/.test(failure) ? 'cancelled' : 'network-error'
      const had = pending.delete(req)
      if (!had || /BLOCKED_BY_CLIENT|ERR_ABORTED/.test(failure)) return
      push('request failed', 'error', `${req.method()} ${sanitizePath(req.url())} (${sanitizeText(failure, 60)})`)
    })
    const p = await context.newPage()
    context.on('page', popup => {
      if (popup === p) return
      void (async () => {
        await popup.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {})
        let same = false
        try {
          same = new URL(popup.url()).origin === config.origin
        } catch {
          same = false
        }
        push(same ? 'popup' : 'blocked popup', same ? 'effect' : 'blocked', same ? sanitizePath(popup.url()) : 'popup outside fixture origin closed')
        await popup.close().catch(() => {})
      })()
    })
    sensors.popups = true
    p.on('console', msg => {
      if (msg.type() !== 'error') return
      const text = msg.text()
      if (/ERR_BLOCKED_BY_CLIENT/.test(text)) return push('console error', 'noise', 'blocked-request message')
      push('console error', 'error', sanitizeText(text))
    })
    sensors.console = true
    p.on('pageerror', err => push('page exception', 'error', sanitizeText(err.message)))
    sensors.pageErrors = true
    p.on('dialog', d => {
      push('dialog', 'effect', `${d.type()} dialog`)
      if (recording && performance.now() >= clickAt) notices.push({ at: performance.now(), text: sanitizeText(d.message(), 80), source: 'dialog' })
      void d.dismiss().catch(() => {})
    })
    sensors.dialogs = true
    p.on('download', d => {
      push('download', 'effect', sanitizeText(d.suggestedFilename(), 60))
      void d.cancel().catch(() => {})
      void d.delete().catch(() => {})
    })
    sensors.downloads = true
    p.on('framenavigated', f => {
      if (f === p.mainFrame()) push('navigation', 'info', sanitizePath(f.url()))
    })
    p.on('close', () => {
      if (recording && performance.now() < windowEnd) pageLost = true
    })
    await p.exposeBinding('__ghostMutations', (_src, items: { kind: string; text: string }[]) => {
      if (!recording || !Array.isArray(items) || !items.length) return
      const now = performance.now()
      const shown: { kind: string; text: string }[] = []
      for (const it of items) {
        if (it.kind === 'busy') {
          busyChanges.push({ at: now, count: Number(it.text) || 0 })
          continue
        }
        if (it.kind === 'notice') {
          notices.push({ at: now, text: sanitizeText(String(it.text), 120), source: 'live-region' })
          continue
        }
        if (it.kind === 'added' || it.kind === 'text') transientTexts.push(String(it.text))
        shown.push(it)
      }
      if (!shown.length) return
      const detail = shown
        .slice(0, 3)
        .map(i => `${i.kind}: ${String(i.text)}`)
        .join(' | ')
      push('dom change', 'effect', sanitizeText(detail + (shown.length > 3 ? ` (+${shown.length - 3})` : ''), 200))
    })
    await p.exposeBinding('__ghostClipboard', () => {
      if (!recording) return
      clipboardWrites++
      push('clipboard write', 'effect', 'clipboard write requested (content not recorded)')
    })
    await p.addInitScript(NAME_SHIM)
    await p.addInitScript(OBSERVER_INIT)

    // 3. load route and wait for real hydration readiness
    const url = new URL(target.route, config.origin).toString()
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: config.readyTimeoutMs })
    await p.waitForSelector(config.readySelector, { state: 'attached', timeout: config.readyTimeoutMs })
    const landed = new URL(p.url())
    if (landed.origin !== config.origin || landed.pathname !== target.route) {
      setupFailure = `route resolved to ${landed.origin === config.origin ? landed.pathname : 'another origin'} instead of ${target.route}`
      return
    }
    sensors.dom = await p.evaluate(() => (window as unknown as { __ghostObserver?: boolean }).__ghostObserver === true).catch(() => false)

    // 3b. replay prerequisites (exploration path / approved form steps); never attributed to this control
    if (opts.setup?.length) {
      for (const [i, step] of opts.setup.entries()) {
        aborted(opts.signal)
        try {
          if (step.kind === 'click') {
            const l = locate(p, step.locator)
            const n = await l.count()
            if (n !== 1) throw new Error(`found ${n} matches for “${step.label}”`)
            await l.click({ timeout: config.actionTimeoutMs })
          } else {
            const l = p.getByTestId(step.testId)
            if ((await l.count()) !== 1) throw new Error(`test id ${step.testId} not unique`)
            if (step.kind === 'fill') await l.fill(step.value, { timeout: config.actionTimeoutMs })
            else if (step.kind === 'check') await l.check({ timeout: config.actionTimeoutMs })
            else await l.selectOption(step.value, { timeout: config.actionTimeoutMs })
          }
          await p.waitForTimeout(350)
        } catch (err) {
          setupRecord = { steps: opts.setup.length, ok: false, detail: `replay failed at step ${i + 1}: ${sanitizeText((err as Error).message.split('\n')[0], 100)}` }
          setupFailure = setupRecord.detail
          return
        }
      }
      setupRecord = { steps: opts.setup.length, ok: true, detail: `replayed ${opts.setup.length} prerequisite step${opts.setup.length === 1 ? '' : 's'} before the baseline` }
    }

    // 4. re-locate uniquely (never by index)
    const loc = locate(p, target.locator)
    const n = await loc.count()
    if (n !== 1) {
      setupFailure = `control could not be re-located uniquely (found ${n})`
      return
    }

    // 5. quiet baseline (captured after any setup steps)
    await p.evaluate(() => {
      ;(window as unknown as { __ghostArmed?: boolean }).__ghostArmed = true
    })
    recording = true
    await p.waitForTimeout(config.baselineMs)

    // 6. pre-click evidence
    urlBefore = p.url()
    snapBefore = await p.evaluate(semanticSnapshot)
    const busyBefore = await p.evaluate(busyCount).catch(() => null)
    const uiBefore = new Map<string, string | null>()
    for (const e of opts.expectations) for (const pc of e.persist ?? []) uiBefore.set(pc.ui, await p.evaluate(uiState, pc.ui).catch(() => null))
    let before: Json | undefined
    if (adapter) {
      try {
        before = await adapter.snapshot()
        sensors.storage = true
        storageDrift = adapter.digestOf(before) !== adapter.seedDigest
      } catch {
        sensors.storage = false
      }
    }
    try {
      const rel = `shots/${target.opaqueId}-${index}-before.png`
      await p.screenshot({ path: path.join(env.shotsDir, path.basename(rel)), mask: [p.locator(MASK_SELECTORS)] })
      shots.before = rel
      sensors.screenshots = true
    } catch {
      sensors.screenshots = false
    }

    // 7. click once, no force, bounded actionability
    clickAt = performance.now()
    windowEnd = clickAt + config.windowMs
    let atDeadline: number | null = null
    const deadlineTimer = setTimeout(() => {
      void p.evaluate(busyCount).then(
        v => (atDeadline = v),
        () => undefined,
      )
    }, Math.max(0, deadlineMs))
    try {
      await loc.click({ timeout: config.actionTimeoutMs })
      clickOk = true
    } catch (err) {
      clickError = sanitizeText((err as Error).message.split('\n')[0], 120)
    }

    // 8. observe the entire window
    const remaining = windowEnd - performance.now()
    if (remaining > 0) await new Promise(r => setTimeout(r, remaining))
    clearTimeout(deadlineTimer)
    pendingCount = pending.size
    if (p.isClosed()) {
      pageLost = true
      return
    }
    urlAfter = p.url()
    snapAfter = await p.evaluate(semanticSnapshot).catch(() => null)
    if (!snapAfter) pageLost = true
    const busyAfter = await p.evaluate(busyCount).catch(() => null)
    const entered = busyChanges.find(b => b.at >= clickAt && busyBefore !== null && b.count > busyBefore)
    busy = { before: busyBefore, atDeadline, after: busyAfter, deadlineMs, enteredAtMs: entered ? Math.round(entered.at - clickAt) : null }
    let after: Json | undefined
    if (adapter && sensors.storage && before !== undefined) {
      try {
        after = await adapter.snapshot()
        fieldDeltas = adapter.diff(before, after)
      } catch {
        sensors.storage = false
      }
    }
    try {
      const rel = `shots/${target.opaqueId}-${index}-after.png`
      await p.screenshot({ path: path.join(env.shotsDir, path.basename(rel)), mask: [p.locator(MASK_SELECTORS)] })
      shots.after = rel
    } catch {
      /* missing after image is recorded as null */
    }

    // 9. declared expectations that need a fresh read of the store
    const needsRead = opts.expectations.filter(e => !e.localOnly && (e.persist?.length || e.expectWrite?.length))
    for (const e of opts.expectations.filter(x => x.localOnly)) checks.push({ expectationId: e.id, kind: 'local-only', outcome: 'not-applicable', detail: 'declared local-only setting' })
    if (needsRead.length) {
      const canRead = adapter && adapter.capabilities.snapshot && sensors.storage && before !== undefined
      if (!canRead) {
        for (const e of needsRead) {
          const detail = opts.isolation === 'full' ? 'store snapshot unavailable for this attempt' : 'needs deep mode with a snapshot-capable adapter'
          for (const _ of e.persist ?? []) checks.push({ expectationId: e.id, kind: 'persist', outcome: 'unverifiable', detail })
          for (const _ of e.expectWrite ?? []) checks.push({ expectationId: e.id, kind: 'expect-write', outcome: 'unverifiable', detail })
        }
      } else {
        const settle = Math.max(...needsRead.map(e => e.settleMs ?? config.settleMs))
        if (settle > 0) await new Promise(r => setTimeout(r, settle))
        let fresh: Json
        try {
          fresh = await adapter!.snapshot()
        } catch {
          fresh = after ?? (before as Json)
        }
        for (const e of needsRead) {
          for (const pc of e.persist ?? []) {
            const ui = await p.evaluate(uiState, pc.ui).catch(() => null)
            const stored = getPath(fresh, pc.path)
            if (ui === null) checks.push({ expectationId: e.id, kind: 'persist', outcome: 'unverifiable', detail: `UI element ${pc.ui} not found uniquely` })
            else if (!stored.found) checks.push({ expectationId: e.id, kind: 'persist', outcome: 'unverifiable', detail: `stored path ${pc.path} not found` })
            else {
              const sv = String(stored.value)
              const changed = uiBefore.get(pc.ui) !== ui
              if (sv === ui) checks.push({ expectationId: e.id, kind: 'persist', outcome: 'met', detail: `${pc.path} = ${sanitizeText(sv, 24)} matches the UI${changed ? '' : ' (no visible change)'}` })
              else checks.push({ expectationId: e.id, kind: 'persist', outcome: 'violated', detail: `the UI shows ${sanitizeText(ui, 24)} at ${pc.ui}${changed ? ' after changing' : ''}, but a fresh read ${settle} ms later has ${pc.path} = ${sanitizeText(sv, 24)}` })
            }
          }
          for (const w of e.expectWrite ?? []) {
            const b = getPath(before as Json, w.path)
            const a = getPath(fresh, w.path)
            const root = w.path.match(/^[^.[\]]+/)?.[0] ?? ''
            if (!a.found && !b.found && !getPath(fresh, root).found) checks.push({ expectationId: e.id, kind: 'expect-write', outcome: 'unverifiable', detail: `stored path ${w.path} not found (no "${root}" in the snapshot)` })
            else if (!a.found && !b.found) checks.push({ expectationId: e.id, kind: 'expect-write', outcome: 'violated', detail: `stored ${w.path} did not exist before or ${settle} ms after the window` })
            else if (JSON.stringify(a.value) === JSON.stringify(b.value)) checks.push({ expectationId: e.id, kind: 'expect-write', outcome: 'violated', detail: `stored ${w.path} was unchanged ${settle} ms after the window` })
            else checks.push({ expectationId: e.id, kind: 'expect-write', outcome: 'met', detail: `stored ${w.path} changed` })
          }
        }
      }
    }
  }

  let resetFailure: unknown = null
  let cancelled: unknown = null
  const cap = new Promise<'cap'>(r => setTimeout(() => r('cap'), config.attemptCapMs))
  const abortP = new Promise<'abort'>(r => opts.signal?.addEventListener('abort', () => r('abort'), { once: true }))
  const run = work().then(
    () => 'ok' as const,
    err => {
      if (err instanceof ResetError) resetFailure = err
      else if (err instanceof CancelledError) cancelled = err
      else setupFailure = setupFailure ?? `attempt failed: ${sanitizeText((err as Error).message.split('\n')[0], 140)}`
      return 'err' as const
    },
  )
  const outcome = await Promise.race([run, cap, abortP])
  if (outcome === 'cap') capped = true
  recording = false
  const ctx = context as BrowserContext | null
  if (ctx) await ctx.close().catch(() => {})
  if (outcome === 'cap' || outcome === 'abort') await Promise.race([run, new Promise(r => setTimeout(r, 3000))])
  if (resetFailure) throw resetFailure
  if (cancelled || outcome === 'abort') throw new CancelledError()

  const rel = (at: number) => Math.round(at - (Number.isFinite(clickAt) ? clickAt : t0))
  const phaseOf = (at: number): TimelineEvent['phase'] => (at < clickAt ? 'baseline' : at <= windowEnd ? 'window' : 'late')
  const timeline: TimelineEvent[] = events
    .map(e => ({ t: rel(e.at), phase: phaseOf(e.at), type: e.type, category: e.category, detail: e.detail }))
    .sort((a, b) => a.t - b.t)

  // Request records: relevance, opaque equivalence labels, retries. Bodies stay in memory only.
  const baselineKeys = new Set(reqs.filter(r => r.at < clickAt).map(r => `${r.method} ${r.path}`))
  const labels = new Map<string, string>()
  const requests: RequestRecord[] = reqs.map((r, i) => {
    const phase = phaseOf(r.at)
    let label = labels.get(r.rawKey)
    if (!label) {
      label = `k${labels.size + 1}`
      labels.set(r.rawKey, label)
    }
    const prevFailed = reqs.findIndex((o, j) => j < i && o.rawKey === r.rawKey && (o.outcome === 'http-error' || o.outcome === 'network-error'))
    const relevance: RequestRecord['relevance'] = r.framework ? 'framework' : r.ignored ? 'ignored' : phase !== 'baseline' && baselineKeys.has(`${r.method} ${r.path}`) ? 'baseline-pattern' : 'action'
    const rec: RequestRecord = { t: rel(r.at), phase, method: r.method, path: r.path, resourceType: r.resourceType, status: r.status, outcome: r.outcome, relevance, equivalenceKey: label }
    if (prevFailed >= 0) rec.retryOf = prevFailed
    return rec
  })
  const notifications: NotificationRecord[] = notices
    .filter(nn => nn.at >= clickAt && nn.at <= windowEnd)
    .map(nn => ({ t: rel(nn.at), text: nn.text, tone: toneOf(nn.text, successRe, failureRe), source: nn.source }))
    .filter((nn, i, all) => all.findIndex(o => o.text === nn.text) === i)

  const diff = diffSnapshots(snapBefore, snapAfter, transientTexts)
  const flags = summarizeAttempt({
    clickOk,
    clickError: clickOk ? undefined : clickError ?? (setupFailure ? 'not attempted' : undefined),
    pageLost,
    capped,
    setupFailure,
    sensors,
    requireStorage: !!adapter,
    events: timeline,
    pendingRequests: pendingCount,
    urlBefore,
    urlAfter,
    diff,
    fieldDeltas,
    storageDriftBeforeClick: storageDrift,
  })
  const win = timeline.filter(e => e.phase === 'window')
  const known = (ok: boolean, n: number) => (ok ? n : null)
  return {
    index,
    startedAt,
    durationMs: Math.round(performance.now() - t0),
    complete: flags.complete,
    effect: flags.effect,
    error: flags.error,
    ambiguous: flags.ambiguous,
    reasons: flags.reasons,
    failures: flags.failures,
    reset,
    sensors,
    urlBefore: urlBefore ? displayUrl(urlBefore) : null,
    urlAfter: urlAfter ? displayUrl(urlAfter) : null,
    counts: {
      requests: known(sensors.network, win.filter(e => e.type === 'http' || e.type === 'http error' || e.type === 'request failed').length),
      failedRequests: known(sensors.network, win.filter(e => e.type === 'http error' || e.type === 'request failed').length),
      pageErrors: known(sensors.pageErrors, win.filter(e => e.type === 'page exception').length),
      consoleErrors: known(sensors.console, win.filter(e => e.type === 'console error' && e.category === 'error').length),
      domChanges: known(sensors.dom, win.filter(e => e.type === 'dom change').length),
      fieldDeltas: (fieldDeltas as FieldDelta[] | null)?.length ?? null,
    },
    timeline: timeline.slice(0, 80),
    diff,
    fieldDeltas,
    shots,
    requests: requests.slice(0, 60),
    notifications,
    busy,
    expectationChecks: checks,
    clipboardWrites: sensors.dom ? clipboardWrites : null,
    setup: setupRecord,
  }
}
