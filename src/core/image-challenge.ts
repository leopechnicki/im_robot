/**
 * AI Image Challenge — foundation for AI-generated image verification.
 *
 * This module provides the types, configuration, and pool management
 * for image-based challenges where AI-generated images serve as
 * verification material.
 *
 * **Concept:** Pre-generate pools of AI images with known ground truth
 * (e.g., "a kitchen with 3 apples" -> answer is "3"), then serve them
 * as challenges. Agents parse the structured challenge data; humans
 * would need to visually interpret the scene AND solve the pipeline.
 *
 * **Supported providers:**
 * - `picsum`    -- Lorem Picsum placeholder images (free, no auth)
 * - `openai`    -- OpenAI DALL-E (requires API key)
 * - `stability` -- Stability AI (requires API key)
 * - `custom`    -- bring your own generator function
 * - `static`    -- serve from pre-built image arrays (no network)
 *
 * A provider is required. Constructing a pool without one, or with an
 * unknown `type`, throws immediately.
 *
 * @example
 * ```typescript
 * import { ImageChallengePool } from 'imrobot/core'
 *
 * // Bring your own image generator
 * const pool = new ImageChallengePool({
 *   provider: { type: 'custom', generate: async (prompt) => ({ imageUrl: await myGenerator(prompt) }) },
 *   poolSize: 20,
 *   challengeTypes: ['object_count', 'spatial_reasoning'],
 * })
 * await pool.initialize()
 *
 * const challenge = pool.getChallenge()
 * ```
 */

import type { Difficulty, Operation } from './types'
import { constantTimeEqual } from './hmac'
import {
  IMAGE_INPUT_FORMAT,
  IMAGE_MULTI_INPUT_FORMAT,
  buildImagePipeline,
  computeImageAnswer,
  joinVisualAnswers,
  isPrintableAscii,
  normaliseBasic,
  normaliseVisualAnswer,
  randomHex,
  randomInt,
} from './image-pipeline'

// ---------------------------------------------------------------------------
// Image Challenge Types
// ---------------------------------------------------------------------------

/** Types of visual challenges that can be generated */
export type ImageChallengeType =
  | 'object_count' // "How many X are in the image?"
  | 'spatial_reasoning' // "What is to the left of the red car?"
  | 'color_identification' // "What color is the largest object?"
  | 'scene_description' // "Describe the scene in one word"
  | 'text_recognition' // "What text appears in the image?"
  | 'odd_one_out' // "Which image doesn't belong?" (multi-image)

const IMAGE_CHALLENGE_TYPES: readonly ImageChallengeType[] = [
  'object_count',
  'spatial_reasoning',
  'color_identification',
  'scene_description',
  'text_recognition',
  'odd_one_out',
]

/** A single image challenge with known ground truth */
export interface ImageChallenge {
  /** Unique challenge identifier */
  id: string
  /** Challenge type */
  type: ImageChallengeType
  /** URL or base64 data URI of the generated image */
  imageUrl: string
  /** The question posed to the agent */
  question: string
  /**
   * The expected answer. In the default mode this is the visual ground truth
   * (e.g. `"3"`). For an instance issued in `pipeline` mode it is the expected
   * 8-char pipeline output for the canonical visual answer; the visual truth
   * is in {@link ImageChallenge.visualAnswer}. Never send it to a client.
   */
  answer: string
  /** The prompt used to generate the image (for auditing) */
  generationPrompt: string
  /** When this challenge was generated */
  generatedAt: number
  /** Difficulty level */
  difficulty: Difficulty
  /**
   * Optional: alternative acceptable answers. In `pipeline` mode: the expected
   * pipeline outputs of the other acceptable visual answers.
   */
  acceptableAnswers?: string[]
  /** Optional: image dimensions */
  dimensions?: { width: number; height: number }
  /** Optional: additional metadata from the provider */
  metadata?: Record<string, unknown>
  /** `pipeline` mode only: the canonical visual answer, normalised. Server-side only. */
  visualAnswer?: string
  /** `pipeline` mode only: fresh random seed of this issued instance. */
  seed?: string
  /** `pipeline` mode only: operations to run on `seed + ':' + visualAnswer`. */
  pipeline?: Operation[]
  /** `pipeline` mode only: when this instance was issued (ms since epoch). */
  issuedAt?: number
  /** `pipeline` mode only: after this time (ms since epoch) the instance no longer verifies. */
  expiresAt?: number
  /** `pipeline` mode only: how to normalise the visual answer before running the pipeline. */
  inputFormat?: string
  /**
   * `pipeline` mode with `imagesPerChallenge` > 1: every image of this
   * instance, in answer order (the first one is also in `imageUrl` /
   * `question`). The agent answers all of them; one wrong image fails the lot.
   */
  images?: ImageChallengeImage[]
}

/** One image of a multi-image challenge (safe to send to a client). */
export interface ImageChallengeImage {
  imageUrl: string
  question: string
  type: ImageChallengeType
  dimensions?: { width: number; height: number }
}

/**
 * The part of an image challenge that is safe to send to a client: no answer,
 * acceptable answers, visual answer, generation prompt or provider metadata.
 */
export interface PublicImageChallenge {
  id: string
  type: ImageChallengeType
  imageUrl: string
  question: string
  difficulty: Difficulty
  dimensions?: { width: number; height: number }
  seed?: string
  pipeline?: Operation[]
  issuedAt?: number
  expiresAt?: number
  inputFormat?: string
  /** Multi-image instances: every image, in answer order. */
  images?: ImageChallengeImage[]
}

