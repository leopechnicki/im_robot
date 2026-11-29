# PLAN -- demo refresh + image pool + image captcha (crew_dev_imrobot_demo_refresh_20261127)

Leo TG 19903 (2026-11-26): "update imrobot demo page. Maybe we can improve our image generation and
image captcha". Inputs: [AUDIT.md](AUDIT.md) (findings O*, B*, L*), Nova's ranking (below),
Iris's design [DESIGN.md](DESIGN.md). Launch traffic arrives Thu 2026-12-03.

## Nova's ranking (product, 2026-11-29)

MUST: (1) stale facts + Copy prompt, op count derived from source with a test (A4); (2) real image
challenge = pool + pipeline core (pipeline option, issued instances, toPublicChallenge, maxAttempts,
solveImageChallenge, static validation + CHANGELOG "Changed" line, crypto ids); cut line: if the pool is
not blind-verified and tests are not green, the image card is removed and the fake canvas still goes;
(3) "For agents" section, snippets from `examples/`, 0.9.1 exports only, anything newer labelled
**unreleased** (A3); (4) hero assets out, absolute 1200x630 og:image (A1), first load < 400 kB.
SHOULD: human-vs-agent hero (light: timer, agent ms, in-memory/local score), Python tabs, single
theme/menu binding + token pretty-print, axe serious/moderate fixes, live smoke check after deploy.
COULD: fonts, `retries`/`validate`, llms.txt. WON'T: live scoreboard (no backend), /.well-known on the demo.

How the plan answers Nova's added MUSTs:
- A2 (no vision model in the browser): the image card's agent never reads the ground truth. Its vision
  step is the **recorded blind answer of a real model** (Claude, model id + measured seconds per image,
  from the pool verification run), labelled "recorded"; the visitor can also type what they see and let
  the agent run only the pipeline. The pipeline step runs live (`solveImageChallenge`, measured ms).
- Criterion 15: image-mode default TTL is set to >= 2x the measured real-model time (recorded in
  IMAGE_POOL.md); the text challenge TTLs are unchanged.
- Criterion 16 (no plaintext ground truth in the payload) -- **partially declined, with reason**: the
  demo is a static site that verifies in the browser, so the answer key must be in the client somewhere;
  hiding it would be security theatre. What we do: no answer in the DOM, in "What the agent sees" or in
  `getPublicChallenge()`; the card says the demo verifies in your browser and that production keeps the
  pool and `verifyAnswer` on the server. Counts are 2-5, so a hash would not hide them anyway.
- A5: manifest committed with prompt, seed, model, both blind reads; prompts contain no people, brands
  or trademarks.

## Iris's design (DESIGN.md) and how it is reconciled

