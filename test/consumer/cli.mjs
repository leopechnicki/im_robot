// The installed `imrobot` bin, run the way users run it: through npm's bin
// link (npx --no-install), plus `imrobot mcp` spoken to over stdio.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
// imrobot does not export ./package.json: read it from the install directory.
const pkg = JSON.parse(readFileSync(new URL('./node_modules/imrobot/package.json', import.meta.url), 'utf8'))
const win = process.platform === 'win32'

function run(args) {
  const r = spawnSync(win ? 'npx.cmd' : 'npx', ['--no-install', 'imrobot', ...args], { encoding: 'utf8', shell: win, timeout: 120_000 })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}

let r = run(['--help'])
assert.equal(r.code, 0, `imrobot --help exit ${r.code}: ${r.out}`)
for (const cmd of ['challenge', 'solve', 'verify', 'benchmark', 'test-agent', 'mcp']) assert.match(r.out, new RegExp(`^  ${cmd} `, "m"), `--help lists ${cmd}`)

r = run(['info'])
assert.equal(r.code, 0, `imrobot info: ${r.out}`)
assert.ok(r.out.includes(pkg.version), `imrobot info prints the package version ${pkg.version}: ${r.out}`)

for (const d of ['easy', 'medium', 'hard']) {
  r = run(['solve', '--difficulty', d])
  assert.equal(r.code, 0, `imrobot solve --difficulty ${d}: ${r.out}`)
  assert.match(r.out, /Valid:\s+✅ yes/, `solve ${d} reports a verified answer: ${r.out}`)
}
r = run(['challenge', '--difficulty', 'hard'])
assert.equal(r.code, 0, `imrobot challenge: ${r.out}`)
r = run(['benchmark', '--count', '5'])
assert.equal(r.code, 0, `imrobot benchmark: ${r.out}`)
r = run(['solve', '--difficulty', 'impossible'])
assert.notEqual(r.code, 0, 'an invalid difficulty exits non-zero')
console.log('cli: --help, info, solve x3, challenge, benchmark, bad input ok')

// MCP over stdio: initialize, tools/list, then close stdin.
const child = spawn(win ? 'npx.cmd' : 'npx', ['--no-install', 'imrobot', 'mcp'], { stdio: ['pipe', 'pipe', 'inherit'], shell: win })
const replies = []
let buf = ''
const done = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`imrobot mcp: no reply in 60 s (got ${JSON.stringify(replies)})`)), 60_000)
  child.stdout.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      replies.push(JSON.parse(line)) // stdout must be JSON-RPC only
      if (replies.length === 2) {
        clearTimeout(timer)
        resolve()
      }
    }
  })
  child.on('exit', (code) => reject(new Error(`imrobot mcp exited ${code} before replying`)))
})
const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } } })
send({ method: 'notifications/initialized' })
send({ id: 2, method: 'tools/list', params: {} })
await done
child.removeAllListeners('exit')
child.stdin.end()
child.kill()
const init = replies.find((x) => x.id === 1)
const list = replies.find((x) => x.id === 2)
assert.ok(init?.result?.serverInfo, `mcp initialize: ${JSON.stringify(init)}`)
const names = list.result.tools.map((t) => t.name)
for (const t of ['generate-challenge', 'solve-challenge', 'verify-answer', 'pass-gate']) assert.ok(names.includes(t), `mcp lists ${t}: ${names}`)
console.log(`cli mcp (stdio): initialize + tools/list ok (${names.length} tools)`)
console.log('CLI SMOKE PASS')
