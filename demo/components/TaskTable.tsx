import type { Task } from '../lib/types'
import { StatusPill } from './StatusPill'

export function TaskTable({ tasks, focusId }: { tasks: Task[]; focusId: string }) {
  return (
    <div className="panel table-panel">
      <div className="panel-head">
        <h2>Milestone tasks</h2>
        <span className="muted small">{tasks.filter(t => t.status === 'done').length} of {tasks.length} done</span>
      </div>
      <table className="tasks">
        <thead>
          <tr><th scope="col">ID</th><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">Status</th><th scope="col">Due</th></tr>
        </thead>
        <tbody>
          {tasks.map(t => (
            <tr key={t.id} className={t.id === focusId ? 'is-focus' : undefined}>
              <td className="mono">{t.id}</td>
              <td>{t.title}<span className={`prio prio-${t.priority}`}>{t.priority}</span></td>
              <td>{t.assignee}</td>
              <td><StatusPill status={t.status} /></td>
              <td className="mono">{t.due}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
