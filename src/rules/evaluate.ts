// Runs every rule over every tested control, then groups the signals of one
// control into a single primary finding with the others linked as related.
import type { ControlResult, Finding, Isolation, RuleTrace, ScanMode, Suppression } from '../model.ts'
import { expectationsFor, type Expectation } from '../expectations.ts'
import { controlKey, fingerprint } from '../fingerprint.ts'
import { RULE_BY_ID, RULES } from './registry.ts'
import type { RuleSettings, RuleSignal } from './types.ts'

export const DEFAULT_SUCCESS_PATTERNS = [/\b(saved|success(fully)?|updated|synced|sent|created|done|complete(d)?|added|copied|thanks|all set)\b/i, /✓|✔/]
export const DEFAULT_FAILURE_PATTERNS = [/\b(error|failed|failure|could not|couldn't|unable|try again|denied|invalid|problem)\b/i]

export function toneOf(text: string, success = DEFAULT_SUCCESS_PATTERNS, failure = DEFAULT_FAILURE_PATTERNS): 'success' | 'failure' | 'neutral' {
  if (failure.some(re => re.test(text))) return 'failure'
  if (success.some(re => re.test(text))) return 'success'
  return 'neutral'
}

export interface EvaluateOptions {
  projectId: string
  expectations: readonly Expectation[]
  scanMode: ScanMode
  isolation: Isolation
  settings: RuleSettings
  suppressions?: readonly Suppression[]
  now?: Date
}

export function evaluateFindings(results: readonly ControlResult[], o: EvaluateOptions): { findings: Finding[]; trace: RuleTrace[]; warnings: string[] } {
  const findings: Finding[] = []
  const trace: RuleTrace[] = []
  const warnings: string[] = []
  const now = o.now ?? new Date()
  for (const result of results) {
    if (!result.attempts.length) continue
    const exps = expectationsFor(o.expectations, result.route, { testId: result.locator.testId, role: result.role, name: result.locator.name })
    const signals: RuleSignal[] = []
    for (const rule of RULES) {
      let outcome
      try {
        outcome = rule.evaluate({ result, attempts: result.attempts, expectations: exps, scanMode: o.scanMode, isolation: o.isolation, settings: o.settings })
      } catch (err) {
        outcome = { status: 'skipped' as const, reason: `rule error: ${(err as Error).message}` }
      }
      if (outcome.status === 'fired') signals.push(outcome.signal)
      trace.push({ controlId: result.id, ruleId: rule.id, outcome: outcome.status === 'fired' ? 'fired' : outcome.status, reason: outcome.status === 'fired' ? outcome.signal.explanation : outcome.reason })
    }
    if (!signals.length) continue
    signals.sort((a, b) => RULE_BY_ID.get(b.ruleId)!.precedence - RULE_BY_ID.get(a.ruleId)!.precedence)
    const [primary, ...rest] = signals
    for (const r of rest) {
      const t = trace.find(x => x.controlId === result.id && x.ruleId === r.ruleId)
      if (t) {
        t.outcome = 'grouped'
        t.reason = `grouped under ${primary.ruleId}: ${t.reason}`
      }
    }
    const rule = RULE_BY_ID.get(primary.ruleId)!
    const ck = controlKey({ testId: result.locator.testId, role: result.role, name: result.locator.name, sourceFile: result.source.status === 'MATCHED' ? result.source.file : null })
    const fp = fingerprint(o.projectId, result.route, ck.key, primary.ruleId)
    const sup = (o.suppressions ?? []).find(s => s.fingerprint === fp)
    let suppressed: Finding['suppressed'] = null
    if (sup) {
      if (new Date(sup.expires).getTime() > now.getTime()) suppressed = { reason: sup.reason, owner: sup.owner, expires: sup.expires }
      else warnings.push(`suppression for ${fp} (${sup.owner}) expired on ${sup.expires}; finding is active`)
    }
    findings.push({
      id: `f-${findings.length + 1}`,
      ruleId: primary.ruleId,
      ruleVersion: rule.version,
      title: primary.title,
      severity: primary.severity,
      confidence: primary.confidence,
      assertion: primary.assertion,
      route: result.route,
      controlId: result.id,
      controlKey: ck.key,
      controlKeyDurability: ck.durability,
      controlLabel: result.label,
      source: result.source.status === 'MATCHED' && result.source.file ? { file: result.source.file, line: result.source.line ?? 0 } : null,
      evidence: [...primary.evidence, ...rest.flatMap(r => r.evidence)],
      explanation: primary.explanation,
      related: rest.map(r => ({ ruleId: r.ruleId, title: r.title, explanation: r.explanation })),
      limitations: [...new Set([...primary.limitations, ...rest.flatMap(r => r.limitations)])],
      repro: result.repro,
      repair: rule.repair,
      fingerprint: fp,
      fingerprintCollision: false,
      attempts: result.attempts.length,
      suppressed,
    })
  }
  const seen = new Map<string, Finding>()
  for (const f of findings) {
    const prev = seen.get(f.fingerprint)
    if (prev) {
      prev.fingerprintCollision = true
      f.fingerprintCollision = true
      warnings.push(`fingerprint collision ${f.fingerprint} between ${prev.controlId} and ${f.controlId}; comparisons for these are uncertain`)
    } else seen.set(f.fingerprint, f)
  }
  return { findings, trace, warnings }
}
