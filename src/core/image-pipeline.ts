/**
 * Internal helpers for the image challenge "vision + pipeline" mode.
 *
 * Not exported from the package: the public surface is `ImageChallengePool`
 * (`pipeline` option), `toPublicChallenge` and `solveImageChallenge` in
 * `./image-challenge`.
 *
 * The answer to an issued image challenge is
 *
 *     executePipeline(seed + ':' + normaliseVisualAnswer(whatIsInTheImage), pipeline)
 *
 * so it depends on the picture (vision) AND on running the pipeline (tools).
 *
 * Why a dedicated builder instead of `buildPipeline` from `./challenge`: most
 * text-challenge ops are lossy (`length`, `vowel_count`, `sort_chars`, a
 * `substring` that cuts the answer off, ...). On `seed + ':' + answer` they
 * collapse different visual answers to the same output, so a wrong answer
 * would verify. Every op here is injective on the inputs it can see, so two
 * different visual answers always reach `sha256` as two different strings:
 *
 * - `reverse`, `caesar`, `rot13`, `atbash`: bijections on the characters.
 * - `base64_encode`: UTF-8 then base64, both injective.
 * - `hex_encode`: two hex digits per char, injective while every char is
 *   <= 0xFF. Visual answers are validated as printable ASCII, the seed is hex,
 *   and `xor_encode` / `byte_xor` keys are <= 0xFF, so no char ever exceeds 0xFF.
 * - `xor_encode`, `byte_xor`: XOR with a key fixed per pipeline, length kept.
 *
 * The chain always ends `sha256 -> substring(0, 8)`, so the answer is 8 lower
 * hex chars. The truncation does not add strength: the strength of the
 * challenge is the size of the visual answer space.
 */

import type { Difficulty, Operation } from './types'
import { executePipeline } from './operations'

/** Ops the image-pipeline builder may use before the fixed `sha256 -> substring(0, 8)` tail. */
export const IMAGE_PIPELINE_OPS = [
  'reverse',
  'caesar',
  'rot13',
  'atbash',
  'base64_encode',
  'hex_encode',
  'xor_encode',
  'byte_xor',
] as const

/** How many allowlisted ops come before the fixed tail, per difficulty. */
const OP_COUNT: Record<Difficulty, readonly [number, number]> = {
  easy: [1, 2],
  medium: [2, 3],
  hard: [3, 4],
}

/** Length of the final answer of an issued image challenge. */
export const IMAGE_ANSWER_LENGTH = 8

/** Shown to agents in the public challenge: how to turn what they see into pipeline input. */
export const IMAGE_INPUT_FORMAT =
  "Run the pipeline on seed + ':' + your answer, with the answer normalised: trimmed, lower-case, " +
  'single spaces, and a number written as digits (3, not three). The result is 8 lower-case hex characters.'

function requireCrypto(fn: string): Crypto {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') return crypto
  throw new Error(
    `${fn}: crypto.getRandomValues is not available -- cannot generate secure random values`,
  )
}

/** Uniform-enough crypto random integer in [min, max]. */
export function randomInt(min: number, max: number): number {
  const range = max - min + 1
  const bytes = requireCrypto('randomInt').getRandomValues(new Uint32Array(1))
  return min + (bytes[0] % range)
}

/** `length` lower-case hex characters from crypto randomness. */
export function randomHex(length: number): string {
  const bytes = requireCrypto('randomHex').getRandomValues(new Uint8Array(Math.ceil(length / 2)))
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
  return out.slice(0, length)
}

function randomOp(): Operation {
  const name = IMAGE_PIPELINE_OPS[randomInt(0, IMAGE_PIPELINE_OPS.length - 1)]
  switch (name) {
    case 'caesar':
      return { op: 'caesar', shift: randomInt(1, 25) }
    case 'xor_encode':
      return { op: 'xor_encode', key: randomInt(1, 127) }
    case 'byte_xor':
      return {
        op: 'byte_xor',
        key: Array.from({ length: randomInt(2, 8) }, () => randomInt(1, 255)),
      }
    default:
      return { op: name }
  }
}

/**
 * Build the pipeline for one issued image challenge. Parameters come from
 * crypto randomness only -- never from the seed's content or the answer.
 */
export function buildImagePipeline(difficulty: Difficulty): Operation[] {
  const [min, max] = OP_COUNT[difficulty] ?? OP_COUNT.medium
  const count = randomInt(min, max)
  const pipeline: Operation[] = []
  for (let i = 0; i < count; i++) pipeline.push(randomOp())
  pipeline.push({ op: 'sha256' }, { op: 'substring', start: 0, end: IMAGE_ANSWER_LENGTH })
  return pipeline
}

// A Map, not an object literal: a lookup must never hit an inherited property
// ("constructor", "__proto__" are valid one-word answers).
const NUMBER_WORDS: ReadonlyMap<string, string> = new Map(
  [
    'zero',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'eleven',
    'twelve',
    'thirteen',
    'fourteen',
    'fifteen',
    'sixteen',
    'seventeen',
    'eighteen',
    'nineteen',
    'twenty',
  ].map((word, n) => [word, String(n)]),
)

/** Trim, lower-case, collapse inner whitespace. Used by both modes. */
export function normaliseBasic(answer: string): string {
  return answer.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Normalise a visual answer for pipeline mode: {@link normaliseBasic}, then a
 * number word that is the WHOLE answer becomes digits ("Three" -> "3"). Never
 * per token: "one way" stays "one way".
 */
export function normaliseVisualAnswer(answer: string): string {
  const basic = normaliseBasic(answer)
  return NUMBER_WORDS.get(basic) ?? basic
}

/** Printable ASCII only (0x20-0x7E): what pipeline-mode visual answers may contain. */
export function isPrintableAscii(s: string): boolean {
  return /^[\x20-\x7e]*$/.test(s)
}

/** Separator between the per-image answers of a multi-image challenge. */
export const VISUAL_ANSWER_SEPARATOR = '|'

/** Shown to agents when a challenge carries several images. */
export const IMAGE_MULTI_INPUT_FORMAT =
  'Answer every image, in order. Normalise each answer (trimmed, lower-case, single spaces, a number ' +
  "written as digits), join them with '|' and no spaces (e.g. 3|robot|banana), then run the pipeline " +
  "on seed + ':' + that string. The result is 8 lower-case hex characters."

/**
 * Pipeline input for a multi-image challenge: every answer normalised on its
 * own ({@link normaliseVisualAnswer}), joined with `|` in image order.
 */
export function joinVisualAnswers(answers: readonly string[]): string {
  return answers.map(normaliseVisualAnswer).join(VISUAL_ANSWER_SEPARATOR)
}

/**
 * The 8-char answer for `visualAnswer` under `seed` + `pipeline`. Pass an
 * array for a multi-image challenge (one answer per image, in order).
 */
export function computeImageAnswer(
  seed: string,
  pipeline: Operation[],
  visualAnswer: string | readonly string[],
): string {
  const input =
    typeof visualAnswer === 'string'
      ? normaliseVisualAnswer(visualAnswer)
      : joinVisualAnswers(visualAnswer)
  return executePipeline(seed + ':' + input, pipeline)
}
