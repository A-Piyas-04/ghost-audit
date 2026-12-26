// npm run audit:taskpad -- --mode browser|deep [--fail-on findings]
// Starts the Taskpad example on loopback, scans it and stops it.
import { evaluatePolicy } from '../compare.ts'
import { InfraError } from '../errors.ts'
import { renderMarkdown } from '../export/markdown.ts'
import { runTaskpadAudit } from '../fixture/taskpad.ts'
import { parseArgs } from './args.ts'
import { writeExtras } from './main.ts'

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2))
  const mode = args.get('mode') ?? 'deep'
  if (mode !== 'browser' && mode !== 'deep') throw new InfraError('--mode must be browser or deep')
  const out = await runTaskpadAudit({ mode, log: m => process.stderr.write(m + '\n') })
  const r = out.report
  writeExtras(out.dir, r, ['md', 'sarif'], null)
  process.stdout.write(renderMarkdown(r) + '\n')
  console.log(`report: ${out.htmlPath}`)
  const failOn = args.get('fail-on') === 'findings' ? 'findings' : 'none'
  return evaluatePolicy(r, { failOn, minSeverity: 'info', minConfidence: 'low' }).exitCode
}

main().then(
  c => process.exit(c),
  e => {
    console.error(`[taskpad] error: ${(e as Error).message}`)
    process.exit(2)
  },
)
