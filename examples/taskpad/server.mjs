#!/usr/bin/env node
// Taskpad: a small dependency-free example app for GhostAudit.
//
//   STORAGE=memory       in-memory state, no reset hook (browser mode)
//   STORAGE=fixture-json state in $GHOST_FIXTURE_DIR/db.json (deep mode, fixture-json adapter)
//   STORAGE=postgres     state in a disposable local Postgres (deep mode, postgres adapter)
//
// It binds to 127.0.0.1 only. /lab contains deliberately imperfect behaviours
// (a success toast on a failing save, a stubbed sync, a slow report, a double
// submit, ...) so GhostAudit's rules can be reproduced in a real browser. The
// scanner knows nothing about these; expectations live in the example configs.
import { createServer } from 'node:http'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT ?? 3520)
const STORAGE = process.env.STORAGE ?? 'memory'
const NONCE = process.env.GHOST_AUDIT_NONCE ?? ''
const SEED = JSON.parse(readFileSync(path.join(here, 'seed.json'), 'utf8'))
const IDENTITY = SEED.fixture

if (!['memory', 'fixture-json', 'postgres'].includes(STORAGE)) {
  console.error(`unknown STORAGE ${STORAGE}`)
  process.exit(2)
}

// ------------------------------------------------------------------ storage
function clone(x) {
  return JSON.parse(JSON.stringify(x))
}

function memoryStore() {
  let db = clone(SEED)
  return { read: async () => clone(db), write: async next => void (db = clone(next)) }
}

function fileStore() {
  const dir = process.env.GHOST_FIXTURE_DIR
  if (!dir) throw new Error('STORAGE=fixture-json needs GHOST_FIXTURE_DIR')
  const file = path.join(dir, 'db.json')
  return {
    read: async () => JSON.parse(readFileSync(file, 'utf8')),
    write: async next => {
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      writeFileSync(tmp, JSON.stringify(next, null, 2))
      for (let i = 0; ; i++) {
        try {
          renameSync(tmp, file)
          return
        } catch (e) {
          if (i > 8) throw e
          await new Promise(r => setTimeout(r, 15))
        }
      }
    },
  }
}

async function pgStore() {
  const { default: pg } = await import('pg')
  const client = new pg.Client({ host: '127.0.0.1', port: Number(process.env.PGPORT), database: process.env.PGDATABASE ?? 'taskpad', user: process.env.PGUSER ?? 'ghostaudit', password: process.env.PGPASSWORD || undefined })
  await client.connect()
  const schema = 'taskpad'
  return {
    read: async () => {
      const notes = (await client.query(`select id, title, pinned, starred from ${schema}.notes order by id`)).rows
      const meta = Object.fromEntries((await client.query(`select key, value from ${schema}.meta order by key`)).rows.map(r => [r.key, r.value]))
      return { fixture: IDENTITY, notes, meta: { title: meta.title ?? null, syncedAt: meta.syncedAt ?? null }, prefs: { theme: meta.theme ?? 'light' } }
    },
    write: async next => {
      await client.query('begin')
      try {
        await client.query(`delete from ${schema}.notes`)
        for (const n of next.notes) await client.query(`insert into ${schema}.notes (id, title, pinned, starred) values ($1, $2, $3, $4)`, [n.id, n.title, n.pinned, n.starred])
        for (const [key, value] of [['title', next.meta.title], ['syncedAt', next.meta.syncedAt], ['theme', next.prefs.theme]]) {
          if (value === null || value === undefined) await client.query(`delete from ${schema}.meta where key = $1`, [key])
          else await client.query(`insert into ${schema}.meta (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value`, [key, String(value)])
        }
        await client.query('commit')
      } catch (e) {
        await client.query('rollback')
        throw e
      }
    },
  }
}

const store = STORAGE === 'memory' ? memoryStore() : STORAGE === 'fixture-json' ? fileStore() : await pgStore()
let flakyCount = 0

