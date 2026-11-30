// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

// ---------------------------------------------------------------------------
// Lex (1.0.0 review) read every image answer out of the deployed bundle. This
// test greps the BUILT demo (demo/dist: html, js, css, source maps, images,
// everything Vercel serves) for every string of the image pool.
//
// - Questions, pool ids, image names and the pool's field names: 0 hits.
//   Questions sit next to answers in the pool, so no question = no pool data.
// - Answers: 0 hits, except a common word that the page's own copy uses
//   or the library (e.g. "robot", "agent", "three") may appear, but never more
//   often than those source files (demo pages, demo/src, src/) use it.
//
// Runs when demo/dist exists. CI builds the demo first and sets
// REQUIRE_DEMO_DIST=1 so a missing build fails instead of skipping.
// ---------------------------------------------------------------------------

interface Entry {
  id: string
  question: string
  answer: string
  acceptableAnswers?: string[]
  file: string
  recorded: { answer: string }
}

const repoRoot = resolve(__dirname, '..')
const dist = resolve(repoRoot, 'demo/dist')
const pool = JSON.parse(
  readFileSync(resolve(repoRoot, 'demo/server/pool/pool.json'), 'utf8'),
) as Entry[]
const hasDist = existsSync(resolve(dist, 'index.html'))
const required = process.env.REQUIRE_DEMO_DIST === '1'

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const read = (files: string[]) =>
  files.map((f) => ({ f: relative(repoRoot, f), text: readFileSync(f).toString('latin1') }))

/** Whole-word, case-insensitive occurrences of `word` in `text`. */
function count(text: string, word: string): number {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return (text.match(new RegExp(`(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`, 'gi')) ?? []).length
}

describe('built demo carries no image-pool data', () => {
  it('demo/dist exists when required', () => {
    if (required) expect(hasDist, 'demo/dist is missing: build the demo first').toBe(true)
  })

  it.skipIf(!hasDist)('has no pool questions, ids, image names or pool fields', () => {
    const files = read(walk(dist))
    const all = files.map((x) => x.text).join('\n')
    for (const e of pool) {
      expect(all, e.question).not.toContain(e.question)
      expect(all).not.toContain(e.id)
      expect(all).not.toContain(e.file.replace('/pool/', ''))
    }
    // Pool records as data: JSON keys or minified object keys. ("recorded" alone
    // is also a CSS class of the replay line, so match the key form.)
    for (const field of [
      'acceptableAnswers',
      '"recorded":',
      'recorded:{',
      'image-pool',
      '/pool/',
    ]) {
      expect(all, field).not.toContain(field)
    }
    // No pool image in the static output at all.
    expect(walk(dist).some((f) => f.endsWith('.webp') && /[0-9a-f]{12}\.webp$/.test(f))).toBe(false)
  })

  it.skipIf(!hasDist)(
    'every answer string: 0 hits beyond the page copy that uses the same word',
    () => {
      const built = read(walk(dist))
        .filter((x) => !/\.(woff2?|png|jpe?g|webp|ico)$/.test(x.f))
        .map((x) => x.text)
        .join('\n')
      // Everything the build is made from, minus the server (where the pool lives):
      // the two pages, the demo scripts and styles, and the library they bundle.
      const srcFiles = [
        resolve(repoRoot, 'demo/index.html'),
        resolve(repoRoot, 'demo/docs.html'),
        ...walk(resolve(repoRoot, 'demo/src')),
        ...walk(resolve(repoRoot, 'src')),
      ]
      const source = read(srcFiles)
        .map((x) => x.text)
        .join('\n')
      const answers = new Set<string>()
      for (const e of pool) {
        for (const a of [e.answer, ...(e.acceptableAnswers ?? []), e.recorded.answer]) {
          answers.add(a.toLowerCase())
        }
      }
      const report: string[] = []
      for (const a of answers) {
        // One- and two-character answers ("2", "7") occur in any minified file;
        // the structural test above proves the pool is absent for those.
        if (a.length < 3) continue
        const inDist = count(built, a)
        const inSource = count(source, a)
        // A word the page copy also uses could hide one leaked copy under its
        // source count; the structural test above (no questions, ids, file names
        // or pool fields) is what catches a bundled pool.
        if (inDist > inSource) report.push(`${a}: ${inDist} hits in dist, ${inSource} in page copy`)
      }
      expect(report).toEqual([])
    },
  )
})
