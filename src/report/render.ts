// Offline HTML report. Depends only on the report model; every app-derived
// string passes through esc(). No network access, no fetch of local JSON.
import { HEADLINE_VERDICTS, type AttemptRecord, type ControlResult, type Finding, type ReportModel, type SensorStatus, type Verdict } from '../model.ts'
import { REPORT_CSS } from './style.ts'
import { REPORT_JS } from './client.ts'

export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  POSSIBLE_RUNTIME_GAP: 'Possible runtime gap',
  ERROR_OBSERVED: 'Error observed',
  LIKELY_INERT: 'Likely inert',
  REVIEW: 'Review',
  INCONCLUSIVE: 'Inconclusive',
  EFFECT_OBSERVED: 'Effect observed',
}
const VERDICT_CLASS: Record<Verdict, string> = {
  POSSIBLE_RUNTIME_GAP: 'v-gap',
  ERROR_OBSERVED: 'v-error',
  LIKELY_INERT: 'v-inert',
  REVIEW: 'v-review',
  INCONCLUSIVE: 'v-inconclusive',
  EFFECT_OBSERVED: 'v-effect',
}
const PRIORITY: Verdict[] = ['POSSIBLE_RUNTIME_GAP', 'ERROR_OBSERVED', 'LIKELY_INERT', 'REVIEW', 'INCONCLUSIVE', 'EFFECT_OBSERVED']
const SENSOR_LABEL: Record<keyof SensorStatus, string> = {
  network: 'Network',
  console: 'Console errors',
  pageErrors: 'Page exceptions',
  dialogs: 'Dialogs',
  downloads: 'Downloads',
  popups: 'Popups',
  dom: 'DOM changes',
  storage: 'Stored data',
  screenshots: 'Screenshots',
}

const GHOST_SVG = '<svg viewBox="0 0 32 32" aria-hidden="true" fill="none"><path d="M16 3c-6.1 0-10.5 4.6-10.5 10.7V27l3.5-2.4 3.5 2.4 3.5-2.4 3.5 2.4 3.5-2.4 3.5 2.4V13.7C26.5 7.6 22.1 3 16 3Z" fill="var(--accent)"/><circle cx="12" cy="14" r="2" fill="var(--canvas)"/><path d="M18.5 14h3" stroke="var(--canvas)" stroke-width="2" stroke-linecap="round"/></svg>'
const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>'
const ICON_DOWNLOAD = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>'
const ICON_THEME = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'

const group = (v: Verdict) => (HEADLINE_VERDICTS.includes(v) ? 'findings' : v === 'REVIEW' || v === 'INCONCLUSIVE' ? 'review' : 'other')
const plural = (n: number, w: string, p = w + 's') => `${n} ${n === 1 ? w : p}`

function badge(v: Verdict): string {
  return `<span class="badge ${VERDICT_CLASS[v]}">${esc(VERDICT_LABEL[v])}</span>`
}

export function summarySentence(r: ReportModel): string {
  const tested = r.coverage.tested
  if (tested === 0) return 'No controls tested.'
  const parts = HEADLINE_VERDICTS.filter(v => r.counts[v] > 0).map(v => `${r.counts[v]} ${VERDICT_LABEL[v].toLowerCase()}`)
  const flagged = HEADLINE_VERDICTS.reduce((n, v) => n + r.counts[v], 0)
  const review = r.counts.REVIEW
  const inc = r.counts.INCONCLUSIVE
  let s = flagged
    ? `${flagged} of ${tested} tested controls ${flagged === 1 ? 'was' : 'were'} flagged: ${parts.join(', ')}.`
    : `No flagged interactions in this run (${tested} tested).`
  if (review) s += ` ${plural(review, 'control')} ${review === 1 ? 'needs' : 'need'} review.`
  if (inc) s += ` ${plural(inc, 'probe')} could not complete.`
  return s
}

function fmtTime(iso: string): string {
  return iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC')
}