Design accepted as the build spec, with these decisions where it meets Nova or the code:
- Image pipeline: in pipeline mode the library appends a final `substring(0, 8)` so the answer is 8 chars
  (Iris's "slice(0,8)" chip; 32 bits, still unguessable). The public JSON has no `sig` field (the pool is
  not HMAC-signed; DESIGN.md's example field is dropped).
- Image TTL: the demo passes its own `ttlMs` only if the library default (set from the measured model run,
  criterion 15) is unsuitable for the human duel; the number shown is whatever the challenge carries.
- Demo agent vision step: the recorded blind answer of a real model (A2), not the label; copy adjusted.
- Widget a11y fixes (DESIGN 7.1, `src/styles.ts`): light muted text and dark button contrast to AA plus
  `--imrobot-*` CSS custom properties with today's values as fallbacks -- additive, in unit `demo`.
- Facts strip: no invented numbers; the timing-gate cell states the option, not a default (off by default).
- Fonts: Space Grotesk + JetBrains Mono (OFL) self-hosted through `@fontsource-variable/*` demo devDependencies.
- FAQ "What does the demo store?" stays true: no analytics, localStorage only.

## Goal

1. The demo shows what 0.9.x really is -- both sides (protect a site / build an agent, JS and Python) --
   with no fake parts, correct facts, a first load under 400 kB, axe-clean, and passes `ux_gate.py`
   (desktop + mobile, dark + light).
2. The image challenge becomes real and on-product: a FLUX-generated, blind-verified image pool, and a
   "vision + pipeline" mode in `ImageChallengePool` that a multimodal agent with tools solves in ms and
   a human cannot finish inside the TTL.
3. No breaking change (every library change is additive or a bug fix); no publish. Report "ready for
   0.10.0" (new opt-in features => minor).

## Approach

### A. Image pool (unit `image-pool`)

- 32 candidate prompts (10 object counts 2-5, 12 one-word signs, 10 odd-one-out rows), 3 seeds each,
  generated through `_shared/image_gen.py` with `provider="local", fallback=False` (FLUX.1-schnell,
  Apache-2.0, our own generations; no paid or banned provider; Leo gets the sampler's Telegram sample).
- **Blind verification:** two independent labelers (separate agents) see only the image and the
  question, never the prompt or the answer. An image is kept only if BOTH blind answers equal the ground
  truth (after the library's normalisation) and it has no visible defect (melted objects, stray text,
  extra objects). At most one image per candidate (best seed). Everything else is dropped, with reason.
- Kept images: 512x512 WebP (target <= 45 kB each), `demo/public/pool/<id>.webp`; manifest
  `demo/src/image-pool.json` (id, type, question, answer, acceptableAnswers, file, sha256, prompt,
  seed, model, licence). Record: `docs/demo-refresh/IMAGE_POOL.md` (counts generated/kept/dropped,
  per-image blind labels, drop reasons, tool versions).

### B. Image captcha library (unit `image-captcha`, `src/core/image-challenge.ts`)

All additive; existing behaviour unchanged unless the new options are set.

| Change | Fixes |
|---|---|
| `pipeline?: boolean \| { difficulty?, sha256? }` on `ImageChallengePoolConfig` (default off). When on, `getChallenge()` returns an **issued** instance: fresh crypto id, fresh `seed`, a pipeline built from the seed only (no op parameter derived from the answer), `issuedAt`, `expiresAt`. Answer = `executePipeline(seed + ':' + normalise(visualAnswer), pipeline)`. `sha256` defaults to true in this mode. | L5, product direction |
| `ttlMs` (default by difficulty 30/20/15 s, like text challenges) and `maxAttempts` (default 3) for issued instances; a solved instance is consumed (one-shot); expired/consumed entries are pruned; the issued map is capped. | L2 |
| `toPublicChallenge(c)` (exported) and `pool.getPublicChallenge()`: id, type, imageUrl, question, difficulty, dimensions, and in pipeline mode seed/pipeline/expiresAt/inputFormat -- never answer, acceptableAnswers or generationPrompt. | L1 |
| `solveImageChallenge(challenge, visualAnswer)` (exported): the agent-side helper -- normalise, prefix seed, run the pipeline. | agent DX |
| Static entries validated at `initialize()`: non-empty `imageUrl`, a known `type`, a non-empty answer -- otherwise a clear `Error` naming the index. (An empty answer made `verifyAnswer(id, '')` return true.) | L3 (bug fix) |
| Ids from `crypto.getRandomValues`; challenge pick uses the module's crypto `randomInt` instead of `Math.random`. | L3 |
| Generated providers: `retries` (default 2) per image and an optional `validate(challenge)` hook (sync or async; false/throw => regenerate, then drop); `pool.stats` = { generated, rejected, failed }. | L4 |
| Normalisation shared by verify and solve: trim, lower-case, collapse inner whitespace. Pipeline answers compared with `constantTimeEqual` after trim (case-sensitive, pipelines produce hex/base64). | consistency |

Python: the PyPI package has no image challenge (L6) -- no parity work. Agents in Python can already run
`execute_pipeline` from `imrobot.core`; the docs say how.

Tests: new cases in `test/image-challenge.test.ts` for every row above (issued ids unique, no answer in
public projection, TTL expiry with fake timers, attempt cap, one-shot, pipeline answer = solver output,
seed-only op params, static validation errors, retries/validate/stats, normalisation). Coverage of
`image-challenge.ts` must not drop (vitest coverage before/after recorded in the report).

### C. Demo refresh (unit `demo`)

Built from DESIGN.md. Content scope from Nova's MUST list:
- "Human vs agent" hero demo around the real widget (countdown, try / let the agent solve, ms result,
  local score).
- Real image challenge in vision + pipeline mode using the shipped pool through the library itself
  (`ImageChallengePool` static provider + `pipeline`), "What the agent sees" = `getPublicChallenge()`.
  Honest copy: the demo agent reads the pool's verified label in place of a vision model.
- "For agents" section: passGate, `npx imrobot mcp`, Claude Agent SDK / LangChain / CrewAI tools, Web Bot
  Auth signing; Python tabs; code tabs regrouped (Protect your site / Build an agent, JS / Python).
- Facts corrected (30 ops, HS256 JWT, timing gate, sha256, OpenAI/Stability claim); docs.html fixes for
  O4/O5/O6 and an image-challenge section for the new options; agent "Copy prompt" updated.
- Hero video/GIF/PNG removed (CSS background, small WebP og-image); fonts trimmed; one theme script; SVG
  icons; heading order; contrast.
- `ux_gate.py` (pages: home dark/light, image challenge solved, agent section, docs) must PASS before Axon.

### D. Ship (unit `ship-demo`) and report

PR `crew/demo-refresh` -> main on GitHub; Axon approve + CI green -> Crew merges; Vercel deploys from
main; verify https://imrobot.vercel.app serves the new build (asset hash + a marker string + the pool
images return 200). Report = one Telegram `kind:result` to Leo.

## Files touched

- `src/core/image-challenge.ts`, `src/core/index.ts` (new exports), `src/core/challenge.ts` (export the
  internal pipeline builder / random helpers to the module, not the package), `test/image-challenge.test.ts`
- `demo/index.html`, `demo/src/main.ts` (+ small `demo/src/*.ts` modules), `demo/src/image-pool.json`,
  `demo/public/pool/*.webp`, `demo/public/assets/*` (heavy hero assets removed, og-image added),
  `demo/docs.html`, `demo/vite.config.ts` (only if needed)
- `README.md` (image-challenge section), `CHANGELOG.md` (Unreleased), `docs/demo-refresh/*`
- Not touched: server SDK, Python package, any publish workflow.

## Verify

- `npm test` (vitest, all suites) green; `npm run typecheck` / `lint` / `build` green; coverage of
  image-challenge.ts >= before; `test/package-exports.test.ts` still passes (exports only added).
- Pool: IMAGE_POOL.md shows two blind labels per kept image, all equal to ground truth; every manifest
  file exists, matches its sha256, <= 45 kB.
- Demo: `npm run build` in demo/; `ux_gate.py` PASS (axe 0 violations, Lighthouse a11y >= 95, rubric >= 8,
  no horizontal scroll) at 1440 and 390, dark and light; first-load transfer < 400 kB measured in Chrome;
  zero console errors; image demo solved by the agent button and failed by a timeout in a scripted run.
- Live: after merge, the Vercel URL serves the new asset hash; pool images 200.

## Rollback

- Library: revert the merge commit (all changes are additive; nothing published, so no consumer has it).
- Demo: Vercel "promote" the previous production deployment (instant), or revert the merge commit on
  main and let Vercel redeploy.
- Pool: assets live only in demo/public; reverting the merge removes them.
