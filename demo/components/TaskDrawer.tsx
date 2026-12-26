'use client'
import { useEffect, useRef } from 'react'
import type { Task } from '../lib/types'
import { StatusPill } from './StatusPill'

export function TaskDrawer({ task, onClose }: { task: Task; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="drawer-backdrop">
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="panel-head">
          <span className="mono small muted">{task.id}</span>
          <button ref={closeRef} type="button" className="btn btn-quiet" data-testid="drawer-close" onClick={onClose}>
            Close
          </button>
        </div>
        <h2 id="drawer-title">{task.title}</h2>
        <dl className="facts">
          <dt>Status</dt><dd><StatusPill status={task.status} /></dd>
          <dt>Owner</dt><dd>{task.assignee}</dd>
          <dt>Priority</dt><dd>{task.priority}</dd>
          <dt>Due</dt><dd className="mono">{task.due}</dd>
          <dt>Estimate</dt><dd>{task.estimate} points</dd>
        </dl>
        <h3>Notes</h3>
        <p>{task.description}</p>
        <h3>Checklist</h3>
        <ul className="checklist">
          <li>Tab order follows the visual order</li>
          <li>Errors are announced in a summary</li>
          <li>Focus returns to the first invalid field</li>
        </ul>
      </aside>
    </div>
  )
}
