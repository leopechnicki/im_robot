/** One page-level polite live region shared by copy confirmations (DESIGN 7). */
let region: HTMLElement | null = null

export function announce(message: string): void {
  region ??= document.getElementById('live-region')
  if (!region) return
  // Clear first so the same message is announced again.
  region.textContent = ''
  window.setTimeout(() => {
    if (region) region.textContent = message
  }, 50)
}

function selectText(el: Element | null): void {
  if (!el) return
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    el.focus()
    el.select()
    return
  }
  const range = document.createRange()
  range.selectNodeContents(el)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
}

const timers = new WeakMap<HTMLElement, number>()

/**
 * Copy `text`, flip the button to "Copied" for 1.6 s and announce it. When the
 * clipboard is unavailable, select `fallback` and ask for Ctrl+C instead.
 * `fallback` may be a function that reveals the element only when it is needed.
 */
export async function copyText(
  text: string,
  btn: HTMLElement,
  fallback?: Element | null | (() => Element | null),
): Promise<void> {
  const label = btn.querySelector<HTMLElement>('.copy-label')
  const idle = btn.dataset.idleLabel ?? label?.textContent ?? 'Copy'
  btn.dataset.idleLabel = idle
  try {
    await navigator.clipboard.writeText(text)
    btn.setAttribute('data-copied', '')
    if (label) label.textContent = 'Copied'
    announce('Copied to clipboard')
    window.clearTimeout(timers.get(btn))
    timers.set(
      btn,
      window.setTimeout(() => {
        btn.removeAttribute('data-copied')
        if (label) label.textContent = idle
      }, 1600),
    )
  } catch {
    selectText(typeof fallback === 'function' ? fallback() : (fallback ?? null))
    if (label) label.textContent = 'Press Ctrl+C'
    announce('Press Ctrl+C to copy')
    window.clearTimeout(timers.get(btn))
    timers.set(
      btn,
      window.setTimeout(() => {
        if (label) label.textContent = idle
      }, 2400),
    )
  }
}
