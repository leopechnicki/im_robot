import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  ImageChallengePool,
  IMAGE_CHALLENGE_TEMPLATES,
  toPublicChallenge,
  solveImageChallenge,
  type ImageChallenge,
  type ImageChallengePoolConfig,
  type PicsumProviderConfig,
} from '../src/core/image-challenge'

// ---------------------------------------------------------------------------
// IMAGE_CHALLENGE_TEMPLATES (unchanged -- regression guard)
// ---------------------------------------------------------------------------

describe('IMAGE_CHALLENGE_TEMPLATES', () => {
  it('has templates for all challenge types', () => {
    const types = [
      'object_count',
      'spatial_reasoning',
      'color_identification',
      'scene_description',
      'text_recognition',
      'odd_one_out',
    ] as const

    for (const type of types) {
      expect(IMAGE_CHALLENGE_TEMPLATES[type]).toBeDefined()
      expect(IMAGE_CHALLENGE_TEMPLATES[type].type).toBe(type)
    }
  })

  it('generates valid challenge data for each type', () => {
    for (const [, template] of Object.entries(IMAGE_CHALLENGE_TEMPLATES)) {
      for (const difficulty of ['easy', 'medium', 'hard'] as const) {
        const result = template.generate(difficulty)
        expect(result.prompt).toBeTruthy()
        expect(result.question).toBeTruthy()
        expect(result.answer).toBeTruthy()
        expect(typeof result.prompt).toBe('string')
        expect(typeof result.question).toBe('string')
        expect(typeof result.answer).toBe('string')
      }
    }
  })

  it('object_count varies count with difficulty', () => {
    const easyCounts: number[] = []
    const hardCounts: number[] = []
    for (let i = 0; i < 50; i++) {
      easyCounts.push(Number(IMAGE_CHALLENGE_TEMPLATES.object_count.generate('easy').answer))
      hardCounts.push(Number(IMAGE_CHALLENGE_TEMPLATES.object_count.generate('hard').answer))
    }
    const easyMax = Math.max(...easyCounts)
    const hardMax = Math.max(...hardCounts)
    expect(easyMax).toBeLessThanOrEqual(4)
    expect(hardMax).toBeGreaterThanOrEqual(3)
  })
})

// ---------------------------------------------------------------------------
// Static provider (unchanged behaviour -- regression guard)
// ---------------------------------------------------------------------------

describe('ImageChallengePool -- static provider', () => {
  let pool: ImageChallengePool

  const staticImages: ImageChallenge[] = [
    {
      id: 'test_1',
      type: 'object_count',
      imageUrl: 'data:image/png;base64,fake1',
      question: 'How many apples?',
      answer: '3',
      generationPrompt: '(static)',
      generatedAt: Date.now(),
      difficulty: 'medium',
      acceptableAnswers: ['3', 'three'],
    },
    {
      id: 'test_2',
      type: 'color_identification',
      imageUrl: 'data:image/png;base64,fake2',
      question: 'What color is the car?',
      answer: 'red',
      generationPrompt: '(static)',
      generatedAt: Date.now(),
      difficulty: 'medium',
      acceptableAnswers: ['red'],
    },
  ]

  beforeEach(async () => {
    pool = new ImageChallengePool({
      provider: {
        type: 'static',
        images: staticImages.map(({ type, imageUrl, question, answer, acceptableAnswers }) => ({
          type,
          imageUrl,
          question,
          answer,
          acceptableAnswers,
        })),
      },
    })
    await pool.initialize()
  })

  it('initializes with correct pool size', () => {
    expect(pool.size).toBe(2)
  })

  it('returns challenges from the pool', () => {
    const challenge = pool.getChallenge()
    expect(challenge).toBeDefined()
    expect(challenge!.question).toBeTruthy()
    expect(challenge!.answer).toBeTruthy()
  })

  it('verifies correct answers', () => {
    const challenge = pool.getChallenge()!
    expect(pool.verifyAnswer(challenge.id, challenge.answer)).toBe(true)
  })

  it('rejects wrong answers', () => {
    const challenge = pool.getChallenge()!
    expect(pool.verifyAnswer(challenge.id, 'wrong')).toBe(false)
  })

  it('supports case-insensitive answer matching', () => {
    const challenge = pool.getChallenge()!
    expect(pool.verifyAnswer(challenge.id, challenge.answer.toUpperCase())).toBe(true)
  })

  it('returns null for unknown challenge IDs', () => {
    expect(pool.verifyAnswer('unknown_id', '3')).toBe(false)
  })

  it('cleans up on destroy', () => {
    pool.destroy()
    expect(pool.size).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Custom provider (unchanged behaviour -- regression guard)
// ---------------------------------------------------------------------------

describe('ImageChallengePool -- custom provider', () => {
  it('generates challenges using custom provider', async () => {
    const pool = new ImageChallengePool({
      provider: {
        type: 'custom',
        generate: async (prompt: string) => ({
          imageUrl: `data:image/png;base64,generated_${prompt.slice(0, 10)}`,
          metadata: { source: 'test' },
        }),
      },
      poolSize: 3,
      challengeTypes: ['object_count'],
      concurrency: 2,
    })

    await pool.initialize()
    expect(pool.size).toBe(3)

    const challenge = pool.getChallenge()
    expect(challenge).toBeDefined()
    expect(challenge!.type).toBe('object_count')
    expect(challenge!.imageUrl).toContain('data:image/png;base64,generated_')

    pool.destroy()
  })

  it('returns null from getChallenge when the pool is empty', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'static', images: [] },
    })
    await pool.initialize()
    expect(pool.size).toBe(0)
    expect(pool.getChallenge()).toBeNull()
    pool.destroy()
  })
})

