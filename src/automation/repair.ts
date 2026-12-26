// Deterministic repair explanations built only from a finding's recorded
// evidence and its rule's repair guidance. No model, no network.
import type { Finding } from '../model.ts'
import { RULE_BY_ID } from '../rules/registry.ts'

export function explainRepair(f: Finding): string[] {
  const rule = RULE_BY_ID.get(f.ruleId)
  const steps: string[] = []
  if (f.source) steps.push(`Open ${f.source.file}:${f.source.line} (the control “${f.controlLabel}” on ${f.route}).`)
  else steps.push(`Find the control “${f.controlLabel}” on ${f.route}; its source location was not resolved.`)
  const chain = f.evidence.filter(e => e.kind === 'chain').map(e => e.note)
  const reqs = f.evidence.filter(e => e.kind === 'request').map(e => e.note)
  const exps = f.evidence.filter(e => e.kind === 'expectation').map(e => e.note)
  const events = f.evidence.filter(e => e.kind === 'event' || e.kind === 'notification').map(e => e.note)
  if (chain.length) steps.push(`Follow the static path: ${chain.join('; ')}.`)
  if (reqs.length) steps.push(`Reproduce the recorded request${reqs.length > 1 ? 's' : ''}: ${[...new Set(reqs)].join('; ')}.`)
  if (exps.length) steps.push(`Compare with the declared expectation: ${[...new Set(exps)].join('; ')}.`)
  if (events.length) steps.push(`Recorded signal${events.length > 1 ? 's' : ''}: ${[...new Set(events)].slice(0, 3).join('; ')}.`)
  if (rule) steps.push(rule.repair)
  steps.push('Re-run the scan; the finding resolves only when the same control is tested again and the rule no longer fires.')
  return steps
}