function sourceRef(r: ControlResult): string {
  return r.source.file ? `${r.source.file}:${r.source.line}` : 'source unresolved'
}

function reproText(r: ControlResult, report: ReportModel): string {
  return [`GhostAudit ${report.run.runId} · ${r.id} · ${VERDICT_LABEL[r.verdict]}`, ...r.repro.map((s, i) => `${i + 1}. ${s}`), `Source: ${sourceRef(r)}`].join('\n')
}

function renderRow(r: ControlResult): string {
  const search = `${r.label} ${r.route} ${r.source.file ?? ''} ${r.locator.testId ?? ''}`.toLowerCase()
  return `<li><a class="row" href="#${esc(r.id)}" data-id="${esc(r.id)}" data-group="${group(r.verdict)}" data-v="${VERDICT_CLASS[r.verdict]}" data-search="${esc(search)}">
<span class="row-top"><span class="row-label">${esc(r.label)}</span>${badge(r.verdict)}</span>
<span class="row-path mono">${esc(r.route)} · ${esc(sourceRef(r))}</span></a></li>`
}

function renderChain(r: ControlResult): string {
  if (!r.chain.length) return `<p class="muted">Unavailable: ${esc(r.source.note)}.</p>`
  const kindLabel: Record<string, string> = { binding: 'binding', function: 'function', call: 'call', guard: 'guard', sink: 'sink', setter: 'state', stop: 'stops', native: 'native' }
  return `<ol class="chain">${r.chain
    .map(
      s => `<li class="step step-${esc(s.kind)}"><span class="step-kind">${esc(kindLabel[s.kind] ?? s.kind)}</span>
<code class="step-code">${esc(s.text)}</code><span class="step-loc mono">${esc(s.file)}:${esc(s.line)}</span>${s.note ? `<span class="step-note">${esc(s.note)}</span>` : ''}</li>`,
    )
    .join('')}</ol>
<p class="fine">Static reachability only. These steps were read from source and were not observed executing.</p>`
}

function renderList(items: string[] | undefined | null, empty = 'None'): string {
  if (!items) return '<span class="muted">Unavailable</span>'
  if (!items.length) return `<span class="muted">${esc(empty)}</span>`
  return `<ul class="plain">${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`
}

function countCell(label: string, v: number | null): string {
  return `<div><dt>${esc(label)}</dt><dd>${v === null ? '<span class="muted">Unavailable</span>' : esc(v)}</dd></div>`
}

function renderShot(rel: string | null, alt: string): string {
  if (!rel) return `<div class="shot shot-missing"><span class="muted">${esc(alt)}: Unavailable</span></div>`
  return `<figure class="shot"><button type="button" class="shot-btn" data-full="${esc(rel)}" aria-label="Enlarge ${esc(alt)} screenshot"><img src="${esc(rel)}" alt="${esc(alt)} screenshot" loading="lazy"></button><figcaption>${esc(alt)}</figcaption></figure>`
}

function renderRuler(a: AttemptRecord, windowMs: number, baselineMs: number): string {
  if (!a.timeline.length) return ''
  const ts = a.timeline.map(e => e.t)
  const min = Math.min(-baselineMs, ...ts)
  const max = Math.max(windowMs, ...ts)
  const span = Math.max(1, max - min)
  const at = (t: number) => ((t - min) / span) * 100
  const ticks = a.timeline
    .map((e, i) => `<span class="tick c-${esc(e.category)}" style="left:${at(e.t).toFixed(2)}%;--i:${i}"></span>`)
    .join('')
  return `<div class="ruler" aria-hidden="true"><span class="win" style="left:${at(0).toFixed(2)}%;width:${(at(windowMs) - at(0)).toFixed(2)}%"></span>${ticks}
<span class="lbl first" style="left:4px">${esc(min)} ms</span><span class="lbl" style="left:${at(0).toFixed(2)}%">click</span><span class="lbl last" style="left:calc(${at(windowMs).toFixed(2)}% - 4px)">window ends +${esc(windowMs)} ms</span></div>`
}

