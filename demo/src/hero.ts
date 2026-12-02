/**
 * Hero duel (DESIGN 5.1): Human vs agent around the real <imrobot-widget>.
 * The clock is derived from the widget's own challenge (timestamp + ttl), the
 * agent runs the real solver, and the ms shown is measured, never invented.
 */
import { solveChallenge, type Challenge, type ImRobotToken } from 'imrobot/core'
import { register, type ImRobotElement } from 'imrobot/web-component'
import { opChips, renderChain, replayChain } from './chips'
import { fmtMs, fmtSeconds } from './format'
import { highlight } from './highlight'
import { readJson, writeStore } from './storage'
import { currentTheme } from './theme'

register()

const SCORE_KEY = 'imrobot-score'
/** The widget's TTL; the card clock reads the real value back from the challenge. */
const TTL_MS = 20_000

type State = 'ready' | 'human' | 'timeout' | 'wrong' | 'pass' | 'agent' | 'agent-done' | 'error'
type Tone = 'muted' | 'success' | 'danger' | 'human' | 'warning'

interface Score {
  humans: number
  agents: number
}
const isScore = (v: unknown): v is Score =>
  !!v &&
  typeof v === 'object' &&
  Number.isFinite((v as Score).humans) &&
  Number.isFinite((v as Score).agents)

const WRONG_LINES = [
  'Wrong hash. Right spirit.',
  "Very human answer. That's the problem.",
  'Close. In the way Mars is close.',
  "Hashes don't do partial credit.",
]

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T | null

