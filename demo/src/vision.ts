/**
 * #vision card (DESIGN 5.4): real pool images + pipeline mode (since 1.0.0).
 * Loaded lazily by main.ts when the section nears the viewport.
 *
 * Since 1.1.0 the pool and the check live on the server (api/vision.js, source
 * demo/server/vision-api.ts). This file only ever sees the public challenge:
 * one-time image links, the questions, seed, pipeline and expiry. No answers.
 * A challenge takes one answer; after that it is spent. Each image response
 * carries a receipt; the answer goes back with all of them (no receipt, no check).
 */
import { solveImageChallenge, type Operation } from 'imrobot/core'
import { opChips, renderChain, replayChain, setChip } from './chips'
import { escapeHtml, fmtMs } from './format'
import { highlight } from './highlight'

const API = '/api/vision'

/** One image of an issued challenge, as the server sends it. */
interface PublicImage {
  src: string
  width: number
  height: number
  question: string
  /** Showcase replays only: a real model's recorded blind answer. */
  recorded?: { model: string; answer: string; seconds: number }
}

/** The public challenge (GET /api/vision?op=challenge | replay). */
interface PublicChallenge {
  kind: 'live' | 'replay'
  token: string
  seed: string
  pipeline: Operation[]
  issuedAt: number
  expiresAt: number
  inputFormat: string
  images: PublicImage[]
}

type VerifyReply = { ok: true; kind: string; elapsedMs: number } | { ok: false; reason: string }

type State = 'loading' | 'ready' | 'wrong' | 'right' | 'expired' | 'agent' | 'agent-done' | 'error'

const OFFLINE = 'Image challenges are offline right now. The text challenge above still works.'

const isDim = (n: unknown): boolean =>
  Number.isInteger(n) && (n as number) > 0 && (n as number) <= 4096

// Server output, but nothing from it reaches the DOM unchecked.
const isImage = (x: unknown): x is PublicImage => {
  const i = x as PublicImage
  return (
    !!i &&
    typeof i.src === 'string' &&
    /^\/api\/vision\?op=image&t=[A-Za-z0-9_-]+$/.test(i.src) &&
    typeof i.question === 'string' &&
    isDim(i.width) &&
    isDim(i.height) &&
    (i.recorded === undefined ||
      (typeof i.recorded.answer === 'string' &&
        typeof i.recorded.model === 'string' &&
        Number.isFinite(i.recorded.seconds)))
  )
}
const isChallenge = (x: unknown): x is PublicChallenge => {
  const c = x as PublicChallenge
  return (
    !!c &&
    (c.kind === 'live' || c.kind === 'replay') &&
    typeof c.token === 'string' &&
    typeof c.seed === 'string' &&
    Array.isArray(c.pipeline) &&
    Number.isFinite(c.issuedAt) &&
    Number.isFinite(c.expiresAt) &&
    c.expiresAt > c.issuedAt &&
    Array.isArray(c.images) &&
    c.images.length > 0 &&
    c.images.length <= 4 &&
    c.images.every(isImage)
  )
}

async function fetchChallenge(
  op: 'challenge' | 'replay',
): Promise<PublicChallenge | 'throttled' | null> {
  try {
    const res = await fetch(`${API}?op=${op}`, { cache: 'no-store' })
    if (res.status === 429) return 'throttled'
    if (!res.ok) return null
    const data = (await res.json()) as unknown
    return isChallenge(data) ? data : null
  } catch {
    return null
  }
}