function renderAttempt(a: AttemptRecord, r: ControlResult, active: boolean, timing: { windowMs: number; baselineMs: number }): string {
  const flags = [
    a.complete ? 'complete' : 'incomplete',
    a.effect === true ? 'effect' : a.effect === false ? 'no effect' : 'effect unknown',
    a.error ? 'error' : 'no error',
    a.ambiguous ? 'ambiguous' : 'unambiguous',
  ]
  const tl = a.timeline.length
    ? `<ol class="timeline">${a.timeline
        .map(e => `<li class="ev ev-${esc(e.category)} ph-${esc(e.phase)}"><span class="ev-t mono">${e.t >= 0 ? '+' : ''}${esc(e.t)} ms</span><span class="ev-type">${esc(e.type)}</span><span class="ev-cat">${esc(e.category)}</span><span class="ev-detail">${esc(e.detail)}</span></li>`)
        .join('')}</ol>`
    : '<p class="muted">No events recorded in baseline or window.</p>'
  const d = a.diff
  const deltas = a.fieldDeltas === null ? null : a.fieldDeltas.map(f => `${f.path} ${f.change}${f.from !== undefined || f.to !== undefined ? `: ${f.from ?? '∅'} → ${f.to ?? '∅'}` : ''}`)
  return `<div class="attempt" data-attempt="${a.index}" role="tabpanel" id="${esc(r.id)}-a${a.index}" aria-labelledby="${esc(r.id)}-t${a.index}"${active ? '' : ' hidden'}>
<p class="flags">${flags.map(f => `<span class="flag">${esc(f)}</span>`).join('')}<span class="muted small">${esc(fmtTime(a.startedAt))} · ${esc(a.durationMs)} ms</span></p>
${a.failures.length ? `<div class="callout callout-warn"><strong>Failures</strong>${renderList(a.failures)}</div>` : ''}
<ul class="plain reasons">${a.reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
<div class="shots">${renderShot(a.shots.before, 'Before click')}${renderShot(a.shots.after, 'After window')}</div>
<h4>Observed events</h4>
<p class="fine">Times are relative to the click. Baseline events happened before it; late events after the window and were not counted.</p>
${renderRuler(a, timing.windowMs, timing.baselineMs)}
${tl}
<h4>Snapshot differences</h4>
<dl class="kv">
<div><dt>URL</dt><dd class="mono">${esc(a.urlBefore ?? 'Unavailable')} → ${esc(a.urlAfter ?? 'Unavailable')}</dd></div>
<div><dt>Text added</dt><dd>${renderList(d?.textAdded)}</dd></div>
<div><dt>Text removed</dt><dd>${renderList(d?.textRemoved)}</dd></div>
<div><dt>Transient</dt><dd>${renderList(d?.transient)}</dd></div>
<div><dt>State changes</dt><dd>${renderList(d?.stateChanges)}</dd></div>
<div><dt>Dialogs</dt><dd>${d ? `${esc(d.dialogsBefore ?? 'Unavailable')} → ${esc(d.dialogsAfter ?? 'Unavailable')}` : '<span class="muted">Unavailable</span>'}</dd></div>
<div><dt>Stored fields</dt><dd>${renderList(deltas)}</dd></div>
</dl>
${renderSignals(a)}
<dl class="counts">${countCell('Requests', a.counts.requests)}${countCell('Failed requests', a.counts.failedRequests)}${countCell('Page exceptions', a.counts.pageErrors)}${countCell('Console errors', a.counts.consoleErrors)}${countCell('DOM change batches', a.counts.domChanges)}${countCell('Field deltas', a.counts.fieldDeltas)}</dl>
<details class="reset"><summary>Reset evidence</summary>${
    a.reset
      ? `<dl class="kv"><div><dt>Seed digest</dt><dd class="mono">${esc(a.reset.seedDigest)}</dd></div><div><dt>Read back</dt><dd class="mono">${esc(a.reset.observedDigest)}</dd></div><div><dt>Verified</dt><dd>${a.reset.verified ? 'yes' : 'no'}</dd></div><div><dt>Reset time</dt><dd>${esc(a.reset.ms)} ms</dd></div></dl>`
      : '<p class="muted">Unavailable</p>'
  }</details>
</div>`
}

