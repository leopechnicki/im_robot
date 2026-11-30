// Consumer type check: compiled against the INSTALLED tarball under three
// moduleResolution modes (tsconfig.node10 / node16 / bundler). Every
// `@ts-expect-error` line fails the compile if its import resolved to `any`
// (no types found) -- the 2026-11-24 imrobot/next break under node10.
import { generateChallenge, solveChallenge, verifyAnswer, type SignedChallenge, type Difficulty } from 'imrobot'
import { AdaptiveDifficulty } from 'imrobot/core'
import { ImRobotVerifier, ProofTokenIssuer, requireAgent, type VerifierConfig } from 'imrobot/server'
import { createNextMiddleware, createNextApiHandler } from 'imrobot/next'
import { createHonoAgentRouter, requireAgentHono } from 'imrobot/hono'
import { createMCPServer, TOOL_DEFINITIONS } from 'imrobot/mcp'
import { passGate, imrobotTools, type PassGateResult } from 'imrobot/agent'
import { ImRobot as ReactImRobot, type ImRobotProps } from 'imrobot/react'
import { ImRobot as VueImRobot } from 'imrobot/vue'
import { ImRobotElement, register } from 'imrobot/web-component'
// next has no exports map: node16 resolution needs the file extension.
import { NextRequest } from 'next/server.js'
import { Hono } from 'hono'

const d: Difficulty = 'medium'
const c = generateChallenge({ difficulty: d })
const ok: boolean = verifyAnswer(c, solveChallenge(c))
// @ts-expect-error -- not a difficulty
generateChallenge({ difficulty: 'impossible' })

const cfg: VerifierConfig = { secret: 'x'.repeat(32) }
const verifier = new ImRobotVerifier(cfg)
// @ts-expect-error -- secret is required
new ImRobotVerifier({})
export async function roundTrip(): Promise<boolean> {
  const signed: SignedChallenge = await verifier.generate()
  const r = await verifier.verify(signed, solveChallenge(signed))
  const issuer = new ProofTokenIssuer({ secret: cfg.secret })
  await issuer.issue({ agentId: 'a', challengeId: signed.id, difficulty: 'easy', solveTimeMs: 1, suspicious: false })
  return r.valid && ok
}
void requireAgent
void new AdaptiveDifficulty()

// Next.js: the real NextRequest must satisfy the middleware's request type.
const mw = createNextMiddleware({ secret: cfg.secret, protectedPaths: ['/api/agent'] })
export const nextMiddleware = (req: NextRequest) => mw(req)
// @ts-expect-error -- protectedPaths is string[]
createNextMiddleware({ secret: cfg.secret, protectedPaths: 42 })
void createNextApiHandler

// Hono: the real Hono app takes the router and the middleware.
const app = new Hono()
createHonoAgentRouter({ secret: cfg.secret }).mount(app, '/imrobot')
app.get('/secret', requireAgentHono({ secret: cfg.secret }), (ctx) => ctx.json({ ok: true }))
// @ts-expect-error -- secret is required
requireAgentHono({})

const mcp = createMCPServer({ defaultDifficulty: 'easy' })
void mcp
const toolNames: string[] = TOOL_DEFINITIONS.map((t) => t.name)
void toolNames

export async function gate(url: string): Promise<string> {
  const g: PassGateResult = await passGate(url, { agentId: 'types' })
  return g.proofToken
}
// @ts-expect-error -- options is an object
passGate('https://example.com', 42)
void imrobotTools()

const props: ImRobotProps = { difficulty: 'easy', theme: 'dark' }
// @ts-expect-error -- not a theme
const badProps: ImRobotProps = { theme: 'neon' }
void badProps
void ReactImRobot
void props
void VueImRobot

register('imrobot-widget')
const el: HTMLElement = new ImRobotElement()
void el
