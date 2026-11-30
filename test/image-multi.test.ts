// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ImageChallengePool,
  IMAGE_CHALLENGE_TEMPLATES,
  toPublicChallenge,
  solveImageChallenge,
  MAX_ANSWER_COMBINATIONS,
  type ImageChallengePoolConfig,
} from '../src/core/image-challenge'
import { IMAGE_MULTI_INPUT_FORMAT, joinVisualAnswers } from '../src/core/image-pipeline'

// ---------------------------------------------------------------------------
// 1.1.0: multi-image pipeline mode and the blind-guess rate (Lex review #1).
// An agent that never looks at the image can still guess the visual answer
// and run the public pipeline on it. These tests measure that guess.
// ---------------------------------------------------------------------------

type StaticImage = Extract<
  ImageChallengePoolConfig['provider'],
  { type: 'static' }
>['images'][number]

interface PoolEntry {
  id: string
  type: StaticImage['type']
  question: string
  answer: string
  acceptableAnswers?: string[]
  file: string
  set?: string
}

const demoPool = JSON.parse(
  readFileSync(resolve(__dirname, '../demo/server/pool/pool.json'), 'utf8'),
) as PoolEntry[]
const live = demoPool.filter((e) => e.set !== 'replay')
const liveImages: StaticImage[] = live.map((e) => ({
  type: e.type,
  imageUrl: e.file,
  question: e.question,
  answer: e.answer,
  acceptableAnswers: e.acceptableAnswers,
}))

async function makePool(images: StaticImage[], imagesPerChallenge: number) {
  const pool = new ImageChallengePool({
    provider: { type: 'static', images },
    pipeline: { imagesPerChallenge },
    maxIssued: 20_000,
  })
  await pool.initialize()
  return pool
}

/** Strongest blind guesser: knows the pool's answer distribution per question type. */
function bestGuessPerType(entries: PoolEntry[]): Map<string, string> {
  const byType = new Map<string, Map<string, number>>()
  for (const e of entries) {
    const m = byType.get(e.type) ?? new Map<string, number>()
    for (const a of new Set(
      [e.answer, ...(e.acceptableAnswers ?? [])].map((x) => x.toLowerCase()),
    )) {
      m.set(a, (m.get(a) ?? 0) + 1)
    }
    byType.set(e.type, m)
  }
  const out = new Map<string, string>()
  for (const [t, m] of byType) out.set(t, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0])
  return out
}

function blindRate(pool: ImageChallengePool, n: number, guess: (type: string) => string): number {
  let wins = 0
  for (let i = 0; i < n; i++) {
    const c = pool.getChallenge()!
    const pub = toPublicChallenge(c)
    const types = pub.images ? pub.images.map((im) => im.type) : [pub.type]
    const visual = types.map(guess)
    const answer = solveImageChallenge(pub, pub.images ? visual : visual[0])
    if (pool.verifyAnswer(c.id, answer)) wins++
  }
  return wins / n
}

