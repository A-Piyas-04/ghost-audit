import { STATUS_LABEL, type TaskStatus } from '../lib/types'
export function StatusPill({ status }: { status: TaskStatus }) {
  return <span className={`pill pill-${status}`}>{STATUS_LABEL[status]}</span>
}
