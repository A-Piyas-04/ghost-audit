// Small shadcn-style primitives on Tailwind tokens.
import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

export function Button({ variant = 'default', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger' }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-accent text-canvas hover:opacity-90',
        variant === 'default' && 'border border-divider bg-elevated text-ink hover:border-accent',
        variant === 'ghost' && 'text-muted hover:bg-elevated hover:text-ink',
        variant === 'danger' && 'border border-error/50 text-error hover:bg-error/10',
        className,
      )}
    />
  )
}

export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section {...p} className={cx('min-w-0 rounded-xl border border-divider bg-surface p-4 sm:p-5', className)}>
      {children}
    </section>
  )
}

export function CardTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">{children}</h2>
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
  return <span className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', TONE[tone] ?? TONE.neutral)}>{children}</span>
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-divider bg-surface p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-1 truncate text-xs text-muted">{hint}</div>}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-divider p-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-2 text-sm text-muted">{children}</div>}
    </div>
  )
}

export function Kv({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function GhostMark({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" fill="none">
      <path d="M16 3c-6.1 0-10.5 4.6-10.5 10.7V27l3.5-2.4 3.5 2.4 3.5-2.4 3.5 2.4 3.5-2.4 3.5 2.4V13.7C26.5 7.6 22.1 3 16 3Z" fill="var(--color-accent)" />
      <circle cx="12" cy="14" r="2" fill="var(--color-canvas)" />
      <path d="M18.5 14h3" stroke="var(--color-canvas)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export const fmtTime = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC')
