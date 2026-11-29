# imrobot demo refresh: design spec (Iris, 2026-11-29)

Job `crew_dev_imrobot_demo_refresh_20261127`. Input: `AUDIT.md` (same folder), audit screenshots, README 0.9.1.
Target: Show HN / Product Hunt, Thu 2026-12-03. Gate: `crew/scripts/ux_gate.py` (1440x900 + 390x844, dark + light,
axe 0 violations of any impact, Lighthouse a11y >= 95 on `index.html` AND `docs.html`, every rubric criterion >= 8).

**Idea in one line:** the page is a match. The visitor plays Human vs agent and loses on purpose. The
signature element is the **pipeline chain** (mono chips joined by arrows, `reverse → caesar(3) → sha256 → slice(0,8)`).
It appears in the hero, How it works and the image demo, and each chip lights up as the agent runs it.

---

## 1. Keep / drop

| Keep | Drop or replace |
|---|---|
| Name, robot-lock logo (inline SVG), "I'm a **robot**." with cyan "robot" | Hero video/GIF/PNG (`hero-animation.mp4/.gif`, `hero-static.png`): delete from `public/`. CSS-only background (§4.1) |
| Cyan accent on near-black (dark is the default) | Fake canvas "AI Image Challenge" (B1/B2), replaced by Vision + pipeline (§5.4) |
| Real `<imrobot-widget>` + agent auto-solve | Easy / Medium / Hard pills in the hero (difficulty moves into the code samples) |
| Copy-prompt hand-off for coding agents | The 11-tab code strip, replaced by two 4-5 tab groups with a JS/Python switch (§5.5, §5.6) |
| Skip link, mobile-menu focus trap + Escape | 12-card "Why imrobot?" grid, replaced by the Facts strip (§5.2) and a short "Also in the box" list |
| Version badge injected from `package.json` (`test/demo-html-version.test.ts`) | Emoji theme glyphs (☀️/☀/🌙) and the double binding (B3): one SVG toggle, bound once in `main.ts` |
| `docs.html` (same tokens, nav, footer, toggle) | Google Fonts stylesheet (render-blocking, 9 weights): self-host 2 subset variable woff2 |
| | "27 operations", "JWT-style", "via OpenAI, Stability AI" copy (O4, O6, O7) |

## 2. Section order

| # | Section (`id`) | Heading level | Purpose |
|---|---|---|---|
| 0 | Skip link + `<header>` nav | - | Brand, 5 anchors, GitHub, theme toggle |
| 1 | Hero `#top` | h1 "I'm a robot." | Say what it is in one sentence, then let the visitor play the duel straight away |
| 2 | Facts strip `#facts` | h2 (visually hidden: "imrobot at a glance") | 5 concrete facts that build trust under the hero |
| 3 | How it works `#how` | h2 + 3x h3 | Challenge → execute → proof token, drawn with the chip chain |
| 4 | Vision + pipeline `#vision` | h2 | Real FLUX image + pipeline + TTL from the issued challenge. Honest and experimental |
| 5 | For your site `#sites` | h2 | Copy-prompt bar + "Protect your site" code group |
| 6 | For agents `#agents` | h2 | One-line MCP hand-off + "Build an agent" code group |
| 7 | Fair questions `#faq` | h2 + `<details>` | Limits, comparison, privacy. HN will ask these anyway |
| 8 | Closing CTA + `<footer>` | h2 "Let the robots in." | Install lines, GitHub, licence, author |

Nav anchors: Demo (`#top`), How it works, For sites, For agents, Docs (`/docs.html`) + GitHub icon link (with
accessible name "imrobot on GitHub") + theme toggle. Only ONE `<h1>` per page. No h3 without an h2 above it (fixes `heading-order`).

## 3. Design tokens

All colours are CSS custom properties on `:root` (dark) and `[data-theme="light"]`. Ratios are WCAG 2.x, computed.

### 3.1 Colour: dark (default)

