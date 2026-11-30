/**
 * Home page entry (index.html). Theme and menu are bound once here; the
 * inline <head> script only sets the initial data-theme (AUDIT B3).
 */
import './styles/base.css'
import './styles/home.css'
import { copyText } from './announce'
import { bindLangSwitch, getLang, mountPanel, onLang, setLang } from './code-panels'
import { watchAllCodeScroll } from './code-scroll'
import { initHero } from './hero'
import { initMenu, initScrollSpy } from './nav'
import { AGENT_PROMPT } from './prompt'
import { AGENTS, SITES } from './snippets'
import { initTheme } from './theme'

initTheme(document.getElementById('theme-toggle'))
initMenu(document.getElementById('menu-btn'), document.getElementById('mobile-menu'))
initScrollSpy(Array.from(document.querySelectorAll<HTMLAnchorElement>('.nav-links a[href^="#"]')))

// ---- language: page-wide, persisted as imrobot-lang ----
setLang(getLang(), false)
document.querySelectorAll<HTMLElement>('[data-lang-switch]').forEach(bindLangSwitch)

const INSTALL = { js: 'npm install imrobot', py: 'pip install imrobot' } as const
const installCmd = document.getElementById('install-cmd')
const renderInstall = () => {
  if (installCmd) installCmd.textContent = INSTALL[getLang()]
}
renderInstall()
onLang(renderInstall)

// ---- copy buttons: data-copy="<literal>" or data-copy-from="<element id>" ----
document.querySelectorAll<HTMLElement>('[data-copy], [data-copy-from]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const from = btn.dataset.copyFrom ? document.getElementById(btn.dataset.copyFrom) : null
    const text = btn.dataset.copy ?? from?.textContent ?? ''
    void copyText(text.trim(), btn, from)
  })
})
const promptBtn = document.getElementById('copy-prompt')
const promptText = document.getElementById('agent-prompt-text') as HTMLTextAreaElement | null
if (promptBtn) {
  // Clipboard blocked: show the prompt in a read-only box and select it for Ctrl+C.
  const revealPrompt = () => {
    if (!promptText) return null
    promptText.value = AGENT_PROMPT
    promptText.hidden = false
    return promptText
  }
  promptBtn.addEventListener('click', () => void copyText(AGENT_PROMPT, promptBtn, revealPrompt))
}

// ---- code panels ----
const sitesHost = document.getElementById('panel-sites')
const agentsHost = document.getElementById('panel-agents')
if (sitesHost) mountPanel(sitesHost, SITES)
if (agentsHost) mountPanel(agentsHost, AGENTS)
watchAllCodeScroll()

// ---- hero duel ----
initHero()

// ---- #vision: only present when the pool manifest is non-empty (vite.config.ts cut line) ----
const vision = document.getElementById('vision')
if (vision && 'IntersectionObserver' in window) {
  const near = new IntersectionObserver(
    (list) => {
      if (!list.some((e) => e.isIntersecting)) return
      near.disconnect()
      // The pool lives on the server (api/vision.js); the bundle never carries it.
      import('./vision')
        .then((mod) => mod.startVision(vision))
        .catch(() => import('./vision').then((m) => m.showOffline(vision)).catch(() => undefined))
    },
    { rootMargin: '600px 0px' },
  )
  near.observe(vision)
}
