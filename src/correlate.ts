// Joins runtime controls with static source controls, applies the single
// classifier and writes plain-language statements supported by the evidence.
import type { SourceControl, SourceIndex } from './analyzer/source.ts'
import type { AttemptRecord, ChainStep, ControlLocator, SourceMatch, StaticKind, Verdict } from './model.ts'
import { verdict } from './verdict.mjs'

export interface RuntimeIdentity {
  route: string
  role: string
  name: string
  testId: string | null
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

export function matchSource(rt: RuntimeIdentity, index: SourceIndex): { match: SourceMatch; control: SourceControl | null } {
  const scope = index.routeScopes.get(rt.route)
  const inScope = scope ? index.controls.filter(c => scope.has(c.file)) : index.controls
  const scopeNote = scope ? '' : ' (route page not found in source; searched all owned files)'
  if (rt.testId) {
    const byId = inScope.filter(c => c.testId === rt.testId)
    if (byId.length === 1) {
      return { match: { method: 'testid', status: 'MATCHED', file: byId[0].file, line: byId[0].line, candidates: 1, note: `unique literal data-testid "${rt.testId}"${scopeNote}` }, control: byId[0] }
    }
    if (byId.length > 1) {
      return { match: { method: 'testid', status: 'UNRESOLVED', candidates: byId.length, note: `data-testid "${rt.testId}" appears ${byId.length} times in source; ambiguous${scopeNote}` }, control: null }
    }
  }
  const byName = inScope.filter(c => c.role === rt.role && c.label !== null && norm(c.label) === norm(rt.name))
  if (byName.length === 1) {
    return { match: { method: 'role-name', status: 'MATCHED', file: byName[0].file, line: byName[0].line, candidates: 1, note: `unique literal ${rt.role} name "${rt.name}"${scopeNote}` }, control: byName[0] }
  }
  if (byName.length > 1) {
    return { match: { method: 'role-name', status: 'UNRESOLVED', candidates: byName.length, note: `${byName.length} source controls share role ${rt.role} and name "${rt.name}"; ambiguous` }, control: null }
  }
  return { match: { method: 'none', status: 'UNRESOLVED', candidates: 0, note: `no literal test ID or role/name match in source${scopeNote}` }, control: null }
}

export interface Classified {
  kind: StaticKind
  kindReason: string
  chain: ChainStep[]
  verdict: Verdict
  question: string
  rationale: string[]
  limitation: string
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

function attemptsPhrase(n: number): string {
  return n === 1 ? 'The click' : n === 2 ? 'Neither click' : `None of the ${n} clicks`
}

export function classify(control: SourceControl | null, match: SourceMatch, attempts: AttemptRecord[], windowMs: number): Classified {
  const kind: StaticKind = control ? control.kind : 'UNRESOLVED'
  const kindReason = control ? control.kindReason : `Source match unresolved: ${match.note}.`
  const chain = control ? control.chain : []
  const v = verdict(kind, attempts.map(a => ({ complete: a.complete, effect: a.effect, error: a.error, ambiguous: a.ambiguous })))
  const sink = chain.find(s => s.kind === 'sink' || s.kind === 'native')
  const guard = chain.find(s => s.kind === 'guard')
  const quiet = `${attemptsPhrase(attempts.length)} sent a request, navigated, opened a dialog, downloaded a file, changed the visible page or changed stored data within ${windowMs} ms.`
  const rationale: string[] = []
  let question = ''
  let limitation = ''
  switch (v) {
    case 'POSSIBLE_RUNTIME_GAP': {
      const what = sink?.note ?? 'an effect sink'
      question = `The handler references ${what === 'fetch request' ? 'fetch' : what}. ${attemptsPhrase(attempts.length)} sent a request or changed the visible page.`
      if (guard) rationale.push(`A guard (${guard.text}) at ${guard.file}:${guard.line} can return before the ${what}. Whether it did is inferred from the quiet windows, not observed directly.`)
      rationale.push(quiet)
      limitation = 'Static reachability is syntax only; the observed silence could also be an effect slower than the window or one outside the sensors.'
      break
    }
    case 'LIKELY_INERT':
      question = kind === 'NO_HANDLER' ? `No click handler is bound in source. ${quiet}` : `The bound handler is empty or only logs. ${quiet}`
      limitation = 'A listener attached outside the analyzed JSX (for example via addEventListener) would not be seen statically.'
      break
    case 'ERROR_OBSERVED': {
      const errs = attempts.flatMap(a => a.timeline.filter(e => e.phase === 'window' && e.category === 'error'))
      const http = errs.find(e => e.type === 'http error' || e.type === 'request failed')
      const visible = attempts.flatMap(a => [...(a.diff?.textAdded ?? []), ...(a.diff?.transient ?? [])])
      if (http && visible.length) question = `${http.detail} while the page showed “${visible[0]}”.`
      else if (http) question = `${http.detail} after the click.`
      else question = `${errs[0]?.type ?? 'An error'} after the click: ${errs[0]?.detail ?? ''}`.trim()
      rationale.push(`${plural(errs.length, 'error event')} observed inside the window across ${plural(attempts.length, 'attempt')}.`)
      if (visible.length) rationale.push('The visible page changed, so a user may believe the action succeeded.')
      const deltas = attempts.reduce((n, a) => n + (a.fieldDeltas?.length ?? 0), 0)
      rationale.push(deltas ? `${plural(deltas, 'stored field')} changed.` : 'No stored field changed.')
      limitation = 'Errors are attributed by time window; a concurrent background failure would look the same.'
      break
    }
    case 'EFFECT_OBSERVED': {
      const ev = [...new Set(attempts.flatMap(a => a.reasons.filter(r => r.startsWith('observed: ')).map(r => r.slice(10))))]
      question = `The click produced an observable effect: ${ev.join('; ') || 'see evidence'}.`
      const deltas = attempts.flatMap(a => a.fieldDeltas ?? [])
      if (deltas.length) rationale.push(`Stored data changed: ${deltas.slice(0, 4).map(d => d.path + (d.from !== undefined || d.to !== undefined ? ` ${d.from ?? '∅'} → ${d.to ?? '∅'}` : ` ${d.change}`)).join(', ')}.`)
      rationale.push('An observed effect does not prove the business outcome is correct.')
      limitation = 'Only effects inside the observation window and visible to the sensors are considered.'
      break
    }
    case 'REVIEW': {
      const amb = attempts.flatMap(a => a.reasons.filter(r => /baseline|pending|blocked|before the click/.test(r)))
      const activityOnly = attempts.some(a => a.effect === null)
      const mixed = attempts.some(a => a.effect === true) && attempts.some(a => a.effect === false)
      if (amb.length) question = `Evidence is ambiguous: ${amb[0]}.`
      else if (mixed) question = 'The attempts disagree: one showed an effect and another did not.'
      else if (activityOnly) question = 'The click caused network activity but no visible, navigational or stored change.'
      else if (attempts.length < 2) question = 'A single quiet attempt is not enough to classify this control.'
      else question = `${quiet.replace(/\.$/, '')}, but the source does not show whether it should (${kind}).`
      if (activityOnly) rationale.push('A successful response counts as activity only; it does not show that anything was saved or shown.')
      limitation = 'Needs a developer to judge intent; GhostAudit does not know what this control is supposed to do.'
      break
    }
    case 'INCONCLUSIVE': {
      const f = [...new Set(attempts.flatMap(a => a.failures))]
      question = attempts.length ? `The probe could not complete: ${f[0] ?? 'unknown failure'}.` : 'The control was not probed.'
      rationale.push(...f.slice(1, 4))
      limitation = 'No conclusion is drawn about this control.'
      break
    }
  }
  return { kind, kindReason, chain, verdict: v, question, rationale, limitation }
}

export function reproSteps(route: string, locator: ControlLocator, readySelector: string, windowMs: number, scanMode: 'browser' | 'deep' = 'deep'): string[] {
  const how = locator.strategy === 'testid' ? `[data-testid="${locator.testId}"] (${locator.role} “${locator.name}”)` : `${locator.role} named “${locator.name}”`
  return [
    scanMode === 'deep' ? 'Start the opted-in app from its freshly reset seed (the same reset the deep scan uses).' : 'Start the opted-in app; browser mode does not reset server state, so earlier actions may affect the result.',
    `Open ${route} in a new browser context and wait for ${readySelector}.`,
    `Click ${how} once.`,
    `Watch for ${windowMs} ms: network panel, URL, dialogs, downloads, visible text${scanMode === 'deep' ? ' and the stored data' : ''}.`,
  ]
}