| Token | Hex | Role | Contrast (on bg / surface / surface-2) |
|---|---|---|---|
| `--bg` | `#090A12` | page | - |
| `--surface` | `#10121C` | cards, nav (at 85% + blur) | - |
| `--surface-2` | `#171A27` | inputs, chips, tab rail | - |
| `--code-bg` | `#0C0E17` | code blocks | - |
| `--border` | `#262A3B` | hairlines (decorative only) | - |
| `--border-strong` | `#5A6178` | input/control outlines | 3.21 / 3.04 (UI >= 3) |
| `--text` | `#E8EAF2` | body, headings | 16.43 / 15.54 / 14.41 |
| `--text-muted` | `#A3A9BE` | secondary copy | 8.44 / 7.98 / 7.40 |
| `--text-subtle` | `#8C93AA` | captions, code comments | 6.46 / 6.10 / 5.66 (6.30 on code-bg) |
| `--accent` | `#00E5FF` | brand, primary fill, links, focus ring | 12.83 / 12.13 / 11.25 |
| `--accent-hover` | `#5CEFFF` | primary hover fill | - |
| `--on-accent` | `#04161B` | text on cyan | 12.02 on accent, 13.42 on hover |
| `--accent-tint` | `#0B2A31` | agent chip bg | accent on it: 9.82 |
| `--human` | `#FF9F6B` | human side (score, human result) | 9.80 / 9.26; on `--human-tint #2A1A14`: 8.30 |
| `--success` | `#34D399` | verified | 10.27; on `--success-tint #0E2A21`: 7.96 |
| `--danger` | `#FF7A88` | wrong / error | 7.89; on `--danger-tint #2E1419`: 6.82 |
| `--warning` | `#FBBF24` | timer <= 5 s, expired | 11.83; on `--warning-tint #2B2210`: 9.39 |
| `--focus` | `#00E5FF` | focus ring | 12.83 on bg |

Syntax (on `--code-bg`): keyword `#C4A1FF` 9.07, string `#7EE7B0` 12.78, number `#FFB86B` 11.29, function `--accent` 12.52,
comment `--text-subtle` 6.30, punctuation `--text-muted`.

### 3.2 Colour: light

| Token | Hex | Role | Contrast (on bg / surface / surface-2) |
|---|---|---|---|
| `--bg` | `#F6F7FA` | page | - |
| `--surface` | `#FFFFFF` | cards | - |
| `--surface-2` | `#EDF0F5` | inputs, chips, tab rail | - |
| `--code-bg` | `#F0F2F7` | code | - |
| `--border` | `#D8DDE7` | hairlines (decorative only) | - |
| `--border-strong` | `#7D8699` | control outlines | 3.41 / 3.66 |
| `--text` | `#0B0D14` | body | 18.12 / 19.41 / 16.99 |
| `--text-muted` | `#454C5E` | secondary | 8.01 / 8.58 / 7.51 |
| `--text-subtle` | `#5B6275` | captions, comments | 5.68 / 6.09 / 5.33 (5.44 on code-bg) |
| `--accent` | `#00C2DB` | brand fill only (never text on light) | 2.01 on bg, so it always gets a `--accent-edge` border |
| `--accent-edge` | `#00808F` | 1px border of cyan fills | 4.37 on bg / 4.68 on white |
| `--accent-text` | `#006B79` | links, "robot" in h1, active tab, focus ring | 5.80 / 6.21 / 5.44 |
| `--accent-hover` | `#33D3E8` | primary hover fill | on-accent: 10.23 |
| `--on-accent` | `#04161B` | text on cyan | 8.58 |
| `--accent-tint` | `#E0F7FA` | agent chip bg | accent-text on it: 5.58 |
| `--human` | `#B4471A` | human side | 5.08 / 5.44; on `--human-tint #FCEDE5`: 4.77 |
| `--success` | `#0B7A47` | verified | 5.04 / 5.40; on `#E3F5EC`: 4.77 |
| `--danger` | `#C0263B` | wrong / error | 5.47 / 5.86; on `#FCE8EB`: 4.99 |
| `--warning` | `#8A5300` | timer <= 5 s | 5.91 / 6.33; on `#FDF1DC`: 5.66 |
| `--focus` | `#006B79` | focus ring | 5.80 |

Syntax (on `#F0F2F7`): keyword `#6B2FD1` 6.35, string `--success` 4.82, number `#9A4A00` 5.59, function `--accent-text` 5.55, comment `--text-subtle` 5.44.

In light mode the h1 "robot" uses `--accent-text`, never `#00C2DB`. Colour is never the only signal: every
state also has an icon and a word.

### 3.3 Type

