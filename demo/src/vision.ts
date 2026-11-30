/**
 * #vision card (DESIGN 5.4): a real pool image + pipeline mode (since 1.0.0).
 * Loaded lazily by main.ts when the section nears the viewport.
 *
 * The pool runs in the browser for this demo only: in production the pool and
 * the check stay on the server and the client gets toPublicChallenge(c).
 */
import {
  ImageChallengePool,
  solveImageChallenge,
  toPublicChallenge,
  type ImageChallenge,
  type ImageChallengeType,
} from 'imrobot/core'
import { opChips, renderChain, replayChain, setChip } from './chips'
import { escapeHtml, fmtMs } from './format'
import { highlight } from './highlight'

/** One entry of demo/src/image-pool.json (owned by the pool pipeline, not this file). */
export interface PoolEntry {
  id: string
  type: ImageChallengeType
  question: string
  answer: string
  acceptableAnswers?: string[]
  /** `/pool/<opaque>.webp` */
  file: string
  width: number
  height: number
  /** A real model's blind answer for this image, replayed as the agent's LOOK step. */
  recorded: { model: string; answer: string; seconds: number }
}

type State = 'loading' | 'ready' | 'wrong' | 'right' | 'expired' | 'agent' | 'agent-done' | 'error'

const OFFLINE = 'Image challenges are offline right now. The text challenge above still works.'

const isDim = (n: unknown): boolean =>
  Number.isInteger(n) && (n as number) > 0 && (n as number) <= 4096

// The manifest is our own build input, but nothing from it reaches the DOM unchecked.
const isEntry = (e: unknown): e is PoolEntry => {
  const x = e as PoolEntry
  return (
    !!x &&
    typeof x.file === 'string' &&
    /^\/pool\/[0-9a-f]{12}\.webp$/.test(x.file) &&
    typeof x.question === 'string' &&
    typeof x.answer === 'string' &&
    (x.acceptableAnswers === undefined ||
      (Array.isArray(x.acceptableAnswers) &&
        x.acceptableAnswers.every((a) => typeof a === 'string'))) &&
    isDim(x.width) &&
    isDim(x.height) &&
    !!x.recorded &&
    typeof x.recorded.answer === 'string' &&
    typeof x.recorded.model === 'string' &&
    typeof x.recorded.seconds === 'number' &&
    Number.isFinite(x.recorded.seconds) &&
    x.recorded.seconds >= 0
  )
}

export function showOffline(section: HTMLElement): void {
  const card = section.querySelector('.vision-card')
  const row = document.createElement('p')
  row.className = 'vision-offline'
  row.setAttribute('role', 'status')
  row.textContent = OFFLINE
  if (card) card.replaceWith(row)
  section.querySelector('#vision-announce')?.remove()
}