// ---------------------------------------------------------------------------
// Answer normalisation (unchanged behaviour -- regression guard)
// ---------------------------------------------------------------------------

describe('answer normalization', () => {
  let pool: ImageChallengePool
  beforeEach(async () => {
    pool = new ImageChallengePool({
      provider: {
        type: 'static',
        images: [
          {
            type: 'object_count',
            imageUrl: 'data:image/png;base64,fake',
            question: 'How many cats?',
            answer: '3',
            acceptableAnswers: ['three', '3 cats'],
          },
        ],
      },
    })
    await pool.initialize()
  })

  it('accepts the canonical answer', () => {
    const c = pool.getChallenge()!
    expect(pool.verifyAnswer(c.id, '3')).toBe(true)
  })

  it('accepts whitespace-padded answers', () => {
    const c = pool.getChallenge()!
    expect(pool.verifyAnswer(c.id, '   3   ')).toBe(true)
  })

  it('accepts any of the alternative phrasings', () => {
    const c = pool.getChallenge()!
    expect(pool.verifyAnswer(c.id, 'three')).toBe(true)
    expect(pool.verifyAnswer(c.id, '3 CATS')).toBe(true)
  })

  it('rejects empty / whitespace-only submissions', () => {
    const c = pool.getChallenge()!
    expect(pool.verifyAnswer(c.id, '   ')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Provider validation -- missing / unsupported providers fail fast
// ---------------------------------------------------------------------------

describe('ImageChallengePool -- provider validation', () => {
  it('throws a clear error when no provider is configured', () => {
    expect(() => new ImageChallengePool({} as unknown as ImageChallengePoolConfig)).toThrow(
      /a supported image provider is required \(got no provider\)/,
    )
  })

  it('throws a clear error for an unsupported provider type (no silent empty pool)', () => {
    expect(
      () =>
        new ImageChallengePool({
          provider: { type: 'unknown-provider' },
        } as unknown as ImageChallengePoolConfig),
    ).toThrow(/got type "unknown-provider".*Supported provider types: 'picsum'/)
  })

  it('lists the custom provider as the bring-your-own-generator escape hatch', () => {
    expect(
      () =>
        new ImageChallengePool({
          provider: { type: 'unknown-provider' },
        } as unknown as ImageChallengePoolConfig),
    ).toThrow(/\{ type: 'custom', generate \}/)
  })
})

// ---------------------------------------------------------------------------
// Picsum provider -- unit tests (URL-only, no network calls)
// ---------------------------------------------------------------------------

describe('ImageChallengePool -- picsum provider', () => {
  it('builds correct Picsum URLs with default dimensions', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'picsum' },
      poolSize: 3,
      challengeTypes: ['object_count'],
      concurrency: 1,
    })
    await pool.initialize()

    expect(pool.size).toBe(3)
    const challenge = pool.getChallenge()!
    expect(challenge.imageUrl).toMatch(/^https:\/\/picsum\.photos\/seed\/\d+\/512\/512$/)
    expect(challenge.metadata?.provider).toBe('picsum')

    pool.destroy()
  })

  it('respects custom width and height', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'picsum', width: 320, height: 240 },
      poolSize: 1,
      challengeTypes: ['color_identification'],
      concurrency: 1,
    })
    await pool.initialize()

    const challenge = pool.getChallenge()!
    expect(challenge.imageUrl).toContain('/320/240')

    pool.destroy()
  })

  it('appends grayscale query param when requested', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'picsum', grayscale: true },
      poolSize: 1,
      challengeTypes: ['object_count'],
      concurrency: 1,
    })
    await pool.initialize()

    const challenge = pool.getChallenge()!
    expect(challenge.imageUrl).toContain('grayscale')
    expect(challenge.metadata?.grayscale).toBe(true)

    pool.destroy()
  })

  it('appends blur query param when requested', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'picsum', blur: 3 },
      poolSize: 1,
      challengeTypes: ['object_count'],
      concurrency: 1,
    })
    await pool.initialize()

    const challenge = pool.getChallenge()!
    expect(challenge.imageUrl).toContain('blur=3')
    expect(challenge.metadata?.blur).toBe(3)

    pool.destroy()
  })

  it('uses sequential seeds in non-random mode', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'picsum', randomSeed: false, seedStart: 100 },
      poolSize: 3,
      challengeTypes: ['object_count'],
      concurrency: 1,
    })
    await pool.initialize()

    const seeds: number[] = []
    for (let i = 0; i < 3; i++) {
      const c = pool.getChallenge()
      if (c) seeds.push(c.metadata?.seed as number)
    }

    expect(seeds).toContain(100)
    expect(seeds).toContain(101)
    expect(seeds).toContain(102)

    pool.destroy()
  })

  it('does not call fetch (URL-only, no network verification needed)', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const pool = new ImageChallengePool({
      provider: { type: 'picsum' },
      poolSize: 2,
      challengeTypes: ['object_count'],
      concurrency: 1,
    })
    await pool.initialize()

    expect(fetchSpy).not.toHaveBeenCalled()

    pool.destroy()
    vi.restoreAllMocks()
  })
})

