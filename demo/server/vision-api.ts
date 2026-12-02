/**
 * Server half of the #vision demo on imrobot.vercel.app (since 1.1.0).
 *
 * Deployed as ONE Vercel function: `api/vision.js` imports the bundle
 * `api/_lib/vision-server.mjs`, which `npm run build:demo-api` builds from
 * this file (test/demo-vision-api.test.ts fails when the bundle is stale).
 *
 * What the browser gets, and what it never gets:
 * - A challenge: 3 image URLs, 3 questions, a fresh seed + pipeline, an expiry
 *   and an opaque token. No answer, no pool id, no file name.
 * - Image URLs are `/api/vision?op=image&t=<sealed>`: a new AES-GCM sealed
 *   token per issue, so the same picture never has the same URL twice and a
 *   URL says nothing about which pool entry it is. Each URL works once (the
 *   page fetches it into a blob) and expires with the challenge.
 * - Each image response carries a sealed receipt (`x-imrobot-receipt`). Verify
 *   needs one receipt per image of the challenge, so an answer sent without
 *   fetching every image is refused (`reason: "unseen"`) whatever it says. The
 *   challenge JSON names each question, so without this a client that knows the
 *   public pool could answer some challenges from the questions alone.
 * - The answer check runs here. A challenge takes ONE verify call (right or
 *   wrong), then it is spent. A wrong answer is never followed by the right one.
 * - "Watch an agent" replays a real model's recorded answers. Those answers are
 *   public, so replays draw from a separate showcase set (`set: "replay"` in the
 *   pool) that live challenges never use.
 *
 * Limits, honestly (no shared store on the free tier):
 * - Tokens are stateless (sealed with IMROBOT_DEMO_SECRET; without it, a random
 *   per-instance key, so a challenge issued by one instance does not verify on
 *   another and the page just issues a fresh one).
 * - "One verify per challenge" and the per-IP throttle live in the memory of
 *   one function instance. A second instance would allow one more verify of
 *   the same token within its life (20 s by default, see DEMO_VISION_TTL_MS);
 *   the answer space (3 images, then
 *   sha256) is what makes guessing useless, the cap only stops retry loops.
 * - The pool and its ground truth are in the public repository (the demo is
 *   open source). Someone who downloads the repo can match pictures to answers.
 *   A real integration keeps its pool private; see README "AI image challenges".
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Operation } from '../../src/core/types'
import {
  IMAGE_MULTI_INPUT_FORMAT,
  buildImagePipeline,
  computeImageAnswer,
  normaliseBasic,
  normaliseVisualAnswer,
  randomHex,
  randomInt,
} from '../../src/core/image-pipeline'

/** One entry of demo/server/pool/pool.json (server-only). */
export interface PoolEntry {
  id: string
  type: 'object_count' | 'odd_one_out' | 'text_recognition' | string
  question: string
  answer: string
  acceptableAnswers?: string[]
  /** `/pool/<sha12>.webp`, relative to the pool directory. Never sent to a client. */
  file: string
  width: number
  height: number
  /** A real model's blind answer, replayed by "Watch an agent" (showcase set only). */
  recorded: { model: string; answer: string; seconds: number }
  /** `replay` = showcase set (answers public); anything else = live set. */
  set?: string
}

export type ChallengeKind = 'live' | 'replay'

export interface VisionApiOptions {
  pool: readonly PoolEntry[]
  /** Bytes of a pool image, by its `file` field. */
  readImage: (file: string) => Buffer
  /** Sealing secret; a random per-instance key when absent. */
  secret?: string
  /** Images per challenge (default 3, never more than the smaller set). */
  imagesPerChallenge?: number
  /** Challenge lifetime in ms (default {@link DEMO_VISION_TTL_MS}, 20 000). */
  ttlMs?: number
  /** Challenges one IP may take per minute (default 20). */
  issuePerMinute?: number
  /** Verify calls one IP may make per minute (default 30). */
  verifyPerMinute?: number
  /** Clock, for tests. */
  now?: () => number
  /** Where configuration warnings go (default console.warn). */
  warn?: (message: string) => void
}

export interface ApiResponse {
  status: number
  headers: Record<string, string>
  body: string | Buffer
}

