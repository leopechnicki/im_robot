import type { SignedChallenge, VerifyResult } from '../core/types'
import { ImRobotVerifier } from './verifier'
import { ProofTokenIssuer } from './proof-token'
import { DEFAULT_RATE_LIMIT, RateLimiter } from './rate-limiter'
import type { RateLimiterConfig } from './rate-limiter'
import { TurnstileVerifier } from './turnstile'
import {
  WEB_BOT_AUTH_ACCEPT_SIGNATURE,
  evaluateWebBotAuth,
  webBotAuthVerifierFor,
} from './web-bot-auth'
import type { WebBotAuthPolicyConfig, WebBotAuthResult } from './web-bot-auth'
import type { ChallengeReplayGuard } from './replay-guard'

/**
 * Generic middleware types — framework-agnostic.
 * Works with Express, Koa, Hono, or any framework with similar interfaces.
 */
export interface MiddlewareRequest {
  headers: Record<string, string | string[] | undefined>
  ip?: string
  /** Node's socket: its `remoteAddress` is the client IP when `ip` is not set. */
  socket?: { remoteAddress?: string }
  method?: string
  url?: string
  /** Express: full path when the router is mounted on a prefix. */
  originalUrl?: string
  /** Set by requireAgent after successful verification. */
  agentProof?: unknown
  /** Set by requireAgent when `webBotAuth` is configured: the signature check result. */
  webBotAuth?: WebBotAuthResult
  /** Set by requireAgent after successful verification. */
  agentVerified?: boolean
}

export interface MiddlewareResponse {
  status(code: number): MiddlewareResponse
  setHeader?(name: string, value: string | number): void
  json(body: unknown): void
}

export type NextFunction = () => void | Promise<void>

