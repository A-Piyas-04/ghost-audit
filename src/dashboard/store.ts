// Dashboard index in SQLite (node:sqlite). Reports on disk stay the source of
// truth: the database only indexes them for listing and filtering.
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { ReportModel } from '../model.ts'

type Db = {
  exec(sql: string): void
  prepare(sql: string): { run(...a: unknown[]): unknown; all(...a: unknown[]): Record<string, unknown>[]; get(...a: unknown[]): Record<string, unknown> | undefined }
  close(): void
}

export interface ScanRow {
  id: string
  runId: string
  project: string
  scanMode: string
  isolation: string
  status: string
  partialReason: string | null
  startedAt: string
  durationMs: number
  tested: number
  discovered: number
  findings: number
  suppressed: number
  advisories: number
  reportPath: string
}

export class DashboardStore {
  private constructor(private readonly db: Db) {}

  static async open(dataDir: string): Promise<DashboardStore> {
    mkdirSync(dataDir, { recursive: true })
    const emit = process.emitWarning
    // node:sqlite prints an experimental warning once; keep stderr readable.
    process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
      if (String(w).includes('SQLite')) return
      ;(emit as (...a: unknown[]) => void).call(process, w, ...rest)
    }) as typeof process.emitWarning
    let mod: { DatabaseSync: new (file: string) => Db }
    try {
      mod = (await import('node:sqlite')) as unknown as typeof mod
    } finally {
      process.emitWarning = emit
    }
    const db = new mod.DatabaseSync(path.join(dataDir, 'dashboard.db'))
    db.exec(`
      pragma journal_mode = wal;
      create table if not exists scans (
        id text primary key, run_id text not null, project text, scan_mode text, isolation text, status text, partial_reason text,
        started_at text, duration_ms integer, tested integer, discovered integer, findings integer, suppressed integer, advisories integer,
        report_path text not null unique, indexed_at text not null
      );
      create table if not exists findings (
        scan_id text not null references scans(id) on delete cascade, fingerprint text not null, rule_id text, severity text, confidence text,
        route text, label text, title text, control_id text, suppressed integer, primary key (scan_id, fingerprint)
      );
      create table if not exists settings (key text primary key, value text not null);
    `)
    return new DashboardStore(db)
  }

  index(report: ReportModel, reportPath: string): ScanRow {
    const id = report.run.runId
    const active = report.findings.filter(f => !f.suppressed).length
    this.db.prepare('delete from findings where scan_id = ?').run(id)
    this.db.prepare('delete from scans where id = ? or report_path = ?').run(id, reportPath)
    this.db
      .prepare('insert into scans values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        report.run.runId,
        report.run.project,
        report.run.scanMode,
        report.run.isolation,
        report.run.status,
        report.run.partialReason,
        report.run.startedAt,
        report.run.durationMs,
        report.coverage.tested,
        report.coverage.discovered,
        active,
        report.findings.length - active,
        report.advisories.length,
        reportPath,
        new Date().toISOString(),
      )
    const ins = this.db.prepare('insert or ignore into findings values (?,?,?,?,?,?,?,?,?,?)')
    for (const f of report.findings) ins.run(id, f.fingerprint, f.ruleId, f.severity, f.confidence, f.route, f.controlLabel, f.title, f.controlId, f.suppressed ? 1 : 0)
    return this.get(id)!
  }

  private row(r: Record<string, unknown>): ScanRow {
    return {
      id: String(r.id),
      runId: String(r.run_id),
      project: String(r.project ?? ''),
      scanMode: String(r.scan_mode ?? ''),
      isolation: String(r.isolation ?? ''),
      status: String(r.status ?? ''),
      partialReason: (r.partial_reason as string | null) ?? null,
      startedAt: String(r.started_at ?? ''),
      durationMs: Number(r.duration_ms ?? 0),
      tested: Number(r.tested ?? 0),
      discovered: Number(r.discovered ?? 0),
      findings: Number(r.findings ?? 0),
      suppressed: Number(r.suppressed ?? 0),
      advisories: Number(r.advisories ?? 0),
      reportPath: String(r.report_path),
    }
  }

  list(limit = 200): ScanRow[] {
    return this.db.prepare('select * from scans order by started_at desc limit ?').all(limit).map(r => this.row(r))
  }

  get(id: string): ScanRow | null {
    const r = this.db.prepare('select * from scans where id = ?').get(id)
    return r ? this.row(r) : null
  }

  findings(scanId: string, filter: { rule?: string; severity?: string; q?: string } = {}): Record<string, unknown>[] {
    let sql = 'select * from findings where scan_id = ?'
    const args: unknown[] = [scanId]
    if (filter.rule) {
      sql += ' and rule_id = ?'
      args.push(filter.rule)
    }
    if (filter.severity) {
      sql += ' and severity = ?'
      args.push(filter.severity)
    }
    if (filter.q) {
      sql += ' and (lower(label) like ? or lower(route) like ? or lower(title) like ?)'
      const like = `%${filter.q.toLowerCase().replace(/[%_]/g, '')}%`
      args.push(like, like, like)
    }
    return this.db.prepare(sql + ' order by rule_id, route').all(...args)
  }

  getSetting(key: string): string | null {
    const r = this.db.prepare('select value from settings where key = ?').get(key)
    return r ? String(r.value) : null
  }

  setSetting(key: string, value: string): void {
    this.db.prepare('insert into settings values (?, ?) on conflict(key) do update set value = excluded.value').run(key, value)
  }

  close(): void {
    this.db.close()
  }
}