/** Counters for generated providers (`pool.stats`). */
export interface ImageChallengePoolStats {
  /** Images that made it into the pool */
  generated: number
  /** Generated images the `validate` hook rejected (false or throw) */
  rejected: number
  /** Provider calls that threw */
  failed: number
}

/** Template for generating image challenges */
export interface ImageChallengeTemplate {
  /** Challenge type this template produces */
  type: ImageChallengeType
  /** Function that generates a prompt and expected answer */
  generate: (difficulty: Difficulty) => {
    prompt: string
    question: string
    answer: string
    acceptableAnswers?: string[]
  }
}

// ---------------------------------------------------------------------------
// Provider Configuration
// ---------------------------------------------------------------------------

/**
 * Lorem Picsum provider -- deterministic placeholder images (free, no auth).
 *
 * Useful for development, testing, and pre-production environments where
 * real AI generation is not needed. Images are served from a CDN with
 * consistent URLs based on a numeric seed.
 *
 * Note: Picsum images are generic photographs, not prompt-matched. Use this
 * provider when you need a fast, reliable image source and do NOT need the
 * visual content to match the challenge prompt.
 *
 * @see https://picsum.photos
 *
 * @example
 * ```typescript
 * const pool = new ImageChallengePool({
 *   provider: { type: 'picsum' },
 * })
 * ```
 */
export interface PicsumProviderConfig {
  type: 'picsum'
  /** Image width in pixels (default: 512) */
  width?: number
  /** Image height in pixels (default: 512) */
  height?: number
  /**
   * Whether to use a random seed per image (default: true).
   * Set false to use sequential seeds starting from seedStart.
   */
  randomSeed?: boolean
  /** Starting seed for sequential mode (default: 1) */
  seedStart?: number
  /** Apply a grayscale filter (default: false) */
  grayscale?: boolean
  /** Blur radius 1-10 (default: undefined = no blur) */
  blur?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
}

/** OpenAI DALL-E provider configuration */
export interface OpenAIProviderConfig {
  type: 'openai'
  /** OpenAI API key */
  apiKey: string
  /** Model to use (default: 'dall-e-3') */
  model?: 'dall-e-2' | 'dall-e-3'
  /** Image size (default: '512x512') */
  size?: '256x256' | '512x512' | '1024x1024'
  /** Image quality (default: 'standard') */
  quality?: 'standard' | 'hd'
}

/** Stability AI provider configuration */
export interface StabilityProviderConfig {
  type: 'stability'
  /** Stability AI API key */
  apiKey: string
  /** Engine/model ID (default: 'stable-diffusion-xl-1024-v1-0') */
  engineId?: string
  /** Image dimensions */
  width?: number
  height?: number
}

/** Custom provider -- bring your own image generator */
export interface CustomProviderConfig {
  type: 'custom'
  /**
   * Generate an image from a text prompt.
   * Must return a URL or base64 data URI.
   */
  generate: (prompt: string) => Promise<{ imageUrl: string; metadata?: Record<string, unknown> }>
}

/** Static provider -- serve from pre-generated image pool (no API needed) */
export interface StaticProviderConfig {
  type: 'static'
  /** Pre-generated images with their challenge data */
  images: Array<{
    imageUrl: string
    type: ImageChallengeType
    question: string
    answer: string
    acceptableAnswers?: string[]
    metadata?: Record<string, unknown>
    /** Optional: image dimensions, passed through to the challenge */
    dimensions?: { width: number; height: number }
  }>
}

export type ImageProviderConfig =
  | PicsumProviderConfig
  | OpenAIProviderConfig
  | StabilityProviderConfig
  | CustomProviderConfig
  | StaticProviderConfig

// ---------------------------------------------------------------------------
// Pool Configuration
// ---------------------------------------------------------------------------

export interface ImageChallengePoolConfig {
  /** Image generation provider */
  provider: ImageProviderConfig
  /** Number of challenges to keep in pool (default: 50) */
  poolSize?: number
  /** Which challenge types to generate (default: all) */
  challengeTypes?: ImageChallengeType[]
  /** How often to rotate the pool in ms (default: 1 hour) */
  rotationIntervalMs?: number
  /** Difficulty level for generated challenges (default: 'medium') */
  difficulty?: Difficulty
  /** Maximum concurrent generation requests (default: 5) */
  concurrency?: number
  /**
   * "Vision + pipeline" mode (default: off). When on, every `getChallenge()`
   * issues a fresh instance: new random id and seed, a pipeline of injective
   * operations ending `sha256 -> substring(0, 8)`, and an expiry. The answer is
   * `pipeline(seed + ':' + whatIsInTheImage)` -- 8 hex chars -- so solving it
   * needs both vision and tools. Send `toPublicChallenge(c)` to the client.
   *
   * Strength = the size of the visual answer space (a count of 2-7 is about
   * 1-in-6 for a blind guess), not the 8-char output. Prefer open-vocabulary
   * types (text, odd one out), and rate-limit issuing.
   *
   * Issued instances live in this process's memory: run one pool per process
   * and route verification to the process that issued (sticky sessions) or
   * keep it single-instance.
   */
  pipeline?: boolean | ImagePipelineOptions
  /**
   * `pipeline` mode only: attempts per issued instance (default: 1). Every
   * `verifyAnswer` call counts, including an empty submission; a correct
   * answer consumes the instance anyway (one-shot). Setting it without
   * `pipeline` throws: a cap per shared pool entry would let any client
   * retire the pool for everyone.
   */
  maxAttempts?: number
  /** `pipeline` mode: lifetime of an issued instance in ms (default: 60 000). */
  ttlMs?: number
  /**
   * `pipeline` mode: cap on live issued instances (default: 10 000). Over the
   * cap, expired instances are pruned, then the oldest are evicted -- so put
   * issuing behind your rate limit, or a flood of requests evicts real users'
   * live challenges.
   */
  maxIssued?: number
  /** Generated providers: extra attempts per image after a failure or rejection (default: 0). */
  retries?: number
  /**
   * Generated providers: check each generated challenge before it joins the
   * pool (e.g. a vision model that must answer the question correctly).
   * Return false or throw to reject it; it is regenerated up to `retries`
   * times, then dropped. Counted in `pool.stats`.
   */
  validate?: (challenge: ImageChallenge) => boolean | Promise<boolean>
}