// ---------------------------------------------------------------------------
// Provider type exports -- compile-time type assignment checks
// ---------------------------------------------------------------------------

describe('Provider type exports', () => {
  it('PicsumProviderConfig is assignable', () => {
    const config: PicsumProviderConfig = {
      type: 'picsum',
      width: 640,
      height: 480,
      randomSeed: false,
      seedStart: 50,
      grayscale: false,
      blur: 2,
    }
    expect(config.type).toBe('picsum')
  })
})

// Regression coverage for CONSOLIDATED#3 (2026-07-02 audit): confirm
// the image providers are reachable through the package's public surface
// (i.e. `imrobot/core`) after build. The tests above use the src tree; this
// one loads the built `dist/core` output that npm consumers actually get.
//
// Note: CI runs `npm test` BEFORE `npm run build`, so dist/core doesn't exist
// during CI. These tests are runtime-guarded so they skip cleanly on CI and
// exercise the built output locally after `npm run build && npm test`.

import { existsSync as _existsSync } from 'node:fs'
import { fileURLToPath as _fileURLToPath } from 'node:url'
import { dirname as _dirname, resolve as _resolve } from 'node:path'

const _distCorePath = _resolve(_dirname(_fileURLToPath(import.meta.url)), '../dist/core/index.js')
const _distCoreExists = _existsSync(_distCorePath)

describe('imrobot/core public API — image providers ship', () => {
  it.runIf(_distCoreExists)(
    'dist/core/index.js re-exports ImageChallengePool + IMAGE_CHALLENGE_TEMPLATES',
    async () => {
      const distCore = await import(/* @vite-ignore */ _distCorePath)
      expect(typeof distCore.ImageChallengePool).toBe('function')
      // IMAGE_CHALLENGE_TEMPLATES is a Record<ImageChallengeType, ImageChallengeTemplate>
      expect(distCore.IMAGE_CHALLENGE_TEMPLATES).toBeTypeOf('object')
      expect(Object.keys(distCore.IMAGE_CHALLENGE_TEMPLATES).length).toBeGreaterThan(0)
    },
  )

  it.runIf(_distCoreExists)(
    'ImageChallengePool from dist/core throws when no provider is configured',
    async () => {
      const { ImageChallengePool } = await import(/* @vite-ignore */ _distCorePath)
      expect(() => new ImageChallengePool({ poolSize: 1 })).toThrow(
        /a supported image provider is required/,
      )
    },
  )

  it.runIf(_distCoreExists)(
    'ImageChallengePool from dist/core accepts picsum provider without runtime error',
    async () => {
      const { ImageChallengePool } = await import(/* @vite-ignore */ _distCorePath)
      const pool = new ImageChallengePool({
        poolSize: 1,
        refillThreshold: 0,
        provider: { type: 'picsum', width: 128, height: 128 },
      })
      expect(pool).toBeDefined()
    },
  )
})

