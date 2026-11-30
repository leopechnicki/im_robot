// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// ---------------------------------------------------------------------------
// RELEASE GATE WIRING. Leo: "tests all types of implementation that we have
// and then if it pass we publish". .github/workflows/release-gate.yml tests
// every shipped implementation on one commit; this file fails the build when
// a job that publishes, tags, releases or holds publishing credentials could
// run without that gate being green on the commit it ships.
// (crew/data/imrobot_cicd_gate/ in leo-agents: audit, report.)
// ---------------------------------------------------------------------------

const repoRoot = resolve(__dirname, '..')
const wfDir = resolve(repoRoot, '.github/workflows')
const wf = (name: string) => readFileSync(resolve(wfDir, name), 'utf8').replace(/\r\n/g, '\n')
const GATE_FILE = 'release-gate.yml'

/** Top-level jobs of a workflow file: name -> its block of lines (no YAML dependency). */
function jobsOf(yml: string): Map<string, string> {
  const lines = yml.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l))
  const out = new Map<string, string>()
  if (start < 0) return out
  let name = ''
  let block: string[] = []
  for (const l of lines.slice(start + 1)) {
    const head = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l)
    if (head || /^\S/.test(l)) {
      if (name) out.set(name, block.join('\n'))
      if (!head) break
      name = head[1]
      block = []
    } else block.push(l)
  }
  if (name) out.set(name, block.join('\n'))
  return out
}

function needsOf(block: string): string[] {
  const m = /^ {4}needs:\s*(.+)$/m.exec(block)
  return m
    ? m[1]
        .replace(/[[\]\s]/g, '')
        .split(',')
        .filter(Boolean)
    : []
}

/** Job-level `if:` (one line or a folded/literal block). */
function jobIfOf(block: string): string {
  const lines = block.split('\n')
  const i = lines.findIndex((l) => /^ {4}if:/.test(l))
  if (i < 0) return ''
  const out = [lines[i].replace(/^ {4}if:\s*/, '')]
  for (const l of lines.slice(i + 1)) {
    if (!/^ {5,}\S/.test(l)) break
    out.push(l.trim())
  }
  return out.join(' ')
}

/** A step that puts something in front of users: a registry, a release, a tag, a dispatch. */
const SHIPS = new RegExp(
  [
    String.raw`\b(?:npm|pnpm|yarn npm) publish\b`,
    String.raw`\btwine upload\b`,
    String.raw`pypa/gh-action-pypi-publish`,
    String.raw`action-gh-release`,
    String.raw`\bgh release (?:create|upload|edit)\b`,
    String.raw`\bgit push\b[^\n]*(?:--tags|refs/tags|\btag\b)`,
    String.raw`\bgit tag\b`,
    String.raw`\bgh workflow run\b`,
    String.raw`/dispatches\b`,
  ].join('|'),
)

/** A job holding publishing credentials ships even if no verb above appears in it. */
const HOLDS_CREDENTIALS =
  /^\s+id-token:\s*write\b|^ {4}environment:|create-github-app-token|secrets\.(?:NPM_TOKEN|PYPI_[A-Z_]*|RELEASE_APP_PRIVATE_KEY)\b/m

