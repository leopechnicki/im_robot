/**
 * Code panels (DESIGN 5.7) and the page-wide JS | Python switch, stored as
 * localStorage `imrobot-lang`. One state drives both panels and the hero
 * install line.
 */
import { copyText } from './announce'
import { watchCodeScroll } from './code-scroll'
import { highlight } from './highlight'
import type { PanelSpec, Side, Snippet } from './snippets'
import { readStore, writeStore } from './storage'

export type CodeLang = 'js' | 'py'
export const LANG_KEY = 'imrobot-lang'

let lang: CodeLang = readStore(LANG_KEY) === 'py' ? 'py' : 'js'
const listeners: Array<(l: CodeLang) => void> = []

export const getLang = (): CodeLang => lang

export function setLang(next: CodeLang, persist = true): void {
  lang = next
  if (persist) writeStore(LANG_KEY, next)
  document.documentElement.setAttribute('data-lang', next)
  listeners.forEach((fn) => fn(next))
}

export function onLang(fn: (l: CodeLang) => void): void {
  listeners.push(fn)
}

const LANG_NAME: Record<CodeLang, string> = { js: 'JS', py: 'Python' }

/**
 * Wire a segmented radiogroup (`role="radiogroup"` with `role="radio"`
 * buttons carrying `data-lang`): click + arrow keys, roving tabindex.
 */
export function bindLangSwitch(group: HTMLElement): void {
  const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'))
  const sync = (l: CodeLang) =>
    radios.forEach((r) => {
      const on = r.dataset.lang === l
      r.setAttribute('aria-checked', String(on))
      r.tabIndex = on ? 0 : -1
    })
  radios.forEach((r, i) => {
    r.addEventListener('click', () => setLang(r.dataset.lang as CodeLang))
    r.addEventListener('keydown', (e) => {
      const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
      if (!keys.includes(e.key)) return
      e.preventDefault()
      let j = i
      if (e.key === 'Home') j = 0
      else if (e.key === 'End') j = radios.length - 1
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
        j = (i - 1 + radios.length) % radios.length
      else j = (i + 1) % radios.length
      setLang(radios[j].dataset.lang as CodeLang)
      radios[j].focus()
    })
  })
  sync(lang)
  onLang(sync)
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  if (text !== undefined) node.textContent = text
  return node
}

const ICON = (id: string) =>
  `<svg class="icon" aria-hidden="true" focusable="false"><use href="#${id}"></use></svg>`

function langSwitch(label: string): HTMLElement {
  const group = el('div', { class: 'seg', role: 'radiogroup', 'aria-label': label })
  for (const l of ['js', 'py'] as const) {
    const b = el('button', {
      type: 'button',
      role: 'radio',
      'data-lang': l,
      'aria-checked': 'false',
    })
    b.textContent = LANG_NAME[l]
    group.append(b)
  }
  bindLangSwitch(group)
  return group
}

/** Build one code panel into `host` from its spec. */
export function mountPanel(host: HTMLElement, spec: PanelSpec): void {
  const variantPick = new Map<string, number>() // `${tab}:${lang}` -> variant index
  let tabIndex = 0

  const head = el('div', { class: 'panel-head' })
  const scroller = el('div', { class: 'tabs-scroll' })
  const tablist = el('div', { role: 'tablist', 'aria-label': spec.label, class: 'tabs' })
  const panelId = `${spec.id}-panel`
  const tabs = spec.tabs.map((t, i) => {
    const b = el('button', {
      type: 'button',
      role: 'tab',
      id: `${spec.id}-tab-${t.id}`,
      'aria-controls': panelId,
      class: 'tab',
    })
    b.textContent = t.label
    b.addEventListener('click', () => select(i))
    b.addEventListener('keydown', (e) => {
      let j = -1
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length
      else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length
      else if (e.key === 'Home') j = 0
      else if (e.key === 'End') j = tabs.length - 1
      if (j < 0) return
      e.preventDefault()
      select(j)
      tabs[j].focus()
    })
    tablist.append(b)
    return b
  })
  scroller.append(tablist)
  head.append(scroller, langSwitch(`Code language for ${spec.label}`))

  const body = el('div', { role: 'tabpanel', id: panelId, class: 'panel-body' })
  host.textContent = ''
  host.append(head, body)

  function renderNa(side: Extract<Side, { kind: 'na' }>, tabLabel: string) {
    const box = el('div', { class: 'panel-na' })
    box.innerHTML = ICON('i-info')
    const p = el('p', {}, side.message + ' ')
    if (side.link === 'js') {
      const a = el('button', { type: 'button', class: 'link-btn' }, side.linkLabel)
      a.addEventListener('click', () => setLang('js'))
      p.append(a)
    } else {
      p.append(el('a', { href: side.link }, side.linkLabel))
    }
    box.append(p)
    body.append(box)
  }

  function renderCode(snippet: Snippet, tabLabel: string) {
    const code = el('div', { class: 'code code-flat' })
    const ch = el('div', { class: 'code-head' })
    ch.append(el('span', { class: 'code-file' }, snippet.file))
    const copy = el('button', {
      type: 'button',
      class: 'copy-btn',
      'aria-label': `Copy ${tabLabel} code`,
    })
    copy.innerHTML = `${ICON('i-copy')}${ICON('i-check')}<span class="copy-label" aria-hidden="true">Copy</span>`
    const pre = el('pre', {
      class: 'code-body',
      tabindex: '0',
      'aria-label': `${tabLabel} code, ${LANG_NAME[lang]}`,
    })
    const c = el('code')
    c.innerHTML = highlight(snippet.code, snippet.lang)
    pre.append(c)
    copy.addEventListener('click', () => void copyText(snippet.code, copy, c))
    ch.append(copy)
    code.append(ch, pre)
    body.append(code)
    watchCodeScroll(pre)
  }

  function render() {
    const tab = spec.tabs[tabIndex]
    const side = tab[lang]
    body.textContent = ''
    body.setAttribute('aria-labelledby', tabs[tabIndex].id)
    if (side.kind === 'na') {
      renderNa(side, tab.label)
      return
    }
    const key = `${tab.id}:${lang}`
    const vi = Math.min(variantPick.get(key) ?? 0, side.variants.length - 1)
    if (side.variants.length > 1) {
      const row = el('div', {
        class: 'variants',
        role: 'group',
        'aria-label': `${tab.label} variant`,
      })
      side.variants.forEach((v, i) => {
        const b = el('button', {
          type: 'button',
          class: 'variant',
          'aria-pressed': String(i === vi),
        })
        b.textContent = v.label
        b.addEventListener('click', () => {
          variantPick.set(key, i)
          render()
          body.querySelectorAll<HTMLElement>('.variant')[i]?.focus()
        })
        row.append(b)
      })
      body.append(row)
    }
    if (side.note) body.append(el('p', { class: 'panel-note' }, side.note))
    renderCode(side.variants[vi].snippet, tab.label)
  }

  function select(i: number) {
    tabIndex = i
    tabs.forEach((t, k) => {
      t.setAttribute('aria-selected', String(k === i))
      t.tabIndex = k === i ? 0 : -1
    })
    render()
  }

  select(0)
  onLang(render)
}
