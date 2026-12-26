// npm run scan -- --config ghost.config.json [--fail-on findings] [--env-file .ghost/fixture.env]
//                 [--source-root dir] [--origin http://127.0.0.1:port] [--reverse-order] [--out dir]
// Scans an already running, explicitly opted-in local fixture.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { InfraError, loadConfig } from '../config.ts'
import { headlineCount } from '../model.ts'
import { scan } from '../scanner/run.ts'
import { exitCodeFor, parseArgs } from './args.ts'

function readEnvFile(file: string): Record<string, string> {
  if (!existsSync(file)) throw new InfraError(`env file not found: ${file}`)
  const out: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return out
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2))
  const failOn = args.get('fail-on')
  if (failOn !== undefined && failOn !== 'findings') throw new InfraError('--fail-on accepts only "findings"')
  const configFile = path.resolve(args.get('config') ?? 'ghost.config.json')
  const overrides: Record<string, unknown> = {}
  if (args.get('source-root')) overrides.sourceRoot = path.resolve(args.get('source-root')!)
  if (args.get('out')) overrides.outDir = path.resolve(args.get('out')!)
  if (args.get('origin')) overrides.origin = args.get('origin')
  const config = loadConfig(configFile, overrides)
  const env = { ...process.env, ...(args.get('env-file') ? readEnvFile(path.resolve(args.get('env-file')!)) : {}) }
  const outcome = await scan({ config, env, reverse: args.has('reverse-order'), log: m => console.log(m) })
  const r = outcome.report
  console.log(`[scan] ${r.run.status}: tested ${r.coverage.tested}/${r.coverage.discovered}, attempts ${r.coverage.attempts}, findings ${headlineCount(r)}, review ${r.counts.REVIEW}, inconclusive ${r.counts.INCONCLUSIVE}`)
  console.log(`[scan] report: ${outcome.htmlPath}`)
  console.log(`[scan] json:   ${outcome.jsonPath}`)
  return exitCodeFor(r.run.status, headlineCount(r), failOn)
}

main().then(
  code => process.exit(code),
  err => {
    console.error(`[scan] ${err instanceof InfraError ? 'infrastructure error' : 'error'}: ${(err as Error).message}`)
    process.exit(2)
  },
)
