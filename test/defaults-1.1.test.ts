import { describe, it, expect } from 'vitest'
import { createAgentRouter, requireAgent } from '../src/server/middleware'
import type { MiddlewareRequest, MiddlewareResponse } from '../src/server/middleware'
import { DEFAULT_RATE_LIMIT } from '../src/server/rate-limiter'
import { createVerifier } from '../src/server/verifier'
import { createNextMiddleware } from '../src/next/middleware'
import { solveChallenge } from '../src/core/solver'

// Defaults that changed in 1.1.0 (Lex's review): one answer per challenge and
// a per-IP rate limit on the challenge/verify endpoints, both opt-out.

const SECRET = 'k'.repeat(32)

function req(o: Partial<MiddlewareRequest> & { body?: unknown } = {}): MiddlewareRequest {
  return { headers: {}, ip: '203.0.113.7', method: 'GET', url: '/challenge', ...o }
}
function res() {
  const r = {
    statusCode: 0,
    body: null as unknown,
    headers: {} as Record<string, string | number>,
    status(c: number) {
      r.statusCode = c
      return r
    },
    setHeader(k: string, v: string | number) {
      r.headers[k] = v
    },
    json(b: unknown) {
      r.body = b
    },
  }
  return r as MiddlewareResponse & typeof r
}

describe('createAgentRouter default rate limit (since 1.1.0)', () => {
  it('is 30 requests per IP per minute', () => {
    expect(DEFAULT_RATE_LIMIT).toEqual({ windowMs: 60_000, maxRequests: 30 })
  })

  it('answers 429 with Retry-After after 30 requests from one IP', async () => {
    const router = createAgentRouter({ secret: SECRET })
    const codes: number[] = []
    for (let i = 0; i < 31; i++) {
      const r = res()
      await router.challenge(req(), r)
      codes.push(r.statusCode)
    }
    expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true)
    const last = res()
    await router.challenge(req(), last)
    expect(last.statusCode).toBe(429)
    expect(Number(last.headers['Retry-After'])).toBeGreaterThan(0)
    // another IP has its own budget
    const other = res()
    await router.challenge(req({ ip: '198.51.100.1' }), other)
    expect(other.statusCode).toBe(200)
  })

  it('counts challenge and verify together', async () => {
    const router = createAgentRouter({
      secret: SECRET,
      rateLimit: { windowMs: 60_000, maxRequests: 2 },
    })
    await router.challenge(req(), res())
    await router.challenge(req(), res())
    const r = res()
    await router.verify(
      req({ method: 'POST', url: '/verify', body: { challenge: {}, answer: 'x' } }) as never,
      r,
    )
    expect(r.statusCode).toBe(429)
  })

  it('rateLimit: false turns it off', async () => {
    const router = createAgentRouter({ secret: SECRET, rateLimit: false })
    for (let i = 0; i < 40; i++) {
      const r = res()
      await router.challenge(req(), r)
      expect(r.statusCode).toBe(200)
    }
  })

  it('uses the socket address when req.ip is missing (plain node:http)', async () => {
    const router = createAgentRouter({
      secret: SECRET,
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    })
    const a = res()
    const b = res()
    await router.challenge({ headers: {}, socket: { remoteAddress: '::ffff:10.0.0.1' } }, a)
    await router.challenge({ headers: {}, socket: { remoteAddress: '10.0.0.2' } }, b)
    // two different clients: both get their one request (no shared 'unknown' bucket)
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    const c = res()
    await router.challenge({ headers: {}, socket: { remoteAddress: '10.0.0.1' } }, c)
    expect(c.statusCode).toBe(429) // ::ffff:10.0.0.1 and 10.0.0.1 are one client
  })

  it('requireAgent still limits only when rateLimit is set (it guards app routes)', async () => {
    const guard = requireAgent({ secret: SECRET })
    for (let i = 0; i < 40; i++) {
      const r = res()
      await guard(req(), r, () => {})
      expect(r.statusCode).toBe(401) // missing proof, never 429
    }
  })
})

describe('createNextMiddleware default rate limit (since 1.1.0)', () => {
  const nreq = (method: string, path: string, ip = '203.0.113.9') => ({
    method,
    url: `http://localhost${path}`,
    headers: { get: () => null },
    json: async () => ({}),
    ip,
  })

  it('limits the challenge endpoint at 30 per IP per minute', async () => {
    const mw = createNextMiddleware({ secret: SECRET })
    const codes: number[] = []
    for (let i = 0; i < 31; i++) codes.push((await mw(nreq('GET', '/imrobot/challenge')))!.status)
    expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true)
    expect(codes[30]).toBe(429)
  })

  it('never throttles protected or pass-through paths by default', async () => {
    const mw = createNextMiddleware({ secret: SECRET, protectedPaths: ['/api/agent'] })
    for (let i = 0; i < 40; i++) {
      expect((await mw(nreq('GET', '/api/agent/data')))!.status).toBe(401)
      expect(await mw(nreq('GET', '/other'))).toBeNull()
    }
  })

  it('an explicit rateLimit covers every request, as in 1.0; false turns it off', async () => {
    const mw = createNextMiddleware({
      secret: SECRET,
      rateLimit: { windowMs: 60_000, maxRequests: 1 },
    })
    expect(await mw(nreq('GET', '/other'))).toBeNull()
    expect((await mw(nreq('GET', '/other')))!.status).toBe(429)
    const off = createNextMiddleware({ secret: SECRET, rateLimit: false })
    for (let i = 0; i < 40; i++)
      expect((await off(nreq('GET', '/imrobot/challenge')))!.status).toBe(200)
  })
})

describe('verifier single use (since 1.1.0)', () => {
  it('a forged challenge does not spend the real one (HMAC first)', async () => {
    const v = createVerifier({ secret: SECRET })
    const c = await v.generate()
    expect((await v.verify({ ...c, hmac: '0'.repeat(64) }, '1')).reason).toBe('invalid_hmac')
    expect((await v.verify(c, solveChallenge(c))).valid).toBe(true)
  })

  it('a too-fast answer does not spend the challenge (timing gate before the spend)', async () => {
    const v = createVerifier({ secret: SECRET, minSolveMs: 60_000, maxSolveMs: 120_000 })
    const c = await v.generate()
    expect((await v.verify(c, solveChallenge(c))).reason).toBe('too_fast')
    expect((await v.verify(c, solveChallenge(c))).reason).toBe('too_fast') // not 'replay'
  })

  it('the built-in store sweeps expired ids and keeps live ones', async () => {
    const v = createVerifier({ secret: SECRET })
    const store = (
      v as unknown as {
        spent: { markUsed: (i: string, e: number, n: number) => boolean; ids: Map<string, number> }
      }
    ).spent
    for (let i = 0; i < 1023; i++) store.markUsed(`old${i}`, 100, 50)
    store.markUsed('live', 10_000, 50)
    // the 1025th insert, after the old ones expired, sweeps them
    expect(store.markUsed('next', 10_000, 200)).toBe(true)
    expect(store.ids.size).toBe(2) // 'live' + 'next'
    expect(store.markUsed('live', 10_000, 300)).toBe(false)
  })
})
