// CJS-mode consumer (node16 resolution, `require` condition -> .d.cts).
import server = require('imrobot/server')
import core = require('imrobot/core')

const v = new server.ImRobotVerifier({ secret: 'x'.repeat(32) })
const c = core.generateChallenge({ difficulty: 'easy' })
const ok: boolean = core.verifyAnswer(c, core.solveChallenge(c))
// @ts-expect-error -- secret is required
new server.ImRobotVerifier({})
export = { v, ok }
