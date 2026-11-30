// CJS consumer: require() every exports-map entry that has a "require"
// condition, from the INSTALLED tarball, and run one round trip through it.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')

const entries = JSON.parse(readFileSync(path.join(__dirname, 'entries.json'), 'utf8'))
// imrobot does not export ./package.json: read it from the install directory.
const pkg = JSON.parse(readFileSync(path.join(__dirname, 'node_modules', 'imrobot', 'package.json'), 'utf8'))
const spec = (s) => (s === '.' ? 'imrobot' : `imrobot/${s.slice(2)}`)

let n = 0
for (const [s, cond] of Object.entries(pkg.exports)) {
  if (typeof cond !== 'object' || !cond.require) continue
  const e = entries[s]
  assert.ok(e, `exports entry ${s} has no row in test/consumer/entries.json`)
  if (e.dom) continue
  const mod = require(spec(s))
  for (const name of e.names) assert.ok(mod[name] !== undefined, `${spec(s)} (CJS) is missing export ${name}`)
  console.log(`cjs ${spec(s)}: ${e.names.length} exports ok`)
  n++
}
assert.ok(n >= 9, `only ${n} CJS entries checked`)

const core = require('imrobot/core')
const c = core.generateChallenge({ difficulty: 'hard' })
assert.equal(core.verifyAnswer(c, core.solveChallenge(c)), true, 'CJS core round trip')

;(async () => {
  const { ImRobotVerifier } = require('imrobot/server')
  const v = new ImRobotVerifier({ secret: 'consumer-smoke-secret-0123456789abcdef' })
  const signed = await v.generate()
  const r = await v.verify(signed, core.solveChallenge(signed))
  assert.equal(r.valid, true, `CJS server verify: ${JSON.stringify(r)}`)
  console.log('CJS SMOKE PASS')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
