import test from 'node:test'
import assert from 'node:assert/strict'
import type { SensorStatus, TimelineEvent } from '../src/model.ts'
import { summarizeAttempt, type Observation } from '../src/scanner/summarize.ts'
import { classifyRequest, diffSnapshots, displayUrl, sanitizeText } from '../src/scanner/probe.ts'
import { verdict } from '../src/verdict.mjs'

const allSensors: SensorStatus = { network: true, console: true, pageErrors: true, dialogs: true, downloads: true, popups: true, dom: true, storage: true, screenshots: true }
const quietDiff = { textAdded: [], textRemoved: [], dialogsBefore: 0, dialogsAfter: 0, stateChanges: [], transient: [] }
const base = (over: Partial<Observation> = {}): Observation => ({
  clickOk: true,
  pageLost: false,
  capped: false,
  sensors: allSensors,
  events: [],
  pendingRequests: 0,
  urlBefore: 'http://127.0.0.1:1/x',
  urlAfter: 'http://127.0.0.1:1/x',
  diff: quietDiff,
  fieldDeltas: [],
  storageDriftBeforeClick: false,
  ...over,
})
const ev = (t: number, type: string, category: TimelineEvent['category'], phase: TimelineEvent['phase'] = 'window'): TimelineEvent => ({ t, phase, type, category, detail: '' })

test('quiet attempt has effect=false and is complete', () => {
  const f = summarizeAttempt(base())
  assert.deepEqual([f.complete, f.effect, f.error, f.ambiguous], [true, false, false, false])
})

test('failed click and lost page are incomplete', () => {
  assert.equal(summarizeAttempt(base({ clickOk: false, clickError: 'timeout' })).complete, false)
  assert.equal(summarizeAttempt(base({ pageLost: true })).complete, false)
  assert.equal(summarizeAttempt(base({ capped: true })).complete, false)
  assert.equal(verdict('NO_HANDLER', [summarizeAttempt(base({ clickOk: false }))]), 'INCONCLUSIVE')
})

test('missing required sensor makes the attempt incomplete; screenshots are optional', () => {
  const f = summarizeAttempt(base({ sensors: { ...allSensors, dom: false } }))
  assert.equal(f.complete, false)
  assert.match(f.failures.join(), /dom/)
  assert.equal(summarizeAttempt(base({ sensors: { ...allSensors, screenshots: false } })).complete, true)
})

test('noisy baseline downgrades to ambiguous (REVIEW) even with an effect', () => {
  const f = summarizeAttempt(base({ events: [ev(-200, 'dom change', 'effect', 'baseline'), ev(40, 'dom change', 'effect')], diff: { ...quietDiff, textAdded: ['x'] } }))
  assert.equal(f.ambiguous, true)
  assert.equal(f.effect, true)
  assert.equal(verdict('LOCAL_ONLY', [f]), 'REVIEW')
})

test('baseline framework noise alone does not make the baseline noisy', () => {
  const f = summarizeAttempt(base({ events: [ev(-100, 'request', 'noise', 'baseline')] }))
  assert.equal(f.ambiguous, false)
})

test('delayed visible change inside the window is an effect; a late one is not counted', () => {
  const inWindow = summarizeAttempt(base({ events: [ev(700, 'dom change', 'effect')], diff: { ...quietDiff, textAdded: ['3 checks passed'] } }))
  assert.equal(inWindow.effect, true)
  const late = summarizeAttempt(base({ events: [ev(4000, 'dom change', 'effect', 'late')] }))
  assert.equal(late.effect, false)
})

test('console-only handler produces no effect', () => {
  // console.log is not captured; nothing else happened
  assert.equal(summarizeAttempt(base()).effect, false)
})

test('successful HTTP with no persistence is activity only and never business success', () => {
  const f = summarizeAttempt(base({ events: [ev(30, 'http', 'activity')] }))
  assert.equal(f.effect, null)
  assert.equal(verdict('REACHES_SINK', [f]), 'REVIEW')
})

test('state-only toggle is an effect', () => {
  const f = summarizeAttempt(base({ diff: { ...quietDiff, stateChanges: ['lab-toggle: aria-pressed=false → aria-pressed=true'] } }))
  assert.equal(f.effect, true)
})

test('a failed request sets error even when the UI shows success', () => {
  const f = summarizeAttempt(base({ events: [ev(50, 'http error', 'error'), ev(52, 'dom change', 'effect')], diff: { ...quietDiff, textAdded: ['Saved'] } }))
  assert.equal(f.error, true)
  assert.equal(verdict('REACHES_SINK', [f]), 'ERROR_OBSERVED')
})

test('pending requests, blocked externals and storage drift are ambiguous', () => {
  assert.equal(summarizeAttempt(base({ pendingRequests: 1 })).ambiguous, true)
  assert.equal(summarizeAttempt(base({ events: [ev(20, 'blocked request', 'blocked')] })).ambiguous, true)
  assert.equal(summarizeAttempt(base({ storageDriftBeforeClick: true })).ambiguous, true)
})

test('persisted field deltas count as an effect', () => {
  assert.equal(summarizeAttempt(base({ fieldDeltas: [{ path: 'tasks[T-1].status', change: 'changed' }] })).effect, true)
})

test('request classification separates prefetch, static assets, telemetry and foreign origins', () => {
  const o = 'http://127.0.0.1:3417'
  assert.equal(classifyRequest(`${o}/_next/static/chunks/a.js`, {}, o, []).category, 'noise')
  assert.equal(classifyRequest(`${o}/help?_rsc=1`, { 'next-router-prefetch': '1', rsc: '1' }, o, []).category, 'noise')
  assert.equal(classifyRequest(`${o}/help?_rsc=1`, { rsc: '1' }, o, []).category, 'activity')
  assert.equal(classifyRequest(`${o}/metrics/collect`, {}, o, ['/metrics']).category, 'noise')
  assert.equal(classifyRequest('https://example.com/x', {}, o, []).category, 'blocked')
  assert.equal(classifyRequest(`${o}/api/save`, {}, o, []).category, 'activity')
})

test('sanitizers drop query strings, fragments and token-like values', () => {
  assert.equal(displayUrl('http://127.0.0.1:1/a/b?token=abc#frag'), '/a/b?…#…')
  const s = sanitizeText('failed https://x.test/p?secret=1 bearer abc.def ' + 'A'.repeat(40))
  assert.ok(!s.includes('secret=1'))
  assert.ok(!s.includes('abc.def'))
  assert.ok(!s.includes('A'.repeat(40)))
})

test('snapshot diff ignores unchanged lines and reports transient text', () => {
  const before = { url: '/x', lines: ['A', 'B'], dialogs: 0, states: { k: 'aria-pressed=false' } }
  const after = { url: '/x', lines: ['A', 'B', 'C'], dialogs: 1, states: { k: 'aria-pressed=true' } }
  const d = diffSnapshots(before, after, ['Saved!'])!
  assert.deepEqual(d.textAdded, ['C'])
  assert.deepEqual(d.transient, ['Saved!'])
  assert.equal(d.stateChanges.length, 1)
  assert.equal(diffSnapshots(null, after, []), null)
})