/** Status functions make a job run although a job it needs failed. */
const RUNS_PAST_FAILURE = /\b(?:always|cancelled|failure)\s*\(/

/**
 * Every job of one workflow file that ships, and what is wrong with it: it does
 * not (transitively) need a job calling release-gate.yml, a job on that chain
 * runs past a failed need, or the gate itself may fail softly.
 */
function auditWorkflow(file: string, yml: string): { shipping: string[]; bad: string[] } {
  const jobs = jobsOf(yml)
  const isGate = (j: string) =>
    new RegExp(String.raw`^ {4}uses:\s*\./\.github/workflows/release-gate\.yml\s*$`, 'm').test(
      jobs.get(j) ?? '',
    )
  const shipping: string[] = []
  const bad: string[] = []
  for (const [job, block] of jobs) {
    if (isGate(job)) {
      if (/continue-on-error/.test(block)) bad.push(`${file}:${job}: gate has continue-on-error`)
      continue
    }
    // Comments and quoted echo text only talk about shipping; what else runs on the line counts.
    const acting = block
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .map((l) => l.replace(/\becho\s+(?:"[^"]*"|'[^']*')/g, 'echo'))
      .join('\n')
    if (!SHIPS.test(acting) && !HOLDS_CREDENTIALS.test(acting)) continue
    const id = `${file}:${job}`
    shipping.push(id)
    const chain = new Set<string>()
    let reachesGate = false
    const walk = (j: string) => {
      if (chain.has(j)) return
      chain.add(j)
      for (const n of needsOf(jobs.get(j) ?? '')) {
        if (isGate(n)) reachesGate = true
        else walk(n)
      }
    }
    walk(job)
    if (!reachesGate) bad.push(`${id}: does not need the release gate`)
    for (const j of chain) {
      const cond = jobIfOf(jobs.get(j) ?? '')
      if (RUNS_PAST_FAILURE.test(cond)) bad.push(`${id}: ${j} has if: ${cond}`)
      if (/^ {4}continue-on-error:/m.test(jobs.get(j) ?? ''))
        bad.push(`${id}: ${j} has continue-on-error`)
    }
  }
  return { shipping, bad }
}

describe('release-gate.yml: every implementation on one commit', () => {
  const y = wf(GATE_FILE)
  const jobs = jobsOf(y)

  it('runs on pull requests, on main, by hand and when called, and returns the tested commit', () => {
    for (const s of ['pull_request:', 'push:', 'workflow_dispatch:', 'workflow_call:'])
      expect(y, s).toContain(s)
    expect(y).toMatch(
      /outputs:\n {6}sha:\n[^\n]*\n {8}value: \$\{\{ jobs\.release-gate\.outputs\.sha \}\}/,
    )
  })

  it('tests every implementation: CI + Python suites, packed npm consumer, wheel/sdist, rule 11', () => {
    expect(jobs.get('ci')).toMatch(/uses: \.\/\.github\/workflows\/ci\.yml/)
    expect(jobs.get('python')).toMatch(/uses: \.\/\.github\/workflows\/python\.yml/)
    for (const j of ['ci', 'python']) {
      expect(jobs.get(j), `${j} tests the resolved commit`).toContain(
        'ref: ${{ needs.resolve.outputs.sha }}',
      )
    }
    expect(jobs.get('npm-package')).toContain('node scripts/consumer-smoke.mjs')
    expect(jobs.get('python-wheel')).toContain('python scripts/wheel_smoke.py')
    const r11 = jobs.get('rule-11') ?? ''
    expect(r11).toContain('banned_provider_check.py --source')
    expect(r11).toMatch(/banned_provider_check\.py "\$RUNNER_TEMP"\/npm\/imrobot-\*\.tgz/)
    expect(r11).toMatch(/imrobot-\*\.whl "\$RUNNER_TEMP"\/py\/imrobot-\*\.tar\.gz/)
    // Every job that checks out code checks out the resolved commit, never a moving ref.
    for (const [name, block] of jobs) {
      if (name === 'resolve' || !block.includes('actions/checkout')) continue
      expect(block, `${name} checks out the resolved commit`).toContain(
        'ref: ${{ needs.resolve.outputs.sha }}',
      )
    }
  })

  it('covers every supported Node (engines) and Python (requires-python) version', () => {
    const engines = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')).engines.node
    expect(engines).toBe('>=20.0.0')
    expect(jobs.get('npm-package')).toMatch(/node-version: \[20, 22, 24\]/)
    const pyproject = readFileSync(resolve(repoRoot, 'python/pyproject.toml'), 'utf8')
    expect(pyproject).toMatch(/requires-python = ">=3\.9"/)
    const wheel = jobs.get('python-wheel') ?? ''
    for (const v of ['3.9', '3.10', '3.11', '3.12', '3.13'])
      expect(wheel, v).toContain(`python-version: '${v}'`)
    for (const os of ['ubuntu', 'macos-latest', 'windows-latest']) expect(wheel, os).toContain(os)
    for (const extra of ['base', 'fastapi', 'wba', 'langchain', 'crewai', 'sdist'])
      expect(wheel, extra).toContain(extra)
  })

  it('"Release gate" is green only if every other job succeeded, and nothing in the gate fails softly', () => {
    const final = jobs.get('release-gate') ?? ''
    expect(final).toContain('name: Release gate')
    const others = [...jobs.keys()].filter((j) => j !== 'release-gate')
    expect(needsOf(final).sort()).toEqual(others.sort())
    expect(final).toContain(`"$TOTAL" -ne ${others.length}`)
    expect(final).toContain('select(.value.result != "success")')
    expect(y).not.toContain('continue-on-error')
    expect(y).not.toMatch(/\|\|\s*(?:true|:|exit 0)\b/)
    expect(y).not.toMatch(/set \+e/)
  })

  it('the called suites test the commit they are given; CI job names stay what the ruleset requires', () => {
    for (const f of ['ci.yml', 'python.yml']) {
      const t = wf(f)
      expect(t, f).toMatch(/workflow_call:\n {4}inputs:\n {6}ref:/)
      const checkouts =
        t.match(
          /uses: actions\/checkout@v4\n(?: {8}with:\n {10}ref: \$\{\{ inputs\.ref \|\| github\.sha \}\})?/g,
        ) ?? []
      expect(checkouts.length, `${f} has checkouts`).toBeGreaterThan(0)
      for (const c of checkouts)
        expect(c, `${f}: every checkout takes inputs.ref`).toContain('inputs.ref || github.sha')
    }
    expect(wf('ci.yml')).toContain('name: CI / Node ${{ matrix.node-version }}')
  })
})

describe('publish paths: nothing ships unless the gate is green on that commit', () => {
  it('every job that publishes, tags, releases or holds publishing credentials needs the release gate', () => {
    const shipping: string[] = []
    const bad: string[] = []
    for (const f of readdirSync(wfDir).filter((n) => /\.ya?ml$/.test(n) && n !== GATE_FILE)) {
      const r = auditWorkflow(f, wf(f))
      shipping.push(...r.shipping)
      bad.push(...r.bad)
    }
    // The parser must find the jobs that ship, or this test proves nothing.
    expect(shipping).toEqual(
      expect.arrayContaining([
        'auto-release.yml:release',
        'auto-release.yml:publish',
        'auto-release.yml:bump',
        'publish.yml:publish',
        'publish-python.yml:build-and-publish',
      ]),
    )
    expect(bad).toEqual([])
  })

  it('uploads and tags use the commit the gate tested, and refuse a moved tag', () => {
    const pub = jobsOf(wf('publish.yml'))
    expect(pub.get('gate')).toContain('ref: ${{ inputs.tag || github.sha }}')
    expect(pub.get('publish')).toContain('ref: ${{ needs.gate.outputs.sha }}')
    expect(pub.get('publish')).toMatch(/TAG_SHA.*\n.*"\$TAG_SHA" = "\$SHA"/)

    const py = jobsOf(wf('publish-python.yml'))
    expect(py.get('gate')).toContain('ref: ${{ github.sha }}')
    expect(py.get('build-and-publish')).toContain('ref: ${{ needs.gate.outputs.sha }}')
    expect(py.get('build-and-publish')).toMatch(/"\$TAG_SHA" = "\$SHA"/)
    expect(py.get('build-and-publish')).toContain(
      'banned_provider_check.py dist/imrobot-*.whl dist/imrobot-*.tar.gz',
    )

    const ar = jobsOf(wf('auto-release.yml'))
    expect(ar.get('gate')).toContain('ref: ${{ github.sha }}')
    expect(ar.get('release')).toContain('ref: ${{ needs.gate.outputs.sha }}')
  })

  it('rule 11 on the npm path uses the shared scanner (no inline copy of the banned name)', () => {
    const pub = jobsOf(wf('publish.yml')).get('publish') ?? ''
    expect(pub).toMatch(/banned_provider_check\.py "\$RUNNER_TEMP"\/pack\/imrobot-\*\.tgz/)
  })

  it('a dry run uploads nothing', () => {
    const pub = jobsOf(wf('publish.yml')).get('publish') ?? ''
    expect(pub).toMatch(/if \[ "\$DRY_RUN" = "true" \]; then\n\s+npm publish --dry-run/)
    expect(pub).toContain('if: ${{ !inputs.dry-run }}')
  })

  it('a red gate is named in the Auto Release guard, which turns the run red', () => {
    const guard = jobsOf(wf('auto-release.yml')).get('guard') ?? ''
    expect(needsOf(guard)).toContain('gate')
    expect(guard).toContain('GATE_RESULT: ${{ needs.gate.result }}')
    expect(guard).toMatch(/if \[ "\$GATE_RESULT" != "success" \]; then\n[^\n]*exit 1/)
  })

  it('the audit itself catches the bypasses it exists for', () => {
    const wfText = (jobs: string) => `name: x\non: push\njobs:\n${jobs}`
    const gate = '  gate:\n    uses: ./.github/workflows/release-gate.yml\n'
    const cases: Record<string, string> = {
      'no needs': '  p:\n    runs-on: x\n    steps:\n      - run: npm publish\n',
      'needs another job only':
        '  t:\n    runs-on: x\n  p:\n    needs: t\n    steps:\n      - run: npm publish\n',
      'if: always()':
        gate + '  p:\n    needs: gate\n    if: always()\n    steps:\n      - run: npm publish\n',
      'if: !cancelled() on the chain':
        gate +
        '  b:\n    needs: gate\n    if: ${{ !cancelled() }}\n    steps:\n      - run: true\n' +
        '  p:\n    needs: b\n    steps:\n      - run: npm publish\n',
      'folded if: failure()':
        gate +
        '  p:\n    needs: gate\n    if: >-\n      success() ||\n      failure()\n    steps:\n      - run: twine upload dist/*\n',
      'credentials only (OIDC)':
        '  p:\n    permissions:\n      id-token: write\n    steps:\n      - run: ./ship.sh\n',
      'environment only': '  p:\n    environment: pypi\n    steps:\n      - run: ./ship.sh\n',
      'git tag + push': '  p:\n    steps:\n      - run: git tag v1 && git push origin v1\n',
      'echo then publish':
        '  p:\n    steps:\n      - run: |\n          echo "npm publish next"; npm publish\n',
      'soft gate':
        '  gate:\n    uses: ./.github/workflows/release-gate.yml\n    continue-on-error: true\n' +
        '  p:\n    needs: gate\n    steps:\n      - run: npm publish\n',
      'some other reusable workflow':
        '  gate:\n    uses: ./.github/workflows/ci.yml\n  p:\n    needs: gate\n    steps:\n      - run: npm publish\n',
    }
    for (const [name, jobs] of Object.entries(cases)) {
      expect(auditWorkflow('t.yml', wfText(jobs)).bad, name).not.toEqual([])
    }
    const okJobs =
      gate +
      "  p:\n    needs: gate\n    if: github.ref == 'refs/heads/main'\n    steps:\n      - run: npm publish\n"
    expect(auditWorkflow('t.yml', wfText(okJobs))).toEqual({ shipping: ['t.yml:p'], bad: [] })
  })
})
