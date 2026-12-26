// One isolated attempt: reset seed, fresh context, load, baseline, click once,
// observe the full window, collect evidence, close everything.
import path from 'node:path'
import type { Browser, BrowserContext, Locator, Page, Request } from 'playwright'
import type { GhostConfig } from '../config.ts'
import type { AttemptRecord, ControlLocator, EventCategory, FieldDelta, ResetEvidence, SensorStatus, SnapshotDiff, TimelineEvent } from '../model.ts'
import { ResetError, type FixtureJsonAdapter } from './adapters/fixtureJson.ts'
import { NAME_SHIM, OBSERVER_INIT, semanticSnapshot, type SemanticSnapshot } from './inpage.ts'
import { summarizeAttempt } from './summarize.ts'

const DEFAULT_IGNORED = ['/_vercel/insights', '/_vercel/speed-insights', '/monitoring', '/__nextjs', '/favicon.ico']
const STATIC_ASSET = /\.(js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|gif|svg|ico|webp|avif)$/i
const MASK_SELECTORS = 'input[type=password], input[type=email], [data-sensitive], [autocomplete^="cc-"]'

export interface ProbeEnv {
  browser: Browser
  config: GhostConfig
  adapter: FixtureJsonAdapter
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

export async function runAttempt(env: ProbeEnv, target: ProbeTarget, index: number): Promise<AttemptRecord> {
  const { config, adapter } = env
  const startedAt = new Date().toISOString()
  const t0 = performance.now()
  const sensors: SensorStatus = { ...NO_SENSORS }
  const events: RawEvent[] = []
  const transientTexts: string[] = []
  const pending = new Set<Request>()
  let recording = false
  let clickAt = Number.POSITIVE_INFINITY
  let windowEnd = Number.POSITIVE_INFINITY
  let reset: ResetEvidence | null = null
  let context: BrowserContext | null = null
  let page: Page | null = null
  let setupFailure: string | undefined
  let clickOk = false
  let clickError: string | undefined
  let pageLost = false
  let capped = false
  let urlBefore: string | null = null
  let urlAfter: string | null = null
  let snapBefore: SemanticSnapshot | null = null
  let snapAfter: SemanticSnapshot | null = null
  let fieldDeltas: FieldDelta[] | null = null
  let storageDrift = false
  const shots: { before: string | null; after: string | null } = { before: null, after: null }
  const push = (type: string, category: EventCategory, detail: string) => {
    if (recording) events.push({ at: performance.now(), type, category, detail })
  }

  // Values below are assigned inside work(); re-read through these helpers so TS does not narrow them to null.
  const work = async () => {
    // 1. reset from seed and verify canonical fields (throws ResetError → stops the run)
    reset = adapter.reset()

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
      push('blocked request', 'blocked', sanitizePath(url).replace(/^/, `${origin || 'non-http'} `))
      return route.abort('blockedbyclient')
    })
    sensors.network = true
    context.on('request', req => {
      if (!recording) return
      const c = classifyRequest(req.url(), req.headers(), config.origin, config.ignoreRequests)
      if (c.category === 'activity') pending.add(req)
      else if (c.category === 'noise') push('request', 'noise', `${req.method()} ${sanitizePath(req.url())} (${c.note})`)
    })
    context.on('response', res => {
      const req = res.request()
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
      const had = pending.delete(req)
      const failure = req.failure()?.errorText ?? 'failed'
      if (!had || /BLOCKED_BY_CLIENT|ERR_ABORTED/.test(failure)) return
      push('request failed', 'error', `${req.method()} ${sanitizePath(req.url())} (${sanitizeText(failure, 60)})`)
    })
    page = await context.newPage()
    const p = page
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
      for (const it of items) if (it.kind === 'added' || it.kind === 'text') transientTexts.push(String(it.text))
      const detail = items
        .slice(0, 3)
        .map(i => `${i.kind}: ${String(i.text)}`)
        .join(' | ')
      push('dom change', 'effect', sanitizeText(detail + (items.length > 3 ? ` (+${items.length - 3})` : ''), 200))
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

    // 4. re-locate uniquely (never by index)
    const loc = locate(p, target.locator)
    const n = await loc.count()
    if (n !== 1) {
      setupFailure = `control could not be re-located uniquely (found ${n})`
      return
    }

    // 5. quiet baseline
    await p.evaluate(() => {
      ;(window as unknown as { __ghostArmed?: boolean }).__ghostArmed = true
    })
    recording = true
    await p.waitForTimeout(config.baselineMs)

    // 6. pre-click evidence
    urlBefore = p.url()
    snapBefore = await p.evaluate(semanticSnapshot)
    let before: unknown
    try {
      before = adapter.snapshot()
      sensors.storage = true
      storageDrift = adapter.digestOf(before as never) !== adapter.seedDigest
    } catch {
      sensors.storage = false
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
    try {
      await loc.click({ timeout: config.actionTimeoutMs })
      clickOk = true
    } catch (err) {
      clickError = sanitizeText((err as Error).message.split('\n')[0], 120)
    }

    // 8. observe the entire window
    const remaining = windowEnd - performance.now()
    if (remaining > 0) await new Promise(r => setTimeout(r, remaining))
    const pendingAtEnd = pending.size
    pendingCount = pendingAtEnd
    if (p.isClosed()) {
      pageLost = true
      return
    }
    urlAfter = p.url()
    snapAfter = await p.evaluate(semanticSnapshot).catch(() => null)
    if (!snapAfter) pageLost = true
    if (sensors.storage) {
      try {
        fieldDeltas = adapter.diff(before as never, adapter.snapshot() as never)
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
  }

  let pendingCount = 0
  let resetFailure: unknown = null
  const cap = new Promise<'cap'>(r => setTimeout(() => r('cap'), config.attemptCapMs))
  const run = work().then(
    () => 'ok' as const,
    err => {
      if (err instanceof ResetError) resetFailure = err
      else setupFailure = setupFailure ?? `attempt failed: ${sanitizeText((err as Error).message.split('\n')[0], 140)}`
      return 'err' as const
    },
  )
  const outcome = await Promise.race([run, cap])
  if (outcome === 'cap') capped = true
  recording = false
  const ctx = context as BrowserContext | null
  if (ctx) await ctx.close().catch(() => {})
  if (outcome === 'cap') await Promise.race([run, new Promise(r => setTimeout(r, 3000))])
  if (resetFailure) throw resetFailure

  const timeline: TimelineEvent[] = events
    .map(e => ({
      t: Math.round(e.at - (Number.isFinite(clickAt) ? clickAt : t0)),
      phase: (e.at < clickAt ? 'baseline' : e.at <= windowEnd ? 'window' : 'late') as TimelineEvent['phase'],
      type: e.type,
      category: e.category,
      detail: e.detail,
    }))
    .sort((a, b) => a.t - b.t)
  const diff = diffSnapshots(snapBefore, snapAfter, transientTexts.filter((_, i) => i >= 0))
  const flags = summarizeAttempt({
    clickOk,
    clickError: clickOk ? undefined : clickError ?? (setupFailure ? 'not attempted' : undefined),
    pageLost,
    capped,
    setupFailure,
    sensors,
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
  }
}
