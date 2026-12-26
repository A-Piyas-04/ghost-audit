// Turns raw observations of one isolated attempt into the flags that
// src/verdict.mjs consumes. Pure and deterministic.
import type { FieldDelta, SensorStatus, SnapshotDiff, TimelineEvent } from '../model.ts'

export const REQUIRED_SENSORS: (keyof SensorStatus)[] = ['network', 'dom', 'storage', 'pageErrors', 'console']

export interface Observation {
  clickOk: boolean
  clickError?: string
  pageLost: boolean
  capped: boolean
  setupFailure?: string
  sensors: SensorStatus
  events: TimelineEvent[]
  pendingRequests: number
  urlBefore: string | null
  urlAfter: string | null
  diff: SnapshotDiff | null
  fieldDeltas: FieldDelta[] | null
  storageDriftBeforeClick: boolean
  /** False in browser mode, where no storage adapter exists; defaults to true. */
  requireStorage?: boolean
}

export interface AttemptFlags {
  complete: boolean
  effect: boolean | null
  error: boolean
  ambiguous: boolean
  reasons: string[]
  failures: string[]
}

export function diffIsEmpty(d: SnapshotDiff | null): boolean {
  if (!d) return true
  return !d.textAdded.length && !d.textRemoved.length && !d.stateChanges.length && !d.transient.length && d.dialogsBefore === d.dialogsAfter
}

export function summarizeAttempt(o: Observation): AttemptFlags {
  const failures: string[] = []
  const reasons: string[] = []
  if (o.setupFailure) failures.push(o.setupFailure)
  if (!o.clickOk) failures.push(`click failed: ${o.clickError ?? 'unknown reason'}`)
  if (o.pageLost) failures.push('page was lost during observation')
  if (o.capped) failures.push('attempt exceeded its hard time cap')
  for (const s of REQUIRED_SENSORS) if (!o.sensors[s] && !(s === 'storage' && o.requireStorage === false)) failures.push(`required sensor unavailable: ${s}`)
  if (failures.length) return { complete: false, effect: null, error: false, ambiguous: false, reasons, failures }

  const win = o.events.filter(e => e.phase === 'window')
  const base = o.events.filter(e => e.phase === 'baseline')

  const errors = win.filter(e => e.category === 'error')
  const error = errors.length > 0
  for (const e of errors.slice(0, 3)) reasons.push(`error: ${e.type} ${e.detail}`)

  const evidence: string[] = []
  if (o.urlBefore !== null && o.urlAfter !== null && o.urlBefore !== o.urlAfter) evidence.push('URL changed')
  const LABEL: Record<string, string> = { 'dom change': 'page content changed', download: 'download started', dialog: 'browser dialog opened', popup: 'same-origin popup opened' }
  for (const e of win.filter(e => e.category === 'effect')) evidence.push(LABEL[e.type] ?? e.type)
  const d = o.diff
  if (d) {
    if (d.dialogsBefore !== null && d.dialogsAfter !== null && d.dialogsBefore !== d.dialogsAfter) evidence.push('dialog presence changed')
    if (d.textAdded.length || d.textRemoved.length) evidence.push('visible text changed')
    if (d.stateChanges.length) evidence.push('control state changed')
    if (d.transient.length && !d.textAdded.length && !d.textRemoved.length) evidence.push('transient content appeared')
  }
  if (o.fieldDeltas && o.fieldDeltas.length) evidence.push('stored fields changed')
  const uniqueEvidence = [...new Set(evidence)]

  const activity = win.filter(e => e.category === 'activity')

  let ambiguous = false
  const noisyBaseline = base.filter(e => e.category === 'effect' || e.category === 'activity' || e.category === 'error')
  if (noisyBaseline.length) {
    ambiguous = true
    reasons.push(`baseline was not quiet (${noisyBaseline.length} event${noisyBaseline.length > 1 ? 's' : ''} before the click)`)
  }
  if (o.pendingRequests > 0) {
    ambiguous = true
    reasons.push(`${o.pendingRequests} request(s) still pending when the window closed`)
  }
  const blocked = win.filter(e => e.category === 'blocked')
  if (blocked.length) {
    ambiguous = true
    reasons.push('a request or popup outside the fixture origin was blocked')
  }
  if (o.storageDriftBeforeClick) {
    ambiguous = true
    reasons.push('stored data changed before the click')
  }

  let effect: boolean | null
  if (uniqueEvidence.length) {
    effect = true
    reasons.push(`observed: ${uniqueEvidence.join(', ')}`)
  } else if (activity.length) {
    effect = null
    reasons.push(`activity only (${activity.length} request${activity.length > 1 ? 's' : ''}); no visible, navigational or stored change`)
  } else {
    effect = false
    reasons.push('no request, navigation, dialog, download, visible change or stored change in the window')
  }
  return { complete: true, effect, error, ambiguous, reasons, failures }
}
