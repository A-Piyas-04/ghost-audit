// npm run render -- artifacts/<run-id> [...]
// Re-renders the derived index.html of current-schema runs from their report.json.
// report.json is never rewritten; v1 runs are not touched in place: use
// `ghostaudit report --from <run> --out <dir>` to view them with the current renderer.
import path from 'node:path'
import { REPORT_SCHEMA } from '../model.ts'
import { loadReport } from '../report/load.ts'
import { renderReport } from '../report/render.ts'
import { atomicWrite } from '../report/write.ts'

const dirs = process.argv.slice(2)
if (!dirs.length) {
  console.error('usage: npm run render -- <run-dir> [<run-dir> ...]')
  process.exit(2)
}
let code = 0
for (const dir of dirs) {
  try {
    const report = loadReport(dir)
    if (report.run.migratedFrom) {
      console.error(`${dir}: ${report.run.migratedFrom} run left unchanged; use: ghostaudit report --from ${dir} --out ${path.join(dir, 'export')}`)
      code = 2
      continue
    }
    if (report.schema !== REPORT_SCHEMA) throw new Error(`unsupported schema ${report.schema}`)
    atomicWrite(path.join(dir, 'index.html'), renderReport(report))
    console.log(`rendered ${path.join(dir, 'index.html')}`)
  } catch (e) {
    console.error(`${dir}: ${(e as Error).message}`)
    code = 2
  }
}
process.exit(code)