export function initHero(): void {
  const slot = $('duel-slot')
  const btnHuman = $<HTMLButtonElement>('btn-human')
  const btnAgent = $<HTMLButtonElement>('btn-agent')
  const clock = $('duel-clock')
  const fill = $('duel-track-fill')
  const result = $('duel-result')
  const announcer = $('duel-announce')
  const chainBox = $('duel-chain-box')
  const chainList = $('duel-chain')
  const chainCaption = $('duel-chain-caption')
  const tokenBox = $<HTMLDetailsElement>('duel-token')
  const tokenCode = $('duel-token-code')
  const humansEl = $('score-humans')
  const agentsEl = $('score-agents')
  const plusZero = $('score-plus0')
  const scoreChip = $('score-chip')
  if (!slot || !btnHuman || !btnAgent || !clock || !fill || !result) return

  let widget: ImRobotElement | null = null
  let state: State = 'ready'
  let ticker = 0
  let deadline = 0
  let ttl = TTL_MS
  let lastAgentMs: number | null = null
  let agentRunning = false
  let spoken = new Set<number>()
  let score = readJson<Score>(SCORE_KEY, { humans: 0, agents: 0 }, isScore)
  let played = false
  let wrongCount = 0

  // ---- score -------------------------------------------------------------
  const bump = (node: HTMLElement | null) => {
    if (!node) return
    node.classList.remove('bump')
    void node.offsetWidth // restart the animation
    node.classList.add('bump')
  }
  function renderScore() {
    if (humansEl) humansEl.textContent = String(score.humans)
    if (agentsEl) agentsEl.textContent = String(score.agents)
    // A 0 · 0 chip before anyone played reads as "nobody uses this": keep its space, show it from the first round.
    scoreChip?.toggleAttribute('data-empty', !played && score.humans + score.agents === 0)
  }
  function addHumanPoint() {
    played = true
    score = { ...score, humans: score.humans + 1 }
    writeStore(SCORE_KEY, JSON.stringify(score))
    renderScore()
    bump(humansEl)
  }
  function addAgentPoint() {
    score = { ...score, agents: score.agents + 1 }
    writeStore(SCORE_KEY, JSON.stringify(score))
    renderScore()
    bump(agentsEl)
  }
  function humanZero() {
    played = true
    renderScore()
    bump(humansEl)
    if (!plusZero) return
    plusZero.hidden = false
    window.setTimeout(() => (plusZero.hidden = true), 1200)
  }

  // ---- result line ---------------------------------------------------------
  const ICONS: Record<Tone, string> = {
    muted: 'i-info',
    success: 'i-check-circle',
    danger: 'i-x-circle',
    human: 'i-clock',
    warning: 'i-clock',
  }
  function say(tone: Tone, html: string) {
    result!.dataset.tone = tone
    result!.innerHTML =
      `<svg class="icon" aria-hidden="true" focusable="false"><use href="#${ICONS[tone]}"></use></svg>` +
      `<span>${html}</span>`
  }
  const announce = (text: string) => {
    if (announcer) announcer.textContent = text
  }

  // ---- clock ----------------------------------------------------------------
  function renderClock(remaining: number) {
    const r = Math.max(0, remaining)
    clock!.textContent = (Math.ceil(r / 100) / 10).toFixed(1)
    fill!.style.width = `${(r / ttl) * 100}%`
    const level = r <= 0 ? 'zero' : r <= 5000 ? 'warn' : 'ok'
    clock!.dataset.level = level
    fill!.dataset.level = level
  }
  function stopClock() {
    window.clearInterval(ticker)
    ticker = 0
  }
  function startClock() {
    stopClock()
    spoken = new Set()
    const tickOnce = () => {
      const remaining = deadline - Date.now()
      renderClock(remaining)
      const secs = Math.ceil(remaining / 1000)
      for (const mark of [10, 5]) {
        if (secs === mark && !spoken.has(mark)) {
          spoken.add(mark)
          announce(`${mark} seconds left`)
        }
      }
      if (remaining <= 0) onTimeout(false)
    }
    tickOnce()
    ticker = window.setInterval(tickOnce, 100)
  }

  // ---- buttons ----------------------------------------------------------------
  function setBtn(
    btn: HTMLButtonElement,
    label: string,
    opts: {
      variant?: 'primary' | 'secondary' | 'ghost'
      off?: boolean
      busy?: boolean
      icon?: string
    },
  ) {
    const lab = btn.querySelector('.btn-label')
    if (lab) lab.textContent = label
    if (opts.variant) {
      btn.classList.remove('btn-primary', 'btn-secondary', 'btn-ghost')
      btn.classList.add(`btn-${opts.variant}`)
    }
    if (opts.icon) btn.querySelector('.btn-icon use')?.setAttribute('href', `#${opts.icon}`)
    btn.setAttribute('aria-disabled', String(!!opts.off))
    btn.disabled = !!opts.busy
    if (opts.busy) btn.setAttribute('aria-busy', 'true')
    else btn.removeAttribute('aria-busy')
  }
  const inactive = (btn: HTMLElement) =>
    btn.getAttribute('aria-disabled') === 'true' || (btn as HTMLButtonElement).disabled

  function setState(next: State) {
    state = next
    const card = $('duel')
    if (card) card.dataset.state = next
    // Only the card clock counts outside a live round: the widget's own timer would keep
    // running on the challenge it rotates to after a miss or a timeout.
    widget?.toggleAttribute('data-idle', next === 'ready' || next === 'wrong' || next === 'timeout')
    const agentIdle = { variant: 'primary' as const, icon: 'i-bolt' }
    switch (next) {
      case 'ready':
        setBtn(btnHuman!, 'Try it yourself', { variant: 'secondary', icon: 'i-user' })
        setBtn(btnAgent!, 'Let the agent solve it', agentIdle)
        break
      case 'human':
        setBtn(btnHuman!, 'Give up', { variant: 'ghost', icon: 'i-flag' })
        setBtn(btnAgent!, 'Let the agent solve it', { ...agentIdle, off: true })
        break
      case 'timeout':
      case 'wrong':
      case 'pass':
        setBtn(btnHuman!, 'Try again', { variant: 'secondary', icon: 'i-refresh' })
        setBtn(btnAgent!, 'Let the agent solve it', agentIdle)
        break
      case 'agent':
        setBtn(btnHuman!, 'Try it yourself', {
          variant: 'secondary',
          icon: 'i-user',
          off: true,
          busy: true,
        })
        setBtn(btnAgent!, 'Let the agent solve it', { ...agentIdle, busy: true })
        break
      case 'agent-done':
        setBtn(btnHuman!, 'Try it yourself', { variant: 'secondary', icon: 'i-user' })
        setBtn(btnAgent!, 'Run it again', { ...agentIdle, icon: 'i-refresh' })
        break
      case 'error':
        setBtn(btnHuman!, 'New challenge', { variant: 'secondary', icon: 'i-refresh' })
        setBtn(btnAgent!, 'Let the agent solve it', { ...agentIdle, off: true })
        break
    }
  }

  // ---- token -----------------------------------------------------------------------
  function showToken(token: ImRobotToken | null) {
    if (!tokenBox || !tokenCode) return
    if (!token) {
      tokenBox.hidden = true
      tokenBox.open = false
      return
    }
    tokenCode.innerHTML = highlight(JSON.stringify(token, null, 2), 'json')
    tokenBox.hidden = false
  }
  function hideChain() {
    if (chainBox) chainBox.hidden = true
  }

  // ---- widget -------------------------------------------------------------------------
  function mount(): Challenge | null {
    slot!.textContent = ''
    slot!.inert = false
    try {
      const w = document.createElement('imrobot-widget') as ImRobotElement
      w.setAttribute('difficulty', 'medium')
      w.setAttribute('ttl', String(TTL_MS))
      // A fair duel: the screen shows the full seed (visible part + nonce) and every step,
      // exactly what the agent reads from the challenge JSON. The library hides the nonce
      // by default (anti-OCR); this demo opts in so a human who does the work can win.
      w.setAttribute('full-seed', '')
      w.setAttribute('theme', currentTheme())
      w.addEventListener('imrobot-verified', ((e: CustomEvent<ImRobotToken>) =>
        onVerified(e.detail)) as EventListener)
      w.addEventListener('imrobot-error', onWrong)
      slot!.append(w)
      // Before a side is picked the card clock is static at the full TTL; the widget's own
      // countdown (the shipped product) is hidden until then so two clocks never disagree.
      const idle = document.createElement('style')
      idle.textContent = ':host([data-idle]) .imrobot-timer { visibility: hidden; }'
      w.shadowRoot?.append(idle)
      widget = w
      const ch = w.getChallenge()
      ttl = ch.ttl
      deadline = ch.timestamp + ch.ttl
      return ch
    } catch {
      widget = null
      return null
    }
  }

  function onVerified(token: ImRobotToken) {
    if (agentRunning) return // the agent path reports its own result
    // Not the agent button, so a person typed it (also before pressing "Try it yourself":
    // the widget's own 20 s ran from the same mount).
    stopClock()
    setState('pass')
    hideChain()
    const took = fmtSeconds(token.elapsed)
    // Honest about what the point means: a script counts, but the input came off the screen.
    say(
      'success',
      `Verified in <strong class="num">${took}</strong>. A point for the humans. Scripts count too: you still read it off the screen.`,
    )
    announce('Verified. A point for the humans.')
    addHumanPoint()
    showToken(token)
  }

  function onWrong() {
    if (agentRunning) return
    stopClock()
    // Like a timeout: the round is over, the outer "Try again" is the only retry.
    slot!.inert = true
    setState('wrong')
    hideChain()
    showToken(null)
    // Rotate through the lines (first miss is always the first line), then say what to do.
    const line = WRONG_LINES[wrongCount++ % WRONG_LINES.length]
    say('danger', `${line} Answers are exact: run every step in order, then try again.`)
  }

  function onTimeout(gaveUp: boolean) {
    if (state !== 'human') return
    stopClock()
    if (!gaveUp) renderClock(0)
    // The widget quietly rotates to a new challenge when its TTL runs out; the round is over,
    // so it must not take an answer until the next button press re-mounts it.
    slot!.inert = true
    setState('timeout')
    const agent = lastAgentMs !== null ? fmtSeconds(lastAgentMs) : 'a few milliseconds'
    const total = Math.round(ttl / 1000)
    say(
      'human',
      gaveUp
        ? `You gave up. Fair. The agent needs ${agent} of your ${total}.`
        : `Time's up. The agent needed ${agent} of your ${total}.`,
    )
    if (!gaveUp) announce("Time's up")
    humanZero()
  }

  function loadError() {
    stopClock()
    setState('error')
    clock!.dataset.level = 'hidden'
    say('danger', "The challenge didn't load. Get a new one.")
  }

  // ---- actions ------------------------------------------------------------------------------
  function startHuman() {
    hideChain()
    showToken(null)
    if (!mount()) return loadError()
    setState('human')
    say('muted', 'Go. Run every step on the seed, in order, then type the result and press Verify.')
    announce(`${Math.round(ttl / 1000)} seconds. Go.`)
    startClock()
    widget?.shadowRoot?.querySelector<HTMLInputElement>('.imrobot-input')?.focus()
  }

  async function runAgent() {
    stopClock()
    hideChain()
    showToken(null)
    setState('agent')
    say('muted', 'Agent is reading the challenge…')
    if (!mount() || !widget) return loadError()
    await new Promise((r) => requestAnimationFrame(() => r(null)))

    // What an agent does: read the challenge JSON from the widget, run the
    // pipeline, submit. Timed with performance.now(), nothing added.
    let token: ImRobotToken | null = null
    let ch: Challenge | null = null
    const grab = (e: Event) => {
      token = (e as CustomEvent<ImRobotToken>).detail
    }
    widget.addEventListener('imrobot-verified', grab, { once: true })
    agentRunning = true
    const t0 = performance.now()
    try {
      const host = widget.shadowRoot?.querySelector('[data-imrobot-challenge]')
      ch = JSON.parse(host?.getAttribute('data-imrobot-challenge') ?? 'null') as Challenge | null
      if (ch) widget.submitAnswer(solveChallenge(ch))
    } catch {
      ch = null
    }
    const ms = performance.now() - t0
    agentRunning = false
    widget.removeEventListener('imrobot-verified', grab)
    renderClock(deadline - Date.now())
    const issued = token as ImRobotToken | null
    if (!ch || !issued) return loadError()

    lastAgentMs = ms
    if (chainBox && chainList) {
      chainBox.hidden = false
      if (chainCaption)
        chainCaption.textContent = `Replay of the ${ch.pipeline.length} steps it ran`
      await replayChain(renderChain(chainList, opChips(ch.pipeline)))
    }
    setState('agent-done')
    say('success', `Solved in <strong class="num">${fmtMs(ms)}</strong>. Proof token issued.`)
    addAgentPoint()
    showToken(issued)
  }

  btnHuman.addEventListener('click', () => {
    if (inactive(btnHuman)) return
    if (state === 'human') return onTimeout(true)
    startHuman()
  })
  btnAgent.addEventListener('click', () => {
    if (inactive(btnAgent)) return
    void runAgent()
  })

  // ---- initial: real widget mounted, clock static at the full TTL -------------------------
  renderScore()
  if (!mount()) return loadError()
  renderClock(ttl)
  setState('ready')
  say('muted', `Same challenge, same ${Math.round(ttl / 1000)} seconds. Pick a side.`)
}
