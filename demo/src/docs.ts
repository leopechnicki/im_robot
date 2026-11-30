/**
 * docs.html entry. Same theme toggle, menu and copy behaviour as the home page,
 * bound once; framework tabs with real ARIA keyboard support; a scroll spy for
 * the sidebar. No inline handlers in the HTML.
 */
import './styles/base.css'
import './styles/docs.css'
import { copyText } from './announce'
import { watchAllCodeScroll } from './code-scroll'
import { initMenu } from './nav'
import { initTheme } from './theme'

initTheme(document.getElementById('theme-toggle'))
watchAllCodeScroll()

// The mobile sheet repeats the sidebar's section list (cloned so there is one source).
const sidebar = document.getElementById('sidebar')
const sheetToc = document.getElementById('sheet-toc')
if (sidebar && sheetToc) {
  sidebar.querySelectorAll('.sidebar-group').forEach((g) => sheetToc.append(g.cloneNode(true)))
}

// ---- "On this page" jump menu (shown below 960 px): same list, closes after a jump ----
const jump = document.getElementById('jump') as HTMLDetailsElement | null
const jumpPanel = document.getElementById('jump-panel')
const jumpCurrent = document.getElementById('jump-current')
if (sidebar && jump && jumpPanel) {
  sidebar.querySelectorAll('.sidebar-group').forEach((g) => jumpPanel.append(g.cloneNode(true)))
  jumpPanel.addEventListener('click', (e) => {
    if ((e.target as Element).closest('a')) jump.open = false
  })
  jump.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !jump.open) return
    jump.open = false
    jump.querySelector('summary')?.focus()
  })
  document.addEventListener('click', (e) => {
    if (jump.open && !jump.contains(e.target as Node)) jump.open = false
  })
}
initMenu(document.getElementById('menu-btn'), document.getElementById('mobile-menu'))

// ---- copy: data-copy="<literal>" or the code block's own text ----
document.querySelectorAll<HTMLElement>('.copy-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const code = btn.closest('.code')?.querySelector('pre code') ?? null
    const text = btn.dataset.copy ?? code?.textContent ?? ''
    void copyText(text, btn, code)
  })
})

// ---- framework tabs: roving tabindex, automatic activation ----
document.querySelectorAll<HTMLElement>('.fw-tabs[role="tablist"]').forEach((list) => {
  const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'))
  const select = (i: number, focus = false) => {
    tabs.forEach((t, k) => {
      const on = k === i
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
      const panel = document.getElementById(t.getAttribute('aria-controls') ?? '')
      if (panel) panel.hidden = !on
    })
    if (focus) tabs[i].focus()
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(i))
    t.addEventListener('keydown', (e) => {
      let j = -1
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length
      else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length
      else if (e.key === 'Home') j = 0
      else if (e.key === 'End') j = tabs.length - 1
      if (j < 0) return
      e.preventDefault()
      select(j, true)
    })
  })
})

// ---- scroll spy: the last h2 above the reading line is current ----
const links = Array.from(
  document.querySelectorAll<HTMLAnchorElement>(
    '.sidebar a[href^="#"], .sheet-toc a[href^="#"], .jump-panel a[href^="#"]',
  ),
)
const ids = Array.from(new Set(links.map((a) => a.hash.slice(1))))
const heads = ids
  .map((id) => document.getElementById(id))
  .filter((h): h is HTMLElement => !!h)
  // Sidebar groups are by topic, not page order: walk the headings in document order.
  .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
let frame = 0
function spy() {
  frame = 0
  // the reading line sits just under the sticky header (and the jump bar below 960 px)
  const line = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 112) + 8
  let current = heads[0]?.id ?? ''
  for (const h of heads) {
    if (h.getBoundingClientRect().top - line <= 0) current = h.id
  }
  // Scrolled to the bottom: the last section is current even if its heading never reaches the line.
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
    current = heads[heads.length - 1]?.id ?? current
  }
  for (const a of links) {
    if (a.hash.slice(1) === current) a.setAttribute('aria-current', 'true')
    else a.removeAttribute('aria-current')
  }
  const label = sidebar?.querySelector<HTMLAnchorElement>(`a[href="#${current}"]`)
  if (jumpCurrent && label) {
    // the link text without the "new in 1.0" tag
    const text = label.firstChild?.textContent?.trim() ?? label.textContent ?? ''
    if (jumpCurrent.textContent !== text) jumpCurrent.textContent = text
  }
}
window.addEventListener(
  'scroll',
  () => {
    if (!frame) frame = requestAnimationFrame(spy)
  },
  { passive: true },
)
spy()
