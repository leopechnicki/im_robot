import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  IMAGE_PIPELINE_OPS,
  buildImagePipeline,
  computeImageAnswer,
  isPrintableAscii,
  joinVisualAnswers,
  normaliseVisualAnswer,
  randomHex,
} from '../src/core/image-pipeline'
import { executePipeline } from '../src/core/operations'
import type { Difficulty, Operation } from '../src/core/types'

const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard']

// Candidate visual answers: every count a pool could use, sign words, odd-one-out
// nouns and near misses (one letter apart, plural, spacing) -- already normalised.
const CANDIDATES = Array.from(
  new Set(
    [
      ...Array.from({ length: 21 }, (_, i) => String(i)),
      ...'robot agent token proof pixel orbit cipher kernel signal vector neon qubit'.split(' '),
      ...'banana spoon light bulb key carrot sock pear umbrella teapot'.split(' '),
      ...'robots robbt rob ot agnet tokens prof proof. pixels 1 0 00 01 10 a b ab ba'.split(' '),
      'light  bulb',
      'lightbulb',
      'light bulb ',
    ].map(normaliseVisualAnswer),
  ),
)

describe('buildImagePipeline', () => {
  it('uses only allowlisted ops, then sha256, then substring(0, 8)', () => {
    for (const d of DIFFICULTIES) {
      for (let i = 0; i < 200; i++) {
        const p = buildImagePipeline(d)
        expect(p.at(-1)).toEqual({ op: 'substring', start: 0, end: 8 })
        expect(p.at(-2)).toEqual({ op: 'sha256' })
        for (const op of p.slice(0, -2)) {
          expect(IMAGE_PIPELINE_OPS as readonly string[]).toContain(op.op)
        }
      }
    }
  })

  it('pipeline length follows difficulty (easy 1-2, medium 2-3, hard 3-4 ops + 2 tail ops)', () => {
    const ranges: Record<Difficulty, [number, number]> = {
      easy: [3, 4],
      medium: [4, 5],
      hard: [5, 6],
    }
    for (const d of DIFFICULTIES) {
      const lengths = new Set(Array.from({ length: 300 }, () => buildImagePipeline(d).length))
      expect([...lengths].sort()).toEqual(ranges[d])
    }
  })

  it('keeps every char <= 0xFF so hex_encode stays injective', () => {
    for (let i = 0; i < 500; i++) {
      for (const op of buildImagePipeline('hard')) {
        if (op.op === 'xor_encode') expect(op.key).toBeLessThanOrEqual(0x7f)
        if (op.op === 'byte_xor') for (const k of op.key) expect(k).toBeLessThanOrEqual(0xff)
        if (op.op === 'caesar') expect(op.shift).toBeGreaterThanOrEqual(1)
      }
    }
  })

  // Property test (Axon plan review): different visual answers must never reach
  // sha256 as the same string, i.e. no op collapses the answer. Asserted on the
  // value BEFORE the hash -- after substring(0, 8) only the format is asserted;
  // a collision there is a 32-bit SHA-256 prefix clash (bound 2^-32 per pair),
  // documented rather than asserted so the suite cannot flake.
  it.each(DIFFICULTIES)(
    'never collides distinct answers before the hash (2000 pipelines, %s)',
    (d) => {
      for (let i = 0; i < 2000; i++) {
        const seed = randomHex(16)
        const p = buildImagePipeline(d)
        const pre = p.slice(0, -2)
        const seen = new Set<string>()
        for (const c of CANDIDATES) seen.add(executePipeline(seed + ':' + c, pre))
        expect(seen.size).toBe(CANDIDATES.length)
      }
    },
  )

  it('also stays injective on random printable-ASCII answers', () => {
    const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(0x20 + i)).join('')
    for (let i = 0; i < 300; i++) {
      const seed = randomHex(16)
      const pre = buildImagePipeline('hard').slice(0, -2)
      const answers = new Set<string>()
      while (answers.size < 40) {
        const len = 1 + (answers.size % 12)
        let s = ''
        for (let k = 0; k < len; k++) s += printable[(answers.size * 31 + k * 17 + i) % 95]
        answers.add(s + answers.size)
      }
      const out = new Set([...answers].map((a) => executePipeline(seed + ':' + a, pre)))
      expect(out.size).toBe(answers.size)
    }
  })

  it('final answers are always 8 lower-case hex chars', () => {
    for (const d of DIFFICULTIES) {
      for (let i = 0; i < 300; i++) {
        const p = buildImagePipeline(d)
        expect(computeImageAnswer(randomHex(16), p, CANDIDATES[i % CANDIDATES.length])).toMatch(
          /^[0-9a-f]{8}$/,
        )
      }
    }
  })
})

