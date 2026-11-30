import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// ---------------------------------------------------------------------------
// The demo states facts about the library (AUDIT O6: it said "27 operations"
// long after the union grew). These tests tie the numbers on the page to the
// source, and lock the build-time cut line for the unreleased #vision section.
// ---------------------------------------------------------------------------

const repoRoot = resolve(__dirname, '..')
const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf-8')

/** Count the members of `export type Operation = | { op: '...' } | ...` in src/core/types.ts. */
function operationCount(): number {
  const types = read('src/core/types.ts')
  const start = types.indexOf('export type Operation')
  expect(start).toBeGreaterThanOrEqual(0)
  // The union ends at the first blank line or the next top-level declaration.
  const rest = types.slice(start)
  const end = rest.search(/\n\s*\n|\nexport /)
  const union = end > 0 ? rest.slice(0, end) : rest
  const ops = new Set(Array.from(union.matchAll(/\{\s*op:\s*'([a-z0-9_]+)'/g), (m) => m[1]))
  return ops.size
}

describe('demo facts match the library', () => {
  const count = operationCount()

  it('the Operation union has the expected shape', () => {
    // Guard the parser itself: a regex that silently matched nothing would make
    // every comparison below vacuous.
    expect(count).toBeGreaterThanOrEqual(20)
  })

  it('demo/index.html shows the real operation count', () => {
    const html = read('demo/index.html')
    const m = html.match(/data-op-count>(\d+)</)
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBe(count)
    expect(html).not.toMatch(/\b27 operations?\b/i)
  })

  it('demo/docs.html shows the real operation count and lists every operation', () => {
    const html = read('demo/docs.html')
    const m = html.match(/data-op-count>(\d+)</)
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBe(count)
    const section = html.slice(html.indexOf('id="operations"'), html.indexOf('id="configuration"'))
    const rows = new Set(
      Array.from(section.matchAll(/<tr><td><code>([a-z0-9_]+)<\/code>/g), (r) => r[1]),
    )
    expect(rows.size).toBe(count)
  })

  it('the agent prompt (demo/src/prompt.ts) uses the real operation count', () => {
    const m = read('demo/src/prompt.ts').match(/OP_COUNT\s*=\s*(\d+)/)
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBe(count)
  })

  it('no stale copy is left on either page (AUDIT O4, O6, O7)', () => {
    for (const page of ['demo/index.html', 'demo/docs.html']) {
      const html = read(page)
      expect(html).not.toMatch(/JWT-style|JWT-like/)
      expect(html).not.toMatch(/OpenAI, Stability AI/)
      expect(html).not.toContain("'HMAC-SHA256'")
      expect(html).not.toContain('fonts.googleapis.com')
      expect(html).not.toMatch(/onclick=/)
    }
  })
})

describe('#vision cut line (demo/vite.config.ts)', () => {
  const page = `<ul>
  <li><a href="#how">How</a></li>
  <!-- vision:start -->
  <li><a href="#vision">Vision</a></li>
  <!-- vision:end -->
</ul>
<!-- vision:start -->
<section id="vision">card</section>
<!-- vision:end -->
<section id="sites"></section>`

  it('removes every vision block when the pool is empty', async () => {
    const { stripVision } = await import(resolve(repoRoot, 'demo/vite.config.ts'))
    const out = stripVision(page, 0) as string
    expect(out).not.toContain('vision')
    expect(out).toContain('href="#how"')
    expect(out).toContain('id="sites"')
  })

  it('keeps the section and its nav link when the pool has images', async () => {
    const { stripVision } = await import(resolve(repoRoot, 'demo/vite.config.ts'))
    expect(stripVision(page, 3)).toBe(page)
  })

  it('reads the pool size from the manifest; missing or invalid means no section', async () => {
    const { visionPoolSize } = await import(resolve(repoRoot, 'demo/vite.config.ts'))
    const manifest = JSON.parse(read('demo/server/pool/pool.json')) as unknown[]
    expect(visionPoolSize(resolve(repoRoot, 'demo/server/pool/pool.json'))).toBe(manifest.length)
    expect(visionPoolSize(resolve(repoRoot, 'demo/src/does-not-exist.json'))).toBe(0)
    expect(visionPoolSize(resolve(repoRoot, 'package.json'))).toBe(0)
  })
})
