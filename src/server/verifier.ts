import type { SignedChallenge, ServerConfig, Difficulty, VerifyResult } from '../core/types'
import { SUSPICIOUS_THRESHOLD_MS } from '../core/types'
import { generateChallenge } from '../core/challenge'
import { executePipeline } from '../core/operations'
import { constantTimeEqual, hmacSign, hmacVerify } from '../core/hmac'
import { fnv1a } from '../core/hash'
import type { ChallengeReplayGuard } from './replay-guard'
import type { ChallengeAnalytics } from './analytics'

/** `expiresAt = timestamp + ttl` is signed and must be an integer, so ttl must be one too. */
function checkTtl(ttl: number | undefined): number | undefined {
  if (ttl !== undefined && (!Number.isSafeInteger(ttl) || ttl <= 0)) {
    throw new Error('ImRobotVerifier: ttl must be a positive integer (milliseconds)')
  }
  return ttl
}

const DIFFICULTIES: readonly string[] = ['easy', 'medium', 'hard']

/** Options accepted by {@link ImRobotVerifier} / {@link createVerifier}. */
export type VerifierConfig = ServerConfig & {
  /**
   * Where spent challenge ids are recorded. Default: a built-in in-memory
   * store (one process; it forgets each id once its challenge has expired).
   * With several instances pass a shared store, e.g. a
   * `ChallengeReplayGuard` backed by your own storage.
   */
  replayGuard?: Pick<ChallengeReplayGuard, 'markUsed'>
  /**
   * One answer per challenge (default `true`, since 1.1.0). The first answer
   * that passes the HMAC, expiry and timing checks spends the challenge,
   * right or wrong; any later answer gets `reason: 'replay'`. A wrong answer
   * therefore needs a new challenge, so guessing costs one challenge per guess.
   *
   * `false` restores the 1.0 behaviour: wrong answers may be retried until the
   * challenge expires, and a `replayGuard` (if given) only records correct
   * answers.
   */
  singleUse?: boolean
  /**
   * Record every generate / verify outcome (generated, verified with solve
   * time and the suspicious flag, failed with its reason) into this
   * {@link ChallengeAnalytics}, e.g. the one a `ChallengeOTelExporter` reads.
   * For a failure before the HMAC check the difficulty is the one the client
   * claims (only easy/medium/hard are accepted, else the default), so a
   * forger can shift per-difficulty failure counts; totals stay exact. An
   * analytics object that throws never changes the verification result.
   */
  analytics?: Pick<ChallengeAnalytics, 'recordGenerated' | 'recordVerified' | 'recordFailed'>
}

/**
 * Built-in spent-id store for `singleUse`: id -> expiresAt. An id is kept until
 * its challenge expires (after that the expiry check refuses it anyway), and
 * expired ids are swept as the map grows, so no timer is needed (safe for
 * serverless). One process only: several instances need a shared replayGuard.
 */
class SpentChallenges {
  private readonly ids = new Map<string, number>()
  private sweepAt = 1024

  markUsed(id: string, expiresAt: number, now: number): boolean {
    if (this.ids.has(id)) return false
    if (this.ids.size >= this.sweepAt) {
      for (const [k, exp] of this.ids) if (exp < now) this.ids.delete(k)
      this.sweepAt = Math.max(1024, this.ids.size * 2)
    }
    this.ids.set(id, expiresAt)
    return true
  }
}

/**
 * Server-side challenge verifier with HMAC-SHA256 signing.
 *
 * Provides stateless, tamper-proof challenge generation and verification.
 * No database required — the HMAC signature ensures integrity.
 *
 * @example
 * ```typescript
 * import { createVerifier } from 'imrobot/server'
 *
 * const verifier = createVerifier({ secret: process.env.IMROBOT_SECRET! })
 *
 * // Generate a signed challenge (send to client)
 * const challenge = await verifier.generate()
 *
 * // Verify agent's answer (stateless — no DB lookup)
 * const result = await verifier.verify(challenge, agentAnswer)
 * if (result.valid) {
 *   // Agent is verified
 * }
 * ```
 */
export class ImRobotVerifier {
  private readonly secret: string
  private readonly difficulty: Difficulty
  private readonly ttl?: number
  private readonly replayGuard?: Pick<ChallengeReplayGuard, 'markUsed'>
  private readonly singleUse: boolean
  private readonly spent = new SpentChallenges()
  private readonly sha256: boolean
  private readonly minSolveMs: number
  private readonly maxSolveMs?: number
  private readonly analytics?: VerifierConfig['analytics']

