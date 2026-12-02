#!/usr/bin/env node
// Packed-package consumer smoke: what npm users install, used the way they use it.
//
//   npm run build && node scripts/consumer-smoke.mjs [--tarball imrobot-x.y.z.tgz] [--keep]
//
// 1. `npm pack` (or the given tarball) -> a temp consumer project built from
//    test/consumer (pinned by its package-lock.json) + examples/*.ts.
// 2. Install the tarball there, then run every check and report each one:
//      esm        import every exports-map entry (ESM) + server/MCP round trips
//      cjs        require every entry with a "require" condition
//      types:*    tsc against the installed .d.ts under node10, node16 (ESM + CJS), bundler
//      examples:types  tsc of examples/*.ts (claude-agent-sdk.ts is typecheck-only)
//      frameworks react / vue / svelte SSR, web component under jsdom, real hono + next
//      cli        the `imrobot` bin through npx: --help, info, solve, ..., `mcp` over stdio
//      examples   examples/demo-site.ts served, examples/pass-gate.ts passes it
//      rule-11    banned-provider scan of the installed package files
//    Exit 1 if any check failed. A new exports subpath without a row in
//    test/consumer/entries.json fails `esm` (so nothing ships unsmoked).
//
// Release gate: .github/workflows/release-gate.yml (job "npm package").

import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const win = process.platform === 'win32'
const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

function sh(cmd, cmdArgs, cwd, extra = {}) {
  const started = Date.now()
  // Only npm needs a shell on Windows (npm.cmd); node/python get argv as-is (paths with spaces).
  const r = spawnSync(cmd, cmdArgs, { cwd, encoding: 'utf8', shell: win && cmd === 'npm', stdio: 'pipe', timeout: 900_000, ...extra })
  return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`, ms: Date.now() - started }
}

function cleanup() {
  if (!args.includes('--keep')) rmSync(work, { recursive: true, force: true })
  else console.log(`kept ${work}`)
}

function must(label, r) {
  if (r.code !== 0) {
    console.error(`::error::consumer smoke setup failed at ${label}\n${r.out}`)
    cleanup()
    process.exit(1)
  }
  console.log(`setup ${label}: ok (${(r.ms / 1000).toFixed(1)} s)`)
}

const work = mkdtempSync(path.join(tmpdir(), 'imrobot-consumer-'))
const app = path.join(work, 'app')

let tarball = opt('--tarball') && path.resolve(opt('--tarball'))
if (!tarball) {
  const r = sh('npm', ['pack', '--pack-destination', work, '--silent'], root)
  must('npm pack', r)
  const name = readdirSync(work).find((f) => /^imrobot-.*\.tgz$/.test(f))
  if (!name) {
    console.error(`::error::npm pack produced no imrobot-*.tgz in ${work}`)
    cleanup()
    process.exit(1)
  }
  tarball = path.join(work, name)
}
console.log(`tarball: ${tarball}`)

cpSync(path.join(root, 'test', 'consumer'), app, {
  recursive: true,
  filter: (src) => !src.split(path.sep).includes('node_modules'),
})
cpSync(path.join(root, 'examples'), path.join(app, 'examples'), { recursive: true })

// No --omit=optional: tsx needs esbuild's per-platform binary, which is an optional dependency.
const npmFlags = ['--no-audit', '--no-fund', '--loglevel=error']
must('npm ci (consumer deps)', sh('npm', ['ci', ...npmFlags], app))
must('npm install <tarball>', sh('npm', ['install', '--no-save', ...npmFlags, tarball], app))

const tsc = path.join('node_modules', 'typescript', 'bin', 'tsc')
const checks = [
  ['esm', process.execPath, ['esm.mjs']],
  ['cjs', process.execPath, ['cjs.cjs']],
  ['types:node10', process.execPath, [tsc, '-p', 'types/tsconfig.node10.json']],
  ['types:node16', process.execPath, [tsc, '-p', 'types/tsconfig.node16.json']],
  ['types:bundler', process.execPath, [tsc, '-p', 'types/tsconfig.bundler.json']],
  ['examples:types', process.execPath, [tsc, '-p', 'types/tsconfig.examples.json']],
  ['frameworks', process.execPath, ['--import', 'tsx', 'frameworks.mjs']],
  ['cli', process.execPath, ['cli.mjs']],
  ['examples', process.execPath, ['examples.mjs']],
  ['rule-11', 'python3', [path.join(root, 'scripts', 'banned_provider_check.py'), path.join('node_modules', 'imrobot')]],
]
if (win) checks[checks.length - 1][1] = 'python'

const results = []
for (const [name, cmd, cmdArgs] of checks) {
  const r = sh(cmd, cmdArgs, app)
  results.push({ name, ...r })
  console.log(`\n[${r.code === 0 ? 'PASS' : 'FAIL'}] ${name} (${(r.ms / 1000).toFixed(1)} s)`)
  console.log(r.out.trim().split('\n').map((l) => `    ${l}`).join('\n'))
}

const failed = results.filter((r) => r.code !== 0).map((r) => r.name)
console.log(`\nnode ${process.version}: ${results.length - failed.length}/${results.length} checks passed`)
cleanup()
if (failed.length) {
  console.error(`::error::consumer smoke FAILED: ${failed.join(', ')}`)
  process.exit(1)
}
console.log('CONSUMER SMOKE PASS')