// ---------------------------------------------------------------------------
// Static entry validation (bug fix: an empty answer verified an empty submission)
// ---------------------------------------------------------------------------

type StaticImage = Extract<
  ImageChallengePoolConfig['provider'],
  { type: 'static' }
>['images'][number]

const IMG = (over: Partial<Record<keyof StaticImage, unknown>> = {}): StaticImage =>
  ({
    type: 'object_count',
    imageUrl: '/pool/a.webp',
    question: 'How many apples are in the image?',
    answer: '3',
    acceptableAnswers: ['3', 'three'],
    ...over,
  }) as StaticImage

describe('ImageChallengePool -- static validation', () => {
  const init = (images: StaticImage[], extra: Partial<ImageChallengePoolConfig> = {}) =>
    new ImageChallengePool({ provider: { type: 'static', images }, ...extra }).initialize()

  it('R22: an empty answer can no longer be passed by an empty submission', async () => {
    // Before the fix: initialize() accepted answer '' and verifyAnswer(id, '') returned true.
    await expect(init([IMG({ answer: '' })])).rejects.toThrow(
      'ImageChallengePool: static image 0: answer must not be empty',
    )
    await expect(init([IMG({ answer: '   ' })])).rejects.toThrow('answer must not be empty')
  })

  it('rejects an empty acceptableAnswers entry', async () => {
    await expect(init([IMG(), IMG({ acceptableAnswers: ['3', ''] })])).rejects.toThrow(
      'ImageChallengePool: static image 1: acceptableAnswers[1] must not be empty',
    )
  })

  it('rejects a missing imageUrl, an unknown type, an empty question, a non-array acceptableAnswers', async () => {
    await expect(init([IMG({ imageUrl: '' })])).rejects.toThrow(
      'static image 0: imageUrl must be a non-empty string',
    )
    await expect(init([IMG({ type: 'captcha' })])).rejects.toThrow(
      'static image 0: unknown type "captcha"',
    )
    await expect(init([IMG({ question: ' ' })])).rejects.toThrow(
      'question must be a non-empty string',
    )
    await expect(init([IMG({ acceptableAnswers: 'three' })])).rejects.toThrow(
      'acceptableAnswers must be an array',
    )
    await expect(init([null as unknown as StaticImage])).rejects.toThrow(
      'static image 0: must be an object',
    )
  })

  it('requires printable ASCII answers in pipeline mode only', async () => {
    await expect(init([IMG({ answer: 'café' })], { pipeline: true })).rejects.toThrow(
      'answer must be printable ASCII in pipeline mode',
    )
    await expect(
      init([IMG({ answer: 'café', acceptableAnswers: undefined })]),
    ).resolves.toBeUndefined()
  })

  it('an empty submission never verifies in the default mode', async () => {
    const pool = new ImageChallengePool({ provider: { type: 'static', images: [IMG()] } })
    await pool.initialize()
    const c = pool.getChallenge()!
    expect(pool.verifyAnswer(c.id, '')).toBe(false)
    expect(pool.verifyAnswer(c.id, ' \n ')).toBe(false)
    expect(pool.verifyAnswer(c.id, ' THREE ')).toBe(true)
  })

  it('issues crypto ids and passes dimensions through', async () => {
    const pool = new ImageChallengePool({
      provider: {
        type: 'static',
        images: [IMG({ dimensions: { width: 512, height: 512 } }), IMG()],
      },
    })
    await pool.initialize()
    const c = pool.getChallenge()!
    expect(c.id).toMatch(/^img_[0-9a-f]{24}$/)
    const all = [c, pool.getChallenge()!]
    expect(all.some((x) => x.dimensions?.width === 512)).toBe(true)
  })

  it('rejects invalid option values', () => {
    const provider = { type: 'static' as const, images: [IMG()] }
    expect(() => new ImageChallengePool({ provider, pipeline: true, maxAttempts: 0 })).toThrow(
      'maxAttempts must be an integer >= 1',
    )
    expect(() => new ImageChallengePool({ provider, retries: -1 })).toThrow(
      'retries must be an integer >= 0',
    )
    expect(() => new ImageChallengePool({ provider, pipeline: true, ttlMs: 1.5 })).toThrow('ttlMs')
    expect(() => new ImageChallengePool({ provider, pipeline: true, maxIssued: 0 })).toThrow(
      'maxIssued',
    )
    expect(
      () => new ImageChallengePool({ provider, validate: 'yes' as unknown as () => boolean }),
    ).toThrow('validate must be a function')
  })
})