Two webfonts, self-hosted, latin subset, variable, `font-display: swap`, only the display face preloaded:
**Space Grotesk** (display + UI labels + buttons, weights 500-700, ~22 kB) and **JetBrains Mono** (code, chips, numbers,
eyebrows, weights 400-600, ~30 kB). Body paragraphs use the system stack `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
All numbers (timer, ms, score) use `font-variant-numeric: tabular-nums`.

| Step | Font | Desktop | Mobile (<= 640) | Weight / tracking / line-height |
|---|---|---|---|---|
| display (h1) | Space Grotesk | 88px | 52px | 700 / -0.045em / 0.95 |
| h2 | Space Grotesk | 44px | 32px | 700 / -0.025em / 1.1 |
| h3 | Space Grotesk | 22px | 20px | 600 / -0.01em / 1.3 |
| lead | system | 20px | 17px | 400 / 0 / 1.55, max 56ch |
| body | system | 16px | 16px | 400 / 0 / 1.6, max 68ch |
| small | system | 14px | 14px | 400 / 0 / 1.5 |
| eyebrow | JetBrains Mono | 12px | 12px | 500 / 0.14em / uppercase, `--accent` (`--accent-text` light) |
| code | JetBrains Mono | 14px | 13px | 400 / 0 / 1.65 |
| chip | JetBrains Mono | 13px | 12px | 500 |
| clock | JetBrains Mono | 56px | 44px | 600, tabular |
| button | Space Grotesk | 16px | 16px | 600 |

### 3.4 Space, radius, shadow, layout

- Spacing scale (px): `4 8 12 16 24 32 48 64 96 128` (`--s-1` … `--s-10`). No other values.
- Section padding block: 96 desktop / 64 mobile. Eyebrow→h2 12, h2→lead 16, lead→content 48 (32 mobile).
- Container: max 1200px content, inline padding 24 (20 at <= 640). 12-col grid, gap 24 (16 mobile).
- Breakpoints: `640`, `960`, `1200`. At < 960 every 2-col layout stacks.
- Radius: `--r-sm 6` (chips, kbd), `--r-md 10` (buttons, inputs, tabs), `--r-lg 16` (cards, code), `--r-xl 24` (hero duel card), `--r-pill 999`.
- Shadow dark: cards have none (1px `--border` + `inset 0 1px 0 rgba(255,255,255,.04)`); duel card
  `0 0 0 1px rgba(0,229,255,.18), 0 24px 80px -24px rgba(0,229,255,.28)`.
- Shadow light: card `0 1px 2px rgba(11,13,20,.06), 0 8px 24px -8px rgba(11,13,20,.10)`; duel card
  `0 1px 2px rgba(11,13,20,.06), 0 24px 64px -24px rgba(0,128,143,.30)`.
- Motion tokens: `--t-fast 120ms` (hover), `--t-base 200ms` (state), `--t-slow 320ms` (enter); easing `cubic-bezier(.2,.8,.2,1)`.

## 4. Global

### 4.1 Background (zero bytes)
A hero-only layer (`::before` on the hero, absolutely positioned, `pointer-events:none`, `aria-hidden` by being CSS):
- dot grid `radial-gradient(rgba(255,255,255,.07) 1px, transparent 1px) 0 0 / 24px 24px` (light: `rgba(11,13,20,.08)`),
  masked by `mask-image: radial-gradient(ellipse 70% 60% at 65% 35%, #000 30%, transparent 75%)`;
- a cyan glow `radial-gradient(40% 45% at 72% 38%, rgba(0,229,255,.12), transparent 70%)` (light `rgba(0,194,219,.14)`) behind the duel card.
No other section gets a background image. Text never sits on the dots at less than its token contrast (the dots are at most 7% alpha).
The og/twitter image becomes a static 1200x630 WebP/PNG <= 120 kB (headline + chip chain on `--bg`), at `/og.png`.

### 4.2 Nav (`<header>`, sticky, 64px desktop / 56px mobile)
`--surface` at 85% + `backdrop-filter: blur(12px)`, bottom 1px `--border`. Logo 28px + wordmark "imrobot" (Space Grotesk 700 20px).
Links 15px `--text-muted`, hover `--text`, current section `aria-current="true"` + 2px bottom bar in accent.
Right side: GitHub icon button (40px desktop, 44px mobile) and the **theme toggle**: a 40/44px icon button, 1px `--border-strong`,
`--r-md`. Inline SVG, 20px, stroke 1.75: shows a **moon** in light mode and a **sun** in dark mode (the theme you switch TO).
`aria-label` = "Switch to light theme" / "Switch to dark theme", updated on click. A tiny inline `<head>` script ONLY sets the initial
`data-theme` (localStorage `imrobot-theme` read inside try/catch, else `prefers-color-scheme`) so there is no flash. `main.ts` binds the click once, also sets
the widget `theme` attribute and `<meta name="color-scheme">`. Mobile (< 960): logo, toggle, menu button (44px, "Open menu"/"Close menu",
`aria-expanded`). The menu is a full-width sheet under the nav, keeping the focus trap + Escape. The nav never takes more than 56px of the first screen.

### 4.3 Buttons

| Variant | Default | Hover | Active | Focus-visible | Disabled | Loading |
|---|---|---|---|---|---|---|
| primary | `--accent` fill, `--on-accent` text, light adds 1px `--accent-edge` | `--accent-hover`, glow `0 0 24px rgba(0,229,255,.35)` (dark only) | translateY(1px), no glow | 2px `--focus` ring, 3px offset | 45% opacity, `cursor:not-allowed`, `aria-disabled` | spinner 16px replaces the icon, label stays, `aria-busy="true"` |
| secondary | transparent, 1px `--border-strong`, `--text` | `--surface-2` bg | same as primary | same | same | same |
| ghost | no border, `--text-muted` | `--text`, `--surface-2` bg | - | same | same | - |
| copy | ghost 36px (44 mobile) with copy icon + "Copy" | - | - | same | - | - |

Heights: 48px (hero + section CTAs), 44px default. Padding inline 20/16. Icon 18px, gap 8. Min tap target 44x44 everywhere on mobile.
Copy feedback: icon → check, label "Copied" for 1.6 s, announced through the shared polite live region. On failure: "Press Ctrl+C to copy" with the text selected.

### 4.4 Links
Links in running text are **always underlined** (1px, `text-underline-offset: 3px`) in `--accent` / `--accent-text`; hover goes to 2px.
This fixes `link-in-text-block` without relying on colour. Nav, buttons and cards are not underlined.

## 5. Sections

### 5.1 Hero: Human vs agent
**Desktop (>= 960):** 12-col. Left cols 1-6: content, vertically centred. Right cols 7-12: the duel card (max 560px).
Hero min-height `calc(100svh - 64px)`, capped at 820px; padding-top 64. Facts strip top edge visible at 900px height.
**Mobile:** single column. Eyebrow, h1 (52px), lead 1 sentence (17px), duel card full width, then the install line and links.
At 390x844 the card header and both buttons must be above the fold (nav 56 + top padding 24 + eyebrow 20 + h1 2 lines 100 + lead 52 + gaps ≈ 300px, then the card).

Left column, top to bottom (gaps 16 / 24 / 32):
1. Eyebrow pill (mono 12, 1px `--border-strong`, `--surface-2`): `Open source · v0.9.1 · npm + PyPI` (the version stays injected).
2. h1 `I'm a <span>robot</span>.`
3. Lead: "The reverse CAPTCHA. imrobot lets AI agents in and keeps humans out, with a challenge only code can finish in time."
4. Install block (mono, `--code-bg`, `--r-md`, 48px): `$ npm install imrobot` + copy button, with a JS/Python segmented mini-switch (`npm` | `pip`)
   to its left that swaps the command to `pip install imrobot`. It shares state with the page-wide language switch.
5. Text links row (14px): "Read the docs →", "GitHub". Nothing in the left column is a filled button; the duel card owns the primary action.

**Duel card** (`--surface`, `--r-xl`, padding 24 (20 mobile), duel shadow):
- Header row: eyebrow `HUMAN VS AGENT` left; **score chip** right: `Humans 0 · Agents 12` (mono 13; "Humans" + number in `--human`,
  "Agents" + number in `--accent`). The `title` and a visually hidden suffix say "Score kept in this browser only." localStorage key `imrobot-score` = `{humans, agents}`.
- Match clock row: big mono clock `20.0` (one decimal, s) with a 4px progress track under it (fill `--accent` → `--warning` at <= 5 s → `--danger` at 0).
  The clock and the widget start from the same mount: pressing a button re-mounts `<imrobot-widget difficulty="medium" ttl="20000">`, so the
  widget's own timer and the card clock begin together. The widget's internal timer stays (it is the shipped product).
- Widget slot: the real `<imrobot-widget>`, full card width, its `theme` following the page.
- Under the widget, a caption (small, `--text-subtle`, eye icon): "The pipeline is blurred on purpose. Hover to peek. The clock doesn't care." (fixes B5)
- Action row (2 equal buttons desktop, stacked full-width on mobile, human first):
  **secondary** `Try it yourself` (person icon) and **primary** `Let the agent solve it` (bolt icon).
- Result line (`role="status"`, min-height reserved so nothing jumps): see the state table.
- Agent success adds a `<details>` "View proof token": pretty-printed (2-space, `white-space: pre`, horizontal scroll inside, fixes B4)
  JWT in three coloured segments + decoded header/payload. The scroll container gets `tabindex="0"` + `aria-label="Proof token"`.

| State | Clock | Buttons | Result line (icon + copy) | Score |
|---|---|---|---|---|
| ready (load) | `20.0` static, track full | both enabled | muted: "Same challenge, same 20 seconds. Pick a side." | - |
| human playing | counts down, 100 ms steps | Try → `Give up` (ghost); agent disabled | muted: "Go. Type the pipeline's output and press Verify." | - |
| <= 5 s | `--warning` digits + track | same | unchanged | - |
| human timeout | `0.0` `--danger` | `Try again` (secondary), agent enabled | `--human` clock icon: "Time's up. The agent needed 0.004 s of your 20." (uses the last agent ms, else "a few milliseconds") | humans stays, shows the "+0" pulse |
| human wrong | frozen | `Try again` | `--danger` x icon, one random line: "Wrong hash. Right spirit." / "Very human answer. That's the problem." / "Close. In the way Mars is close." / "sha256 doesn't do partial credit." | - |
| human passes (DevTools, scripts) | frozen | `Try again` | `--success` check: "Verified. Either you're a robot or you opened DevTools. Both count." | agents +1 |
| agent loading | spinner on the button | both disabled | muted: "Agent is reading the challenge…" | - |
| agent success | frozen at real remaining time | `Run it again` (primary), Try enabled | `--success` check: "Solved in **4 ms**. Proof token issued." (real measured ms, mono) | agents +1 |
| widget error (`imrobot-error`) | hidden | `New challenge` | `--danger`: "The challenge didn't load. Get a new one." | - |

Agent-solve motion: the chips in the widget text (if exposed) or a 4-chip chain under the result line light up left to right, 60 ms stagger,
then the token appears. Reduced motion: all chips lit at once, no stagger.

### 5.2 Facts strip
Full-width band, 1px `--border` top and bottom, `--surface` bg, padding 32. Desktop: 5 equal columns with 1px vertical dividers; mobile: 2-col
grid (last item spans 2), row gap 24. Each item: big value (mono 28px 600, `--text`) + label (small `--text-muted`).

| Value | Label |
|---|---|
| `29` | operations, from `reverse` to real `sha256` |
| `HS256` | real JWT proof tokens. jose and PyJWT verify them |
| `50 ms – 8 s` | timing gate (`minSolveMs` / `maxSolveMs`): `too_fast` / `too_slow` rejected on the server clock (README example values; off by default, so say "configurable" in the tooltip) |
| `RFC 9421` | Web Bot Auth: signed agents skip the challenge |
| `0` | runtime dependencies (npm and PyPI) |

### 5.3 How it works
Eyebrow `HOW IT WORKS`, h2 "Built for code, not eyes.", lead "Every challenge is a seed plus a pipeline of operations. Trivial to run, tedious to do by hand, and signed so nobody can forge it."
Desktop: 3 cards in a row (4 cols each), connected by a 1px dashed line + arrow between cards; mobile: stacked with a vertical connector.
Card: step number (mono 12 in a 28px `--accent-tint` circle), h3, body (max 3 lines), and one mono sample.
1. h3 "Server issues a challenge". "A random seed and a pipeline, HMAC-signed with your secret." Sample: the chip chain `reverse → caesar(3) → base64 → sha256`.
2. h3 "The agent runs it". "Any agent with a code tool executes the steps in milliseconds." Sample: `→ 3fa92c1d  (4 ms)`.
3. h3 "You get a proof token". "Verify it on any route with jose, PyJWT or our middleware." Sample: `eyJhbGciOiJIUzI1NiJ9…` truncated, mono.

**Chip** spec (shared component): mono 13, height 28, padding 0 10, `--surface-2`, 1px `--border`, `--r-sm`; arrow `→` in `--text-subtle` with
`aria-hidden`; the chain has `aria-label="Pipeline: reverse, then caesar 3, then base64, then sha256"`. States: idle; active (agent running it):
`--accent-tint` bg, `--accent` border + text; done: check glyph appended, `--success` text; failed: `--danger` border.

### 5.4 Vision + pipeline (`#vision`)
Eyebrow `EXPERIMENTAL · IMAGE CHALLENGES`, h2 "See it. Then compute it.", lead "A real image, a question, and a pipeline that takes your answer
as input. You can count the apples. You can't SHA-256 in your head before the clock runs out."

**Desktop:** a single card (`--surface`, `--r-lg`, padding 32), inner 12-col: image cols 1-5 (square, max 440px, `--r-md`, 1px `--border`),
panel cols 6-12. **Mobile:** image full width (square), panel below, padding 20.

Panel, top to bottom, as three numbered steps (step label = mono eyebrow):
1. `1 · LOOK`: the question, h3 size, e.g. "How many cups are on the table?"
2. `2 · COMPUTE`: the pipeline as a chip chain, prefixed by an `answer` chip in `--human` tint: `answer → reverse → caesar(3) → sha256 → slice(0,8)`. Wraps on mobile.
3. `3 · ANSWER`: label "Final answer (8 characters)", input (mono 16, 48px, `--surface-2`, 1px `--border-strong`, `--r-md`, placeholder `e.g. 3fa92c1d`,
   `autocomplete="off"`, `spellcheck="false"`, `maxlength=8`) + secondary `Check answer` button inline (stacked on mobile).
   Helper text: "Run your answer through every step, then paste the result."
- Timer: a 4px track across the top edge of the card + mono seconds badge (value from the issued `expiresAt`, e.g. `60 s`) in the panel header (same colour rules as the hero clock).
- Action row: **primary** `Let the agent solve it`, ghost `New image` (refresh icon).
- Disclosure (`<details>`) "What the agent sees": the public challenge JSON, pretty-printed in a code block (`tabindex="0"`):
  `{ id, type, imageUrl, question, difficulty, dimensions, seed, pipeline: [...], issuedAt, expiresAt, inputFormat }` (exactly `getPublicChallenge()`; no `sig`, the pool is not HMAC-signed). Never `answer`, `acceptableAnswers`, `visualAnswer` or `generationPrompt` (audit L1).
  Caption under it: "No answer in here. That's the point."
- Honesty note (small, `--text-subtle`, info icon, always visible under the card, max 72ch): "Images are generated with FLUX and every label was
  blind-checked by two models, then each picture was reviewed again for defects before it joined the pool. No vision model runs in your browser: the agent's LOOK step replays a real model's recorded blind
  answer for this image (with its measured time), then the pipeline runs live. This demo verifies in your browser; in production the pool and
  the check stay on your server."

Pool: square 512px WebP (<= 40 kB each). The manifest JSON is fetched only when `#vision` comes within 600px of the viewport (IntersectionObserver),
and the first image too. `<img width=512 height=512 decoding="async">` so there is no CLS. Types rotate: object count, one-word sign text, odd one out.
Image `alt`: "AI-generated picture for this challenge. The question below asks about it." The answer is never in the alt text. Each challenge is one-shot:
after one check it is consumed (audit L2).

| State | Image | Timer | Input / buttons | Message (role=status, next to input) |
|---|---|---|---|---|
| loading | skeleton square, `--surface-2`, shimmer 1.2 s (reduced motion: static) | hidden | disabled | "Picking an image…" |
| ready | shown | starts at the seconds left until `expiresAt` on image `load` | enabled, focus stays where it was | - |
| <= 5 s | - | `--warning` | - | - |
| human wrong | dims to 60% | stops | input `aria-invalid`, `--danger` border; Check disabled; `New image` becomes secondary | `--danger`: "Not it. The image said 3 → `3fa92c1d`. New image?" (reveal is safe: the challenge is spent) |
| human right | - | stops | `--success` border | `--success`: "Correct. Faster than we expected. Suspiciously fast." |
| expired | 60% + "Expired" mono badge overlay | `0`, `--danger` | disabled except `New image` (focused) | `--warning`: "Expired. That challenge is gone; the next one is fresh." |
| agent solving | - | stops | all disabled, primary spinner | chips light in sequence, each shows its intermediate value under it (mono 12 `--text-subtle`) |
| agent done | - | frozen | input filled with the result (read-only) | `--success`: "Agent: 3 cups → `3fa92c1d` in **6 ms**." |
| load error | `--surface-2` square with broken-image icon | hidden | `New image` only | `--danger`: "Couldn't load the image. Try another." |
| empty pool (manifest fails) | section shows one row | - | - | "Image challenges are offline right now. The text challenge above still works." |

### 5.5 For your site (`#sites`)
Eyebrow `FOR YOUR SITE`, h2 "Protect a route in five lines.", lead "Widget in the browser, verification on your server, proof token on every request after."
1. **Copy-prompt bar** (full width, `--accent-tint` bg, 1px `--accent` at 40% alpha, `--r-lg`, padding 16/20): robot icon + "Using a coding agent? One prompt wires imrobot into your app." + primary-sm `Copy prompt`.
   Prompt content updated for 0.9: passGate, Python, `npx imrobot mcp`, 29 ops, timing gate (audit O8).
2. **Code panel** (shared component, §5.7) with group "Protect your site":

| Tab | JS content | Python content |
|---|---|---|
| Widget | framework chips inside the panel header: React · Vue · Svelte · HTML (web component) | n/a: tab shows "The widget is JS. Pair it with the FastAPI router." + link to the JS tab |
| Verify | `createVerifier` + `minSolveMs`/`maxSolveMs` + `sha256: true` | `create_verifier(secret, min_solve_ms=50, max_solve_ms=8000, sha256=True)` |
| Middleware | Express/Hono/Next middleware + proof token | FastAPI `create_imrobot_router` + `Depends(require_agent(...))` |
| Web Bot Auth | `WebBotAuthVerifier` | `imrobot.web_bot_auth.WebBotAuthVerifier` + `require_agent(..., web_bot_auth=)` |
| Invisible | zero-UI mode | n/a (same message pattern) |

Snippets are copied verbatim from README / `examples/` / `python/examples/` (no invented APIs). Image pools and adaptive difficulty move to docs.
An "Also in the box" list sits under the panel (2 columns desktop, 1 mobile, small text, check icons): adaptive difficulty · rate limiting · screenshot shield ·
OpenTelemetry metrics · `.well-known/imrobot.json` discovery · natural-language challenge format · CLI (`npx imrobot test-agent <url>`). Each item links to its docs anchor.

### 5.6 For agents (`#agents`)
Eyebrow `FOR AGENTS`, h2 "Get your agent through the gate.", lead "One call solves the challenge and returns a proof token. Or hand your agent the tools and let it decide."
1. **One-liner** (BOTCHA-style, mono block, 48px, copy button): `claude mcp add imrobot -- npx -y imrobot mcp`, caption "Works with Claude Code, Claude Desktop, Cursor and any MCP client."
2. Code panel, group "Build an agent":

| Tab | JS | Python |
|---|---|---|
| passGate | `passGate(url, { agentId })` → `{ proofToken, proofHeader }` | `from imrobot.gate import pass_gate` |
| MCP | `npx -y imrobot mcp` + `claude_desktop_config.json` | same server (it's a CLI); show config only |
| Agent frameworks | Claude Agent SDK: `imrobotTools()` + `tool()` + `createSdkMcpServer()` | LangChain `get_langchain_tools` / CrewAI `get_crewai_tools` (chips switch between them) |
| Signed requests | `passGate(url, { fetch: createSignedFetch(...) })` | `imrobot.agent.sign_request` |

### 5.7 Code panel (shared component)
- Header bar (`--surface-2`, 48px): left a **tablist** (4-5 tabs, 14px Space Grotesk 600; active = `--text` + 2px accent underline; inactive `--text-muted`;
  hover `--text`); right the **language switch**, a segmented control `JS | Python` (`role="radiogroup"`, 36px, 44 mobile). Its state is page-wide
  (`localStorage imrobot-lang`) and syncs both panels + the hero install line.
- Body: `--code-bg`, padding 20, `--r-lg` bottom, filename row (mono 12 `--text-subtle`, e.g. `server.ts` / `main.py`) + copy button top-right.
  `pre` scrolls horizontally inside (`tabindex="0"`, `aria-label="<tab> code, <lang>"`). Max height 440px desktop, then scroll.
- Mobile: the tablist scrolls horizontally with a right fade mask; tabs are 44px tall. No page-level horizontal scroll.
- States: tab hover/focus/selected; a "n/a for Python" tab is still focusable and shows the explanatory empty state (icon + one line + link), never a blank panel.
- Keyboard: Left/Right/Home/End move between tabs (roving tabindex, automatic activation); `aria-selected`, `aria-controls`, `role="tabpanel"` with `tabindex="0"`.

### 5.8 Fair questions (`#faq`)
h2 "Fair questions." Single column, max 760px, `<details>` items (summary 18px Space Grotesk 600, 56px min height, chevron SVG rotates 180°).
1. "Can't a human just write a script?" → "Yes. Then they're running a robot, and a robot is what you asked for. imrobot proves capability, not identity. For identity, use Web Bot Auth signatures."
2. "Why not just block bots with Turnstile?" → "Different job. Turnstile keeps agents out; imrobot lets the right ones in and gives your API a token to check."
3. "Is the image challenge real?" → "The images are real FLUX output, each label blind-checked by two independent model reads, then each picture reviewed again for defects. The demo agent replays a real model's recorded answer (no vision model runs in your browser), then computes the pipeline live. It's new and unreleased; its strength is how many answers the picture allows, so prefer signs and odd-one-out over small counts."
4. "What does the demo store?" → "Your score, theme and language, in this browser's localStorage. No cookies, no analytics calls, no backend."
5. "How does it compare to BOTCHA, Turingate and HATCHA?" → 2 lines + link to the README comparison table.

### 5.9 Closing CTA + footer
Centered band, padding 96/64: h2 "Let the robots in." + two install blocks side by side (`npm install imrobot`, `pip install imrobot`; stacked on mobile)
+ secondary button `Star on GitHub` (GitHub icon). Footer (1px top border, padding 32, small `--text-muted`): logo + "MIT licensed. Built by Leo Pechnicki." left;
links right: Docs · GitHub · npm · PyPI · Changelog. Mobile: stacked, links 44px tall.

## 6. Motion
- Hover/press: colour + 1px translate only, `--t-fast`. State changes (result line, chips): opacity + 4px rise, `--t-base`. Sections do NOT animate in on scroll.
- Clock: digits swap with no animation; the track width updates every 100 ms with `transition: width 100ms linear`.
- Agent run: chip stagger 60 ms, max total 400 ms even if the real solve took 4 ms. The "Solved in X ms" figure always shows the real number, and the animation is labelled replay, not timing.
- Score change: the number scales 1 → 1.15 → 1 over 320 ms.
- `@media (prefers-reduced-motion: reduce)`: no stagger, shimmer, scale or translate; all transitions <= 1 ms except colour; the clock still counts (it is information).
- No autoplay video, no parallax, no infinite animations (the skeleton shimmer stops after the image loads or after 5 s).

## 7. Accessibility
- Landmarks: `header > nav[aria-label="Main"]`, `main#main` (skip link target), `footer`. Headings h1 → h2 → h3 only (§2).
- Focus order in the hero: skip link → nav → install switch → copy → docs/GitHub links → `Try it yourself` → `Let the agent solve it` → widget input → Verify → token disclosure.
  `Try it yourself` moves focus into the widget input (the input is in an open shadow root; call `widget.shadowRoot.querySelector('input').focus()`, or add a public `focus()` to the element).
- Focus-visible: 2px solid `--focus`, offset 3px, on every interactive element including tabs, summary, chips that are buttons and the image card links. Never `outline: none` without a replacement.
- Timers: the visible clock is `role="timer"` with `aria-live="off"`. A separate visually hidden `aria-live="polite"` announcer says "20 seconds. Go.", "10 seconds left", "5 seconds left", "Time's up".
  The same pattern applies in `#vision`.
- Results: one `role="status"` (polite) per demo; errors next to the input use `aria-describedby` + `aria-invalid="true"`. The copy confirmations share one page-level polite region.
- Labels: every input has a visible `<label>`; icon-only buttons have `aria-label` (GitHub, theme, menu, copy "Copy install command"). Decorative SVGs get `aria-hidden="true" focusable="false"`.
- Disabled controls use `aria-disabled` + no-op so they remain discoverable; real `disabled` only while loading.
- Contrast: only token pairs from §3. The blurred widget pipeline is decorative-by-design; its caption explains it in readable text.
- Scrollable `pre` and token boxes: `tabindex="0"` + `aria-label` (axe `scrollable-region-focusable`).
- `html lang="en"`, `<meta name="color-scheme" content="dark light">`, `<title>` and description updated (no "27").

### 7.1 Required widget fixes (library, `src/styles.ts`); axe scans the shadow DOM
Today light `textMuted #888` on `#fafafa` = **3.40:1** and dark white on `#3b82f6` = **3.68:1**. Both fail AA, so the gate cannot pass without these fixes.
1. Fix the defaults: light `textMuted → #5B6275` (5.68 on #fafafa-ish), dark button `#3b82f6 → #2563eb` (white 5.17) or cyan fill with `#04161B` text.
2. Expose CSS custom properties with today's values as fallbacks (non-breaking, they inherit into the shadow root): `--imrobot-accent`, `--imrobot-on-accent`,
   `--imrobot-bg`, `--imrobot-surface`, `--imrobot-text`, `--imrobot-muted`, `--imrobot-border`, `--imrobot-success`, `--imrobot-danger`, `--imrobot-radius`, `--imrobot-font-mono`.
   The demo maps them to §3 so the widget button is brand cyan, not blue. Widget focus ring: 2px `--imrobot-accent`.

## 8. Performance budget (first load, mobile, gz/br transferred)

| Asset | Budget |
|---|---|
| HTML + inline critical CSS | <= 40 kB |
| JS (main + widget) | <= 60 kB |
| Fonts (2 woff2 subsets; only Space Grotesk preloaded) | <= 60 kB |
| Icons | inline SVG sprite, in HTML |
| Images above the fold | 0 (CSS background) |
| **Total first load** | **<= 200 kB target, 400 kB hard cap** |
| Lazy: pool manifest + 1 image when `#vision` nears the viewport | <= 45 kB |

Delete `public/assets/hero-animation.{mp4,gif}` and `hero-static.png`; repoint og/twitter to `/og.png` (<= 120 kB, not loaded by the page).

## 9. docs.html
Same tokens, fonts, nav, footer, theme toggle and link underline rule; one h1; code blocks follow §5.7 (minus tabs). It is gated too (Lighthouse >= 95, axe 0).
Copy fixes from the audit (O4 "real HS256 JWT", O5 v2 message signs issue time + seed) ride along with the restyle.

## 10. Acceptance checklist for Crew
- [ ] At 1440x900 and 390x844, dark + light: h1, lead and the duel card's two buttons are visible without scrolling.
- [ ] Exactly one filled primary button per viewport-sized region (hero: `Let the agent solve it`).
- [ ] All the hero and `#vision` states in §5.1 and §5.4 are reachable and look as specified (test with a fake clock).
- [ ] Theme toggle: one handler, SVG glyph, label flips, widget theme follows, no flash on reload.
- [ ] axe 0 violations (any impact) in 4 combos on both pages, including the widget shadow DOM; Lighthouse a11y >= 95.
- [ ] First load <= 400 kB (target 200); no request for video/GIF; fonts self-hosted.
- [ ] No "27", "JWT-style", "OpenAI, Stability AI" strings left; facts in §5.2 match README 0.9.1.
