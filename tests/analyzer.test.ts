import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { analyzeSource, type SourceIndex } from '../src/analyzer/source.ts'
import { matchSource } from '../src/correlate.ts'

function project(files: Record<string, string>): { index: SourceIndex; cleanup: () => void } {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ga-ast-'))
  for (const [rel, content] of Object.entries(files)) {
    const f = path.join(root, rel)
    mkdirSync(path.dirname(f), { recursive: true })
    writeFileSync(f, content)
  }
  return { index: analyzeSource(root), cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

const byId = (ix: SourceIndex, id: string) => {
  const c = ix.controls.find(c => c.testId === id)
  assert.ok(c, `control ${id} not indexed`)
  return c
}

test('resolves imported aliases, re-exports and useCallback to a fetch sink', () => {
  const { index, cleanup } = project({
    'lib/inner.ts': `export function doSave() { return fetch('/api/save', { method: 'POST' }) }`,
    'lib/index.ts': `export { doSave } from './inner'`,
    'components/A.tsx': `import { useCallback } from 'react'
import { doSave as persist } from '../lib/index'
export function A() {
  const cb = useCallback(() => { persist() }, [])
  return <div>
    <button type="button" data-testid="alias" onClick={persist}>Save</button>
    <button type="button" data-testid="callback" onClick={cb}>Save again</button>
  </div>
}`,
  })
  try {
    const a = byId(index, 'alias')
    assert.equal(a.kind, 'REACHES_SINK')
    const sink = a.chain.find(s => s.kind === 'sink')
    assert.equal(sink?.file, 'lib/inner.ts')
    assert.equal(sink?.line, 1)
    assert.equal(byId(index, 'callback').kind, 'REACHES_SINK')
  } finally {
    cleanup()
  }
})

test('mutual recursion terminates with cycle protection; depth limit leaves UNRESOLVED', () => {
  const { index, cleanup } = project({
    'components/R.tsx': `
function ping(n: number) { if (n > 0) pong(n - 1) }
function pong(n: number) { ping(n) }
function d1() { d2() }
function d2() { d3() }
function d3() { d4() }
function d4() { fetch('/deep') }
function loopThenFetch() { ping(3); fetch('/x') }
export function R() {
  return <div>
    <button type="button" data-testid="cycle" onClick={() => ping(2)}>Cycle</button>
    <button type="button" data-testid="deep" onClick={d1}>Deep</button>
    <button type="button" data-testid="cycle-sink" onClick={loopThenFetch}>Both</button>
  </div>
}`,
  })
  try {
    const cyc = byId(index, 'cycle')
    assert.notEqual(cyc.kind, 'REACHES_SINK')
    assert.ok(cyc.chain.some(s => s.kind === 'stop' && /cycle|depth/.test(s.note ?? '')))
    const deep = byId(index, 'deep')
    assert.equal(deep.kind, 'UNRESOLVED')
    assert.match(deep.kindReason, /depth limit/)
    assert.equal(byId(index, 'cycle-sink').kind, 'REACHES_SINK')
  } finally {
    cleanup()
  }
})

test('native defaults, spread and delegation are never NO_HANDLER', () => {
  const { index, cleanup } = project({
    'components/N.tsx': `import Link from 'next/link'
export function N(props: any) {
  return <div>
    <a href="/docs" data-testid="anchor">Docs</a>
    <Link href="/help" data-testid="link">Help</Link>
    <form action="/x"><button data-testid="submit">Go</button></form>
    <label><button type="button" data-testid="in-label">Pick</button></label>
    <button type="button" data-testid="spread" {...props}>Spread</button>
    <div onClick={() => props.go()}><button type="button" data-testid="delegated">Inner</button></div>
    <button type="button" data-testid="plain">Plain</button>
  </div>
}`,
  })
  try {
    assert.equal(byId(index, 'anchor').kind, 'REACHES_SINK')
    assert.equal(byId(index, 'link').kind, 'REACHES_SINK')
    assert.equal(byId(index, 'submit').kind, 'REACHES_SINK')
    assert.equal(byId(index, 'in-label').kind, 'UNRESOLVED')
    assert.equal(byId(index, 'spread').kind, 'UNRESOLVED')
    assert.equal(byId(index, 'delegated').kind, 'UNRESOLVED')
    assert.equal(byId(index, 'plain').kind, 'NO_HANDLER')
  } finally {
    cleanup()
  }
})

test('EMPTY, LOCAL_ONLY, prop callbacks, router, location and guards', () => {
  const { index, cleanup } = project({
    'actions.ts': `'use server'\nexport async function saveAction() { return 1 }`,
    'components/K.tsx': `'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { saveAction } from '../actions'
const flags = { on: false }
export function K({ onPick }: { onPick: () => void }) {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  function guarded() {
    if (!flags.on) return
    fetch('/api/run')
  }
  return <div>
    <button type="button" data-testid="empty" onClick={() => {}}>A</button>
    <button type="button" data-testid="log" onClick={e => { e.preventDefault(); console.log('x') }}>B</button>
    <button type="button" data-testid="setter" onClick={() => setOpen(o => !o)}>C</button>
    <button type="button" data-testid="prop" onClick={onPick}>D</button>
    <button type="button" data-testid="router" onClick={() => router.push('/next')}>E</button>
    <button type="button" data-testid="location" onClick={() => { window.location.href = '/x' }}>F</button>
    <button type="button" data-testid="action" onClick={() => saveAction()}>G</button>
    <button type="button" data-testid="guard" onClick={guarded}>H</button>
    <button type="button" data-testid="dynamic" onClick={open ? guarded : onPick}>I</button>
  </div>
}`,
  })
  try {
    assert.equal(byId(index, 'empty').kind, 'EMPTY')
    assert.equal(byId(index, 'log').kind, 'EMPTY')
    assert.equal(byId(index, 'setter').kind, 'LOCAL_ONLY')
    assert.equal(byId(index, 'prop').kind, 'UNRESOLVED')
    assert.equal(byId(index, 'router').kind, 'REACHES_SINK')
    assert.equal(byId(index, 'location').kind, 'REACHES_SINK')
    assert.equal(byId(index, 'action').kind, 'REACHES_SINK')
    const g = byId(index, 'guard')
    assert.equal(g.kind, 'REACHES_SINK')
    assert.equal(g.guarded, true)
    const kinds = g.chain.map(s => s.kind)
    assert.ok(kinds.indexOf('guard') < kinds.indexOf('sink'), 'guard is shown before the sink')
    assert.equal(byId(index, 'dynamic').kind, 'UNRESOLVED')
  } finally {
    cleanup()
  }
})

test('source matching: unique test ID, unique role/name, ambiguity and route scope', () => {
  const { index, cleanup } = project({
    'app/tasks/page.tsx': `import { T } from '../../components/T'\nexport default function P() { return <T /> }`,
    'app/other/page.tsx': `export default function O() { return <button type="button">Archive</button> }`,
    'components/T.tsx': `export function T() {
  return <div>
    <button type="button" data-testid="dup">One</button>
    <button type="button" data-testid="dup">Two</button>
    <button type="button">Archive</button>
    <button type="button" aria-label="Close panel">x</button>
    <button type="button">{'Static'}</button>
  </div>
}`,
    'components/T.test.tsx': `export const X = () => <button data-testid="from-test">Nope</button>`,
  })
  try {
    assert.ok(!index.controls.some(c => c.testId === 'from-test'), 'tests are excluded')
    const dup = matchSource({ route: '/tasks', role: 'button', name: 'One', testId: 'dup' }, index)
    assert.equal(dup.match.status, 'UNRESOLVED')
    assert.equal(dup.match.candidates, 2)
    // "Archive" exists on two routes but only once in the /tasks scope
    const arch = matchSource({ route: '/tasks', role: 'button', name: 'Archive', testId: null }, index)
    assert.equal(arch.match.status, 'MATCHED')
    assert.equal(arch.match.file, 'components/T.tsx')
    const aria = matchSource({ route: '/tasks', role: 'button', name: 'Close panel', testId: null }, index)
    assert.equal(aria.match.method, 'role-name')
    assert.equal(matchSource({ route: '/tasks', role: 'button', name: 'Static', testId: null }, index).match.status, 'MATCHED')
    const none = matchSource({ route: '/tasks', role: 'button', name: 'Unknown', testId: 'nope' }, index)
    assert.equal(none.match.method, 'none')
  } finally {
    cleanup()
  }
})
