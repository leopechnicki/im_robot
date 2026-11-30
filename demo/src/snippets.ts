/**
 * Code shown in the two panels (DESIGN 5.5 / 5.6). Every snippet is taken from
 * README.md, python/README.md, examples/ or python/examples/ and uses only APIs
 * exported by imrobot 0.9.1 and later (npm and PyPI). Nothing here is unreleased.
 */
import type { Lang } from './highlight'

export interface Snippet {
  file: string
  lang: Lang
  code: string
}

export interface Variant {
  label: string
  snippet: Snippet
}

/** A language side of a tab: one snippet, a set of switchable variants, or "not for this language". */
export type Side =
  | { kind: 'code'; variants: Variant[]; note?: string }
  | { kind: 'na'; message: string; linkLabel: string; link: 'js' | `#${string}` }

export interface Tab {
  id: string
  label: string
  js: Side
  py: Side
}

export interface PanelSpec {
  id: string
  label: string
  tabs: Tab[]
}

const one = (file: string, lang: Lang, code: string, note?: string): Side => ({
  kind: 'code',
  variants: [{ label: '', snippet: { file, lang, code } }],
  note,
})

const many = (variants: Array<[string, string, Lang, string]>, note?: string): Side => ({
  kind: 'code',
  variants: variants.map(([label, file, lang, code]) => ({ label, snippet: { file, lang, code } })),
  note,
})

// ---------------------------------------------------------------------------
// For your site
// ---------------------------------------------------------------------------

const REACT = `import { ImRobot } from 'imrobot/react'

function App() {
  return (
    <ImRobot
      difficulty="medium"
      theme="light"
      onVerified={(token) => {
        console.log('Robot verified!', token)
      }}
    />
  )
}`

const VUE = `<script setup>
import { ImRobot } from 'imrobot/vue'

function handleVerified(token) {
  console.log('Robot verified!', token)
}
</script>

<template>
  <ImRobot difficulty="medium" theme="light" @verified="handleVerified" />
</template>`

const SVELTE = `<!-- Svelte 5 or later (the component uses runes) -->
<script>
  import ImRobot from 'imrobot/svelte'
</script>

<ImRobot
  difficulty="medium"
  theme="light"
  onVerified={(token) => console.log('Robot verified!', token)}
/>`

const HTML = `<script type="module">
  import { register } from 'imrobot/web-component'
  register() // registers <imrobot-widget>
</script>

<imrobot-widget difficulty="medium" theme="light"></imrobot-widget>

<script>
  document.querySelector('imrobot-widget').addEventListener('imrobot-verified', (e) => {
    console.log('Robot verified!', e.detail)
  })
</script>`

const VERIFY_JS = `import { createVerifier } from 'imrobot/server'

const verifier = createVerifier({
  secret: process.env.IMROBOT_SECRET!, // min 16 chars
  minSolveMs: 50,     // answers faster than this: { valid: false, reason: 'too_fast' }
  maxSolveMs: 8_000,  // slower than this:         { valid: false, reason: 'too_slow' }
  sha256: true,       // put one real SHA-256 step in every pipeline
})

// API route: generate a signed challenge
app.get('/api/challenge', async (req, res) => {
  const challenge = await verifier.generate()
  res.json(challenge) // includes HMAC signature
})

// API route: verify the agent's answer (stateless)
app.post('/api/verify', async (req, res) => {
  const { challenge, answer } = req.body
  const result = await verifier.verify(challenge, answer)
  // result: { valid: true, elapsed: 42, suspicious: false }
  // or:     { valid: false, reason: 'wrong_answer' | 'expired' | 'too_fast' | 'too_slow' | ... }
  res.json(result)
})`