function renderSensors(s: SensorStatus): string {
  return (Object.keys(SENSOR_LABEL) as (keyof SensorStatus)[])
    .map(k => `<span class="sensor ${s[k] ? 'on' : 'off'}">${esc(SENSOR_LABEL[k])}: ${s[k] ? 'available' : 'unavailable'}</span>`)
    .join('')
}

function renderDetail(r: ControlResult, report: ReportModel): string {
  const lastIdx = r.attempts.length ? r.attempts[r.attempts.length - 1].index : 0
  const sensors = r.attempts.length ? r.attempts[r.attempts.length - 1].sensors : report.run.sensors
  return `<article class="detail" id="d-${esc(r.id)}" data-id="${esc(r.id)}" hidden tabindex="-1" aria-labelledby="q-${esc(r.id)}">
<button type="button" class="back" data-back>${ICON_BACK}All results</button>
<p class="eyebrow">${badge(r.verdict)} <span class="mono">${esc(r.route)}</span> · ${esc(r.role)} “${esc(r.label)}”</p>
<h2 class="question" id="q-${esc(r.id)}">${esc(r.question)}</h2>
<p class="limitation"><strong>Limitation.</strong> ${esc(r.limitation)}</p>
<div class="locline"><span class="mono loc">${esc(sourceRef(r))}</span>
<button type="button" class="btn copy" data-copy="${esc(reproText(r, report))}">Copy repro</button></div>
<div class="copy-fallback" hidden><label class="small muted">Copy failed. Select the text below.<textarea readonly rows="6"></textarea></label></div>
<ul class="plain rationale">${r.rationale.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
<dl class="kv meta">
<div><dt>Observation window</dt><dd>${esc(report.run.timing.windowMs)} ms after each click (baseline ${esc(report.run.timing.baselineMs)} ms)</dd></div>
<div><dt>Static kind</dt><dd><span class="mono">${esc(r.kind)}</span>: ${esc(r.kindReason)}</dd></div>
<div><dt>Source match</dt><dd>${esc(r.source.method)} · ${esc(r.source.status)}: ${esc(r.source.note)}</dd></div>
<div><dt>Locator</dt><dd class="mono">${r.locator.strategy === 'testid' ? `data-testid=${esc(r.locator.testId)}` : `role=${esc(r.locator.role)} name=“${esc(r.locator.name)}”`}</dd></div>
<div><dt>Control ID</dt><dd class="mono">${esc(r.id)}</dd></div>
</dl>
<div class="sensors">${renderSensors(sensors)}</div>
<section class="block"><h3>Source chain</h3>${renderChain(r)}</section>
<section class="block"><h3>Attempts</h3>
${r.attempts.length ? `<div class="tabs" role="tablist" aria-label="Attempts">${r.attempts
    .map(a => `<button type="button" role="tab" class="tab" id="${esc(r.id)}-t${a.index}" aria-controls="${esc(r.id)}-a${a.index}" aria-selected="${a.index === lastIdx}" data-tab="${a.index}">Attempt ${a.index}</button>`)
    .join('')}</div>${r.attempts.map(a => renderAttempt(a, r, a.index === lastIdx, report.run.timing)).join('')}` : '<p class="muted">No attempts recorded.</p>'}
</section>
<section class="block"><h3>Reproduce</h3><ol class="repro">${r.repro.map(s => `<li>${esc(s)}</li>`).join('')}</ol></section>
</article>`
}

