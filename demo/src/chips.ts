import { formatOperation, type Operation } from 'imrobot/core'
import { chipValue } from './format'

/** The signature element (DESIGN 5.3): mono chips joined by arrows. */
export type ChipState = 'idle' | 'active' | 'done' | 'failed'

export interface ChipSpec {
  label: string
  /** Spoken form for the chain's aria-label. */
  spoken?: string
  human?: boolean
}

/** `caesar(3)` -> "caesar 3", `substring(0, 8)` -> "substring 0 to 8". */
export function spokenOp(op: Operation): string {
  return formatOperation(op)
    .replace(/\(\)$/, '')
    .replace(/\((\d+), (\d+)\)$/, ' $1 to $2')
    .replace(/\(([^)]*)\)$/, ' $1')
    .replace(/_/g, ' ')
}

export function opChips(pipeline: Operation[]): ChipSpec[] {
  return pipeline.map((op) => ({ label: formatOperation(op), spoken: spokenOp(op) }))
}

/** Render a chain into `list` (an <ol class="chain">) and return its chips. */
export function renderChain(list: HTMLElement, chips: ChipSpec[]): HTMLElement[] {
  list.textContent = ''
  list.setAttribute(
    'aria-label',
    'Pipeline: ' + chips.map((c) => c.spoken ?? c.label).join(', then '),
  )
  return chips.map((spec) => {
    const li = document.createElement('li')
    const chip = document.createElement('span')
    chip.className = spec.human ? 'chip chip-human' : 'chip'
    chip.dataset.state = 'idle'
    const label = document.createElement('span')
    label.className = 'chip-label'
    label.textContent = spec.label
    const value = document.createElement('span')
    value.className = 'chip-value'
    chip.append(label, value)
    li.append(chip)
    list.append(li)
    return chip
  })
}

export function setChip(chip: HTMLElement, state: ChipState, value?: string): void {
  chip.dataset.state = state
  if (value !== undefined) {
    const v = chip.querySelector<HTMLElement>('.chip-value')
    if (v) {
      const shown = chipValue(value)
      v.textContent = shown
      v.title = shown
    }
  }
}

export const reducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Light the chips left to right (a replay, not timing: DESIGN 6). 60 ms per
 * chip, 400 ms total at most; all at once with reduced motion.
 */
export function replayChain(chips: HTMLElement[], values?: string[]): Promise<void> {
  const step = reducedMotion() ? 0 : Math.min(60, Math.floor(400 / Math.max(1, chips.length)))
  if (step === 0) {
    chips.forEach((c, i) => setChip(c, 'done', values?.[i]))
    return Promise.resolve()
  }
  return new Promise((done) => {
    chips.forEach((c, i) => {
      window.setTimeout(() => {
        setChip(c, 'active', values?.[i])
        if (i > 0) setChip(chips[i - 1], 'done')
      }, i * step)
    })
    window.setTimeout(() => {
      if (chips.length) setChip(chips[chips.length - 1], 'done')
      done()
    }, chips.length * step)
  })
}
