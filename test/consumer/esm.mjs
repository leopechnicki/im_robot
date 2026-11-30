// ESM consumer: import every exports-map entry from the INSTALLED tarball and
// run the server-side round trips. No DOM here: SSR / server consumers import
// these entries in plain Node (the browser-only web component is checked in
// frameworks.mjs under jsdom).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const entries = JSON.parse(readFileSync(new URL('./entries.json', import.meta.url), 'utf8'))
// imrobot does not export ./package.json: read it from the install directory.
const pkg = JSON.parse(readFileSync(new URL('./node_modules/imrobot/package.json', import.meta.url), 'utf8'))

const subpaths = Object.keys(pkg.exports).filter((k) => k !== './package.json')
const unknown = subpaths.filter((s) => !(s in entries))
assert.deepEqual(unknown, [], `exports entries without a consumer smoke: ${unknown.join(', ')} (test/consumer/entries.json)`)
const stale = Object.keys(entries).filter((s) => !s.startsWith('_') && !subpaths.includes(s))
assert.deepEqual(stale, [], `entries.json lists subpaths the package no longer exports: ${stale.join(', ')}`)

const spec = (s) => (s === '.' ? 'imrobot' : `imrobot/${s.slice(2)}`)
for (const s of subpaths) {
  const e = entries[s]
  if (e.dom || e.svelte) continue
  const mod = await import(spec(s))
  for (const n of e.names) assert.ok(mod[n] !== undefined, `${spec(s)} (ESM) is missing export ${n}`)
  console.log(`esm ${spec(s)}: ${e.names.length} exports ok`)
}

// Core round trip.
const core = await import('imrobot/core')
for (const difficulty of ['easy', 'medium', 'hard']) {
  const c = core.generateChallenge({ difficulty })
  assert.equal(core.verifyAnswer(c, core.solveChallenge(c)), true, `core ${difficulty} round trip`)
  assert.equal(core.verifyAnswer(c, 'not-the-answer'), false)
}

// Server: signed challenge -> answer -> proof token -> verified token.
const server = await import('imrobot/server')
const secret = 'consumer-smoke-secret-0123456789abcdef'
const verifier = new server.ImRobotVerifier({ secret, difficulty: 'medium' })
const signed = await verifier.generate()
const result = await verifier.verify(signed, core.solveChallenge(signed))
assert.equal(result.valid, true, `server verify: ${JSON.stringify(result)}`)
const bad = await verifier.verify(await verifier.generate(), 'wrong')
assert.equal(bad.valid, false)
const issuer = new server.ProofTokenIssuer({ secret })
const token = await issuer.issue({ agentId: 'smoke', challengeId: signed.id, difficulty: 'medium', solveTimeMs: 5, suspicious: false })
const checked = await issuer.verify(token)
assert.equal(checked.valid, true, `proof token verify: ${JSON.stringify(checked)}`)
const doc = server.buildDiscoveryDocument({ name: 'smoke' })
assert.equal(typeof doc, 'object', 'discovery document')

// MCP, programmatic: initialize + tools/list + one tools/call.
const { createMCPServer } = await import('imrobot/mcp')
const mcp = createMCPServer()
const rpc = async (id, method, params = {}) => JSON.parse(await mcp.handleMessage(JSON.stringify({ jsonrpc: '2.0', id, method, params })))
assert.ok((await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } })).result)
const tools = (await rpc(2, 'tools/list')).result.tools.map((t) => t.name)
for (const t of ['generate-challenge', 'solve-challenge', 'verify-answer']) assert.ok(tools.includes(t), `MCP tool ${t} listed`)
const gen = await rpc(3, 'tools/call', { name: 'generate-challenge', arguments: { difficulty: 'easy' } })
assert.ok(!gen.result.isError, `MCP generate-challenge: ${JSON.stringify(gen)}`)

// Agent tool definitions are plain data an LLM framework can take.
const agent = await import('imrobot/agent')
const agentTools = agent.imrobotTools()
assert.ok(Array.isArray(agentTools) && agentTools.length >= 2, 'imrobotTools() returns the tool list')
for (const t of agentTools) assert.equal(typeof t.name, 'string')

console.log('ESM SMOKE PASS')
