// Small shadcn-style primitives on Tailwind tokens, with the dashboard's depth language.
import type { ButtonHTMLAttributes, CSSProperties, PointerEvent, ReactNode } from 'react'
import { useRef } from 'react'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

export function Button({ variant = 'default', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger' }) {
  return (
    <button
      {...p}
      className={cx(
        'press inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-accent text-canvas hover:brightness-110',
        variant === 'default' && 'border border-divider bg-elevated text-ink hover:border-accent/70',
        variant === 'ghost' && 'text-muted shadow-none hover:bg-elevated hover:text-ink',
        variant === 'danger' && 'border border-error/50 bg-error/10 text-error hover:bg-error/15',
        className,
      )}
    />
  )
}

export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section {...p} className={cx('lift min-w-0 rounded-2xl border border-divider bg-surface p-4 sm:p-5', className)}>
      {children}
    </section>
  )
}

export function CardTitle({ children, action, hint }: { children: ReactNode; action?: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold">{children}</h2>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  )
}

const TONE: Record<string, string> = {
  critical: 'border-error/40 bg-error/10 text-error',
  high: 'border-error/40 bg-error/10 text-error',
  medium: 'border-warning/40 bg-warning/10 text-warning',
  low: 'border-divider bg-elevated text-muted',
  info: 'border-divider bg-elevated text-muted',
  complete: 'border-success/40 bg-success/10 text-success',
  partial: 'border-warning/40 bg-warning/10 text-warning',
  accent: 'border-accent/40 bg-accent/10 text-accent',
  neutral: 'border-divider bg-elevated text-muted',
}

export function Badge({ tone = 'neutral', children }: { tone?: string; children: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', TONE[tone] ?? TONE.neutral)}>
      <span className="h-1.5 w-1.5 rounded-[2px] bg-current" aria-hidden="true" />
      {children}
    </span>
  )
}

/** Card that leans toward the pointer; flat on touch, small screens and reduced motion. */
export function Tilt({ className, children, style }: { className?: string; children: ReactNode; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null)
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width
    const y = (e.clientY - r.top) / r.height
    ref.current.style.setProperty('--ry', `${((x - 0.5) * 10).toFixed(2)}deg`)
    ref.current.style.setProperty('--rx', `${((0.5 - y) * 10).toFixed(2)}deg`)
    ref.current.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`)
    ref.current.style.setProperty('--my', `${(y * 100).toFixed(1)}%`)
  }
  const leave = () => {
    ref.current?.style.setProperty('--rx', '0deg')
    ref.current?.style.setProperty('--ry', '0deg')
  }
  return (
    <div ref={ref} onPointerMove={move} onPointerLeave={leave} className={cx('tilt', className)} style={style}>
      {children}
    </div>
  )
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: 'accent' | 'error' | 'warning' | 'success' }) {
  const edge = tone === 'error' ? 'bg-error' : tone === 'warning' ? 'bg-warning' : tone === 'success' ? 'bg-success' : tone === 'accent' ? 'bg-accent' : 'bg-divider'
  return (
    <Tilt className="lift min-w-0 overflow-hidden rounded-2xl border border-divider bg-surface p-4">
      <span className={cx('absolute top-0 left-4 h-0.5 w-10 rounded-b', edge)} aria-hidden="true" />
      <div className="pop">
        <div className="text-xs text-muted">{label}</div>
        <div className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
        {hint && <div className="mt-1 truncate text-xs text-muted">{hint}</div>}
      </div>
    </Tilt>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-divider p-8 text-center">
      <GhostMark className="mx-auto mb-3 h-8 w-8 opacity-60" />
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-prose text-sm text-muted">{children}</div>}
    </div>
  )
}

export function Kv({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[max-content_1fr]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function GhostMark({ className = 'h-7 w-7', drift = false }: { className?: string; drift?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" className={cx(className, drift && 'ghost-drift')} aria-hidden="true" fill="none">
      <path d="M16 3c-6.1 0-10.5 4.6-10.5 10.7V27l3.5-2.4 3.5 2.4 3.5-2.4 3.5 2.4 3.5-2.4 3.5 2.4V13.7C26.5 7.6 22.1 3 16 3Z" fill="var(--color-accent)" />
      <circle cx="12" cy="14" r="2" fill="var(--color-canvas)" />
      <path d="M18.5 14h3" stroke="var(--color-canvas)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export const fmtTime = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC')

export const VERDICT_LABEL: Record<string, string> = {
  POSSIBLE_RUNTIME_GAP: 'Possible runtime gap',
  ERROR_OBSERVED: 'Error observed',
  LIKELY_INERT: 'Likely inert',
  REVIEW: 'Review',
  INCONCLUSIVE: 'Inconclusive',
  EFFECT_OBSERVED: 'Effect observed',
}
export const VERDICT_CLASS: Record<string, string> = {
  POSSIBLE_RUNTIME_GAP: 'v-gap',
  ERROR_OBSERVED: 'v-error',
  LIKELY_INERT: 'v-inert',
  REVIEW: 'v-review',
  INCONCLUSIVE: 'v-inconclusive',
  EFFECT_OBSERVED: 'v-effect',
}
export const VERDICT_TONE: Record<string, string> = {
  POSSIBLE_RUNTIME_GAP: 'accent',
  ERROR_OBSERVED: 'high',
  LIKELY_INERT: 'neutral',
  REVIEW: 'medium',
  INCONCLUSIVE: 'neutral',
  EFFECT_OBSERVED: 'complete',
}
