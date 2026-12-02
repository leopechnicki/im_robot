// Lex (1.1.0 review, finding #2): the human side of the demo duel could never
// win. The screen showed only `visibleSeed`; the nonce lived in the JSON data
// attribute, so an answer computed from the screen was always wrong.
// Since 1.2.0 the widgets take an opt-in `full-seed` / `fullSeed` that shows the
// whole seed. The default still hides the nonce (anti-OCR, README "Screenshot
// shield"). These tests solve ONLY from the text on screen, never from the data
// attribute or getChallenge().
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import React from 'react'
import { render, fireEvent } from '@testing-library/react'
import { mount } from '@vue/test-utils'
import { ImRobotElement, register } from '../src/web-component/BotchaElement'
import { ImRobot as ReactImRobot } from '../src/react/Botcha'
import { ImRobot as VueImRobot } from '../src/vue/Botcha'
import { executePipeline } from '../src/core/operations'
import type { Operation } from '../src/core/types'

/** Field names per op, in the order formatOperation() prints the arguments. */
const ARG_NAMES: Record<string, string[]> = {
  substring: ['start', 'end'],
  repeat: ['times'],
  replace: ['search', 'replacement'],
  pad_start: ['length', 'fill'],
  xor_encode: ['key'],
  count_chars: ['char'],
  caesar: ['shift'],
  byte_xor: ['key'],
  hash_chain: ['rounds'],
  bit_rotate: ['bits'],
}

/** Read a challenge the way a person with a script would: from the visible text. */
export function solveFromScreen(text: string): string {
  const seed = /seed: "([^"]*)"/.exec(text)?.[1]
  if (seed === undefined) throw new Error('no seed on screen')
  const ops: Operation[] = []
  for (const m of text.matchAll(/^\s*\d+\. ([a-z0-9_]+)\((.*)\)\s*$/gm)) {
    const [, name, rawArgs] = m
    const args = rawArgs.trim() ? (JSON.parse(`[${rawArgs}]`) as unknown[]) : []
    const op: Record<string, unknown> = { op: name }
    ;(ARG_NAMES[name] ?? []).forEach((k, i) => (op[k] = args[i]))
    ops.push(op as Operation)
  }
  if (!ops.length) throw new Error('no steps on screen')
  return executePipeline(seed, ops)
}

const onScreen = (root: ParentNode) =>
  (root.querySelector('.imrobot-challenge') as HTMLElement | null)?.textContent ?? ''

describe('full-seed display (since 1.2.0)', () => {
  beforeAll(() => register('imrobot-fullseed-widget'))
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function wc(fullSeed: boolean): ImRobotElement {
    const el = document.createElement('imrobot-fullseed-widget') as ImRobotElement
    if (fullSeed) el.setAttribute('full-seed', '')
    document.body.appendChild(el)
    return el
  }

  it('web component: default still hides the nonce', () => {
    const el = wc(false)
    const ch = el.getChallenge()
    const text = onScreen(el.shadowRoot!)
    expect(text).toContain(`seed: "${ch.visibleSeed}"`)
    expect(text).not.toContain(ch.seed)
  })

  it('web component: full-seed shows the whole seed and a screen-only solve verifies', () => {
    const el = wc(true)
    const onVerified = vi.fn()
    el.addEventListener('imrobot-verified', onVerified)
    const text = onScreen(el.shadowRoot!)
    expect(text).toContain(`seed: "${el.getChallenge().seed}"`)
    el.submitAnswer(solveFromScreen(text))
    expect(onVerified).toHaveBeenCalledTimes(1)
  })

  it('web component: screen-only solve fails without full-seed (the bug Lex found)', () => {
    // Not always: a substring step can drop the nonce, so the visible part alone is
    // enough. Measured on 3,000 medium challenges: 14.7% (hard 9.8%, easy 0%). Expect ~85
    // of 100 to fail; demand 60 so the test never flakes.
    let failed = 0
    for (let i = 0; i < 100; i++) {
      const el = wc(false)
      const onError = vi.fn()
      el.addEventListener('imrobot-error', onError)
      el.submitAnswer(solveFromScreen(onScreen(el.shadowRoot!)))
      failed += onError.mock.calls.length
      el.remove()
    }
    expect(failed).toBeGreaterThanOrEqual(60)
  })

  it('web component: toggling the attribute updates the text in place', () => {
    const el = wc(false)
    const ch = el.getChallenge()
    el.setAttribute('full-seed', '')
    expect(el.getChallenge()).toBe(ch) // same challenge, no reset
    expect(onScreen(el.shadowRoot!)).toContain(`seed: "${ch.seed}"`)
    el.removeAttribute('full-seed')
    expect(onScreen(el.shadowRoot!)).not.toContain(ch.seed)
  })

  it('React: fullSeed prop, screen-only solve verifies', () => {
    const onVerified = vi.fn()
    const { container } = render(<ReactImRobot fullSeed onVerified={onVerified} />)
    const answer = solveFromScreen(onScreen(container))
    fireEvent.change(container.querySelector('input')!, { target: { value: answer } })
    fireEvent.click(container.querySelector('.imrobot-btn')!)
    expect(onVerified).toHaveBeenCalledTimes(1)
  })

  it('React: default hides the nonce', () => {
    const { container } = render(<ReactImRobot />)
    const ch = JSON.parse(
      container.querySelector('[data-imrobot-challenge]')!.getAttribute('data-imrobot-challenge')!,
    )
    expect(onScreen(container)).not.toContain(ch.seed)
  })

  it('Vue: fullSeed prop, screen-only solve verifies; default hides the nonce', async () => {
    const full = mount(VueImRobot, { props: { fullSeed: true } })
    const answer = solveFromScreen(onScreen(full.element as ParentNode))
    await full.find('input').setValue(answer)
    await full.find('.imrobot-btn').trigger('click')
    expect(full.emitted('verified')).toHaveLength(1)

    const plain = mount(VueImRobot)
    const ch = JSON.parse(
      plain.find('[data-imrobot-challenge]').attributes('data-imrobot-challenge')!,
    )
    expect(onScreen(plain.element as ParentNode)).not.toContain(ch.seed)
  })

  it('screen parser covers every difficulty (100 challenges each)', () => {
    for (const difficulty of ['easy', 'medium', 'hard']) {
      for (let i = 0; i < 100; i++) {
        const el = document.createElement('imrobot-fullseed-widget') as ImRobotElement
        el.setAttribute('full-seed', '')
        el.setAttribute('difficulty', difficulty)
        document.body.appendChild(el)
        const ch = el.getChallenge()
        expect(solveFromScreen(onScreen(el.shadowRoot!))).toBe(
          executePipeline(ch.seed, ch.pipeline),
        )
        el.remove()
      }
    }
  })
})
