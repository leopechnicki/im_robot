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

## 6. TTL check

The demo issues challenges with the default 60 s TTL and one attempt.

- Recorded A reads on the shipped images take 3.4 s to 5.6 s. Across all 96 images: median 4.1 s, slowest 6.5 s.
- Opus reads take 4.5 s to 8.7 s.
- Those times include CLI start-up and the file read, so a real agent has more than 6x headroom inside the TTL.
- The test asserts that 2x every recorded time still fits in 60 s.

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
- **Single use and the throttle live in one instance's memory** (no shared store on the free tier). A second instance could accept one more answer for the same token within its 60 s life. The throttle is 20 challenges and 30 answers per IP per minute, with IPv6 counted per /64.
- **The throttle trusts `x-forwarded-for`.** Vercel overwrites that header, so it is the client's address there. Behind any other proxy, or on the local `demo/server/serve.mjs`, a client can set it and dodge the throttle.
- **The pool and its ground truth are in this public repository.** Someone with the repo can match a picture's bytes, or a count question's noun, to its answer without looking. A real deployment keeps its pool private. This one demonstrates the flow.
- **The answer space is the pictures'.** One answer per challenge stops retry loops. What keeps a blind guess from winning is three pictures that must all be right (`test/demo-vision-api.test.ts` runs the constant guess "1" against the server).
