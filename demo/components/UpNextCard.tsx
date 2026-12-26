'use client'
import type { Task } from '../lib/types'
import { StatusPill } from './StatusPill'

export function UpNextCard({ task, onOpen, onUpdated }: { task: Task; onOpen: () => void; onUpdated: (t: Task) => void }) {
  async function markComplete() {
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'done' }),
    })
    if (res.ok) {
      const body = (await res.json()) as { task: Task }
      onUpdated(body.task)
    }
  }

  async function deleteTask() {
    if (!window.confirm(`Delete ${task.id}?`)) return
    await fetch(`/api/tasks/${task.id}`, { method: 'DELETE' })
  }

  return (
    <div className="stack">
      <section className="panel" aria-labelledby="upnext-title">
        <div className="panel-head">
          <h2 id="upnext-title">Up next</h2>
          <StatusPill status={task.status} />
        </div>
        <p className="mono small muted">{task.id} · due {task.due}</p>
        <p className="upnext-title">{task.title}</p>
        <p className="small muted">Owner {task.assignee} · estimate {task.estimate} pts</p>
        <div className="row">
          <button type="button" className="btn" data-testid="task-open" onClick={() => onOpen()}>
            View details
          </button>
          <button type="button" className="btn" data-testid="task-complete" onClick={markComplete} disabled={task.status === 'done'}>
            Mark complete
          </button>
          <button type="button" className="btn btn-quiet" data-testid="task-delete" onClick={deleteTask}>
            Delete task
          </button>
        </div>
      </section>
    </div>
  )
}