const VERIFY_PY = `import os
from imrobot.server import create_verifier

verifier = create_verifier(
    os.environ["IMROBOT_SECRET"],
    min_solve_ms=50,     # faster: {"valid": False, "reason": "too_fast"}
    max_solve_ms=8_000,  # slower: {"valid": False, "reason": "too_slow"}
    sha256=True,         # one real SHA-256 step in every pipeline
)

async def issue():
    return await verifier.generate()  # signed challenge for the agent

async def check(challenge, answer):
    return await verifier.verify(challenge, answer)  # result.valid, result.reason`

const EXPRESS = `import { requireAgent, createAgentRouter } from 'imrobot/server'

// Mount challenge/verify endpoints with rate limiting
const router = createAgentRouter({
  secret: process.env.IMROBOT_SECRET!,
  rateLimit: { windowMs: 60_000, maxRequests: 30 },
})
app.get('/imrobot/challenge', router.challenge)
app.post('/imrobot/verify', router.verify) // returns an HS256 JWT proof token

// Protect routes: only verified agents can access
const agentOnly = requireAgent({
  secret: process.env.IMROBOT_SECRET!,
  rateLimit: { windowMs: 60_000, maxRequests: 30 },
})
app.get('/api/data', agentOnly, (req, res) => {
  res.json({ agent: req.agentProof })
})`

const HONO = `import { Hono } from 'hono'
import { createHonoAgentRouter, requireAgentHono } from 'imrobot/hono'
import type { AgentProofToken } from 'imrobot/server'

const app = new Hono<{ Variables: { agentProof: AgentProofToken } }>()
const secret = process.env.IMROBOT_SECRET!

// Mount /imrobot/challenge (GET) and /imrobot/verify (POST) in one call
createHonoAgentRouter({ secret }).mount(app, '/imrobot')

// Protect a route: only agents with a valid X-Agent-Proof pass through
app.get('/api/agent-data', requireAgentHono({ secret }), (c) => {
  const proof = c.get('agentProof')
  return c.json({ secret: 'only bots see this', agent: proof })
})`

const NEXT = `// middleware.ts at the repo root (App Router, Edge or Node.js)
import { createNextMiddleware } from 'imrobot/next'

export const middleware = createNextMiddleware({
  secret: process.env.IMROBOT_SECRET!,
  protectedPaths: ['/api/agent'],
  // Optional: rateLimit, difficulty, ttl, imrobotPath, proofHeaderName, tokenTTL
})

export const config = {
  matcher: ['/api/agent/:path*', '/imrobot/:path*'],
}`

const FASTAPI = `import os
from fastapi import Depends, FastAPI
from imrobot.fastapi import create_imrobot_router, require_agent

app = FastAPI()
secret = os.environ["IMROBOT_SECRET"]

app.include_router(create_imrobot_router(secret=secret), prefix="/imrobot")

@app.get("/api/agent-data", dependencies=[Depends(require_agent(secret=secret))])
async def agent_only():
    return {"secret": "only bots see this"}`

const WBA_JS = `import { requireAgent } from 'imrobot/server'

app.use('/api/agent', requireAgent({
  secret: process.env.IMROBOT_SECRET!,
  webBotAuth: {
    trustedSignatureAgents: ['https://agent.example'],
    authorities: ['api.your-site.example'], // your own host(s): stops cross-site replay
  },
}))
// req.webBotAuth -> { verified: true, keyid, agent, ... } for a signed agent`

const WBA_PY = `# pip install "imrobot[fastapi,wba]"
from fastapi import Depends
from imrobot.fastapi import require_agent
from imrobot.web_bot_auth import WebBotAuthVerifier

verifier = WebBotAuthVerifier(
    trusted_signature_agents=["https://agent.example"],
    authorities=["api.your-site.example"],  # your own host(s): stops cross-site replay
)

@app.get("/api/agent-data")
async def agent_only(agent=Depends(require_agent(secret=secret, web_bot_auth=verifier))):
    return agent  # {"agent_verified": True, "web_bot_auth": {...}} for a signed agent`

