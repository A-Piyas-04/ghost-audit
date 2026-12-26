import Link from 'next/link'
export default function HelpPage() {
  return (
    <main className="board narrow" data-audit-ready="true">
      <p className="eyebrow">Help</p>
      <h1>Working with the task board</h1>
      <p>Tasks are grouped by milestone. The Up next card shows the task the team agreed to finish first.</p>
      <p>This board runs against seeded fixture data on your machine. Nothing here reaches a real clinic system.</p>
      <Link href="/tasks" className="btn">Back to tasks</Link>
    </main>
  )
}