describe('ImageChallengePool -- attempt limits in the default mode', () => {
  it('stays unlimited (unchanged behaviour)', async () => {
    const pool = new ImageChallengePool({ provider: { type: 'static', images: [IMG()] } })
    await pool.initialize()
    const c = pool.getChallenge()!
    for (let i = 0; i < 10; i++) expect(pool.verifyAnswer(c.id, 'wrong')).toBe(false)
    expect(pool.verifyAnswer(c.id, '3')).toBe(true)
  })

  it('maxAttempts / ttlMs / maxIssued without pipeline mode throw (a shared-entry cap would let anyone retire the pool)', () => {
    const provider = { type: 'static' as const, images: [IMG()] }
    expect(() => new ImageChallengePool({ provider, maxAttempts: 2 })).toThrow(
      'ImageChallengePool: maxAttempts requires pipeline mode (pipeline: true)',
    )
    expect(() => new ImageChallengePool({ provider, ttlMs: 5_000 })).toThrow(
      'ttlMs requires pipeline mode',
    )
    expect(() => new ImageChallengePool({ provider, maxIssued: 5 })).toThrow(
      'maxIssued requires pipeline mode',
    )
  })
})

// ---------------------------------------------------------------------------
// Vision + pipeline mode
// ---------------------------------------------------------------------------

