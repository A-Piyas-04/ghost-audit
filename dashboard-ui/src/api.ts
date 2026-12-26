// Thin typed client for the loopback dashboard API. The session token travels
// in an HttpOnly cookie set by the server's token hand-off.
export interface ScanRow {
  id: string
  runId: string
  project: string
  scanMode: string
  isolation: string
  status: string
  partialReason: string | null
  startedAt: string
  durationMs: number
  tested: number
  discovered: number
  findings: number
  suppressed: number
  advisories: number
}

export interface EvidenceRef { controlId: string; attempt?: number; kind: string; t?: number; note: string }
export interface Finding {
  id: string
  ruleId: string
  ruleVersion: number
  title: string
  severity: string
  confidence: string
  assertion: string
  route: string
  controlId: string
  controlLabel: string
  source: { file: string; line: number } | null
  evidence: EvidenceRef[]
  explanation: string
  related: { ruleId: string; title: string; explanation: string }[]
  limitations: string[]
  repro: string[]
  repair: string
  fingerprint: string
  suppressed: { reason: string; owner: string; expires: string } | null
}
export interface TimelineEvent { t: number; phase: string; type: string; category: string; detail: string }
export interface Attempt {
  index: number
  complete: boolean
  effect: boolean | null
  error: boolean
  ambiguous: boolean
  reasons: string[]
  failures: string[]
  durationMs: number
  urlBefore: string | null
  urlAfter: string | null
  timeline: TimelineEvent[]
  shots: { before: string | null; after: string | null }
  requests?: { t: number; phase: string; method: string; path: string; status: number | null; outcome: string; relevance: string }[]
  notifications?: { t: number; text: string; tone: string }[]
  busy?: { before: number | null; atDeadline: number | null; after: number | null; deadlineMs: number } | null
  expectationChecks?: { expectationId: string; kind: string; outcome: string; detail: string }[]
  reset: { verified: boolean; observedDigest: string } | null
}
export interface ControlResult { id: string; route: string; role: string; label: string; verdict: string; question: string; path?: string[]; attempts: Attempt[]; source: { file?: string; line?: number; status: string } }
export interface Report {
  run: { runId: string; project: string; scanMode: string; isolation: string; status: string; partialReason: string | null; startedAt: string; durationMs: number; routes: string[]; origin: string; timing: { windowMs: number; baselineMs: number } }
  coverage: { discovered: number; eligible: number; tested: number; attempts: number; skipped: number; inconclusive: number; sourceControls: number; sourceControlsNotSeen: number; unavailable?: number; bounded?: number }
  counts: Record<string, number>
  exclusions: { route: string; role: string; label: string; testId?: string; reason: string; detail: string }[]
  results: ControlResult[]
  findings: Finding[]
  advisories: { id: string; file: string; line: number; label: string | null; kind: string; reason: string }[]
  warnings: string[]
  notes: string[]
}
export interface Overview {
  latest: ScanRow | null
  trend: { runId: string; startedAt: string; findings: number; tested: number; status: string }[]
  byRule: Record<string, number>
  bySeverity: Record<string, number>
  coverage: Report['coverage'] | null
  live: { id: string; done: boolean } | null
  config: { project: string; scanMode: string } | null
  configError: string | null
}
export interface Settings {
  theme: 'dark' | 'light'
  config: { file: string; project: string; projectId: string; scanMode: string; origin: string; routes: string[]; adapter: string; policy: Record<string, unknown>; explore: Record<string, number>; expectations: number } | null
  configError: string | null
  dataDir: string
  notifications: string
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, credentials: 'same-origin', headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`)
  return data as T
}

export const api = {
  overview: () => call<Overview>('GET', '/api/overview'),
  scans: () => call<{ scans: ScanRow[] }>('GET', '/api/scans').then(r => r.scans),
  scan: (id: string) => call<{ scan: ScanRow; report: Report }>('GET', `/api/scans/${encodeURIComponent(id)}`),
  settings: () => call<Settings>('GET', '/api/settings'),
  setTheme: (theme: 'dark' | 'light') => call<{ theme: string }>('PUT', '/api/settings', { theme }),
  startScan: (mode?: string) => call<{ id: string }>('POST', '/api/scans', mode ? { mode } : {}),
  cancelScan: () => call<{ id: string }>('POST', '/api/scans/live/cancel'),
  reindex: () => call<{ indexed: number }>('POST', '/api/reindex'),
  shot: (scanId: string, rel: string) => `/api/scans/${encodeURIComponent(scanId)}/shots/${encodeURIComponent(rel.replace(/^shots\//, ''))}`,
}