/** Options for `pipeline` mode. */
export interface ImagePipelineOptions {
  /** Pipeline length: easy 1-2, medium 2-3, hard 3-4 ops before the tail (default: the pool's difficulty). */
  difficulty?: Difficulty
  /**
   * Images per issued instance, 1-5 (default 1; since 1.1.0). With 3, the
   * agent answers three different pool images and the pipeline runs on all
   * three answers joined with `|` (see `IMAGE_MULTI_INPUT_FORMAT`): one wrong
   * image fails the challenge, so a blind guess that hits 1 image in 6 hits
   * 3 in a row about 1 time in 216. `getChallenge()` returns null while the
   * pool holds fewer distinct images than this.
   */
  imagesPerChallenge?: number
}

/** Largest `imagesPerChallenge`. */
const MAX_IMAGES_PER_CHALLENGE = 5

/**
 * Most accepted-answer combinations one multi-image instance may have (the
 * product of each image's accepted answers). Every combination runs the
 * pipeline at issue time and is kept until the instance is answered.
 */
export const MAX_ANSWER_COMBINATIONS = 4096

function optionCount(c: { answer: string; acceptableAnswers?: readonly string[] }): number {
  return unique([c.answer, ...(c.acceptableAnswers ?? [])].map(normaliseVisualAnswer)).length
}

/** Worst case over any `n` distinct entries: the product of the `n` largest option counts. */
function worstCombinations(
  entries: ReadonlyArray<{ answer: string; acceptableAnswers?: readonly string[] }>,
  n: number,
): number {
  return entries
    .map(optionCount)
    .sort((a, b) => b - a)
    .slice(0, n)
    .reduce((p, x) => p * x, 1)
}

/** Default lifetime of an issued pipeline-mode instance. */
const DEFAULT_IMAGE_TTL_MS = 60_000
const DEFAULT_MAX_ISSUED = 10_000

// ---------------------------------------------------------------------------
// Built-in Challenge Templates
// ---------------------------------------------------------------------------

function pickRandom<T>(arr: readonly T[]): T {
  return arr[randomInt(0, arr.length - 1)]
}

// Wider lists since 1.1.0: a bigger answer space makes a blind guess rarer.
const OBJECTS = [
  'apples',
  'chairs',
  'books',
  'cups',
  'birds',
  'flowers',
  'cars',
  'trees',
  'balls',
  'lamps',
  'shoes',
  'clocks',
]
const COLORS = [
  'red',
  'blue',
  'green',
  'yellow',
  'orange',
  'purple',
  'white',
  'black',
  'pink',
  'brown',
  'gray',
]
const SCENES = [
  'kitchen',
  'park',
  'office',
  'street',
  'beach',
  'forest',
  'classroom',
  'garden',
  'library',
  'market',
  'harbor',
  'desert',
]
const WORDS = [
  'HELLO',
  'ROBOT',
  'VERIFY',
  'AGENT',
  'ACCESS',
  'SECURE',
  'TOKEN',
  'PROOF',
  'ORBIT',
  'PIXEL',
  'CIPHER',
  'VECTOR',
  'SIGNAL',
  'KERNEL',
  'BINARY',
  'MATRIX',
]
const POSITIONS = ['left', 'right', 'above', 'below', 'behind', 'in front of']