describe('ImageChallengePool -- pipeline mode', () => {
  const images: StaticImage[] = [
    IMG(),
    IMG({
      type: 'text_recognition',
      question: 'What word is on the sign?',
      answer: 'robot',
      acceptableAnswers: undefined,
    }),
    IMG({
      type: 'text_recognition',
      question: 'What word is on the sign?',
      answer: 'ONE',
      acceptableAnswers: undefined,
    }),
    IMG({
      type: 'odd_one_out',
      question: 'Which object does not belong?',
      answer: 'light bulb',
      acceptableAnswers: ['light bulb', 'bulb', 'the light bulb'],
    }),
  ]
  const make = async (extra: Partial<ImageChallengePoolConfig> = {}) => {
    const pool = new ImageChallengePool({
      provider: { type: 'static', images },
      pipeline: true,
      ...extra,
    })
    await pool.initialize()
    return pool
  }
  const issueFor = (pool: ImageChallengePool, visual: string) => {
    for (let i = 0; i < 50; i++) {
      const c = pool.getChallenge()!
      if (c.visualAnswer === visual) return c
    }
    throw new Error('not issued: ' + visual)
  }

  it('issues a fresh instance per getChallenge(): new id, seed, pipeline, expiry', async () => {
    const pool = await make()
    const ids = new Set<string>()
    const seeds = new Set<string>()
    for (let i = 0; i < 40; i++) {
      const c = pool.getChallenge()!
      ids.add(c.id)
      seeds.add(c.seed!)
      expect(c.id).toMatch(/^img_[0-9a-f]{24}$/)
      expect(c.seed).toMatch(/^[0-9a-f]{16}$/)
      expect(c.pipeline!.at(-1)).toEqual({ op: 'substring', start: 0, end: 8 })
      expect(c.answer).toMatch(/^[0-9a-f]{8}$/)
      expect(c.expiresAt! - c.issuedAt!).toBe(60_000)
      expect(c.inputFormat).toContain('digits')
    }
    expect(ids.size).toBe(40)
    expect(seeds.size).toBe(40)
    expect(pool.issuedCount).toBe(40)
    pool.destroy()
  })

  it('the solver output verifies; the visual answer itself does not', async () => {
    const pool = await make()
    const c = issueFor(pool, '3')
    expect(pool.verifyAnswer(c.id, '3')).toBe(false) // maxAttempts 1: that consumed it
    const d = issueFor(pool, '3')
    expect(pool.verifyAnswer(d.id, solveImageChallenge(toPublicChallenge(d), 'three'))).toBe(true)
  })

  it('a wrong visual answer gives a different answer and fails', async () => {
    const wrongs = ['2', '4', '5', '6', '7', '33', 'apple']
    const pool = await make({ maxAttempts: wrongs.length + 1 }) // the instance outlives every wrong try
    const c = issueFor(pool, '3')
    for (const wrong of wrongs) {
      expect(pool.verifyAnswer(c.id, solveImageChallenge(c, wrong))).toBe(false)
    }
  })

  it('every acceptable visual answer verifies, and the answer is case/space tolerant', async () => {
    for (const seen of ['light bulb', ' Light  Bulb ', 'bulb', 'the light bulb']) {
      const pool = await make()
      const c = issueFor(pool, 'light bulb')
      expect(c.acceptableAnswers).toHaveLength(2)
      expect(pool.verifyAnswer(c.id, ' ' + solveImageChallenge(c, seen).toUpperCase() + ' ')).toBe(
        true,
      )
    }
  })

  it('a sign whose answer is a number word verifies on both sides', async () => {
    const pool = await make({ maxAttempts: 3 })
    const c = issueFor(pool, '1')
    expect(pool.verifyAnswer(c.id, solveImageChallenge(c, 'ONE'))).toBe(true)
    const d = issueFor(pool, '1')
    expect(pool.verifyAnswer(d.id, solveImageChallenge(d, '1'))).toBe(true)
  })

  it('is one-shot: a solved instance does not verify again', async () => {
    const pool = await make({ maxAttempts: 3 })
    const c = issueFor(pool, 'robot')
    const answer = solveImageChallenge(c, 'robot')
    expect(pool.verifyAnswer(c.id, answer)).toBe(true)
    expect(pool.verifyAnswer(c.id, answer)).toBe(false)
  })

  it('maxAttempts defaults to 1; an empty submission counts as the attempt', async () => {
    const pool = await make()
    const c = issueFor(pool, 'robot')
    expect(pool.verifyAnswer(c.id, '')).toBe(false)
    expect(pool.verifyAnswer(c.id, solveImageChallenge(c, 'robot'))).toBe(false)
  })

  it('honours a larger maxAttempts and counts the attempt before comparing', async () => {
    const pool = await make({ maxAttempts: 3 })
    const c = issueFor(pool, 'robot')
    expect(pool.verifyAnswer(c.id, 'deadbeef')).toBe(false)
    expect(pool.verifyAnswer(c.id, 'deadbeef')).toBe(false)
    expect(pool.verifyAnswer(c.id, solveImageChallenge(c, 'robot'))).toBe(true) // 3rd attempt
    const d = issueFor(pool, 'robot')
    for (let i = 0; i < 3; i++) pool.verifyAnswer(d.id, 'deadbeef')
    expect(pool.verifyAnswer(d.id, solveImageChallenge(d, 'robot'))).toBe(false)
  })

  it('expires after ttlMs (default 60 s, overridable)', async () => {
    vi.useFakeTimers()
    try {
      const pool = await make({ maxAttempts: 2 })
      const c = issueFor(pool, 'robot')
      vi.advanceTimersByTime(60_001)
      expect(pool.verifyAnswer(c.id, solveImageChallenge(c, 'robot'))).toBe(false)

      const fast = await make({ ttlMs: 1_000 })
      const d = issueFor(fast, 'robot')
      expect(d.expiresAt! - d.issuedAt!).toBe(1_000)
      vi.advanceTimersByTime(999)
      expect(fast.verifyAnswer(d.id, solveImageChallenge(d, 'robot'))).toBe(true)
      const e = issueFor(fast, 'robot')
      vi.advanceTimersByTime(1_001)
      expect(fast.issuedCount).toBe(0) // pruned lazily
      expect(fast.verifyAnswer(e.id, solveImageChallenge(e, 'robot'))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('prunes expired instances in expiry order and keeps live ones', async () => {
    vi.useFakeTimers()
    try {
      const pool = await make({ maxAttempts: 2 })
      pool.getChallenge()
      pool.getChallenge()
      vi.advanceTimersByTime(30_000)
      const live = issueFor(pool, 'robot') // may draw (and issue) other images first
      const before = pool.issuedCount
      vi.advanceTimersByTime(30_001) // the first two expired, `live` has 30 s left
      expect(pool.issuedCount).toBe(before - 2)
      expect(pool.verifyAnswer(live.id, solveImageChallenge(live, 'robot'))).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps expiry order when the system clock steps back', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(100_000)
      const pool = await make({ maxIssued: 2, maxAttempts: 2 })
      const a = pool.getChallenge()!
      vi.setSystemTime(90_000) // clock adjusted backwards
      const b = pool.getChallenge()!
      expect(b.issuedAt).toBe(90_000)
      expect(b.expiresAt).toBeGreaterThanOrEqual(a.expiresAt!)
      const c = pool.getChallenge()! // cap 2: evicts the oldest (a), not b
      expect(pool.verifyAnswer(a.id, solveImageChallenge(a, a.visualAnswer!))).toBe(false)
      expect(pool.verifyAnswer(b.id, solveImageChallenge(b, b.visualAnswer!))).toBe(true)
      expect(c.expiresAt).toBe(a.expiresAt) // clamped: never before an earlier instance
      vi.setSystemTime(a.expiresAt!) // still live at the expiry instant
      expect(pool.issuedCount).toBe(1)
      vi.setSystemTime(a.expiresAt! + 1)
      expect(pool.issuedCount).toBe(0)
      expect(pool.verifyAnswer(c.id, solveImageChallenge(c, c.visualAnswer!))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('caps live instances: prunes expired, then evicts the oldest', async () => {
    const pool = await make({ maxIssued: 3 })
    const first = pool.getChallenge()!
    const rest = [pool.getChallenge()!, pool.getChallenge()!, pool.getChallenge()!]
    expect(pool.issuedCount).toBe(3)
    expect(pool.verifyAnswer(first.id, solveImageChallenge(first, first.visualAnswer!))).toBe(false)
    const last = rest[2]
    expect(pool.verifyAnswer(last.id, solveImageChallenge(last, last.visualAnswer!))).toBe(true)
  })

  it('an issued instance survives pool changes (expected outputs are snapshotted)', async () => {
    const pool = await make({ maxAttempts: 2 })
    const c = issueFor(pool, 'robot')
    ;(pool as unknown as { pool: ImageChallenge[] }).pool = []
    expect(pool.verifyAnswer(c.id, solveImageChallenge(c, 'robot'))).toBe(true)
  })

  it('destroy() forgets every issued instance', async () => {
    const pool = await make()
    const c = issueFor(pool, 'robot')
    pool.destroy()
    expect(pool.issuedCount).toBe(0)
    expect(pool.verifyAnswer(c.id, solveImageChallenge(c, 'robot'))).toBe(false)
  })

  it('pool ids never verify in pipeline mode; non-string input is rejected', async () => {
    const pool = await make()
    const poolId = (pool as unknown as { pool: ImageChallenge[] }).pool[0].id
    expect(pool.verifyAnswer(poolId, '3')).toBe(false)
    const c = pool.getChallenge()!
    expect(pool.verifyAnswer(c.id, 3 as unknown as string)).toBe(false)
    expect(pool.verifyAnswer(undefined as unknown as string, 'x')).toBe(false)
  })

  it('pipeline difficulty can differ from the pool difficulty', async () => {
    const pool = await make({ difficulty: 'easy', pipeline: { difficulty: 'hard' } })
    for (let i = 0; i < 30; i++)
      expect(pool.getChallenge()!.pipeline!.length).toBeGreaterThanOrEqual(5)
  })

  it('issues and verifies answers named like Object.prototype members', async () => {
    const pool = new ImageChallengePool({
      provider: {
        type: 'static',
        images: [IMG({ answer: 'constructor', acceptableAnswers: ['__proto__'] })],
      },
      pipeline: true,
      maxAttempts: 2,
    })
    await pool.initialize()
    const c = pool.getChallenge()!
    expect(c.visualAnswer).toBe('constructor')
    expect(pool.verifyAnswer(c.id, solveImageChallenge(c, '__proto__'))).toBe(true)
  })

  it('returns null when the pool is empty', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'static', images: [] },
      pipeline: true,
    })
    await pool.initialize()
    expect(pool.getChallenge()).toBeNull()
    expect(pool.getPublicChallenge()).toBeNull()
  })
})

describe('toPublicChallenge / getPublicChallenge', () => {
  it('never leaks the answer, acceptable answers, visual answer, prompt or metadata', async () => {
    const pool = new ImageChallengePool({
      provider: {
        type: 'static',
        images: [
          IMG({
            answer: 'zebra',
            acceptableAnswers: ['zebra', 'okapi'],
            metadata: { secret: 'zebra' },
            dimensions: { width: 512, height: 512 },
          }),
        ],
      },
      pipeline: true,
    })
    await pool.initialize()
    for (let i = 0; i < 20; i++) {
      const pub = pool.getPublicChallenge()!
      const json = JSON.stringify(pub)
      expect(Object.keys(pub).sort()).toEqual([
        'difficulty',
        'dimensions',
        'expiresAt',
        'id',
        'imageUrl',
        'inputFormat',
        'issuedAt',
        'pipeline',
        'question',
        'seed',
        'type',
      ])
      for (const secret of [
        'zebra',
        'okapi',
        '(static)',
        '"answer"',
        '"acceptableAnswers"',
        '"visualAnswer"',
        '"generationPrompt"',
        '"metadata"',
      ]) {
        expect(json).not.toContain(secret)
      }
    }
  })

  it('does not leak the issued answers (8-char outputs) either', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'static', images: [IMG()] },
      pipeline: true,
    })
    await pool.initialize()
    const c = pool.getChallenge()!
    const json = JSON.stringify(toPublicChallenge(c))
    for (const expected of [c.answer, ...(c.acceptableAnswers ?? [])])
      expect(json).not.toContain(expected)
  })

  it('default-mode challenges project to the basic fields only', async () => {
    const pool = new ImageChallengePool({ provider: { type: 'static', images: [IMG()] } })
    await pool.initialize()
    expect(Object.keys(pool.getPublicChallenge()!).sort()).toEqual([
      'difficulty',
      'id',
      'imageUrl',
      'question',
      'type',
    ])
  })

  it('returns a copy: mutating the public pipeline does not change the issued one', async () => {
    const pool = new ImageChallengePool({
      provider: { type: 'static', images: [IMG()] },
      pipeline: true,
      maxAttempts: 2,
    })
    await pool.initialize()
    const c = pool.getChallenge()!
    const pub = toPublicChallenge(c)
    pub.pipeline!.length = 0
    expect(c.pipeline!.length).toBeGreaterThan(2)
  })
})

