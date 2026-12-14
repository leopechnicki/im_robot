# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0] - 2026-12-15

**Image receipts, a duel a person can win, and a release gate.** The demo's image challenges now need a sealed
receipt for every image before an answer is checked, the widgets can show the full seed (`fullSeed`), and nothing
is published to npm or PyPI unless every implementation and the red-team gate passed on that exact commit.
Nothing was removed, and the API is unchanged for ioredis users. One exported interface changed: a hand-written
`RedisLike` client needs `scan` instead of `keys` and a `del` that takes several keys (ioredis already has both);
see "Changed". The package still has no runtime dependencies.

### Security

- **Demo: no answer is checked unless every image was fetched.** Each image response of `/api/vision` now
  carries a sealed receipt (`x-imrobot-receipt`), and `op=verify` takes `{ token, answer, receipts }`. Without one
  receipt per image of the challenge the answer is refused with `reason: "unseen"` and the challenge is spent.
  Fixed: the challenge JSON names each question and the demo pool is public, so a script could answer some
  challenges from the question text alone (388 of 10,000 challenges, 3.9%, measured before the fix) without
  loading a single image.

### Added

- **`fullSeed` widget option** (web component: `full-seed` attribute; React, Vue and Svelte: `fullSeed` prop).
  It shows the whole seed, nonce included, so a person can solve the challenge from the screen. Off by default:
  the nonce stays off screen as before (anti-OCR, see "Screenshot protection" in the README).
- **Red-team gate in CI** (`.github/workflows/redteam.yml`, job "Red team gate"): runs on every pull request and
  push to main, and the npm publish, PyPI publish and Auto Release workflows `need` it before they ship. It checks
  that no pool question, id, file name or answer key is in the built demo, the npm package (including source maps),
  the HTML pages or the test fixtures, and that no image file is named after an answer; plays 10,000 challenges per
  attack (always "1", the best constant, uniform random) against the duel verifier and the demo server with a 2%
  ceiling each; replays and expires tokens; and answers without fetching the images.
- **Release gate: nothing is published unless every implementation passed on that exact commit.**
  - `.github/workflows/release-gate.yml` runs on every pull request, on main, and before each release. It runs:
    - the CI and Python SDK suites;
    - the packed npm package on Node 20/22/24;
    - the built wheel and sdist on Python 3.9–3.13 (plus macOS and Windows), each extra on its own;
    - the rule-11 scan.
    Its last job, "Release gate", is green only when every other job succeeded.
  - npm (`publish.yml`), PyPI (`publish-python.yml`) and Auto Release (tags and the GitHub release) each run the gate first and `need` it.
  - They then publish the commit the gate tested, by sha. If the tag was moved in the meantime, they refuse.
  - A `py-v*` tag on a failing commit stops at the gate and uploads nothing.
  - `publish.yml` has a `dry-run` input: it runs the gate and every publish step, but uploads nothing.
  - `test/release-gate-wiring.test.ts` fails the build when any job that publishes, tags or holds publishing
    credentials could run without the gate.
- **Release-gate test matrix** (CI only, nothing shipped changes):
  - `scripts/consumer-smoke.mjs` installs the packed tarball in a clean project and checks:
    - every exports entry through ESM and CJS;
    - types under node10 / node16 / bundler;
    - React / Vue / Svelte SSR from the package, and the web component under jsdom;
    - real Hono and Next apps;
    - the `imrobot` CLI, including `imrobot mcp` over stdio;
    - the examples (typechecked, and `pass-gate.ts` run against `demo-site.ts`).
  - `python/scripts/wheel_smoke.py` installs the built wheel and sdist into a fresh venv for each extra and exercises it.
  - `scripts/banned_provider_check.py` scans the source, the npm pack, the wheel and the sdist.
  - `test/api-vision-entry.test.ts` runs the deployed Vercel function `api/vision.js`.

### Changed

