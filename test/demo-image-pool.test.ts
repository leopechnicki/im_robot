import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ImageChallengePool,
  solveImageChallenge,
  toPublicChallenge,
  type ImageChallengeType,
} from '../src/core/image-challenge'
import { DEMO_VISION_TTL_MS } from '../demo/server/vision-api'

// ---------------------------------------------------------------------------
// The demo's #vision pool (demo/server/pool/pool.json + *.webp, server side
// only since 1.1.0) is shipped data. Lock what the page promises about it: every image is there,
// named by its own hash, carries no metadata (the prompt = the answer), loads
// into the real pool, and the recorded agent answer the demo replays verifies.
// ---------------------------------------------------------------------------

interface Entry {
  id: string
  type: ImageChallengeType
  question: string
  answer: string
  acceptableAnswers?: string[]
  file: string
  width: number
  height: number
  recorded: { model: string; answer: string; seconds: number }
}

const repoRoot = resolve(__dirname, '..')
const poolDir = resolve(repoRoot, 'demo/server/pool')
const manifest = JSON.parse(readFileSync(resolve(poolDir, 'pool.json'), 'utf-8')) as Entry[]
/** file -> generation prompt (docs/demo-refresh/image-pool-provenance.json). */
const provenance = new Map(
  (
    JSON.parse(
      readFileSync(resolve(repoRoot, 'docs/demo-refresh/image-pool-provenance.json'), 'utf-8'),
    ) as { images: { file: string; prompt: string }[] }
  ).images.map((i) => [i.file, i.prompt]),
)

/** RIFF chunk tags of a WebP file. */
function webpChunks(buf: Buffer): string[] {
  expect(buf.subarray(0, 4).toString('latin1')).toBe('RIFF')
  expect(buf.subarray(8, 12).toString('latin1')).toBe('WEBP')
  const tags: string[] = []
  for (let i = 12; i + 8 <= buf.length; ) {
    const size = buf.readUInt32LE(i + 4)
    tags.push(buf.subarray(i, i + 4).toString('latin1'))
    i += 8 + size + (size & 1)
  }
  return tags
}

const pool = () =>
  new ImageChallengePool({
    provider: {
      type: 'static',
      images: manifest.map((e) => ({
        imageUrl: e.file,
        type: e.type,
        question: e.question,
        answer: e.answer,
        acceptableAnswers: e.acceptableAnswers,
        dimensions: { width: e.width, height: e.height },
      })),
    },
    pipeline: true,
    maxAttempts: 1,
    maxIssued: 100_000,
  })

describe('demo image pool', () => {
  it('lives on the server only: nothing under demo/public or demo/src', () => {
    expect(existsSync(resolve(repoRoot, 'demo/public/pool'))).toBe(false)
    expect(existsSync(resolve(repoRoot, 'demo/src/image-pool.json'))).toBe(false)
  })

  it('ships enough images of each open type, and the folder holds exactly the manifest', () => {
    if (manifest.length === 0) return // section is cut at build time
    expect(manifest.length).toBeGreaterThanOrEqual(12)
    const byType = (t: string) => manifest.filter((e) => e.type === t).length
    for (const t of ['object_count', 'text_recognition', 'odd_one_out']) {
      expect(byType(t)).toBeGreaterThanOrEqual(3)
    }
    const files = readdirSync(poolDir)
      .filter((f) => f.endsWith('.webp'))
      .sort()
    expect(files).toEqual(manifest.map((e) => e.file.replace('/pool/', '')).sort())
    expect([...provenance.keys()].sort()).toEqual(manifest.map((e) => e.file).sort())
    expect(new Set(manifest.map((e) => e.id)).size).toBe(manifest.length)
  })

  it.each(manifest.map((e) => [e.file, e] as const))(
    '%s: hash-named, small, metadata-free WebP',
    (_file, e) => {
      const buf = readFileSync(resolve(poolDir, e.file.replace('/pool/', '')))
      const sha = createHash('sha256').update(buf).digest('hex')
      expect(e.file).toBe(`/pool/${sha.slice(0, 12)}.webp`)
      expect(e.id).toBe(sha.slice(0, 12))
      expect(buf.length).toBeLessThanOrEqual(40_000)
      for (const tag of webpChunks(buf)) expect(['VP8 ', 'VP8L', 'VP8X', 'ALPH']).toContain(tag)
      // Neither the answer (when long enough not to occur by chance in compressed bytes)
      // nor any 12-char run of the generation prompt appears in the file.
      const bytes = buf.toString('latin1').toLowerCase()
      for (const a of [e.answer, ...(e.acceptableAnswers ?? [])]) {
        if (a.length >= 4) expect(bytes).not.toContain(a.toLowerCase())
      }
      const prompt = provenance.get(e.file)!.toLowerCase()
      expect(prompt.length).toBeGreaterThan(12)
      for (let k = 0; k + 12 <= prompt.length; k++) {
        expect(bytes).not.toContain(prompt.slice(k, k + 12))
      }
    },
  )

  it('every entry loads into the real pool and its recorded answer verifies', async () => {
    if (manifest.length === 0) return
    const p = pool()
    await p.initialize()
    const seen = new Set<string>()
    // Issue until every image came up at least once (random pick; bounded).
    for (let i = 0; i < 5_000 && seen.size < manifest.length; i++) {
      const c = p.getChallenge()!
      const entry = manifest.find((e) => e.file === c.imageUrl)!
      expect(entry).toBeDefined()
      seen.add(entry.file)
      const out = solveImageChallenge(toPublicChallenge(c), entry.recorded.answer)
      expect(p.verifyAnswer(c.id, out)).toBe(true)
    }
    expect(seen.size).toBe(manifest.length)
  })

  it('recorded replays are real, timed and fit the 20 s window', () => {
    for (const e of manifest) {
      expect(e.recorded.model).toMatch(/^claude-/)
      expect(e.recorded.seconds).toBeGreaterThan(0)
    }
    // Worst case for an agent that reads the 3 images one call at a time: the three
    // slowest recorded reads, plus the measured issue/fetch/compute/verify overhead
    // (1.5 s, live demo 2026-11-30). It must still fit (IMAGE_POOL.md section 6).
    const OVERHEAD_S = 1.5
    const slowest3 = manifest
      .map((e) => e.recorded.seconds)
      .sort((a, b) => b - a)
      .slice(0, 3)
      .reduce((a, b) => a + b, 0)
    expect(slowest3 + OVERHEAD_S).toBeLessThanOrEqual(DEMO_VISION_TTL_MS / 1000)
  })
})