const SEV_CLASS: Record<string, string> = { critical: 'sev-critical', high: 'sev-high', medium: 'sev-medium', low: 'sev-low', info: 'sev-info' }

function renderFinding(f: Finding): string {
  return `<li class="finding${f.suppressed ? ' suppressed' : ''}" data-sev="${esc(f.severity)}" data-rule="${esc(f.ruleId)}" data-fingerprint="${esc(f.fingerprint)}">
<div class="f-top"><span class="rule mono">${esc(f.ruleId)}</span><span class="sev ${SEV_CLASS[f.severity] ?? ''}">${esc(f.severity)}</span><span class="conf">confidence ${esc(f.confidence)}</span><span class="assert">${esc(f.assertion)}</span>${f.suppressed ? '<span class="sev sev-info">suppressed</span>' : ''}</div>
<p class="f-title"><strong>${esc(f.title)}</strong> · <a href="#${esc(f.controlId)}" data-id="${esc(f.controlId)}">${esc(f.controlLabel)}</a> <span class="mono small muted">${esc(f.route)}${f.source ? ` · ${esc(f.source.file)}:${esc(f.source.line)}` : ''}</span></p>
<p class="f-expl">${esc(f.explanation)}</p>
${f.related.length ? `<p class="small muted">Related signals on this control: ${f.related.map(r => `${esc(r.ruleId)} ${esc(r.title)}`).join('; ')}</p>` : ''}
<details><summary>Evidence, limitations and repair</summary>
<dl class="kv">
<div><dt>Evidence</dt><dd>${renderList(f.evidence.map(e => `${e.attempt !== undefined ? `attempt ${e.attempt} · ` : ''}${e.kind}${e.t !== undefined ? ` at +${e.t} ms` : ''}: ${e.note}`))}</dd></div>
<div><dt>Limitations</dt><dd>${renderList(f.limitations)}</dd></div>
<div><dt>Repair hint</dt><dd>${esc(f.repair)}</dd></div>
<div><dt>Fingerprint</dt><dd class="mono">${esc(f.fingerprint)}${f.fingerprintCollision ? ' (collision: shared with another control)' : ''} · rule v${esc(f.ruleVersion)} · key ${esc(f.controlKeyDurability)}</dd></div>
${f.suppressed ? `<div><dt>Suppressed</dt><dd>${esc(f.suppressed.reason)} · owner ${esc(f.suppressed.owner)} · expires ${esc(f.suppressed.expires)}</dd></div>` : ''}
</dl></details></li>`
}

function renderFindings(report: ReportModel): string {
  const active = report.findings.filter(f => !f.suppressed)
  const supp = report.findings.length - active.length
  if (!report.findings.length) {
    return `<section class="block findings-block" id="rule-findings"><h3>Rule findings (0)</h3><p class="muted">${report.run.scanMode === 'static' ? 'Static mode produces advisories, not findings.' : 'No rule fired on the tested controls. This does not mean every feature works.'}</p></section>`
  }
  return `<section class="block findings-block" id="rule-findings"><h3>Rule findings (${active.length}${supp ? `, ${supp} suppressed` : ''})</h3>
<p class="fine">One primary finding per control; other signals on the same control are listed as related. Findings are separate from verdicts.</p>
<ul class="findings">${report.findings.map(renderFinding).join('')}</ul></section>`
}

function renderAdvisories(report: ReportModel): string {
  if (!report.advisories.length) return ''
  return `<section class="block foot" id="advisories"><h3>Static advisories (${report.advisories.length})</h3>
<p class="fine">Read from source only. Nothing here was clicked or observed; advisories are not findings.</p>
<ul class="excl">${report.advisories.map(a => `<li><span class="excl-label">${esc(a.label ?? a.testId ?? a.role ?? 'control')}</span><span class="mono small">${esc(a.file)}:${esc(a.line)}</span><span class="excl-reason">${esc(a.kind)}</span><span class="small muted">${esc(a.reason)}</span></li>`).join('')}</ul></section>`
}

