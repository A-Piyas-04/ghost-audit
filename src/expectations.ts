// Optional, typed expectations. They live under the separate `expectations`
// config key and are the only way a user can tell GhostAudit what an action is
// supposed to do. Automatic discovery works with zero expectations.
import { InfraError } from './errors.ts'

export interface ControlSelector {
  testId?: string
  role?: string
  name?: string
}

export interface PersistCheck {
  /** Dotted path into the adapter snapshot, e.g. `items[I-1].pinned`. */
  path: string
  /** CSS selector of the element whose visible state should match the stored value. */
  ui: string
}

export interface RequestPattern {
  method?: string
  /** Path prefix (no origin, no query). */
  path: string
}

export interface Expectation {
  id: string
  route?: string
  control: ControlSelector
  /** GA005: the visible state must survive a fresh read of the store after settleMs. */
  persist?: PersistCheck[]
  settleMs?: number
  /** GA010: a successful mutating response must be accompanied by a change at these paths. */
  expectWrite?: { path: string }[]
  /** GA009: allowed destinations after the click (exact paths or `/prefix/*`). */
  navigation?: { allowed: string[] }
  /** GA006: busy indicators must clear within this many ms. */
  loadingDeadlineMs?: number
  /** GA007: declared fan-out or intentional repeated requests. */
  allowDuplicateRequests?: RequestPattern[]
  /** GA003: failures that are expected by the test scenario. */
  expectFailure?: RequestPattern[]
  /** GA005: the setting is intentionally local-only; never require persistence. */
  localOnly?: boolean
}

export type ResolvedExpectation = Expectation

const ALLOWED = new Set(['id', 'route', 'control', 'persist', 'settleMs', 'expectWrite', 'navigation', 'loadingDeadlineMs', 'allowDuplicateRequests', 'expectFailure', 'localOnly'])

function fail(i: number, msg: string): never {
  throw new InfraError(`expectations[${i}]: ${msg}`)
}

function patterns(v: unknown, i: number, key: string): RequestPattern[] | undefined {
  if (v === undefined) return undefined
  if (!Array.isArray(v)) fail(i, `${key} must be a list`)
  return v.map(p => {
    if (!p || typeof p !== 'object' || typeof (p as RequestPattern).path !== 'string' || !(p as RequestPattern).path.startsWith('/')) fail(i, `${key} entries need a path starting with /`)
    const m = (p as RequestPattern).method
    if (m !== undefined && typeof m !== 'string') fail(i, `${key}.method must be a string`)
    return { path: (p as RequestPattern).path, method: m?.toUpperCase() }
  })
}

export function parseExpectations(raw: unknown): Expectation[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new InfraError('expectations must be a list')
  const ids = new Set<string>()
  return raw.map((e, i) => {
    if (!e || typeof e !== 'object') fail(i, 'must be an object')
    const o = e as Record<string, unknown>
    for (const k of Object.keys(o)) if (!ALLOWED.has(k)) fail(i, `unknown key "${k}" (allowed: ${[...ALLOWED].join(', ')})`)
    const c = o.control as ControlSelector | undefined
    if (!c || typeof c !== 'object' || (!c.testId && !(c.role && c.name))) fail(i, 'control needs testId, or role and name')
    const id = typeof o.id === 'string' && o.id ? o.id : `exp-${i + 1}`
    if (ids.has(id)) fail(i, `duplicate id ${id}`)
    ids.add(id)
    const out: Expectation = { id, control: { testId: c.testId, role: c.role, name: c.name } }
    if (o.route !== undefined) {
      if (typeof o.route !== 'string' || !o.route.startsWith('/')) fail(i, 'route must be a path')
      out.route = o.route
    }
    if (o.persist !== undefined) {
      if (!Array.isArray(o.persist) || !o.persist.length) fail(i, 'persist must be a non-empty list')
      out.persist = o.persist.map(p => {
        if (!p || typeof p.path !== 'string' || typeof p.ui !== 'string') fail(i, 'persist entries need path and ui')
        return { path: p.path, ui: p.ui }
      })
    }
    for (const k of ['settleMs', 'loadingDeadlineMs'] as const) {
      if (o[k] !== undefined) {
        if (typeof o[k] !== 'number' || (o[k] as number) < 0 || (o[k] as number) > 60000) fail(i, `${k} must be 0–60000`)
        out[k] = o[k] as number
      }
    }
    if (o.expectWrite !== undefined) {
      if (!Array.isArray(o.expectWrite) || o.expectWrite.some(w => !w || typeof w.path !== 'string')) fail(i, 'expectWrite entries need a path')
      out.expectWrite = (o.expectWrite as { path: string }[]).map(w => ({ path: w.path }))
    }
    if (o.navigation !== undefined) {
      const n = o.navigation as { allowed?: unknown }
      if (!n || !Array.isArray(n.allowed) || n.allowed.some(a => typeof a !== 'string' || !a.startsWith('/'))) fail(i, 'navigation.allowed must list paths')
      out.navigation = { allowed: n.allowed as string[] }
    }
    out.allowDuplicateRequests = patterns(o.allowDuplicateRequests, i, 'allowDuplicateRequests')
    out.expectFailure = patterns(o.expectFailure, i, 'expectFailure')
    if (o.localOnly !== undefined) {
      if (typeof o.localOnly !== 'boolean') fail(i, 'localOnly must be boolean')
      out.localOnly = o.localOnly
    }
    if (out.localOnly && (out.persist || out.expectWrite)) fail(i, 'localOnly cannot be combined with persist or expectWrite')
    return out
  })
}

export function routeMatches(pattern: string, path: string): boolean {
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2)
    return path === base || path.startsWith(base + '/')
  }
  return pattern === path
}

export function requestMatches(p: RequestPattern, method: string, path: string): boolean {
  return (!p.method || p.method === method.toUpperCase()) && (path === p.path || path.startsWith(p.path.endsWith('/') ? p.path : p.path + '/') || path.split('?')[0] === p.path)
}

const norm = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

export function expectationsFor(list: readonly Expectation[], route: string, ctl: { testId?: string | null; role: string; name: string }): Expectation[] {
  return list.filter(e => {
    if (e.route && !routeMatches(e.route, route)) return false
    if (e.control.testId) return e.control.testId === ctl.testId
    return e.control.role === ctl.role && norm(e.control.name) === norm(ctl.name)
  })
}