/** What a challenge token carries (sealed; the client cannot read it). */
interface ChallengeClaims {
  v: 1
  /** Token type: challenge. */
  t: 'c'
  kind: ChallengeKind
  id: string
  /** Pool indices, in display order. */
  x: number[]
  seed: string
  pipeline: Operation[]
  issuedAt: number
  expiresAt: number
}

interface ImageClaims {
  v: 1
  /** Token type: image link. */
  t: 'i'
  c: string
  i: number
  expiresAt: number
}

/**
 * How long a demo image challenge lives: 20 s (60 s up to 1.1.x).
 *
 * Measured 2026-11-30 against the live demo, whole loop (issue, fetch 3 images,
 * vision LOOK with `claude -p`, compute, verify): claude-sonnet-5-5 p95 8.9 s
 * (n=20, slowest 9.1 s), claude-opus-5-5 slowest 12.1 s (n=10). An agent
 * that reads the 3 images one call at a time (recorded pool reads) needs about
 * 14.2 s at p95. A person with a ready CyberChef recipe still has to read 3
 * pictures, copy the seed, type the answers and set 2-3 random ops with their
 * arguments in the right order. That is an estimate from counting the steps,
 * not a timed person: about 24 s at best with no slip, 35-60 s in practice.
 * 20 s is under that estimated floor and over every agent run we measured.
 * docs/demo-refresh/IMAGE_POOL.md section 6 has the numbers. Override with
 * `ttlMs`, or `IMROBOT_DEMO_VISION_TTL_MS` on the deployed function.
 */
export const DEMO_VISION_TTL_MS = 20_000
/** Bounds for IMROBOT_DEMO_VISION_TTL_MS: 5 s to 5 min. */
const TTL_ENV_MIN_MS = 5_000
const TTL_ENV_MAX_MS = 300_000

/** Proof that image `i` of challenge `c` was served (sealed; sent back with the answer). */
interface ReceiptClaims {
  v: 1
  /** Token type: receipt. */
  t: 'r'
  c: string
  i: number
  expiresAt: number
}

/** Response header that carries an image's receipt. */
export const RECEIPT_HEADER = 'x-imrobot-receipt'
/** Most receipts one verify call may carry (a challenge has at most this many images). */
const MAX_RECEIPTS = 8

const MAX_TRACKED = 50_000
const WINDOW_MS = 60_000

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): ApiResponse {
  return { status, headers: { ...JSON_HEADERS, ...extra }, body: JSON.stringify(body) }
}

const b64url = (buf: Buffer) => buf.toString('base64url')

/** Every acceptable pipeline input for these entries: the cartesian product of their answers. */
export function acceptableInputs(entries: readonly PoolEntry[]): string[][] {
  let combos: string[][] = [[]]
  for (const e of entries) {
    const answers = Array.from(
      new Set([e.answer, ...(e.acceptableAnswers ?? [])].map(normaliseVisualAnswer)),
    )
    combos = combos.flatMap((prefix) => answers.map((a) => [...prefix, a]))
  }
  return combos
}

/** Sliding-window counter per key, pruned lazily (no timers in a serverless function). */
class Throttle {
  private hits = new Map<string, number[]>()
  constructor(
    private readonly max: number,
    private readonly now: () => number,
  ) {}

  allow(key: string): boolean {
    const t = this.now()
    const recent = (this.hits.get(key) ?? []).filter((h) => t - h < WINDOW_MS)
    if (recent.length >= this.max) {
      this.hits.set(key, recent)
      return false
    }
    recent.push(t)
    this.hits.set(key, recent)
    if (this.hits.size > MAX_TRACKED) this.prune(t)
    return true
  }

  private prune(t: number): void {
    for (const [k, v] of this.hits) {
      if (!v.some((h) => t - h < WINDOW_MS)) this.hits.delete(k)
    }
  }
}

