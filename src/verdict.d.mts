// Type declarations for the single classifier in verdict.mjs.
import type { StaticKind, Verdict } from './model.ts'
export interface AttemptSummary {
  complete: boolean
  effect?: boolean | null
  error?: boolean
  ambiguous?: boolean
}
export declare function verdict(kind: StaticKind, attempts: AttemptSummary[]): Verdict
