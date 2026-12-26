// Rule engine types. Rules are pure functions over immutable evidence.
import type { AttemptRecord, Confidence, ControlResult, EvidenceRef, Isolation, ScanMode, Severity, AssertionType } from '../model.ts'
import type { ResolvedExpectation } from '../expectations.ts'

export interface RuleSettings {
  /** Default deadline for GA006 when no expectation overrides it. */
  loadingDeadlineMs: number
  windowMs: number
  successPatterns: RegExp[]
  failurePatterns: RegExp[]
}

export interface RuleContext {
  readonly result: Readonly<ControlResult>
  readonly attempts: readonly Readonly<AttemptRecord>[]
  readonly expectations: readonly ResolvedExpectation[]
  readonly scanMode: ScanMode
  readonly isolation: Isolation
  readonly settings: RuleSettings
}

export interface RuleSignal {
  ruleId: string
  severity: Severity
  confidence: Confidence
  assertion: AssertionType
  title: string
  explanation: string
  evidence: EvidenceRef[]
  limitations: string[]
}

export type RuleOutcome =
  | { status: 'fired'; signal: RuleSignal }
  | { status: 'not-applicable'; reason: string }
  | { status: 'skipped'; reason: string }

export interface Rule {
  id: string
  version: number
  name: string
  title: string
  shortDescription: string
  /** Default impact. Individual signals may lower it, never raise it above this. */
  severity: Severity
  /** Higher wins when several signals on one control are grouped into one finding. */
  precedence: number
  repair: string
  evaluate(ctx: RuleContext): RuleOutcome
}
