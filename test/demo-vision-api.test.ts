// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  acceptableInputs,
  clientIp,
  createNodeHandler,
  createVisionApi,
  createVisionHandlerFromDisk,
  DEMO_VISION_TTL_MS,
  RECEIPT_HEADER,
  throttleKey,
  ttlFromEnv,
  type ApiResponse,
  type PoolEntry,
} from '../demo/server/vision-api'
import { solveImageChallenge } from '../src/core/image-challenge'

// ---------------------------------------------------------------------------
// The #vision demo's server (api/vision.js). Lex read every answer out of the
// 1.0.0 page because the pool shipped in the bundle and the browser checked
// the answer. These tests lock the 1.1.0 contract: the client gets public
// fields only, links are one-time, a challenge takes one answer, and the
// throttle holds.
// ---------------------------------------------------------------------------

const repoRoot = resolve(__dirname, '..')
const poolDir = resolve(repoRoot, 'demo/server/pool')
const pool = JSON.parse(readFileSync(resolve(poolDir, 'pool.json'), 'utf8')) as PoolEntry[]
const readImage = (file: string) => readFileSync(resolve(poolDir, file.replace(/^\/pool\//, '')))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
/** Image bytes -> pool entry, the way a test (not a client) can find ground truth. */
const bySha = new Map(pool.map((e) => [sha(readImage(e.file)), e]))

const IP = '203.0.113.7'
// Throwaway sealing keys, built at runtime (test-only, never deployed).
const KEY_A = 'a'.repeat(32)
const KEY_B = 'b'.repeat(32)

function setup(opts: Partial<Parameters<typeof createVisionApi>[0]> = {}) {
  let t = 1_800_000_000_000
  const clock = {
    now: () => t,
    advance: (ms: number) => {
      t += ms
    },
  }
  const api = createVisionApi({ pool, readImage, secret: KEY_A, now: clock.now, ...opts })
  return { api, clock }
}

const body = (r: ApiResponse) => JSON.parse(String(r.body))
const tokenOf = (src: string) => new URL(src, 'http://x').searchParams.get('t')

type Api = ReturnType<typeof setup>['api']

function challenge(api: Api, op: 'challenge' | 'replay' = 'challenge') {
  const r = api.handle({ method: 'GET', op, ip: IP })
  expect(r.status).toBe(200)
  return { res: r, c: body(r) }
}

/** Receipts of the images fetched so far, by challenge token (sent back with the answer). */
const receiptsOf = new Map<string, string[]>()

/** Ground truth for an issued challenge, found by fetching its images (keeps the receipts). */
function truth(api: Api, c: { token: string; images: { src: string }[] }): PoolEntry[] {
  const receipts: string[] = []
  const entries = c.images.map((im) => {
    const r = api.handle({ method: 'GET', op: 'image', t: tokenOf(im.src), ip: IP })
    expect(r.status).toBe(200)
    receipts.push(r.headers[RECEIPT_HEADER])
    const entry = bySha.get(sha(r.body as Buffer))
    expect(entry).toBeDefined()
    return entry!
  })
  receiptsOf.set(c.token, receipts)
  return entries
}

const verify = (
  api: Api,
  token: string,
  answer: string,
  ip = IP,
  receipts: string[] = receiptsOf.get(token) ?? [],
) => body(api.handle({ method: 'POST', op: 'verify', body: { token, answer, receipts }, ip }))

const flipAt = (s: string, i: number) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1)

describe('demo vision api: what the client gets', () => {
  it('issues 3 images with public fields only', () => {
    const { api } = setup()
    const { res, c } = challenge(api)
    expect(Object.keys(c).sort()).toEqual(
      [
        'expiresAt',
        'images',
        'inputFormat',
        'issuedAt',
        'kind',
        'pipeline',
        'seed',
        'token',
      ].sort(),
    )
    expect(c.kind).toBe('live')
    expect(c.expiresAt - c.issuedAt).toBe(DEMO_VISION_TTL_MS)
    expect(c.images).toHaveLength(3)
    for (const im of c.images) {
      expect(Object.keys(im).sort()).toEqual(['height', 'question', 'src', 'width'])
      expect(im.src).toMatch(/^\/api\/vision\?op=image&t=[A-Za-z0-9_-]+$/)
    }
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('never leaks answers, ids, file names or recorded replays in live challenges', () => {
    const { api } = setup({ issuePerMinute: 10_000 })
    const live = pool.filter((e) => e.set !== 'replay')
    for (let n = 0; n < 200; n++) {
      const raw = String(challenge(api).res.body)
      // inputFormat is fixed prose ("Answer every image ..."): check the rest.
      const text = raw.replace(/"inputFormat":"[^"]*"/, '')
      for (const word of ['answer', 'acceptable', 'recorded', '/pool/', '.webp', 'claude-']) {
        expect(text).not.toContain(word)
      }
      for (const e of pool) expect(text).not.toContain(e.id)
      // Outside the question text and the opaque fields, no answer appears as a value.
      const rest = text
        .replace(/"question":"[^"]*"/g, '')
        .replace(/"(token|seed|src)":"[^"]*"/g, '')
        .replace(/"pipeline":\[[^\]]*\]/g, '')
        .toLowerCase()
      for (const e of live) {
        for (const a of [e.answer, ...(e.acceptableAnswers ?? [])]) {
          expect(rest).not.toContain(`"${a.toLowerCase()}"`)
        }
      }
    }
  })

  it('draws live challenges from the live set only and replays from the showcase set only', () => {
    const { api } = setup({ issuePerMinute: 10_000 })
    for (let n = 0; n < 60; n++) {
      for (const e of truth(api, challenge(api).c)) expect(e.set).not.toBe('replay')
      const { c } = challenge(api, 'replay')
      expect(c.kind).toBe('replay')
      for (const e of truth(api, c)) expect(e.set).toBe('replay')
    }
  })

  it('gives the same picture a different link every time', () => {
    const { api } = setup({ issuePerMinute: 10_000 })
    const links = new Set<string>()
    for (let n = 0; n < 50; n++) for (const im of challenge(api).c.images) links.add(im.src)
    expect(links.size).toBe(150)
  })
})

describe('demo vision api: image links', () => {
  it('serves a webp once, then refuses the same link', () => {
    const { api } = setup()
    const { c } = challenge(api)
    const t = tokenOf(c.images[0].src)
    const first = api.handle({ method: 'GET', op: 'image', t, ip: IP })
    expect(first.status).toBe(200)
    expect(first.headers['content-type']).toBe('image/webp')
    expect(first.headers['cache-control']).toContain('no-store')
    expect(api.handle({ method: 'GET', op: 'image', t, ip: IP }).status).toBe(410)
  })

  it('expires links with the challenge and rejects forged or foreign links', () => {
    const { api, clock } = setup()
    const { c } = challenge(api)
    const other = setup({ secret: KEY_B }).api
    const foreign = tokenOf(challenge(other).c.images[0].src)
    expect(api.handle({ method: 'GET', op: 'image', t: foreign, ip: IP }).status).toBe(404)
    const t = tokenOf(c.images[0].src)!
    expect(api.handle({ method: 'GET', op: 'image', t: flipAt(t, 20), ip: IP }).status).toBe(404)
    expect(api.handle({ method: 'GET', op: 'image', t: 'not a token', ip: IP }).status).toBe(404)
    clock.advance(60_001)
    expect(api.handle({ method: 'GET', op: 'image', t, ip: IP }).status).toBe(410)
  })
})

describe('demo vision api: verify', () => {
  it('accepts the right answers, checked on the server', () => {
    const { api } = setup()
    const { c } = challenge(api)
    const out = solveImageChallenge(
      c,
      truth(api, c).map((e) => e.answer),
    )
    expect(verify(api, c.token, out)).toMatchObject({ ok: true, kind: 'live' })
  })

  it('accepts every acceptable spelling (number words, alternatives)', () => {
    const { api } = setup({ issuePerMinute: 10_000, verifyPerMinute: 10_000 })
    let alternatives = 0
    for (let n = 0; n < 40; n++) {
      const { c } = challenge(api)
      const entries = truth(api, c)
      const alt = entries.map((e) => e.acceptableAnswers?.[0] ?? e.answer)
      if (alt.some((a, i) => a !== entries[i].answer)) alternatives++
      expect(verify(api, c.token, solveImageChallenge(c, alt)).ok).toBe(true)
    }
    expect(alternatives).toBeGreaterThan(0)
  })

  it('takes ONE answer per challenge: a wrong guess spends it, the right one then fails', () => {
    const { api } = setup()
    const { c } = challenge(api)
    const right = solveImageChallenge(
      c,
      truth(api, c).map((e) => e.answer),
    )
    expect(verify(api, c.token, '1')).toEqual({ ok: false, reason: 'wrong' })
    expect(verify(api, c.token, right)).toEqual({ ok: false, reason: 'used' })
  })

  it('a right answer cannot be replayed either', () => {
    const { api } = setup()
    const { c } = challenge(api)
    const right = solveImageChallenge(
      c,
      truth(api, c).map((e) => e.answer),
    )
    expect(verify(api, c.token, right).ok).toBe(true)
    expect(verify(api, c.token, right)).toEqual({ ok: false, reason: 'used' })
  })

  it('rejects expired, forged and foreign tokens', () => {
    const { api, clock } = setup()
    const { c } = challenge(api)
    const other = setup({ secret: KEY_B }).api
    expect(verify(api, challenge(other).c.token, 'x')).toEqual({ ok: false, reason: 'invalid' })
    expect(verify(api, flipAt(c.token, 30), 'x')).toEqual({ ok: false, reason: 'invalid' })
    expect(verify(api, 'garbage', 'x')).toEqual({ ok: false, reason: 'invalid' })
    clock.advance(DEMO_VISION_TTL_MS + 1)
    expect(verify(api, c.token, 'x')).toEqual({ ok: false, reason: 'expired' })
  })

  it('without a long enough key, each instance seals with its own random key, and says so', () => {
    for (const key of [undefined, 'short']) {
      const warnings: string[] = []
      const warn = (m: string) => warnings.push(m)
      const a = createVisionApi({ pool, readImage, secret: key, warn })
      const b = createVisionApi({ pool, readImage, secret: key, warn })
      const c = body(a.handle({ method: 'GET', op: 'challenge', ip: IP }))
      const r = b.handle({
        method: 'POST',
        op: 'verify',
        body: { token: c.token, answer: 'x' },
        ip: IP,
      })
      expect(body(r)).toEqual({ ok: false, reason: 'invalid' })
      expect(warnings).toHaveLength(2)
      expect(warnings[0]).toContain('IMROBOT_DEMO_SECRET')
    }
    const quiet: string[] = []
    createVisionApi({ pool, readImage, secret: KEY_A, warn: (m) => quiet.push(m) })
    expect(quiet).toEqual([])
  })

  it('a challenge token is not an image link and an image link is not a challenge', () => {
    const { api } = setup()
    const { c } = challenge(api)
    expect(api.handle({ method: 'GET', op: 'image', t: c.token, ip: IP }).status).toBe(404)
    expect(verify(api, tokenOf(c.images[0].src)!, 'x')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('a small showcase set never shrinks live challenges', () => {
    let replays = 0
    const trimmed = pool.filter((e) => e.set !== 'replay' || replays++ < 1)
    const api = createVisionApi({ pool: trimmed, readImage, secret: KEY_A })
    expect(body(api.handle({ method: 'GET', op: 'challenge', ip: IP })).images).toHaveLength(3)
    expect(body(api.handle({ method: 'GET', op: 'replay', ip: IP })).images).toHaveLength(1)
  })

  it('rejects malformed bodies and unknown routes', () => {
    const { api } = setup()
    expect(api.handle({ method: 'POST', op: 'verify', body: undefined, ip: IP }).status).toBe(400)
    const long = { token: 'x', answer: 'a'.repeat(300) }
    expect(api.handle({ method: 'POST', op: 'verify', body: long, ip: IP }).status).toBe(400)
    expect(api.handle({ method: 'GET', op: 'verify', ip: IP }).status).toBe(404)
    expect(api.handle({ method: 'GET', op: 'nope', ip: IP }).status).toBe(404)
  })

  it('the showcase replay verifies with its recorded answers', () => {
    const { api } = setup()
    const { c } = challenge(api, 'replay')
    truth(api, c)
    const seen = c.images.map((im: { recorded: { answer: string } }) => im.recorded.answer)
    for (const a of seen) expect(typeof a).toBe('string')
    expect(verify(api, c.token, solveImageChallenge(c, seen))).toMatchObject({
      ok: true,
      kind: 'replay',
    })
  })

  it('the constant guess "1" (raw, or run through the pipeline) wins nothing over 1,000 challenges', () => {
    const { api } = setup({ issuePerMinute: 1e6, verifyPerMinute: 1e6 })
    let wins = 0
    for (let n = 0; n < 1_000; n++) {
      const { c } = challenge(api)
      truth(api, c)
      const guess = n % 2 ? '1' : solveImageChallenge(c, ['1', '1', '1'])
      if (verify(api, c.token, guess).ok) wins++
    }
    expect(wins).toBe(0)
  }, 60_000)
})

describe('demo vision api: throttle', () => {
  const get = (api: Api, ip = IP) => api.handle({ method: 'GET', op: 'challenge', ip })
  const post = (api: Api) =>
    api.handle({ method: 'POST', op: 'verify', body: { token: 'x', answer: 'x' }, ip: IP })

  it('caps challenges per IP per minute, then lets the IP back in', () => {
    const { api, clock } = setup({ issuePerMinute: 3 })
    for (let n = 0; n < 3; n++) expect(get(api).status).toBe(200)
    const blocked = get(api)
    expect(blocked.status).toBe(429)
    expect(blocked.headers['retry-after']).toBe('60')
    expect(get(api, '198.51.100.1').status).toBe(200)
    clock.advance(60_000)
    expect(get(api).status).toBe(200)
  })

  it('caps verify calls per IP per minute', () => {
    const { api } = setup({ verifyPerMinute: 2 })
    for (let n = 0; n < 2; n++) {
      const { c } = challenge(api)
      truth(api, c)
      expect(verify(api, c.token, 'x').reason).toBe('wrong')
    }
    expect(post(api).status).toBe(429)
  })

  it('has the documented defaults: 20 challenges and 30 answers per IP per minute', () => {
    const { api } = setup()
    for (let n = 0; n < 20; n++) expect(get(api).status).toBe(200)
    expect(get(api).status).toBe(429)
    for (let n = 0; n < 30; n++) expect(post(api).status).toBe(200)
    expect(post(api).status).toBe(429)
  })
})

describe('demo vision api: helpers and the deployed bundle', () => {
  it('acceptableInputs is the cartesian product of normalised answers', () => {
    const e = (answer: string, acceptableAnswers?: string[]) =>
      ({ answer, acceptableAnswers }) as PoolEntry
    expect(acceptableInputs([e('2', ['two']), e('ROBOT')])).toEqual([['2', 'robot']])
    expect(acceptableInputs([e('Mug', ['cup', 'mug']), e('3', ['three'])])).toEqual([
      ['mug', '3'],
      ['cup', '3'],
    ])
  })

  it('clientIp prefers the platform headers, then the socket', () => {
    expect(clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1' } })).toBe('1.2.3.4')
    expect(clientIp({ headers: { 'x-real-ip': '5.6.7.8' } })).toBe('5.6.7.8')
    expect(clientIp({ headers: {}, socket: { remoteAddress: '9.9.9.9' } })).toBe('9.9.9.9')
    expect(clientIp({ headers: {} })).toBe('unknown')
  })

  it('throttleKey groups IPv6 by /64 and unwraps IPv4-mapped addresses', () => {
    expect(throttleKey('203.0.113.7')).toBe('203.0.113.7')
    expect(throttleKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(throttleKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(throttleKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64')
    expect(throttleKey('2001:0db8:0001:0002::ffff')).toBe('2001:db8:1:2::/64')
    expect(throttleKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(throttleKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  })

  it('the Node handler throttles a whole IPv6 /64 together', async () => {
    const api = createVisionApi({ pool, readImage, secret: KEY_A, issuePerMinute: 2 })
    const handler = createNodeHandler(api)
    const status = async (ip: string) => {
      const out = { statusCode: 0 }
      await handler(
        { method: 'GET', url: '/api/vision?op=challenge', headers: { 'x-forwarded-for': ip } },
        {
          get statusCode() {
            return out.statusCode
          },
          set statusCode(v: number) {
            out.statusCode = v
          },
          setHeader: () => undefined,
          end: () => undefined,
        },
      )
      return out.statusCode
    }
    expect(await status('2001:db8:1:2::1')).toBe(200)
    expect(await status('2001:db8:1:2::2')).toBe(200)
    expect(await status('2001:db8:1:2::3')).toBe(429)
    expect(await status('2001:db8:1:3::1')).toBe(200)
  })

  it('the deployed handler works from the real pool directory', async () => {
    const handler = createVisionHandlerFromDisk(poolDir, KEY_A)
    const call = async (method: string, url: string, b?: unknown) => {
      const out = {
        statusCode: 0,
        headers: {} as Record<string, string>,
        body: '' as string | Buffer,
      }
      await handler(
        { method, url, headers: { 'x-forwarded-for': '198.51.100.9' }, body: b },
        {
          get statusCode() {
            return out.statusCode
          },
          set statusCode(v: number) {
            out.statusCode = v
          },
          setHeader: (k: string, v: string) => {
            out.headers[k] = v
          },
          end: (x?: string | Buffer) => {
            out.body = x ?? ''
          },
        },
      )
      return out
    }
    const c = JSON.parse(String((await call('GET', '/api/vision?op=challenge')).body))
    const entries: PoolEntry[] = []
    const receipts: string[] = []
    for (const im of c.images) {
      const r = await call('GET', im.src)
      expect(r.statusCode).toBe(200)
      receipts.push(r.headers[RECEIPT_HEADER])
      entries.push(bySha.get(sha(r.body as Buffer))!)
    }
    expect(receipts.every((r) => typeof r === 'string' && r.length > 20)).toBe(true)
    const answer = solveImageChallenge(
      c,
      entries.map((e) => e.answer),
    )
    const v = await call('POST', '/api/vision?op=verify', { token: c.token, answer, receipts })
    expect(JSON.parse(String(v.body))).toMatchObject({ ok: true })
  })

  it('the Node handler routes query strings and JSON bodies', async () => {
    const { api } = setup()
    const handler = createNodeHandler(api)
    const call = async (method: string, url: string, b?: unknown) => {
      const out = {
        statusCode: 0,
        headers: {} as Record<string, string>,
        body: '' as string | Buffer,
      }
      await handler(
        { method, url, headers: { 'x-forwarded-for': IP }, body: b },
        {
          get statusCode() {
            return out.statusCode
          },
          set statusCode(v: number) {
            out.statusCode = v
          },
          setHeader: (k: string, v: string) => {
            out.headers[k] = v
          },
          end: (x?: string | Buffer) => {
            out.body = x ?? ''
          },
        },
      )
      return out
    }
    const c = JSON.parse(String((await call('GET', '/api/vision?op=challenge')).body))
    const receipts: string[] = []
    for (const im of c.images) {
      const img = await call('GET', im.src)
      expect(img.statusCode).toBe(200)
      expect(img.headers['content-type']).toBe('image/webp')
      receipts.push(img.headers[RECEIPT_HEADER])
    }
    const v = await call(
      'POST',
      '/api/vision?op=verify',
      JSON.stringify({ token: c.token, answer: '1', receipts }),
    )
    expect(JSON.parse(String(v.body))).toEqual({ ok: false, reason: 'wrong' })
  })

  it('api/_lib/vision-server.mjs is the current build of demo/server/vision-api.ts', async () => {
    // @ts-expect-error -- plain ESM build script, no types
    const { bundleDemoApi, OUT_FILE } = await import('../scripts/build-demo-api.mjs')
    const fresh = (await bundleDemoApi()) as string
    const committed = readFileSync(OUT_FILE as string, 'utf8').replace(/\r\n/g, '\n')
    expect(committed === fresh, 'stale bundle: run npm run build:demo-api').toBe(true)
  })

  it('api/vision.js serves the pool from demo/server/pool and vercel.json ships it', () => {
    const fn = readFileSync(resolve(repoRoot, 'api/vision.js'), 'utf8')
    expect(fn).toContain("'demo', 'server', 'pool'")
    const vercel = JSON.parse(readFileSync(resolve(repoRoot, 'vercel.json'), 'utf8'))
    expect(vercel.functions['api/vision.js'].includeFiles).toBe('demo/server/pool/**')
    expect(vercel.outputDirectory).toBe('demo/dist')
  })
})

// Lex (1.1.0 review, finding #5): with 60 s, a person with a ready CyberChef
// recipe might finish. 1.2.0 cuts the demo window to 20 s. Measured agent
// loops (issue -> 3 images -> vision LOOK -> compute -> verify, live demo,
// 2026-11-30): claude-sonnet-5-5 p95 8.9 s, claude-opus-5-5 slowest 12.1 s.
describe('demo vision api: time window (Lex #5, since 1.2.0)', () => {
  const SONNET_P95_MS = 8_900
  const SLOWEST_AGENT_MS = 12_100

  /** Fetch the images at issue time (like an agent), answer after `waitMs`. */
  function solveAfter(waitMs: number, opts: Parameters<typeof setup>[0] = {}) {
    const { api, clock } = setup(opts)
    const { c } = challenge(api)
    const entries = truth(api, c)
    clock.advance(waitMs)
    return verify(
      api,
      c.token,
      solveImageChallenge(
        c,
        entries.map((e) => e.answer),
      ),
    )
  }

  it('the default window is 20 s', () => {
    expect(DEMO_VISION_TTL_MS).toBe(20_000)
  })

  it('an agent at the measured p95, and at the slowest measured run, still verifies', () => {
    expect(solveAfter(SONNET_P95_MS)).toMatchObject({ ok: true, elapsedMs: SONNET_P95_MS })
    expect(solveAfter(SLOWEST_AGENT_MS)).toMatchObject({ ok: true, elapsedMs: SLOWEST_AGENT_MS })
    // The last millisecond of the window still counts.
    expect(solveAfter(DEMO_VISION_TTL_MS)).toMatchObject({ ok: true })
  })

  it('the right answer after the window fails, and so do the image links', () => {
    expect(solveAfter(DEMO_VISION_TTL_MS + 1)).toEqual({ ok: false, reason: 'expired' })
    const { api, clock } = setup()
    const { c } = challenge(api)
    clock.advance(DEMO_VISION_TTL_MS + 1)
    const r = api.handle({ method: 'GET', op: 'image', t: tokenOf(c.images[0].src), ip: IP })
    expect(r.status).toBe(410)
  })

  it('ttlMs overrides the default both ways', () => {
    expect(solveAfter(45_000, { ttlMs: 60_000 })).toMatchObject({ ok: true })
    expect(solveAfter(SONNET_P95_MS, { ttlMs: 5_000 })).toEqual({ ok: false, reason: 'expired' })
  })

  it('IMROBOT_DEMO_VISION_TTL_MS: whole ms from 5 s to 5 min, anything else warns and keeps 20 s', () => {
    const warnings: string[] = []
    const warn = (m: string) => warnings.push(m)
    expect(ttlFromEnv(undefined, warn)).toBe(DEMO_VISION_TTL_MS)
    expect(ttlFromEnv('', warn)).toBe(DEMO_VISION_TTL_MS)
    expect(ttlFromEnv('30000', warn)).toBe(30_000)
    expect(ttlFromEnv(' 5000 ', warn)).toBe(5_000)
    expect(ttlFromEnv('300000', warn)).toBe(300_000)
    expect(warnings).toEqual([])
    for (const bad of ['4999', '300001', '20s', '2e4', '-1', '1.5', 'abc', '0x4e20']) {
      expect(ttlFromEnv(bad, warn)).toBe(DEMO_VISION_TTL_MS)
    }
    expect(warnings).toHaveLength(8)
    expect(warnings[0]).toContain('IMROBOT_DEMO_VISION_TTL_MS')
  })

  it('the deployed handler takes its window from the argument (the env var by default)', async () => {
    const handler = createVisionHandlerFromDisk(poolDir, KEY_A, 7_000)
    const out = { statusCode: 0, body: '' as string | Buffer }
    await handler(
      {
        method: 'GET',
        url: '/api/vision?op=challenge',
        headers: { 'x-forwarded-for': '198.51.100.8' },
      },
      {
        get statusCode() {
          return out.statusCode
        },
        set statusCode(v: number) {
          out.statusCode = v
        },
        setHeader: () => undefined,
        end: (x?: string | Buffer) => {
          out.body = x ?? ''
        },
      },
    )
    const c = JSON.parse(String(out.body))
    expect(c.expiresAt - c.issuedAt).toBe(7_000)
  })
})