export interface RequireAgentOptions {
  /** HMAC secret for verification (must be ≥16 chars) */
  secret: string
  /** Where to extract the token from. Default: 'X-Agent-Proof' header */
  headerName?: string
  /**
   * Per-IP rate limit. `createAgentRouter` applies one by default (since
   * 1.1.0): `{ windowMs: 60_000, maxRequests: 30 }` over its challenge and
   * verify endpoints together. Pass your own numbers, or `false` to turn it
   * off (e.g. when a gateway already limits). `requireAgent` only limits when
   * this is set, since it guards your app's own routes.
   *
   * The limiter is in memory, per process. Behind a proxy set `trustProxy`,
   * or every client shares the proxy's IP.
   */
  rateLimit?: RateLimiterConfig | false
  /** Custom bypass function (return true to skip verification) */
  bypass?: (req: MiddlewareRequest) => boolean
  /** Issuer name for proof tokens */
  issuer?: string
  /** Token TTL in ms (default: 1 hour) */
  tokenTTL?: number
  /**
   * Allowed clock skew in seconds when verifying token `iat`/`nbf`/`exp` claims.
   * Defaults to 5s. Set to 0 to disable.
   */
  clockSkewSec?: number
  /**
   * Optional key id (`kid` in JWT header) for the active signing secret.
   * Required when accepting tokens issued under rotated-out keys via `previousSecrets`.
   */
  keyId?: string
  /**
   * Additional secrets accepted during verification (graceful key rotation).
   * Each entry's `keyId` must match the `kid` header on tokens issued under that older secret.
   */
  previousSecrets?: Array<{ keyId: string; secret: string }>
  /**
   * Whether to trust proxy headers (X-Forwarded-For, X-Real-IP) for client IP extraction.
   * When false (default), only req.ip is used — preventing IP spoofing via headers.
   * Set to true only if your app runs behind a trusted reverse proxy (e.g., nginx, Cloudflare).
   */
  trustProxy?: boolean
  /**
   * Optional Cloudflare Turnstile configuration.
   * When provided, the verify endpoint checks the Turnstile token from the request header
   * and attaches the result to the issued proof token payload.
   *
   * Secret key must come from ENV:TURNSTILE_SECRET_KEY — never hardcode it.
   *
   * @example
   * ```typescript
   * createAgentRouter({
   *   secret: process.env.IMROBOT_SECRET!,
   *   turnstile: {
   *     secretKey: process.env.TURNSTILE_SECRET_KEY!,
   *     tokenHeader: 'cf-turnstile-response', // default
   *     required: false,                       // default — no breaking change
   *   },
   * })
   * ```
   */
  turnstile?: {
    /**
     * Cloudflare Turnstile secret key.
     * Load from ENV:TURNSTILE_SECRET_KEY — never hardcode.
     */
    secretKey: string
    /**
     * Request header to read the Turnstile token from.
     * Default: 'cf-turnstile-response'
     */
    tokenHeader?: string
    /**
     * Whether Turnstile verification is required.
     * When false (default), missing or failed tokens are recorded but do not block.
     * When true, a missing/failed token returns HTTP 400.
     */
    required?: boolean
  }
  /**
   * Optional Web Bot Auth (draft-ietf-webbotauth-httpsig-protocol-01).
   *
   * - `requireAgent`: a request with a valid Web Bot Auth signature skips the
   *   proof token (and therefore the challenge); `req.webBotAuth` holds the
   *   result. Everything else must present a proof token, as before.
   * - `createAgentRouter`: the verify endpoint stamps `web_bot_auth_verified`
   *   into the issued proof token; `required: true` rejects unsigned agents.
   *
   * Pick ONE key source: `trustedSignatureAgents` (allow-list, recommended),
   * `directoryUrl` (one pinned directory) or `allowAnySignatureAgent`.
   *
   * @example
   * ```typescript
   * const guard = requireAgent({
   *   secret: process.env.IMROBOT_SECRET!,
   *   webBotAuth: { trustedSignatureAgents: ['https://agent.example'] },
   * })
   * ```
   */
  webBotAuth?: WebBotAuthPolicyConfig & {
    /**
     * `createAgentRouter` only: require a valid signature on the verify call.
     * Default false (recorded in the token, not enforced).
     */
    required?: boolean
  }
  /**
   * Optional replay guard. When provided, the verifier attached to `createAgentRouter`
   * rejects any second verification attempt for the same challenge id with
   * `{ valid: false, reason: 'replay' }`.
   *
   * Without this option, the router-mounted `/verify` endpoint accepts replays until
   * the challenge TTL expires -- captured `{challenge, answer}` payloads can be
   * replayed to mint arbitrary proof tokens. Set this in production to close that gap.
   *
   * Use `new ChallengeReplayGuard()` for in-memory (single-process) protection, or
   * `new RedisReplayStore({ redis })` for distributed protection across workers.
   *
   * @example
   * ```typescript
   * import { createAgentRouter, ChallengeReplayGuard } from 'imrobot/server'
   *
   * const router = createAgentRouter({
   *   secret: process.env.IMROBOT_SECRET!,
   *   replayGuard: new ChallengeReplayGuard(),
   * })
   * ```
   */
  replayGuard?: ChallengeReplayGuard
  /**
   * One answer per challenge (default `true`, since 1.1.0): a wrong answer
   * spends the challenge and the agent must fetch a new one. Without a
   * `replayGuard` the spent ids live in memory (one process). See
   * `VerifierConfig.singleUse`.
   */
  singleUse?: boolean
}

/**
 * Agent verification middleware.
 *
 * Provides two usage patterns:
 * 1. Full flow: challenge → solve → verify → get proof token
 * 2. Token-only: present existing X-Agent-Proof token
 *
 * @example Express
 * ```typescript
 * import express from 'express'
 * import { createAgentRouter, requireAgent } from 'imrobot/server'
 *
 * const app = express()
 * app.use(express.json())
 *
 * // Mount challenge/verify endpoints
 * const router = createAgentRouter({ secret: process.env.IMROBOT_SECRET! })
 * app.use('/imrobot', router.handler)
 *
 * // Protect routes
 * const guard = requireAgent({ secret: process.env.IMROBOT_SECRET! })
 * app.get('/api/data', guard, (req, res) => {
 *   res.json({ message: 'Agent verified!', agent: req.agentProof })
 * })
 * ```
 */

/**
 * Extract client IP from request.
 *
 * When `trustProxy` is false (default), only `req.ip` is used.
 * This prevents attackers from spoofing their IP via X-Forwarded-For
 * headers to bypass rate limiting.
 *
 * When `trustProxy` is true, proxy headers are consulted first.
 * Only enable this behind a trusted reverse proxy that overwrites
 * these headers.
 */
