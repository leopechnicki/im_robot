// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { solveImageChallenge } from '../src/core/image-challenge'

// ---------------------------------------------------------------------------
// The deployed Vercel function itself (api/vision.js), not its TypeScript
// source: the bundled ./_lib/vision-server.mjs, the pool path it builds from
// process.cwd(), and the routes Vercel sends it. demo-vision-api.test.ts
// covers demo/server/vision-api.ts; nothing ran this file before the release
// gate (crew/data/imrobot_cicd_gate/audit.md).
// ---------------------------------------------------------------------------

type Handler = (req: unknown, res: unknown) => Promise<void>

interface PoolEntry {
  file: string
  answer: string
}

const repoRoot = resolve(__dirname, '..')
const poolDir = resolve(repoRoot, 'demo/server/pool')
const pool = JSON.parse(readFileSync(resolve(poolDir, 'pool.json'), 'utf8')) as PoolEntry[]
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const bySha = new Map(
  pool.map((e) => [sha(readFileSync(resolve(poolDir, e.file.replace(/^\/pool\//, '')))), e]),
)

let handler: Handler
const savedCwd = process.cwd()
const savedSecret = process.env.IMROBOT_DEMO_SECRET

beforeAll(async () => {
  // Vercel runs the function with the project root as cwd.
  process.chdir(repoRoot)
  process.env.IMROBOT_DEMO_SECRET = 'c'.repeat(32) // throwaway test key, never deployed
  const mod = (await import(pathToFileURL(resolve(repoRoot, 'api/vision.js')).href)) as {
    default: Handler
  }
  handler = mod.default
})

afterAll(() => {
  process.chdir(savedCwd)
  if (savedSecret === undefined) delete process.env.IMROBOT_DEMO_SECRET
  else process.env.IMROBOT_DEMO_SECRET = savedSecret
})

async function call(method: string, url: string, body?: unknown, ip = '192.0.2.44') {
  const out = { statusCode: 0, headers: {} as Record<string, string>, body: '' as string | Buffer }
  await handler(
    { method, url, headers: { 'x-forwarded-for': ip }, body },
    {
      get statusCode() {
        return out.statusCode
      },
      set statusCode(v: number) {
        out.statusCode = v
      },
      setHeader: (k: string, v: string) => {
        out.headers[k.toLowerCase()] = v
      },
      end: (x?: string | Buffer) => {
        out.body = x ?? ''
      },
    },
  )
  return out
}

describe('api/vision.js (Vercel entry)', () => {
  it('exports a request handler', () => {
    expect(typeof handler).toBe('function')
  })

  it('serves a challenge, its images and verifies the right answer once', async () => {
    const ch = await call('GET', '/api/vision?op=challenge')
    expect(ch.statusCode).toBe(200)
    const c = JSON.parse(String(ch.body))
    expect(Array.isArray(c.images)).toBe(true)
    expect(c.images.length).toBeGreaterThan(0)
    // The client view carries no answer material.
    expect(JSON.stringify(c)).not.toMatch(/"answer"|acceptableAnswers|visualAnswer/)

    const entries: PoolEntry[] = []
    // Each image response carries a sealed receipt; verify refuses an answer
    // without one per image (reason "unseen").
    const receipts: string[] = []
    for (const im of c.images) {
      const r = await call('GET', im.src)
      expect(r.statusCode).toBe(200)
      expect(typeof r.headers['x-imrobot-receipt']).toBe('string')
      receipts.push(r.headers['x-imrobot-receipt'])
      const e = bySha.get(sha(r.body as Buffer))
      expect(e, 'served image is from demo/server/pool').toBeDefined()
      entries.push(e!)
    }
    const answer = solveImageChallenge(
      c,
      entries.map((e) => e.answer),
    )
    const ok = await call('POST', '/api/vision?op=verify', { token: c.token, answer, receipts })
    expect(JSON.parse(String(ok.body))).toMatchObject({ ok: true })

    const again = await call('POST', '/api/vision?op=verify', { token: c.token, answer, receipts })
    expect(JSON.parse(String(again.body)).ok).not.toBe(true)
  })

  it('rejects an unknown route', async () => {
    const r = await call('GET', '/api/vision?op=nope')
    expect(r.statusCode).toBeGreaterThanOrEqual(400)
  })
})