export async function startVision(section: HTMLElement, manifest: unknown): Promise<void> {
  const entries = Array.isArray(manifest) ? manifest.filter(isEntry) : []
  if (!entries.length) return showOffline(section)

  const byFile = new Map(entries.map((e) => [e.file, e]))
  let pool: ImageChallengePool
  try {
    pool = new ImageChallengePool({
      provider: {
        type: 'static',
        images: entries.map((e) => ({
          imageUrl: e.file,
          type: e.type,
          question: e.question,
          answer: e.answer,
          acceptableAnswers: e.acceptableAnswers,
          dimensions: { width: e.width, height: e.height },
        })),
      },
      pipeline: true,
      maxAttempts: 1,
    })
    await pool.initialize()
  } catch {
    return showOffline(section)
  }

  const q = <T extends HTMLElement = HTMLElement>(id: string) =>
    section.querySelector<T>(`#${id}`) as T
  const card = q('vision-card')
  const img = q<HTMLImageElement>('vision-img')
  const fill = q('vision-fill')
  const secs = q('vision-secs')
  const question = q('vision-question')
  const recorded = q('vision-recorded')
  const chain = q('vision-chain')
  const input = q<HTMLInputElement>('vision-input')
  const check = q<HTMLButtonElement>('vision-check')
  const msg = q('vision-msg')
  const agentBtn = q<HTMLButtonElement>('vision-agent')
  const newBtn = q<HTMLButtonElement>('vision-new')
  const json = q('vision-json')
  const announcer = q('vision-announce')

  let state: State = 'loading'
  let current: { c: ImageChallenge; entry: PoolEntry } | null = null
  let ticker = 0
  let inView = false
  let spoken = new Set<number>()
  let chips: HTMLElement[] = []

  const announce = (text: string) => {
    if (inView && announcer) announcer.textContent = text
  }
  const off = (btn: HTMLElement, v: boolean) => btn.setAttribute('aria-disabled', String(v))
  const isOff = (btn: HTMLElement) =>
    btn.getAttribute('aria-disabled') === 'true' || (btn as HTMLButtonElement).disabled

  function say(tone: 'muted' | 'success' | 'danger' | 'warning' | '', html: string) {
    msg.dataset.tone = tone
    msg.innerHTML = html
  }

  function setState(next: State) {
    state = next
    card.dataset.state = next
    const live = next === 'ready'
    input.disabled = next === 'loading'
    input.readOnly = !live
    off(check, !live)
    off(agentBtn, !live)
    agentBtn.disabled = next === 'agent'
    if (next === 'agent') agentBtn.setAttribute('aria-busy', 'true')
    else agentBtn.removeAttribute('aria-busy')
    off(newBtn, next === 'agent' || next === 'loading')
    // After a spent challenge, "New image" is the next step: promote it.
    const promote = next === 'wrong' || next === 'expired' || next === 'error'
    newBtn.classList.toggle('btn-secondary', promote)
    newBtn.classList.toggle('btn-ghost', !promote)
    if (next === 'wrong') input.setAttribute('aria-invalid', 'true')
    else input.removeAttribute('aria-invalid')
  }

  // ---- timer: every value derives from the issued expiresAt ----
  function stopTimer() {
    window.clearInterval(ticker)
    ticker = 0
  }
  function renderTimer() {
    if (!current) return
    const { issuedAt = Date.now(), expiresAt = Date.now() } = current.c
    const remaining = Math.max(0, expiresAt - Date.now())
    const s = Math.ceil(remaining / 1000)
    secs.textContent = `${s} s`
    secs.setAttribute('aria-label', `${s} seconds left`)
    fill.style.width = `${(remaining / Math.max(1, expiresAt - issuedAt)) * 100}%`
    const level = remaining <= 0 ? 'zero' : remaining <= 5000 ? 'warn' : 'ok'
    secs.dataset.level = level
    fill.dataset.level = level
    for (const mark of [10, 5]) {
      if (s === mark && !spoken.has(mark)) {
        spoken.add(mark)
        announce(`${mark} seconds left`)
      }
    }
    if (remaining <= 0) expire()
  }
  function startTimer() {
    stopTimer()
    spoken = new Set()
    renderTimer()
    ticker = window.setInterval(renderTimer, 250)
  }

  function expire() {
    stopTimer()
    if (state !== 'ready') return
    setState('expired')
    say('warning', 'Expired. That challenge is gone; the next one is fresh.')
    announce("Time's up")
    if (card.contains(document.activeElement)) newBtn.focus()
  }

  // ---- issue -----------------------------------------------------------------
  function issue() {
    stopTimer()
    const c = pool.getChallenge()
    const entry = c ? byFile.get(c.imageUrl) : undefined
    if (!c || !entry || !c.pipeline || c.expiresAt === undefined) return showOffline(section)
    current = { c, entry }
    setState('loading')
    say('muted', 'Picking an image…')
    recorded.hidden = true
    input.value = ''
    question.textContent = c.question
    question.removeAttribute('data-placeholder')
    chips = renderChain(chain, [
      { label: 'answer', spoken: 'your answer', human: true },
      ...opChips(c.pipeline),
    ])
    json.innerHTML = highlight(JSON.stringify(toPublicChallenge(c), null, 2), 'json')
    secs.textContent = ''
    fill.style.width = '100%'
    img.hidden = true
    img.width = entry.width
    img.height = entry.height
    img.onload = () => {
      if (current?.c !== c) return
      img.hidden = false
      setState('ready')
      say('', '')
      startTimer()
      announce(`${Math.ceil((c.expiresAt! - Date.now()) / 1000)} seconds. Go.`)
    }
    img.onerror = () => {
      if (current?.c !== c) return
      setState('error')
      say('danger', "Couldn't load the image. Try another.")
    }
    img.src = entry.file
  }

  // ---- human check --------------------------------------------------------------
  function onCheck() {
    if (isOff(check) || !current || state !== 'ready') return
    const value = input.value.trim()
    if (!value) {
      // An empty submission would spend the one attempt; ask instead.
      say('danger', 'Type the 8-character result first.')
      input.focus()
      return
    }
    stopTimer()
    const { c } = current
    if (pool.verifyAnswer(c.id, value)) {
      setState('right')
      say('success', 'Correct. Faster than we expected. Suspiciously fast.')
    } else {
      setState('wrong')
      say(
        'danger',
        `Not it. The image said ${escapeHtml(c.visualAnswer ?? '?')} → <code>${escapeHtml(c.answer)}</code>. New image?`,
      )
    }
  }

  // ---- agent: recorded LOOK, live COMPUTE, real verify ----------------------------
  async function onAgent() {
    if (isOff(agentBtn) || !current || state !== 'ready') return
    stopTimer()
    setState('agent')
    const { c, entry } = current
    const seen = entry.recorded.answer
    recorded.hidden = false
    recorded.innerHTML =
      `Agent saw <strong>${escapeHtml(seen)}</strong> ` +
      `<span class="recorded-tag">recorded: ${escapeHtml(entry.recorded.model)}, ${escapeHtml(entry.recorded.seconds.toFixed(1))} s</span>`

    const pub = toPublicChallenge(c)
    const t0 = performance.now()
    const out = solveImageChallenge(pub, seen)
    const ms = performance.now() - t0

    // Intermediate values for the chips (computed after timing, for display only).
    const ops = pub.pipeline ?? []
    const values = [
      seen,
      ...ops.map((_: unknown, i: number) =>
        solveImageChallenge({ seed: pub.seed, pipeline: ops.slice(0, i + 1) }, seen),
      ),
    ]
    chips.forEach((chip) => setChip(chip, 'idle', ''))
    await replayChain(chips, values)

    input.value = out
    const ok = pool.verifyAnswer(c.id, out)
    setState('agent-done')
    if (ok) {
      say(
        'success',
        `Agent: ${escapeHtml(seen)} → <code>${escapeHtml(out)}</code>, pipeline in <strong class="num">${fmtMs(ms)}</strong>.`,
      )
    } else {
      const last = chips[chips.length - 1]
      if (last) setChip(last, 'failed')
      say(
        'danger',
        `The recorded answer did not verify for this image (<code>${escapeHtml(out)}</code>).`,
      )
    }
  }

  check.addEventListener('click', onCheck)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onCheck()
  })
  agentBtn.addEventListener('click', () => void onAgent())
  newBtn.addEventListener('click', () => {
    if (isOff(newBtn)) return
    issue()
  })

  // Issue the first challenge only when the card is really on screen, so the
  // clock doesn't burn while nobody is looking.
  let started = false
  const io = new IntersectionObserver(
    (list) => {
      inView = list.some((e) => e.isIntersecting)
      if (inView && !started) {
        started = true
        issue()
      }
    },
    { threshold: 0.3 },
  )
  io.observe(card)
}