describe('normaliseVisualAnswer', () => {
  it('trims, lower-cases and collapses inner whitespace', () => {
    expect(normaliseVisualAnswer('  Light   Bulb \n')).toBe('light bulb')
  })

  it('turns a whole-answer number word into digits', () => {
    expect(normaliseVisualAnswer('Three')).toBe('3')
    expect(normaliseVisualAnswer(' TWENTY ')).toBe('20')
    expect(normaliseVisualAnswer('zero')).toBe('0')
  })

  it('never resolves inherited object properties (constructor, __proto__, toString)', () => {
    for (const w of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(normaliseVisualAnswer(w)).toBe(w.toLowerCase())
      expect(computeImageAnswer('ab', buildImagePipeline('medium'), w)).toMatch(/^[0-9a-f]{8}$/)
    }
  })

  it('never converts number words inside a longer answer', () => {
    expect(normaliseVisualAnswer('one way')).toBe('one way')
    expect(normaliseVisualAnswer('ten pins')).toBe('ten pins')
    expect(normaliseVisualAnswer('twentyone')).toBe('twentyone')
  })
})

describe('isPrintableAscii', () => {
  it('accepts printable ASCII and rejects anything else', () => {
    expect(isPrintableAscii('light bulb 3 ~!')).toBe(true)
    expect(isPrintableAscii('café')).toBe(false)
    expect(isPrintableAscii('tab\there')).toBe(false)
  })
})

describe('cross-language vectors (test/fixtures/image-pipeline-vectors.json)', () => {
  const fixture = JSON.parse(
    readFileSync(resolve(__dirname, 'fixtures', 'image-pipeline-vectors.json'), 'utf-8'),
  ) as {
    vectors: Array<{
      seed: string
      pipeline: Operation[]
      visualAnswer: string
      normalisedInput: string
      beforeTruncation: string
      answer: string
    }>
    multiVectors: Array<{
      seed: string
      pipeline: Operation[]
      visualAnswers: string[]
      normalisedInput: string
      answer: string
    }>
  }

  it('covers every allowlisted op', () => {
    const ops = new Set(fixture.vectors.flatMap((v) => v.pipeline.map((o) => o.op)))
    for (const op of IMAGE_PIPELINE_OPS) expect(ops.has(op)).toBe(true)
  })

  it('JS reproduces every vector (python/tests/test_image_pipeline_vectors.py checks the same file)', () => {
    for (const v of fixture.vectors) {
      expect(v.seed + ':' + normaliseVisualAnswer(v.visualAnswer)).toBe(v.normalisedInput)
      expect(executePipeline(v.normalisedInput, v.pipeline.slice(0, -1))).toBe(v.beforeTruncation)
      expect(computeImageAnswer(v.seed, v.pipeline, v.visualAnswer)).toBe(v.answer)
    }
  })

  it('multi-image vectors: each answer normalised, joined with "|" (1.1.0)', () => {
    expect(fixture.multiVectors.length).toBeGreaterThanOrEqual(3)
    for (const v of fixture.multiVectors) {
      expect(v.seed + ':' + joinVisualAnswers(v.visualAnswers)).toBe(v.normalisedInput)
      expect(executePipeline(v.normalisedInput, v.pipeline)).toBe(v.answer)
      expect(computeImageAnswer(v.seed, v.pipeline, v.visualAnswers)).toBe(v.answer)
      expect(v.answer).toMatch(/^[0-9a-f]{8}$/)
    }
  })
})

describe('randomHex', () => {
  it('returns the requested number of hex chars', () => {
    for (const n of [1, 7, 16, 24]) expect(randomHex(n)).toMatch(new RegExp(`^[0-9a-f]{${n}}$`))
  })
})