- **Demo image challenges last 20 s instead of 60 s** (Lex's review, finding #5: with 60 s, a person with a ready
  CyberChef recipe might finish). Measured on the live demo, whole loop (issue, 3 images, vision look, compute,
  verify): claude-sonnet-5-5 p95 8.9 s, claude-opus-5-5 slowest 12.1 s. A person with a ready recipe needs about 24 s
  at best (an estimate from counting the steps, not a timed person). The window is configurable (`ttlMs`, or `IMROBOT_DEMO_VISION_TTL_MS` on the demo's function); numbers in
  `docs/demo-refresh/IMAGE_POOL.md` section 6. The library's pipeline-mode default stays 60 s, and the README now
  says how to choose `ttlMs`. The text duel keeps 20 s (re-checked the same way).
- **`RedisReplayStore.resetAsync()` no longer blocks Redis.** It used one `KEYS <prefix>*` call, which walks the
  whole keyspace in a single blocking command. It now walks it with a cursor (`SCAN ... MATCH <prefix>* COUNT 100`)
  and deletes each page with one `DEL`. Glob characters in `keyPrefix` are escaped, so a prefix such as `app[1]:`
  only resets its own keys. If you pass your own client instead of ioredis, `RedisLike` now needs
  `scan(cursor, 'MATCH', pattern, 'COUNT', count)` instead of `keys(pattern)`, and its `del` must accept several
  keys in one call. ioredis already has both.

### Fixed

- **Pipeline text is readable for every character.** `formatOperation` / `formatPipeline` / `formatPipelineNL`
  (and Python `format_operation`) print string arguments (`replace`, `pad_start`, `count_chars`) as JSON string
  literals with everything outside printable ASCII escaped as `\uXXXX`. After `xor_encode`, a `replace` search can
  be a control character, which used to print as nothing, so the step could not be run from the screen.
  Printable ASCII prints as before (`"` and `\` now get a backslash).
- **Demo duel: the human side can win** (Lex's review, finding #2). The screen showed only the 16-character visible
  seed, while the answer needs the nonce too. The duel widget now uses `full-seed`, so a human sees exactly what the
  agent reads, and a correct human answer counts as a point for the humans. Before, it counted for the agents.
- **Demo image pool accepts "lightbulb"** as well as "light bulb". Two live agent runs read it as one word and failed.
- **CommonJS TypeScript consumers under `moduleResolution: node16` / `nodenext`.** Each typed `exports` entry now has
  nested `import` / `require` conditions with their own types (`.d.ts` for ESM, `.d.cts` for CJS). Before this,
  `import x = require('imrobot/server')` in a `.cts` file failed with TS1471, because a single top-level `types` in
  a `"type": "module"` package made the CJS types look like ESM. Runtime files are unchanged.
- **`RateLimiter` frees a slot at exactly `resetAt`.** A request made at `T0` now ages out at `T0 + windowMs`,
  the time `getStatus().resetAt` reports and the middlewares send as `Retry-After` / `X-RateLimit-Reset`.
  Before, it was still counted at that instant, so a client that retried exactly on time got one more 429.
  The window end is now exclusive, like the Python SDK's (fixed-window) limiter.

## [1.1.0] - 2026-11-30

**Hardening after an outside review.** Lex (a review bot) found that a blind guess passed too often: a duel
answer was "1" in 12% of medium challenges, a wrong answer could be retried on the same challenge until it
expired, and the demo's image answers could be read out of its bundle. 1.1.0 closes those holes.

Why a minor and not a major: the public API is unchanged and nothing was removed. What changes is the default
security behaviour of the server side (one attempt per challenge, rate limits on the built-in endpoints). Each
new default has a documented opt-out that restores 1.0 behaviour exactly (`singleUse: false`, `rateLimit: false`).
A client that retried a wrong answer on the same challenge, or sent more than 30 requests a minute from one IP to
the built-in endpoints, sees a different result. Read "Changed" before upgrading.

### Changed

- **Duel answers no longer collapse to a small number.** Generated pipelines never use the counting ops
  (`length`, `vowel_count`, `char_code_sum`, `count_chars`), an op that would leave fewer than 6 characters is
  replaced by `reverse`, and every pipeline ends in a high-entropy step (`fnv1a_hash` is appended unless it already
  ends in `fnv1a_hash`, `hash_chain` or `sha256`). Over 10,000 challenges per mode, no answer is a 1- or 2-digit
  number and "always answer 1" never passes (it passed 10-12% of easy and medium challenges in 1.0.0). Pipelines are
  one op longer. The removed ops still execute, so older challenges and custom pipelines keep working. Mirrored in Python.
- **One attempt per challenge** (`singleUse`, default `true`; Python `single_use=True`). The verifier spends a
  challenge on its first answer, right or wrong; a second try returns `reason: 'replay'`. Only after the HMAC,
  expiry and timing checks pass, so forged or too-fast requests spend nothing. Spent ids live in the process until
  the challenge expires, or in your `replayGuard` when one is set: the guard's `markUsed` is then called on wrong
  answers too (1.0 called it only on right ones), which matters if your guard has side effects.
  `singleUse: false` restores 1.0.
- **Rate limit on by default** for the endpoints imrobot serves: `createAgentRouter`, the Next.js middleware's
  challenge/verify routes, and the Python `create_imrobot_router` (`DEFAULT_RATE_LIMIT`: 30 requests per 60 s per
  IP; over it, 429 with `Retry-After`). `rateLimit: false` / `rate_limit=False` turns it off. `requireAgent` is
  unchanged (limits only when configured). An explicit `rateLimit` on the Next.js middleware still covers every request.
- **Widgets** (React, Vue, Svelte, web component) fetch a new challenge after a wrong answer.
- `ImageChallengePool`: wider prompt templates (12 objects, 11 colours, 12 scenes, 16 words; counts easy 1-4,
  medium 2-9, hard 3-12), and a generated pool uses all six challenge types by default (was count, spatial and colour).
- Client IP for rate limiting falls back to `req.socket.remoteAddress` when `req.ip` is unset (plain Node `http`).

### Added

- `ImageChallengePool` **multi-image mode**: `pipeline: { imagesPerChallenge: 2-5 }`. The public challenge lists
  every image in `images`; the answer is the pipeline run on all answers joined with `|`; one wrong image fails it.
  `solveImageChallenge` / `computeImageAnswer` accept an array, `joinVisualAnswers` and `IMAGE_MULTI_INPUT_FORMAT`
  are exported. A pool whose accepted answers would allow more than `MAX_ANSWER_COMBINATIONS` (4096)
  combinations per challenge is refused at `initialize()`. On the demo pool the best blind guess drops from 20.9% (one image) to 0.5% (three images).
  Cross-language vectors gain `multiVectors`.
- `DEFAULT_RATE_LIMIT` export (`imrobot/server`, Python `imrobot.fastapi`); `rate_limit` and `single_use` options on
  the FastAPI router.
- Demo: the vision card asks three images per challenge; its server issues sealed one-time image links, spends each
  challenge before comparing, and throttles per IP. The built site carries no pool data (a CI test greps the build).

### Deprecated

- `sha256_hash` is an alias of `fnv1a_cascade` (a 64-hex cascaded FNV-1a, never SHA-256) and is **removed in
  imrobot 2.0**. Use `fnv1a_cascade` for the same output, or `sha256` for a real SHA-256 step. It is kept in 1.x so
  older challenges still verify; nothing in imrobot calls it SHA-256.

### Notes

- The npm and PyPI packages ship **no image pool**. The demo's pool lives in the repository
  (`demo/server/pool/`), is public because the demo is open source, and is not meant to be reused: a public pool
  can be matched picture-to-answer without looking. Bring your own private pool.

## [1.0.0] - 2026-11-30

**Image Challenges: vision + pipeline mode.** 1.0.0 marks the public API as stable: from here on, breaking
changes only come in a major release. It is 0.9.1 plus the work below. Every new feature is opt-in
(`pipeline` defaults to off), so code written against 0.9.1 keeps working, except for the one edge case under
"Breaking".

The image challenge pool (`ImageChallengePool`, `toPublicChallenge`, `solveImageChallenge`) is in the TypeScript
package only. The Python SDK has no image pool: Python agents solve pipeline challenges with
`imrobot.execute_pipeline(seed + ":" + normalised_answer, pipeline)`, and shared test vectors keep both languages in
step. The Python package gets the version bump only.

### Breaking

- `ImageChallengePool.initialize()` now throws on an invalid `static` entry that 0.9.1 accepted silently (an empty,
  whitespace-only or non-string `imageUrl`, `question`, answer or `acceptableAnswers` entry, a non-array `acceptableAnswers`, or an unknown `type`).
  Only invalid configs are affected: in 0.9.1 such an entry made `verifyAnswer(id, '')` return true (see "Fixed").

### Added

- `ImageChallengePool` **vision + pipeline mode** (`pipeline: true | { difficulty }`, default off). `getChallenge()` issues
  a fresh instance: crypto id and seed, a pipeline of injective operations (`reverse`, `caesar`, `rot13`, `atbash`,
  `base64_encode`, `hex_encode`, `xor_encode`, `byte_xor`) ending in `sha256 → substring(0, 8)`, plus `issuedAt`,
  `expiresAt` and `inputFormat`. The answer is `pipeline(seed + ':' + visualAnswer)`, so solving it needs vision and
  tools. Instances are one-shot and expire (`ttlMs`, default 60 s). `maxAttempts` defaults to 1; it, `ttlMs` and
  `maxIssued` exist only in this mode and throw without it (a cap per shared pool entry would let anyone retire the
  pool). The live-instance
  cap `maxIssued` defaults to 10 000. Expected answers are compared in constant time. On an issued instance, `answer`
  holds the 8-char output and `visualAnswer` holds the visual truth.
- `toPublicChallenge(challenge)` and `pool.getPublicChallenge()`: the client-safe projection, without the answer,
  acceptable answers, visual answer, generation prompt or metadata.
- `solveImageChallenge(challenge, visualAnswer)`: the agent-side helper.
- Generated providers: `retries` (default 0), a `validate(challenge)` hook, and `pool.stats`
  (`{ generated, rejected, failed }`). `pool.issuedCount`.
- Static entries may carry `dimensions`.
- Types: `PublicImageChallenge`, `ImagePipelineOptions`, `ImageChallengePoolStats`.

### Changed

- Widget default colours for WCAG AA contrast: light `textMuted` `#888` → `#5B6275`, dark button `#3b82f6` → `#2563eb`; colours are also exposed as `--imrobot-*` CSS custom properties in the widget styles (listed in the README, "Theming"); dark button hover `#2563eb` → `#1d4ed8` so hover stays visible.
- Widget: a disabled Verify button is drawn as a muted outlined button (surface background, muted text) instead of the accent at 50% opacity, which left white text on a pale accent in the light theme.
- Widget: the answer row wraps on a narrow host: the input keeps at least 200 px and Verify drops below it at full width, instead of overflowing the widget border.
- Widget footer text 11 px → 12 px (standard size; compact keeps its own smaller size).
- Widget (standard size): on screens up to 480 px wide or with a coarse pointer, the answer input, Verify and "try again" are at least 44 px tall.
- Image challenge ids, static entries included, come from `crypto.getRandomValues` (`img_` + 24 hex chars; 0.9.1
  used `img_<timestamp>_<n>`). Ids are opaque: don't store or parse them. The challenge pick and Picsum's
  random seed use crypto randomness instead of `Math.random`.
- Default-mode answer matching also collapses inner whitespace (`"red  apple"` matches `"red apple"`).

### Fixed

- An empty answer in a `static` image made `verifyAnswer(id, '')` return true. `initialize()` now validates every static
  entry and throws `ImageChallengePool: static image <i>: <reason>` for an empty `imageUrl`, `question`, answer or
  `acceptableAnswers` entry, a non-array `acceptableAnswers`, or an unknown `type`. An empty submission never verifies.

## [0.9.1] - 2026-11-24

0.9.0 was tagged and has a GitHub release, but never reached npm or PyPI: its publish ran before
the registries' trusted publishers were set up (npm fell back to a token that needed a one-time
password, PyPI had no publisher). 0.9.1 is the first 0.9.x on both registries and contains everything
listed under 0.9.0 below.

New in 0.9.1, found by a consumer smoke test of the published 0.8.0 (npm and PyPI) in throwaway projects.

### Fixed

- Proof tokens are now real RFC 7515 / RFC 7519 HS256 JWTs: the signature segment is base64url of the
  32 raw HMAC bytes (43 chars). 0.8.0 encoded the hex string (86 chars), so `jose`, `jsonwebtoken` and
  `PyJWT` rejected the tokens the docs said they accept. Both SDKs still verify the old form.
  **Mixed deployments:** a verifier on 0.9.0 or earlier (JS or Python) rejects tokens issued by this version, so upgrade
  every verifier before (or together with) the issuers.
- `createVerifier({ analytics })` records generated / verified / failed outcomes. 0.8.0 ignored the option
  (every `ChallengeOTelExporter` counter stayed at 0) and the README snippet did not type-check.
- Svelte widget: mounting under Svelte 5 no longer fails with `effect_update_depth_exceeded`. The peer
  range is now `svelte >=5.0.0` (the component uses runes; Svelte 3/4 never worked).
- React widget: the README agent flow (`input.value = answer` plus an `input` event) now enables Verify;
  React's `onChange` value tracker swallowed it.
- `typesVersions` for every typed subpath, so `moduleResolution: "node"` (the tsconfig Next.js 15
  generates) resolves `imrobot/server`, `imrobot/next`, `imrobot/hono` ... types.

### Documentation

- Combined `router.handler`: unmatched methods call `next()` when one is passed (Express: 404 from the
  app), 405 only without `next`.
- MCP: the `solve-challenge` token is a client-side receipt, not an `X-Agent-Proof` value; the flow to
  get a proof token from the server is spelled out.
- Web Component: the widget lives in an open shadow root; agents reach it via `widget.shadowRoot`.
- Hono: the snippet declares `Variables` so `c.get("agentProof")` type-checks.
- Operations table: `fnv1a_hash("test")` is `"afd071e5"` (was `"bc2c0be9"`).
- Python README: the verifier and issuer methods are coroutines returning dicts.
- This changelog: 0.8.0 did reach npm and PyPI on 2026-11-24 (the 0.9.0 note below said it never did).

## [0.9.0] - 2026-11-24

0.8.0 was tagged and has a GitHub release; its first npm and PyPI uploads were refused for
credentials, and it was published to both registries later, on 2026-11-24. 0.9.0 contains
everything listed under 0.8.0 below.

### Added

- Web Bot Auth, first class (draft-ietf-webbotauth-httpsig-protocol-01):
  - `Signature-Agent` discovery (Dictionary form plus the legacy string form).
  - Key-directory fetch and cache: no redirects, 5 s timeout, 64 kB / 100-key caps, `Cache-Control` lifetime,
    a negative cache, no eviction on a failed refetch, and an SSRF guard for `allowAnySignatureAgent`.
  - `created`/`expires`/`keyid`/`tag`/`nonce` checks, a pluggable nonce store, test-key rejection,
    verified / invalid / unverified outcomes, and optional signed key directories.
  - Policy "valid signed agent => skip the challenge, otherwise challenge" in `requireAgent`, `requireAgentHono`,
    `createNextMiddleware` and FastAPI `require_agent(web_bot_auth=...)`. A refusal carries `Accept-Signature`.
  - SSRF guard: trailing dots, numeric or hex hosts (`127.1`, `0x7f000001`) and every non-global IP
    literal (including NAT64, 6to4, Teredo and site-local IPv6) are refused. Python reads the
    directory against an overall 5 s deadline, and one cancelled request no longer cancels other
    requests waiting on the same directory fetch.
  - Byte-exact test vectors from the draft (Appendix E.2.1, E.2.2, E.2.3) and from cloudflare/web-bot-auth.
- `imrobot/agent` (npm) and `imrobot.agent` (Python): a signing client with Ed25519 keygen, `signRequest` /
  `sign_request`, `createSignedFetch`, key-directory publishing and signed directory responses.
- Python `imrobot.web_bot_auth` verifier. New `wba` extra (`cryptography`).
- Agent frameworks: `passGate` (npm `imrobot/agent`) and `pass_gate` / `apass_gate` (Python
  `imrobot.gate`) pass a site's gate in one call: discovery or the default mount, solve, verify,
  proof token. Private hosts are refused unless `allowPrivateHosts`, only same-origin discovery
  endpoints, no redirects, 10 s timeout (headers and body), 256 kB response cap, stable `GateError`
  codes. The site's challenge is solved under `SOLVE_LIMITS` (Python `SOLVE_LIMITS`), so a hostile
  pipeline is refused instead of hanging the agent.
- Agent tools `imrobot_pass_gate` and `imrobot_solve_challenge`: `imrobotTools()` (framework-neutral,
  JSON Schema), `imrobot.langchain.get_langchain_tools()` and `imrobot.crewai.get_crewai_tools()`.
  New Python extras `langchain` and `crewai`.
- `npx imrobot mcp` runs the MCP server over stdio, with a new `pass-gate` tool
  (`--allow-private-hosts` for local sites).
- Examples: `examples/claude-agent-sdk.ts` (in-process tools and stdio MCP),
  `examples/pass-gate.ts`, `examples/demo-site.ts`, `python/examples/langchain_agent.py`,
  `python/examples/crewai_agent.py`.
- Timing gate: `minSolveMs` / `maxSolveMs` on `createVerifier` (Python `min_solve_ms` / `max_solve_ms`).
  The solve time is measured on the server clock from the signed issue time. New `VerifyResult`
  reasons `too_fast` and `too_slow`. Both are off by default.
- `sha256` operation: a real SHA-256 of the UTF-8 bytes (pure JS, FIPS 180-4; Python `hashlib`).
  `sha256: true` on the verifier puts exactly one in every pipeline. It is opt-in because solvers
  older than 0.9 cannot run it.
- `constantTimeEqual` (`imrobot/core`) and Python `constant_time_equal`.
- `docs/THREAT_MODEL.md`: what the checks prove, and what a human running the open-source solver can
  still do.

### Changed

- BREAKING (Web Bot Auth only): `WebBotAuthVerifier` now enforces draft -01.
  - `created`, `expires`, `tag` and a thumbprint `keyid` are required, and `@authority` must be covered.
  - A signature whose `keyid` is not in the directory is no longer checked against a lone key.
  - The constructor needs `directoryUrl`, `trustedSignatureAgents` or `allowAnySignatureAgent`.
    A pinned `directoryUrl` must be https (`allowInsecureDirectory` for local tests).
  - `directoryUrl` is optional now. A bare-origin agent URL tries
    `/.well-known/http-message-signatures-directory` first, then the literal URL on 404/410.
  - `maxAgeSeconds` (default 300 s) now caps every signature's age from `created`. It used to apply
    only to signatures without `expires`.
  - A `Signature-Agent` header that is present but not covered by the signature fails verification.
  - Duplicate component identifiers fail verification (RFC 9421 2.5).
  - `@authority` is compared with the default port removed (RFC 9421 2.2.3).
  - Directory keys must use the canonical base64url spelling.
  - At most 2 key directories are fetched per request.
  - Results carry an `outcome`.
- Behaviour change: `webBotAuth` on `requireAgent`, `requireAgentHono` and `createNextMiddleware` now
  lets a verified agent skip the challenge. `RequireAgentOptions` already had the option, but only
  `createAgentRouter` used it, so an existing config gains this bypass. The adapters warn when
  `authorities` is not set.
- New `WebBotAuthVerifier` options: `authorities` (rejects a signature made for another host:
  `wrong_authority`) and `requireComponents` (`missing_component`). Python: `authorities`,
  `require_components`, `allow_insecure_directory`.
- A throwing `accept` rule now challenges the request instead of rejecting the middleware promise.
- BREAKING (server SDK): the challenge HMAC uses message format `v2`, which also signs the issue time
  and the seed. Before, a client could back-date `timestamp`. Challenges issued by 0.8 or earlier fail
  with `invalid_hmac` after the upgrade, until their TTL runs out (seconds). Upgrade every verifier
  that shares a secret together (JS and Python services included): while 0.8 and 0.9 run side by
  side, a challenge issued by one and verified by the other fails. The JS and Python 0.9 verifiers
  are interoperable.
- Signed challenge fields must have their real types (integer `timestamp` / `expiresAt`, string
  `id` / `seed` / `verification` / `difficulty`), otherwise `invalid_hmac`. Python used to answer a
  string timestamp with a `TypeError` (HTTP 500 in an adapter).
- The verification hash and the answer are compared in constant time. Python compares UTF-8 bytes, so
  a non-ASCII signature is refused instead of raising `TypeError`.
- A malformed challenge object is refused with `invalid_hmac`.
- `ttl` (constructor and `generate()` override) must be a positive integer number of milliseconds.

### Fixed

- README: the HATCHA comparison said HATCHA is closed source, needs the monday.com CDN and uses image
  recognition. Its public README says MIT, self-hosted, text and math challenges. The table is
  rewritten from that README.

## [0.8.0] - 2026-11-24

### Removed

- BREAKING: removed the Pollinations image provider and `PollinationsProviderConfig` export. `ImageChallengePool` now throws at construction when `provider` is missing or its `type` is unsupported (including `'pollinations'`), instead of producing a silently empty pool. Use `picsum`, `static`, or `custom` (bring your own generator). (#136)

### Added

- Python SDK set up for PyPI (`pip install imrobot`); the upload did not go through, so the first PyPI release is 0.9.0. The JS and Python SDKs now release in lockstep under one version (`package.json`, `python/pyproject.toml` and `python/src/imrobot/_version.py`); a test fails on drift.
- `scripts/release-plan.mjs`: the release decision as a pure, unit-tested function (`test/release-plan.test.ts`), plus `notes`, `bump` and `verify` commands used by the workflows.
- npm and PyPI publish runs now poll the registry after publishing and fail unless the new version is actually served.
- npm publish refuses a tarball whose files mention the removed Pollinations provider.
- `RELEASING.md`: how a release happens, the one-time registry setup, and what a red Auto Release means.

### Fixed

- Auto Release (Friday) reported success every week from 2026-10-02 to 2026-11-20 and published nothing. The bump PR for 0.7.4 (#135) had been closed, so `package.json` stayed at 0.7.3; the workflow saw that tag v0.7.3 already existed, printed a warning, saw the stale bump branch, and exited 0. It now fails (job `guard`) while main has unreleased commits behind an already-released version, and recreates a stale bump branch and its PR instead of skipping.
- Every release published to npm twice: the release App's token starts `release: published` runs, so `publish.yml` ran from the release event and again through `workflow_call`, and the second run failed with E403 (v0.7.3, run 36708042343). `publish.yml` no longer listens to the release event.
- A tag that existed without its npm or PyPI publish was never healed; the planner now finishes it on the next run.
- Release notes come from this file's section for the version instead of a raw commit list (commit list is the fallback, with a warning).
- Python sdist now ships the `LICENSE` file it declared.

### Changed

- `vitest` and `@vitest/coverage-v8` bumped to ^4.1.12 (advisory fix), plus grouped dev-dependency bumps. (#137, #138)
- `publish.yml` upgrades npm to >= 11.5.1 so npm trusted publishing (OIDC) can replace the `NPM_TOKEN` secret once a trusted publisher is configured on npmjs.com.

## [0.7.3] - 2026-09-30

### Changed

- Dev-dependency bumps only (#132); version bump (#131). No source changes vs 0.7.2.

## [0.7.2] - 2026-07-17

Correction (2026-11-24): this entry used to say "republish of 0.7.1, no source changes". The v0.7.2 tag was cut from main on 2026-07-17 and the npm package contains everything below.

### Added

- Hono adapter (`imrobot/hono`) — `createHonoAgentRouter()` + `requireAgentHono()` for Bun, Cloudflare Workers, and Deno. Shares the same `ImRobotVerifier` and `ProofTokenIssuer` as the Express middleware, so JWTs verify identically across both runtimes. (#123)
- Python SDK source (`python/`) — companion package for LangChain / CrewAI / AutoGPT agents and FastAPI / Starlette servers. Byte-identical wire format with the JS SDK (interop tests pin FNV-1a, HMAC-SHA256, and base64url reference outputs). Python 3.9–3.13 supported. The PyPI publish workflow was added here, but the package first reached PyPI in 0.9.0. (#125)
- `imrobot test-agent <url>` CLI command — probes any URL for imrobot support by checking `.well-known/imrobot.json`, `data-imrobot-challenge` DOM attributes, and `<script>`/`<meta>` markers. Useful in CI scripts. Exit codes: `0` = accepts agents, `1` = no signals, `2` = network/usage error. (#122)
- Vitest coverage tooling and Codecov badges. (#121)
- Demo: build-time version injection replaces hard-coded version badges, with a regression suite. (#129, #130)

### Changed

- `formatOperation({ op: 'sha256_hash' })` documentation updated to make clear the operation uses cascaded FNV-1a, not RFC 6234 SHA-256. Wire format unchanged. (#124)
- Demo site: accessibility and responsive polish — improved ARIA labels, focus management, mobile navigation, and layout at small viewports. (#119)
- Version bump (`package.json` 0.7.1 → 0.7.2). (#118)

### Fixed

- Web component (`<imrobot-widget>`): the "✓ Verified" and "✗ Failed" status spans were rendering visibly stacked in the widget footer at initial idle state, before the user had attempted verification. The spans carried `hidden = true`, but the `.imrobot-status` class rule set `display: flex` with higher CSS specificity than the browser's UA `[hidden] { display: none }` — so the hide never took effect. Added an explicit `.imrobot-status[hidden] { display: none }` rule that re-asserts hiding for both status spans regardless of parent flex layout. Three new regression tests in `test/web-component.test.ts` lock in the fix (initial idle hides both, wrong answer shows only failed, correct answer shows only verified) by asserting `getComputedStyle(...).display` — not just the `hidden` attribute.

## [0.7.1] - 2026-07-03

### Fixed

- Auto Release (Friday) workflow now queries the npm registry via `npm view <pkg> versions --json` before invoking the reusable `publish.yml` and skips the publish job when the current `package.json` version is already on npm. This prevents the E403 "cannot publish over the previously published version" error observed on run 28647189182 (2026-07-03) after a manual publish had already shipped v0.7.0. `publish.yml` itself is untouched. (#117)

### Changed

- `vite` bumped from 8.0.8 → 8.0.16 in the root project and from 7.3.2 → 8.0.16 in `demo/`. `esbuild` removed as a direct `demo/` dependency (still pulled transitively through vite). (#107)

## [0.7.0] - 2026-07-03

### Added

- Documented 2026-11-24, shipped in this release but missing from the notes:
  - Web Bot Auth verifier (`WebBotAuthVerifier`, `verifyWebBotAuthSignature` in `imrobot/server`): RFC 9421 HTTP Message Signatures with Ed25519 keys from a key directory, usable as an Express middleware mode. (#87)
  - MCP server (`imrobot/mcp`): `generate-challenge`, `solve-challenge`, `verify-answer`, `create-token`, `get-discovery-document` tools. (#93)
  - `RedisReplayStore`: Redis-backed replay guard for multi-instance deployments. (#93)
  - `ChallengeOTelExporter`: OpenTelemetry metrics for challenge analytics. (#93)
- `./next` package subpath is now actually shipped: added to `exports`, wired into `tsup` entrypoints, and declared as an optional peer dependency. `import { createNextMiddleware, createNextApiHandler } from 'imrobot/next'` now resolves against the built `dist/next` bundle instead of falling through to the root export. (#110)
- Dist-level regression tests that import `imrobot/core` and `imrobot/next` from the compiled output to catch missing subpath exports before publish. (#111)
- Pollinations.ai and Picsum AI image providers are officially documented as shipped in the README and provider matrix. (#111)

### Changed

- `formatOperation({ op: 'sha256_hash' })` now returns `fnv1a_cascade() /* was: sha256_hash — deprecated alias */` instead of `sha256_hash()`, making the naming mistake visible at the display layer. The wire format (`op: 'sha256_hash'`) is unchanged for backwards compatibility.
- README: live playground link promoted above the fold — first thing users see after the badges.
- README: added HATCHA (Monday.com) comparison table covering framework support, token format, self-hosting, CLI, MCP integration, adaptive difficulty, and discovery endpoint.

### Deprecated

- `{ op: 'sha256_hash' }` — this operation has always been a cascaded FNV-1a hash, not RFC 6234 SHA-256. It emits a `console.warn` on first use and will be removed in a future major version. Use `{ op: 'fnv1a_cascade' }` (identical wire output) or `{ op: 'fnv1a_hash' }` for single-pass hashing in new code.

### Fixed

- `createAgentRouter()` now honors the `replayGuard` option — it wires the guard into the underlying `ImRobotVerifier` so `POST /verify` actually rejects duplicate challenge IDs with `reason: 'replay'` instead of silently accepting replays. (#109)
- Removed a duplicate `replayGuard` local identifier introduced during the wiring change that broke the server build under stricter TypeScript targets. (#112)

## [0.6.0] - 2026-04-17

### Added

- `ChallengeReplayGuard` class for in-memory challenge replay protection with automatic expiry cleanup
- `ChallengeAnalytics` class for server-side verification metrics tracking
- `replayGuard` option on `createVerifier()` to enable built-in replay detection
- `'replay'` as a new `VerifyResult.reason` when duplicate challenge IDs are rejected
- CI auto-release workflow (Friday schedule)
- Comprehensive replay guard test suite (14 tests)

### Changed

- `randomHex()` and `randomInt()` now throw when `crypto.getRandomValues` is unavailable instead of silently falling back to `Math.random()`
- HMAC signature in `ImRobotVerifier` now covers full pipeline to prevent pipeline-swap attacks
- `getClientIp()` extracts client IP from `X-Forwarded-For` and `X-Real-IP` proxy headers before falling back to `req.ip`
- Updated version badges to v0.6.0

### Fixed

- **HIGH**: Replay attack vulnerability — `ImRobotVerifier.verify()` now calls `replayGuard.markUsed()` to reject duplicate challenge submissions
- **HIGH**: `base64url()` in proof tokens now handles non-Latin1 Unicode correctly using `TextEncoder` + `btoa` (browser) or `Buffer` (Node)
- **MEDIUM**: `escapeHtml()` in web component now escapes single quotes (`'` → `&#39;`) to prevent XSS via attribute injection
- **MEDIUM**: Svelte component replaced self-referential `'imrobot/core'` and `'imrobot'` imports with relative paths
- **MEDIUM**: `ChallengeReplayGuard` and `ReplayGuardConfig` now properly exported from server index

### Security

- Full April 2026 security audit addressing HIGH and MEDIUM findings
- Enforced LF line endings via `.gitattributes`

## [0.5.0] - 2026-03-21

### Added

- Adaptive difficulty engine (`AdaptiveDifficulty`) that auto-adjusts challenge difficulty per agent based on behavioral patterns (failure rate, timing, rapid attempts)
- Risk scoring with 4 weighted factors and levels: low, medium, high, critical
- AI image challenge foundation (`ImageChallengePool`) with 4 provider types (OpenAI, Stability AI, custom, static) and 6 challenge types (object_count, spatial_reasoning, color_identification, scene_description, text_recognition, odd_one_out)
- Built-in prompt templates for all image challenge types with difficulty-scaled parameters
- 4 new pipeline operations: `vowel_count`, `consonant_extract`, `run_length_encode`, `atbash` (27 total)
- Compact widget mode via `size="compact"` prop (320px max-width, smaller typography)
- ARIA live regions and `role="alert"` for accessibility on status changes
- 94 new tests for adaptive difficulty, image challenges, and new operations (344 total)
- `.well-known/imrobot.json` discovery endpoint inspired by A2A Agent Card pattern
- `buildDiscoveryDocument()` for framework-agnostic discovery document generation
- `createDiscoveryHandler()` Express-compatible middleware for serving discovery documents
- `DiscoveryConfig` and `DiscoveryDocument` TypeScript types
- `.handler` property on `createAgentRouter()` for combined GET/POST routing (routes GET → challenge, POST → verify)
- 10 new tests for discovery module (222 total)
- Documentation: discovery endpoint section in README and docs page
- Natural-language challenge formatting (`formatOperationNL`, `formatPipelineNL`) with 3–4 randomised phrasings per operation — makes regex-based scraping of display text unreliable
- In-memory sliding window `RateLimiter` class with automatic expired-entry cleanup
- Rate limiting support for both `createAgentRouter` and `requireAgent` middleware via `rateLimit` config option
- Standard HTTP rate limit response headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After`
- `RateLimiter.getStatus(key)` for inspecting remaining requests and reset time
- `RateLimiter.reset(key?)` to clear individual or all rate limit entries
- `RateLimiter.destroy()` for graceful shutdown cleanup
- `onLimitReached` callback option for rate limiter events
- 39 new tests for rate limiter (234 total)

### Changed

- Updated docs page with discovery endpoint section
- Updated docs page with rate limiting section and `RateLimiter` API reference
- Updated demo page middleware example to include `rateLimit` config
- Bumped version to 0.5.0

## [0.4.0] - 2026-03-16

### Added

- 5 new crypto pipeline operations: `sha256_hash`, `byte_xor`, `hash_chain`, `nibble_swap`, `bit_rotate` (23 total)
- JWT-like Proof-of-Agent tokens with HMAC-SHA256 signing (`ProofTokenIssuer`, `createTokenIssuer`)
- Framework-agnostic `requireAgent()` middleware with per-IP rate limiting
- `createAgentRouter()` factory for mounting challenge/verify endpoints
- Invisible zero-UI verification (`invisibleVerify`) with retry and exponential backoff
- CLI tool: `npx imrobot challenge|solve|verify|benchmark|info`
- 39 new tests covering all v0.4 features (195 total)

### Changed

- HMAC signature now covers the full pipeline (prevents pipeline-swap attacks)
- Updated demo page with v0.4 feature tabs (Middleware, Invisible, CLI) and 8 feature cards
- Updated docs page with Middleware, Proof-of-Agent Tokens, Invisible Verify, and CLI sections
- Bumped version to 0.4.0

### Fixed

- Pipeline tampering detection: HMAC now signs `id + verification + expiresAt + difficulty + pipeline`

## [0.3.1] - 2026-03-13

### Added

- `format:check` step in CI pipeline to catch formatting drift before merge
- npm package metadata: `repository`, `homepage`, `bugs`, and `author` fields
- Animated cyberpunk hero section with AI-generated visuals for demo site

### Changed

- Auto-formatted 7 source files with Prettier to match project style
- Bumped svelte from 4.2.20 to 5.53.5
- Bumped happy-dom from 14.12.3 to 20.8.3
- Bumped esbuild and vite in demo site

## [0.3.0] - 2026-03-13

### Added

- HMAC-SHA256 server SDK (`imrobot/server`) for tamper-proof, stateless challenge verification
- 6 new challenge operations: caesar, xor_encode, count_chars, slice_alternate, fnv1a_hash, length
- Comprehensive test suite: 130 tests across 5 suites (core, operations, server, screenshot shield, web component)
- Developer tooling: eslint, prettier, vitest, editorconfig
- CI pipeline with Node 18, 20, 22 matrix
- GitHub issue templates and PR template
- Project docs: CONTRIBUTING.md, CODE_OF_CONDUCT.md, SECURITY.md, CHANGELOG.md

## [0.2.0] - 2026-03-12

### Fixed

- Harsh color transition between hero and body sections in dark mode

### Changed

- Improved README with npm badges, "Why" section, and demo link
- Streamlined README content for clarity

## [0.1.1] - 2026-03-06

### Added

- Screenshot protection with blur-by-default and JavaScript shield

### Fixed

- Auto-solve animation speed to avoid TTL expiry
- GitHub links pointing to correct repository

### Changed

- Synced README with code: fixed TTL defaults and added suspicious field docs

## [0.1.0] - 2026-02-26

### Added

- Core challenge generation, solving, and verification engine
- 12 string operations: reverse, base64_encode, to_upper, to_lower, rot13, hex_encode, sort_chars, char_code_sum, substring, repeat, replace, pad_start
- React component (`imrobot/react`)
- Vue 3 component (`imrobot/vue`)
- Svelte component (`imrobot/svelte`)
- Web Component (`imrobot/web-component`)
- Headless core API (`imrobot/core`)
- Anti-cheat protections: TTL expiry, hidden nonce, suspicious timing detection, anti-copy
- Light and dark theme support
- Interactive demo site deployed to Vercel
- Difficulty levels: easy, medium, hard
- Zero runtime dependencies
- Full TypeScript types with declaration maps