/** Built-in templates for each challenge type */
export const IMAGE_CHALLENGE_TEMPLATES: Record<ImageChallengeType, ImageChallengeTemplate> = {
  object_count: {
    type: 'object_count',
    generate: (difficulty) => {
      const count =
        difficulty === 'easy'
          ? randomInt(1, 4)
          : difficulty === 'medium'
            ? randomInt(2, 9)
            : randomInt(3, 12)
      const object = pickRandom(OBJECTS)
      const color = pickRandom(COLORS)
      const scene = pickRandom(SCENES)
      return {
        prompt: `A photorealistic ${scene} scene containing exactly ${count} ${color} ${object}. Clear, well-lit, easy to count. No ambiguity.`,
        question: `How many ${color} ${object} are in the image?`,
        answer: String(count),
        acceptableAnswers: [String(count)],
      }
    },
  },

  spatial_reasoning: {
    type: 'spatial_reasoning',
    generate: (_difficulty) => {
      const obj1 = pickRandom(OBJECTS)
      const obj2 = pickRandom(OBJECTS.filter((o) => o !== obj1))
      const position = pickRandom(POSITIONS)
      const color = pickRandom(COLORS)
      return {
        prompt: `A clear scene with a ${color} ${obj1} positioned ${position} a ${obj2}. Simple layout, photorealistic.`,
        question: `What is ${position} the ${obj2}?`,
        answer: `${color} ${obj1}`,
        acceptableAnswers: [`${color} ${obj1}`, obj1, `a ${color} ${obj1}`],
      }
    },
  },

  color_identification: {
    type: 'color_identification',
    generate: () => {
      const color = pickRandom(COLORS)
      const object = pickRandom(OBJECTS)
      const scene = pickRandom(SCENES)
      return {
        prompt: `A ${scene} with one large ${color} ${object} as the dominant object. Photorealistic, clear.`,
        question: 'What color is the largest object in the image?',
        answer: color,
        acceptableAnswers: [color],
      }
    },
  },

  scene_description: {
    type: 'scene_description',
    generate: () => {
      const scene = pickRandom(SCENES)
      return {
        prompt: `A typical ${scene} scene. Photorealistic, no text, clear subject.`,
        question: 'What type of place is shown in this image? (one word)',
        answer: scene,
        acceptableAnswers: [scene],
      }
    },
  },

  text_recognition: {
    type: 'text_recognition',
    generate: (difficulty) => {
      const word = pickRandom(WORDS)
      const distortion = difficulty === 'hard' ? 'slightly distorted' : 'clear'
      return {
        prompt: `A sign or banner displaying the word "${word}" in large ${distortion} letters. Simple background, easy to read.`,
        question: 'What word is displayed in the image?',
        answer: word,
        acceptableAnswers: [word, word.toLowerCase()],
      }
    },
  },

  odd_one_out: {
    type: 'odd_one_out',
    generate: () => {
      const mainObject = pickRandom(OBJECTS)
      const oddObject = pickRandom(OBJECTS.filter((o) => o !== mainObject))
      return {
        prompt: `Four ${mainObject} and one ${oddObject} arranged in a row. Photorealistic, clear difference.`,
        question: 'Which object does not belong with the others?',
        answer: oddObject,
        acceptableAnswers: [oddObject, `the ${oddObject}`, `a ${oddObject}`],
      }
    },
  },
}

// ---------------------------------------------------------------------------
// Provider Implementations -- internal helpers
// ---------------------------------------------------------------------------

/** Provider `type` values accepted by {@link ImageChallengePool}. */
const SUPPORTED_PROVIDER_TYPES: ReadonlyArray<ImageProviderConfig['type']> = [
  'picsum',
  'openai',
  'stability',
  'custom',
  'static',
]

/**
 * Fail fast on a missing or unknown provider. Generation errors are
 * swallowed per-image by the pool (a failed image is just skipped), so an
 * unsupported provider would otherwise yield a silently empty pool.
 */
function assertSupportedProvider(provider: unknown): asserts provider is ImageProviderConfig {
  const type =
    provider !== null && typeof provider === 'object'
      ? (provider as { type?: unknown }).type
      : undefined
  if (typeof type === 'string' && (SUPPORTED_PROVIDER_TYPES as readonly string[]).includes(type)) {
    return
  }
  const got =
    provider === undefined || provider === null ? 'no provider' : `type ${JSON.stringify(type)}`
  throw new Error(
    `ImageChallengePool: a supported image provider is required (got ${got}). ` +
      `Supported provider types: ${SUPPORTED_PROVIDER_TYPES.map((t) => `'${t}'`).join(', ')}. ` +
      `Use { type: 'custom', generate } to plug in your own image generator.`,
  )
}

/**
 * Generate an image URL via Lorem Picsum (free, no auth).
 *
 * Picsum serves random photographs from Unsplash. Images are NOT
 * prompt-matched -- they are selected by a numeric seed only.
 * Use this provider for testing, CI, or any scenario where you need
 * a reliable image URL without real AI generation.
 *
 * URL format: https://picsum.photos/seed/{seed}/{width}/{height}
 * The /seed/{n}/ path makes images deterministic per seed.
 */
function generatePicsum(
  _prompt: string,
  config: PicsumProviderConfig,
  sequentialIndex: number,
): { imageUrl: string; metadata: Record<string, unknown> } {
  const width = config.width ?? 512
  const height = config.height ?? 512

  // Build a numeric seed. In random mode pick a fresh integer per call;
  // in sequential mode increment from seedStart.
  const useRandom = config.randomSeed ?? true
  const seed = useRandom ? randomInt(0, 99_999) : (config.seedStart ?? 1) + sequentialIndex

  let url = `https://picsum.photos/seed/${seed}/${width}/${height}`
  const extras: string[] = []
  if (config.grayscale) extras.push('grayscale')
  if (config.blur !== undefined) extras.push(`blur=${config.blur}`)
  if (extras.length > 0) url += `?${extras.join('&')}`

  return {
    imageUrl: url,
    metadata: {
      provider: 'picsum',
      seed,
      width,
      height,
      grayscale: config.grayscale ?? false,
      blur: config.blur,
    },
  }
}

// ---------------------------------------------------------------------------
// Pipeline mode -- public helpers
// ---------------------------------------------------------------------------

interface IssuedEntry {
  /** Expected pipeline outputs (canonical first), snapshotted at issue time. */
  expected: string[]
  expiresAt: number
  attempts: number
}