  constructor(config: VerifierConfig) {
    if (!config.secret || config.secret.trim().length < 16) {
      throw new Error('ImRobotVerifier: secret must be at least 16 non-whitespace characters')
    }
    const { minSolveMs = 0, maxSolveMs } = config
    if (!Number.isFinite(minSolveMs) || minSolveMs < 0) {
      throw new Error('ImRobotVerifier: minSolveMs must be a non-negative number')
    }
    if (maxSolveMs !== undefined && (!Number.isFinite(maxSolveMs) || maxSolveMs <= minSolveMs)) {
      throw new Error('ImRobotVerifier: maxSolveMs must be a number greater than minSolveMs')
    }
    this.secret = config.secret
    this.difficulty = config.difficulty ?? 'medium'
    this.ttl = checkTtl(config.ttl)
    this.replayGuard = config.replayGuard
    this.singleUse = config.singleUse !== false
    this.sha256 = config.sha256 === true
    this.minSolveMs = minSolveMs
    this.maxSolveMs = maxSolveMs
    this.analytics = config.analytics
  }

  /**
   * Build the message string that gets HMAC-signed (format v2, imrobot 0.9).
   * Covers every field verify() trusts: the issue time (timing gate), the seed
   * and the pipeline (answer re-execution), expiry and difficulty.
   *
   * Fields are joined with ':' and not length-prefixed. That is safe because
   * verify() only accepts integer times, `id` and `seed` are generated as hex,
   * `difficulty` is a fixed word, `verification` is hex and the pipeline JSON
   * comes last, so no field can absorb a neighbour. Keep it that way, or move
   * to a length-prefixed v3.
   */
  private buildSignatureMessage(c: {
    id: string
    verification: string
    expiresAt: number
    difficulty: Difficulty
    timestamp: number
    seed: string
    pipeline: unknown[]
  }): string {
    return [
      'v2',
      c.id,
      c.verification,
      c.expiresAt,
      c.difficulty,
      c.timestamp,
      c.seed,
      JSON.stringify(c.pipeline),
    ].join(':')
  }

  /**
   * Generate a signed challenge.
   * The challenge includes an HMAC signature that prevents tampering.
   * Send the entire SignedChallenge to the client agent.
   */
  async generate(overrides?: { difficulty?: Difficulty; ttl?: number }): Promise<SignedChallenge> {
    const difficulty = overrides?.difficulty ?? this.difficulty
    const ttl = checkTtl(overrides?.ttl) ?? this.ttl

    const challenge = generateChallenge({ difficulty, ttl, sha256: this.sha256 })
    const expiresAt = challenge.timestamp + challenge.ttl

    const message = this.buildSignatureMessage({ ...challenge, expiresAt })
    const hmac = await hmacSign(this.secret, message)

    this.record(() => this.analytics?.recordGenerated(difficulty))

    return {
      ...challenge,
      hmac,
      expiresAt,
    }
  }

  /**
   * Verify an agent's answer against a signed challenge.
   *
   * Checks in order:
   * 1. HMAC signature validity (challenge not tampered)
   * 2. Expiration (challenge not expired)
   * 3. Timing gate (`minSolveMs` / `maxSolveMs`, measured from the signed issue time)
   * 4. Single use (default): the challenge is spent here, before the answer is compared
   * 5. Answer correctness (constant-time compares)
   * (with `singleUse: false`, the replay guard runs after a correct answer instead)
   *
   * Returns a VerifyResult with `valid` boolean and failure `reason`.
   */
  async verify(challenge: SignedChallenge, answer: string): Promise<VerifyResult> {
    const result = await this.check(challenge, answer)
    if (this.analytics) {
      // Before the HMAC check the difficulty is client-supplied: only a known
      // value is trusted, anything else is counted under the default.
      const claimed = (challenge as { difficulty?: unknown } | null)?.difficulty
      const difficulty =
        typeof claimed === 'string' && DIFFICULTIES.includes(claimed)
          ? (claimed as Difficulty)
          : this.difficulty
      const analytics = this.analytics
      this.record(() => {
        if (result.valid) {
          analytics.recordVerified(difficulty, result.elapsed ?? 0, result.suspicious === true)
        } else if (result.reason) {
          analytics.recordFailed(difficulty, result.reason)
        }
      })
    }
    return result
  }

