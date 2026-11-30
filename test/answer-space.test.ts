import { describe, it, expect } from 'vitest'
import { generateChallenge, HIGH_ENTROPY_TAILS } from '../src/core/challenge'
import { executePipeline } from '../src/core/operations'
import { solveChallenge } from '../src/core/solver'
import type { Difficulty } from '../src/core/types'

// ---------------------------------------------------------------------------
// Lex (1.0.0 review): answering "1" to every duel passed 12% of medium
// challenges, because ops like length/vowel_count/char_code_sum/count_chars
// collapse the value into a small number. Since 1.1.0 every pipeline ends in a
// hash and no generated step leaves fewer than 6 characters.
// These tests issue 10,000 challenges and play the best fixed guess.
// ---------------------------------------------------------------------------

const COLLAPSING = new Set(['length', 'vowel_count', 'char_code_sum', 'count_chars'])
const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard']
const TOTAL = 10_000
const MAX_CONSTANT_GUESS_RATE = 0.02

interface Tally {
  n: number
  ones: number
  shortNumbers: number
  counts: Map<string, number>
}

function issue(sha256: boolean): Record<Difficulty, Tally> {
  const out = {} as Record<Difficulty, Tally>
  const per = Math.ceil(TOTAL / DIFFICULTIES.length)
  for (const difficulty of DIFFICULTIES) {
    const t: Tally = { n: 0, ones: 0, shortNumbers: 0, counts: new Map() }
    for (let i = 0; i < per; i++) {
      const c = generateChallenge({ difficulty, sha256 })
      const answer = solveChallenge(c)
      t.n++
      if (answer === '1') t.ones++
      if (/^\d{1,2}$/.test(answer)) t.shortNumbers++
      t.counts.set(answer, (t.counts.get(answer) ?? 0) + 1)
    }
    out[difficulty] = t
  }
  return out
}

const best = (t: Tally) => Math.max(...t.counts.values()) / t.n

describe('duel answer space (since 1.1.0)', () => {
  for (const sha256 of [false, true]) {
    const mode = sha256 ? 'sha256 mode' : 'default mode'

    it(`${mode}: "always answer 1" and the best fixed guess stay under 2% over 10,000 challenges`, () => {
      const tallies = issue(sha256)
      let n = 0
      let ones = 0
      const all = new Map<string, number>()
      for (const d of DIFFICULTIES) {
        const t = tallies[d]
        n += t.n
        ones += t.ones
        for (const [a, k] of t.counts) all.set(a, (all.get(a) ?? 0) + k)
        expect(t.ones / t.n, `${d}: "1" win rate`).toBeLessThanOrEqual(MAX_CONSTANT_GUESS_RATE)
        expect(best(t), `${d}: best fixed guess`).toBeLessThanOrEqual(MAX_CONSTANT_GUESS_RATE)
        expect(t.shortNumbers, `${d}: 1-2 digit answers`).toBe(0)
      }
      expect(n).toBeGreaterThanOrEqual(TOTAL)
      expect(ones / n).toBeLessThanOrEqual(MAX_CONSTANT_GUESS_RATE)
      // The best single guess across every difficulty, as an attacker would play it.
      expect(Math.max(...all.values()) / n).toBeLessThanOrEqual(MAX_CONSTANT_GUESS_RATE)
    }, 120_000)
  }

  it('every pipeline ends in a hash, never generates a collapsing op, never shrinks below 6 chars', () => {
    for (const sha256 of [false, true]) {
      for (const difficulty of DIFFICULTIES) {
        for (let i = 0; i < 300; i++) {
          const c = generateChallenge({ difficulty, sha256 })
          const ops = c.pipeline.map((o) => o.op)
          expect(HIGH_ENTROPY_TAILS.has(ops[ops.length - 1]), ops.join(',')).toBe(true)
          for (const op of ops) expect(COLLAPSING.has(op), op).toBe(false)
          let v = c.seed
          for (const op of c.pipeline.slice(0, -1)) {
            v = executePipeline(v, [op])
            expect(v.length, `${op.op} left ${JSON.stringify(v)}`).toBeGreaterThanOrEqual(6)
          }
        }
      }
    }
  })
})
