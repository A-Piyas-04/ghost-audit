import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { ReportModel } from '../model.ts'
import { renderReport } from './render.ts'

export function atomicWrite(file: string, content: string | Buffer): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, content)
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, file)
      return
    } catch (err) {
      if (i >= 8) throw err
      const until = Date.now() + 25 * (i + 1)
      while (Date.now() < until) {
        /* retry on transient Windows locks */
      }
    }
  }
}

export function writeReport(dir: string, report: ReportModel): { jsonPath: string; htmlPath: string } {
  const jsonPath = path.join(dir, 'report.json')
  const htmlPath = path.join(dir, 'index.html')
  atomicWrite(jsonPath, JSON.stringify(report, null, 2) + '\n')
  atomicWrite(htmlPath, renderReport(report))
  return { jsonPath, htmlPath }
}