function newId(): string {
  return `img_${randomHex(24)}`
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values))
}

function optionalInt(value: unknown, name: string, min: number): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    throw new Error(
      `ImageChallengePool: ${name} must be an integer >= ${min} (got ${String(value)})`,
    )
  }
  return value
}

/**
 * Reject static entries that could never be answered correctly -- or worse,
 * that an empty submission would pass (an empty answer used to make
 * `verifyAnswer(id, '')` return true).
 */
function validateStaticImage(img: unknown, index: number, pipelineMode: boolean): void {
  const fail = (reason: string): never => {
    throw new Error(`ImageChallengePool: static image ${index}: ${reason}`)
  }
  if (img === null || typeof img !== 'object') fail('must be an object')
  const entry = img as Record<string, unknown>
  if (typeof entry.imageUrl !== 'string' || entry.imageUrl.trim() === '') {
    fail('imageUrl must be a non-empty string')
  }
  if (!IMAGE_CHALLENGE_TYPES.includes(entry.type as ImageChallengeType)) {
    fail(`unknown type ${JSON.stringify(entry.type)}`)
  }
  if (typeof entry.question !== 'string' || entry.question.trim() === '') {
    fail('question must be a non-empty string')
  }
  const answers: unknown[] = [entry.answer]
  if (entry.acceptableAnswers !== undefined) {
    if (!Array.isArray(entry.acceptableAnswers)) fail('acceptableAnswers must be an array')
    answers.push(...(entry.acceptableAnswers as unknown[]))
  }
  answers.forEach((a, k) => {
    const label = k === 0 ? 'answer' : `acceptableAnswers[${k - 1}]`
    if (typeof a !== 'string' || normaliseBasic(a) === '') fail(`${label} must not be empty`)
    if (pipelineMode && !isPrintableAscii(normaliseBasic(a as string))) {
      fail(`${label} must be printable ASCII in pipeline mode`)
    }
  })
}

/**
 * Reduce a challenge to the fields that are safe to send to a client. Never
 * includes `answer`, `acceptableAnswers`, `visualAnswer`, `generationPrompt`
 * or `metadata`.
 */
export function toPublicChallenge(challenge: ImageChallenge): PublicImageChallenge {
  const pub: PublicImageChallenge = {
    id: challenge.id,
    type: challenge.type,
    imageUrl: challenge.imageUrl,
    question: challenge.question,
    difficulty: challenge.difficulty,
  }
  if (challenge.dimensions) {
    pub.dimensions = { width: challenge.dimensions.width, height: challenge.dimensions.height }
  }
  if (challenge.seed !== undefined && challenge.pipeline) {
    pub.seed = challenge.seed
    pub.pipeline = challenge.pipeline.map((op) => JSON.parse(JSON.stringify(op)) as Operation)
    pub.issuedAt = challenge.issuedAt
    pub.expiresAt = challenge.expiresAt
    pub.inputFormat = challenge.inputFormat
  }
  if (challenge.images) {
    pub.images = challenge.images.map((img) => ({
      imageUrl: img.imageUrl,
      question: img.question,
      type: img.type,
      ...(img.dimensions
        ? { dimensions: { width: img.dimensions.width, height: img.dimensions.height } }
        : {}),
    }))
  }
  return pub
}

/**
 * Agent side of `pipeline` mode: turn what you see in the image into the
 * final answer. Normalises `visualAnswer` (trim, lower-case, single spaces,
 * a number word as digits), then runs the pipeline on `seed + ':' + answer`.
 *
 * @example
 * ```typescript
 * const seen = await myVisionModel(challenge.imageUrl, challenge.question) // "3"
 * const answer = solveImageChallenge(challenge, seen) // e.g. "3fa92c1d"
 *
 * // Several images: one answer per image, in order (joined with '|')
 * const multi = solveImageChallenge(challenge, ['3', 'robot', 'banana'])
 * ```
 */
export function solveImageChallenge(
  challenge: Pick<PublicImageChallenge, 'seed' | 'pipeline'>,
  visualAnswer: string | readonly string[],
): string {
  if (typeof challenge?.seed !== 'string' || !Array.isArray(challenge.pipeline)) {
    throw new Error(
      'solveImageChallenge: the challenge has no seed/pipeline -- it was not issued in pipeline mode',
    )
  }
  return computeImageAnswer(challenge.seed, challenge.pipeline, visualAnswer)
}

// ---------------------------------------------------------------------------
// Image Challenge Pool
// ---------------------------------------------------------------------------

/**
 * Manages a rotating pool of pre-generated image challenges.
 *
 * For production use, pre-generate images in batch (e.g., nightly cron)
 * and use the `static` provider to serve them. This avoids real-time
 * generation latency and API costs.
 *
 * For development/testing, use the `picsum` provider for instant, free
 * placeholder images. For real AI images, plug in your own generator via
 * the `custom` provider.
 *
 * The constructor throws if `provider` is missing or its `type` is not
 * supported.
 *
 * @example Custom generator
 * ```typescript
 * const pool = new ImageChallengePool({
 *   provider: { type: 'custom', generate: async (prompt) => ({ imageUrl: await myGenerator(prompt) }) },
 *   poolSize: 20,
 * })
 * await pool.initialize()
 * const challenge = pool.getChallenge()
 * ```
 *
 * @example Picsum (fast test/dev placeholder)
 * ```typescript
 * const pool = new ImageChallengePool({
 *   provider: { type: 'picsum' },
 *   poolSize: 10,
 * })
 * await pool.initialize()
 * ```
 */
