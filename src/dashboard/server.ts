// Local dashboard server. Binds to 127.0.0.1 only and rejects requests whose
// Host or Origin is not this loopback server, or that lack the per-session
// token. The UI is a static React build; data comes from real report files.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig, type GhostConfig } from '../config.ts'
import type { ScanMode } from '../model.ts'
import { loadReport } from '../report/load.ts'
import { DashboardStore } from './store.ts'

export interface DashboardOptions {
  port: number
  dataDir: string
  configFile?: string
  /** Extra directories searched for run folders (each containing report.json). */
  reportDirs?: string[]
  uiDir?: string
  log?: (m: string) => void
}

export interface Dashboard {
  url: string
  origin: string
  token: string
  store: DashboardStore
  close(): Promise<void>
}

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' }
const SAFE_SHOT = /^[A-Za-z0-9_-]{1,80}\.png$/
const SAFE_ID = /^[A-Za-z0-9TZ_-]{1,80}$/

function findUiDir(explicit?: string): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [explicit, path.join(here, 'dashboard-ui'), path.join(here, '..', 'dashboard-ui'), path.join(here, '..', '..', 'dist', 'dashboard-ui')].filter(Boolean) as string[]
  return candidates.find(c => existsSync(path.join(c, 'index.html'))) ?? null
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function json(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(text)
}

async function readBody(req: IncomingMessage, max = 64 * 1024): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > max) throw Object.assign(new Error('request body too large'), { status: 413 })
    chunks.push(c as Buffer)
  }
  if (!size) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('body is not valid JSON'), { status: 400 })
  }
}

type LiveEvent = { seq: number; type: string; data: unknown }

