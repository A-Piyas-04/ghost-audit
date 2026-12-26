// npm run scan -- --config ghost.config.json [--fail-on findings] [--env-file .ghost/fixture.env]
//                 [--mode static|browser|deep] [--compare baseline.json] [--format md,sarif] [--json]
// Thin wrapper around `ghostaudit scan` kept for the original npm script.
import { runCli } from './main.ts'

runCli(['scan', ...process.argv.slice(2)])