export function createVisionApi(options: VisionApiOptions) {
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? DEMO_VISION_TTL_MS
  const keyed = !!options.secret && options.secret.length >= 16
  if (!keyed) {
    // Not fatal (one instance still works), but on several instances a challenge
    // issued by one is unknown to another. Say so once per cold start.
    ;(options.warn ?? console.warn)(
      `imrobot demo: IMROBOT_DEMO_SECRET is ${options.secret ? 'shorter than 16 characters' : 'not set'}; ` +
        'using a random per-instance key, so challenges only verify on the instance that issued them.',
    )
  }
  const key = createHash('sha256')
    .update('imrobot-demo-seal:v1:')
    .update(keyed ? (options.secret as string) : randomBytes(32))
    .digest()

  const sets: Record<ChallengeKind, number[]> = { live: [], replay: [] }
  options.pool.forEach((e, i) => sets[e.set === 'replay' ? 'replay' : 'live'].push(i))
  const want = Math.max(1, options.imagesPerChallenge ?? 3)
  // Each set is capped on its own: a small showcase set never shrinks live challenges.
  const perKind: Record<ChallengeKind, number> = {
    live: Math.min(want, sets.live.length),
    replay: Math.min(want, sets.replay.length),
  }
  const perChallenge = perKind.live

  const issueThrottle = new Throttle(options.issuePerMinute ?? 20, now)
  const verifyThrottle = new Throttle(options.verifyPerMinute ?? 30, now)
  /** Spent challenge ids -> expiry (one verify per challenge). */
  const spent = new Map<string, number>()
  /** Served image links (`<challenge id>:<index>`) -> expiry (each link works once). */
  const served = new Map<string, number>()
  const imageCache = new Map<string, Buffer>()

  function seal(claims: object): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const body = Buffer.concat([cipher.update(JSON.stringify(claims), 'utf8'), cipher.final()])
    return b64url(Buffer.concat([iv, body, cipher.getAuthTag()]))
  }

  function open<T>(token: unknown): T | null {
    if (typeof token !== 'string' || token.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(token)) {
      return null
    }
    const raw = Buffer.from(token, 'base64url')
    if (raw.length < 12 + 16 + 2) return null
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
      decipher.setAuthTag(raw.subarray(raw.length - 16))
      const text = Buffer.concat([
        decipher.update(raw.subarray(12, raw.length - 16)),
        decipher.final(),
      ]).toString('utf8')
      return JSON.parse(text) as T
    } catch {
      return null
    }
  }

  function pickDistinct(from: readonly number[], k: number): number[] {
    const bag = [...from]
    const out: number[] = []
    while (out.length < k && bag.length) out.push(bag.splice(randomInt(0, bag.length - 1), 1)[0])
    return out
  }

  /** Record `id` in `seen` once; false when it was already there. Bounded. */
  function markOnce(seen: Map<string, number>, id: string, expiresAt: number): boolean {
    if (seen.has(id)) return false
    if (seen.size >= MAX_TRACKED) {
      const t = now()
      for (const [k, exp] of seen) if (exp < t) seen.delete(k)
      // Still full: drop the oldest. Those are near expiry anyway.
      while (seen.size >= MAX_TRACKED) seen.delete(seen.keys().next().value as string)
    }
    seen.set(id, expiresAt)
    return true
  }

  function issue(kind: ChallengeKind, ip: string): ApiResponse {
    if (!issueThrottle.allow(ip)) {
      return json(429, { error: 'Too many challenges. Wait a minute.' }, { 'retry-after': '60' })
    }
    const indices = pickDistinct(sets[kind], perKind[kind])
    if (!indices.length) return json(503, { error: 'No images available.' })
    const issuedAt = now()
    const claims: ChallengeClaims = {
      v: 1,
      t: 'c',
      kind,
      id: randomHex(24),
      x: indices,
      seed: randomHex(16),
      pipeline: buildImagePipeline('medium'),
      issuedAt,
      expiresAt: issuedAt + ttlMs,
    }
    const images = indices.map((i) => {
      const e = options.pool[i]
      const img: Record<string, unknown> = {
        src: `/api/vision?op=image&t=${seal({ v: 1, t: 'i', c: claims.id, i, expiresAt: claims.expiresAt } satisfies ImageClaims)}`,
        width: e.width,
        height: e.height,
        question: e.question,
      }
      if (kind === 'replay') img.recorded = { ...e.recorded }
      return img
    })
    return json(200, {
      kind,
      token: seal(claims),
      seed: claims.seed,
      pipeline: claims.pipeline,
      issuedAt: claims.issuedAt,
      expiresAt: claims.expiresAt,
      inputFormat: IMAGE_MULTI_INPUT_FORMAT,
      images,
    })
  }

  function image(token: unknown): ApiResponse {
    const claims = open<ImageClaims>(token)
    const entry = claims && claims.v === 1 && claims.t === 'i' ? options.pool[claims.i] : undefined
    if (!claims || !entry) return json(404, { error: 'Unknown image.' })
    if (now() > claims.expiresAt) return json(410, { error: 'Expired.' })
    if (!markOnce(served, `${claims.c}:${claims.i}`, claims.expiresAt)) {
      return json(410, { error: 'This image link was already used.' })
    }
    let bytes = imageCache.get(entry.file)
    if (!bytes) {
      bytes = options.readImage(entry.file)
      imageCache.set(entry.file, bytes)
    }
    const receipt: ReceiptClaims = {
      v: 1,
      t: 'r',
      c: claims.c,
      i: claims.i,
      expiresAt: claims.expiresAt,
    }
    return {
      status: 200,
      headers: {
        'content-type': 'image/webp',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        [RECEIPT_HEADER]: seal(receipt),
      },
      body: bytes,
    }
  }

  function verify(body: unknown, ip: string): ApiResponse {
    if (!verifyThrottle.allow(ip)) {
      return json(429, { error: 'Too many answers. Wait a minute.' }, { 'retry-after': '60' })
    }
    const { token, answer, receipts } = (body ?? {}) as {
      token?: unknown
      answer?: unknown
      receipts?: unknown
    }
    if (typeof answer !== 'string' || answer.length > 256) {
      return json(400, { error: 'Send { token, answer, receipts }.' })
    }
    if (receipts !== undefined && (!Array.isArray(receipts) || receipts.length > MAX_RECEIPTS)) {
      return json(400, { error: 'receipts must be an array of at most 8 strings.' })
    }
    const claims = open<ChallengeClaims>(token)
    if (!claims || claims.v !== 1 || claims.t !== 'c' || !Array.isArray(claims.x)) {
      return json(200, { ok: false, reason: 'invalid' })
    }
    if (now() > claims.expiresAt) return json(200, { ok: false, reason: 'expired' })
    // Spend the challenge BEFORE comparing: one answer per challenge, right or wrong.
    if (!markOnce(spent, claims.id, claims.expiresAt))
      return json(200, { ok: false, reason: 'used' })

    const entries = claims.x.map((i) => options.pool[i])
    if (entries.some((e) => !e)) return json(200, { ok: false, reason: 'invalid' })
    // Every image of THIS challenge must have been served: no receipt, no check.
    const seen = new Set<number>()
    for (const r of (receipts as unknown[] | undefined) ?? []) {
      const rc = open<ReceiptClaims>(r)
      if (rc && rc.v === 1 && rc.t === 'r' && rc.c === claims.id) seen.add(rc.i)
    }
    if (!claims.x.every((i) => seen.has(i))) return json(200, { ok: false, reason: 'unseen' })
    const submitted = Buffer.from(normaliseBasic(answer), 'utf8')
    let ok = false
    for (const input of acceptableInputs(entries)) {
      const expected = Buffer.from(computeImageAnswer(claims.seed, claims.pipeline, input), 'utf8')
      // No early exit, constant-time compare of equal-length buffers.
      if (expected.length === submitted.length && timingSafeEqual(expected, submitted)) ok = true
    }
    return ok
      ? json(200, { ok: true, kind: claims.kind, elapsedMs: now() - claims.issuedAt })
      : json(200, { ok: false, reason: 'wrong' })
  }

  /** Route one request. `op` comes from the query string. */
  function handle(req: {
    method: string
    op: string | null
    t?: string | null
    body?: unknown
    ip: string
  }): ApiResponse {
    const method = req.method.toUpperCase()
    if (method === 'GET' && req.op === 'challenge') return issue('live', req.ip)
    if (method === 'GET' && req.op === 'replay') return issue('replay', req.ip)
    if (method === 'GET' && req.op === 'image') return image(req.t)
    if (method === 'POST' && req.op === 'verify') return verify(req.body, req.ip)
    return json(404, { error: 'Unknown route.' })
  }

  return { handle, issue, image, verify, perChallenge }
}

