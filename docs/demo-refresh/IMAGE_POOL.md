# Demo image pool (unit image-pool)

The `#vision` section of the demo serves 30 real AI-generated images. They are shipped data:

- `demo/server/pool/<sha12>.webp`: the images, 512x512, 396 kB total (396 046 bytes), each one 40 kB or less.
- `demo/server/pool/pool.json`: the manifest with the answers. Since 1.1.0 only the demo's server function (`api/vision.js`, source `demo/server/vision-api.ts`) reads it; the browser bundle never contains it. Before 1.1.0 it sat in `demo/src/` and was bundled, which is how Lex read every answer out of the page.
- `docs/demo-refresh/image-pool-provenance.json`: the record of how each image was made and checked (prompt, seed, sha256, both blind reads).

`test/demo-image-pool.test.ts` locks the rules below.

## 1. Generation

- The model is FLUX.1-schnell on a local ComfyUI (4 steps, 768x768). FLUX.1-schnell is Apache-2.0, and the images are our own generations.
- It ran through a local ComfyUI generation script (not in this repo) with no hosted fallback, so no hosted service saw a prompt.
- There are 32 candidates with 3 seeds each (20261129-20261131), so 96 images. The median render was 8.5 s.
  - **object_count** (10 candidates): "Exactly N <things>, clearly separated", N from 2 to 7.
  - **text_recognition** (12 candidates): one word on a sign. There are 4 sign styles: painted wood, neon, shop front and chalkboard.
  - **odd_one_out** (10 candidates): a row of four of one thing plus one intruder.
- Each candidate's prompt fixes the ground truth. The question is public and the prompt is not.

## 2. Clean files

Each PNG is re-encoded from pixels only, so nothing ComfyUI embeds comes along. That matters because ComfyUI writes the prompt, which contains the answer, into PNG tEXt.

- Format: 512x512 RGB WebP. The quality steps down until the file is 40 kB or less.
- Name: the first 12 hex characters of the sha256 of the file. The name says nothing about the answer.
- Checks, both in the pipeline and in the test, by reading the RIFF chunks back:
  - Only `VP8 `/`VP8L`/`VP8X`/`ALPH` chunks are allowed.
  - No EXIF, XMP or ICC.
  - No 12-character run of the prompt appears in the bytes.
- Result: all 96 images were staged and none was dropped.

## 3. Blind two-model verification

Each image is copied alone, as `image.webp`, into a fresh temp dir outside any repo. The labeller sees only the pixels and the public question: no prompt, no file name, no answer. It runs as `claude -p` with only the Read tool, no MCP servers and no session persistence.

- Labeller A is `claude-sonnet-5-5`. Its answer and wall time become the demo's recorded replay.
- Labeller B is `claude-opus-5-5`. It runs only on images A got right.
- An image passes when both answers, normalised exactly as the library does (`normaliseVisualAnswer`), are in the candidate's accepted answers.

| type | images | A right | both right |
|---|---|---|---|
| object_count | 30 | 20 | 20 |
| text_recognition | 36 | 36 | 34 |
| odd_one_out | 30 | 30 | 30 |
| **total** | **96** | **86** | **84** |

- Counting is where FLUX fails: it does not always draw N things.
  - Every `tomatoes-5` seed came out with 6 or 7 tomatoes, so that candidate is gone.
  - The other count failures were extra candles, eggs, lemons or pine cones.
- For `odd-sneaker`, A answered "Shoe" on 2 of 3 seeds. "shoe" is a correct, more general name, so it was added to the accepted answers and the sneaker seeds were labelled again.
- `odd-light-bulb` (added 2026-11-30): two live agent runs answered "lightbulb", one word, and failed. That is a correct read, so "lightbulb", "the lightbulb" and "a lightbulb" are now accepted too.

## 4. Visual review (the step the models missed)

Every passing image was then reviewed on contact sheets. This review was done by the agent building the pool, not by a person. It rejected 13 images that both models had passed (one of them only after code review):