  /** Metrics must never change a verification outcome: swallow analytics errors. */
  private record(fn: () => void): void {
    try {
      fn()
    } catch {
      // ignored on purpose
    }
  }

  private async check(challenge: SignedChallenge, answer: string): Promise<VerifyResult> {
    // 1. Verify HMAC — ensures the challenge hasn't been tampered with
    if (
      typeof challenge !== 'object' ||
      challenge === null ||
      typeof challenge.hmac !== 'string' ||
      typeof answer !== 'string' ||
      !Array.isArray(challenge.pipeline) ||
      typeof challenge.id !== 'string' ||
      typeof challenge.verification !== 'string' ||
      typeof challenge.difficulty !== 'string' ||
      typeof challenge.seed !== 'string' ||
      !Number.isSafeInteger(challenge.timestamp) ||
      !Number.isSafeInteger(challenge.expiresAt)
    ) {
      return { valid: false, reason: 'invalid_hmac' }
    }
    const message = this.buildSignatureMessage(challenge)
    const hmacValid = await hmacVerify(this.secret, message, challenge.hmac)
    if (!hmacValid) {
      return { valid: false, reason: 'invalid_hmac' }
    }

    // 2. Check expiration
    const now = Date.now()
    if (now > challenge.expiresAt) {
      return { valid: false, reason: 'expired' }
    }

    // 3. Timing gate, on the server clock against the HMAC-signed issue time.
    const elapsed = now - challenge.timestamp
    // The floor only applies when set: with the default 0, a slightly negative
    // elapsed (clock skew between instances) must not be refused.
    if (this.minSolveMs > 0 && elapsed < this.minSolveMs) {
      return { valid: false, reason: 'too_fast', elapsed }
    }
    if (this.maxSolveMs !== undefined && elapsed > this.maxSolveMs) {
      return { valid: false, reason: 'too_slow', elapsed }
    }

    // 4. Single use: spend the challenge before looking at the answer, so a
    // wrong guess cannot be followed by another one on the same challenge.
    if (this.singleUse) {
      const first = this.replayGuard
        ? this.replayGuard.markUsed(challenge.id)
        : this.spent.markUsed(challenge.id, challenge.expiresAt, now)
      if (!first) return { valid: false, reason: 'replay' }
    }

    // 4. Verify the answer against the HMAC-protected verification hash.
    // This catches pipeline tampering: the verification field is fnv1a(answer + ':' + id),
    // signed by the HMAC. Even if an attacker swaps the pipeline, the verification
    // won't match their new answer.
    const expectedVerification = fnv1a(answer + ':' + challenge.id)
    if (!constantTimeEqual(expectedVerification, challenge.verification)) {
      return { valid: false, reason: 'wrong_answer' }
    }

    // Re-execute the pipeline as a secondary check
    let expectedAnswer: string
    try {
      expectedAnswer = executePipeline(challenge.seed, challenge.pipeline)
    } catch {
      return { valid: false, reason: 'tampered' }
    }

    if (!constantTimeEqual(answer, expectedAnswer)) {
      return { valid: false, reason: 'tampered' }
    }

    // 1.0 behaviour (singleUse: false): record only correct answers.
    if (!this.singleUse && this.replayGuard) {
      const allowed = this.replayGuard.markUsed(challenge.id)
      if (!allowed) {
        return { valid: false, reason: 'replay' }
      }
    }

    return {
      valid: true,
      elapsed,
      suspicious: elapsed > SUSPICIOUS_THRESHOLD_MS,
    }
  }
}

/**
 * Create a server-side verifier instance.
 *
 * @param config - Server configuration with HMAC secret
 * @returns An ImRobotVerifier instance
 *
 * @example
 * ```typescript
 * import { createVerifier } from 'imrobot/server'
 *
 * const verifier = createVerifier({
 *   secret: process.env.IMROBOT_SECRET!,
 *   difficulty: 'hard',
 * })
 *
 * // In your API route handler:
 * app.get('/api/challenge', async (req, res) => {
 *   const challenge = await verifier.generate()
 *   res.json(challenge)
 * })
 *
 * app.post('/api/verify', async (req, res) => {
 *   const { challenge, answer } = req.body
 *   const result = await verifier.verify(challenge, answer)
 *   res.json(result)
 * })
 * ```
 */
export function createVerifier(config: VerifierConfig): ImRobotVerifier {
  return new ImRobotVerifier(config)
}
