// npm run render -- artifacts/<run-id>
// Re-renders index.html from an existing report.json (the renderer only needs the model).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { REPORT_SCHEMA, type ReportModel } from '../model.ts'
import { renderReport } from '../report/render.ts'
import { atomicWrite } from '../report/write.ts'

const dirs = process.argv.slice(2)
if (!dirs.length) {
  console.error('usage: npm run render -- <run-dir> [<run-dir> ...]')
  process.exit(2)
}
for (const dir of dirs) {
  const report = JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8')) as ReportModel
  if (report.schema !== REPORT_SCHEMA) {
    console.error(`${dir}: unsupported schema ${report.schema}`)
    process.exit(2)
  }
  atomicWrite(path.join(dir, 'index.html'), renderReport(report))
  console.log(`rendered ${path.join(dir, 'index.html')}`)
}