function renderSignals(a: AttemptRecord): string {
  const rows: string[] = []
  if (a.notifications?.length) rows.push(`<div><dt>Notifications</dt><dd>${renderList(a.notifications.map(n => `+${n.t} ms ${n.tone}: “${n.text}” (${n.source})`))}</dd></div>`)
  if (a.busy) rows.push(`<div><dt>Busy indicators</dt><dd>before ${esc(a.busy.before ?? '?')} · at ${esc(a.busy.deadlineMs)} ms ${esc(a.busy.atDeadline ?? '?')} · end ${esc(a.busy.after ?? '?')}</dd></div>`)
  if (a.requests?.length) rows.push(`<div><dt>Requests</dt><dd>${renderList(a.requests.filter(r => r.phase !== 'baseline').slice(0, 12).map(r => `+${r.t} ms ${r.method} ${r.path} → ${r.status ?? r.outcome} (${r.relevance}${r.retryOf !== undefined ? ', retry' : ''})`), 'None after the click')}</dd></div>`)
  if (a.clipboardWrites) rows.push(`<div><dt>Clipboard</dt><dd>${esc(a.clipboardWrites)} write event(s); content not recorded</dd></div>`)
  if (a.expectationChecks?.length) rows.push(`<div><dt>Expectations</dt><dd>${renderList(a.expectationChecks.map(c => `${c.expectationId} ${c.kind}: ${c.outcome} (${c.detail})`))}</dd></div>`)
  if (a.setup) rows.push(`<div><dt>Prerequisites</dt><dd>${esc(a.setup.detail)}</dd></div>`)
  return rows.length ? `<h4>Signals</h4><dl class="kv">${rows.join('')}</dl>` : ''
}

function renderExclusions(report: ReportModel): string {
  if (!report.exclusions.length) return '<p class="muted">No controls were skipped.</p>'
  return `<ul class="excl">${report.exclusions
    .map(e => `<li><span class="excl-label">${esc(e.label)}</span><span class="mono small">${esc(e.route)}${e.testId ? ` · ${esc(e.testId)}` : ''}</span><span class="excl-reason">${esc(e.reason)}</span><span class="small muted">${esc(e.detail)}</span></li>`)
    .join('')}</ul>`
}

const LEGEND: [string, string][] = [
  ['v-error', 'Error observed'],
  ['v-gap', 'Possible runtime gap'],
  ['v-inert', 'Likely inert'],
  ['v-review', 'Review'],
  ['v-effect', 'Effect observed'],
  ['v-inconclusive', 'Inconclusive'],
]

/** One block per tested control; height and colour follow the verdict. */
function renderField(sorted: ControlResult[]): string {
  if (!sorted.length) return ''
  const cols = Math.min(7, Math.max(2, Math.ceil(Math.sqrt(sorted.length * 1.4))))
  const present = new Set(sorted.map(r => VERDICT_CLASS[r.verdict]))
  const scale = Math.min(1, 4.4 / cols).toFixed(3)
  return `<div class="field" role="group" aria-label="Tested controls, raised by severity">
<p class="focusline" id="focusline" aria-live="polite">${esc(plural(sorted.length, 'tested control'))}. Taller blocks need attention first.</p>
<div class="field-view"><div class="field-stage" style="--s:${scale}"><div class="floor"></div><ul class="tiles" style="--cols:${cols}">${sorted
    .map(
      (r, i) =>
        `<li><button type="button" class="tile ${VERDICT_CLASS[r.verdict]}" style="--i:${i}" data-id="${esc(r.id)}" data-label="${esc(r.label)}" data-verdict="${esc(VERDICT_LABEL[r.verdict])}" aria-label="${esc(r.label)}: ${esc(VERDICT_LABEL[r.verdict].toLowerCase())}"><span class="t-front"></span><span class="t-side"></span><span class="t-top"></span></button></li>`,
    )
    .join('')}</ul></div></div>
<div class="field-caption"><ul class="legend">${LEGEND.filter(([k]) => present.has(k))
    .map(([k, l]) => `<li class="${k}"><i></i>${esc(l)}</li>`)
    .join('')}</ul></div>
</div>`
}

