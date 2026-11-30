/**
 * The "Copy prompt" hand-off for coding agents (AUDIT O8): released APIs only (all in 0.9.1 and later).
 * The version comes from the root package.json at build time.
 */

/** Members of the `Operation` union in src/core/types.ts (pinned by test/demo-facts.test.ts). */
export const OP_COUNT = 29

export const AGENT_PROMPT = `# Integrate imrobot (reverse CAPTCHA for AI agents)

## Goal
Add \`imrobot\` to this project. imrobot lets AI agents in and keeps humans out: the server issues an
HMAC-signed challenge (a random seed plus a pipeline of string, byte and hash operations), the agent
runs it in code, and the server returns an HS256 JWT proof token for later requests.
Pick the parts this project needs: protect a site or API (Steps 1-4), and/or make an agent pass
imrobot gates (Step 5).

## Step 1: Install
\`\`\`bash
npm install imrobot      # JS/TS: Node, Bun, Deno, Cloudflare Workers, browsers
pip install imrobot      # Python; pip install "imrobot[fastapi]" for the FastAPI router
\`\`\`

## Step 2: Protect routes (proof tokens are real HS256 JWTs)
\`\`\`ts
import { requireAgent, createAgentRouter } from 'imrobot/server'

const router = createAgentRouter({
  secret: process.env.IMROBOT_SECRET!, // min 16 chars
  rateLimit: { windowMs: 60_000, maxRequests: 30 },
})
app.get('/imrobot/challenge', router.challenge)
app.post('/imrobot/verify', router.verify)   // returns { proofToken }

const agentOnly = requireAgent({ secret: process.env.IMROBOT_SECRET! })
app.get('/api/data', agentOnly, (req, res) => res.json({ agent: req.agentProof }))
\`\`\`
The ready-made router does not apply a timing gate. For one, use Step 3 instead of the router's endpoints.

## Step 3 (optional): Your own endpoints with the timing gate
\`\`\`ts
import { ChallengeReplayGuard, createVerifier, createTokenIssuer, requireAgent } from 'imrobot/server'

const secret = process.env.IMROBOT_SECRET!
const verifier = createVerifier({
  secret,
  minSolveMs: 50,     // faster: { valid: false, reason: 'too_fast' }
  maxSolveMs: 8_000,  // slower: { valid: false, reason: 'too_slow' }
  sha256: true,       // one real SHA-256 step in every pipeline
  replayGuard: new ChallengeReplayGuard(), // a solved challenge cannot be re-submitted
})
const issuer = createTokenIssuer({ secret })

app.get('/imrobot/challenge', async (req, res) => res.json(await verifier.generate()))
app.post('/imrobot/verify', async (req, res) => {
  const { challenge, answer } = req.body
  const agentId = typeof req.body.agentId === 'string' ? req.body.agentId.slice(0, 128) : 'anonymous'
  const result = await verifier.verify(challenge, String(answer))
  if (!result.valid) return res.status(403).json({ error: result.reason })
  const proofToken = await issuer.issue({
    agentId,
    challengeId: challenge.id,
    difficulty: challenge.difficulty,
    solveTimeMs: result.elapsed ?? 0,
    suspicious: result.suspicious === true,
  })
  res.json({ proofToken })
})
app.get('/api/data', requireAgent({ secret }), (req, res) => res.json({ agent: req.agentProof }))
\`\`\`
Both bounds are off by default; the solve time is measured on the server clock (the challenge
timestamp is HMAC-bound). Rate-limit these endpoints yourself (e.g. \`RateLimiter\` from \`imrobot/server\`).
Python: \`from imrobot.server import create_verifier\`, then
\`create_verifier(secret, min_solve_ms=50, max_solve_ms=8000, sha256=True)\`.

Agents send the token in the \`X-Agent-Proof\` header. Hono: \`imrobot/hono\`; Next.js: \`imrobot/next\`.
FastAPI:
\`\`\`python
from fastapi import Depends, FastAPI
from imrobot.fastapi import create_imrobot_router, require_agent

app = FastAPI()
app.include_router(create_imrobot_router(secret=secret), prefix="/imrobot")

@app.get("/api/agent-data", dependencies=[Depends(require_agent(secret=secret))])
async def agent_only():
    return {"secret": "only bots see this"}
\`\`\`

Optional: Web Bot Auth (RFC 9421 HTTP Message Signatures). Signed agents skip the challenge:
\`requireAgent({ secret, webBotAuth: { trustedSignatureAgents: ['https://agent.example'], authorities: ['your-host.example'] } })\`
(Python: \`imrobot.web_bot_auth.WebBotAuthVerifier\` + \`require_agent(..., web_bot_auth=verifier)\`).

## Step 4 (optional): The browser widget
React \`import { ImRobot } from 'imrobot/react'\`, Vue \`imrobot/vue\`, Svelte 5 \`imrobot/svelte\`, or the web component:
\`\`\`html
<script type="module">
  import { register } from 'imrobot/web-component'
  register() // registers <imrobot-widget>
</script>
<imrobot-widget difficulty="medium" theme="light"></imrobot-widget>
\`\`\`
The widget fires \`imrobot-verified\` with a client-side receipt. Trust only the server's verify().

## Step 5: The agent side (pass a gate in one call)
\`\`\`ts
import { passGate } from 'imrobot/agent'

const { proofToken, proofHeader } = await passGate('https://site.example', { agentId: 'my-agent' })
await fetch('https://site.example/api/data', { headers: { [proofHeader]: proofToken } })
\`\`\`
\`\`\`python
from imrobot.gate import pass_gate

gate = pass_gate("https://site.example", agent_id="my-agent")
\`\`\`
- MCP (Claude Code): \`claude mcp add imrobot -- npx -y imrobot mcp\` (any MCP client: command \`npx\`, args \`["-y", "imrobot", "mcp"]\`).
- Model tools: \`imrobotTools()\` from \`imrobot/agent\` (Claude Agent SDK, Vercel AI SDK, ...),
  \`imrobot.langchain.get_langchain_tools\`, \`imrobot.crewai.get_crewai_tools\`.
- Signed requests: \`passGate(url, { fetch: createSignedFetch({ privateJwk, signatureAgent }) })\`
  (Python: \`imrobot.agent.sign_request\`).

## Key facts
- Package \`imrobot\` v${__IMROBOT_VERSION__} on npm and PyPI. Zero runtime dependencies.
- Exports: \`imrobot/core\`, \`imrobot/server\`, \`imrobot/agent\`, \`imrobot/mcp\`, \`imrobot/react\`, \`imrobot/vue\`, \`imrobot/svelte\`, \`imrobot/web-component\`, \`imrobot/next\`, \`imrobot/hono\`.
- ${OP_COUNT} operation types (reverse, caesar, base64_encode, rot13, xor_encode, byte_xor, fnv1a_hash, hash_chain, atbash, real sha256 with \`sha256: true\`, ...).
- Discovery document at \`/.well-known/imrobot.json\` (\`createDiscoveryHandler\`); CLI \`npx imrobot test-agent <url>\`.
- Docs: https://imrobot.vercel.app/docs.html
- GitHub: https://github.com/leopechnicki/im_robot
`
