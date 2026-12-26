// Shared, versioned report model. The CLI writes it, the renderer reads it.
// Nothing in here knows about any particular fixture.

export const REPORT_SCHEMA = 'ghostaudit.report/1'
export const ANALYZER_VERSION = '0.1.0'

export type Verdict =
  | 'LIKELY_INERT'
  | 'POSSIBLE_RUNTIME_GAP'
  | 'ERROR_OBSERVED'
  | 'EFFECT_OBSERVED'
  | 'REVIEW'
  | 'INCONCLUSIVE'

export type StaticKind = 'NO_HANDLER' | 'EMPTY' | 'LOCAL_ONLY' | 'REACHES_SINK' | 'UNRESOLVED'

export const HEADLINE_VERDICTS: Verdict[] = ['POSSIBLE_RUNTIME_GAP', 'ERROR_OBSERVED', 'LIKELY_INERT']

export type LocatorStrategy = 'testid' | 'role-name'
export interface ControlLocator {
  strategy: LocatorStrategy
  testId?: string
  role: string
  name: string
}

export type ChainStepKind = 'binding' | 'function' | 'call' | 'guard' | 'sink' | 'setter' | 'stop' | 'native'
export interface ChainStep {
  kind: ChainStepKind
  file: string
  line: number
  text: string
  note?: string
}

export interface SourceMatch {
  method: 'testid' | 'role-name' | 'none'
  status: 'MATCHED' | 'UNRESOLVED'
  file?: string
  line?: number
  candidates: number
  note: string
}

export type EventCategory = 'effect' | 'activity' | 'error' | 'noise' | 'blocked' | 'info'
export interface TimelineEvent {
  /** Milliseconds relative to the click (negative = baseline). Monotonic clock. */
  t: number
  phase: 'baseline' | 'window' | 'late'
  type: string
  category: EventCategory
  detail: string
}

export interface FieldDelta {
  path: string
  change: 'changed' | 'added' | 'removed'
  from?: string
  to?: string
}

export interface SnapshotDiff {
  textAdded: string[]
  textRemoved: string[]
  dialogsBefore: number | null
  dialogsAfter: number | null
  stateChanges: string[]
  transient: string[]
}

export interface ResetEvidence {
  seedDigest: string
  observedDigest: string
  verified: boolean
  ms: number
}

export interface SensorStatus {
  network: boolean
  console: boolean
  pageErrors: boolean
  dialogs: boolean
  downloads: boolean
  popups: boolean
  dom: boolean
  storage: boolean
  screenshots: boolean
}

export interface AttemptRecord {
  index: number
  startedAt: string
  durationMs: number
  complete: boolean
  effect: boolean | null
  error: boolean
  ambiguous: boolean
  reasons: string[]
  failures: string[]
  reset: ResetEvidence | null
  sensors: SensorStatus
  urlBefore: string | null
  urlAfter: string | null
  counts: {
    requests: number | null
    failedRequests: number | null
    pageErrors: number | null
    consoleErrors: number | null
    domChanges: number | null
    fieldDeltas: number | null
  }
  timeline: TimelineEvent[]
  diff: SnapshotDiff | null
  fieldDeltas: FieldDelta[] | null
  shots: { before: string | null; after: string | null }
}

export interface ControlResult {
  id: string
  route: string
  role: string
  label: string
  locator: ControlLocator
  source: SourceMatch
  kind: StaticKind
  kindReason: string
  chain: ChainStep[]
  verdict: Verdict
  question: string
  rationale: string[]
  limitation: string
  repro: string[]
  attempts: AttemptRecord[]
}

export type ExclusionReason =
  | 'disabled'
  | 'excluded-by-config'
  | 'duplicate-locator'
  | 'capped'
  | 'policy-destructive'
  | 'policy-logout'
  | 'policy-purchase'
  | 'policy-send'
  | 'policy-upload'
  | 'policy-submit'
  | 'external-link'
  | 'no-accessible-name'
  | 'unlocatable'

export interface Exclusion {
  route: string
  role: string
  label: string
  testId?: string
  reason: ExclusionReason
  detail: string
}

export interface RunInfo {
  runId: string
  project: string
  startedAt: string
  durationMs: number
  status: 'complete' | 'partial'
  partialReason: string | null
  mode: 'disposable-fixture'
  adapter: string
  origin: string
  routes: string[]
  analyzerVersion: string
  timing: { windowMs: number; baselineMs: number; actionTimeoutMs: number; attemptCapMs: number; repeatSilent: number }
  order: 'discovery' | 'reverse'
  sensors: SensorStatus
  handshake: { ok: boolean; fixture: string | null; detail: string }
}

export interface Coverage {
  discovered: number
  eligible: number
  tested: number
  attempts: number
  skipped: number
  inconclusive: number
  sourceControls: number
  sourceControlsNotSeen: number
}

export interface ReportModel {
  schema: typeof REPORT_SCHEMA
  run: RunInfo
  coverage: Coverage
  counts: Record<Verdict, number>
  exclusions: Exclusion[]
  results: ControlResult[]
  notes: string[]
}

export function emptyCounts(): Record<Verdict, number> {
  return {
    LIKELY_INERT: 0,
    POSSIBLE_RUNTIME_GAP: 0,
    ERROR_OBSERVED: 0,
    EFFECT_OBSERVED: 0,
    REVIEW: 0,
    INCONCLUSIVE: 0,
  }
}

export function headlineCount(report: Pick<ReportModel, 'counts'>): number {
  return HEADLINE_VERDICTS.reduce((n, v) => n + report.counts[v], 0)
}