const INVISIBLE = `import { invisibleVerify } from 'imrobot/core'

const result = await invisibleVerify({
  challengeUrl: 'https://api.example.com/imrobot/challenge',
  verifyUrl: 'https://api.example.com/imrobot/verify',
  agentId: 'my-bot-v1',
  maxRetries: 3,
})

if (result.success) {
  // Use result.proofToken in X-Agent-Proof header
  fetch('/api/protected', {
    headers: { 'X-Agent-Proof': result.proofToken! },
  })
}`

export const SITES: PanelSpec = {
  id: 'sites',
  label: 'Protect your site',
  tabs: [
    {
      id: 'widget',
      label: 'Widget',
      js: many([
        ['React', 'App.tsx', 'tsx', REACT],
        ['Vue', 'App.vue', 'vue', VUE],
        ['Svelte', 'App.svelte', 'svelte', SVELTE],
        ['HTML', 'index.html', 'html', HTML],
      ]),
      py: {
        kind: 'na',
        message: 'The widget is JS. Pair it with the FastAPI router.',
        linkLabel: 'Show the JS widget',
        link: 'js',
      },
    },
    {
      id: 'verify',
      label: 'Verify',
      js: one('server.ts', 'ts', VERIFY_JS),
      py: one('main.py', 'py', VERIFY_PY),
    },
    {
      id: 'middleware',
      label: 'Middleware',
      js: many([
        ['Express', 'server.ts', 'ts', EXPRESS],
        ['Hono', 'app.ts', 'ts', HONO],
        ['Next.js', 'middleware.ts', 'ts', NEXT],
      ]),
      py: one('main.py', 'py', FASTAPI),
    },
    {
      id: 'wba',
      label: 'Web Bot Auth',
      js: one('server.ts', 'ts', WBA_JS),
      py: one('main.py', 'py', WBA_PY),
    },
    {
      id: 'invisible',
      label: 'Invisible',
      js: one('agent.ts', 'ts', INVISIBLE),
      py: {
        kind: 'na',
        message: 'Zero-UI mode is the JS client. In Python, pass_gate does the same in one call.',
        linkLabel: 'See pass_gate',
        link: '#agents',
      },
    },
  ],
}

// ---------------------------------------------------------------------------
// For agents
// ---------------------------------------------------------------------------

const PASS_JS = `import { passGate, GateError } from 'imrobot/agent'

try {
  const { proofToken, proofHeader } = await passGate('https://site.example', { agentId: 'my-agent' })
  await fetch('https://site.example/api/data', { headers: { [proofHeader]: proofToken } })
} catch (err) {
  if (err instanceof GateError) console.error(\`gate failed: \${err.code}\`)
}`

const PASS_PY = `import httpx
from imrobot.gate import pass_gate          # standard library only

gate = pass_gate("https://site.example", agent_id="my-agent")
httpx.get("https://site.example/api/data", headers={gate.proof_header: gate.proof_token})`

const MCP_CLI = `# Claude Code
claude mcp add imrobot -- npx -y imrobot mcp

# Any MCP client, no install step
npx -y imrobot mcp`

const MCP_JSON = `{
  "mcpServers": {
    "imrobot": {
      "command": "npx",
      "args": ["-y", "imrobot", "mcp"]
    }
  }
}`

const SDK = `import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { imrobotTools } from 'imrobot/agent'

const [passGate, solve] = imrobotTools({ agentId: 'my-agent' })
const asResult = (text: string) => ({ content: [{ type: 'text' as const, text }] })

const imrobot = createSdkMcpServer({
  name: 'imrobot',
  tools: [
    tool(passGate.name, passGate.description, { url: z.string() }, async (args) =>
      asResult(await passGate.execute(args)),
    ),
    tool(solve.name, solve.description, { challenge: z.record(z.string(), z.unknown()) },
      async (args) => asResult(await solve.execute(args)),
    ),
  ],
})

for await (const message of query({
  prompt: 'Pass the imrobot gate on https://site.example',
  options: { mcpServers: { imrobot } },
})) {
  if (message.type === 'result') console.log(message)
}`

