// One-command demo audit: build (or reuse) the production fixture, start it on
// loopback with a fresh disposable store and nonce, scan, render, shut down.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../config.ts'
import type { ReportModel } from '../model.ts'
import { scan } from '../scanner/run.ts'
import { createDisposableStore, prepareBuild, removeDisposableStore, REPO_ROOT, startFixtureServer, type FixtureServer } from './harness.ts'

export interface DemoAuditOptions {
  variant: 'broken' | 'fixed' | string
  repair?: boolean
  transform?: (rel: string, content: string) => string
  port?: number
  reverse?: boolean
  routes?: string[]
  outDir?: string
  configFile?: string
  log?: (msg: string) => void
  /** Called once the server is up and the scan has started; used by verification fault injection. */
  onServer?: (server: FixtureServer) => void
}

export interface DemoAuditResult {
  report: ReportModel
  htmlPath: string
  jsonPath: string
  dir: string
  sourceHash: string
}

export async function runDemoAudit(o: DemoAuditOptions): Promise<DemoAuditResult> {
  const log = o.log ?? (m => console.log(m))
  const build = prepareBuild({ variant: o.variant, repair: o.repair ?? o.variant === 'fixed', transform: o.transform, log })
  const storeDir = createDisposableStore()
  let server: FixtureServer | null = null
  try {
    server = await startFixtureServer({ build, port: o.port ?? 3417, storeDir, log })
    const overrides: Record<string, unknown> = {
      origin: server.origin,
      sourceRoot: build.dir,
      project: `Harbor Clinic Portal (demo fixture, ${o.variant})`,
    }
    if (o.routes) overrides.routes = o.routes
    if (o.outDir) overrides.outDir = o.outDir
    const config = loadConfig(o.configFile ?? path.join(REPO_ROOT, 'ghost.config.json'), overrides)
    const env = { ...process.env, GHOST_FIXTURE_DIR: storeDir, GHOST_AUDIT_NONCE: server.nonce }
    o.onServer?.(server)
    const outcome = await scan({ config, env, reverse: o.reverse, log })
    writeFileSync(path.join(config.outDir, `latest-${o.variant}.txt`), path.relative(config.outDir, outcome.htmlPath) + '\n')
    return { ...outcome, sourceHash: build.sourceHash }
  } finally {
    if (server) {
      await server.stop()
      log('[fixture] server stopped')
    }
    removeDisposableStore(storeDir)
  }
}
