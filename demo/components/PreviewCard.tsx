'use client'
export function PreviewCard({ onRefresh, clinic }: { onRefresh: () => void; clinic: string }) {
  return (
    <section className="panel" aria-labelledby="preview-title">
      <div className="panel-head">
        <h2 id="preview-title">Intake preview</h2>
        <span className="muted small">staging snapshot</span>
      </div>
      <div className="preview-frame" aria-hidden="true">
        <div className="pf-bar" />
        <div className="pf-line w70" />
        <div className="pf-line w50" />
        <div className="pf-line w80" />
      </div>
      <p className="small muted">Rendered for {clinic}.</p>
      <button type="button" className="btn" data-testid="preview-refresh" onClick={onRefresh}>
        Refresh preview
      </button>
    </section>
  )
}