// ------------------------------------------------------------------ http
const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(type === 'application/json' ? JSON.stringify(body) : body)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function body(req) {
  let s = ''
  for await (const c of req) s += c
  return s ? JSON.parse(s) : {}
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
    const p = url.pathname
    const m = req.method
    if (m === 'GET' && p === '/api/audit-ready') return send(res, 200, { ready: true, nonce: NONCE, mode: 'disposable-fixture', storage: STORAGE === 'memory' ? 'none' : STORAGE, fixture: IDENTITY })
    if (m === 'GET' && p === '/api/notes') return send(res, 200, await store.read())
    if (m === 'POST' && p === '/api/notes') {
      const b = await body(req)
      const db = await store.read()
      const id = `n${db.notes.length + 1}`
      db.notes.push({ id, title: String(b.title ?? 'Untitled').slice(0, 80), pinned: false, starred: false })
      await store.write(db)
      return send(res, 201, { id })
    }
    if (m === 'PUT' && p === '/api/prefs') return send(res, 500, { error: 'preferences backend unavailable' })
    if (m === 'GET' && p === '/api/feed') return send(res, 500, { error: 'feed service down' })
    if (m === 'POST' && p === '/api/review') return send(res, 500, { error: 'review failed' })
    if (m === 'POST' && p === '/api/pin') return send(res, 200, { ok: true }) // acknowledges without writing
    if (m === 'POST' && p === '/api/sync') return send(res, 200, { ok: true, synced: true }) // acknowledges without writing
    if (m === 'POST' && p === '/api/star') {
      // Durable write that lands shortly after the response.
      const b = await body(req)
      send(res, 202, { accepted: true })
      await sleep(300)
      const db = await store.read()
      const n = db.notes.find(x => x.id === b.id)
      if (n) n.starred = !n.starred
      await store.write(db)
      return
    }
    if (m === 'POST' && p === '/api/title') {
      const b = await body(req)
      const db = await store.read()
      db.meta.title = String(b.title ?? db.meta.title)
      await store.write(db)
      return send(res, 200, { ok: true })
    }
    if (m === 'POST' && p === '/api/feedback') return send(res, 200, { received: true })
    if (m === 'POST' && p === '/api/report') {
      await sleep(6000)
      return send(res, 200, { ready: true })
    }
    if (m === 'GET' && p === '/api/quick') {
      await sleep(250)
      return send(res, 200, { ok: true })
    }
    if (m === 'POST' && p === '/api/upload') {
      flakyCount++
      return flakyCount % 2 === 1 ? send(res, 503, { error: 'try again' }) : send(res, 200, { ok: true })
    }
    if (m === 'GET' && (p === '/' || p === '/lab' || p === '/lab/feed' || p === '/help' || p === '/settings' || p === '/lab/details')) return send(res, 200, page(p), 'text/html; charset=utf-8')
    return send(res, 404, { error: 'not found' })
  } catch (e) {
    return send(res, 500, { error: String(e.message ?? e) })
  }
})

// ------------------------------------------------------------------ pages
const CSS = `body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f7f7f5;color:#1d2321}main{max-width:760px;margin:0 auto;padding:24px}
header{display:flex;gap:16px;align-items:center;margin-bottom:16px}nav a{margin-right:12px}button{font:inherit;min-height:40px;padding:0 14px;border-radius:8px;border:1px solid #c9cfcc;background:#fff;cursor:pointer}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.card{background:#fff;border:1px solid #dde2df;border-radius:12px;padding:14px}
.card h3{margin:0 0 6px;font-size:15px}.card p{margin:0 0 10px;color:#5b6461;font-size:13px}#toast{position:fixed;bottom:16px;left:16px;right:16px;max-width:420px;padding:10px 14px;border-radius:8px;background:#1d2321;color:#fff}#toast:empty{display:none}
.spinner{display:inline-block;width:14px;height:14px;border:2px solid #ccc;border-top-color:#333;border-radius:50%;animation:s 1s linear infinite;vertical-align:middle}@keyframes s{to{transform:rotate(360deg)}}
ul.notes{list-style:none;padding:0}ul.notes li{background:#fff;border:1px solid #dde2df;border-radius:8px;padding:8px 12px;margin-bottom:6px}.compact ul.notes li{padding:2px 8px}`