describe('multi-image pipeline mode', () => {
  const imgs: StaticImage[] = [
    {
      type: 'object_count',
      imageUrl: '/a.webp',
      question: 'How many apples?',
      answer: '3',
      acceptableAnswers: ['three'],
    },
    { type: 'text_recognition', imageUrl: '/b.webp', question: 'What word?', answer: 'ROBOT' },
    { type: 'color_identification', imageUrl: '/c.webp', question: 'What color?', answer: 'red' },
    {
      type: 'odd_one_out',
      imageUrl: '/d.webp',
      question: 'Which does not belong?',
      answer: 'bulb',
      acceptableAnswers: ['light bulb'],
    },
  ]

  it('issues N distinct images, joined answer format, public copy carries every image', async () => {
    const pool = await makePool(imgs, 3)
    for (let i = 0; i < 30; i++) {
      const c = pool.getChallenge()!
      expect(c.images).toHaveLength(3)
      expect(new Set(c.images!.map((x) => x.imageUrl)).size).toBe(3)
      expect(c.imageUrl).toBe(c.images![0].imageUrl)
      expect(c.inputFormat).toBe(IMAGE_MULTI_INPUT_FORMAT)
      expect(c.visualAnswer!.split('|')).toHaveLength(3)
      const pub = toPublicChallenge(c)
      expect(pub.images).toEqual(
        c.images!.map((x) => ({ imageUrl: x.imageUrl, question: x.question, type: x.type })),
      )
      expect(JSON.stringify(pub)).not.toContain(c.visualAnswer!)
      expect(pub).not.toHaveProperty('answer')
    }
    pool.destroy()
  })

  it('all images right -> pass; one wrong -> fail and the instance is spent', async () => {
    const pool = await makePool(imgs, 3)
    const truth = (url: string) => imgs.find((x) => x.imageUrl === url)!
    const c = pool.getChallenge()!
    const pub = toPublicChallenge(c)
    const right = pub.images!.map((im) => truth(im.imageUrl).answer)
    expect(pool.verifyAnswer(c.id, solveImageChallenge(pub, right))).toBe(true)

    const d = pool.getChallenge()!
    const dp = toPublicChallenge(d)
    const wrong = dp.images!.map((im) => truth(im.imageUrl).answer)
    wrong[1] = wrong[1] + 'x'
    expect(pool.verifyAnswer(d.id, solveImageChallenge(dp, wrong))).toBe(false)
    const right2 = dp.images!.map((im) => truth(im.imageUrl).answer)
    expect(pool.verifyAnswer(d.id, solveImageChallenge(dp, right2))).toBe(false) // spent
    pool.destroy()
  })

  it('accepts every combination of acceptable answers, case and spacing normalised', async () => {
    const pool = await makePool(imgs, 2)
    for (let i = 0; i < 20; i++) {
      const c = pool.getChallenge()!
      const pub = toPublicChallenge(c)
      const alt = pub.images!.map((im) => {
        const e = imgs.find((x) => x.imageUrl === im.imageUrl)!
        return `  ${(e.acceptableAnswers?.at(-1) ?? e.answer).toUpperCase()} `
      })
      expect(pool.verifyAnswer(c.id, solveImageChallenge(pub, alt))).toBe(true)
    }
    pool.destroy()
  })

  it('joinVisualAnswers is what the pipeline input is built from', async () => {
    const pool = await makePool(imgs, 2)
    const c = pool.getChallenge()!
    const parts = c.visualAnswer!.split('|')
    expect(joinVisualAnswers(parts)).toBe(c.visualAnswer)
    pool.destroy()
  })

  it('getChallenge() is null while the pool has fewer images than imagesPerChallenge', async () => {
    const pool = await makePool(imgs.slice(0, 2), 3)
    expect(pool.getChallenge()).toBeNull()
    pool.destroy()
  })

  it('rejects imagesPerChallenge outside 1-5', () => {
    const provider = { type: 'static' as const, images: imgs }
    expect(() => new ImageChallengePool({ provider, pipeline: { imagesPerChallenge: 0 } })).toThrow(
      'imagesPerChallenge',
    )
    expect(() => new ImageChallengePool({ provider, pipeline: { imagesPerChallenge: 6 } })).toThrow(
      'imagesPerChallenge',
    )
    expect(
      () => new ImageChallengePool({ provider, pipeline: { imagesPerChallenge: 1.5 } }),
    ).toThrow('imagesPerChallenge')
  })

  it('refuses a pool whose accepted answers exceed MAX_ANSWER_COMBINATIONS per challenge', async () => {
    const wide = (k: number): StaticImage => ({
      type: 'odd_one_out',
      imageUrl: `/w${k}.webp`,
      question: 'Which does not belong?',
      answer: `a${k}`,
      acceptableAnswers: Array.from({ length: 11 }, (_, j) => `a${k}-${j}`),
    })
    const images = [0, 1, 2, 3].map(wide) // 12 options each: 12^4 = 20736 > 4096
    expect(MAX_ANSWER_COMBINATIONS).toBe(4096)
    await expect(makePool(images, 4)).rejects.toThrow('accepted-answer combinations')
    // 12^3 = 1728 is fine
    const ok = await makePool(images, 3)
    expect(ok.getChallenge()!.images).toHaveLength(3)
    ok.destroy()
  })

  it('a single-image pool is unchanged: no images array, single-answer format', async () => {
    const pool = await makePool(imgs, 1)
    const c = pool.getChallenge()!
    expect(c.images).toBeUndefined()
    expect(c.inputFormat).not.toBe(IMAGE_MULTI_INPUT_FORMAT)
    pool.destroy()
  })
})

describe('blind-guess rate over 10,000 issued challenges (demo pool as a static pool)', () => {
  const N = 10_000
  const best = bestGuessPerType(live)

  it('the demo pool has enough live images for 3 per challenge', () => {
    expect(live.length).toBeGreaterThanOrEqual(3)
  })

  it('always "1": <= 2% with 3 images', async () => {
    const pool = await makePool(liveImages, 3)
    const rate = blindRate(pool, N, () => '1')
    expect(rate).toBeLessThanOrEqual(0.02)
    pool.destroy()
  }, 60_000)

  it('best constant guess per question type (knows the pool): <= 2% with 3 images', async () => {
    const pool = await makePool(liveImages, 3)
    const rate = blindRate(pool, N, (t) => best.get(t) ?? '1')
    expect(rate).toBeLessThanOrEqual(0.02)
    pool.destroy()
  }, 60_000)

  it('for contrast: one image per challenge is NOT enough (that is why the demo asks for 3)', async () => {
    const pool = await makePool(liveImages, 1)
    const rate = blindRate(pool, 3_000, (t) => best.get(t) ?? '1')
    expect(rate).toBeGreaterThan(0.02)
    pool.destroy()
  }, 60_000)
})

describe('wider templates (1.1.0)', () => {
  it('object_count ranges: easy 1-4, medium 2-9, hard 3-12', () => {
    const seen: Record<string, Set<number>> = {
      easy: new Set(),
      medium: new Set(),
      hard: new Set(),
    }
    for (const d of ['easy', 'medium', 'hard'] as const) {
      for (let i = 0; i < 400; i++)
        seen[d].add(Number(IMAGE_CHALLENGE_TEMPLATES.object_count.generate(d).answer))
    }
    expect(Math.min(...seen.easy)).toBe(1)
    expect(Math.max(...seen.easy)).toBe(4)
    expect(Math.min(...seen.medium)).toBe(2)
    expect(Math.max(...seen.medium)).toBe(9)
    expect(Math.min(...seen.hard)).toBe(3)
    expect(Math.max(...seen.hard)).toBe(12)
  })

  it('more distinct answers per type than 1.0 (colors 11, words 16)', () => {
    const colors = new Set<string>()
    const words = new Set<string>()
    for (let i = 0; i < 2000; i++) {
      colors.add(IMAGE_CHALLENGE_TEMPLATES.color_identification.generate('easy').answer)
      words.add(IMAGE_CHALLENGE_TEMPLATES.text_recognition.generate('easy').answer)
    }
    expect(colors.size).toBe(11)
    expect(words.size).toBe(16)
  })
})
