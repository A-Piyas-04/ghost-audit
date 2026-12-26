// Shared, versioned report model. The CLI writes it, the renderer reads it.
// Nothing in here knows about any particular fixture.

export const REPORT_SCHEMA = 'ghostaudit.report/2'
export const REPORT_SCHEMA_V1 = 'ghostaudit.report/1'
export const SUPPORTED_SCHEMAS = [REPORT_SCHEMA_V1, REPORT_SCHEMA] as const
export const ANALYZER_VERSION = '0.2.0'
export const SCANNER_VERSION = '0.2.0'

/** static: source only. browser: fresh context per probe, no server reset. deep: verified reset + snapshots. */
export type ScanMode = 'static' | 'browser' | 'deep'
/** full: verified server reset and fresh context. partial: fresh context only. none: nothing executed. */
export type Isolation = 'full' | 'partial' | 'none'
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'
export type Confidence = 'high' | 'medium' | 'low'
/** observed: runtime evidence. expectation: a declared expectation was violated. inferred: static + runtime correlation. */
export type AssertionType = 'observed' | 'expectation' | 'inferred'
export const SEVERITY_ORDER: Severity[] = ['info', 'low', 'medium', 'high', 'critical']
export const CONFIDENCE_ORDER: Confidence[] = ['low', 'medium', 'high']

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
  /** v2 evidence; absent in v1 reports (treated as unavailable, never as zero). */
  requests?: RequestRecord[]
  notifications?: NotificationRecord[]
  busy?: BusyRecord | null
  expectationChecks?: ExpectationCheck[]
  clipboardWrites?: number | null
  /** Prerequisite actions replayed before this attempt's baseline (exploration). */
  setup?: { steps: number; ok: boolean; detail: string } | null
}

export interface RequestRecord {
  t: number
  phase: 'baseline' | 'window' | 'late'
  method: string
  /** Sanitized: path only, query marked as ?… */
  path: string
  resourceType: string
  status: number | null
  outcome: 'ok' | 'http-error' | 'network-error' | 'cancelled' | 'pending'
  relevance: 'action' | 'baseline-pattern' | 'ignored' | 'framework'
  /** Opaque per-attempt label for requests with identical method, URL and body (compared in memory only). */
  equivalenceKey?: string
  /** Index of an earlier failed equivalent request this one retries. */
  retryOf?: number
}

export interface NotificationRecord {
  t: number
  text: string
  tone: 'success' | 'failure' | 'neutral'
  source: 'live-region' | 'dialog'
}

export interface BusyRecord {
  before: number | null
  atDeadline: number | null
  after: number | null
  deadlineMs: number
  /** First time (ms after click) a new busy indicator was seen, if any. */
  enteredAtMs: number | null
}

export interface ExpectationCheck {
  expectationId: string
  kind: 'persist' | 'expect-write' | 'navigation' | 'loading' | 'duplicates' | 'local-only'
  outcome: 'met' | 'violated' | 'unverifiable' | 'not-applicable'
  detail: string
}

export interface EvidenceRef {
  controlId: string
  attempt?: number
  kind: 'event' | 'request' | 'notification' | 'busy' | 'diff' | 'field' | 'chain' | 'screenshot' | 'expectation' | 'attempt'
  t?: number
  note: string
}

export interface Suppression {
  fingerprint: string
  reason: string
  owner: string
  /** ISO date; expired suppressions are ignored with a warning. */
  expires: string
}

export interface Finding {
  id: string
  ruleId: string
  ruleVersion: number
  title: string
  severity: Severity
  confidence: Confidence
  assertion: AssertionType
  route: string
  controlId: string
  controlKey: string
  controlKeyDurability: 'testid' | 'source-role-name' | 'role-name'
  controlLabel: string
  source: { file: string; line: number } | null
  evidence: EvidenceRef[]
  explanation: string
  related: { ruleId: string; title: string; explanation: string }[]
  limitations: string[]
  repro: string[]
  repair: string
  fingerprint: string
  fingerprintCollision: boolean
  attempts: number
  suppressed: { reason: string; owner: string; expires: string } | null
}

export interface RuleTrace {
  controlId: string
  ruleId: string
  outcome: 'fired' | 'grouped' | 'not-applicable' | 'skipped'
  reason: string
}

/** Static-only observation. Never a runtime finding. */
export interface Advisory {
  id: string
  file: string
  line: number
  role: string | null
  label: string | null
  testId: string | null
  kind: StaticKind
  reason: string
  chain: ChainStep[]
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
  /** Exploration: prerequisite actions replayed before each attempt (empty for top-level controls). */
  /** Exploration / form-journey prerequisite labels, in replay order. */
  path?: string[]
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
  | 'not-allowed-without-reset'
  | 'explore-depth'
  | 'explore-budget'
  | 'explore-cycle'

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
  /** Safety opt-in; null for static scans, which never touch an app. */
  mode: 'disposable-fixture' | null
  adapter: string
  origin: string
  routes: string[]
  analyzerVersion: string
  timing: { windowMs: number; baselineMs: number; actionTimeoutMs: number; attemptCapMs: number; repeatSilent: number }
  order: 'discovery' | 'reverse'
  sensors: SensorStatus
  handshake: { ok: boolean; fixture: string | null; detail: string }
  /** v2 fields (defaults are filled in when migrating v1 reports). */
  scanMode: ScanMode
  isolation: Isolation
  projectId: string
  scannerVersion: string
  ruleVersions: Record<string, number>
  fingerprintVersion: string
  git: { revision: string | null; branch: string | null; dirty: boolean | null } | null
  adapterCapabilities: AdapterCapabilities | null
  explore: { depth: number; maxControlsPerRoute: number; budgetMs: number } | null
  expectations: number
  configScope: { routes: string[]; exclude: string[]; maxControls: number }
  migratedFrom?: string
}

export interface AdapterCapabilities {
  identity: boolean
  reset: boolean
  snapshot: boolean
  diff: boolean
  cleanup: boolean
  resetVerification: boolean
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
  /** Controls whose probes lost evidence (incomplete), distinct from intentional bounds. */
  unavailable?: number
  /** Intentional bounds: capped by budget/depth, not lost evidence. */
  bounded?: number
}

export interface ReportModel {
  schema: typeof REPORT_SCHEMA
  run: RunInfo
  coverage: Coverage
  counts: Record<Verdict, number>
  exclusions: Exclusion[]
  results: ControlResult[]
  findings: Finding[]
  ruleTrace: RuleTrace[]
  advisories: Advisory[]
  warnings: string[]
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
