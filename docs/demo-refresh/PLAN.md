# PLAN -- demo refresh + image pool + image captcha

> **Historical.** This is the plan for the demo refresh that shipped in 1.0.0. The 1.1.0 hardening changed
> parts of it (see Criterion 16 below). Where this file and the code or [IMAGE_POOL.md](IMAGE_POOL.md)
> disagree, the code and IMAGE_POOL.md are right.

Request (2026-11-26): "update imrobot demo page. Maybe we can improve our image generation and
image captcha". Inputs: [AUDIT.md](AUDIT.md) (findings O*, B*, L*), Nova's ranking (below),
Iris's design [DESIGN.md](DESIGN.md). Launch traffic arrives Thu 2026-12-03.

Revision 2 (2026-11-29) answers Axon's plan review (10 findings, `changes`). Each answer is tagged
**[Ax n]** where it lands.

## Nova's ranking (product, 2026-11-29)

MUST: (1) stale facts + Copy prompt, op count derived from source with a test (A4); (2) real image
challenge = pool + pipeline core (pipeline option, issued instances, toPublicChallenge, maxAttempts,
solveImageChallenge, static validation, crypto ids); cut line: if the pool is not blind-verified and
tests are not green, the image card is removed and the fake canvas still goes; (3) "For agents" section,
snippets from `examples/`, 0.9.1 exports only, anything newer labelled **unreleased** (A3); (4) hero
assets out, absolute 1200x630 og:image (A1), first load < 400 kB.
SHOULD: human-vs-agent hero (light: timer, agent ms, local score), Python tabs, single theme/menu binding
+ token pretty-print, axe serious/moderate fixes, live smoke check after deploy.
COULD: fonts, `validate` hook, llms.txt. WON'T: live scoreboard (no backend), /.well-known on the demo.

How the plan answers Nova's added MUSTs:
- A2 (no vision model in the browser): the demo agent never reads the ground truth. Its vision step is
  the **recorded blind answer of a real model** for that image (model id + measured seconds, from the
  pool verification run in IMAGE_POOL.md), shown as "recorded"; the pipeline step then runs live
  (`solveImageChallenge`, measured ms). The visitor can also type what they see and run only the pipeline.
- Criterion 15: one TTL rule for image pipeline mode (see B, "TTL") -- **[Ax 4]**.
- Criterion 16 (no plaintext ground truth in the payload) -- **superseded in 1.1.0**. Revision 2
  partially declined it because the 1.0.0 demo verified in the browser. Since 1.1.0 the demo's server
  function (`api/vision.js`, source `demo/server/vision-api.ts`) holds the manifest and checks every
  answer, and `test/demo-dist-leak.test.ts` fails CI if any pool string reaches the built site. Details:
  [IMAGE_POOL.md](IMAGE_POOL.md) section 8. Still true from revision 2: no answer in the DOM, in "What
  the agent sees" or in `getPublicChallenge()`.
- A5: manifest committed with prompt, seed, model, both blind reads; prompts contain no people, brands
  or trademarks.

## Iris's design (DESIGN.md) and how it is reconciled

Design accepted as the build spec, with these decisions where it meets Nova or the code:
- Image pipeline: in pipeline mode the chain ends `... → sha256 → substring(0, 8)` (Iris's
  "slice(0,8)" chip). The 8-char output does NOT add strength: strength = the visual answer's entropy
  (see B, "Strength") -- **[Ax 2]**. No "unguessable" wording anywhere.
- Public JSON: exactly the projection in B -- `id, type, imageUrl, question, difficulty, dimensions,
  seed, pipeline, issuedAt, expiresAt, inputFormat`. No `sig` (the pool is not HMAC-signed). DESIGN.md
  §5.4 updated to match -- **[Ax 4]**.
- Demo agent vision step: the recorded model answer (A2). DESIGN.md §5.4 honesty note and FAQ 3 are
  rewritten to say so (done in this revision) -- **[Ax 4]**.
- Image timer: shows whatever `expiresAt` the issued challenge carries (library default, see B).
- Widget a11y fixes (DESIGN 7.1, `src/styles.ts`), unit `demo` -- **[Ax 6]**:
  - `getTheme()` / `ThemeColors` (public exports) keep returning plain hex; only the two contrast
    values change (light `textMuted` `#888` -> `#5B6275`; dark button `#3b82f6` -> `#2563eb`).
  - `var(--imrobot-*, <hex>)` appears only inside `getStyles()`'s CSS output, so hosts can theme the
    widget; with no variables set the rendered colours equal `getTheme()`.
  - `test/styles.test.ts` pins updated to the new hex values; CHANGELOG "Changed" lists both defaults.