function getClientIp(req: MiddlewareRequest, trustProxy = false): string {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for']
    if (xff) {
      const ip = (Array.isArray(xff) ? xff[0] : xff).split(',')[0].trim()
      if (ip) return normalizeIp(ip)
    }
    const xri = req.headers['x-real-ip']
    if (xri) {
      const ip = Array.isArray(xri) ? xri[0] : xri
      if (ip) return normalizeIp(ip.trim())
    }
  }
  if (req.ip) return normalizeIp(req.ip)
  // Plain node:http has no req.ip: use the socket, so clients don't all share
  // one 'unknown' rate-limit bucket.
  const remote = req.socket?.remoteAddress
  return remote ? normalizeIp(remote) : 'unknown'
}

/**
 * Normalize an IP address for use as a rate-limit key.
 * Collapses IPv4-mapped IPv6 (`::ffff:127.0.0.1` → `127.0.0.1`) and IPv6 loopback.
 */
function normalizeIp(ip: string): string {
  const trimmed = ip.trim()
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7)
  }
  if (trimmed === '::1') return '127.0.0.1'
  return trimmed
}

/** Helper: convert milliseconds-since-epoch to seconds-since-epoch (RFC convention). */
function toUnixSeconds(ms: number): number {
  return Math.ceil(ms / 1000)
}
export function requireAgent(options: RequireAgentOptions) {
  const headerName = (options.headerName ?? 'x-agent-proof').toLowerCase()
  const tokenIssuer = new ProofTokenIssuer({
    secret: options.secret,
    issuer: options.issuer,
    tokenTTL: options.tokenTTL,
    clockSkewSec: options.clockSkewSec,
    keyId: options.keyId,
    previousSecrets: options.previousSecrets,
  })

  // Initialize rate limiter if configured
  const rateLimiter = options.rateLimit ? new RateLimiter(options.rateLimit) : undefined

  const trustProxy = options.trustProxy ?? false
  const wbaVerifier = options.webBotAuth ? webBotAuthVerifierFor(options.webBotAuth) : undefined

  return async (req: MiddlewareRequest, res: MiddlewareResponse, next: NextFunction) => {
    // Bypass check
    if (options.bypass && options.bypass(req)) {
      return next()
    }

    // Rate limiting
    if (rateLimiter) {
      const key = getClientIp(req, trustProxy)
      const allowed = rateLimiter.isAllowed(key)

      if (!allowed) {
        const status = rateLimiter.getStatus(key)
        const retryAfter = Math.ceil((status.resetAt - Date.now()) / 1000)

        // Set standard rate limit headers
        res.setHeader?.('X-RateLimit-Limit', rateLimiter.maxRequests)
        res.setHeader?.('X-RateLimit-Remaining', status.remaining)
        res.setHeader?.('X-RateLimit-Reset', toUnixSeconds(status.resetAt))
        res.setHeader?.('Retry-After', retryAfter)

        return res.status(429).json({
          error: 'Too many requests',
          code: 'RATE_LIMIT_EXCEEDED',
          retryAfter,
        })
      }

      // Set rate limit headers for allowed requests
      const status = rateLimiter.getStatus(key)
      res.setHeader?.('X-RateLimit-Limit', rateLimiter.maxRequests)
      res.setHeader?.('X-RateLimit-Remaining', status.remaining)
      res.setHeader?.('X-RateLimit-Reset', toUnixSeconds(status.resetAt))
    }

    // Web Bot Auth policy: a valid signed agent skips the challenge.
    if (wbaVerifier) {
      const decision = await evaluateWebBotAuth(wbaVerifier, req, options.webBotAuth?.accept)
      req.webBotAuth = decision.result
      if (decision.skipChallenge) {
        req.agentVerified = true
        return next()
      }
    }

    // Extract token
    const rawHeader = req.headers[headerName]
    const token = typeof rawHeader === 'string' ? rawHeader : undefined

    if (!token) {
      if (wbaVerifier) res.setHeader?.('Accept-Signature', WEB_BOT_AUTH_ACCEPT_SIGNATURE)
      return res.status(401).json({
        error: 'Missing agent proof. Include X-Agent-Proof header with a valid token.',
        code: 'AGENT_PROOF_REQUIRED',
      })
    }

    // Verify the proof token
    const result = await tokenIssuer.verify(token)
    if (!result.valid) {
      return res.status(403).json({
        error: `Invalid agent proof: ${result.reason}`,
        code: 'AGENT_PROOF_INVALID',
      })
    }

    // Attach proof to request for downstream handlers
    req.agentProof = result.payload
    req.agentVerified = true

    return next()
  }
}