const LANGCHAIN = `# pip install "imrobot[langchain]" langchain "langchain[anthropic]"
from langchain.agents import create_agent
from imrobot.langchain import get_langchain_tools

agent = create_agent(
    model="anthropic:claude-opus-5-5",
    tools=get_langchain_tools(agent_id="langchain-example"),
    system_prompt="When a site asks you to prove you are an agent, use the imrobot tools.",
)
agent.invoke({"messages": [{"role": "user", "content": "Pass the imrobot gate on https://site.example"}]})`

const CREWAI = `# pip install "imrobot[crewai]"
from crewai import Agent, Crew, Task
from imrobot.crewai import get_crewai_tools

gatekeeper = Agent(
    role="Site access agent",
    goal="Get past reverse-CAPTCHA gates that ask AI agents to prove themselves",
    backstory="Sites protected by imrobot let you in once you solve their challenge.",
    tools=get_crewai_tools(agent_id="crewai-example"),
    llm="anthropic/claude-opus-5-5",
)
task = Task(
    description="Pass the imrobot gate on https://site.example.",
    expected_output="The proof header name and the first 16 characters of the proof token.",
    agent=gatekeeper,
)
print(Crew(agents=[gatekeeper], tasks=[task]).kickoff())`

const SIGNED_JS = `import { createSignedFetch, generateAgentKey, passGate } from 'imrobot/agent'

const key = await generateAgentKey() // store key.privateJwk as a secret
// Publish your key directory at
// https://agent.example/.well-known/http-message-signatures-directory

const signedFetch = createSignedFetch({
  privateJwk: key.privateJwk,
  signatureAgent: 'https://agent.example',
})

// Every request is signed (RFC 9421); sites that trust you skip the challenge
const { proofToken, proofHeader } = await passGate('https://site.example', { fetch: signedFetch })`

const SIGNED_PY = `# pip install "imrobot[wba]"
import httpx
from imrobot.agent import generate_agent_key, key_directory_response, sign_request

key = generate_agent_key()  # keep key.private_jwk secret
body, headers = key_directory_response([key.private_jwk], authority="agent.example")
# serve body + headers at https://agent.example/.well-known/http-message-signatures-directory

url = "https://site.example/api/agent-data"
httpx.get(url, headers=sign_request("GET", url, private_jwk=key.private_jwk,
                                    signature_agent="https://agent.example"))`

const MCP_VARIANTS: Array<[string, string, Lang, string]> = [
  ['Claude Code', 'terminal', 'bash', MCP_CLI],
  ['Claude Desktop, Cursor', 'claude_desktop_config.json', 'json', MCP_JSON],
]

export const AGENTS: PanelSpec = {
  id: 'agents',
  label: 'Build an agent',
  tabs: [
    {
      id: 'passgate',
      label: 'passGate',
      js: one('agent.ts', 'ts', PASS_JS),
      py: one('agent.py', 'py', PASS_PY),
    },
    {
      id: 'mcp',
      label: 'MCP',
      js: many(MCP_VARIANTS),
      py: many(
        MCP_VARIANTS,
        'Same server for Python agents: it is a CLI, so only the config changes.',
      ),
    },
    {
      id: 'frameworks',
      label: 'Agent frameworks',
      js: one('claude-agent.ts', 'ts', SDK),
      py: many([
        ['LangChain', 'langchain_agent.py', 'py', LANGCHAIN],
        ['CrewAI', 'crewai_agent.py', 'py', CREWAI],
      ]),
    },
    {
      id: 'signed',
      label: 'Signed requests',
      js: one('agent.ts', 'ts', SIGNED_JS),
      py: one('agent.py', 'py', SIGNED_PY),
    },
  ],
}