describe('solveImageChallenge', () => {
  it('throws on a challenge without seed/pipeline', () => {
    expect(() => solveImageChallenge({}, '3')).toThrow('was not issued in pipeline mode')
  })
})

// ---------------------------------------------------------------------------
// Generated providers: retries / validate / stats
// ---------------------------------------------------------------------------

describe('ImageChallengePool -- retries, validate, stats', () => {
  it('default: no retries, a failing generator is called once per image (unchanged)', async () => {
    const generate = vi.fn(async () => {
      throw new Error('down')
    })
    const pool = new ImageChallengePool({
      provider: { type: 'custom', generate },
      poolSize: 3,
      rotationIntervalMs: 0,
    })
    await pool.initialize()
    expect(generate).toHaveBeenCalledTimes(3)
    expect(pool.size).toBe(0)
    expect(pool.stats).toEqual({ generated: 0, rejected: 0, failed: 3 })
  })

  it('retries a failed generation up to `retries` times', async () => {
    let calls = 0
    const generate = vi.fn(async () => {
      calls++
      if (calls % 2 === 1) throw new Error('flaky')
      return { imageUrl: `https://img/${calls}.png` }
    })
    const pool = new ImageChallengePool({
      provider: { type: 'custom', generate },
      poolSize: 2,
      concurrency: 1,
      retries: 1,
      rotationIntervalMs: 0,
    })
    await pool.initialize()
    expect(pool.size).toBe(2)
    expect(pool.stats).toEqual({ generated: 2, rejected: 0, failed: 2 })
  })

  it('validate: false or throw rejects and regenerates, then drops', async () => {
    const generate = vi.fn(async () => ({ imageUrl: 'https://img/x.png' }))
    let n = 0
    const validate = vi.fn(async (c: ImageChallenge) => {
      n++
      expect(c.imageUrl).toBe('https://img/x.png')
      if (n === 1) return false
      if (n === 2) throw new Error('vision model down')
      return true
    })
    const pool = new ImageChallengePool({
      provider: { type: 'custom', generate },
      poolSize: 1,
      retries: 2,
      validate,
      rotationIntervalMs: 0,
    })
    await pool.initialize()
    expect(pool.size).toBe(1)
    expect(pool.stats).toEqual({ generated: 1, rejected: 2, failed: 0 })

    const never = new ImageChallengePool({
      provider: { type: 'custom', generate },
      poolSize: 1,
      retries: 1,
      validate: () => false,
      rotationIntervalMs: 0,
    })
    await never.initialize()
    expect(never.size).toBe(0)
    expect(never.stats.rejected).toBe(2)
  })

  it('stats is a copy', async () => {
    const pool = new ImageChallengePool({ provider: { type: 'static', images: [IMG()] } })
    const s = pool.stats
    s.generated = 99
    expect(pool.stats.generated).toBe(0)
  })
})
