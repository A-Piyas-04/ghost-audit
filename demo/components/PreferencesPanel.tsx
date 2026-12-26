'use client'
import { useState } from 'react'
import type { Preferences } from '../lib/types'

export function PreferencesPanel({ initial, onNotice }: { initial: Preferences; onNotice: (msg: string) => void }) {
  const [prefs, setPrefs] = useState<Preferences>(initial)

  async function savePreferences() {
    await fetch('/api/preferences', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(prefs),
    })
    onNotice('Preferences saved')
  }

  return (
    <section className="panel" aria-labelledby="prefs-title">
      <div className="panel-head">
        <h2 id="prefs-title">Notifications</h2>
      </div>
      <label className="check">
        <input type="checkbox" checked={prefs.emailDigest} onChange={e => setPrefs({ ...prefs, emailDigest: e.target.checked })} />
        Weekly email digest
      </label>
      <label className="field">
        <span className="small muted">Digest day</span>
        <select value={prefs.digestDay} onChange={e => setPrefs({ ...prefs, digestDay: e.target.value })}>
          <option value="monday">Monday</option>
          <option value="wednesday">Wednesday</option>
          <option value="friday">Friday</option>
        </select>
      </label>
      <button type="button" className="btn" data-testid="prefs-save" onClick={savePreferences}>
        Save preferences
      </button>
    </section>
  )
}
