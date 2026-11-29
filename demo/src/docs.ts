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
  document.querySelectorAll<HTMLAnchorElement>('.sidebar a[href^="#"], .sheet-toc a[href^="#"]'),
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
  const line = 120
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
}
window.addEventListener(
  'scroll',
  () => {
    if (!frame) frame = requestAnimationFrame(spy)
  },
  { passive: true },
)
spy()
