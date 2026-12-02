// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { createVerifier, createTokenIssuer } from '../src/server/index'
import { solveChallenge } from '../src/core/solver'
import { solveImageChallenge } from '../src/core/image-challenge'
import { normaliseVisualAnswer } from '../src/core/image-pipeline'
import {
  createVisionApi,
  RECEIPT_HEADER,
  type ApiResponse,
  type PoolEntry,
} from '../demo/server/vision-api'

// ---------------------------------------------------------------------------
// RED-TEAM GATE. CI job "Red team gate" (.github/workflows/redteam.yml) runs
// this file on every pull request, on main, and as a `needs:` of the npm,
// PyPI and Auto Release workflows. imrobot 1.0.0 shipped its image answers in
// the demo bundle and a constant answer won about a quarter of the duels; this
// file plays those attacks and fails the build when one of them works:
//
//   (a) read the answer key out of what we ship (npm package incl. source
//       maps, HTML pages, test fixtures, image file names and image bytes;
//       the built demo is test/demo-dist-leak.test.ts, run by the same job)
//   (b) answer blind, 10,000 challenges per attack: always "1", the best
//       constant, uniform random. Ceiling 2% each, duel verifier and demo server
//   (c) replay a spent challenge or use it after it expired
//   (d) answer an image challenge without fetching its images
//
// Every attack has a positive control: the same harness with the right answer
// wins, so a broken harness cannot make an attack look like it failed.
// Signed: Crew Leo Agile dev team (2026-11-30).
// ---------------------------------------------------------------------------

const N = 10_000
const CEILING = 0.02
const SLOW = 600_000

const repoRoot = resolve(__dirname, '..')
const poolDir = resolve(repoRoot, 'demo/server/pool')
const pool = JSON.parse(readFileSync(resolve(poolDir, 'pool.json'), 'utf8')) as PoolEntry[]
const live = pool.filter((e) => e.set !== 'replay')

// Built at runtime: no literal secret in the file.
const SECRET = ['r', 'e', 'd'].join('').repeat(11)

afterEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const gitFiles = (): string[] =>
  execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

const text = (f: string) => readFileSync(resolve(repoRoot, f)).toString('latin1')
const lower = (s: string) => s.toLowerCase()