- **Every `text-kernel` seed** is misspelled on the sign: "KERNNEL" and "KERRNEL". Both models answered "kernel" anyway, reading the word they expected rather than the letters. Opus did catch one of the three. The candidate was dropped.
- `oranges-2`: one seed has an orange cut in half, which makes the count ambiguous. Another seed has the two oranges touching.
- `odd-fork`: one seed has a knife next to the fork, so there are two odd objects. Another has crossed pencils instead of a row.
- `odd-strawberry`: one seed has five pine cones plus the strawberry. Another has an uneven row.
- `text-qubit` and `text-proof`: some seeds have the word written twice, or a stray full stop.
- `odd-banana`: one seed shows two bananas, so "bananas" would be a correct read that fails. This one was missed on the contact sheets and caught at code review. Another seed has the banana overlapping the apples. The third seed ships: one clear banana, set apart from a row of five apples (one more than the prompt asked for, which does not change the answer).

Lesson: for text signs, a model check confirms the *intended* word. FLUX misspells words, so a look at the actual letters is still required.

## 5. What ships

The pool keeps one image per surviving candidate. It prefers seeds where A gave the canonical answer, then the fastest A read.

| type | shipped |
|---|---|
| object_count | 9 (counts 2 to 7) |
| text_recognition | 11 |
| odd_one_out | 10 |
| **total** | **30** |

The plan's cut line was at least 12 images and at least 3 per type, so this passes.

## 6. TTL check (Lex #5; 20 s since 1.2.0)

Lex's 1.1.0 review (finding #5): with 60 s, a person with a ready CyberChef recipe might pass, and then "only code can finish in time" would no longer hold. Since 1.2.0 the demo issues image challenges with a **20 s** window and one attempt (`DEMO_VISION_TTL_MS` in `demo/server/vision-api.ts`). Change it with `ttlMs`, or on the deployed function with `IMROBOT_DEMO_VISION_TTL_MS` (whole ms, 5000 to 300000; anything else logs a warning and keeps 20 s). The library's own pipeline-mode default stays 60 s (README, "Choosing `ttlMs`").

What agents need, timed on the live demo on 2026-11-30. The whole loop was timed: issue, fetch the 3 images, LOOK with `claude -p` (Read tool only, no MCP, fresh temp dir, one call for all 3 images), compute with `solveImageChallenge`, verify. The server's own `elapsedMs` agrees with the local clock to within 0.3 s.

| agent | runs | verified | median | p95 | slowest |
|---|---|---|---|---|---|
| claude-sonnet-5-5 | 20 | 19 | 6.8 s | **8.9 s** | 9.1 s |
| claude-opus-5-5 | 10 | 9 | 9.1 s | 12.1 s | 12.1 s |
| one call per image (recorded A reads, simulated, 20,000 draws) | - | - | - | 14.2 s | 15.2 s |

- The LOOK is most of it: p95 7.5 s for Sonnet and 10.5 s for Opus. Issue, image fetch, compute and verify add about 1.5 s.
- Both misses answered "lightbulb" (now accepted, section 3).
- Recorded single-image reads (pool A, Sonnet): 3.4 s to 5.6 s on the shipped images, p95 4.8 s; across all 96 images median 4.1 s, slowest 6.5 s. Opus (B) single reads: 4.6 s to 6.3 s on the shipped images.

What a person with a ready tool needs. This is not measured: it is a step count, and nobody was timed. The pipeline is new on every challenge: 2 or 3 operations drawn from 8, some with random arguments (caesar shift, xor keys), then sha256 and the first 8 characters. So a ready recipe still has to be edited every time. The steps:
- read 3 pictures and their questions (about 5 s);
- copy the seed and switch to the tool (about 2.5 s);
- type `:answer|answer|answer` (about 3 s);
- set 2 or 3 operations with their arguments, in the right order (about 4-5 s each);
- copy the result back and press Verify (about 3.5 s).

That makes about 24 s at best with no slip, and 35-60 s in practice.

The choice: 20 s is below that 24 s floor and above every agent run measured. It is 2.2x the Sonnet p95, 1.65x the slowest Opus run and 1.3x the slowest simulated one-call-per-image agent. The job's starting suggestion was about 3x the p95, which is 27 s. That is above the human floor, so the window is the largest round number under it instead. An agent slower than 20 s (a small local model, a slow link) needs a longer `ttlMs`.