export type VisionApi = ReturnType<typeof createVisionApi>

// ---------------------------------------------------------------------------
// Node adapter (Vercel's Node runtime and the local e2e server)
// ---------------------------------------------------------------------------

interface NodeReq {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
  body?: unknown
  socket?: { remoteAddress?: string }
  on?: (event: string, cb: (chunk?: unknown) => void) => void
}
interface NodeRes {
  statusCode: number
  setHeader(name: string, value: string): void
  end(body?: string | Buffer): void
}

/**
 * Client IP for the throttle. On Vercel the platform sets `x-forwarded-for`
 * (left-most entry = the client) and overwrites any copy the client sent.
 * Behind another proxy, or on the local serve.mjs, that header is whatever the
 * client says, so the throttle can be dodged there; only the Vercel deploy is
 * meant to face the internet.
 */
export function clientIp(req: NodeReq): string {
  const xff = req.headers['x-forwarded-for']
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim()
  if (first) return first
  const real = req.headers['x-real-ip']
  if (typeof real === 'string' && real.trim()) return real.trim()
  return req.socket?.remoteAddress ?? 'unknown'
}

/**
 * Throttle key for an IP: IPv4 as is, IPv6 by its /64 (one subscriber usually
 * holds a whole /64, so per-address limits would be free to dodge).
 */
