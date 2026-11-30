<div align="center">

# 🤖 imrobot

**Reverse-CAPTCHA for AI agents — verify bots, not humans.**

[![npm version](https://img.shields.io/npm/v/imrobot.svg?style=flat-square&color=3b82f6)](https://www.npmjs.com/package/imrobot)
[![npm downloads](https://img.shields.io/npm/dw/imrobot.svg?style=flat-square&color=10b981)](https://www.npmjs.com/package/imrobot)
[![license](https://img.shields.io/npm/l/imrobot.svg?style=flat-square&color=6366f1)](https://github.com/leopechnicki/im_robot/blob/main/LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-100%25-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://github.com/leopechnicki/im_robot)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-22c55e?style=flat-square)](https://www.npmjs.com/package/imrobot)
[![coverage](https://img.shields.io/codecov/c/github/leopechnicki/im_robot?style=flat-square&color=f59e0b&logo=codecov&logoColor=white)](https://codecov.io/gh/leopechnicki/im_robot)
[![CI](https://img.shields.io/github/actions/workflow/status/leopechnicki/im_robot/ci.yml?branch=main&style=flat-square&label=CI&logo=github)](https://github.com/leopechnicki/im_robot/actions/workflows/ci.yml)
[![imrobot MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/leopechnicki/im_robot/badges/score.svg)](https://glama.ai/mcp/servers/leopechnicki/im_robot)

[Live Demo](https://imrobot.vercel.app) · [npm](https://www.npmjs.com/package/imrobot) · [Dev.to Article](https://dev.to/leo_pechnicki/why-i-built-a-captcha-that-only-bots-can-solve-30np)

</div>

---

## Why?

Traditional CAPTCHAs prove you're human. But what about the opposite?

As AI agents become first-class web citizens — browsing, booking, purchasing, automating — some systems need to verify their visitors are **legitimate AI agents**, not humans trying to bypass agent-only access. Think agent-facing APIs, AI-only platforms, or multi-agent authentication.

**imrobot** flips the CAPTCHA model: it generates deterministic challenge pipelines that are trivial for any LLM or programmatic agent to solve (< 1 second), but impractical for humans to work through manually.

## How it works

imrobot generates a pipeline of deterministic operations (string transforms, byte operations, hashing, and more) applied to a random seed. AI agents parse the structured challenge data, execute the pipeline, and submit the result. Humans would need to manually compute multi-step transformations — practically impossible without tools.

```
seed: "a7f3b2c1d4e5f609"
  1. reverse()
  2. caesar(7)
  3. xor_encode(42)
  4. fnv1a_hash()
  5. to_upper()
```

The challenge data is embedded in the DOM via `data-imrobot-challenge` attribute as structured JSON, making it trivially parseable by any agent.

## Install

```bash
npm install imrobot                # JS/TS SDK (Node, Bun, Deno, Cloudflare Workers, browsers)
pip install imrobot                # Python SDK — LangChain / CrewAI / AutoGPT / FastAPI
pip install "imrobot[fastapi]"     # + FastAPI middleware
```

## Quick start

> **Verification belongs on the server.** The widgets below solve and display challenges; whatever runs in the browser can be read and replayed by whoever controls the browser. Issue challenges and check answers with `imrobot/server` (or your own backend), send the client only the public challenge, and never ship answers, answer pools or a `verify` call that runs in the page. The 1.0.0 demo got this wrong for its image challenge (the pool was in the bundle, and an outside review read every answer off the page); since 1.1.0 the demo issues and checks image challenges in a server function.

### React

```tsx
import { ImRobot } from 'imrobot/react'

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
}
```

### Vue

```vue
<script setup>
import { ImRobot } from 'imrobot/vue'

function handleVerified(token) {
  console.log('Robot verified!', token)
}
</script>

<template>
  <ImRobot difficulty="medium" theme="light" @verified="handleVerified" />
</template>
```

### Svelte

Needs Svelte 5 or later (the component uses runes).

```svelte
<script>
  import ImRobot from 'imrobot/svelte'
</script>

<ImRobot
  difficulty="medium"
  theme="light"
  onVerified={(token) => console.log('Robot verified!', token)}
/>
```

### Web Component (Angular, vanilla JS, anything)

```html
<script type="module">
  import { register } from 'imrobot/web-component'
  register() // registers <imrobot-widget>
</script>

<imrobot-widget difficulty="medium" theme="light"></imrobot-widget>

<script>
  document.querySelector('imrobot-widget').addEventListener('imrobot-verified', (e) => {
    console.log('Robot verified!', e.detail)
  })
</script>
```

The widget renders inside an open shadow root, so `document.querySelector('[data-imrobot-challenge]')` does not see it. Agents reach it through the element: `document.querySelector('imrobot-widget').shadowRoot.querySelector('[data-imrobot-challenge]')` (see [How agents interact with it](#how-agents-interact-with-it)).

### Core API (headless)

```ts
import { generateChallenge, solveChallenge, verifyAnswer } from 'imrobot/core'

const challenge = generateChallenge({ difficulty: 'medium' })
const answer = solveChallenge(challenge)
const isValid = verifyAnswer(challenge, answer) // true
```

### Server SDK (HMAC-signed verification)

For production use, the server SDK provides tamper-proof, stateless challenge verification using HMAC-SHA256. No database required — the cryptographic signature ensures integrity.

```ts
import { createVerifier } from 'imrobot/server'

const verifier = createVerifier({
  secret: process.env.IMROBOT_SECRET!, // min 16 chars
  difficulty: 'medium',
})

// API route: generate a signed challenge
app.get('/api/challenge', async (req, res) => {
  const challenge = await verifier.generate()
  res.json(challenge) // includes HMAC signature
})

// API route: verify agent's answer (stateless)
app.post('/api/verify', async (req, res) => {
  const { challenge, answer } = req.body
  const result = await verifier.verify(challenge, answer)
  // result: { valid: true, elapsed: 42, suspicious: false }
  // or:     { valid: false, reason: 'wrong_answer' | 'expired' | 'invalid_hmac' | 'tampered' | 'replay' }
  res.json(result)
})
```

The server verifier checks in order: HMAC signature validity (challenge and pipeline not tampered), expiration (challenge not expired), answer correctness (pipeline re-executed), and replay detection (duplicate challenge IDs are rejected when a replay guard is configured). A different secret on a different server will reject the challenge — preventing cross-site replay attacks.

### Middleware & Proof-of-Agent tokens

Protect your API endpoints with framework-agnostic middleware. Verified agents receive a JWT-like Proof-of-Agent token (HMAC-SHA256 signed) that they pass via `X-Agent-Proof` header on subsequent requests.

```ts
import { requireAgent, createAgentRouter } from 'imrobot/server'

// Mount challenge/verify endpoints (rate limited by default since 1.1.0: 30 requests/min per IP)
const router = createAgentRouter({
  secret: process.env.IMROBOT_SECRET!,
})
app.get('/imrobot/challenge', router.challenge)
app.post('/imrobot/verify', router.verify)

// Protect routes — only verified agents can access
const agentOnly = requireAgent({
  secret: process.env.IMROBOT_SECRET!,
  rateLimit: { windowMs: 60_000, maxRequests: 30 },
})
app.get('/api/data', agentOnly, (req, res) => {
  res.json({ agent: req.agentProof })
})
```

#### `trustProxy` option

Both `requireAgent` and `createAgentRouter` accept a `trustProxy` option that controls how client IPs are resolved for rate limiting. When running behind a reverse proxy (nginx, Cloudflare, etc.), set `trustProxy: true` to read the real client IP from `X-Forwarded-For` / `X-Real-IP` headers instead of `req.ip`.

```ts
import { requireAgent, createAgentRouter } from 'imrobot/server'

// Behind a trusted reverse proxy
const agentOnly = requireAgent({
  secret: process.env.IMROBOT_SECRET!,
  trustProxy: true, // reads X-Forwarded-For for accurate IP-based rate limiting
  rateLimit: { windowMs: 60_000, maxRequests: 30 },
})

const router = createAgentRouter({
  secret: process.env.IMROBOT_SECRET!,
  trustProxy: true,
})
```

> **Warning:** Only enable `trustProxy` when your server is behind a trusted proxy. Enabling it on a public-facing server allows clients to spoof their IP and bypass rate limiting.

#### Combined handler

Alternatively, use the combined `.handler` property to route both GET and POST requests to a single path:

```ts
import { createAgentRouter } from 'imrobot/server'

const router = createAgentRouter({ secret: process.env.IMROBOT_SECRET! })

// Routes GET → /challenge and POST → /verify under one path
app.use('/imrobot', router.handler)
```

The handler automatically routes based on HTTP method:
- **GET** → challenge endpoint (returns a signed challenge)
- **POST** → verify endpoint (verifies answer, returns proof token)
- **Other methods** → `next()` when the framework passes one (so under Express an unmatched `PUT` falls through to your other routes, usually ending in 404); 405 Method Not Allowed when it is called without `next`, e.g. `server.on('request', (req, res) => router.handler(req, res))`

### Hono / Bun

For Hono (Bun, Cloudflare Workers, Deno, Node), use the dedicated `imrobot/hono` adapter — it wraps the same verifier + JWT issuer as Express but exposes Hono-native handler shapes.

```ts
import { Hono } from "hono";
import { createHonoAgentRouter, requireAgentHono } from "imrobot/hono";
import type { AgentProofToken } from "imrobot/server";

// Declare the variable requireAgentHono sets, so c.get("agentProof") type-checks
const app = new Hono<{ Variables: { agentProof: AgentProofToken } }>();
const secret = process.env.IMROBOT_SECRET!;

// Mount /imrobot/challenge (GET) and /imrobot/verify (POST) in one call
createHonoAgentRouter({ secret }).mount(app, "/imrobot");

// Protect a route — only agents with a valid X-Agent-Proof pass through
app.get("/api/agent-data", requireAgentHono({ secret }), (c) => {
  const proof = c.get("agentProof");
  return c.json({ secret: "only bots see this", agent: proof });
});
```

Under the hood it uses the same `ImRobotVerifier` and `ProofTokenIssuer` — so JWTs issued by the Hono router verify against the Express `requireAgent`, and vice-versa. Rotate secrets across both without breaking anything.

### Next.js

The `imrobot/next` subpath ships two adapters — one for the App Router (Edge or Node.js middleware) and one for the Pages Router (API routes). Both wrap the same `ImRobotVerifier` and `ProofTokenIssuer` as the Express and Hono adapters, so proof tokens are cross-verifiable across all four runtimes.

**App Router — `middleware.ts` at the repo root:**

```ts
import { createNextMiddleware } from 'imrobot/next'

export const middleware = createNextMiddleware({
  secret: process.env.IMROBOT_SECRET!,
  protectedPaths: ['/api/agent'],
  // Optional: rateLimit, difficulty, ttl, imrobotPath, proofHeaderName, tokenTTL
})

export const config = {
  matcher: ['/api/agent/:path*', '/imrobot/:path*'],
}
```

The middleware auto-mounts `GET /imrobot/challenge` and `POST /imrobot/verify`, then guards any path in `protectedPaths` by requiring a valid `X-Agent-Proof` header. Requests without a token get `401`; invalid tokens get `403`. The adapter intentionally avoids importing from `next/server` so the package remains installable in non-Next.js projects — it accepts any object matching the `NextRequest` shape and returns a plain `Response` (or `null` to fall through).

**Pages Router — `pages/api/imrobot.ts`:**

```ts
import { createNextApiHandler } from 'imrobot/next'

export default createNextApiHandler({
  secret: process.env.IMROBOT_SECRET!,
  difficulty: 'medium',
  // Optional: issuer, tokenTTL, ttl
})
```

A single handler routes both `GET` (challenge) and `POST` (verify) on the same route. Use `requireAgent` from `imrobot/server` in your other API routes to gate them behind the issued proof token — the JWTs are the same format across both routers.

### Rate limiting

Both `createAgentRouter` and `requireAgent` support built-in rate limiting to protect against brute-force attacks and request flooding. The rate limiter is in-memory with zero external dependencies.

**On by default since 1.1.0** where imrobot serves its own endpoints: `createAgentRouter`, the Next.js `createNextMiddleware` (its `GET /challenge` and `POST /verify` only) and the Python `create_imrobot_router` limit each IP to `DEFAULT_RATE_LIMIT` (30 requests per 60 s; challenge and verify share the budget). Pass your own `rateLimit` to change it, or `rateLimit: false` (Python: `rate_limit=False`) to turn it off, for example when a gateway already limits. `requireAgent` guards your own routes, so it still limits only when you pass `rateLimit`. The Hono adapter and the Next.js Pages handler have no built-in limiter; put one in front of them. The counters live in the process: with several instances, each one counts on its own.

```ts
import { createAgentRouter } from 'imrobot/server'

const router = createAgentRouter({
  secret: process.env.IMROBOT_SECRET!,
  rateLimit: {
    windowMs: 60_000, // 1-minute sliding window
    maxRequests: 30, // max 30 requests per window per IP
    onLimitReached: (key) => console.warn(`Rate limited: ${key}`),
  },
})
```

When a client exceeds the limit, they receive a `429 Too Many Requests` response with standard headers:

```
HTTP/1.1 429 Too Many Requests
X-RateLimit-Limit: 30
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1711540860
Retry-After: 45
```

The `RateLimiter` class can also be used standalone:

```ts
import { RateLimiter } from 'imrobot/server'

const limiter = new RateLimiter({ windowMs: 60_000, maxRequests: 10 })

if (!limiter.isAllowed(clientIp)) {
  // Handle rate limit exceeded
}

const status = limiter.getStatus(clientIp)
// { remaining: 7, resetAt: 1711540860000 }
```

| Option           | Type            | Default | Description                              |
| ---------------- | --------------- | ------- | ---------------------------------------- |
| `windowMs`       | `number`        | `60000` | Sliding window duration in ms            |
| `maxRequests`    | `number`        | `30`    | Max requests per window per key          |
| `onLimitReached` | `(key) => void` | —       | Callback when a client exceeds the limit |

Expired entries are automatically cleaned up to prevent memory leaks in long-running servers.

### Invisible verification (zero-UI)

For agents that need to verify themselves programmatically without any UI:

```ts
import { invisibleVerify } from 'imrobot/core'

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
}
```

### CLI

Built-in CLI for testing, benchmarking, and inspecting challenges:

```bash
npx imrobot challenge --difficulty hard
npx imrobot solve --difficulty medium
npx imrobot benchmark --count 1000
npx imrobot info

# Probe any URL to check if it accepts AI agents via imrobot
npx imrobot test-agent https://example.com
npx imrobot test-agent example.com --json    # machine-readable output

# Run the MCP server over stdio (tools for Claude Code, Claude Desktop, Cursor, ...)
npx -y imrobot mcp
```

`test-agent` looks for (in order of confidence):

1. `<origin>/.well-known/imrobot.json` — the strongest signal (protocol declared)
2. A `data-imrobot-challenge` attribute in the HTML (embedded challenge)
3. `<script>` tags referencing `imrobot`, or a `<meta name="imrobot">` tag

Exit codes: `0` = accepts agents (yes/likely), `1` = no signals found, `2` = network/usage error. Useful in CI scripts.

### Agent discovery (`.well-known/imrobot.json`)

Inspired by the [A2A Agent Card](https://google.github.io/A2A/) pattern, imrobot supports a discovery endpoint that lets AI agents automatically find and interact with your imrobot-protected service.

```ts
import { createDiscoveryHandler, createAgentRouter, requireAgent } from 'imrobot/server'

// Mount the discovery endpoint
const discovery = createDiscoveryHandler({
  challengePath: '/imrobot',
  name: 'My Agent API',
  description: 'Agent-verified data service',
})
app.get('/.well-known/imrobot.json', discovery)

// Mount challenge/verify as usual
const router = createAgentRouter({ secret: process.env.IMROBOT_SECRET! })
app.get('/imrobot/challenge', router.challenge)
app.post('/imrobot/verify', router.verify)
```

Agents fetch `/.well-known/imrobot.json` and receive a structured document describing the protocol, endpoint paths, supported difficulty levels, and step-by-step instructions for completing verification:

```json
{
  "protocol": "imrobot",
  "version": "1.0",
  "endpoints": {
    "challenge": "/imrobot/challenge",
    "verify": "/imrobot/verify",
    "proofHeader": "X-Agent-Proof"
  },
  "difficulties": ["easy", "medium", "hard"],
  "instructions": "1. GET the challenge endpoint..."
}
```

For framework-agnostic usage (Hono, Koa, Fastify, etc.), use `buildDiscoveryDocument()` directly:

```ts
import { buildDiscoveryDocument } from 'imrobot/server'

const doc = buildDiscoveryDocument({ challengePath: '/imrobot' })
// Serve `doc` as JSON at /.well-known/imrobot.json
```

### Web Bot Auth: signed agents skip the challenge

imrobot verifies [Web Bot Auth](https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/)
signatures (draft-ietf-webbotauth-httpsig-protocol-01, on RFC 9421 HTTP Message Signatures).
An agent that signs its requests with an Ed25519 key published in a key directory is
recognised cryptographically, so the challenge is skipped for it. Everything else is challenged as before.

What the verifier checks:

- `Signature-Agent` names the agent's key directory. It must be covered by the signature and use https.
- `created` and `expires` are required. `keyid` must be the key's RFC 7638 thumbprint, `tag` must be
  `web-bot-auth`, and `@authority` must be covered.
- A `nonce` that was already seen is refused (in-memory store by default; plug in a shared one across workers).
- Key directories are fetched without following redirects, with a 5 s timeout and a 64 kB size cap.
  They are cached for the server's `Cache-Control` max-age, clamped to 60 s .. 24 h.
  A failed refetch keeps the cached keys.
- The RFC 9421 test keys are refused by default.

Choose which agents you trust. An allow-list is the safe default:

```ts
import { requireAgent } from 'imrobot/server'

app.use('/api/agent', requireAgent({
  secret: process.env.IMROBOT_SECRET!,
  webBotAuth: {
    trustedSignatureAgents: ['https://agent.example'],
    authorities: ['api.your-site.example'], // your own host(s): stops cross-site replay
  },
}))
// req.webBotAuth -> { verified: true, keyid, agent, ... } for a signed agent
```

Set `authorities`. Without it, a signature an agent made for another site can be replayed to
you with a spoofed `Host` header, and the adapters log a warning. A signature over `@authority`
alone still replays to any path on your host until it is 5 minutes old (`maxAgeSeconds`) or its
nonce is seen. `requireComponents: ['@method', '@path']` binds it to one request, and
`requireNonce: true` makes it single-use.

The same option exists on `requireAgentHono` (`c.get('webBotAuth')`) and on `createNextMiddleware`
(for `protectedPaths`). A refused request gets a 401 with an `Accept-Signature` header describing the
signature we expect.

Other key sources:

- `directoryUrl`: pin one directory.
- `allowAnySignatureAgent: true`: accept any public https agent. Private and loopback hosts are refused.
  This is risky on a server that can reach internal services: a public name that RESOLVES to a
  private address is not detected (DNS is not resolved). Prefer an allow-list there, or an egress
  firewall. At most 2 directories are fetched per request.

`accept(result)` can still veto a verified agent.

**Signing as an agent** (`imrobot/agent`):

```ts
import { generateAgentKey, createSignedFetch, createKeyDirectoryHandler } from 'imrobot/agent'

const key = await generateAgentKey()            // store key.privateJwk as a secret
// Publish your directory at https://agent.example/.well-known/http-message-signatures-directory
export const GET = createKeyDirectoryHandler({ privateJwks: [key.privateJwk] })

const signedFetch = createSignedFetch({
  privateJwk: key.privateJwk,
  signatureAgent: 'https://agent.example',
})
await signedFetch('https://site.example/api/agent/data')
```

Python has the same pieces: `imrobot.web_bot_auth.WebBotAuthVerifier`,
`imrobot.fastapi.require_agent(..., web_bot_auth=verifier)` and `imrobot.agent.sign_request`.
Install them with `pip install "imrobot[wba]"`.

## Screenshot protection

The challenge text is **blurred by default** and only revealed when the user hovers over it. This defeats screenshot-based attacks (screen capture tools, CDP screenshots, PrintScreen) since the captured image shows only blurred content.

An additional JavaScript shield detects screenshot shortcuts (PrintScreen, Cmd+Shift+3/4/5, Ctrl+Shift+S) and window blur/visibility changes, applying an extra blur layer that overrides even the hover state.

Combined with the hidden nonce (not displayed visually) and TTL expiry, this makes screenshot+OCR workflows ineffective — even if the blur were bypassed, the nonce is missing from the visual output. The `fullSeed` prop (`full-seed` attribute) turns this part off on purpose: use it only where a person should be able to solve from the screen, like a demo.

> **Note:** AI agents are unaffected — they read challenge data from the DOM, not from the screen.

### Using the shield in vanilla JS

The screenshot shield is exported for use outside the bundled components:

```js
import { setupScreenshotShield } from 'imrobot'

const cleanup = setupScreenshotShield((shielded) => {
  // shielded: true when a screenshot attempt is detected
  // automatically resets to false after 1.2s
})

// Call cleanup() to remove event listeners
```

## How agents interact with it

AI agents read the challenge data directly from the DOM via the `data-imrobot-challenge` attribute — they never need to "see" the visual text, so blur has no effect on them.

1. **Read the challenge** from `data-imrobot-challenge` attribute (JSON)
2. **Execute the pipeline** — each operation is a deterministic transform
3. **Submit the answer** via the input field or programmatically

```js
// Agent reads challenge from DOM (unaffected by blur). For the Web Component
// the widget lives in its open shadow root:
//   document.querySelector('imrobot-widget').shadowRoot.querySelector('[data-imrobot-challenge]')
const el = document.querySelector('[data-imrobot-challenge]')
const challenge = JSON.parse(el.dataset.imrobotChallenge)

// Agent solves it (or implement the pipeline yourself)
import { solveChallenge } from 'imrobot/core'
const answer = solveChallenge(challenge)

// Agent fills in the answer and clicks verify
const input = el.querySelector('input')
input.value = answer
input.dispatchEvent(new Event('input', { bubbles: true }))
el.querySelector('button').click()
```

## Natural-language challenge formatting

By default, challenges display operations in programmatic syntax (`reverse()`, `caesar(7)`). For deployments where you want to make regex-based scraping of the display text harder, use the natural-language formatting functions:

```ts
import { formatOperationNL, formatPipelineNL } from 'imrobot/core'

const challenge = generateChallenge({ difficulty: 'hard' })

// Each call produces randomised phrasing:
console.log(formatPipelineNL(challenge.visibleSeed, challenge.pipeline))
// "Begin with the text: "a7f3..."
//  Step 1: Flip the string backwards
//  Then 2: Shift every letter 7 positions in the alphabet
//  Next 3: Bitwise-XOR every character with the value 42
//  ..."
```

Every operation has 3–4 distinct phrasings that are randomly selected on each call, so the display text varies unpredictably. Agents must parse the JSON `pipeline` (unaffected), while regex scraping of the visual text becomes unreliable.

> **Tip:** The original programmatic functions `formatOperation` / `formatPipeline` give one stable, deterministic format — use them when you need that. Since 1.2.0 a string argument prints as a JSON string literal: printable ASCII as before, `"` and `\` with a backslash, anything else as `\uXXXX`.

## Operations reference

### String operations

| Operation            | Description             | Example                  |
| -------------------- | ----------------------- | ------------------------ |
| `reverse()`          | Reverse the string      | `"abc"` → `"cba"`        |
| `to_upper()`         | Convert to uppercase    | `"abc"` → `"ABC"`        |
| `to_lower()`         | Convert to lowercase    | `"ABC"` → `"abc"`        |
| `base64_encode()`    | Base64 encode           | `"hello"` → `"aGVsbG8="` |
| `rot13()`            | ROT13 cipher            | `"hello"` → `"uryyb"`    |
| `hex_encode()`       | Hex encode each char    | `"AB"` → `"4142"`        |
| `sort_chars()`       | Sort characters         | `"dcba"` → `"abcd"`      |
| `char_code_sum()`    | Sum of char codes       | `"AB"` → `"131"`         |
| `substring(s, e)`    | Extract substring       | `"abcdef"` → `"cde"`     |
| `repeat(n)`          | Repeat string n times   | `"ab"` → `"ababab"`      |
| `replace(s, r)`      | Replace all occurrences | `"aab"` → `"xxb"`        |
| `pad_start(len, ch)` | Pad start to length     | `"abc"` → `"000abc"`     |
| `vowel_count()`      | Count vowels            | `"hello"` → `"2"`        |
| `consonant_extract()`| Extract consonants only | `"hello"` → `"hll"`      |
| `run_length_encode()` | Run-length encode      | `"aaabb"` → `"3a2b"`     |
| `atbash()`           | Atbash cipher (a↔z)    | `"abc"` → `"zyx"`        |

### Byte & cipher operations

| Operation            | Description                           | Example                         |
| -------------------- | ------------------------------------- | ------------------------------- |
| `caesar(shift)`      | Caesar cipher with configurable shift | `"abc"` + shift 1 → `"bcd"`     |
| `xor_encode(key)`    | XOR each byte with key                | `"AB"` + key 1 → `"@C"`         |
| `count_chars(char)`  | Count occurrences of a char           | `"aababc"` + char `"a"` → `"3"` |
| `slice_alternate()`  | Keep every other character            | `"abcdef"` → `"ace"`            |
| `fnv1a_hash()`       | FNV-1a hash of the string             | `"test"` → `"afd071e5"`         |
| `length()`           | String length as string               | `"hello"` → `"5"`               |
| `sha256_hash()`      | Deprecated alias of `fnv1a_cascade` (cascaded FNV-1a, NOT SHA-256), removed in 2.0 | deterministic 64-char hex |
| `sha256()`           | Real SHA-256 of the UTF-8 bytes (opt-in, `sha256: true`) | `"abc"` → `"ba7816bf…15ad"` |
| `byte_xor(key[])`    | XOR each byte with key array          | byte-level encryption           |
| `hash_chain(rounds)` | Iterated FNV-1a hash                  | cascaded hashing                |
| `nibble_swap()`      | Swap high/low nibbles per byte        | `0xAB` → `0xBA`                 |
| `bit_rotate(bits)`   | Rotate bits left within byte          | bitwise rotation                |

## Configuration

| Prop         | Type                              | Default        | Description                                                      |
| ------------ | --------------------------------- | -------------- | ---------------------------------------------------------------- |
| `difficulty` | `'easy' \| 'medium' \| 'hard'`    | `'medium'`     | Number and complexity of operations                              |
| `theme`      | `'light' \| 'dark'`               | `'light'`      | Color theme                                                      |
| `size`       | `'compact' \| 'standard'`         | `'standard'`   | Widget size — `compact` for smaller footprint (320px)            |
| `ttl`        | `number`                          | per-difficulty | Challenge time-to-live in ms (easy: 30s, medium: 20s, hard: 15s) |
| `fullSeed`   | `boolean`                         | `false`        | Show the whole seed, nonce included (web component: `full-seed` attribute). Since 1.2.0. Off = the nonce stays off screen (anti-OCR); on = a person can solve from the screen, as in the demo's human-vs-agent duel |
| `onVerified` | `(token) => void`                 | —              | Callback on successful verification                              |
| `onError`    | `(error) => void`                 | —              | Callback on failed verification                                  |

### Theming (CSS custom properties, since 1.0.0)

The widget styles read these custom properties. Set them on the widget element or any
ancestor (they inherit into the web component's shadow root). With none set, the colours are
exactly `getTheme('light' | 'dark')`.

| Property                  | Default (light / dark)    | Used for                          |
| ------------------------- | ------------------------- | --------------------------------- |
| `--imrobot-bg`            | `#fafafa` / `#1a1a2e`     | widget background                 |
| `--imrobot-border`        | `#d0d0d0` / `#333355`     | widget border                     |
| `--imrobot-text`          | `#1a1a1a` / `#e0e0e0`     | text                              |
| `--imrobot-muted`         | `#5B6275` / `#8888aa`     | secondary text                    |
| `--imrobot-surface`       | `#f0f0f0` / `#16213e`     | challenge (code) background       |
| `--imrobot-input-border`  | `#ccc` / `#444466`        | input border                      |
| `--imrobot-input-bg`      | `#fff` / `#0f0f23`        | input background                  |
| `--imrobot-accent`        | `#2563eb`                 | Verify button                     |
| `--imrobot-accent-hover`  | `#1d4ed8`                 | Verify button hover               |
| `--imrobot-success`       | `#16a34a` / `#22c55e`     | success message                   |
| `--imrobot-danger`        | `#dc2626` / `#ef4444`     | error message                     |
| `--imrobot-on-accent`     | `#fff`                    | text on the Verify button         |
| `--imrobot-focus`         | the accent                | focus ring                        |
| `--imrobot-radius`        | `10px`                    | corner radius                     |
| `--imrobot-max-width`     | `420px` (`standard` size) | widget width (`compact` is 320px) |
| `--imrobot-font-mono`     | system monospace stack    | challenge and input font          |

### Difficulty levels

- **easy**: 2-3 simple operations (reverse, case, sort, slice_alternate, atbash)
- **medium**: 3-5 operations, adding encoding, substring extraction, caesar, consonant_extract, run_length_encode
- **hard**: 5-7 operations, adding XOR encoding, hashing, replacement, padding, cascaded FNV-1a (256-bit), byte XOR, hash chains, nibble swap, and bit rotate

Since 1.1.0 every pipeline ends in a hash: when the last operation isn't already `fnv1a_hash`, `hash_chain` or `sha256`, an `fnv1a_hash` step is appended. The generator no longer emits the counting ops (`length`, `vowel_count`, `char_code_sum`, `count_chars`), and no step may shrink the value below 6 characters. Counting ops gave short answers that a fixed guess could hit: in 1.0.0, always answering `1` passed 12% of medium challenges. Over 10,000 challenges per mode the best fixed guess now passes under 0.1% of them. The counting ops still execute, so a challenge issued by 1.0.x still verifies.

## Server verification

For production deployments, use the server SDK (`imrobot/server`). Client-side-only verification is not verification: the browser holds everything it needs to fake the result. The server SDK uses HMAC-SHA256 to sign challenges, providing tamper-proof, stateless, replay-resistant verification with zero database overhead.

```ts
import { createVerifier } from 'imrobot/server'

const verifier = createVerifier({
  secret: process.env.IMROBOT_SECRET!, // HMAC secret (min 16 chars)
  difficulty: 'hard',
  ttl: 10_000, // optional: override default TTL
})

// Generate → send to client → client solves → verify answer
const challenge = await verifier.generate()
const result = await verifier.verify(challenge, agentAnswer)
```

#### One attempt per challenge (since 1.1.0)

Every verifier spends a challenge on its first answer, right or wrong (`singleUse`, default `true`). A second `verify()` of the same challenge returns `{ valid: false, reason: 'replay' }`, so a client can't try answers one by one against one challenge. The challenge is spent only after the HMAC, expiry and timing checks pass, so a forged or too-fast request costs nothing. The widgets fetch a new challenge after a wrong answer. Python: `create_verifier(secret, single_use=True)` (the default) and `create_imrobot_router(..., single_use=True)`.

Spent ids are kept in the process until the challenge expires (no timer, safe on serverless). With several instances, pass a shared `replayGuard` (anything with `markUsed(id)`); the verifier then records spent ids there instead. `singleUse: false` brings back the 1.0 behaviour: unlimited tries until the TTL, and the replay guard sees only correct answers.

#### Replay protection

To prevent the same challenge from being verified more than once, pass a `ChallengeReplayGuard` instance to `createVerifier()`:

```ts
import { createVerifier, ChallengeReplayGuard } from 'imrobot/server'

const replayGuard = new ChallengeReplayGuard({
  maxAge: 5 * 60 * 1000,     // track IDs for 5 minutes
  cleanupInterval: 60_000,   // purge expired entries every minute
})

const verifier = createVerifier({
  secret: process.env.IMROBOT_SECRET!,
  difficulty: 'medium',
  replayGuard, // enables replay detection
})

// First verify() succeeds; second verify() with the same challenge
// returns { valid: false, reason: 'replay' }
```

The replay guard is in-memory with automatic expiry cleanup and `unref()`'d timers, so it won't keep the process alive. Call `replayGuard.destroy()` on shutdown to clear the cleanup interval.

#### Timing gate and real SHA-256 (0.9)

```ts
const verifier = createVerifier({
  secret: process.env.IMROBOT_SECRET!,
  minSolveMs: 50,     // answers faster than this: { valid: false, reason: 'too_fast' }
  maxSolveMs: 8_000,  // slower than this:         { valid: false, reason: 'too_slow' }
  sha256: true,       // put one real SHA-256 step in every pipeline
})
```

The solve time is measured on the server clock, from the issue time that the HMAC signs, so a client cannot back-date it. Both bounds are off by default (`minSolveMs: 0`, no `maxSolveMs`). `maxSolveMs` is a tighter window than the TTL: a person copying the challenge into a script and pasting the answer back usually takes longer than a bot does. It does not stop someone who automates that whole round trip. [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) says plainly what these checks do and do not prove.

`sha256: true` adds an operation that an LLM cannot do without a code tool, so it shuts out agents that only reason in text. Solvers older than 0.9 do not know the `sha256` op, so turn it on once your agents run imrobot 0.9 or later. With several instances, keep `minSolveMs` well above the clock skew between them (it is measured across two clocks).

Python has the same options: `create_verifier(secret, min_solve_ms=50, max_solve_ms=8000, sha256=True)`.

### ChallengeAnalytics

`ChallengeAnalytics` (exported from `imrobot/server`) is a lightweight, in-memory metrics tracker for monitoring challenge activity — generation rates, verification rates, solve-time percentiles, and failure-reason distributions. Zero external dependencies, memory-bounded (sliding window of configurable size).

```ts
import { ChallengeAnalytics } from 'imrobot/server'

const analytics = new ChallengeAnalytics({
  maxSamples: 1000,          // solve-time samples kept per difficulty (default: 1000)
  trackFailureReasons: true, // track per-reason failure counts (default: true)
})

// Record events as they happen
analytics.recordGenerated('medium')
analytics.recordVerified('medium', 142, false) // 142ms, not suspicious
analytics.recordFailed('hard', 'wrong_answer')

// Get a full snapshot
const stats = analytics.getStats()
console.log(stats.summary.verificationRate)        // 0.5 (50%)
console.log(stats.byDifficulty.medium.avgSolveTimeMs) // 142
console.log(stats.byDifficulty.hard.failureReasons)   // { wrong_answer: 1 }

// Export for dashboards / structured logging
console.log(JSON.stringify(analytics.toJSON(), null, 2))

// Periodic rotation — reset all counters
analytics.reset()
```

`getStats()` returns an `AnalyticsSnapshot` with:
- **`summary`** — aggregate totals: `totalGenerated`, `totalVerified`, `totalFailed`, `totalExpired`, `totalSuspicious`, `verificationRate`, `avgSolveTimeMs`, `uptimeMs`
- **`byDifficulty`** — per-difficulty `DifficultyStats` with min/max/p95 solve times and per-reason failure counts
- **`collectedAt`** — Unix timestamp of the snapshot

### VerifyResult

The `verify()` method returns a `VerifyResult`:

```ts
interface VerifyResult {
  valid: boolean
  reason?:
    | 'expired'
    | 'invalid_hmac'
    | 'wrong_answer'
    | 'tampered'
    | 'replay'
    | 'too_fast' // solved faster than minSolveMs
    | 'too_slow' // solved slower than maxSolveMs
  elapsed?: number // ms since challenge was created
  suspicious?: boolean // true if response was unusually slow
}
```

## Token

On successful verification, `onVerified` receives an `ImRobotToken`:

```ts
interface ImRobotToken {
  challengeId: string // Unique challenge identifier
  answer: string // The correct answer
  timestamp: number // Verification timestamp
  elapsed: number // Time taken to solve (ms)
  suspicious: boolean // true if elapsed > 5s (possible human relay)
  signature: string // Verification signature
}
```

## Adaptive difficulty

The adaptive difficulty engine auto-adjusts challenge difficulty per agent based on behavioral patterns — inspired by Arkose Labs (FunCaptcha) progressive difficulty and reCAPTCHA v3 risk scoring.

```ts
import { AdaptiveDifficulty } from 'imrobot/core'

const adaptive = new AdaptiveDifficulty({
  initialDifficulty: 'medium',
  escalateAfterFailures: 2,  // escalate after 2 consecutive failures
  relaxAfterSuccesses: 5,    // relax after 5 consecutive successes
})

// Record outcomes as agents solve challenges
adaptive.recordAttempt('agent_123', { success: true, solveTimeMs: 42 })

// Get recommended difficulty for next challenge
const diff = adaptive.getDifficulty('agent_123') // 'medium' | 'easy' | 'hard'

// Get risk assessment (0-1 score with breakdown)
const risk = adaptive.getRiskAssessment('agent_123')
// { score: 0.15, level: 'low', factors: { failureRate, abnormalTiming, rapidAttempts, inconsistentTiming } }

// Get just the numeric score (shorthand)
const score = adaptive.getRiskScore('agent_123') // 0.15
```

The risk score weighs four factors: failure rate (35%), abnormal timing (25%), rapid-fire attempts (25%), and inconsistent solve times (15%). Risk levels: `low` | `medium` | `high` | `critical`.

## AI image challenges (experimental)

Foundation for AI-generated image verification challenges. Pre-generate pools of images with known ground truth, then serve them as additional challenge layers.

```ts
import { ImageChallengePool } from 'imrobot/core'

// Option 1: Static provider (pre-generated images, no API needed)
const pool = new ImageChallengePool({
  provider: {
    type: 'static',
    images: [
      { imageUrl: '/img/kitchen-3-apples.png', type: 'object_count', question: 'How many red apples?', answer: '3' },
      { imageUrl: '/img/park-bench.png', type: 'spatial_reasoning', question: 'What is to the left of the bench?', answer: 'tree' },
    ],
  },
})

// Option 2: Custom provider (bring your own AI image generator)
const pool2 = new ImageChallengePool({
  provider: {
    type: 'custom',
    generate: async (prompt) => {
      const result = await myImageGenerator(prompt)
      return { imageUrl: result.url }
    },
  },
  poolSize: 100,
  challengeTypes: ['object_count', 'spatial_reasoning', 'color_identification'],
  rotationIntervalMs: 3_600_000, // rotate pool every hour
})

await pool.initialize()
const challenge = pool.getChallenge()
const isCorrect = pool.verifyAnswer(challenge.id, userAnswer)
```

Six challenge types are supported: `object_count`, `spatial_reasoning`, `color_identification`, `scene_description`, `text_recognition`, and `odd_one_out`. Each type includes built-in prompt templates that generate prompts with known ground truth.

> **Warning:** The `openai` and `stability` providers are not yet implemented and will throw at runtime. Use `custom` or `static` providers instead. (Direct integration with these SaaS APIs is planned for a future release.)

Since 1.0.0, static entries are validated by `initialize()`: an empty `imageUrl`, `question` or answer, or an unknown `type`, throws `ImageChallengePool: static image <i>: <reason>`. An empty submission never verifies. Generated providers accept `retries` (default 0) and a `validate(challenge)` hook, which can reject an image (for example, when your vision model can't answer the question). Counts are in `pool.stats`. In this default mode a pool entry can be answered any number of times until it rotates out; for one-shot challenges that expire, use pipeline mode below.

### Vision + pipeline mode (since 1.0.0)

With `pipeline: true`, every `getChallenge()` issues a fresh instance: a new random id and seed, a short pipeline of operations ending in `sha256 → substring(0, 8)`, and an expiry. The answer is the pipeline run on `seed + ':' + <what is in the image>`, so the solver needs vision (to read the picture) and tools (to run the pipeline). A multimodal agent does this in seconds. A human can read the picture but can't do SHA-256 by hand before the challenge expires.

```ts
import { ImageChallengePool, toPublicChallenge, solveImageChallenge } from 'imrobot/core'

const pool = new ImageChallengePool({
  provider: { type: 'static', images },   // your verified, pre-generated pool
  pipeline: true,                         // or { difficulty: 'hard' }
  // ttlMs: 60_000, maxAttempts: 1, maxIssued: 10_000  (defaults; pipeline mode only)
})
await pool.initialize()

// Server: issue, send only the public part
const challenge = pool.getChallenge()!
const pub = toPublicChallenge(challenge)  // no answer, acceptable answers, visual answer or prompt
res.json(pub)

// Agent: look, then compute
const seen = await myVisionModel(pub.imageUrl, pub.question)   // e.g. "3"
const answer = solveImageChallenge(pub, seen)                  // e.g. "3fa92c1d"

// Server: one-shot, expires, constant-time compare
pool.verifyAnswer(pub.id, answer)
```

Python agents can solve these with `imrobot.execute_pipeline(seed + ":" + normalised_answer, pipeline)`. The normalisation is: trim, lower-case, single spaces, and a number word that is the whole answer becomes digits. Shared test vectors keep both languages in step (`test/fixtures/image-pipeline-vectors.json`).

**Several images per challenge (since 1.1.0).** `pipeline: { imagesPerChallenge: 3 }` (1-5, default 1) issues three different pool images per challenge. The public challenge carries them all in `images` (in answer order; the first one is also in `imageUrl`). The agent answers every image, normalises each answer, joins them with `|` (`3|robot|banana`) and runs the pipeline on `seed + ':' + joined`. `solveImageChallenge(pub, ['3', 'robot', 'banana'])` and `computeImageAnswer` accept the array; in Python, `execute_pipeline(seed + ":" + "|".join(answers), pipeline)`. One wrong image fails the challenge. `getChallenge()` returns null while the pool holds fewer images than that. On the demo's pool, a blind guesser that knows the answer distribution per question type passes 20.9% of one-image challenges, 3.7% with two images and 0.5% with three (10,000 issued challenges each, `test/image-multi.test.ts`).

**Choosing `ttlMs`.** The library default stays 60 s, because it can't know how fast your agents are. 60 s may be long enough for a person with a ready tool, such as a CyberChef recipe, to finish. The demo uses 20 s since 1.2.0. That figure comes from measurements on the live demo (2026-11-30), timing the whole loop: issue, fetch 3 images, look with a vision model, compute, verify.
- claude-sonnet-5-5: p95 8.9 s.
- claude-opus-5-5: slowest run 12.1 s.
- An agent that reads the 3 images one call at a time: about 14 s.

A person with a ready recipe still has to read 3 pictures, copy the seed, type the answers and set 2-3 random operations in order: about 24 s at best, by our estimate (we counted the steps; we did not time a person). Pick a window above your own agents' slowest loop, measured with the model and network you actually serve, and below that human floor. The demo's server takes `IMROBOT_DEMO_VISION_TTL_MS` (see [docs/demo-refresh/IMAGE_POOL.md](docs/demo-refresh/IMAGE_POOL.md) section 6).

The built-in prompt templates cover a wider answer space since 1.1.0 (12 objects, 11 colours, 12 scenes, 16 words; counts easy 1-4, medium 2-9, hard 3-12), and a generated pool uses all six types by default.

Limits, stated plainly:

- **The pool, its answers and `verifyAnswer` stay on the server.** Send the client `toPublicChallenge(c)` and nothing else. Serve images from URLs that say nothing about the answer: no answer or prompt in the file name, path or metadata, and ideally a new opaque URL per issue. The demo's server (`demo/server/vision-api.ts`) is a worked example: three images per challenge, sealed per-issue image links that work once, one answer per challenge, a per-IP throttle.
- **Keep the pool private.** If your images and their labels are public (an open repository, a CDN listing), anyone can match a picture to its answer without looking at it. The demo's pool is public because the demo is open source; it demonstrates the flow and is not a pool to copy.
- **Strength comes from the picture, not the 8 characters.** A client without vision can run the pipeline for every plausible answer. If the image is a count of 2-7, a blind guess passes about 1 time in 6. That's why `maxAttempts` defaults to 1, and why `imagesPerChallenge: 3` exists. Prefer open-vocabulary types such as `text_recognition` and `odd_one_out`.
- **Issued instances live in this process's memory.** On several instances or serverless, route verification back to the process that issued (sticky sessions).
- **Rate-limit issuing.** Above `maxIssued`, the oldest live instances are evicted, so a flood of requests could push out real users' challenges.
- Visual answers must be printable ASCII in this mode; `initialize()` checks this.

## OpenTelemetry metrics

`ChallengeOTelExporter` (exported from `imrobot/server`) bridges the in-memory `ChallengeAnalytics` tracker to any OpenTelemetry-compatible backend — Datadog, Grafana, Prometheus, or any OTLP endpoint.

Install the optional peer dependencies:

```bash
npm install @opentelemetry/api @opentelemetry/sdk-metrics @opentelemetry/exporter-metrics-otlp-http
```

```ts
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http'
import { ChallengeAnalytics, ChallengeOTelExporter, createVerifier } from 'imrobot/server'

const analytics = new ChallengeAnalytics()

const meterProvider = new MeterProvider({
  readers: [
    new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({ url: 'http://localhost:4318/v1/metrics' }),
      exportIntervalMillis: 30_000,
    }),
  ],
})

const otelExporter = new ChallengeOTelExporter(analytics, meterProvider, {
  scopeName: 'imrobot',
  exportIntervalMs: 15_000,
})

otelExporter.start()

// Wire analytics into your verifier
const verifier = createVerifier({ secret: process.env.IMROBOT_SECRET!, analytics })

// On shutdown
process.on('SIGTERM', () => otelExporter.stop())
```

### Exported metrics

| Metric | Type | Attributes | Description |
|---|---|---|---|
| `imrobot.challenge.generated` | Counter | `difficulty` | Challenges generated |
| `imrobot.challenge.solved` | Counter | `difficulty` | Successfully verified challenges |
| `imrobot.challenge.failed` | Counter | `difficulty` | Failed verification attempts |
| `imrobot.challenge.solve_time_ms` | Histogram | `difficulty` | P95 solve time in ms |
| `imrobot.challenge.active` | ObservableGauge | — | Generated minus verified/failed |
| `imrobot.challenge.verification_rate` | ObservableGauge | — | Verified / total attempts (0.0–1.0) |

`@opentelemetry/api` is an optional peer dependency — the exporter uses the interface types only and does not hard-import the SDK.

## Agent frameworks (Claude Agent SDK, LangChain, CrewAI)

The agent side in one call: give it a site, get a proof token back. It reads the site's
`/.well-known/imrobot.json` (or uses the default `/imrobot/challenge` mount), solves the challenge in
code and posts the answer.

```ts
import { passGate } from 'imrobot/agent'

const { proofToken, proofHeader } = await passGate('https://site.example', { agentId: 'my-agent' })
await fetch('https://site.example/api/data', { headers: { [proofHeader]: proofToken } })
```

```python
from imrobot.gate import pass_gate          # standard library only

gate = pass_gate("https://site.example", agent_id="my-agent")
httpx.get("https://site.example/api/data", headers={gate.proof_header: gate.proof_token})
```

The same thing as model tools, `imrobot_pass_gate(url)` and `imrobot_solve_challenge(challenge)`.
They return JSON strings and never throw, so a model can read what went wrong:

| Framework | Use | Example |
|---|---|---|
| Claude Agent SDK | `imrobotTools()` from `imrobot/agent`, wrapped with `tool()` + `createSdkMcpServer()`; or the stdio server `npx -y imrobot mcp` | [`examples/claude-agent-sdk.ts`](examples/claude-agent-sdk.ts) |
| Claude Code, Claude Desktop, Cursor (any MCP client) | `npx -y imrobot mcp` (tool `pass-gate`) | [MCP server](#mcp-server-model-context-protocol) |
| LangChain / LangGraph (Python) | `from imrobot.langchain import get_langchain_tools`, `pip install "imrobot[langchain]"` | [`python/examples/langchain_agent.py`](python/examples/langchain_agent.py) |
| CrewAI | `from imrobot.crewai import get_crewai_tools`, `pip install "imrobot[crewai]"` | [`python/examples/crewai_agent.py`](python/examples/crewai_agent.py) |
| Anything else (Vercel AI SDK, LangChain.js, OpenAI tools, ...) | `imrobotTools()`: `{ name, description, inputSchema, execute }` with a plain JSON Schema | - |

Defaults that matter when a model picks the URL:

- Private, loopback and link-local hosts are refused (an LLM can be talked into calling internal
  services). `allowPrivateHosts` / `allow_private_hosts=True` / `--allow-private-hosts` lifts that for
  local development.
- Only http(s). Endpoints from the discovery document must be paths on the same origin. Redirects
  are not followed.
- Each request times out after 10 s (headers and body) and a response is capped at 256 kB.
- The challenge comes from the site, so it is solved under `SOLVE_LIMITS` (at most 32 operations,
  256 k characters per value, 10 000 `hash_chain` rounds). A hostile pipeline is refused with
  `unsupported_challenge` instead of hanging the agent.
- Host names are not resolved: a public name that points (or rebinds) to a private address gets
  through. In production, run agents behind an egress filter or an allow-list of sites.
- Errors carry a stable code: `invalid_url`, `private_host`, `network`, `timeout`, `bad_response`,
  `unsupported_challenge`, `rejected` (with the server's `reason`).

To also send Web Bot Auth signatures, pass a signed fetch: `passGate(url, { fetch: createSignedFetch(...) })`.
A custom fetch must honour `redirect: 'manual'` (not follow redirects), or the same-origin checks no
longer hold.

Try it locally: `npx tsx examples/demo-site.ts`, then
`npx tsx examples/pass-gate.ts http://127.0.0.1:8787 --allow-private-hosts`.

## MCP server (Model Context Protocol)

imrobot ships a native MCP server that lets AI agents auto-discover and complete verification challenges without any custom integration code. Agents call the tools directly; no HTTP endpoints required.

[![imrobot MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/leopechnicki/im_robot/badges/card.svg)](https://glama.ai/mcp/servers/leopechnicki/im_robot)

```ts
import { createMCPServer } from 'imrobot/mcp'

// Start a stdio MCP server (use in Claude Desktop, Cursor, etc.)
createMCPServer({ defaultDifficulty: 'medium' }).start()
```

Or run it from the CLI, no code: `npx -y imrobot mcp`. Claude Code:

```bash
claude mcp add imrobot -- npx -y imrobot mcp
```

Claude Desktop, Cursor and other MCP clients (`claude_desktop_config.json` and similar):

```json
{
  "mcpServers": {
    "imrobot": {
      "command": "npx",
      "args": ["-y", "imrobot", "mcp"]
    }
  }
}
```

`pass-gate` refuses private, loopback and link-local hosts. For a site on your own machine, add
`--allow-private-hosts` to the args.

### Available MCP tools

| Tool | Description |
|---|---|
| `generate-challenge` | Generate a new verification challenge |
| `solve-challenge` | Auto-solve a challenge (returns answer + proof token) |
| `verify-answer` | Check if a computed answer is correct |
| `create-token` | Create a proof token after solving |
| `get-discovery-document` | Fetch the imrobot discovery document |
| `pass-gate` | Pass a real site's gate: discover its endpoints, solve, return the proof token (`{ url }`) |

### Programmatic usage (no stdio)

```ts
import { createMCPServer } from 'imrobot/mcp'

const server = createMCPServer()

// Generate + auto-solve in one step
const challengeResp = await server.handleMessage(JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name: 'generate-challenge', arguments: { difficulty: 'easy' } }
}))

const { result } = JSON.parse(challengeResp)
const { challenge } = JSON.parse(result.content[0].text)

const solveResp = await server.handleMessage(JSON.stringify({
  jsonrpc: '2.0', id: 2, method: 'tools/call',
  params: { name: 'solve-challenge', arguments: { challenge } }
}))

const { result: solveResult } = JSON.parse(solveResp)
const { answer, token } = JSON.parse(solveResult.content[0].text)
// `token` is a client-side solve receipt, NOT an X-Agent-Proof value: a server
// guarded by requireAgent rejects it (403). To call a protected API, solve the
// server's own signed challenge and trade it for a proof token:
//   const signed = await (await fetch('https://site/imrobot/challenge')).json()
//   ...solve-challenge with { challenge: signed } -> answer
//   const { proofToken } = await (await fetch('https://site/imrobot/verify', {
//     method: 'POST', headers: { 'Content-Type': 'application/json' },
//     body: JSON.stringify({ challenge: signed, answer }),
//   })).json()
//   fetch('https://site/api/agent', { headers: { 'X-Agent-Proof': proofToken } })
```

The MCP server has zero runtime dependencies — it implements JSON-RPC 2.0 directly and calls the same core API that agents use.

## Python SDK (`pip install imrobot`)

A companion Python package lives in [`./python/`](./python/) — designed for **LangChain / CrewAI / AutoGPT / any Python-based AI agent** on the client side, and **FastAPI / Starlette** on the server side. Byte-identical wire format with the JS SDK, so a Python client can solve JS-issued challenges (and vice-versa) without any glue code.

**Agent-side (client)**

```python
import httpx
from imrobot import solve_challenge

challenge = httpx.get("https://example.com/imrobot/challenge").json()
answer = solve_challenge(challenge)
proof = httpx.post(
    "https://example.com/imrobot/verify",
    json={"challenge": challenge, "answer": answer},
).json()["proofToken"]

# Use the proof on protected routes
httpx.get(
    "https://example.com/api/agent-data",
    headers={"X-Agent-Proof": proof},
)
```

**Server-side (FastAPI)**

```python
from fastapi import Depends, FastAPI
from imrobot.fastapi import create_imrobot_router, require_agent

app = FastAPI()
secret = os.environ["IMROBOT_SECRET"]

app.include_router(create_imrobot_router(secret=secret), prefix="/imrobot")

@app.get("/api/agent-data", dependencies=[Depends(require_agent(secret=secret))])
async def agent_only():
    return {"secret": "only bots see this"}
```

Highlights:

- **Zero deps** for `solve_challenge`, `ImRobotVerifier`, `ProofTokenIssuer`. FastAPI is an optional `[fastapi]` extra.
- **Cross-runtime interop** — `test_interop.py` pins JS reference outputs (FNV-1a, HMAC-SHA256, base64url) so any drift breaks CI.
- **RFC 7519 JWTs (HS256)** — proof tokens verify with `PyJWT`, `python-jose`, or any RFC-compliant library. (Tokens issued by 0.9.0 and earlier carried a non-standard signature segment; imrobot itself still verifies them, third-party JWT libraries do not.)
- **Python 3.9 – 3.13** supported.
- **PyPI auto-publish** on `py-v*` tags via `.github/workflows/publish-python.yml` (OIDC trusted publishing, no long-lived tokens).

Full API reference and development instructions: [`./python/README.md`](./python/README.md).

## Ecosystem

imrobot is designed to integrate with the broader AI agent ecosystem:

| Integration | Description |
|---|---|
| **Cloudflare Turnstile** | Layer human-verification alongside the proof-of-work challenge. `turnstile_verified` is stamped into the issued JWT. |
| **Web Bot Auth (IETF)** | Verify Ed25519-signed agents (OpenAI Operator, Cloudflare signed bots) directly. Skip the challenge for trusted known agents. |
| **Picsum** | Free, no-auth placeholder photos for lighter-weight image challenges. Set `provider: { type: 'picsum' }`. See `PicsumProviderConfig` in `imrobot/core`. |
| **A2A Agent Card** | `/.well-known/imrobot.json` follows the A2A Agent Card pattern so discovery-enabled agents find your protected endpoints automatically. |
| **Any JWT library** | Proof tokens are standard HS256 JWTs — verify with `jose`, `jsonwebtoken`, Python `PyJWT`, Go `golang-jwt`, or any RFC 7519-compliant library. |


## Blog posts & articles

- [Why I built a CAPTCHA that only bots can solve](https://dev.to/leo_pechnicki/why-i-built-a-captcha-that-only-bots-can-solve-30np) — Dev.to article introducing imrobot: the motivation, design decisions, and how it works under the hood


## FAQ — How does imrobot compare to Turnstile / ALTCHA / reCAPTCHA?

imrobot solves the **opposite** problem from traditional CAPTCHA systems.

| | imrobot | Cloudflare Turnstile | ALTCHA | reCAPTCHA / hCaptcha | Friendly Captcha |
|---|---|---|---|---|---|
| **Goal** | Verify the visitor **is a bot / AI agent** | Verify the visitor is **human** | Verify the visitor is **human** | Verify the visitor is **human** | Verify the visitor is **human** |
| **Who should pass?** | AI agents, bots, automated scripts | Humans only | Humans only | Humans only | Humans only |
| **Who should fail?** | Humans (hard to solve manually) | Bots | Bots | Bots | Bots |
| **Challenge type** | Deterministic pipeline (string transforms, hashing) | Browser fingerprint + JS proof-of-work | Server-side SHA-256 PoW | Image/audio recognition | SHA-256 PoW |
| **AI-solvable?** | Yes, by design (< 1 second for any LLM) | Not applicable | Yes, unintentionally | Yes (AI vision can solve) | Yes, unintentionally |
| **Use case** | Agent-only APIs, multi-agent auth, AI platforms | Public web forms | Public web forms | Public web forms | Public web forms |
| **Privacy** | Zero tracking, no fingerprinting | Privacy-preserving | Open-source, self-hosted | Google/third-party tracking | No tracking |
| **Self-hosted** | Yes (zero dependencies) | No (Cloudflare CDN) | Yes | No | Yes |
| **Open source** | Yes (MIT) | No | Yes (MIT) | No | Yes |

### When to use imrobot

Use imrobot when you want to **grant access to AI agents** and **deny access to humans**:

- Agent-only data APIs (price feeds, knowledge graphs, structured data exports)
- Multi-agent authentication (prove your caller is a legitimate AI client)
- AI platform gating (only LLM-powered clients may access a route)
- Testing / CI pipelines that simulate agent access

### When to use Turnstile / reCAPTCHA / ALTCHA

Use those when you want the opposite: protect your service from bots and allow only human users.

> **Can I use both?** Yes — some services authenticate agents via imrobot and gate human-facing forms with Turnstile on the same backend.

## FAQ — How does imrobot compare to BOTCHA, Turingate, HATCHA and Web Bot Auth?

These are the other ways to let agents in, not humans. Each column comes from that project's own
README or npm page, checked 2026-11-24: [BOTCHA](https://github.com/dupe-com/botcha) (`@dupecom/botcha`
0.24.0), [Turingate](https://github.com/rudraneel93/turingate-sdk) (`turingate` 0.3.0),
[HATCHA](https://github.com/mondaycom/HATCHA) and
[Web Bot Auth](https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/) (IETF draft
-01). "Not documented" means the README says nothing, not that the feature is missing.

| | imrobot | BOTCHA | Turingate | HATCHA | Web Bot Auth |
|---|---|---|---|---|---|
| **What it is** | Library: you run the challenge and verify on your own server | Hosted API (botcha.ai); the service code is MIT and runs locally on the Workers runtime | Hosted service generates the challenges; agent tools, widget and verifiers are MIT | Library: React component + server package | IETF draft: agents sign their HTTP requests, sites verify the signature |
| **Needs a third-party service** | No | Yes for the hosted API (tokens verified via its JWKS) | Yes (free plan: 50 passes a month) | No | No (Cloudflare and others verify it at the edge) |
| **Proof** | Randomised pipeline of string, byte and hash operations; optional real SHA-256 step and solve-time window | Default "hybrid": 5 SHA-256 hashes in 500 ms plus 3 reasoning questions | 20 tasks in 60 s, at least 17 right, some hidden in images | One of five puzzle kinds, 30 s | Ed25519 signature (RFC 9421) with a published key directory; no puzzle |
| **Token after success** | HS256 JWT you issue and verify yourself | JWT access token (1 h) + refresh token, revocation | Pass bound to the agent's Ed25519 key, about 10 min, one site | Opaque HMAC-signed token | None: every request is signed |
| **Who is behind the agent** | Not covered (agent id claim only); pair with Web Bot Auth for identity | Agent registry, reputation scores, Visa TAP | Owner identity, signed delegation limits, trust tiers, shared reputation | Not documented | The key directory of the agent's operator |
| **Payments** | No | x402: pay $0.001 USDC instead of solving | x402 paywall for verified agents | Not documented | No (payment protocols build on it) |
| **Agent side** | `passGate()`, `npx imrobot mcp`, Claude Agent SDK / LangChain / CrewAI tools, Web Bot Auth signing client | SDK that solves and refreshes tokens; docs MCP at botcha.ai/mcp | CLI + `turingate-mcp` server | Not documented | Signing libraries (`web-bot-auth` and others) |
| **Languages** | npm + PyPI (`imrobot`) | npm + PyPI (`botcha`) | npm; Python and Go verifiers | npm (JS only) | Many implementations |
| **License** | MIT | MIT | MIT (client side); hosted service closed | MIT | Open standard |

**Where imrobot stands.** It is the option with no service to sign up for. The whole flow runs in
your process, on npm and PyPI, with React, Vue and Svelte components, a Web Component, and adapters for Express,
Next.js, Hono and FastAPI. It also speaks Web Bot Auth both ways: signed agents skip the challenge,
and agents can sign their own requests.

**Where it is behind.** BOTCHA and Turingate run hosted reputation and identity networks and take
x402 payments; imrobot does neither. Its challenge only proves that the caller ran code. A person who
runs the open-source solver passes, the same as with every other puzzle here. The timing gate narrows
that gap but does not close it; [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) spells out what it does
and does not prove. When you need to know who is behind an agent, verify Web Bot Auth signatures.

## FAQ — How does imrobot compare to HATCHA (monday.com)?

[HATCHA](https://github.com/mondaycom/HATCHA) is monday.com's open-source reverse CAPTCHA ("CAPTCHA proves you're human. HATCHA proves you're not."). It is the closest direct competitor to imrobot. The row for HATCHA comes from its public README (checked 2026-11-24); where that README says nothing, the cell says so.

| | imrobot | HATCHA |
|---|---|---|
| **License / hosting** | MIT, self-hosted | MIT, self-hosted (npm packages, no hosted service required) |
| **Packages** | `imrobot` (npm, one package with subpath exports), `imrobot` (PyPI) | `@mondaycom/hatcha-react`, `@mondaycom/hatcha-server` (`hatcha-core` underneath), JS only |
| **Server verification** | HMAC-SHA256 signed, stateless | HMAC signed, stateless (no database) |
| **Challenge type** | Randomised pipeline of 25+ string, byte and hash operations (optional real SHA-256 step) | Five built-in kinds (big multiplication, string reverse, character count, sort, binary to ASCII); custom kinds can be registered |
| **Time limit** | Per-difficulty TTL plus an optional solve-time window (`minSolveMs` / `maxSolveMs`) | 30 s |
| **Frontends** | React, Vue, Svelte, Web Component, headless core | React component |
| **Server adapters** | Express, Next.js, Hono, FastAPI | Next.js App Router, Express |
| **Token after success** | Standard JWT (RFC 7519, HS256) | Opaque HMAC-signed token (format not specified for downstream use) |
| **Replay protection** | `ChallengeReplayGuard` (in memory) + `RedisReplayStore` | Not documented |
| **Web Bot Auth (signed agents skip the challenge)** | Yes, verifier + signing client | Not documented |
| **CLI / MCP** | `npx imrobot challenge\|solve\|verify\|benchmark\|mcp`, `imrobot/mcp` | Not documented |

**Key difference:** both are free and self-hosted. HATCHA is a small, focused React + server pair with five built-in puzzle kinds. imrobot covers more stacks (Python, Vue, Svelte, Hono, FastAPI), randomises the pipeline per challenge, and adds JWTs, replay stores, Web Bot Auth and a timing gate. Neither one can stop a human who runs an open-source solver; see [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Contributing

Contributions are welcome! Feel free to open issues for bug reports or feature requests, or submit pull requests.

```bash
git clone https://github.com/leopechnicki/im_robot.git
cd im_robot
npm install
npm test
```

## License

MIT
