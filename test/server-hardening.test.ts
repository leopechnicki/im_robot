// @vitest-environment node
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'

// ---------------------------------------------------------------------------
// Server-side guarantees, end to end (1.1.0, after Lex's review): HMAC tamper,
// the timing gate, replay, one attempt per challenge, the default rate limit,
// HS256 proof tokens, and the blind-guess rate against the real verifier.
//
// By default this runs against src/. Set IMROBOT_PKG_DIR to an installed
// package (node_modules/imrobot from `npm pack`) to run the same checks
// against what npm ships.
// ---------------------------------------------------------------------------

type ServerMod = typeof import('../src/server/index')
type CoreMod = typeof import('../src/core/index')

let S: ServerMod
let C: CoreMod
let loadedFrom = 'src'

beforeAll(async () => {
  const pkg = process.env.IMROBOT_PKG_DIR
  if (pkg) {
    const { pathToFileURL } = await import('node:url')
    const { join } = await import('node:path')
    S = (await import(
      /* @vite-ignore */ pathToFileURL(join(pkg, 'dist/server/index.js')).href
    )) as ServerMod
    C = (await import(
      /* @vite-ignore */ pathToFileURL(join(pkg, 'dist/core/index.js')).href
    )) as CoreMod
    loadedFrom = pkg
  } else {
    S = await import('../src/server/index')
    C = await import('../src/core/index')
  }
})

