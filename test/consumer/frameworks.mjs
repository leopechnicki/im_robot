// Framework consumer: the INSTALLED tarball inside the real frameworks it
// claims to support. Run with `node --import tsx frameworks.mjs` (tsx lets
// Node load the TypeScript the shipped .svelte file imports, the way a Vite
// consumer's bundler does).
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const secret = 'consumer-smoke-secret-0123456789abcdef'
const { solveChallenge } = await import('imrobot')

// ---- React (SSR render of the packaged component)
{
  const { createElement } = await import('react')
  const { renderToString } = await import('react-dom/server')
  const { ImRobot } = await import('imrobot/react')
  const html = renderToString(createElement(ImRobot, { difficulty: 'easy' }))
  assert.match(html, /class="imrobot"/, 'react SSR renders the widget')
  console.log(`react: SSR ${html.length} chars ok`)
}

// ---- Vue (SSR render of the packaged component)
{
  const { createSSRApp, h } = await import('vue')
  const { renderToString } = await import('vue/server-renderer')
  const { ImRobot } = await import('imrobot/vue')
  const html = await renderToString(createSSRApp({ render: () => h(ImRobot, { difficulty: 'easy' }) }))
  assert.match(html, /class="imrobot[\s"]/, 'vue SSR renders the widget root')
  assert.match(html, /class="imrobot-header"/, 'vue SSR renders the widget header')
  console.log(`vue: SSR ${html.length} chars ok`)
}

// ---- Svelte 5 (resolve the shipped .svelte through the exports map, compile it
// for client and server, SSR-render the server build)
{
  const file = fileURLToPath(import.meta.resolve('imrobot/svelte'))
  assert.match(file, /ImRobot\.svelte$/, `imrobot/svelte resolves to the component (${file})`)
  // import.meta.resolve takes the "import" branch; Svelte tooling (vite-plugin-svelte) takes the "svelte" one.
  // Both must point at the same shipped file.
  const pkgUrl = new URL('./node_modules/imrobot/', import.meta.url)
  const svelteCond = JSON.parse(readFileSync(new URL('package.json', pkgUrl), 'utf8')).exports['./svelte'].svelte
  assert.equal(typeof svelteCond, 'string', 'exports["./svelte"] has a "svelte" condition')
  assert.equal(fileURLToPath(new URL(svelteCond, pkgUrl)), file, 'the "svelte" and "import" conditions ship the same file')
  const { compile } = await import('svelte/compiler')
  const source = readFileSync(file, 'utf8')
  compile(source, { generate: 'client', filename: 'ImRobot.svelte' })
  const { js } = compile(source, { generate: 'server', filename: 'ImRobot.svelte' })
  // Beside the source so its relative imports (../core/index ...) resolve.
  const out = join(dirname(file), 'ImRobot.consumer-smoke.server.js')
  writeFileSync(out, js.code)
  const Component = (await import(pathToFileURL(out).href)).default
  const { render } = await import('svelte/server')
  const { body } = render(Component, { props: { difficulty: 'easy' } })
  assert.match(body, /class="imrobot[\s"]/, 'svelte SSR renders the widget root')
  assert.match(body, /class="imrobot-header[\s"]/, 'svelte SSR renders the widget header')
  console.log(`svelte: compiled (client + server) and SSR ${body.length} chars ok`)
}

// ---- Web component (browser-only entry: needs a DOM at import time)
{
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true })
  for (const k of ['window', 'document', 'navigator', 'HTMLElement', 'customElements', 'Node', 'Event', 'CustomEvent',
    'KeyboardEvent', 'MouseEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true })
  }
  const wc = await import('imrobot/web-component')
  wc.register('imrobot-widget')
  assert.equal(customElements.get('imrobot-widget'), wc.ImRobotElement, 'register() defines <imrobot-widget>')
  const el = document.createElement('imrobot-widget')
  el.setAttribute('difficulty', 'easy')
  document.body.appendChild(el)
  assert.ok(el.shadowRoot, 'web component attaches a shadow root')
  assert.ok(el.shadowRoot.querySelector('.imrobot-header'), 'web component renders its header')
  assert.ok(el.shadowRoot.querySelector('.imrobot-input'), 'web component renders its answer input')
  el.remove()
  const cjs = require('imrobot/web-component')
  assert.equal(typeof cjs.register, 'function', 'web component CJS entry')
  console.log('web-component: ESM + CJS, registered and rendered ok')
}

// ---- Hono (real app, packaged router + middleware)
{
  const { Hono } = await import('hono')
  const { createHonoAgentRouter, requireAgentHono } = await import('imrobot/hono')
  const app = new Hono()
  createHonoAgentRouter({ secret }).mount(app, '/imrobot')
  app.get('/secret', requireAgentHono({ secret }), (c) => c.json({ ok: true }))
  const challenge = await (await app.request('/imrobot/challenge')).json()
  const vr = await app.request('/imrobot/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ challenge, answer: solveChallenge(challenge) }),
  })
  assert.equal(vr.status, 200, 'hono verify')
  const { proofToken } = await vr.json()
  assert.equal((await app.request('/secret')).status, 401, 'hono: no token -> 401')
  const ok = await app.request('/secret', { headers: { 'x-agent-proof': proofToken } })
  assert.equal(ok.status, 200, 'hono: token -> 200')
  console.log('hono: challenge -> verify -> protected route ok')
}

// ---- Next.js (real NextRequest through the packaged middleware + API handler)
{
  const { NextRequest } = await import('next/server')
  const { createNextMiddleware, createNextApiHandler } = await import('imrobot/next')
  const mw = createNextMiddleware({ secret, protectedPaths: ['/api/agent'] })
  const ch = await mw(new NextRequest('http://localhost/imrobot/challenge'))
  assert.equal(ch.status, 200, 'next challenge')
  const challenge = await ch.json()
  const vr = await mw(new NextRequest('http://localhost/imrobot/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ challenge, answer: solveChallenge(challenge) }),
  }))
  assert.equal(vr.status, 200, 'next verify')
  const { proofToken } = await vr.json()
  assert.equal((await mw(new NextRequest('http://localhost/api/agent'))).status, 401, 'next: no token -> 401')
  const pass = await mw(new NextRequest('http://localhost/api/agent', { headers: { 'x-agent-proof': proofToken } }))
  assert.equal(pass, null, 'next: token -> pass-through')

  const api = createNextApiHandler({ secret })
  const res = { statusCode: 0, body: null, status(c) { this.statusCode = c; return this }, json(d) { this.body = d }, setHeader() {}, end() {} }
  await api({ method: 'GET', headers: {} }, res)
  assert.equal(res.statusCode, 200, 'next API handler GET')
  console.log('next: middleware + API handler ok')
}

console.log('FRAMEWORKS SMOKE PASS')
process.exit(0)