function page(p) {
  const nav = `<nav><a href="/">Notes</a><a href="/lab">Lab</a><a href="/help">Help</a></nav>`
  const shell = (title, inner, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Taskpad</title><style>${CSS}</style></head>
<body><main><header><strong>Taskpad</strong>${nav}</header>${inner}</main><div id="toast" role="status" aria-live="polite"></div>
<script>
const toast = t => { const el = document.getElementById('toast'); el.textContent = ''; setTimeout(() => { el.textContent = t }, 30) }
const api = (method, url, data) => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) })
${script}
document.body.dataset.auditReady = 'true'
</script></body></html>`
  if (p === '/') {
    return shell(
      'Notes',
      `<h1>Inbox</h1>
<div class="card"><form id="new-note"><label>Title <input data-testid="note-title" name="title" required></label> <button type="submit" data-testid="note-create">Create note</button></form></div>
<p><button data-testid="note-add-sample">Add sample note</button> <button data-testid="compact-toggle" aria-pressed="false">Compact view</button> <button data-testid="copy-link">Copy link</button> <button data-testid="export-notes">Export notes</button></p>
<ul class="notes" id="notes"></ul>`,
      `async function load() { const db = await (await fetch('/api/notes')).json(); document.getElementById('notes').innerHTML = db.notes.map(n => '<li>' + n.title.replace(/</g, '&lt;') + (n.pinned ? ' · pinned' : '') + '</li>').join('') }
load()
document.getElementById('new-note').addEventListener('submit', async e => { e.preventDefault(); const t = e.target.title.value; await api('POST', '/api/notes', { title: t }); e.target.reset(); toast('Note created'); load() })
document.querySelector('[data-testid=note-add-sample]').addEventListener('click', async () => { await api('POST', '/api/notes', { title: 'Sample note' }); load() })
document.querySelector('[data-testid=compact-toggle]').addEventListener('click', e => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', String(on)); document.body.classList.toggle('compact', on) })
document.querySelector('[data-testid=copy-link]').addEventListener('click', () => { navigator.clipboard.writeText(location.href).catch(() => {}) })
document.querySelector('[data-testid=export-notes]').addEventListener('click', async () => { const db = await (await fetch('/api/notes')).json(); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([db.notes.map(n => n.title).join('\\n')], { type: 'text/plain' })); a.download = 'notes.txt'; document.body.appendChild(a); a.click(); a.remove() })`,
    )
  }
  if (p === '/lab') {
    const card = (title, desc, btn) => `<div class="card"><h3>${title}</h3><p>${desc}</p>${btn}</div>`
    return shell(
      'Lab',
      `<h1>Lab</h1><p>Each card is a small, realistic behaviour. Some are healthy, some are not.</p>
<div class="grid">
${card('Preferences', 'Saves your theme.', '<button data-testid="lab-save-prefs">Save preferences</button>')}
${card('Review', 'Marks finished notes as reviewed.', '<button data-testid="lab-review">Mark reviewed</button>')}
${card('Pin', 'Pins the first note.', '<button data-testid="lab-pin" aria-pressed="false">Pin first note</button>')}
${card('Sync', 'Syncs notes to the server.', '<button data-testid="lab-sync">Sync notes</button>')}
${card('Star', 'Stars the first note.', '<button data-testid="lab-star" aria-pressed="false">Star first note</button>')}
${card('Title', 'Saves the list title.', '<p>Title: <span data-testid="lab-title-value">…</span></p><button data-testid="lab-save-title">Save title</button>')}
${card('Report', 'Builds a summary report.', '<button data-testid="lab-report">Generate report</button> <span id="report-state"></span>')}
${card('Quick check', 'Checks the connection.', '<button data-testid="lab-quick">Quick check</button> <span id="quick-state"></span>')}
${card('Feedback', 'Sends a thumbs-up.', '<button data-testid="lab-feedback">Give feedback</button>')}
${card('Upload', 'Uploads a draft (retries once).', '<button data-testid="lab-upload-draft">Store draft</button>')}
${card('Widget', 'Opens the stats widget.', '<button data-testid="lab-widget">Open widget</button>')}
${card('Settings', 'Opens settings.', '<button data-testid="lab-settings">Go to settings</button>')}
${card('Details', 'Opens the details page.', '<button data-testid="lab-details">Open details</button>')}
${card('More', 'Extra actions.', '<button data-testid="lab-more" aria-expanded="false">More actions</button><div id="more-menu" hidden><button data-testid="lab-duplicate">Duplicate note</button></div>')}
</div>`,
      `const $ = s => document.querySelector('[data-testid=' + s + ']')
