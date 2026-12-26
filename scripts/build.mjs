// Builds the publishable CLI bundle (dist/ghostaudit.mjs) and, when present,
// the dashboard UI (dist/dashboard-ui). Runtime dependencies stay external.
import { build } from 'esbuild'
import { chmodSync, existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const skipUi = process.argv.includes('--no-ui')

rmSync(path.join(root, 'dist'), { recursive: true, force: true })
await build({
  entryPoints: [path.join(root, 'src', 'cli', 'bin.ts')],
  outfile: path.join(root, 'dist', 'ghostaudit.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  external: ['playwright', 'playwright-core', 'ts-morph', 'pg', 'node:*'],
  // The CLI's source keeps its shebang; esbuild preserves it as the first line.
  banner: { js: "import { createRequire as __gaCreateRequire } from 'node:module'; const require = __gaCreateRequire(import.meta.url);" },
  define: { 'process.env.GHOSTAUDIT_BUNDLED': '"1"' },
  logLevel: 'warning',
})
chmodSync(path.join(root, 'dist', 'ghostaudit.mjs'), 0o755)
console.log(`built dist/ghostaudit.mjs (${pkg.name} ${pkg.version})`)

if (!skipUi && existsSync(path.join(root, 'dashboard-ui', 'vite.config.ts'))) {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
  const r = spawnSync(npx, ['vite', 'build', '--config', path.join('dashboard-ui', 'vite.config.ts')], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) {
    console.error('dashboard UI build failed')
    process.exit(1)
  }
  console.log('built dist/dashboard-ui')
}
