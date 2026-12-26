// Depth components: height and position carry evidence, never decoration.
import { useState } from 'react'
import type { Attempt, ControlResult } from '../api'
import { VERDICT_CLASS, VERDICT_LABEL, cx } from './ui'

const PRIORITY = ['POSSIBLE_RUNTIME_GAP', 'ERROR_OBSERVED', 'LIKELY_INERT', 'REVIEW', 'INCONCLUSIVE', 'EFFECT_OBSERVED']
const LEGEND: [string, string, string][] = [
  ['ERROR_OBSERVED', 'Error observed', 'bg-error'],
  ['POSSIBLE_RUNTIME_GAP', 'Possible runtime gap', 'bg-accent'],
  ['LIKELY_INERT', 'Likely inert', 'bg-ghost'],
  ['REVIEW', 'Review', 'bg-warning'],
  ['EFFECT_OBSERVED', 'Effect observed', 'bg-success'],
  ['INCONCLUSIVE', 'Inconclusive', 'border border-muted'],
]

/** One raised block per tested control. Taller blocks need attention first. */
export function ControlField({ results, onPick }: { results: ControlResult[]; onPick: (c: ControlResult) => void }) {
  const [hover, setHover] = useState<ControlResult | null>(null)
  const sorted = [...results].sort((a, b) => PRIORITY.indexOf(a.verdict) - PRIORITY.indexOf(b.verdict))
  if (!sorted.length) return null
  const cols = Math.min(7, Math.max(2, Math.ceil(Math.sqrt(sorted.length * 1.4))))
  const scale = Math.min(1, 4.4 / cols)
  const present = new Set(sorted.map(r => r.verdict))
  return (
    <div role="group" aria-label="Tested controls, raised by severity" className="min-w-0">
      <p className="truncate text-center text-sm text-muted" aria-live="polite">
        {hover ? (
          <>
            <b className="font-semibold text-ink">{hover.label}</b>: {VERDICT_LABEL[hover.verdict]?.toLowerCase()} on {hover.route}
          </>
        ) : (
          `${sorted.length} tested controls. Taller blocks need attention first.`
        )}
      </p>
      <div className="field-view">
        <div className="field-stage" style={{ ['--s' as string]: scale }}>
          <div className="field-floor" />
          <ul className="field-tiles" style={{ ['--cols' as string]: cols }}>
            {sorted.map((r, i) => (
              <li key={r.id} style={{ transformStyle: 'preserve-3d' }}>
                <button
                  type="button"
                  className={cx('tile', VERDICT_CLASS[r.verdict])}
                  style={{ ['--i' as string]: i }}
                  aria-label={`${r.label}: ${VERDICT_LABEL[r.verdict]?.toLowerCase()}. Open evidence`}
                  onMouseEnter={() => setHover(r)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(r)}
                  onBlur={() => setHover(null)}
                  onClick={() => onPick(r)}
                >
                  <span className="t-front" />
                  <span className="t-side" />
                  <span className="t-top" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted">
        {LEGEND.filter(([v]) => present.has(v)).map(([v, l, c]) => (
          <li key={v} className="inline-flex items-center gap-1.5">
            <i className={cx('inline-block h-2.5 w-2.5 rounded-[3px]', c)} aria-hidden="true" />
            {l}
          </li>
        ))}
      </ul>
    </div>
  )
}

const TICK: Record<string, string> = { error: 'bg-error h-7 top-2', effect: 'bg-success', activity: 'bg-accent', blocked: 'bg-warning', noise: 'bg-muted opacity-40', info: 'bg-muted' }

/** Where each recorded event fell relative to the click and the observation window. */
export function Ruler({ attempt, windowMs, baselineMs }: { attempt: Attempt; windowMs: number; baselineMs: number }) {
  if (!attempt.timeline.length) return null
  const ts = attempt.timeline.map(e => e.t)
  const min = Math.min(-baselineMs, ...ts)
  const max = Math.max(windowMs, ...ts)
  const at = (t: number) => `${(((t - min) / Math.max(1, max - min)) * 100).toFixed(2)}%`
  return (
    <div className="relative mb-3 h-14 overflow-hidden rounded-lg border border-divider bg-canvas" aria-hidden="true">
      <span className="absolute inset-y-0 border-r border-l border-dashed border-accent/60 border-l-accent bg-accent/10" style={{ left: at(0), width: `calc(${at(windowMs)} - ${at(0)})` }} />
      {attempt.timeline.map((e, i) => (
        <span key={i} className={cx('ruler-tick absolute top-3.5 h-6 w-[3px] -ml-px rounded-sm', TICK[e.category] ?? 'bg-muted')} style={{ left: at(e.t), ['--i' as string]: i }} />
      ))}
      <span className="absolute bottom-1 left-1.5 text-[10.5px] text-muted">{min} ms</span>
      <span className="absolute bottom-1 -translate-x-1/2 text-[10.5px] text-muted" style={{ left: at(0) }}>
        click
      </span>
      <span className="absolute right-1.5 bottom-1 text-[10.5px] text-muted">window ends +{windowMs} ms</span>
    </div>
  )
}
