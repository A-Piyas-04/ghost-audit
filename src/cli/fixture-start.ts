// npm run fixture:start -- [--variant broken|fixed] [--port 3417]
// Starts the demo fixture for a standalone `npm run scan`. Writes the per-run
// nonce and store directory to .ghost/fixture.env, then waits for Ctrl+C.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { InfraError } from '../config.ts'
import { createDisposableStore, prepareBuild, removeDisposableStore, REPO_ROOT, startFixtureServer } from '../fixture/harness.ts'
import { parseArgs } from './args.ts'

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const variant = args.get('variant') ?? 'broken'
  if (variant !== 'broken' && variant !== 'fixed') throw new InfraError('--variant must be broken or fixed')
  const port = Number(args.get('port') ?? 3417)
  const build = prepareBuild({ variant, repair: variant === 'fixed', log: m => console.log(m) })
  const storeDir = createDisposableStore()
  const server = await startFixtureServer({ build, port, storeDir, log: m => console.log(m) })
  const envFile = path.join(REPO_ROOT, '.ghost', 'fixture.env')
  mkdirSync(path.dirname(envFile), { recursive: true })
  writeFileSync(envFile, `GHOST_AUDIT_NONCE=${server.nonce}\nGHOST_FIXTURE_DIR=${storeDir}\n`)
  const rel = path.relative(REPO_ROOT, build.dir).split(path.sep).join('/')
  const originFlag = port === 3417 ? '' : ` --origin ${server.origin}`
  console.log(`\nFixture running at ${server.origin} (variant ${variant}).`)
  console.log('In another terminal:')
  console.log(`  npm run scan -- --config ghost.config.json --env-file .ghost/fixture.env --source-root ${rel}${originFlag}`)
  console.log('Press Ctrl+C to stop; the server and the disposable store are removed.\n')
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    await server.stop()
    removeDisposableStore(storeDir)
    rmSync(envFile, { force: true })
    console.log('[fixture] stopped')
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  server.child.once('exit', () => void stop())
}

main().catch(err => {
  console.error(`[fixture] ${(err as Error).message}`)
  process.exit(2)
})