export async function startDashboard(opts: DashboardOptions): Promise<Dashboard> {
  const log = opts.log ?? (() => {})
  const store = await DashboardStore.open(opts.dataDir)
  const token = randomBytes(24).toString('base64url')
  const uiDir = findUiDir(opts.uiDir)
  let config: GhostConfig | null = null
  let configError: string | null = null
  const loadCfg = () => {
    if (!opts.configFile) return
    try {
      config = loadConfig(opts.configFile)
      configError = null
    } catch (e) {
      config = null
      configError = (e as Error).message
    }
  }
  loadCfg()

  const reportDirs = () => [...new Set([...(opts.reportDirs ?? []), path.join(opts.dataDir, 'runs'), ...(config ? [config.outDir] : [])])]
  const reindex = () => {
    let n = 0
    for (const dir of reportDirs()) {
      if (!existsSync(dir)) continue
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name, 'report.json')
        if (!SAFE_ID.test(name) || !existsSync(file)) continue
        try {
          store.index(loadReport(file), file)
          n++
        } catch (e) {
          log(`[dashboard] skipped ${file}: ${(e as Error).message}`)
        }
      }
    }
    return n
  }
  const indexed = reindex()
  log(`[dashboard] indexed ${indexed} report(s)`)

  // Live scan state (one scan at a time).
  let live: { id: string; controller: AbortController; events: LiveEvent[]; done: boolean; listeners: Set<ServerResponse> } | null = null
  const pushLive = (type: string, data: unknown) => {
    if (!live) return
    const ev = { seq: live.events.length + 1, type, data }
    live.events.push(ev)
    for (const l of live.listeners) l.write(`id: ${ev.seq}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  let origin = ''
  let hosts = new Set<string>()

  const server = createServer(async (req, res) => {
    try {
      // Host header must name this loopback server (blocks DNS rebinding).
      if (!req.headers.host || !hosts.has(req.headers.host)) return json(res, 403, { error: 'host not allowed' })
      const url = new URL(req.url ?? '/', origin)
      const reqOrigin = req.headers.origin
      if (reqOrigin !== undefined && reqOrigin !== origin && reqOrigin !== origin.replace('127.0.0.1', 'localhost')) return json(res, 403, { error: 'origin not allowed' })
      const cookieTok = /(?:^|;\s*)ga_token=([A-Za-z0-9_-]+)/.exec(req.headers.cookie ?? '')?.[1]
      const headerTok = req.headers['x-ghostaudit-token']
      const supplied = typeof headerTok === 'string' ? headerTok : cookieTok ?? ''
      const authed = supplied !== '' && safeEqual(supplied, token)

      // Token hand-off: /?token=… sets a strict cookie and redirects to a clean URL.
      if (url.searchParams.has('token')) {
        if (!safeEqual(url.searchParams.get('token') ?? '', token)) return json(res, 403, { error: 'invalid token' })
        res.writeHead(303, { location: '/', 'set-cookie': `ga_token=${token}; HttpOnly; SameSite=Strict; Path=/`, 'cache-control': 'no-store' })
        return res.end()
      }

      if (url.pathname.startsWith('/api/')) {
        if (!authed) return json(res, 401, { error: 'missing or invalid session token' })
        if (req.method !== 'GET' && req.method !== 'HEAD' && reqOrigin === undefined && typeof headerTok !== 'string') {
          return json(res, 403, { error: 'state-changing requests need an Origin header or the token header' })
        }
        return await api(req, res, url)
      }

      if (!authed) {
        res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' })
        return res.end('<!doctype html><title>GhostAudit</title><p>Open the dashboard with the URL printed by <code>ghostaudit dashboard</code> (it carries a session token).</p>')
      }
      if (!uiDir) {
        res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
        return res.end('Dashboard UI is not built. Run: npm run dashboard:build')
      }
      let rel = decodeURIComponent(url.pathname)
      if (rel === '/' || !path.extname(rel)) rel = '/index.html'
      const file = path.resolve(uiDir, '.' + rel)
      if (!file.startsWith(path.resolve(uiDir) + path.sep) || !existsSync(file) || !statSync(file).isFile()) return json(res, 404, { error: 'not found' })
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
        'referrer-policy': 'no-referrer',
      })
      res.end(readFileSync(file))
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500
      if (!res.headersSent) json(res, status, { error: (e as Error).message })
      else res.end()
    }
  })

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const parts = url.pathname.split('/').filter(Boolean).slice(1) // drop "api"
    const method = req.method ?? 'GET'
    if (method === 'GET' && parts[0] === 'overview') {
      const scans = store.list(50)
      const latest = scans[0] ?? null
      const report = latest ? safeLoad(latest.reportPath) : null
      return json(res, 200, {
        latest,
        trend: scans.slice(0, 12).reverse().map(s => ({ runId: s.runId, startedAt: s.startedAt, findings: s.findings, tested: s.tested, status: s.status })),
        byRule: report ? countBy(report.findings.filter(f => !f.suppressed).map(f => f.ruleId)) : {},
        bySeverity: report ? countBy(report.findings.filter(f => !f.suppressed).map(f => f.severity)) : {},
        coverage: report?.coverage ?? null,
        live: live ? { id: live.id, done: live.done } : null,
        config: config ? { project: config.project, scanMode: config.scanMode } : null,
        configError,
      })
    }
    if (method === 'GET' && parts[0] === 'scans' && parts.length === 1) return json(res, 200, { scans: store.list() })
    if (method === 'POST' && parts[0] === 'reindex') return json(res, 200, { indexed: reindex() })
    if (parts[0] === 'scans' && parts[1] === 'live') return liveApi(req, res, parts.slice(2), method)
    if (method === 'POST' && parts[0] === 'scans' && parts.length === 1) return startScan(req, res)
    if (method === 'GET' && parts[0] === 'scans' && parts[1]) {
      if (!SAFE_ID.test(parts[1])) return json(res, 400, { error: 'bad scan id' })
      const row = store.get(parts[1])
      if (!row) return json(res, 404, { error: 'scan not found' })
      if (parts[2] === 'shots' && parts[3]) {
        if (!SAFE_SHOT.test(parts[3])) return json(res, 400, { error: 'bad screenshot name' })
        const file = path.join(path.dirname(row.reportPath), 'shots', parts[3])
        if (!existsSync(file)) return json(res, 404, { error: 'screenshot not found' })
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' })
        return void res.end(readFileSync(file))
      }
      if (parts[2] === 'findings') return json(res, 200, { findings: store.findings(row.id, { rule: url.searchParams.get('rule') ?? undefined, severity: url.searchParams.get('severity') ?? undefined, q: url.searchParams.get('q') ?? undefined }) })
      const report = safeLoad(row.reportPath)
      if (!report) return json(res, 410, { error: 'report file is no longer readable' })
      return json(res, 200, { scan: row, report })
    }
    if (parts[0] === 'settings') {
      if (method === 'GET') {
        return json(res, 200, {
          theme: store.getSetting('theme') ?? 'dark',
          config: config ? { file: opts.configFile, project: config.project, projectId: config.projectId, scanMode: config.scanMode, origin: config.origin, routes: config.routes, adapter: config.adapter, policy: config.policy, explore: config.explore, expectations: config.expectations.length } : null,
          configError,
          dataDir: opts.dataDir,
          notifications: 'disabled (configure notify adapters in ghost.config.json; never enabled by default)',
        })
      }
      if (method === 'PUT') {
        const body = (await readBody(req)) as { theme?: unknown }
        if (body.theme !== 'dark' && body.theme !== 'light') return json(res, 400, { error: 'theme must be dark or light' })
        store.setSetting('theme', body.theme)
        return json(res, 200, { theme: body.theme })
      }
    }
    return json(res, 404, { error: 'unknown endpoint' })
  }

  function safeLoad(file: string) {
    try {
      return loadReport(file)
    } catch {
      return null
    }
  }

  async function startScan(req: IncomingMessage, res: ServerResponse) {
    if (live && !live.done) return json(res, 409, { error: 'a scan is already running', id: live.id })
    loadCfg()
    if (!config) return json(res, 400, { error: configError ?? 'start the dashboard with --config to run scans from it' })
    const body = (await readBody(req)) as { mode?: unknown }
    const mode = body.mode === undefined ? undefined : (body.mode as ScanMode)
    if (mode !== undefined && !['static', 'browser', 'deep'].includes(mode)) return json(res, 400, { error: 'mode must be static, browser or deep' })
    let cfg: GhostConfig
    try {
      cfg = loadConfig(opts.configFile!, { outDir: path.join(opts.dataDir, 'runs') }, mode ? { scanMode: mode } : {})
    } catch (e) {
      return json(res, 400, { error: (e as Error).message })
    }
    const { scan, newRunId } = await import('../scanner/run.ts')
    const id = newRunId()
    const controller = new AbortController()
    live = { id, controller, events: [], done: false, listeners: new Set() }
    const current = live
    pushLive('started', { id, scanMode: cfg.scanMode })
    void scan({ config: cfg, runId: id, signal: controller.signal, onEvent: e => pushLive(e.type, e), log: m => pushLive('log', { line: m }) })
      .then(outcome => {
        store.index(outcome.report, outcome.jsonPath)
        pushLive('finished', { id, status: outcome.report.run.status, partialReason: outcome.report.run.partialReason, findings: outcome.report.findings.length })
      })
      .catch(e => pushLive('failed', { id, error: (e as Error).message }))
      .finally(() => {
        current.done = true
        for (const l of current.listeners) l.end()
        current.listeners.clear()
      })
    return json(res, 202, { id })
  }

  function liveApi(req: IncomingMessage, res: ServerResponse, rest: string[], method: string) {
    if (rest[0] === 'events' && method === 'GET') {
      if (!live) return json(res, 404, { error: 'no scan has been started in this session' })
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' })
      const last = Number(req.headers['last-event-id'] ?? 0)
      for (const ev of live.events.filter(e => e.seq > last)) res.write(`id: ${ev.seq}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`)
      if (live.done) return void res.end()
      const l = live
      l.listeners.add(res)
      req.on('close', () => l.listeners.delete(res))
      return
    }
    if (rest[0] === 'cancel' && method === 'POST') {
      if (!live || live.done) return json(res, 409, { error: 'no running scan' })
      live.controller.abort()
      pushLive('cancelling', { id: live.id })
      return json(res, 202, { id: live.id })
    }
    if (method === 'GET' && rest.length === 0) return json(res, 200, live ? { id: live.id, done: live.done, events: live.events.slice(-200) } : { id: null })
    return json(res, 404, { error: 'unknown endpoint' })
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port, '127.0.0.1', () => resolve())
  })
  const port = (server.address() as AddressInfo).port
  origin = `http://127.0.0.1:${port}`
  hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  return {
    url: `${origin}/?token=${token}`,
    origin,
    token,
    store,
    close: () =>
      new Promise<void>(resolve => {
        live?.controller.abort()
        server.closeAllConnections?.()
        server.close(() => {
          store.close()
          resolve()
        })
      }),
  }
}

function countBy(xs: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const x of xs) out[x] = (out[x] ?? 0) + 1
  return out
}