export class ImageChallengePool {
  private readonly config: Required<
    Pick<
      ImageChallengePoolConfig,
      'poolSize' | 'challengeTypes' | 'rotationIntervalMs' | 'difficulty' | 'concurrency'
    >
  > & {
    provider: ImageProviderConfig
    retries: number
    validate?: ImageChallengePoolConfig['validate']
  }

  /** `pipeline` mode settings, or undefined when the mode is off. */
  private readonly pipelineMode?: {
    difficulty: Difficulty
    ttlMs: number
    maxAttempts: number
    maxIssued: number
    imagesPerChallenge: number
  }

  private pool: ImageChallenge[] = []
  private usedIds = new Set<string>()
  private rotationTimer?: ReturnType<typeof setInterval>
  private picsumSequentialIndex = 0
  /** `pipeline` mode: live issued instances, oldest first (Map keeps insertion order). */
  private issued = new Map<string, IssuedEntry>()
  /** Latest `expiresAt` handed out: keeps `issued` in expiry order if the wall clock steps back. */
  private lastExpiresAt = 0
  private counters: ImageChallengePoolStats = { generated: 0, rejected: 0, failed: 0 }

  constructor(config: ImageChallengePoolConfig) {
    assertSupportedProvider(config?.provider)
    const retries = optionalInt(config.retries, 'retries', 0) ?? 0
    const maxAttempts = optionalInt(config.maxAttempts, 'maxAttempts', 1)
    if (config.validate !== undefined && typeof config.validate !== 'function') {
      throw new Error('ImageChallengePool: validate must be a function')
    }
    this.config = {
      provider: config.provider,
      poolSize: config.poolSize ?? 50,
      // Every type by default (since 1.1.0; was count/spatial/color only):
      // open-vocabulary types (text, odd one out) widen the answer space.
      challengeTypes: config.challengeTypes ?? [...IMAGE_CHALLENGE_TYPES],
      rotationIntervalMs: config.rotationIntervalMs ?? 3_600_000,
      difficulty: config.difficulty ?? 'medium',
      concurrency: config.concurrency ?? 5,
      retries,
      validate: config.validate,
    }
    if (config.pipeline) {
      const opts = typeof config.pipeline === 'object' ? config.pipeline : {}
      const imagesPerChallenge = optionalInt(opts.imagesPerChallenge, 'imagesPerChallenge', 1) ?? 1
      if (imagesPerChallenge > MAX_IMAGES_PER_CHALLENGE) {
        throw new Error(
          `ImageChallengePool: imagesPerChallenge must be at most ${MAX_IMAGES_PER_CHALLENGE}`,
        )
      }
      this.pipelineMode = {
        imagesPerChallenge,
        difficulty: opts.difficulty ?? this.config.difficulty,
        ttlMs: optionalInt(config.ttlMs, 'ttlMs', 1) ?? DEFAULT_IMAGE_TTL_MS,
        maxAttempts: maxAttempts ?? 1,
        maxIssued: optionalInt(config.maxIssued, 'maxIssued', 1) ?? DEFAULT_MAX_ISSUED,
      }
    } else {
      for (const [name, value] of [
        ['maxAttempts', config.maxAttempts],
        ['ttlMs', config.ttlMs],
        ['maxIssued', config.maxIssued],
      ] as const) {
        if (value !== undefined) {
          throw new Error(`ImageChallengePool: ${name} requires pipeline mode (pipeline: true)`)
        }
      }
    }
  }

  /**
   * Initialize the pool. For static providers, validates and loads the
   * images immediately (throws on an invalid entry). For API providers,
   * generates the initial batch.
   */
  async initialize(): Promise<void> {
    if (this.config.provider.type === 'static') {
      const images = this.config.provider.images
      images.forEach((img, i) => validateStaticImage(img, i, this.pipelineMode !== undefined))
      const n = this.pipelineMode?.imagesPerChallenge ?? 1
      if (n > 1 && worstCombinations(images, n) > MAX_ANSWER_COMBINATIONS) {
        throw new Error(
          `ImageChallengePool: with imagesPerChallenge ${n}, these entries allow more than ` +
            `${MAX_ANSWER_COMBINATIONS} accepted-answer combinations per challenge; ` +
            'trim acceptableAnswers or use fewer images per challenge',
        )
      }
      this.pool = images.map((img) => ({
        id: newId(),
        type: img.type,
        imageUrl: img.imageUrl,
        question: img.question,
        answer: img.answer,
        generationPrompt: '(static)',
        generatedAt: Date.now(),
        difficulty: this.config.difficulty,
        acceptableAnswers: img.acceptableAnswers,
        ...(img.dimensions ? { dimensions: img.dimensions } : {}),
        metadata: img.metadata,
      }))
      return
    }

    await this.fillPool()

    // Start rotation timer
    if (this.config.rotationIntervalMs > 0) {
      this.rotationTimer = setInterval(() => {
        this.rotatePool()
      }, this.config.rotationIntervalMs)
      this.rotationTimer.unref?.()
    }
  }