fetch('/api/notes').then(r => r.json()).then(db => { $('lab-title-value').textContent = db.meta.title })
$('lab-save-prefs').addEventListener('click', async () => { api('PUT', '/api/prefs', { theme: 'dark' }); toast('Preferences saved') })
$('lab-review').addEventListener('click', async () => { const r = await api('POST', '/api/review'); toast(r.ok ? 'Reviewed' : 'Could not mark notes as reviewed') })
$('lab-pin').addEventListener('click', async e => { const b = e.currentTarget; b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); await api('POST', '/api/pin', { id: 'n1' }) })
$('lab-sync').addEventListener('click', async () => { const r = await api('POST', '/api/sync'); if (r.ok) toast('Notes synced') })
$('lab-star').addEventListener('click', async e => { const b = e.currentTarget; b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); await api('POST', '/api/star', { id: 'n1' }) })
$('lab-save-title').addEventListener('click', async () => { const db = await (await fetch('/api/notes')).json(); await api('POST', '/api/title', { title: db.meta.title }); toast('Title saved') })
$('lab-report').addEventListener('click', async e => { const s = document.getElementById('report-state'); s.innerHTML = '<span class="spinner" role="progressbar" aria-label="Building report"></span>'; await api('POST', '/api/report'); s.textContent = 'Report ready' })
$('lab-quick').addEventListener('click', async () => { const s = document.getElementById('quick-state'); s.innerHTML = '<span class="spinner" role="progressbar" aria-label="Checking"></span>'; await fetch('/api/quick'); s.textContent = 'Connection OK' })
const sendFeedback = () => api('POST', '/api/feedback', { vote: 'up' })
$('lab-feedback').addEventListener('click', sendFeedback)
$('lab-feedback').addEventListener('click', () => { sendFeedback(); toast('Thanks for the feedback') })
$('lab-upload-draft').addEventListener('click', async () => { let r = await api('POST', '/api/upload', { draft: 1 }); if (!r.ok) { await new Promise(x => setTimeout(x, 200)); r = await api('POST', '/api/upload', { draft: 1 }) } toast(r.ok ? 'Draft stored' : 'Draft failed') })
$('lab-widget').addEventListener('click', () => { const stats = undefined; document.title = stats.count + ' notes' })
$('lab-settings').addEventListener('click', () => { location.href = '/help' })
$('lab-details').addEventListener('click', () => { location.href = '/lab/details' })
$('lab-more').addEventListener('click', e => { const m = document.getElementById('more-menu'); m.hidden = !m.hidden; e.currentTarget.setAttribute('aria-expanded', String(!m.hidden)) })
$('lab-duplicate').addEventListener('click', async () => { await api('POST', '/api/notes', { title: 'Copy of note' }); toast('Note duplicated') })`,
    )
  }
  if (p === '/lab/feed') {
    return shell(
      'Feed',
      '<h1>Activity feed</h1><p>The feed polls a flaky service in the background.</p><p><button data-testid="feed-refresh">Refresh feed</button> <span id="feed-at"></span></p>',
      `setInterval(() => { fetch('/api/feed').catch(() => {}) }, 400)
document.querySelector('[data-testid=feed-refresh]').addEventListener('click', () => { document.getElementById('feed-at').textContent = 'Updated just now'; toast('Feed refreshed') })`,
    )
  }
  if (p === '/lab/details') return shell('Details', '<h1>Details</h1><p>Note details.</p>')
  if (p === '/settings') return shell('Settings', '<h1>Settings</h1>')
  return shell('Help', '<h1>Help</h1><p>Taskpad keeps short notes.</p>')
}

server.listen(PORT, '127.0.0.1', () => console.log(`taskpad (${STORAGE}) listening on http://127.0.0.1:${PORT}`))
const stop = () => server.close(() => process.exit(0))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