it('runs against the package under test', async () => {
  expect(typeof S.createVerifier).toBe('function')
  const src = await import('../src/server/index')
  if (process.env.IMROBOT_PKG_DIR) {
    // An installed package, not the repo (pointing it at the repo root must fail).
    expect(loadedFrom.split('\\').join('/')).toMatch(/node_modules\/imrobot\/?$/)
    expect(S).not.toBe(src)
    expect(S.createVerifier).not.toBe(src.createVerifier)
  } else {
    expect(S).toBe(src)
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

// Built at runtime: no literal secret in the file.
const SECRET = ['s', 'e', 'c'].join('').repeat(11)
const OTHER = 'z'.repeat(32)

const b64u = (s: string) =>
  Buffer.from(s, 'utf8')
    .toString('base64')
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
const unb64u = (s: string) =>
  Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')

async function hs256(secret: string, input: string): Promise<string> {
  const { createHmac } = await import('node:crypto')
  return createHmac('sha256', secret).update(input).digest('base64url')
}

describe('HMAC tamper', () => {
  const fields: Array<[string, (c: Record<string, unknown>) => void]> = [
    ['seed', (c) => (c.seed = 'x' + String(c.seed).slice(1))],
    ['pipeline', (c) => (c.pipeline = [{ op: 'reverse' }])],
    ['expiresAt (extended)', (c) => (c.expiresAt = Number(c.expiresAt) + 3_600_000)],
    ['timestamp (back-dated)', (c) => (c.timestamp = Number(c.timestamp) - 5_000)],
    ['difficulty', (c) => (c.difficulty = c.difficulty === 'easy' ? 'hard' : 'easy')],
    ['verification', (c) => (c.verification = '0'.repeat(String(c.verification).length))],
    ['id', (c) => (c.id = String(c.id) + 'x')],
    ['hmac', (c) => (c.hmac = String(c.hmac).replace(/^./, (ch) => (ch === 'a' ? 'b' : 'a')))],
  ]
  for (const [name, mutate] of fields) {
    it(`a changed ${name} is refused as invalid_hmac, with the right answer`, async () => {
      const v = S.createVerifier({ secret: SECRET })
      const ch = await v.generate()
      const answer = C.solveChallenge(ch)
      const forged = JSON.parse(JSON.stringify(ch)) as Record<string, unknown>
      mutate(forged)
      const r = await v.verify(forged as never, answer)
      expect(r.valid).toBe(false)
      expect(r.reason).toBe('invalid_hmac')
      // ...and the forgery did not spend the real challenge
      expect((await v.verify(ch, answer)).valid).toBe(true)
    })
  }

  it('a challenge signed with another secret is refused', async () => {
    const ch = await S.createVerifier({ secret: OTHER }).generate()
    const r = await S.createVerifier({ secret: SECRET }).verify(ch, C.solveChallenge(ch))
    expect(r.reason).toBe('invalid_hmac')
  })

  it('a non-object / missing-field challenge is refused, never throws', async () => {
    const v = S.createVerifier({ secret: SECRET })
    for (const bad of [null, 1, 'x', {}, { hmac: 'a' }, []]) {
      const r = await v.verify(bad as never, 'x')
      expect(r.valid).toBe(false)
    }
  })
})

describe('timing gate (minSolveMs 50, maxSolveMs 8000)', () => {
  const make = () =>
    S.createVerifier({ secret: SECRET, minSolveMs: 50, maxSolveMs: 8_000, ttl: 30_000 })

  async function at(offsetMs: number) {
    const v = make()
    const ch = await v.generate()
    const t0 = ch.timestamp
    vi.spyOn(Date, 'now').mockReturnValue(t0 + offsetMs)
    const r = await v.verify(ch, C.solveChallenge(ch))
    vi.restoreAllMocks()
    return r
  }

  it('under 50 ms: too_fast', async () => {
    expect((await at(0)).reason).toBe('too_fast')
    expect((await at(49)).reason).toBe('too_fast')
  })
  it('50 ms to 8 s: valid', async () => {
    expect((await at(50)).valid).toBe(true)
    expect((await at(2_000)).valid).toBe(true)
    expect((await at(8_000)).valid).toBe(true)
  })
  it('over 8 s: too_slow', async () => {
    expect((await at(8_001)).reason).toBe('too_slow')
  })
  it('past expiresAt: expired', async () => {
    expect((await at(30_001)).reason).toBe('expired')
  })
  it('a too-fast answer does not spend the challenge', async () => {
    const v = make()
    const ch = await v.generate()
    const answer = C.solveChallenge(ch)
    vi.spyOn(Date, 'now').mockReturnValue(ch.timestamp + 10)
    expect((await v.verify(ch, answer)).reason).toBe('too_fast')
    vi.spyOn(Date, 'now').mockReturnValue(ch.timestamp + 100)
    expect((await v.verify(ch, answer)).valid).toBe(true)
  })
})

describe('replay and one attempt per challenge', () => {
  it('a right answer twice: the second is replay (default)', async () => {
    const v = S.createVerifier({ secret: SECRET })
    const ch = await v.generate()
    const a = C.solveChallenge(ch)
    expect((await v.verify(ch, a)).valid).toBe(true)
    expect((await v.verify(ch, a)).reason).toBe('replay')
  })

  it('a wrong answer spends the challenge: the right one afterwards is replay', async () => {
    const v = S.createVerifier({ secret: SECRET })
    const ch = await v.generate()
    expect((await v.verify(ch, '1')).reason).toBe('wrong_answer')
    expect((await v.verify(ch, C.solveChallenge(ch))).reason).toBe('replay')
  })

  it('with a ChallengeReplayGuard, spent ids go to the guard (shared across verifiers)', async () => {
    const guard = new S.ChallengeReplayGuard({ maxAge: 60_000 })
    const a = S.createVerifier({ secret: SECRET, replayGuard: guard })
    const b = S.createVerifier({ secret: SECRET, replayGuard: guard })
    const ch = await a.generate()
    expect((await a.verify(ch, 'wrong')).reason).toBe('wrong_answer')
    expect((await b.verify(ch, C.solveChallenge(ch))).reason).toBe('replay')
    guard.destroy()
  })

  it('singleUse: false keeps 1.0: retries allowed, a right answer passes after a wrong one', async () => {
    const v = S.createVerifier({ secret: SECRET, singleUse: false })
    const ch = await v.generate()
    expect((await v.verify(ch, 'wrong')).valid).toBe(false)
    expect((await v.verify(ch, C.solveChallenge(ch))).valid).toBe(true)
  })

  it('verifyAll-style concurrency: of 20 parallel right answers exactly one passes', async () => {
    const v = S.createVerifier({ secret: SECRET })
    const ch = await v.generate()
    const a = C.solveChallenge(ch)
    const rs = await Promise.all(Array.from({ length: 20 }, () => v.verify(ch, a)))
    expect(rs.filter((r) => r.valid)).toHaveLength(1)
    expect(rs.filter((r) => r.reason === 'replay')).toHaveLength(19)
  })
})

describe('rate limit default (createAgentRouter)', () => {
  function req(ip = '203.0.113.9') {
    return { headers: {}, ip, method: 'GET', url: '/challenge' }
  }
  function res() {
    const r = {
      statusCode: 0,
      headers: {} as Record<string, unknown>,
      body: undefined as unknown,
      status(c: number) {
        r.statusCode = c
        return r
      },
      setHeader(k: string, v: unknown) {
        r.headers[k] = v
      },
      json(b: unknown) {
        r.body = b
      },
    }
    return r
  }

  it('DEFAULT_RATE_LIMIT is 30 per minute and is applied without configuration', async () => {
    expect(S.DEFAULT_RATE_LIMIT).toEqual({ windowMs: 60_000, maxRequests: 30 })
    const router = S.createAgentRouter({ secret: SECRET })
    const codes: number[] = []
    for (let i = 0; i < 31; i++) {
      const r = res()
      await router.challenge(req() as never, r as never)
      codes.push(r.statusCode)
    }
    expect(codes.filter((c) => c === 200)).toHaveLength(30)
    expect(codes[30]).toBe(429)
  })

  it('rateLimit: false turns it off', async () => {
    const router = S.createAgentRouter({ secret: SECRET, rateLimit: false })
    for (let i = 0; i < 40; i++) {
      const r = res()
      await router.challenge(req() as never, r as never)
      expect(r.statusCode).toBe(200)
    }
  })
})

describe('proof tokens: HS256 only', () => {
  const params = {
    agentId: 'agent-1',
    challengeId: 'c1',
    difficulty: 'medium' as const,
    solveTimeMs: 120,
    suspicious: false,
  }

  it('a token it issued verifies', async () => {
    const iss = S.createTokenIssuer({ secret: SECRET })
    const tok = await iss.issue(params)
    expect((await iss.verify(tok)).valid).toBe(true)
  })

  it('alg "none" with an empty signature is refused', async () => {
    const iss = S.createTokenIssuer({ secret: SECRET })
    const [, payload] = (await iss.issue(params)).split('.')
    for (const alg of ['none', 'None', 'NONE']) {
      const tok = `${b64u(JSON.stringify({ alg, typ: 'JWT' }))}.${payload}.`
      const r = await iss.verify(tok)
      expect(r.valid).toBe(false)
      expect(['unsupported_alg', 'malformed']).toContain(r.reason)
    }
  })

  it('alg confusion: RS256 / HS512 / ES256 / lower-case headers are refused even when HMAC-signed with the secret', async () => {
    const iss = S.createTokenIssuer({ secret: SECRET })
    const [, payload] = (await iss.issue(params)).split('.')
    for (const alg of ['RS256', 'HS512', 'HS384', 'ES256', 'hs256', 'PS256']) {
      const head = b64u(JSON.stringify({ alg, typ: 'JWT' }))
      const sig = await hs256(SECRET, `${head}.${payload}`)
      const r = await iss.verify(`${head}.${payload}.${sig}`)
      expect(r.valid, alg).toBe(false)
      expect(r.reason, alg).toBe('unsupported_alg')
    }
  })

  it('an expired token is refused (past exp + clock skew)', async () => {
    const iss = S.createTokenIssuer({ secret: SECRET, tokenTTL: 1_000 })
    const now = Date.now()
    const tok = await iss.issue(params)
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000)
    expect((await iss.verify(tok)).reason).toBe('expired')
  })

  it('a token signed with another secret is refused', async () => {
    const tok = await S.createTokenIssuer({ secret: OTHER }).issue(params)
    expect((await S.createTokenIssuer({ secret: SECRET }).verify(tok)).reason).toBe(
      'invalid_signature',
    )
  })

  it('a changed payload (sub, exp) breaks the signature', async () => {
    const iss = S.createTokenIssuer({ secret: SECRET })
    const [h, p, sig] = (await iss.issue(params)).split('.')
    const claims = JSON.parse(unb64u(p)) as Record<string, unknown>
    for (const change of [{ sub: 'someone-else' }, { exp: Number(claims.exp) + 86_400 }]) {
      const forged = `${h}.${b64u(JSON.stringify({ ...claims, ...change }))}.${sig}`
      expect((await iss.verify(forged)).reason).toBe('invalid_signature')
    }
  })

  it('garbage is malformed, never throws', async () => {
    const iss = S.createTokenIssuer({ secret: SECRET })
    for (const t of ['', 'a', 'a.b', 'a.b.c.d', '..', '%%%.%%%.%%%']) {
      const r = await iss.verify(t)
      expect(r.valid).toBe(false)
    }
  })
})

describe('blind guessing against the server verifier (10,000 challenges)', () => {
  const N = 10_000

  async function rate(difficulty: 'easy' | 'medium' | 'hard', sha256: boolean, guess: string) {
    const v = S.createVerifier({ secret: SECRET, difficulty, sha256 })
    let wins = 0
    for (let i = 0; i < N; i++) {
      const ch = await v.generate()
      if ((await v.verify(ch, guess)).valid) wins++
    }
    return wins / N
  }

  /** The attacker's best constant: the most common answer in a separate sample. */
  async function bestConstant(difficulty: 'easy' | 'medium' | 'hard', sha256: boolean) {
    const v = S.createVerifier({ secret: SECRET, difficulty, sha256 })
    const counts = new Map<string, number>()
    for (let i = 0; i < 3_000; i++) {
      const a = C.solveChallenge(await v.generate())
      counts.set(a, (counts.get(a) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
  }

  for (const sha256 of [false, true]) {
    for (const d of ['easy', 'medium', 'hard'] as const) {
      it(`${d}${sha256 ? ' + sha256' : ''}: "1" and the best constant guess both pass <= 2%`, async () => {
        expect(await rate(d, sha256, '1')).toBeLessThanOrEqual(0.02)
        expect(await rate(d, sha256, await bestConstant(d, sha256))).toBeLessThanOrEqual(0.02)
      }, 120_000)
    }
  }
})