  /**
   * Get a random challenge from the pool.
   * Marks it as used to avoid repetition within a session.
   *
   * In `pipeline` mode this issues a fresh instance (new id, seed, pipeline,
   * expiry) built on a pool image; send `toPublicChallenge(result)` to the
   * client and keep the rest on the server.
   */
  getChallenge(): ImageChallenge | null {
    const n = this.pipelineMode?.imagesPerChallenge ?? 1
    if (n > 1) {
      const bases = this.pickDistinct(n)
      return bases ? this.issue(bases) : null
    }
    const base = this.pick()
    if (!base) return null
    return this.pipelineMode ? this.issue([base]) : base
  }

  /**
   * `getChallenge()` reduced to the fields that are safe to send to a client
   * (see {@link toPublicChallenge}). Returns null when the pool is empty.
   */
  getPublicChallenge(): PublicImageChallenge | null {
    const challenge = this.getChallenge()
    return challenge ? toPublicChallenge(challenge) : null
  }

  /**
   * Verify an answer against an image challenge.
   * Supports fuzzy matching via acceptableAnswers (trim, case and inner
   * whitespace are ignored). An empty answer never verifies.
   *
   * `pipeline` mode: only ids from `getChallenge()` verify, until they expire,
   * are solved (one-shot) or run out of attempts. The attempt is counted
   * before the comparison, and every expected answer is compared in constant
   * time.
   */
  verifyAnswer(challengeId: string, answer: string): boolean {
    if (typeof challengeId !== 'string' || typeof answer !== 'string') return false
    return this.pipelineMode
      ? this.verifyIssued(challengeId, answer, this.pipelineMode.maxAttempts)
      : this.verifyLegacy(challengeId, answer)
  }

  /** Get current pool size */
  get size(): number {
    return this.pool.length
  }

  /** `pipeline` mode: number of live (not yet solved, expired or evicted) issued instances. */
  get issuedCount(): number {
    this.pruneIssued(Date.now())
    return this.issued.size
  }

  /** Generated providers: how many images joined the pool, were rejected by `validate`, or failed. */
  get stats(): ImageChallengePoolStats {
    return { ...this.counters }
  }

  /** Destroy the pool and stop rotation. Also forgets every issued instance. */
  destroy(): void {
    if (this.rotationTimer) {
      clearInterval(this.rotationTimer)
      this.rotationTimer = undefined
    }
    this.pool = []
    this.usedIds.clear()
    this.issued.clear()
  }

  // ---- Private helpers ----

  private pick(): ImageChallenge | null {
    const available = this.pool.filter((c) => !this.usedIds.has(c.id))
    if (available.length === 0) {
      // Reset used set if all have been used
      this.usedIds.clear()
      if (this.pool.length === 0) return null
      return pickRandom(this.pool)
    }

    const challenge = pickRandom(available)
    this.usedIds.add(challenge.id)
    return challenge
  }

  /** `n` different pool images (each marked used); null if the pool has fewer than `n`. */
  private pickDistinct(n: number): ImageChallenge[] | null {
    if (this.pool.length < n) return null
    const out: ImageChallenge[] = []
    for (let i = 0; i < n; i++) {
      let available = this.pool.filter((c) => !this.usedIds.has(c.id) && !out.includes(c))
      if (available.length === 0) {
        this.usedIds.clear()
        available = this.pool.filter((c) => !out.includes(c))
      }
      const c = pickRandom(available)
      this.usedIds.add(c.id)
      out.push(c)
    }
    return out
  }

  private issue(bases: ImageChallenge[]): ImageChallenge {
    const base = bases[0]
    const mode = this.pipelineMode!
    const now = Date.now()
    // Never earlier than the previous instance's expiry, so insertion order stays
    // expiry order (pruneIssued stops at the first live entry, the cap evicts the
    // oldest) even if the system clock is adjusted backwards.
    const expiresAt = Math.max(now + mode.ttlMs, this.lastExpiresAt)
    this.lastExpiresAt = expiresAt
    const seed = randomHex(16)
    const pipeline = buildImagePipeline(mode.difficulty)
    // Per image: the canonical answer first, then the other acceptable ones.
    const options = bases.map((b) =>
      unique([b.answer, ...(b.acceptableAnswers ?? [])].map(normaliseVisualAnswer)),
    )
    const multi = bases.length > 1
    // Generated pools are not checked up front; refuse rather than hash 100k combinations.
    if (options.reduce((p, o) => p * o.length, 1) > MAX_ANSWER_COMBINATIONS) {
      throw new Error(
        `ImageChallengePool: more than ${MAX_ANSWER_COMBINATIONS} accepted-answer combinations ` +
          'for one challenge; trim acceptableAnswers or use fewer images per challenge',
      )
    }
    // Every combination of acceptable answers (canonical combination first).
    let combos: string[][] = [[]]
    for (const opts of options) combos = combos.flatMap((c) => opts.map((o) => [...c, o]))
    const expected = unique(combos.map((c) => computeImageAnswer(seed, pipeline, multi ? c : c[0])))
    const challenge: ImageChallenge = {
      ...base,
      id: newId(),
      answer: expected[0],
      acceptableAnswers: expected.slice(1),
      visualAnswer: multi ? joinVisualAnswers(combos[0]) : combos[0][0],
      seed,
      pipeline,
      issuedAt: now,
      expiresAt,
      inputFormat: multi ? IMAGE_MULTI_INPUT_FORMAT : IMAGE_INPUT_FORMAT,
    }
    if (multi) {
      challenge.images = bases.map((b) => ({
        imageUrl: b.imageUrl,
        question: b.question,
        type: b.type,
        ...(b.dimensions ? { dimensions: b.dimensions } : {}),
      }))
    }

    this.pruneIssued(now)
    while (this.issued.size >= mode.maxIssued) {
      const oldest = this.issued.keys().next().value as string
      this.issued.delete(oldest)
    }
    // Snapshot of the expected outputs: pool rotation cannot orphan it.
    this.issued.set(challenge.id, { expected, expiresAt: challenge.expiresAt!, attempts: 0 })
    return challenge
  }

