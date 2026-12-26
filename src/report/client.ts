// Small vanilla script embedded in the report. No network access.
export const REPORT_JS = String.raw`(() => {
  const body = document.body
  const rows = Array.from(document.querySelectorAll('.row'))
  const tiles = Array.from(document.querySelectorAll('.tile'))
  const focusline = document.getElementById('focusline')
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const details = new Map(Array.from(document.querySelectorAll('.detail')).map(d => [d.dataset.id, d]))
  const q = document.getElementById('q')
  const mq = window.matchMedia('(max-width: 759px)')
  let filter = body.dataset.filter || 'all'
  let selected = null
  let listScroll = 0
  let lastShotBtn = null

  function parseHash() {
    const h = decodeURIComponent(location.hash.slice(1))
    const parts = h.split('/')
    return { id: parts[0], attempt: parts[1] ? Number(parts[1]) : null }
  }
  function visibleRows() { return rows.filter(r => !r.parentElement.hidden) }
  function applyFilter() {
    const term = q ? q.value.trim().toLowerCase() : ''
    document.querySelectorAll('.filter').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === filter)))
    let n = 0
    for (const r of rows) {
      const ok = (filter === 'all' || r.dataset.group === filter) && (!term || r.dataset.search.includes(term))
      r.parentElement.hidden = !ok
      if (ok) n++
    }
    const fe = document.getElementById('filtered-empty')
    if (fe) fe.hidden = n > 0
  }
  function showAttempt(d, idx) {
    const tabs = d.querySelectorAll('.tab')
    if (!d.querySelector('.attempt[data-attempt="' + idx + '"]')) return
    tabs.forEach(t => t.setAttribute('aria-selected', String(Number(t.dataset.tab) === idx)))
    d.querySelectorAll('.attempt').forEach(p => { p.hidden = Number(p.dataset.attempt) !== idx })
  }
  function select(id, opts) {
    opts = opts || {}
    const d = details.get(id)
    if (!d) return false
    details.forEach((el, k) => { el.hidden = k !== id })
    rows.forEach(r => r.setAttribute('aria-current', String(r.dataset.id === id)))
    tiles.forEach(t => t.setAttribute('aria-current', String(t.dataset.id === id)))
    selected = id
    if (opts.attempt) showAttempt(d, opts.attempt)
    if (opts.updateHash !== false) history.replaceState(null, '', '#' + id + (opts.attempt ? '/' + opts.attempt : ''))
    if (mq.matches && opts.open) {
      listScroll = window.scrollY
      body.classList.add('show-detail')
      window.scrollTo(0, 0)
      d.focus({ preventScroll: true })
    }
    return true
  }
  function back() {
    body.classList.remove('show-detail')
    window.scrollTo(0, listScroll)
    const row = rows.find(r => r.dataset.id === selected)
    if (row) row.focus({ preventScroll: true })
  }

  rows.forEach(r => {
    r.addEventListener('click', e => { e.preventDefault(); select(r.dataset.id, { open: true }) })
    r.addEventListener('keydown', e => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      const vis = visibleRows()
      const i = vis.indexOf(r) + (e.key === 'ArrowDown' ? 1 : -1)
      if (vis[i]) { vis[i].focus(); if (!mq.matches) select(vis[i].dataset.id) }
    })
  })
  document.querySelectorAll('.filter').forEach(b => b.addEventListener('click', () => { filter = b.dataset.filter; applyFilter() }))

  // control field: blocks select the same control as the list
  const defaultLine = focusline ? focusline.textContent : ''
  function describe(t) {
    if (!focusline) return
    focusline.textContent = ''
    const b = document.createElement('b')
    b.textContent = t.dataset.label
    focusline.append(b, ': ' + t.dataset.verdict.toLowerCase())
  }
  tiles.forEach(t => {
    t.addEventListener('mouseenter', () => describe(t))
    t.addEventListener('focus', () => describe(t))
    t.addEventListener('mouseleave', () => { if (focusline && document.activeElement !== t) focusline.textContent = defaultLine })
    t.addEventListener('blur', () => { if (focusline) focusline.textContent = defaultLine })
    t.addEventListener('click', () => {
      const row = rows.find(r => r.dataset.id === t.dataset.id)
      if (row && row.parentElement.hidden) { filter = 'all'; if (q) q.value = ''; applyFilter() }
      select(t.dataset.id, { open: true })
      if (!mq.matches) {
        const d = details.get(t.dataset.id)
        if (d) d.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'start' })
      }
    })
  })

  // theme: dark by default, remembered per browser
  const themeBtn = document.getElementById('theme-toggle')
  function paintTheme() {
    if (!themeBtn) return
    const light = document.documentElement.getAttribute('data-theme') === 'light'
    themeBtn.querySelector('span').textContent = light ? 'Dark theme' : 'Light theme'
  }
  if (themeBtn) themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light'
    document.documentElement.setAttribute('data-theme', next)
    try { localStorage.setItem('ghostaudit-report-theme', next) } catch (e) {}
    paintTheme()
  })
  paintTheme()
  if (q) q.addEventListener('input', applyFilter)
  const clear = document.getElementById('clear-filters')
  if (clear) clear.addEventListener('click', () => { filter = 'all'; if (q) q.value = ''; applyFilter(); if (q) q.focus() })
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', back))
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
    const d = t.closest('.detail')
    const idx = Number(t.dataset.tab)
    showAttempt(d, idx)
    history.replaceState(null, '', '#' + d.dataset.id + '/' + idx)
  }))
  document.querySelectorAll('[role=tablist]').forEach(list => list.addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const tabs = Array.from(list.querySelectorAll('.tab'))
    const i = tabs.indexOf(document.activeElement)
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    if (next) { next.focus(); next.click() }
  }))
  const lb = document.getElementById('lightbox')
  document.querySelectorAll('.shot-btn').forEach(b => b.addEventListener('click', () => {
    if (!lb || typeof lb.showModal !== 'function') { window.open(b.dataset.full); return }
    lastShotBtn = b
    lb.querySelector('img').src = b.dataset.full
    lb.querySelector('img').alt = b.getAttribute('aria-label').replace('Enlarge ', '')
    lb.showModal()
  }))
  if (lb) {
    lb.addEventListener('click', e => { if (e.target === lb) lb.close() })
    lb.addEventListener('close', () => { if (lastShotBtn) lastShotBtn.focus() })
  }
  document.querySelectorAll('.copy').forEach(b => b.addEventListener('click', () => {
    const text = b.dataset.copy
    const fallback = () => {
      const box = b.closest('.detail').querySelector('.copy-fallback')
      const ta = box.querySelector('textarea')
      ta.value = text
      box.hidden = false
      ta.focus()
      ta.select()
    }
    try {
      if (!navigator.clipboard || !window.isSecureContext) return fallback()
      navigator.clipboard.writeText(text).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy repro' }, 1600) }, fallback)
    } catch (e) { fallback() }
  }))
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && body.classList.contains('show-detail') && !(lb && lb.open)) back()
  })
  window.addEventListener('hashchange', () => {
    const h = parseHash()
    if (h.id && details.has(h.id)) select(h.id, { attempt: h.attempt, updateHash: false, open: true })
  })

  applyFilter()
  const h = parseHash()
  if (h.id && details.has(h.id)) {
    const row = rows.find(r => r.dataset.id === h.id)
    if (row && row.parentElement.hidden) { filter = 'all'; applyFilter() }
    select(h.id, { attempt: h.attempt, updateHash: false, open: mq.matches })
  } else if (body.dataset.initial) {
    select(body.dataset.initial, { updateHash: false })
  }
})()`
