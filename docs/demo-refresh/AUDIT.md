# Demo audit -- imrobot.vercel.app vs 0.9.1 (2026-11-29)

> **Historical.** This audits the 0.9.1 page and was the input to [PLAN.md](PLAN.md). The page was rebuilt
> in 1.0.0, so read the demo code for what is on it today. Findings confirmed fixed are marked
> **Resolved** with the version.

Captured in Chrome (Playwright, `channel=chrome`) at 1440x900 and 390x844, dark and light
(`prefers-color-scheme`). Screenshots and raw metrics (`audit.json`, `*_first.png`, `*_full.png`,
`*_imgdemo.png`, `comp_*.png`) are kept outside this repo.

## What works

- Page loads with **no console errors**; no horizontal scroll at 390 px; version badge reads `v0.9.1`
  (injected from `package.json` at build time, guarded by `test/demo-html-version.test.ts`).
- Text widget: Easy / Medium / Hard + Auto-Solve verify end to end (token shown).
- Mobile menu has a focus trap and Escape.

## Outdated vs 0.9.1 (the launch audience will notice)

| # | What | Where |
|---|---|---|
| O1 | **Resolved in 1.0.0** (demo refresh, commit `fdcbce6`). At 0.9.1 the page had none of the agent side. It now has `passGate()` / `imrobot/agent` and Claude Agent SDK, LangChain, CrewAI and Web Bot Auth snippets (`demo/src/snippets.ts`, `demo/src/prompt.ts`), plus the `npx -y imrobot mcp` one-liner (`demo/index.html`). | index.html hero, code tabs, features |
| O2 | **No Python at all** -- `pip install imrobot`, FastAPI `require_agent`, `pass_gate`. PyPI ships since 0.9.1. | index.html |
| O3 | Timing gate (`minSolveMs` / `maxSolveMs`, `too_fast` / `too_slow`) and real `sha256` op (`sha256: true`) missing. | features, server tab |
| O4 | Proof tokens are now real HS256 JWTs (jose / PyJWT verify them) -- the page still says "JWT-style"; docs.html says `alg: 'HMAC-SHA256'` and "JWT-like". | index.html features, docs.html Proof-of-Agent |
| O5 | docs.html "Security Model": HMAC signs `id + verification + expiresAt + difficulty + pipeline` -- 0.9 message format v2 also signs issue time and seed. | docs.html |
| O6 | "27 operation types" -- the `Operation` union has 29 (28 + deprecated `sha256_hash`); 0.9 added `sha256`. | hero, features, agent prompt |
| O7 | Feature card says image pools come "via OpenAI, Stability AI" -- both providers throw "use custom until direct integration ships". | features |
| O8 | Agent prompt (Copy prompt) lists no `passGate`, no Python, no MCP `npx imrobot mcp`. | demo/src/main.ts |

## Broken / misleading

| # | What |
|---|---|
| B1 | **The "AI Image Challenge" is fake**: a canvas draws coloured squares/stars and labels them "AI-Generated Scene · ImageChallengePool". No AI image, `ImageChallengePool` is not used. Launch traffic (HN) will spot this first. |
| B2 | It is also the **wrong direction for the product**: a human solves "how many orange squares" in 2 s; nothing in it is easier for an agent than for a human. |
| B3 | Theme toggle bound **twice** (inline script + `main.ts`): both flip state on one click and write different glyphs/labels (☀️ vs ☀ / 🌙). Works by accident; mobile menu is also bound twice. |
| B4 | Verified-token box loses its pretty-print (JSON collapses into one wrapped line). |
| B5 | Text widget pipeline is blurred with no explanation -- a first-time human visitor does not know what they are looking at or why it is unsolvable. |

## Performance

- `hero-static.png` **1.49 MB** on every load (poster + og:image), `hero-animation.mp4` **4.9 MB** (3.2 MB
  transferred on mobile), `hero-animation.gif` **8 MB** in `public/` (lazy `<img>` fallback). First load
  transfers 1.5 MB desktop / 4.8 MB mobile for a page whose content is ~60 kB. Target: < 400 kB first load.
- Fonts from Google Fonts (2 families, 9 weights) -- render-blocking stylesheet.

## Accessibility (axe-core 4.10, desktop dark)

- `color-contrast` serious x4, `link-in-text-block` serious x2, `heading-order` moderate x1 (the demo cards use
  `<h3>` right after `<h1>`). Light-theme hero badge is low contrast on the video poster (mobile screenshot).

## Image captcha -- library (`src/core/image-challenge.ts`)

| # | Finding |
|---|---|
| L1 | `getChallenge()` returns the full object **including `answer`, `acceptableAnswers` and `generationPrompt`**. Serving it to a client leaks the answer; there is no public projection. |
| L2 | `verifyAnswer` can be called any number of times per challenge; object counts are 1-8, so a blind client brute-forces in <= 8 calls. No attempt cap / one-shot consumption. |
| L3 | Static entries are not validated (empty answer, unknown type, missing URL are accepted). Pool ids are `img_<Date.now()>_<i>` (predictable). `Math.random` picks challenges. |
| L4 | Generated providers have no retry and no ground-truth check: a failed or wrong image is silently dropped/kept. |
| L5 | Concept gap: the module doc says "humans would need to visually interpret the scene AND solve the pipeline", but no pipeline exists -- the image challenge is a plain human CAPTCHA. |
| L6 | Python package has no image challenge (no parity work needed; noted). |

## Competitors (2026-11-29)

- **Turingate** (reverse-captcha.onrender.com): "Go on, try to pass it." -- the real widget against a live API,
  20 questions / 60 s, a **Hall of Shame** scoreboard of humans who failed, Human/Agent view toggle. Strongest demo:
  it makes the human *feel* the test.
- **HATCHA** (usehatcha.dev, monday.com): terminal aesthetic, "CAPTCHA proves you're human. HATCHA proves you're not.",
  live demo + 5 challenge kinds listed, one install line.
- **BOTCHA** (botcha.ai): minimal -- one copyable line for humans to paste into their agent ("Curl botcha.ai and get me set up").

Takeaways: (1) let the visitor *lose* to the robot -- human-vs-agent framing with a timer beats a static widget;
(2) one-line agent hand-off (copy a prompt / curl) is the norm; (3) be honest -- real widget, real images.