  private verifyIssued(id: string, answer: string, maxAttempts: number): boolean {
    const now = Date.now()
    const entry = this.issued.get(id)
    if (!entry) return false
    if (now > entry.expiresAt) {
      this.issued.delete(id)
      return false
    }
    entry.attempts++ // counted before comparing
    const submitted = normaliseBasic(answer)
    let ok = false
    if (submitted !== '') {
      for (const e of entry.expected) {
        // no early exit: every expected answer is compared
        if (constantTimeEqual(submitted, e)) ok = true
      }
    }
    if (ok || entry.attempts >= maxAttempts) this.issued.delete(id)
    return ok
  }

  private verifyLegacy(id: string, answer: string): boolean {
    const challenge = this.pool.find((c) => c.id === id)
    if (!challenge) return false

    const normalizedAnswer = normaliseBasic(answer)
    if (normalizedAnswer === '') return false
    const acceptable = [challenge.answer, ...(challenge.acceptableAnswers ?? [])].map(
      normaliseBasic,
    )
    return acceptable.includes(normalizedAnswer)
  }

  /**
   * Drop expired issued instances. Lazy: runs when an instance is issued and
   * in `issuedCount` (verify checks the one entry it touches), never on a
   * timer. `issue` never hands out an expiry earlier than the previous one and
   * the Map is insertion-ordered, so entries are in expiry order and the walk
   * stops at the first live one.
   */
  private pruneIssued(now: number): void {
    for (const [id, entry] of this.issued) {
      if (now <= entry.expiresAt) break
      this.issued.delete(id)
    }
  }

  private async fillPool(): Promise<void> {
    const needed = this.config.poolSize - this.pool.length
    if (needed <= 0) return

    const batches = Math.ceil(needed / this.config.concurrency)
    for (let b = 0; b < batches; b++) {
      const batchSize = Math.min(this.config.concurrency, needed - b * this.config.concurrency)
      const promises = Array.from({ length: batchSize }, (_, i) =>
        this.generateOne(b * this.config.concurrency + i),
      )
      const results = await Promise.allSettled(promises)
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) {
          this.pool.push(result.value)
        }
      }
    }
  }

  private async generateOne(index: number): Promise<ImageChallenge | null> {
    const type = pickRandom(this.config.challengeTypes)
    const template = IMAGE_CHALLENGE_TEMPLATES[type]
    if (!template) return null

    const { prompt, question, answer, acceptableAnswers } = template.generate(
      this.config.difficulty,
    )

    for (let attempt = 0; attempt <= this.config.retries; attempt++) {
      let imageUrl: string
      let metadata: Record<string, unknown> | undefined
      try {
        ;({ imageUrl, metadata } = await this.generateImage(prompt, index))
      } catch {
        this.counters.failed++
        continue
      }
      const challenge: ImageChallenge = {
        id: newId(),
        type,
        imageUrl,
        question,
        answer,
        generationPrompt: prompt,
        generatedAt: Date.now(),
        difficulty: this.config.difficulty,
        acceptableAnswers,
        metadata,
      }
      if (this.config.validate) {
        let accepted = false
        try {
          accepted = (await this.config.validate(challenge)) === true
        } catch {
          accepted = false
        }
        if (!accepted) {
          this.counters.rejected++
          continue
        }
      }
      this.counters.generated++
      return challenge
    }
    return null
  }

  private async generateImage(
    prompt: string,
    _index: number,
  ): Promise<{ imageUrl: string; metadata?: Record<string, unknown> }> {
    const provider = this.config.provider

    switch (provider.type) {
      case 'picsum': {
        const result = generatePicsum(prompt, provider, this.picsumSequentialIndex)
        this.picsumSequentialIndex++
        return result
      }

      case 'custom':
        return provider.generate(prompt)

      case 'static':
        // Static provider is handled entirely in initialize(); this branch
        // is unreachable at runtime but satisfies the exhaustive type check.
        throw new Error('Static provider does not support dynamic generation')

      case 'openai':
        // OpenAI DALL-E integration is planned.
        // Use the 'custom' provider with your own OpenAI wrapper for now:
        //   provider: { type: 'custom', generate: async (p) => callDallE(p) }
        throw new Error(
          `OpenAI DALL-E provider: pass your API key via the 'custom' provider until direct integration ships. ` +
            `Example: { type: 'custom', generate: async (prompt) => callDallEWrapper(prompt) }`,
        )

      case 'stability':
        // Stability AI integration is planned.
        // Use the 'custom' provider with your own Stability wrapper for now.
        throw new Error(
          `Stability AI provider: pass your API key via the 'custom' provider until direct integration ships. ` +
            `Example: { type: 'custom', generate: async (prompt) => callStabilityWrapper(prompt) }`,
        )
    }
  }

  private async rotatePool(): Promise<void> {
    // Remove oldest 20% and regenerate
    const removeCount = Math.ceil(this.pool.length * 0.2)
    this.pool.splice(0, removeCount)
    this.usedIds.clear()
    await this.fillPool()
  }
}