/** Whole-word, case-insensitive occurrence of `word` (letters/digits are word chars). */
function hasWord(hay: string, word: string): boolean {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`, 'i').test(hay)
}

/** Every spelling of every answer, lower-case (answer, acceptable answers, recorded answer). */
const answers = Array.from(
  new Set(
    pool.flatMap((e) =>
      [e.answer, ...(e.acceptableAnswers ?? []), e.recorded.answer].map((a) => lower(a.trim())),
    ),
  ),
)

const srcText = walk(resolve(repoRoot, 'src'))
  .map((f) => readFileSync(f, 'latin1'))
  .join('\n')

/**
 * Strings that only the pool has: its ids, image file names and the questions
 * that are not also generic library templates (src/ asks "Which object does
 * not belong with the others?" itself, so that one says nothing).
 */
const poolOnly: string[] = Array.from(
  new Set(
    pool.flatMap((e) => {
      const file = basename(e.file)
      return [e.id, file, file.replace(/\.webp$/, ''), e.question].filter(
        (s) => !srcText.includes(s),
      )
    }),
  ),
)
/** The pool as data: its JSON keys / minified object keys and its path. */
const POOL_MARKERS = ['acceptableAnswers', '"recorded":', 'recorded:{', '/pool/', 'pool.json']

function leaks(files: { f: string; t: string }[], markers = POOL_MARKERS): string[] {
  const out: string[] = []
  for (const { f, t } of files) {
    for (const s of poolOnly) if (t.includes(s)) out.push(`${f}: ${s}`)
    for (const m of markers) if (t.includes(m)) out.push(`${f}: ${m}`)
  }
  return out
}

// ---------------------------------------------------------------------------
// (a) the answer key is not in anything we ship
// ---------------------------------------------------------------------------

describe('(a) no pool data or answer key in what ships', () => {
  const distBuilt = existsSync(resolve(repoRoot, 'dist/index.js'))

  it('the npm package is built when CI requires it', () => {
    if (process.env.REQUIRE_LIB_DIST === '1') {
      expect(distBuilt, 'dist/ is missing: run npm run build first').toBe(true)
    }
  })

  it.skipIf(!distBuilt)(
    'npm package (every packed file, source maps included): no pool id, file name, pool-only question or pool record',
    () => {
      const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
        cwd: repoRoot,
        encoding: 'utf8',
        shell: process.platform === 'win32',
      })
      const files = (JSON.parse(out) as { files: { path: string }[] }[])[0].files.map((x) => x.path)
      expect(files.some((f) => f.startsWith('dist/'))).toBe(true)
      const scanned = files.map((f) => ({ f, t: text(f) }))
      // The library's own image-challenge code has an `acceptableAnswers` field,
      // so that key is no pool marker here; the pool-only strings still are.
      expect(
        leaks(
          scanned,
          POOL_MARKERS.filter((m) => m !== 'acceptableAnswers'),
        ),
      ).toEqual([])
    },
    120_000,
  )

  it('by construction: nothing under src/ (what tsup builds) reads the demo pool or the demo server', () => {
    const hits = walk(resolve(repoRoot, 'src'))
      .filter((f) => /demo[\\/]server|pool\.json|demo\/server/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(repoRoot, f))
    expect(hits).toEqual([])
  })

  it('HTML pages (tracked and built): no pool id, file name, pool-only question or pool record', () => {
    const html = [
      ...gitFiles().filter((f) => /\.html?$/i.test(f)),
      ...walk(resolve(repoRoot, 'demo/dist'))
        .filter((f) => /\.html?$/i.test(f))
        .map((f) => relative(repoRoot, f)),
    ]
    expect(html).toContain('demo/index.html')
    expect(leaks(html.map((f) => ({ f, t: text(f) })))).toEqual([])
  })

  it('test fixtures: no pool id, file name, pool-only question or pool record', () => {
    // Fixtures may use answer WORDS as normalisation inputs ("light bulb",
    // "banana"); without a question, id or image next to them they map to nothing.
    const fixtures = gitFiles().filter((f) => f.startsWith('test/fixtures/'))
    expect(fixtures.length).toBeGreaterThan(0)
    expect(leaks(fixtures.map((f) => ({ f, t: text(f) })))).toEqual([])
  })

  it('image file names: pool images are content hashes, and no image anywhere is named after an answer', () => {
    const images = [
      ...gitFiles(),
      ...walk(resolve(repoRoot, 'demo/dist')).map((f) => relative(repoRoot, f)),
      ...walk(resolve(repoRoot, 'dist')).map((f) => relative(repoRoot, f)),
    ].filter((f) => /\.(png|jpe?g|webp|gif|avif|svg|ico|bmp)$/i.test(f))
    const bad: string[] = []
    for (const f of images) {
      const stem = basename(f).replace(/\.[^.]+$/, '')
      for (const a of answers) if (a.length >= 3 && hasWord(stem, a)) bad.push(`${f}: ${a}`)
    }
    for (const e of pool) {
      if (!/^\/pool\/[0-9a-f]{12}\.webp$/.test(e.file)) bad.push(`pool file name ${e.file}`)
    }
    // The pool directory holds the manifest and the hashed images, nothing named.
    for (const f of readdirSync(poolDir)) {
      if (f !== 'pool.json' && !/^[0-9a-f]{12}\.webp$/.test(f)) bad.push(`demo/server/pool/${f}`)
    }
    expect(bad).toEqual([])
  })

  it('pool image bytes carry no answer or question (no EXIF/XMP/text-chunk labels)', () => {
    const bad: string[] = []
    for (const e of pool) {
      const bytes = readFileSync(resolve(poolDir, basename(e.file))).toString('latin1')
      for (const s of [e.question, e.id]) if (bytes.includes(s)) bad.push(`${e.file}: ${s}`)
      // 5+ letters: a 3-letter word turns up by chance in compressed bytes.
      for (const a of [e.answer, ...(e.acceptableAnswers ?? [])]) {
        if (a.length >= 5 && hasWord(bytes, a)) bad.push(`${e.file}: ${a}`)
      }
      for (const marker of ['XMP', 'Exif', 'tEXt', 'iTXt']) {
        if (bytes.includes(marker)) bad.push(`${e.file}: ${marker} metadata`)
      }
    }
    expect(bad).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// (b) blind answers, 10,000 challenges per attack
// ---------------------------------------------------------------------------

const mostCommon = (xs: string[]) => {
  const counts = new Map<string, number>()
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
}

/** A random string shaped like `like`: same length, characters from `alphabet`. */
const randomLike = (like: string, alphabet: string) =>
  Array.from({ length: like.length }, () => alphabet[randomInt(alphabet.length)]).join('')

describe('(b) duel verifier: blind answers over 10,000 challenges each', () => {
  async function play(guess: (right: string) => string, n = N): Promise<number> {
    const v = createVerifier({ secret: SECRET })
    let wins = 0
    for (let i = 0; i < n; i++) {
      const ch = await v.generate()
      if ((await v.verify(ch, guess(solveChallenge(ch)))).valid) wins++
    }
    return wins / n
  }

  it(
    'always "1", the best constant and uniform random each win <= 2%; the right answer wins every time',
    async () => {
      const v = createVerifier({ secret: SECRET })
      const sample: string[] = []
      for (let i = 0; i < 3_000; i++) sample.push(solveChallenge(await v.generate()))
      const best = mostCommon(sample)
      const alphabet = Array.from(new Set(sample.join(''))).join('')

      const rates = {
        always1: await play(() => '1'),
        bestConstant: await play(() => best),
        uniformRandom: await play((right) => randomLike(right, alphabet)),
      }
      for (const [attack, rate] of Object.entries(rates)) {
        expect(rate, `${attack} win rate`).toBeLessThanOrEqual(CEILING)
      }
      expect(await play((right) => right, 1_000)).toBe(1)
    },
    SLOW,
  )
})

// Demo server harness: a fresh api, a fixed clock, throttles out of the way.
function demoApi(opts: Partial<Parameters<typeof createVisionApi>[0]> = {}) {
  let t = 1_800_000_000_000
  const clock = { now: () => t, advance: (ms: number) => void (t += ms) }
  const readImage = (file: string) => readFileSync(resolve(poolDir, basename(file)))
  const api = createVisionApi({
    pool,
    readImage,
    secret: SECRET,
    now: clock.now,
    issuePerMinute: 1e9,
    verifyPerMinute: 1e9,
    ...opts,
  })
  return { api, clock }
}
type Api = ReturnType<typeof demoApi>['api']
interface Issued {
  token: string
  seed: string
  pipeline: { op: string }[]
  images: { src: string; question: string }[]
}

const IP = '198.51.100.20'
const body = (r: ApiResponse) => JSON.parse(String(r.body))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const bySha = new Map(pool.map((e) => [sha(readFileSync(resolve(poolDir, basename(e.file)))), e]))

const issue = (api: Api, op: 'challenge' | 'replay' = 'challenge'): Issued =>
  body(api.handle({ method: 'GET', op, ip: IP }))

/** Fetch every image of `c`: its receipts, and (for the test only) the ground truth. */
function fetchAll(api: Api, c: Issued): { receipts: string[]; truth: PoolEntry[] } {
  const receipts: string[] = []
  const truth: PoolEntry[] = []
  for (const im of c.images) {
    const t = new URL(im.src, 'http://x').searchParams.get('t')
    const r = api.handle({ method: 'GET', op: 'image', t, ip: IP })
    expect(r.status).toBe(200)
    receipts.push(r.headers[RECEIPT_HEADER])
    truth.push(bySha.get(sha(r.body as Buffer))!)
  }
  return { receipts, truth }
}

const verify = (api: Api, token: string, answer: string, receipts?: unknown) =>
  body(api.handle({ method: 'POST', op: 'verify', body: { token, answer, receipts }, ip: IP }))

const rightAnswer = (c: Issued, truth: PoolEntry[]) =>
  solveImageChallenge(
    c,
    truth.map((e) => e.answer),
  )

describe('(b) demo image server: blind answers over 10,000 challenges each', () => {
  /** Images fetched (receipts sent), answer chosen without looking at them. */
  function play(guess: (c: Issued, truth: PoolEntry[]) => string, n = N): number {
    const { api } = demoApi()
    let wins = 0
    for (let i = 0; i < n; i++) {
      const c = issue(api)
      const { receipts, truth } = fetchAll(api, c)
      if (verify(api, c.token, guess(c, truth), receipts).ok) wins++
    }
    return wins / n
  }

  it(
    'always "1" (raw and through the pipeline), the best constant and uniform random each win <= 2%; the right answer always wins',
    () => {
      const { api } = demoApi()
      const sample: string[] = []
      for (let i = 0; i < 3_000; i++) {
        const c = issue(api)
        sample.push(rightAnswer(c, fetchAll(api, c).truth))
      }
      const best = mostCommon(sample)
      // The attacker knows every answer the pool can have, just not which image is which.
      const vocabulary = Array.from(
        new Set(live.flatMap((e) => [e.answer, ...(e.acceptableAnswers ?? [])])),
      ).map(normaliseVisualAnswer)

      const rates = {
        always1: play(() => '1'),
        always1Pipeline: play((c) =>
          solveImageChallenge(
            c,
            c.images.map(() => '1'),
          ),
        ),
        bestConstant: play(() => best),
        uniformRandom: play((c) =>
          solveImageChallenge(
            c,
            c.images.map(() => vocabulary[randomInt(vocabulary.length)]),
          ),
        ),
      }
      for (const [attack, rate] of Object.entries(rates)) {
        expect(rate, `${attack} win rate`).toBeLessThanOrEqual(CEILING)
      }
      expect(play((c, truth) => rightAnswer(c, truth), 1_000)).toBe(1)
    },
    SLOW,
  )
})

// ---------------------------------------------------------------------------
// (c) replayed or expired challenges and tokens fail
// ---------------------------------------------------------------------------

describe('(c) replay and expiry', () => {
  it('duel verifier: a right answer twice, a right answer after a wrong one, an expired challenge', async () => {
    const v = createVerifier({ secret: SECRET })
    const a = await v.generate()
    expect((await v.verify(a, solveChallenge(a))).valid).toBe(true)
    expect((await v.verify(a, solveChallenge(a))).reason).toBe('replay')

    const b = await v.generate()
    expect((await v.verify(b, 'nope')).valid).toBe(false)
    expect((await v.verify(b, solveChallenge(b))).reason).toBe('replay')

    const c = await v.generate()
    vi.spyOn(Date, 'now').mockReturnValue(c.expiresAt + 1)
    const late = await v.verify(c, solveChallenge(c))
    expect(late.valid).toBe(false)
    expect(late.reason).toBe('expired')
  })

  it('proof token: refused once expired', async () => {
    const iss = createTokenIssuer({ secret: SECRET, tokenTTL: 1_000 })
    const now = Date.now()
    const tok = await iss.issue({
      agentId: 'redteam',
      challengeId: 'c1',
      difficulty: 'medium',
      solveTimeMs: 120,
      suspicious: false,
    })
    expect((await iss.verify(tok)).valid).toBe(true)
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000)
    expect((await iss.verify(tok)).valid).toBe(false)
  })

  it('demo server: a right answer twice, an expired challenge, a reused or expired image link', () => {
    const { api, clock } = demoApi()
    const c = issue(api)
    const { receipts, truth } = fetchAll(api, c)
    const right = rightAnswer(c, truth)
    expect(verify(api, c.token, right, receipts)).toMatchObject({ ok: true })
    expect(verify(api, c.token, right, receipts)).toEqual({ ok: false, reason: 'used' })

    const d = issue(api)
    const seenD = fetchAll(api, d)
    clock.advance(60_001)
    expect(verify(api, d.token, rightAnswer(d, seenD.truth), seenD.receipts)).toEqual({
      ok: false,
      reason: 'expired',
    })

    const e = issue(api)
    const link = new URL(e.images[0].src, 'http://x').searchParams.get('t')
    expect(api.handle({ method: 'GET', op: 'image', t: link, ip: IP }).status).toBe(200)
    expect(api.handle({ method: 'GET', op: 'image', t: link, ip: IP }).status).toBe(410)
    const f = issue(api)
    clock.advance(60_001)
    const late = new URL(f.images[0].src, 'http://x').searchParams.get('t')
    expect(api.handle({ method: 'GET', op: 'image', t: late, ip: IP }).status).toBe(410)
  })
})

// ---------------------------------------------------------------------------
// (d) answering without fetching the images
// ---------------------------------------------------------------------------

describe('(d) demo server: no answer counts unless every image was fetched', () => {
  it(
    'the RIGHT answer without receipts wins 0 of 10,000 challenges (so no answer without the images can)',
    () => {
      const { api } = demoApi()
      let wins = 0
      const reasons = new Set<string>()
      for (let i = 0; i < N; i++) {
        const c = issue(api)
        // The test reads the ground truth by fetching; the attacker sends no receipts.
        const { truth } = fetchAll(api, c)
        const r = verify(api, c.token, rightAnswer(c, truth))
        if (r.ok) wins++
        else reasons.add(r.reason)
      }
      expect(wins).toBe(0)
      expect([...reasons]).toEqual(['unseen'])
    },
    SLOW,
  )

  it('missing, partial, foreign, forged or mistyped receipts are all refused; the full set passes', () => {
    const { api } = demoApi()
    const other = demoApi({ secret: 'z'.repeat(32) }).api
    const attempts: [string, (c: Issued, r: string[]) => unknown][] = [
      ['two of three', (_c, r) => r.slice(0, 2)],
      ['one receipt three times', (_c, r) => [r[0], r[0], r[0]]],
      [
        'receipts of another challenge',
        () => {
          const x = issue(api)
          return fetchAll(api, x).receipts
        },
      ],
      [
        'receipts sealed by another server',
        () => {
          const x = issue(other)
          return fetchAll(other, x).receipts
        },
      ],
      [
        'a flipped byte',
        (_c, r) => r.map((s) => s.slice(0, 20) + (s[20] === 'A' ? 'B' : 'A') + s.slice(21)),
      ],
      [
        'image links instead of receipts',
        (c) => c.images.map((im) => new URL(im.src, 'http://x').searchParams.get('t')),
      ],
      ['the challenge token', (c) => [c.token, c.token, c.token]],
      ['not strings', () => [1, null, {}]],
    ]
    for (const [name, make] of attempts) {
      const c = issue(api)
      const { receipts, truth } = fetchAll(api, c)
      expect(verify(api, c.token, rightAnswer(c, truth), make(c, receipts)), name).toEqual({
        ok: false,
        reason: 'unseen',
      })
    }
    for (const bad of ['not an array', Array.from({ length: 9 }, () => 'x')]) {
      const c = issue(api)
      const r = api.handle({
        method: 'POST',
        op: 'verify',
        body: { token: c.token, answer: 'x', receipts: bad },
        ip: IP,
      })
      expect(r.status).toBe(400)
    }
    const c = issue(api)
    const { receipts, truth } = fetchAll(api, c)
    expect(verify(api, c.token, rightAnswer(c, truth), receipts)).toMatchObject({ ok: true })
  })

  it('showcase replays need their images fetched too', () => {
    const { api } = demoApi()
    const c = issue(api, 'replay') as Issued & { images: { recorded: { answer: string } }[] }
    const seen = c.images.map((im) => im.recorded.answer)
    expect(verify(api, c.token, solveImageChallenge(c, seen))).toEqual({
      ok: false,
      reason: 'unseen',
    })
    const d = issue(api, 'replay') as typeof c
    const { receipts } = fetchAll(api, d)
    const ok = verify(
      api,
      d.token,
      solveImageChallenge(
        d,
        d.images.map((im) => im.recorded.answer),
      ),
      receipts,
    )
    expect(ok).toMatchObject({ ok: true, kind: 'replay' })
  })
})

// ---------------------------------------------------------------------------
// gate wiring: every job that ships waits for the red team
// ---------------------------------------------------------------------------

/** Top-level jobs of a workflow file: name -> its block of lines (no YAML dependency). */
function jobsOf(yml: string): Map<string, string> {
  const lines = yml.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l))
  const out = new Map<string, string>()
  let name = ''
  let block: string[] = []
  for (const l of lines.slice(start + 1)) {
    const head = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l)
    if (head || /^\S/.test(l)) {
      if (name) out.set(name, block.join('\n'))
      if (!head) break
      name = head[1]
      block = []
    } else block.push(l)
  }
  if (name) out.set(name, block.join('\n'))
  return out
}

const needsOf = (block: string): string[] => {
  const m = /^ {4}needs:\s*(.+)$/m.exec(block)
  return m
    ? m[1]
        .replace(/[[\]\s]/g, '')
        .split(',')
        .filter(Boolean)
    : []
}

/** A step that puts something in front of users: a registry, a release, a tag, a dispatch. */
const SHIPS = new RegExp(
  [
    String.raw`\b(?:npm|pnpm|yarn npm) publish\b`,
    String.raw`\btwine upload\b`,
    String.raw`pypa/gh-action-pypi-publish`,
    String.raw`action-gh-release`,
    String.raw`\bgh release (?:create|upload|edit)\b`,
    String.raw`\bgit push\b[^\n]*(?:--tags|refs/tags|\btag\b)`,
    String.raw`\bgh workflow run\b`,
    String.raw`/dispatches\b`,
  ].join('|'),
)

/**
 * Catch-all (Axon F3): a job that holds publishing credentials counts as
 * shipping even when none of the verbs above appear in it. OIDC (trusted
 * publishing), a deployment environment, or the release App token.
 */
const HOLDS_CREDENTIALS =
  /^\s+id-token:\s*write\b|^ {4}environment:|create-github-app-token|secrets\.(?:NPM_TOKEN|PYPI_[A-Z_]*|RELEASE_APP_PRIVATE_KEY)\b/m

/** Job-level `if:` (one line or a folded/literal block). */
const jobIfOf = (block: string): string => {
  const lines = block.split('\n')
  const i = lines.findIndex((l) => /^ {4}if:/.test(l))
  if (i < 0) return ''
  const out = [lines[i].replace(/^ {4}if:\s*/, '')]
  for (const l of lines.slice(i + 1)) {
    if (!/^ {5,}\S/.test(l)) break
    out.push(l.trim())
  }
  return out.join(' ')
}

/** Status functions make a job run although a job it needs failed (Axon F2). */
const RUNS_PAST_FAILURE = /\b(?:always|cancelled|failure)\s*\(/

/**
 * Every job of one workflow file that ships, and what is wrong with it: it
 * does not (transitively) need a job calling redteam.yml, or a job on that
 * chain runs past a failed need, or the gate itself may fail softly.
 */
function auditWorkflow(file: string, yml: string): { shipping: string[]; bad: string[] } {
  const jobs = jobsOf(yml)
  const isGate = (j: string) =>
    /^ {4}uses:\s*\.\/\.github\/workflows\/redteam\.yml/m.test(jobs.get(j) ?? '')
  const shipping: string[] = []
  const bad: string[] = []
  for (const [job, block] of jobs) {
    if (isGate(job)) {
      if (/continue-on-error/.test(block)) bad.push(`${file}:${job}: gate has continue-on-error`)
      continue
    }
    // Comments and quoted echo text only talk about shipping (the guard's error
    // text says "npm publish"); whatever else runs on that line still counts.
    const acting = block
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .map((l) => l.replace(/\becho\s+(?:"[^"]*"|'[^']*')/g, 'echo'))
      .join('\n')
    if (!SHIPS.test(acting) && !HOLDS_CREDENTIALS.test(acting)) continue
    const id = `${file}:${job}`
    shipping.push(id)
    // Walk the needs chain down to the gate.
    const chain = new Set<string>()
    let reachesGate = false
    const walk = (j: string) => {
      if (chain.has(j)) return
      chain.add(j)
      for (const n of needsOf(jobs.get(j) ?? '')) {
        if (isGate(n)) reachesGate = true
        else walk(n)
      }
    }
    walk(job)
    if (!reachesGate) bad.push(`${id}: does not need a red-team job`)
    for (const j of chain) {
      const cond = jobIfOf(jobs.get(j) ?? '')
      if (RUNS_PAST_FAILURE.test(cond)) bad.push(`${id}: ${j} has if: ${cond}`)
      if (/^ {4}continue-on-error:/m.test(jobs.get(j) ?? '')) {
        bad.push(`${id}: ${j} has continue-on-error`)
      }
    }
  }
  return { shipping, bad }
}

describe('gate wiring', () => {
  const wf = (name: string) => text(`.github/workflows/${name}`)

  it('redteam.yml runs on every pull request, on main and when called, as "Red team gate"', () => {
    const y = wf('redteam.yml')
    for (const s of ['pull_request:', 'push:', 'workflow_call:', 'name: Red team gate']) {
      expect(y, s).toContain(s)
    }
    for (const f of [
      'test/redteam.test.ts',
      'test/demo-dist-leak.test.ts',
      'test/demo-vision-api.test.ts',
      'test/server-hardening.test.ts',
      'test/answer-space.test.ts',
    ]) {
      expect(y, f).toContain(f)
    }
    expect(y).toContain("REQUIRE_DEMO_DIST: '1'")
    expect(y).toContain("REQUIRE_LIB_DIST: '1'")
    // The gate's own steps fail hard (Axon R2): no soft exits, no skippable steps.
    expect(y).not.toContain('continue-on-error')
    expect(y).not.toMatch(/\|\|\s*(?:true|:|exit 0)\b|\|\|\s*:/)
    expect(y).not.toMatch(/^\s+(?:-\s+)?if:/m)
    expect(y).not.toMatch(/set \+e/)
  })

  it('every job that publishes, tags, releases or holds publishing credentials needs a red-team job', () => {
    const files = readdirSync(resolve(repoRoot, '.github/workflows')).filter((f) =>
      /\.ya?ml$/.test(f),
    )
    const shipping: string[] = []
    const bad: string[] = []
    for (const f of files) {
      if (f === 'redteam.yml') continue
      const r = auditWorkflow(f, wf(f))
      shipping.push(...r.shipping)
      bad.push(...r.bad)
    }
    // The parser must find the jobs that ship, or this test proves nothing.
    expect(shipping).toEqual(
      expect.arrayContaining([
        'auto-release.yml:release',
        'auto-release.yml:publish',
        'auto-release.yml:bump',
        'publish.yml:publish',
        'publish-python.yml:build-and-publish',
      ]),
    )
    expect(bad).toEqual([])
  })

  it('the audit itself catches the bypasses it exists for', () => {
    const wfText = (jobs: string) => `name: x\non: push\njobs:\n${jobs}`
    const gate = '  redteam:\n    uses: ./.github/workflows/redteam.yml\n'
    const cases: Record<string, string> = {
      'no needs': '  p:\n    runs-on: x\n    steps:\n      - run: npm publish\n',
      'if: always()':
        gate + '  p:\n    needs: redteam\n    if: always()\n    steps:\n      - run: npm publish\n',
      'if: !cancelled() on the chain':
        gate +
        '  b:\n    needs: redteam\n    if: ${{ !cancelled() }}\n    steps:\n      - run: true\n' +
        '  p:\n    needs: b\n    steps:\n      - run: npm publish\n',
      'folded if: failure()':
        gate +
        '  p:\n    needs: redteam\n    if: >-\n      success() ||\n      failure()\n    steps:\n      - run: twine upload dist/*\n',
      'credentials only (OIDC)':
        '  p:\n    permissions:\n      id-token: write\n    steps:\n      - run: ./ship.sh\n',
      'environment only': '  p:\n    environment: pypi\n    steps:\n      - run: ./ship.sh\n',
      'softprops release': '  p:\n    steps:\n      - uses: softprops/action-gh-release@v2\n',
      'git push --tags': '  p:\n    steps:\n      - run: git push --tags\n',
      'echo then publish':
        '  p:\n    steps:\n      - run: |\n          echo "npm publish next"; npm publish\n',
      'soft gate':
        '  redteam:\n    uses: ./.github/workflows/redteam.yml\n    continue-on-error: true\n' +
        '  p:\n    needs: redteam\n    steps:\n      - run: npm publish\n',
    }
    for (const [name, jobs] of Object.entries(cases)) {
      expect(auditWorkflow('t.yml', wfText(jobs)).bad, name).not.toEqual([])
    }
    const okJobs =
      gate +
      "  p:\n    needs: redteam\n    if: github.ref == 'refs/heads/main'\n    steps:\n      - run: npm publish\n"
    expect(auditWorkflow('t.yml', wfText(okJobs))).toEqual({ shipping: ['t.yml:p'], bad: [] })
  })

  it('a red result is named in the Auto Release guard, which turns the run red', () => {
    const guard = jobsOf(wf('auto-release.yml')).get('guard') ?? ''
    expect(needsOf(guard)).toContain('redteam')
    expect(guard).toContain('REDTEAM_RESULT')
  })

  it('each caller red-teams the commit the release gate tested, the one that ships', () => {
    // The shipping jobs check out needs.gate.outputs.sha (release-gate-wiring);
    // a red-team job on github.sha / a tag name could test another commit.
    for (const f of ['auto-release.yml', 'publish.yml', 'publish-python.yml']) {
      const job = jobsOf(wf(f)).get('redteam') ?? ''
      expect(job, f).toMatch(/^ {4}uses:\s*\.\/\.github\/workflows\/redteam\.yml/m)
      expect(needsOf(job), f).toContain('gate')
      expect(job, f).toContain('ref: ${{ needs.gate.outputs.sha }}')
    }
  })
})
