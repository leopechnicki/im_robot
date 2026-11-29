/**
 * Header behaviour shared by index.html and docs.html: the mobile menu sheet
 * (focus trap + Escape, bound once) and aria-current for the section in view.
 */

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function initMenu(btn: HTMLElement | null, sheet: HTMLElement | null): void {
  if (!btn || !sheet || btn.dataset.bound) return
  btn.dataset.bound = '1'

  const open = () => {
    sheet.hidden = false
    btn.setAttribute('aria-expanded', 'true')
    btn.setAttribute('aria-label', 'Close menu')
    sheet.querySelector<HTMLElement>(FOCUSABLE)?.focus()
    document.addEventListener('keydown', onKey)
    document.addEventListener('click', onOutside, true)
  }
  const close = (restoreFocus = true) => {
    sheet.hidden = true
    btn.setAttribute('aria-expanded', 'false')
    btn.setAttribute('aria-label', 'Open menu')
    document.removeEventListener('keydown', onKey)
    document.removeEventListener('click', onOutside, true)
    if (restoreFocus) btn.focus()
  }
  const onOutside = (e: Event) => {
    const t = e.target as Node
    if (!sheet.contains(t) && !btn.contains(t)) close(false)
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return
    }
    if (e.key !== 'Tab') return
    // Trap focus inside the menu button + sheet while open.
    const items = [btn!, ...Array.from(sheet!.querySelectorAll<HTMLElement>(FOCUSABLE))]
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  btn.addEventListener('click', () => (sheet.hidden ? open() : close()))
  sheet.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) close(false)
  })
  // Leaving the mobile layout with the sheet open: close it quietly.
  window.matchMedia('(min-width: 960px)').addEventListener('change', (e) => {
    if (e.matches && !sheet.hidden) close(false)
  })
}

/** Mark the nav link of the section currently in view with aria-current="true". */
export function initScrollSpy(links: HTMLAnchorElement[]): void {
  const byId = new Map<string, HTMLAnchorElement[]>()
  for (const a of links) {
    const id = a.hash.slice(1)
    if (!id || !document.getElementById(id)) continue
    byId.set(id, [...(byId.get(id) ?? []), a])
  }
  if (!byId.size || !('IntersectionObserver' in window)) return
  const visible = new Set<string>()
  const order = Array.from(byId.keys())
  const update = () => {
    const current = order.find((id) => visible.has(id))
    for (const [id, as] of byId) {
      as.forEach((a) =>
        id === current ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'),
      )
    }
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target.id)
        else visible.delete(e.target.id)
      }
      update()
    },
    { rootMargin: '-45% 0px -50% 0px' },
  )
  for (const id of order) io.observe(document.getElementById(id)!)
}
