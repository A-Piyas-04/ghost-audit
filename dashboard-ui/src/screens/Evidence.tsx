import { useState } from 'react'
import { api } from '../api'
import type { ScreenProps } from '../App'
import { Badge, Card, CardTitle, Empty, Kv, cx } from '../components/ui'

export function Evidence({ report, scanId, route }: ScreenProps) {
  const [attemptIdx, setAttemptIdx] = useState(0)
  if (!report || !scanId) return <p className="text-muted">Loading…</p>
  const flagged = new Set(report.findings.map(f => f.controlId))
  const controls = [...report.results].sort((a, b) => Number(flagged.has(b.id)) - Number(flagged.has(a.id)))
  const control = controls.find(c => c.id === route.control) ?? controls[0]
  if (!control) return <Empty title="No tested controls in this run">Static scans and runs that stopped before probing have no runtime evidence.</Empty>
  const a = control.attempts[Math.min(attemptIdx, control.attempts.length - 1)]
  const findings = report.findings.filter(f => f.controlId === control.id)

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <h1 className="text-2xl font-semibold">Evidence</h1>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted">Control</span>
        <select
          className="min-h-11 rounded-lg border border-divider bg-surface px-3"
          value={control.id}
          onChange={e => {
            setAttemptIdx(0)
            location.hash = `#/evidence?scan=${scanId}&control=${e.target.value}`
          }}
        >
          {controls.map(c => (
            <option key={c.id} value={c.id}>
              {flagged.has(c.id) ? '● ' : ''}
              {c.route} · {c.label} ({c.verdict})
            </option>
          ))}
        </select>
      </label>
      <Card>
        <CardTitle action={<Badge tone="accent">{control.verdict}</Badge>}>{control.label}</CardTitle>
        <p className="mb-3">{control.question}</p>
        {findings.map(f => (
          <p key={f.id} className="text-sm">
            <span className="font-mono text-accent">{f.ruleId}</span> {f.explanation}
          </p>
        ))}
        {control.path && <p className="mt-2 text-sm text-muted">Reached via: {control.path.join(' › ')}</p>}
      </Card>
      {a && (
        <>
          <div className="flex gap-2" role="tablist" aria-label="Attempts">
            {control.attempts.map((x, i) => (
              <button key={x.index} role="tab" aria-selected={x === a} onClick={() => setAttemptIdx(i)} className={cx('min-h-11 rounded-lg border px-4 text-sm', x === a ? 'border-accent text-accent' : 'border-divider text-muted')}>
                Attempt {x.index}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(['before', 'after'] as const).map(k => (
              <figure key={k} className="min-w-0 overflow-hidden rounded-xl border border-divider bg-surface">
                {a.shots[k] ? <img src={api.shot(scanId, a.shots[k]!)} alt={`${k === 'before' ? 'Before click' : 'After window'} screenshot`} className="block w-full" loading="lazy" /> : <div className="p-8 text-center text-sm text-muted">Unavailable</div>}
                <figcaption className="border-t border-divider px-3 py-2 text-xs text-muted">{k === 'before' ? 'Before click' : 'After the observation window'}</figcaption>
              </figure>
            ))}
          </div>
          <Card>
            <CardTitle>Signals</CardTitle>
            <Kv
              items={[
                ['Flags', `${a.complete ? 'complete' : 'incomplete'} · ${a.effect === true ? 'effect' : a.effect === false ? 'no effect' : 'effect unknown'} · ${a.error ? 'error' : 'no error'}${a.ambiguous ? ' · ambiguous' : ''}`],
                ['Reset', a.reset ? `${a.reset.verified ? 'verified' : 'NOT verified'} ${a.reset.observedDigest}` : 'none (browser or static mode)'],
                ['URL', `${a.urlBefore ?? '?'} → ${a.urlAfter ?? '?'}`],
                ['Notifications', a.notifications?.length ? a.notifications.map(n => `+${n.t} ms ${n.tone}: “${n.text}”`).join(' · ') : 'none'],
                ['Busy', a.busy ? `before ${a.busy.before ?? '?'} · at ${a.busy.deadlineMs} ms ${a.busy.atDeadline ?? '?'} · end ${a.busy.after ?? '?'}` : 'unavailable'],
                ['Expectations', a.expectationChecks?.length ? a.expectationChecks.map(c => `${c.expectationId}: ${c.outcome} (${c.detail})`).join(' · ') : 'none declared'],
              ]}
            />
          </Card>
          <Card>
            <CardTitle>Requests after the click</CardTitle>
            {a.requests?.filter(r => r.phase !== 'baseline').length ? (
              <ul className="flex flex-col gap-1 font-mono text-xs">
                {a.requests
                  .filter(r => r.phase !== 'baseline')
                  .map((r, i) => (
                    <li key={i} className={cx('break-words', r.outcome !== 'ok' && 'text-error')}>
                      +{r.t} ms {r.method} {r.path} → {r.status ?? r.outcome} ({r.relevance})
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">None recorded.</p>
            )}
          </Card>
          <Card>
            <CardTitle>Timeline</CardTitle>
            <ol className="flex flex-col gap-1 text-xs" data-testid="timeline">
              {a.timeline.map((e, i) => (
                <li key={i} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 sm:grid-cols-[4.5rem_8rem_minmax(0,1fr)]">
                  <span className="font-mono text-muted tabular-nums">
                    {e.t >= 0 ? '+' : ''}
                    {e.t} ms
                  </span>
                  <span className={cx(e.category === 'error' ? 'text-error' : e.category === 'effect' ? 'text-success' : 'text-muted')}>{e.type}</span>
                  <span className="col-span-2 break-words sm:col-span-1">{e.detail}</span>
                </li>
              ))}
            </ol>
          </Card>
        </>
      )}
    </div>
  )
}
