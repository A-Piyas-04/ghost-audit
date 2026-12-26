'use client'
// Verification bench for the scanner's sensors. Not part of the demo board.
import { useEffect, useState } from 'react'

export function LabPanel() {
  const [ready, setReady] = useState(false)
  const [summary, setSummary] = useState<string | null>(null)
  const [late, setLate] = useState<string | null>(null)
  const [compact, setCompact] = useState(false)
  useEffect(() => setReady(true), [])

  function revealSummary() {
    setTimeout(() => setSummary('3 checks passed'), 700)
  }

  function logDiagnostics() {
    console.log('diagnostics requested')
  }

  async function pingServer() {
    await fetch('/api/ping')
  }

  function revealLater() {
    setTimeout(() => setLate('Report compiled'), 4000)
  }

  function explode() {
    setTimeout(() => {
      throw new Error('lab failure')
    }, 0)
  }

  return (
    <main className="board narrow" data-audit-ready={ready ? 'true' : 'false'}>
      <p className="eyebrow">Sensor bench</p>
      <h1>Lab</h1>
      <div className={compact ? 'row compact' : 'row'}>
        <button type="button" className="btn" data-testid="lab-delayed" onClick={revealSummary}>Reveal summary</button>
        <button type="button" className="btn" data-testid="lab-console" onClick={logDiagnostics}>Log diagnostics</button>
        <button type="button" className="btn" data-testid="lab-ping" onClick={pingServer}>Ping server</button>
        <button type="button" className="btn" data-testid="lab-toggle" aria-pressed={compact} onClick={() => setCompact(c => !c)}>Compact rows</button>
        <button type="button" className="btn" data-testid="lab-late" onClick={revealLater}>Compile report</button>
        <button type="button" className="btn" data-testid="lab-throw" onClick={explode}>Run failing step</button>
        <button type="button" className="btn" data-testid="lab-markup">{'<img src=x onerror=alert(1)> Tag & "quote"'}</button>
        <a className="btn" href="https://example.com/docs" data-testid="lab-external">External docs</a>
      </div>
      {summary && <p role="status">{summary}</p>}
      {late && <p role="status">{late}</p>}
    </main>
  )
}