async function postVerify(token: string, answer: string, receipts: string[]): Promise<VerifyReply> {
  try {
    const res = await fetch(`${API}?op=verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, answer, receipts }),
    })
    if (res.status === 429) return { ok: false, reason: 'throttled' }
    const data = (await res.json()) as VerifyReply
    return data && typeof data.ok === 'boolean' ? data : { ok: false, reason: 'network' }
  } catch {
    // Unknown whether the server saw it (and spent the challenge): say so.
    return { ok: false, reason: 'network' }
  }
}

const NOT_OK: Record<string, string> = {
  wrong: 'Not it. That challenge is spent (one try each), so take new images.',
  used: 'That challenge was already answered. Take new images.',
  expired: 'Expired. That challenge is gone; the next one is fresh.',
  invalid: 'Our server no longer knows that challenge. Take new images.',
  unseen: 'Our server never served those images to this page. Take new images.',
  throttled: 'Easy, robot. Too many tries from here; wait a minute.',
  network: "Couldn't reach our server, so that answer may not have counted. Take new images.",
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

/** What the agent panel shows: the public challenge, token shortened. */
function publicView(c: PublicChallenge) {
  return {
    token: `${c.token.slice(0, 16)}…`,
    images: c.images.map(({ src, width, height, question }) => ({
      src: `${src.slice(0, 40)}…`,
      width,
      height,
      question,
    })),
    seed: c.seed,
    pipeline: c.pipeline,
    issuedAt: c.issuedAt,
    expiresAt: c.expiresAt,
    inputFormat: c.inputFormat,
  }
}

export async function startVision(section: HTMLElement): Promise<void> {
  const q = <T extends HTMLElement = HTMLElement>(id: string) =>
    section.querySelector<T>(`#${id}`) as T
  const card = q('vision-card')
  const img = q<HTMLImageElement>('vision-img')
  const frameNum = q('vision-frame-num')
  const thumbs = q('vision-thumbs')
  const fill = q('vision-fill')
  const secs = q('vision-secs')
  const question = q('vision-question')
  const qlist = q('vision-qlist')
  const chain = q('vision-chain')
  const input = q<HTMLInputElement>('vision-input')
  const check = q<HTMLButtonElement>('vision-check')
  const msg = q('vision-msg')
  const agentBtn = q<HTMLButtonElement>('vision-agent')
  const newBtn = q<HTMLButtonElement>('vision-new')
  const json = q('vision-json')
  const announcer = q('vision-announce')
  if (!card || !img || !thumbs || !qlist || !input || !check || !agentBtn || !newBtn) {
    return showOffline(section)
  }

  let state: State = 'loading'
  let current: {
    c: PublicChallenge
    deadline: number
    total: number
    receipts: string[]
  } | null = null
  let selected = 0
  let ticker = 0
  let inView = false
  let spoken = new Set<number>()
  let chips: HTMLElement[] = []
  let seq = 0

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
    off(agentBtn, next === 'agent' || next === 'loading')
    agentBtn.disabled = next === 'agent'
    if (next === 'agent') agentBtn.setAttribute('aria-busy', 'true')
    else agentBtn.removeAttribute('aria-busy')
    off(newBtn, next === 'agent' || next === 'loading')
    // After a spent challenge, "New images" is the next step: promote it.
    const promote = next === 'wrong' || next === 'expired' || next === 'error'
    newBtn.classList.toggle('btn-secondary', promote)
    newBtn.classList.toggle('btn-ghost', !promote)
    if (next === 'wrong') input.setAttribute('aria-invalid', 'true')
    else input.removeAttribute('aria-invalid')
  }

  // ---- timer: local deadline = receipt time + the issued lifetime ----------
  function stopTimer() {
    window.clearInterval(ticker)
    ticker = 0
  }
  function renderTimer() {
    if (!current) return
    const remaining = Math.max(0, current.deadline - Date.now())
    const s = Math.ceil(remaining / 1000)
    secs.textContent = `${s} s`
    secs.setAttribute('aria-label', `${s} seconds left`)
    fill.style.width = `${(remaining / Math.max(1, current.total)) * 100}%`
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
    say('warning', NOT_OK.expired)
    announce("Time's up")
    if (card.contains(document.activeElement)) newBtn.focus()
  }

  // ---- images ----------------------------------------------------------------
  function select(i: number) {
    if (!current) return
    const image = current.c.images[i]
    if (!image) return
    selected = i
    img.width = image.width
    img.height = image.height
    img.alt = `Image ${i + 1} of ${current.c.images.length}: ${image.question}`
    img.src = blobs[i] ?? ''
    frameNum.textContent = String(i + 1)
    thumbs.querySelectorAll<HTMLButtonElement>('.vision-thumb').forEach((b, k) => {
      b.setAttribute('aria-pressed', String(k === i))
    })
    qlist.querySelectorAll<HTMLElement>('.vision-q').forEach((b, k) => {
      b.classList.toggle('is-current', k === i)
    })
  }

  /** Object URLs of the current challenge's images (each link works once). */
  let blobs: string[] = []
  function dropBlobs() {
    blobs.forEach((u) => URL.revokeObjectURL(u))
    blobs = []
  }

  /**
   * Fetch every image exactly once (the links are single-use) into blob URLs,
   * keeping each response's receipt for the verify call.
   */
  async function fetchImages(
    c: PublicChallenge,
  ): Promise<{ urls: string[]; receipts: string[] } | null> {
    try {
      const got = await Promise.all(
        c.images.map(async (im) => {
          const res = await fetch(im.src, { cache: 'no-store' })
          if (!res.ok) throw new Error(String(res.status))
          const receipt = res.headers.get('x-imrobot-receipt')
          if (!receipt) throw new Error('no receipt')
          const blob = await res.blob()
          if (blob.type !== 'image/webp') throw new Error(blob.type)
          return { url: URL.createObjectURL(blob), receipt }
        }),
      )
      return { urls: got.map((g) => g.url), receipts: got.map((g) => g.receipt) }
    } catch {
      return null
    }
  }

  function renderChallenge(c: PublicChallenge) {
    const n = c.images.length
    question.textContent = n === 1 ? 'One image, one question' : `${n} images, one question each`
    question.removeAttribute('data-placeholder')
    qlist.innerHTML = c.images
      .map(
        (im, i) =>
          `<li><button type="button" class="vision-q" data-i="${i}">` +
          `<span class="vision-q-num num" aria-hidden="true">${i + 1}</span>` +
          `<span class="vision-q-text"><span class="sr-only">Image ${i + 1}: </span>${escapeHtml(im.question)}</span>` +
          `</button><p class="recorded" hidden></p></li>`,
      )
      .join('')
    thumbs.innerHTML = c.images
      .map(
        (im, i) =>
          `<button type="button" class="vision-thumb" data-i="${i}" aria-pressed="false" ` +
          `aria-label="Show image ${i + 1}"><img alt="" width="${im.width}" height="${im.height}" ` +
          `decoding="async" src="${escapeHtml(blobs[i] ?? '')}" /><span class="vision-q-num num" aria-hidden="true">${i + 1}</span></button>`,
      )
      .join('')
    chips = renderChain(chain, [
      {
        label: n === 1 ? 'answer' : 'answers',
        spoken: n === 1 ? 'your answer' : 'your answers joined with a bar',
        human: true,
      },
      ...opChips(c.pipeline),
    ])
    json.innerHTML = highlight(JSON.stringify(publicView(c), null, 2), 'json')
  }

  /** Issue a challenge (live for humans, a showcase replay for the agent). */
  async function load(
    op: 'challenge' | 'replay',
    retried = false,
  ): Promise<PublicChallenge | null> {
    const mine = ++seq
    stopTimer()
    current = null
    setState('loading')
    say('muted', op === 'replay' ? 'Fetching a showcase challenge…' : 'Picking images…')
    input.value = ''
    img.hidden = true
    secs.textContent = ''
    fill.style.width = '100%'
    const got = await fetchChallenge(op)
    if (mine !== seq) return null
    if (got === 'throttled') {
      dropBlobs()
      setState('error')
      say('warning', NOT_OK.throttled)
      return null
    }
    if (!got) {
      dropBlobs()
      showOffline(section)
      return null
    }
    const total = got.expiresAt - got.issuedAt
    current = { c: got, deadline: Date.now() + total, total, receipts: [] }
    const fetched = await fetchImages(got)
    if (mine !== seq) {
      fetched?.urls.forEach((u) => URL.revokeObjectURL(u))
      return null
    }
    dropBlobs()
    if (!fetched) {
      current = null
      // Links are single-use and tied to the instance that issued them; one
      // fresh challenge usually fixes a failed load.
      if (!retried) return load(op, true)
      setState('error')
      say('danger', "Couldn't load the images. Try new ones.")
      return null
    }
    blobs = fetched.urls
    current.receipts = fetched.receipts
    renderChallenge(got)
    select(0)
    img.hidden = false
    return got
  }

  async function issue() {
    const c = await load('challenge')
    if (!c) return
    setState('ready')
    say('', '')
    startTimer()
    announce(`${c.images.length} images, ${Math.ceil(current!.total / 1000)} seconds. Go.`)
  }

  // ---- human check: the server decides, once ---------------------------------
  async function onCheck() {
    if (isOff(check) || !current || state !== 'ready') return
    const value = input.value.trim()
    if (!value) {
      // An empty submission would spend the one try; ask instead.
      say('danger', 'Type the 8-character result first.')
      input.focus()
      return
    }
    stopTimer()
    off(check, true)
    off(newBtn, true)
    input.readOnly = true
    const mine = seq
    const reply = await postVerify(current.c.token, value, current.receipts)
    if (mine !== seq) return // a newer challenge took over meanwhile
    if (reply.ok) {
      setState('right')
      say(
        'success',
        'Correct, and checked by our server. Faster than we expected. Suspiciously fast.',
      )
      announce('Correct')
    } else {
      setState('wrong')
      say('danger', NOT_OK[reply.reason] ?? NOT_OK.invalid)
      announce('Not correct')
    }
  }

  // ---- agent: showcase replay (recorded LOOK), live COMPUTE, server verify ----
  async function onAgent() {
    if (isOff(agentBtn) || state === 'agent' || state === 'loading') return
    const c = await load('replay')
    if (!c) return
    setState('agent')
    const seen = c.images.map((im) => im.recorded?.answer ?? '')
    qlist.querySelectorAll<HTMLElement>('.recorded').forEach((p, i) => {
      const rec = c.images[i]?.recorded
      if (!rec) return
      p.hidden = false
      p.innerHTML =
        `Agent saw <strong>${escapeHtml(rec.answer)}</strong> ` +
        `<span class="recorded-tag">recorded: ${escapeHtml(rec.model)}, ${escapeHtml(rec.seconds.toFixed(1))} s</span>`
    })

    const t0 = performance.now()
    const out = solveImageChallenge(c, seen)
    const ms = performance.now() - t0

    // Intermediate values for the chips (computed after timing, for display only).
    const values = [
      seen.join('|'),
      ...c.pipeline.map((_: unknown, i: number) =>
        solveImageChallenge({ seed: c.seed, pipeline: c.pipeline.slice(0, i + 1) }, seen),
      ),
    ]
    chips.forEach((chip) => setChip(chip, 'idle', ''))
    await replayChain(chips, values)

    input.value = out
    const mine = seq
    const reply = await postVerify(c.token, out, current?.receipts ?? [])
    if (mine !== seq) return
    setState('agent-done')
    if (reply.ok) {
      say(
        'success',
        `Agent: ${escapeHtml(seen.join('|'))} → <code>${escapeHtml(out)}</code>, pipeline in ` +
          `<strong class="num">${fmtMs(ms)}</strong>, checked by our server. (Showcase replay: recorded answers, not a live challenge.)`,
      )
    } else {
      const last = chips[chips.length - 1]
      if (last) setChip(last, 'failed')
      say(
        'danger',
        reply.reason === 'network'
          ? NOT_OK.network
          : `The recorded answers did not verify (<code>${escapeHtml(out)}</code>).`,
      )
    }
  }

  check.addEventListener('click', () => void onCheck())
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void onCheck()
  })
  agentBtn.addEventListener('click', () => void onAgent())
  newBtn.addEventListener('click', () => {
    if (isOff(newBtn)) return
    void issue()
  })
  const pick = (e: Event) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')
    if (btn) select(Number(btn.dataset.i))
  }
  thumbs.addEventListener('click', pick)
  qlist.addEventListener('click', pick)

  // Issue the first challenge only when the card is really on screen, so the
  // clock doesn't burn while nobody is looking.
  let started = false
  const io = new IntersectionObserver(
    (list) => {
      inView = list.some((e) => e.isIntersecting)
      if (inView && !started) {
        started = true
        void issue()
      }
    },
    { threshold: 0.3 },
  )
  io.observe(card)
}
