// Functions evaluated inside the page. They must be self-contained (no imports,
// no closures over Node values) because Playwright serializes them.

/** esbuild (used by tsx) may wrap nested functions in __name(); serialized page functions need it defined. */
export const NAME_SHIM = 'globalThis.__name = globalThis.__name || function (f) { return f };'

export interface RawControl {
  tag: string
  role: 'button' | 'link'
  name: string
  testId: string | null
  disabled: boolean
  excluded: boolean
  href: string | null
  hrefOrigin: string | null
  type: string | null
  inForm: boolean
  hasDownloadAttr: boolean
}

/** Inventories visible buttons, anchors with href and role=button elements. */
export function inventoryControls(excludeSelectors: string[]): RawControl[] {
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
  const textOf = (el: Element): string => {
    const lb = el.getAttribute('aria-labelledby')
    if (lb) {
      const t = lb.split(/\s+/).map(id => norm(document.getElementById(id)?.textContent)).join(' ')
      if (norm(t)) return norm(t)
    }
    const al = el.getAttribute('aria-label')
    if (norm(al)) return norm(al)
    if (el instanceof HTMLInputElement) return norm(el.value || el.getAttribute('title'))
    const t = norm((el as HTMLElement).innerText ?? el.textContent)
    if (t) return t
    const img = el.querySelector('img[alt]')
    if (img) return norm(img.getAttribute('alt'))
    return norm(el.getAttribute('title'))
  }
  const visible = (el: Element) => {
    const h = el as HTMLElement
    if (typeof h.checkVisibility === 'function' && !h.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    const r = h.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }
  const nodes = Array.from(
    document.querySelectorAll('button, input[type=button], input[type=submit], input[type=reset], a[href], [role=button]'),
  )
  const out: RawControl[] = []
  for (const el of nodes) {
    if (!visible(el)) continue
    const tag = el.tagName.toLowerCase()
    const roleAttr = el.getAttribute('role')
    const role: 'button' | 'link' = roleAttr === 'button' || tag !== 'a' ? 'button' : 'link'
    const href = tag === 'a' ? el.getAttribute('href') : null
    let hrefOrigin: string | null = null
    if (href !== null) {
      try {
        hrefOrigin = new URL(href, location.href).origin
      } catch {
        hrefOrigin = 'invalid'
      }
    }
    const disabled =
      (el as HTMLButtonElement).disabled === true ||
      el.getAttribute('aria-disabled') === 'true' ||
      !!el.closest('fieldset[disabled]')
    let excluded = false
    for (const sel of excludeSelectors) {
      try {
        if (el.matches(sel) || el.closest(sel)) excluded = true
      } catch {
        /* invalid selector is reported by the runner */
      }
    }
    out.push({
      tag,
      role,
      name: textOf(el),
      testId: el.getAttribute('data-testid'),
      disabled,
      excluded,
      href,
      hrefOrigin,
      type: el.getAttribute('type'),
      inForm: !!el.closest('form'),
      hasDownloadAttr: el.hasAttribute('download'),
    })
  }
  return out
}

export interface SemanticSnapshot {
  url: string
  lines: string[]
  dialogs: number
  states: Record<string, string>
}

/** A normalized, privacy-preserving view of what a user can perceive. */
export function semanticSnapshot(): SemanticSnapshot {
  const TIME = /\b\d{1,2}:\d{2}(:\d{2})?(\s?[AP]M)?\b|\b\d{4}-\d{2}-\d{2}T[\d:.]+Z?\b|\b\d+\s+(seconds?|minutes?|hours?)\s+ago\b|\bjust now\b/gi
  const text = (document.body?.innerText ?? '').replace(TIME, '‹time›')
  const lines = text
    .split('\n')
    .map(l => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const dialogs = document.querySelectorAll('[role=dialog]:not([hidden]), [role=alertdialog], dialog[open], [aria-modal=true]').length
  const states: Record<string, string> = {}
  const keyOf = (el: Element, i: number) =>
    el.getAttribute('data-testid') || el.id || `${el.tagName.toLowerCase()}#${i}`
  document
    .querySelectorAll('[aria-expanded], [aria-checked], [aria-selected], [aria-pressed], details, input, select, textarea, button')
    .forEach((el, i) => {
      const k = keyOf(el, i)
      const parts: string[] = []
      for (const a of ['aria-expanded', 'aria-checked', 'aria-selected', 'aria-pressed']) {
        const v = el.getAttribute(a)
        if (v !== null) parts.push(`${a}=${v}`)
      }
      if (el instanceof HTMLDetailsElement) parts.push(`open=${el.open}`)
      if (el instanceof HTMLButtonElement) parts.push(`disabled=${el.disabled}`)
      if (el instanceof HTMLInputElement) {
        if (el.type === 'checkbox' || el.type === 'radio') parts.push(`checked=${el.checked}`)
        else if (el.type !== 'password' && el.type !== 'hidden') parts.push(`value#${el.value.length}:${hashish(el.value)}`)
      }
      if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) parts.push(`value#${hashish(el.value)}`)
      if (parts.length) states[k] = parts.join(' ')
    })
  return { url: location.pathname + location.hash, lines, dialogs, states }
  function hashish(s: string): string {
    let h = 0
    for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
    return (h >>> 0).toString(36)
  }
}

/** Number of busy indicators currently present. */
export function busyCount(): number {
  return document.querySelectorAll('[aria-busy=true], [role=progressbar], progress:not([value])').length
}

/** Visible state of the element matched by selector, for persistence checks. Null when absent or ambiguous. */
export function uiState(selector: string): string | null {
  let els: Element[]
  try {
    els = Array.from(document.querySelectorAll(selector))
  } catch {
    return null
  }
  if (els.length !== 1) return null
  const el = els[0]
  for (const a of ['aria-pressed', 'aria-checked', 'aria-selected', 'aria-expanded']) {
    const v = el.getAttribute(a)
    if (v !== null) return v
  }
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return String(el.checked)
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return el.value
  return ((el as HTMLElement).innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Init script: installs a MutationObserver before any page script runs and
 * reports meaningful changes (text, structure, state attributes) to Node through
 * an exposed binding. Class/style changes (hover, ripple, animation) are ignored.
 */
export const OBSERVER_INIT = `(() => {
  if (window.__ghostObserver) return;
  const TIME = /\\b\\d{1,2}:\\d{2}(:\\d{2})?(\\s?[AP]M)?\\b|\\b\\d+\\s+(seconds?|minutes?|hours?)\\s+ago\\b|\\bjust now\\b/gi;
  const STATE_ATTRS = ['aria-expanded','aria-checked','aria-selected','aria-pressed','aria-hidden','open','hidden','disabled','value','checked','role'];
  const clip = s => { s = (s || '').replace(TIME, '‹time›').replace(/\\s+/g, ' ').trim(); return s.length > 80 ? s.slice(0, 79) + '…' : s; };
  const report = items => { try { if (items.length && window.__ghostMutations) window.__ghostMutations(items); } catch (e) {} };
  const BUSY = '[aria-busy=true], [role=progressbar], progress:not([value])';
  const LIVE = '[role=status], [role=alert], [aria-live]:not([aria-live=off]), output';
  let lastBusy = -1;
  const liveText = n => { const el = n.nodeType === 1 ? n : n.parentElement; if (!el || !el.closest) return null; const host = el.closest(LIVE); if (!host) return null; return clip(n.nodeType === 3 ? n.textContent : (n.innerText ?? n.textContent)); };
  const mo = new MutationObserver(records => {
    if (!window.__ghostArmed) return;
    const items = [];
    for (const r of records) {
      if (r.type === 'childList') {
        for (const n of r.addedNodes) { const lt = liveText(n); if (lt) items.push({ kind: 'notice', text: lt }); const t = clip(n.nodeType === 3 ? n.textContent : (n.innerText ?? n.textContent)); if (t) items.push({ kind: 'added', text: t }); else if (n.nodeType === 1 && /^(DIALOG|IMG|svg|CANVAS|IFRAME|INPUT|SELECT)$/i.test(n.nodeName)) items.push({ kind: 'added', text: '<' + n.nodeName.toLowerCase() + '>' }); }
        for (const n of r.removedNodes) { const t = clip(n.nodeType === 3 ? n.textContent : n.textContent); if (t) items.push({ kind: 'removed', text: t }); }
      } else if (r.type === 'characterData') {
        const t = clip(r.target.textContent); const o = clip(r.oldValue);
        if (t !== o) { items.push({ kind: 'text', text: t }); const lt = liveText(r.target); if (lt) items.push({ kind: 'notice', text: lt }); }
      } else if (r.type === 'attributes') {
        const el = r.target; const v = el.getAttribute(r.attributeName);
        if (v !== r.oldValue) items.push({ kind: 'attr', text: (el.getAttribute('data-testid') || el.tagName.toLowerCase()) + ' ' + r.attributeName + '=' + (r.attributeName === 'value' ? '‹value›' : clip(String(v))) });
      }
    }
    const busy = document.querySelectorAll(BUSY).length;
    if (busy !== lastBusy) { lastBusy = busy; items.push({ kind: 'busy', text: String(busy) }); }
    report(items);
  });
  // Clipboard writes are reported as events; their content is never read.
  try {
    const cb = navigator.clipboard;
    const ping = () => { try { if (window.__ghostArmed && window.__ghostClipboard) window.__ghostClipboard(); } catch (e) {} };
    if (cb) { for (const m of ['writeText', 'write']) { const orig = cb[m] && cb[m].bind(cb); if (orig) cb[m] = function () { ping(); return orig.apply(null, arguments); }; } }
    const ex = document.execCommand && document.execCommand.bind(document);
    if (ex) document.execCommand = function (cmd) { if (String(cmd).toLowerCase() === 'copy' || String(cmd).toLowerCase() === 'cut') ping(); return ex.apply(null, arguments); };
  } catch (e) {}
  mo.observe(document, { subtree: true, childList: true, characterData: true, characterDataOldValue: true, attributes: true, attributeOldValue: true, attributeFilter: STATE_ATTRS });
  window.__ghostObserver = true;
})();`