/**
 * Creates a handler object with challenge/verify endpoints.
 * Mount this as a sub-route (e.g., /imrobot).
 *
 * Provides:
 * - GET  /challenge — generate a signed challenge
 * - POST /verify    — verify answer and issue proof token
 *
 * Rate limits both endpoints per IP by default (30 requests a minute, since
 * 1.1.0; `rateLimit: false` turns it off) and accepts one answer per challenge
 * (`singleUse`, default true).
 *
 * @example
 * ```typescript
 * // Express
 * const router = createAgentRouter({
 *   secret: 'your-secret-min-16-chars',
 *   rateLimit: { windowMs: 60000, maxRequests: 30 }
 * })
 * app.get('/imrobot/challenge', router.challenge)
 * app.post('/imrobot/verify', router.verify)
 *
 * // Or use the combined handler — routes GET → challenge, POST → verify
 * app.use('/imrobot', router.handler)
 * ```
 */
export function createAgentRouter(options: RequireAgentOptions) {
  const verifier = new ImRobotVerifier({
    secret: options.secret,
    replayGuard: options.replayGuard,
    singleUse: options.singleUse,
  })

  const tokenIssuer = new ProofTokenIssuer({
    secret: options.secret,
    issuer: options.issuer,
    tokenTTL: options.tokenTTL,
    clockSkewSec: options.clockSkewSec,
    keyId: options.keyId,
    previousSecrets: options.previousSecrets,
  })

  // Rate limiter: on by default, `rateLimit: false` opts out
  const rateLimitConfig = options.rateLimit === undefined ? DEFAULT_RATE_LIMIT : options.rateLimit
  const rateLimiter = rateLimitConfig ? new RateLimiter({ ...rateLimitConfig }) : undefined

  // Initialize Turnstile verifier once per router — avoids per-request object allocation
  const tsVerifier = options.turnstile
    ? new TurnstileVerifier({ secretKey: options.turnstile.secretKey })
    : undefined

  // One Web Bot Auth verifier per router (it caches key directories and nonces)
  const webBotAuthVerifier = options.webBotAuth
    ? webBotAuthVerifierFor(options.webBotAuth)
    : undefined

  type VerifyRequest = MiddlewareRequest & {
    body?: { challenge: SignedChallenge; answer: string; agentId?: string }
  }

  const trustProxy = options.trustProxy ?? false

  /**
   * Helper to apply rate limiting to a response.
   */
  const applyRateLimit = (req: MiddlewareRequest, res: MiddlewareResponse): boolean => {
    if (!rateLimiter) return true

    const key = getClientIp(req, trustProxy)
    const allowed = rateLimiter.isAllowed(key)

    if (!allowed) {
      const status = rateLimiter.getStatus(key)
      const retryAfter = Math.ceil((status.resetAt - Date.now()) / 1000)

      // Set standard rate limit headers
      res.setHeader?.('X-RateLimit-Limit', rateLimiter.maxRequests)
      res.setHeader?.('X-RateLimit-Remaining', status.remaining)
      res.setHeader?.('X-RateLimit-Reset', toUnixSeconds(status.resetAt))
      res.setHeader?.('Retry-After', retryAfter)

      res.status(429).json({
        error: 'Too many requests',
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfter,
      })
      return false
    }

    // Set rate limit headers for allowed requests
    const status = rateLimiter.getStatus(key)
    res.setHeader?.('X-RateLimit-Limit', rateLimiter.maxRequests)
    res.setHeader?.('X-RateLimit-Remaining', status.remaining)
    res.setHeader?.('X-RateLimit-Reset', toUnixSeconds(status.resetAt))
    return true
  }

  /**
   * Generate a signed challenge for an agent.
   */
  const challenge = async (req: MiddlewareRequest, res: MiddlewareResponse) => {
    // Apply rate limiting
    if (!applyRateLimit(req, res)) return

    const ch = await verifier.generate()
    return res.status(200).json(ch)
  }

  /**
   * Verify an agent's answer and issue a proof token.
   */
  const verify = async (req: VerifyRequest, res: MiddlewareResponse) => {
    // Apply rate limiting
    if (!applyRateLimit(req, res)) return

    const body = req.body
    if (!body?.challenge || !body?.answer) {
      return res.status(400).json({
        error: 'Missing challenge or answer in request body',
        code: 'BAD_REQUEST',
      })
    }

    const result: VerifyResult = await verifier.verify(body.challenge, body.answer)

    if (!result.valid) {
      return res.status(403).json({
        valid: false,
        reason: result.reason,
      })
    }

    // Cloudflare Turnstile verification (optional)
    let turnstileVerified: boolean | undefined
    if (options.turnstile) {
      const turnstileHeaderName = (
        options.turnstile.tokenHeader ?? 'cf-turnstile-response'
      ).toLowerCase()
      const rawTurnstileHeader = req.headers[turnstileHeaderName]
      const turnstileToken = typeof rawTurnstileHeader === 'string' ? rawTurnstileHeader : undefined

      if (!turnstileToken) {
        if (options.turnstile.required) {
          return res.status(400).json({
            error: 'Missing Turnstile token. Include cf-turnstile-response header.',
            code: 'TURNSTILE_TOKEN_REQUIRED',
          })
        }
        // required: false — proceed without turnstile flag
        turnstileVerified = undefined
      } else {
        const clientIp = getClientIp(req, trustProxy)
        const tsResult = await tsVerifier!.verify(
          turnstileToken,
          clientIp !== 'unknown' ? clientIp : undefined,
        )

        if (!tsResult.success) {
          if (options.turnstile.required) {
            return res.status(400).json({
              error: 'Turnstile verification failed.',
              code: 'TURNSTILE_VERIFICATION_FAILED',
              errorCodes: tsResult.errorCodes,
            })
          }
          // required: false — mark as not verified but don't block
          turnstileVerified = false
        } else {
          turnstileVerified = true
        }
      }
    }

    // Web Bot Auth signature verification (optional)
    let webBotAuthVerified: boolean | undefined
    if (options.webBotAuth && webBotAuthVerifier) {
      const hasSignature =
        req.headers['signature'] !== undefined && req.headers['signature-input'] !== undefined

      if (!hasSignature) {
        if (options.webBotAuth.required) {
          return res.status(400).json({
            error: 'Missing Web Bot Auth signature. Include Signature and Signature-Input headers.',
            code: 'WEB_BOT_AUTH_REQUIRED',
          })
        }
        // required: false — proceed without the flag
        webBotAuthVerified = undefined
      } else {
        const decision = await evaluateWebBotAuth(
          webBotAuthVerifier,
          req,
          options.webBotAuth.accept,
        )
        const wbaResult = decision.result
        if (!decision.skipChallenge) {
          if (options.webBotAuth.required) {
            return res.status(400).json({
              error: 'Web Bot Auth verification failed.',
              code: 'WEB_BOT_AUTH_VERIFICATION_FAILED',
              reason: wbaResult.reason,
            })
          }
          // required: false — mark as not verified but don't block
          webBotAuthVerified = false
        } else {
          webBotAuthVerified = true
        }
      }
    }

    // Issue proof token
    const proofToken = await tokenIssuer.issue({
      agentId: body.agentId ?? `agent_${body.challenge.id.slice(0, 8)}`,
      challengeId: body.challenge.id,
      difficulty: body.challenge.difficulty,
      solveTimeMs: result.elapsed ?? 0,
      suspicious: result.suspicious ?? false,
      turnstileVerified,
      webBotAuthVerified,
    })

    return res.status(200).json({
      valid: true,
      elapsed: result.elapsed,
      suspicious: result.suspicious,
      proofToken,
    })
  }

  /**
   * Combined request handler that routes by HTTP method.
   * GET  → challenge endpoint (returns a signed challenge)
   * POST → verify endpoint   (verifies answer, returns proof token)
   * Other methods → 405 Method Not Allowed (or calls next() if provided)
   *
   * @example Express
   * ```typescript
   * app.use('/imrobot', router.handler)
   * ```
   *
   * @example Koa / raw Node.js
   * ```typescript
   * server.on('request', (req, res) => router.handler(req, res))
   * ```
   */
  const handler = async (req: VerifyRequest, res: MiddlewareResponse, next?: NextFunction) => {
    if (req.method === 'GET') return challenge(req, res)
    if (req.method === 'POST') return verify(req, res)
    if (next) return next()
    return res.status(405).json({
      error: 'Method Not Allowed. Use GET for challenges, POST to verify.',
      code: 'METHOD_NOT_ALLOWED',
    })
  }

  /**
   * Release the internal rate limiter's cleanup interval.
   * Call this when shutting down the server to ensure clean process exit.
   * Safe to call multiple times.
   */
  const destroy = () => {
    rateLimiter?.destroy()
  }

  return { challenge, verify, handler, destroy }
}