export function throttleKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) return mapped[1]
  if (!ip.includes(':')) return ip
  const [head, tail = ''] = ip.split('%')[0].toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = ip.includes('::') && tail ? tail.split(':') : []
  const groups = ip.includes('::')
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    : left
  return (
    groups
      .slice(0, 4)
      .map((g) => g.replace(/^0+(?=.)/, '') || '0')
      .join(':') + '::/64'
  )
}

async function readBody(req: NodeReq): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') return parse(req.body)
    if (Buffer.isBuffer(req.body)) return parse(req.body.toString('utf8'))
    return req.body
  }
  if (!req.on) return undefined
  const chunks: Buffer[] = []
  let size = 0
  await new Promise<void>((resolve, reject) => {
    req.on!('data', (c) => {
      const buf = Buffer.from(c as Buffer)
      size += buf.length
      if (size > 8192) reject(new Error('body too large'))
      else chunks.push(buf)
    })
    req.on!('end', () => resolve())
    req.on!('error', (e) => reject(e as Error))
  })
  return parse(Buffer.concat(chunks).toString('utf8'))
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function createNodeHandler(api: VisionApi) {
  return async function handler(req: NodeReq, res: NodeRes): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let body: unknown
    try {
      body = req.method?.toUpperCase() === 'POST' ? await readBody(req) : undefined
    } catch {
      body = undefined
    }
    const out = api.handle({
      method: req.method ?? 'GET',
      op: url.searchParams.get('op'),
      t: url.searchParams.get('t'),
      body,
      ip: throttleKey(clientIp(req)),
    })
    res.statusCode = out.status
    for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v)
    res.end(out.body)
  }
}

/**
 * Challenge lifetime from `IMROBOT_DEMO_VISION_TTL_MS`: whole milliseconds,
 * 5 000 to 300 000. Unset means the default; anything else is refused with a
 * warning and the default is used, so a typo never opens or closes the window.
 */
export function ttlFromEnv(
  raw: string | undefined,
  warn: (message: string) => void = console.warn,
): number {
  if (raw === undefined || raw.trim() === '') return DEMO_VISION_TTL_MS
  const ms = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN
  if (Number.isSafeInteger(ms) && ms >= TTL_ENV_MIN_MS && ms <= TTL_ENV_MAX_MS) return ms
  warn(
    `imrobot demo: IMROBOT_DEMO_VISION_TTL_MS="${raw}" is not a whole number of ms from ` +
      `${TTL_ENV_MIN_MS} to ${TTL_ENV_MAX_MS}; using ${DEMO_VISION_TTL_MS}.`,
  )
  return DEMO_VISION_TTL_MS
}

/** The deployed handler: pool and images from `poolDir` (demo/server/pool). */
export function createVisionHandlerFromDisk(
  poolDir: string,
  secret = process.env.IMROBOT_DEMO_SECRET,
  ttlMs = ttlFromEnv(process.env.IMROBOT_DEMO_VISION_TTL_MS),
) {
  const pool = JSON.parse(readFileSync(join(poolDir, 'pool.json'), 'utf8')) as PoolEntry[]
  const api = createVisionApi({
    pool,
    secret,
    ttlMs,
    readImage: (file) => readFileSync(join(poolDir, file.replace(/^\/pool\//, ''))),
  })
  return createNodeHandler(api)
}
