import { writeStore } from './storage'

export type Theme = 'dark' | 'light'
export const THEME_KEY = 'imrobot-theme'

/** The theme the inline <head> script picked (it only sets data-theme). */
export function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

function apply(theme: Theme, btn: HTMLElement | null): void {
  // The head script already set it on load: only write a real change (no extra style recalc).
  if (document.documentElement.getAttribute('data-theme') !== theme) {
    document.documentElement.setAttribute('data-theme', theme)
  }
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme)
  document.querySelectorAll('imrobot-widget').forEach((w) => w.setAttribute('theme', theme))
  if (btn) {
    btn.setAttribute(
      'aria-label',
      theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
    )
  }
}

/** Bind the theme toggle exactly once (fixes the old double binding, AUDIT B3). */
export function initTheme(btn: HTMLElement | null): void {
  apply(currentTheme(), btn)
  if (!btn || btn.dataset.bound) return
  btn.dataset.bound = '1'
  btn.addEventListener('click', () => {
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark'
    writeStore(THEME_KEY, next)
    apply(next, btn)
  })
}
