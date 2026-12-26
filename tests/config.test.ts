import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { parseArgs } from '../src/cli/args.ts'
import { detectProject, main, resolveConfig } from '../src/cli/main.ts'
import { parseConfig } from '../src/config.ts'
import { CapabilityError } from '../src/errors.ts'
import { expectationsFor, parseExpectations, routeMatches } from '../src/expectations.ts'
import { controlKey, routeTemplate } from '../src/fingerprint.ts'
import { DEEP_REQUIRED, getPath, requireCapabilities, type StorageAdapter } from '../src/scanner/adapters/types.ts'

const runtime = { origin: 'http://127.0.0.1:3000', routes: ['/'], readySelector: 'body', mode: 'disposable-fixture', sourceRoot: '.' }
const fixture = { adapter: 'fixture-json', fixtureJson: { seedFile: 'seed.json', storeDirEnv: 'X', identityKey: 'fixture', volatileKeys: [] } }

test('scan mode: legacy fixture configs default to deep, new configs to static, CLI overrides config', () => {
  assert.equal(parseConfig({ ...runtime, ...fixture }, '.').scanMode, 'deep')
  assert.equal(parseConfig({ ...runtime, ...fixture }, '.').scanModeSource, 'legacy-default')
  assert.equal(parseConfig({ sourceRoot: '.' }, '.').scanMode, 'static')
  assert.equal(parseConfig({ ...runtime, ...fixture, scanMode: 'deep' }, '.', { scanMode: 'static' }).scanMode, 'static')
  assert.equal(parseConfig({ ...runtime, ...fixture }, '.', { scanMode: 'static' }).scanModeSource, 'cli')
})

test('config validation: unknown keys, browser without allow-list, browser with adapter, deep without adapter', () => {
  assert.throws(() => parseConfig({ sourceRoot: '.', scanmode: 'static' }, '.'), /unknown config key "scanmode"/)
  assert.throws(() => parseConfig({ ...runtime, scanMode: 'browser' }, '.'), /interactions\.allow/)
  assert.throws(() => parseConfig({ ...runtime, ...fixture, scanMode: 'browser', interactions: { allow: ['*'] } }, '.'), /adapter/)
  assert.throws(() => parseConfig({ ...runtime, scanMode: 'deep' }, '.'), /adapter/)
  assert.throws(() => parseConfig({ scanMode: 'browser', interactions: { allow: ['*'] }, origin: 'http://127.0.0.1:1', routes: ['/'], readySelector: 'body' }, '.'), /mode/)
  assert.throws(() => parseConfig({ sourceRoot: '.', policy: { failOn: 'always' } }, '.'), /failOn/)
  assert.throws(() => parseConfig({ sourceRoot: '.', expectations: [{ id: 'a', control: {}, nope: 1 }] }, '.'), /expectations/)
  const b = parseConfig({ ...runtime, scanMode: 'browser', interactions: { allow: ['[data-safe]'] } }, '.')
  assert.equal(b.adapter, 'none')
  assert.equal(b.explore.depth, 2)
})

test('deep mode never downgrades: a missing capability is an explicit error', () => {
  const fake = { name: 'half', capabilities: { identity: true, reset: true, snapshot: true, diff: true, cleanup: false, resetVerification: false } } as StorageAdapter
  assert.throws(() => requireCapabilities(fake, DEEP_REQUIRED, 'deep mode'), (e: Error) => e instanceof CapabilityError && /resetVerification/.test(e.message))
})

test('expectations: selectors, route patterns and request patterns', () => {
  const list = parseExpectations([
    { id: 'a', route: '/tasks/*', control: { testId: 'save' } },
    { id: 'b', control: { role: 'button', name: 'Sync now' } },
  ])
  assert.ok(routeMatches('/tasks/*', '/tasks/12'))
  assert.ok(!routeMatches('/tasks/*', '/help'))
  assert.deepEqual(expectationsFor(list, '/tasks/1', { testId: 'save', role: 'button', name: 'Save' }).map(e => e.id), ['a'])
  assert.deepEqual(expectationsFor(list, '/x', { role: 'button', name: 'Sync now' }).map(e => e.id), ['b'])
})

test('fingerprint identity: route templates and control key durability', () => {
  assert.equal(routeTemplate('/tasks/123/edit'), '/tasks/:id/edit')
  assert.equal(routeTemplate('/t/550e8400-e29b-41d4-a716-446655440000'), '/t/:id')
  assert.equal(controlKey({ testId: 'x', role: 'button', name: 'Go' }).durability, 'testid')
  assert.equal(controlKey({ role: 'button', name: ' Go  Now ', sourceFile: 'a.tsx' }).key, 'src:a.tsx|button|go now')
})

test('snapshot paths address arrays by id', () => {
  const snap = { tasks: [{ id: 't1', done: false }, { id: 't2', done: true }], prefs: { density: 'compact' } }
  assert.deepEqual(getPath(snap, 'tasks[t2].done'), { found: true, value: true })
  assert.deepEqual(getPath(snap, 'prefs.density'), { found: true, value: 'compact' })
  assert.equal(getPath(snap, 'tasks[t9].done').found, false)
})

test('CLI args: boolean flags never swallow positionals', () => {
  const a = parseArgs(['--json', 'a', '--format', 'md', 'b'])
  assert.equal(a.get('format'), 'md')
  assert.equal(a.has('json'), true)
  assert.equal(a.get('json'), undefined)
})

test('CLI: static scan resolves without a config; runtime mode without config is an input error', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ga-cli-'))
  try {
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'my-app', dependencies: { next: '16' } }))
    assert.equal(resolveConfig(parseArgs(['--source-root', dir]), dir).scanMode, 'static')
    assert.throws(() => resolveConfig(parseArgs(['--mode', 'browser']), dir), /needs a config file/)
    assert.deepEqual(detectProject(dir), { name: 'my-app', framework: 'next', sourceRoot: '.' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI: version and unknown command exit codes', async () => {
  const write = process.stdout.write.bind(process.stdout)
  const ew = process.stderr.write.bind(process.stderr)
  process.stdout.write = (() => true) as typeof process.stdout.write
  process.stderr.write = (() => true) as typeof process.stderr.write
  try {
    assert.equal(await main(['--version']), 0)
    assert.equal(await main(['help']), 0)
    assert.equal(await main(['bogus']), 2)
  } finally {
    process.stdout.write = write
    process.stderr.write = ew
  }
})
