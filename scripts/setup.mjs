// Installs the Playwright Chromium build pinned by the lockfile.
// On Linux CI pass --with-deps to also install system libraries.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const cli = require.resolve('playwright/package.json').replace(/package\.json$/, 'cli.js')
const args = [cli, 'install', 'chromium']
if (process.argv.includes('--with-deps')) args.push('--with-deps')
console.log('[setup] node', process.version)
const r = spawnSync(process.execPath, args, { stdio: 'inherit' })
if (r.status !== 0) {
  console.error('[setup] Chromium installation failed. See README troubleshooting.')
  process.exit(2)
}
console.log('[setup] Chromium ready')