- Facts strip: no invented numbers; the timing-gate cell states the option ("off by default; e.g.
  50 ms - 8 s"), not a default.
- Fonts: Space Grotesk + JetBrains Mono (OFL) self-hosted via `@fontsource-variable/*` demo
  devDependencies (dep_metadata + vuln_scan checked, see Verify).
- Inline `<head>` theme script wraps the `localStorage` read in try/catch (falls back to
  `prefers-color-scheme`) -- **[Ax 10]**; `main.ts` likewise for score/lang.
- FAQ "What does the demo store?" stays true: no analytics, localStorage only.

## Goal

1. The demo shows what 0.9.x really is -- both sides (protect a site / build an agent, JS and Python) --
   with no fake parts, correct facts, a first load under 400 kB, axe-clean, and passes `ux_gate.py`
   (desktop + mobile, dark + light).
2. The image challenge becomes real and on-product: a FLUX-generated, blind-verified image pool, and a
   "vision + pipeline" mode in `ImageChallengePool` where the answer is a function of what is in the
   image, which a multimodal agent with tools solves in seconds and a human cannot compute by hand
   inside the TTL. Its real limits (answer-space size, per-process state) are documented.
3. No breaking change (every library change is additive or a bug fix); no publish. Report "ready for
   0.10.0" (new opt-in features => minor).

## Approach

### A. Image pool (unit `image-pool`)

- Candidates weighted toward open-vocabulary answers -- **[Ax 2]**: 12 one-word signs (12 distinct
  words), 10 odd-one-out rows (distinct nouns), 10 object counts widened to **2-7** (fewer of them in
  the final mix if the cut leaves many). 3 seeds each, generated by a local ComfyUI script (not in
  this repo) with no hosted fallback (FLUX.1-schnell, Apache-2.0, our own generations; no paid or
  hosted provider). If FLUX cannot load the unit waits; it never falls back to another provider.
- **Blind verification:** two independent labelers (separate agents) see only the image and the
  question, never the prompt or the answer. An image is kept only if BOTH blind answers equal the ground
  truth (after the library's normalisation) and it has no visible defect (melted objects, stray text,
  extra objects). At most one image per candidate (best seed). Everything else is dropped, with reason.
  One labeler's run is timed per image (wall seconds, model id) -- these are the "recorded" answers the
  demo agent shows and the input to the TTL check.
- **Hygiene [Ax 10]:** kept images re-encoded from pixels to 512x512 WebP (target <= 40 kB, cap 45 kB)
  with ALL metadata stripped (ComfyUI embeds the prompt = the answer); verified by reading back every
  file's chunks (no EXIF/XMP/tEXt; no prompt text in the bytes). File names are opaque
  (`<sha256 of pixels, 12 hex>.webp`), never the candidate id.
- **Cut line [Ax 10]:** ship the image card only if >= 12 images are kept with >= 3 per type; otherwise
  the card is removed (Nova's cut line) and the library work still lands.
- Output: `demo/public/pool/<opaque>.webp`; manifest `demo/src/image-pool.json` (opaque id, type,
  question, answer, acceptableAnswers, file, sha256, recorded model answer + seconds, prompt, seed,
  model, licence). Record: `docs/demo-refresh/IMAGE_POOL.md` (generated/kept/dropped counts, per-image
  blind labels, drop reasons, timings, tool versions). (The manifest holds the answers because the demo
  verifies client-side -- criterion 16 above.)

### B. Image captcha library (unit `image-captcha`, `src/core/image-challenge.ts`)

All additive; existing behaviour unchanged unless the new options are set (only the bug fixes below
change legacy behaviour, and only for inputs that were already invalid).

**Pipeline builder [Ax 1].** Image mode does NOT reuse `buildPipeline` or its op tables (lossy ops
collapse the answer). A dedicated internal builder (`src/core/image-pipeline.ts`, not exported from the
package) builds N ops from an **injective allowlist**: `reverse`, `caesar(shift)`, `rot13`, `atbash`,
`base64_encode`, `hex_encode`, `xor_encode(key)`, `byte_xor(key[])` -- parameters random from crypto,
never derived from the seed's content or the answer -- then **`sha256` always second to last**, then
**`substring(0, 8)`**. N by difficulty: easy 1-2, medium 2-3, hard 3-4 (plus the two fixed tail ops).
`challenge.ts` changes only to export its random helpers (`randomHex`, `randomInt`) to the module
(still not package exports). Before the unit lands I confirm each allowlisted op is injective on our
input alphabet (`seed:` + normalised ASCII answer); any op that is not is dropped from the list.

**Property test [Ax 1].** For each difficulty, >= 2000 random pipelines: for the full candidate set
(counts 1-20, every pool word, a list of near-miss words) all pipeline outputs are pairwise distinct
(no collision before truncation; after `substring(0,8)` a collision would be a 32-bit hash prefix
clash -- the test asserts none in the run and documents the residual 2^-32 bound) and every output
matches `/^[0-9a-f]{8}$/`.

| Change | Fixes |
|---|---|
| `pipeline?: boolean \| { difficulty?: Difficulty }` on `ImageChallengePoolConfig` (default off). When on, `getChallenge()` returns an **issued** instance: fresh crypto id, fresh crypto `seed`, a pipeline from the builder above, `issuedAt`, `expiresAt`, `inputFormat`. | L5, product direction |
| **Fields of an issued instance [Ax 4]:** `answer` = the expected 8-char pipeline output for the canonical visual answer; `acceptableAnswers` = expected outputs for every other acceptable visual answer (normalised, de-duplicated); new optional `visualAnswer` = the canonical visual truth (server-side only, for logs/debug). The issued map stores a **snapshot** of the expected outputs, so pool rotation cannot orphan an issued challenge [Ax 8]. | clarity |
| **Verify [Ax 3]:** `verifyAnswer(id, submission)`: unknown/expired/consumed -> false; **count the attempt first** [Ax 8]; empty submission after trim -> false; compare against EVERY expected output with `constantTimeEqual`, no early exit. Pipeline answers are compared after trim, case-insensitively folded to lower-case (outputs are lower hex). Solved -> consumed (one-shot). | L2, R22 |
| **`inputFormat` [Ax 3]:** states the canonical form the visual answer is normalised to before the pipeline: counts as digits ("2", not "two"), words as one lower-case word; `solveImageChallenge` applies the same normalisation (trim, lower-case, collapse inner whitespace, number words zero-twenty -> digits). | consistency |
| **Strength / `maxAttempts` [Ax 2]:** `maxAttempts` default **1** in pipeline mode (a blind client that enumerates counts 2-7 passes ~1/6 on a count, far less on words). Legacy (non-pipeline) mode gets an opt-in `maxAttempts` (default unlimited = today's behaviour, so not breaking) -- closes L2 when set. README + FAQ state the limit: strength = size of the visual answer space; prefer sign/odd-one-out types. | L2 |
| **TTL [Ax 4], one rule:** image pipeline mode default `ttlMs` = **60 s** for every difficulty (overridable). Acceptance check in the unit: 60 s >= 2x the slowest recorded blind model answer in IMAGE_POOL.md; if not, the default is raised to 2x that number and the reason is recorded. Text-challenge TTLs unchanged. | criterion 15 |
| **Issued map [Ax 8]:** per-process `Map`; lazy prune of expired/consumed entries on `getChallenge`/`verifyAnswer` (no new timer); `maxIssued` option (default 10 000); overflow = prune expired, then evict oldest; `destroy()` clears it. JSDoc + README: state is per process -- multi-instance/serverless needs sticky routing or a shared store. | L2, memory |
| `toPublicChallenge(c)` (exported) and `pool.getPublicChallenge()`: `id, type, imageUrl, question, difficulty, dimensions`, plus in pipeline mode `seed, pipeline, issuedAt, expiresAt, inputFormat` -- never `answer`, `acceptableAnswers`, `visualAnswer`, `generationPrompt`, `metadata`. | L1 |
| `solveImageChallenge(challenge, visualAnswer)` (exported): agent-side helper -- normalise, `seed + ':' + answer`, run the pipeline. | agent DX |
| **Static validation (bug fix) [Ax 3]:** at `initialize()`: non-empty `imageUrl`, a known `type`, an answer non-empty after normalisation, and no `acceptableAnswers` entry empty after normalisation -- otherwise `Error('ImageChallengePool: static image <i>: <reason>')`. Also `verifyAnswer` rejects an empty normalised submission in ALL modes. CHANGELOG "Fixed" with the exact error text. | L3, R22 |
| Ids from `crypto.getRandomValues`; challenge pick uses the module's crypto `randomInt` instead of `Math.random`. | L3 |
| Generated providers: optional `retries` (default **0** = today's behaviour) [Ax 5] and optional `validate(challenge)` hook (sync/async; false/throw => regenerate up to `retries`, then drop); `pool.stats` = { generated, rejected, failed }. | L4 |

Python: the PyPI package has no image challenge (L6) -- no parity work. The README says Python agents
can solve pipeline-mode challenges with `imrobot.core.execute_pipeline`; that claim gets a
**cross-language vector test** [Ax 9]: a fixed issued challenge (seed, pipeline, visual answer,
normalisation) committed as a JSON fixture, asserted equal in vitest and in `python/tests`. If the
Python side cannot reproduce it (e.g. an op missing there), the claim is dropped instead.

Tests (`test/image-challenge.test.ts`, `test/image-pipeline.test.ts`): every row above -- issued ids
unique; `JSON.stringify(getPublicChallenge())` contains none of answer / acceptable outputs / visual
answer / prompt [Ax 9]; TTL expiry (fake timers); attempt cap incl. attempt counted on a wrong answer;
one-shot; acceptable answers each verify; empty submission false; **R22 regression**: a static entry with
answer `''` used to make `verifyAnswer(id, '')` true -- now `initialize()` throws, and an empty
submission is false [Ax 3]; snapshot survives rotation; map cap/overflow eviction; destroy clears;
pipeline answer = solver output; property test; static validation errors; retries/validate/stats;
normalisation incl. number words. Coverage of `image-challenge.ts` must not drop below the baseline
(Stmts 89.92 / Branch 85.71 / Funcs 93.1 / Lines 90.51), before/after in the report.

### C. Demo refresh (unit `demo`)

Built from DESIGN.md. Content scope from Nova's MUST list:
- "Human vs agent" hero demo around the real widget (countdown, try / let the agent solve, ms result,
  local score).
- Real image challenge in vision + pipeline mode using the shipped pool through the library itself
  (`ImageChallengePool` static provider + `pipeline`), "What the agent sees" = `getPublicChallenge()`.
  The agent's vision step = the recorded blind model answer for that image (A2), labelled "recorded";
  the pipeline runs live. Labelled **unreleased** until the next npm release.
- "For agents" section: passGate, `npx imrobot mcp`, Claude Agent SDK / LangChain / CrewAI tools, Web Bot
  Auth signing; Python tabs; code tabs regrouped (Protect your site / Build an agent, JS / Python).
- Facts corrected (29 ops derived from the `Operation` union with a test, HS256 JWT, timing gate,
  sha256, OpenAI/Stability claim); docs.html fixes for O4/O5/O6 and an image-challenge section for the
  new options and their limits; agent "Copy prompt" updated.
- Hero video/GIF/PNG removed (CSS background, 1200x630 og image at an absolute URL); fonts trimmed; one
  theme script; SVG icons; heading order; contrast.
- `test/demo-html-version.test.ts` updated to the new badge markup (kept, not deleted) [Ax 6].
- `ux_gate.py` (pages: home dark/light, image challenge solved, agent section, docs) must PASS before Axon.

### D. Ship (unit `ship-demo`) and report

- PR `crew/demo-refresh` -> main on GitHub. CI does not build the demo [Ax 9], so before merge: the
  PR's **Vercel preview** must build, and the smoke check + `ux_gate.py` run against the preview URL.
- Axon approve + Nova acceptance + CI green -> Crew merges; Vercel deploys from main; verify
  https://imrobot.vercel.app serves the new build (asset hash + a marker string + pool images 200).
- **Release hazard [Ax 7]:** `auto-release.yml` runs Fridays 12:00 UTC (next 2026-12-04) and PR #149
  ("0.9.2") is open. This run does not touch either. The report tells Leo: do not merge #149 as is --
  the new features need **0.10.0**, with the CHANGELOG "Unreleased" section renamed at release time.
- Report = one summary to the owner.

## Files touched

- `src/core/image-challenge.ts`, new `src/core/image-pipeline.ts` (internal), `src/core/index.ts` (new
  exports: `toPublicChallenge`, `solveImageChallenge`, new types), `src/core/challenge.ts` (export the
  random helpers to the module only), `src/styles.ts` (two contrast values + CSS vars in `getStyles()`)
- Tests: `test/image-challenge.test.ts`, new `test/image-pipeline.test.ts`, `test/styles.test.ts`,
  `test/demo-html-version.test.ts`, a fixture `test/fixtures/image-pipeline-vector.json`,
  `python/tests/test_image_pipeline_vector.py` (reads the same fixture)
- `demo/index.html`, `demo/src/main.ts` (+ small `demo/src/*.ts` modules), `demo/src/image-pool.json`,
  `demo/public/pool/*.webp`, `demo/public/assets/*` (heavy hero assets removed, og image added),
  `demo/docs.html`, `demo/package.json` + `demo/package-lock.json` (fontsource devDependencies),
  `demo/vite.config.ts` (only if needed)
- `README.md` (image-challenge section incl. limits), `CHANGELOG.md` (Unreleased: Added / Changed /
  Fixed), `docs/demo-refresh/*`
- Not touched: server SDK, Python package source, any publish workflow, PR #149.

## Verify

- Build first (`npm run build`, so `runIf(dist)` tests do not see the stale `dist/`) [Ax 9], then
  `npm run ci` (format:check, lint, typecheck, tests) green; `test/package-exports.test.ts` still passes
  (exports only added); coverage of image-challenge.ts >= baseline.
- `python -m pytest python/tests` green incl. the vector test (or the claim is dropped).
- `dep_metadata.py` and `vuln_scan.py` on `@fontsource-variable/space-grotesk` and
  `@fontsource-variable/jetbrains-mono` [Ax 9].
- Pool: IMAGE_POOL.md shows two blind labels per kept image, all equal to ground truth; every manifest
  file exists, matches its sha256, <= 45 kB, has no metadata chunks and no prompt text; cut line met.
- Demo: `npm run build` in demo/; `ux_gate.py` PASS (axe 0 violations, Lighthouse a11y >= 95, rubric
  >= 8, no horizontal scroll) at 1440 and 390, dark and light; first-load transfer < 400 kB in Chrome;
  zero console errors; image demo solved by the agent button and failed by a timeout in a scripted run.
- Pre-merge: Vercel preview builds; smoke + ux_gate against the preview URL.
- Live: after merge, the Vercel URL serves the new asset hash; pool images 200.

## Axon rev-2 notes (approved with 4 impl points, handled inside the units)

1. Property test: pairwise distinctness is asserted on the full `sha256` output (before truncation);
   the truncated output is asserted only for `/^[0-9a-f]{8}$/`. The 2^-32 prefix bound is documented,
   not asserted (avoids a ~1.8% CI flake).
2. Number-word normalisation applies to the WHOLE normalised string only (never per token) and only in
   pipeline mode; legacy normalisation is unchanged. Test: a sign whose answer is a number word
   ("one", "ten") verifies on both the solve and verify sides.
3. Every displayed seconds value in the image card (lead copy, badge, state table) is derived from the
   issued `expiresAt`; DESIGN.md §5.4 has no fixed "20". The scripted timeout run uses a `ttlMs`
   override, not a 60 s wait.
4. Visual answers are ASCII-only in pipeline mode, validated at `initialize()` (clear error); the
   vector fixture exercises every allowlisted op at least once, incl. `xor_encode`/`byte_xor` followed
   by `sha256`; JSDoc + README say issuing must sit behind the host's rate limit (oldest-eviction).
   Tests also pin that an empty submission consumes the attempt, and `ImageChallenge.answer` JSDoc
   states it holds the 8-char output for issued pipeline-mode instances.

## Rollback

- Library: revert the merge commit (all changes are additive or fixes for invalid input; nothing
  published, so no consumer has it).
- Demo: Vercel "promote" the previous production deployment (instant), or revert the merge commit on
  main and let Vercel redeploy.
- Pool: assets live only in demo/public; reverting the merge removes them.

## As built (differences from this plan)

- `maxAttempts` (row L2): the opt-in for the default mode was built, then removed at review. A cap on a
  shared pool entry lets any client retire that entry for everyone. `maxAttempts`, `ttlMs` and
  `maxIssued` exist only in pipeline mode and throw without it. L2 stays open for the default mode; the
  README says so and points to pipeline mode.
- A5 / pool manifest: `demo/src/image-pool.json` holds no prompt and no seed. Each file is named by
  its own sha256 (first 12 hex characters). Prompt, seed, sha256 and both blind reads are in
  `docs/demo-refresh/image-pool-provenance.json`. See `IMAGE_POOL.md`.
- Vector fixture names are plural: `test/fixtures/image-pipeline-vectors.json` and
  `python/tests/test_image_pipeline_vectors.py`.
