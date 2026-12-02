import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// Consumer smoke 2026-11-24: with `moduleResolution: "node"` (node10, which
// Next.js 15 still writes into a fresh tsconfig) TypeScript ignores
// `exports`, so `import 'imrobot/next'` had no types and `next build` failed.
// `typesVersions` must map every typed subpath to the same .d.ts as `exports`.
const pkg = JSON.parse(readFileSync(join(resolve(__dirname, '..'), 'package.json'), 'utf-8'))

type Leaf = { types?: string; default?: string }
type Entry = { import?: Leaf; require?: Leaf; types?: string; svelte?: string }
const exportsMap = pkg.exports as Record<string, Entry>

describe('package.json typesVersions', () => {
  const typed = Object.entries(exportsMap)
    .filter(([sub, cond]) => sub !== '.' && typeof cond.import?.types === 'string')
    .map(([sub, cond]) => [sub, cond.import!.types!] as const)

  it('has at least the server, next and hono subpaths', () => {
    const subs = typed.map(([sub]) => sub)
    expect(subs).toEqual(expect.arrayContaining(['./server', './next', './hono', './core']))
  })

  it.each(typed)('maps %s to the same declaration file as exports (import)', (sub, types) => {
    const map = pkg.typesVersions?.['*'] ?? {}
    expect(map[sub.slice(2)]).toEqual([types])
  })
})

// Consumer smoke 2026-11-30 (release gate): with one top-level `types` per
// entry, TypeScript CJS consumers (module node16/nodenext, a .cts file or a
// "type": "commonjs" project) read the ESM .d.ts of this "type": "module"
// package and refuse `require('imrobot/server')` (TS1471). Each condition must
// carry the declaration file of its own module format.
describe('package.json exports: types per module format', () => {
  const compiled = Object.entries(exportsMap).filter(([, cond]) => typeof cond.import === 'object')

  it.each(compiled)('%s: import -> .d.ts + .js, require -> .d.cts + .cjs', (_sub, cond) => {
    expect(cond.types, 'no top-level types condition (it shadows require)').toBeUndefined()
    expect(cond.import?.types).toMatch(/\.d\.ts$/)
    expect(cond.import?.default).toMatch(/\.js$/)
    expect(cond.require?.types).toMatch(/\.d\.cts$/)
    expect(cond.require?.default).toMatch(/\.cjs$/)
    expect(cond.require!.types!.replace(/\.d\.cts$/, '')).toBe(cond.import!.types!.replace(/\.d\.ts$/, ''))
    // `types` must come first inside each condition object.
    expect(Object.keys(cond.import!)[0]).toBe('types')
    expect(Object.keys(cond.require!)[0]).toBe('types')
  })
})