export function renderReport(report: ReportModel): string {
  const results = [...report.results]
  const counts = { findings: 0, review: 0, all: results.length }
  for (const r of results) {
    const g = group(r.verdict)
    if (g === 'findings') counts.findings++
    if (g === 'review') counts.review++
  }
  const sorted = [...results].sort((a, b) => PRIORITY.indexOf(a.verdict) - PRIORITY.indexOf(b.verdict))
  const initial = sorted[0]?.id ?? ''
  const defaultFilter = counts.findings ? 'findings' : 'all'
  const c = report.coverage
  const partial = report.run.status === 'partial'
  const zero = c.tested === 0
  const emptyMain = zero
    ? `<div class="empty-state"><h2>No controls tested</h2><p>${esc(report.run.partialReason ?? 'No eligible controls were discovered.')}</p><p class="muted">${esc(plural(report.exclusions.length, 'control'))} skipped; reasons are listed below.</p></div>`
    : ''
  return `<!DOCTYPE html>
<html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>GhostAudit · ${esc(report.run.project)} · ${esc(report.run.runId)}</title>
<style>${REPORT_CSS}</style>
<script>try{var t=localStorage.getItem('ghostaudit-report-theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script></head>
<body data-initial="${esc(initial)}" data-filter="${defaultFilter}">
<a class="skip" href="#results">Skip to results</a>
<header class="top"><div class="wrap">
<div class="brandline"><span class="brand">${GHOST_SVG}GhostAudit</span><span class="project">${esc(report.run.project)}</span>
<span class="fixture-badge" title="Scan mode and isolation level for this run">${esc(report.run.scanMode)} scan, isolation ${esc(report.run.isolation)}${report.run.scanMode === 'deep' ? `, fixture ${esc(report.run.adapter)}` : ''}</span>
<span class="tools"><button type="button" class="btn" id="theme-toggle">${ICON_THEME}<span>Light theme</span></button><a class="btn json" href="report.json" download>${ICON_DOWNLOAD}Download JSON</a></span></div>
<div class="hero-copy">
<p class="runmeta">Run ${esc(report.run.runId)}, started ${esc(fmtTime(report.run.startedAt))}, took ${esc(Math.round(report.run.durationMs / 1000))} s</p>
<p class="summary">${esc(summarySentence(report))}${report.findings.length ? ` ${esc(plural(report.findings.filter(f => !f.suppressed).length, 'rule finding'))}.` : ''}</p>
<dl class="stats">
<div><dt>Tested / discovered</dt><dd>${esc(c.tested)} / ${esc(c.discovered)}</dd></div>
<div><dt>Attempts</dt><dd>${esc(c.attempts)}</dd></div>
<div><dt>Skipped</dt><dd>${esc(c.skipped)}</dd></div>
<div><dt>Inconclusive</dt><dd>${esc(c.inconclusive)}</dd></div>
<div><dt>Window</dt><dd>${esc(report.run.timing.windowMs)} ms</dd></div>
</dl></div>
${zero ? '' : renderField(sorted)}
</div></header>
<main class="wrap" id="results">
${partial ? `<div class="callout callout-warn persistent" role="alert"><strong>Partial run.</strong> ${esc(report.run.partialReason ?? 'The scan stopped early.')} Coverage below is incomplete; untested controls are not evidence of anything.</div>` : ''}
${report.warnings.length ? `<div class="callout callout-warn"><strong>Warnings</strong>${renderList(report.warnings)}</div>` : ''}
${report.run.scanMode === 'static' ? '' : renderFindings(report)}
${emptyMain}
${zero ? '' : `<div class="workspace">
<nav class="list-pane" aria-label="Results">
<div class="filters" role="group" aria-label="Filter results">
<button type="button" class="filter" data-filter="findings" aria-pressed="false">Findings <span class="count">${counts.findings}</span></button>
<button type="button" class="filter" data-filter="review" aria-pressed="false">Review <span class="count">${counts.review}</span></button>
<button type="button" class="filter" data-filter="all" aria-pressed="false">All <span class="count">${counts.all}</span></button>
</div>
<label class="search"><span class="sr">Search by label, route or file</span><input type="search" id="q" placeholder="Search label, route or file" autocomplete="off"></label>
<ul class="rows" id="rows">${sorted.map(renderRow).join('')}</ul>
<div class="filtered-empty" id="filtered-empty" hidden><p>No results match these filters.</p><button type="button" class="btn" id="clear-filters">Clear filters</button></div>
${counts.findings === 0 ? '<p class="clean small">No flagged interactions in this run. This does not mean every feature works.</p>' : ''}
</nav>
<div class="detail-pane">${sorted.map(r => renderDetail(r, report)).join('')}</div>
</div>`}
${renderAdvisories(report)}
<section class="block foot"><h3>Skipped controls (${esc(report.exclusions.length)})</h3>${renderExclusions(report)}</section>
<section class="block foot"><h3>Run details</h3>
<dl class="kv">
<div><dt>Origin</dt><dd class="mono">${esc(report.run.origin)}</dd></div>
<div><dt>Routes</dt><dd class="mono">${esc(report.run.routes.join(', '))}</dd></div>
<div><dt>Mode</dt><dd>${esc(report.run.scanMode)} scan · isolation ${esc(report.run.isolation)} · safety ${esc(report.run.mode ?? 'none')} · adapter ${esc(report.run.adapter)}</dd></div>
<div><dt>Versions</dt><dd>scanner ${esc(report.run.scannerVersion)} · fingerprints ${esc(report.run.fingerprintVersion)} · rules ${esc(Object.entries(report.run.ruleVersions).map(([k, v]) => `${k}@${v}`).join(' '))}</dd></div>
${report.run.git ? `<div><dt>Git</dt><dd class="mono">${esc(report.run.git.branch ?? 'detached')} @ ${esc((report.run.git.revision ?? '').slice(0, 12))}${report.run.git.dirty ? ' (dirty)' : ''}</dd></div>` : ''}
<div><dt>Handshake</dt><dd>${report.run.handshake.ok ? 'ok' : 'failed'}: ${esc(report.run.handshake.detail)}</dd></div>
<div><dt>Probe order</dt><dd>${esc(report.run.order)}</dd></div>
<div><dt>Timing</dt><dd>baseline ${esc(report.run.timing.baselineMs)} ms · window ${esc(report.run.timing.windowMs)} ms · click timeout ${esc(report.run.timing.actionTimeoutMs)} ms · attempt cap ${esc(report.run.timing.attemptCapMs)} ms · silent repeats ${esc(report.run.timing.repeatSilent)}</dd></div>
<div><dt>Source controls</dt><dd>${esc(c.sourceControls)} indexed · ${esc(c.sourceControlsNotSeen)} in scanned routes not visible at runtime</dd></div>
<div><dt>Analyzer</dt><dd>${esc(report.run.analyzerVersion)} · schema ${esc(report.schema)}</dd></div>
</dl>
<div class="sensors">${renderSensors(report.run.sensors)}</div>
${renderList(report.notes)}
</section>
</main>
<dialog id="lightbox" aria-label="Screenshot preview"><form method="dialog"><button class="btn close" aria-label="Close preview">Close</button></form><img alt="Enlarged screenshot"></dialog>
<script>${REPORT_JS}</script>
</body></html>
`
}
