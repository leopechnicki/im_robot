// The repo's runnable examples against the INSTALLED tarball:
// examples/demo-site.ts serves a gated site, examples/pass-gate.ts passes it.
// (examples/claude-agent-sdk.ts needs an API key: typecheck only, types/tsconfig.examples.json.)
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'

// tsx as a Node loader: same on every OS, no shell, no .bin shim.
const tsx = (file, ...rest) => [process.execPath, ['--import', 'tsx', file, ...rest]]

const port = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port
    s.close(() => resolve(p))
  })
})

const site = spawn(...tsx('examples/demo-site.ts'), { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] })
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('demo-site.ts did not start in 60 s')), 60_000)
    site.stdout.on('data', (d) => {
      if (String(d).includes('imrobot demo site on')) {
        clearTimeout(timer)
        site.stdout.removeAllListeners('data')
        site.stdout.resume() // keep draining so a chatty site never blocks on a full pipe
        resolve()
      }
    })
    site.on('exit', (code) => reject(new Error(`demo-site.ts exited ${code}`)))
  })
  const r = spawnSync(...tsx('examples/pass-gate.ts', `http://127.0.0.1:${port}`, '--allow-private-hosts'), { encoding: 'utf8', timeout: 120_000 })
  const out = `${r.stdout}${r.stderr}`
  assert.equal(r.status, 0, `pass-gate.ts exit ${r.status}: ${out}`)
  assert.match(out, /^passed \(/m, `pass-gate.ts passed the gate: ${out}`)
  assert.match(out, /^200 /m, `the protected endpoint accepted the proof token: ${out}`)
  console.log(out.trim())
} finally {
  site.removeAllListeners('exit')
  site.kill()
}
console.log('EXAMPLES SMOKE PASS')
