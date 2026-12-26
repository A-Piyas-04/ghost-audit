#!/usr/bin/env node
// Package entry point (bundled to dist/ghostaudit.mjs).
import { runCli } from './main.ts'

runCli(process.argv.slice(2))