`test/demo-vision-api.test.ts` checks that an agent answering at 8.9 s, at 12.1 s and at exactly 20 s verifies, and that the right answer at 20.001 s is `expired`. `test/demo-image-pool.test.ts` checks that the three slowest recorded reads plus 1.5 s still fit in the window.

The text duel's 20 s was re-checked the same way and is unchanged. Its agent is code: the page's own agent solves in 0.1-0.5 ms. An outside agent driving Chrome (read the challenge JSON, solve, type, press Verify) takes a median of 0.17 s, slowest 5.0 s (a cold start; 10 rounds, live). "About 3x the agent" would mean 15 s. But the duel is a showcase that a person is now meant to be able to win with a script (Lex #2), not a gate, so a shorter clock would only work against that.

## 7. Honesty notes on the page

- No vision model runs in the browser. "Watch an agent" replays the recorded answers of a separate showcase set with their measured times, runs the pipeline live, and the demo's server checks the result. Live challenges never draw from the showcase set.
- The copy says the labels were "blind-checked by two models, then each picture was reviewed again for defects". It does not claim a human review.
- Since 1.1.0 the manifest, answers included, lives only in the server function; the browser never receives it (`test/demo-dist-leak.test.ts` greps the built site for every pool string). Up to 1.0.0 it was in the client bundle (section 8). The pool is still public in the open-source repository, and the page says so.
- Count images are the weakest type: a blind guess at a count from 2 to 7 passes about 1 time in 6. That is why each challenge asks three images, all of which must be right (a blind guesser who knows the pool's answer distribution passes about 0.5% of challenges in a 10,000-challenge measurement; `test/image-multi.test.ts` asserts at most 2%). The FAQ also steers integrators to signs and odd-one-out.

## 8. The server (since 1.1.0)

Up to 1.0.0 the pool was bundled and the browser checked answers, so the page itself held every answer (Lex's review). Since 1.1.0 one Vercel function, `api/vision.js`, issues and checks image challenges. Its source is `demo/server/vision-api.ts`, bundled by `npm run build:demo-api`, and a test fails when the bundle is stale.

| Route | What it does |
|---|---|
| `GET /api/vision?op=challenge` | 3 live images: questions, seed, pipeline, expiry, sealed token, sealed image links |
| `GET /api/vision?op=replay` | 3 showcase images with the recorded model answers ("Watch an agent"); live challenges never use these 6 |
| `GET /api/vision?op=image&t=…` | the webp for one link; each link works **once** and expires with its challenge; header `x-imrobot-receipt` = a sealed receipt for that image |
| `POST /api/vision?op=verify` | `{token, answer, receipts}` -> `{ok:true}` or `{ok:false, reason: wrong\|used\|expired\|invalid\|unseen}`; **one answer per challenge**, right or wrong; `unseen` = not every image of the challenge was fetched (one receipt per image), so the answer is not even checked |

Limits, stated plainly:

- **Set `IMROBOT_DEMO_SECRET` in the Vercel project** (16 characters or more). Without it each function instance seals with its own random key: a challenge issued by one instance is `invalid` on another. The function logs a warning at cold start, and the page retries a failed image load once with a fresh challenge.
- **Single use and the throttle live in one instance's memory** (no shared store on the free tier). A second instance could accept one more answer for the same token within its life (20 s by default). The throttle is 20 challenges and 30 answers per IP per minute, with IPv6 counted per /64.
- **The throttle trusts `x-forwarded-for`.** Vercel overwrites that header, so it is the client's address there. Behind any other proxy, or on the local `demo/server/serve.mjs`, a client can set it and dodge the throttle.
- **The pool and its ground truth are in this public repository.** Someone with the repo can match a picture's bytes, or a count question's noun, to its answer without looking. A real deployment keeps its pool private. This one demonstrates the flow.
- **The answer space is the pictures'.** One answer per challenge stops retry loops. What keeps a blind guess from winning is three pictures that must all be right (`test/demo-vision-api.test.ts` runs the constant guess "1" against the server).
