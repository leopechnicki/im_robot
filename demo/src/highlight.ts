/**
 * Tiny syntax highlighter for the demo's own snippets (ts/tsx, py, bash, json,
 * html-like). Not a parser: one ordered regex per language, enough for
 * readable colour on hand-written examples. Output is escaped HTML.
 */
export type Lang = 'ts' | 'tsx' | 'py' | 'bash' | 'json' | 'html' | 'vue' | 'svelte'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const JS_KW =
  'import|from|export|default|const|let|var|await|async|function|return|new|if|else|for|of|in|true|false|null|undefined|type|interface|class|try|catch|throw|typeof|as'
const PY_KW =
  'from|import|def|async|await|return|class|if|elif|else|for|in|not|and|or|True|False|None|with|as|try|except|raise|lambda|print'

interface Rule {
  re: string
  cls: string
}

const RULES: Record<'js' | 'py' | 'bash' | 'json' | 'markup', Rule[]> = {
  js: [
    { re: String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`, cls: 'c' },
    {
      re: String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|` + '`(?:[^`\\\\]|\\\\.)*`',
      cls: 's',
    },
    { re: String.raw`\b(?:${JS_KW})\b`, cls: 'k' },
    { re: String.raw`\b\d[\d_]*(?:\.\d+)?\b`, cls: 'n' },
    { re: String.raw`\b[A-Za-z_$][\w$]*(?=\s*\()`, cls: 'f' },
  ],
  py: [
    { re: String.raw`#[^\n]*`, cls: 'c' },
    { re: String.raw`"""[\s\S]*?"""|f?"(?:[^"\\\n]|\\.)*"|f?'(?:[^'\\\n]|\\.)*'`, cls: 's' },
    { re: String.raw`@[A-Za-z_][\w.]*`, cls: 'f' },
    { re: String.raw`\b(?:${PY_KW})\b`, cls: 'k' },
    { re: String.raw`\b\d[\d_]*(?:\.\d+)?\b`, cls: 'n' },
    { re: String.raw`\b[A-Za-z_][\w]*(?=\()`, cls: 'f' },
  ],
  bash: [
    { re: String.raw`#[^\n]*`, cls: 'c' },
    { re: String.raw`'[^'\n]*'|"(?:[^"\\\n]|\\.)*"`, cls: 's' },
    { re: String.raw`(?:^|(?<=\n))\s*(?:\$ )?(?:npm|npx|pip|claude|python|curl)\b`, cls: 'f' },
    { re: String.raw`\s--?[A-Za-z][\w-]*`, cls: 'k' },
  ],
  json: [
    { re: String.raw`"(?:[^"\\\n]|\\.)*"(?=\s*:)`, cls: 'f' },
    { re: String.raw`"(?:[^"\\\n]|\\.)*"`, cls: 's' },
    { re: String.raw`\b(?:true|false|null)\b`, cls: 'k' },
    { re: String.raw`-?\b\d+(?:\.\d+)?\b`, cls: 'n' },
  ],
  markup: [
    { re: String.raw`<!--[\s\S]*?-->|\/\/[^\n]*`, cls: 'c' },
    { re: String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`, cls: 's' },
    { re: String.raw`<\/?[A-Za-z][\w.-]*|\/?>`, cls: 'k' },
    { re: String.raw`\b(?:${JS_KW})\b`, cls: 'k' },
    { re: String.raw`\b[A-Za-z_$][\w$]*(?=\s*\()`, cls: 'f' },
  ],
}

const FAMILY: Record<Lang, keyof typeof RULES> = {
  ts: 'js',
  tsx: 'markup',
  py: 'py',
  bash: 'bash',
  json: 'json',
  html: 'markup',
  vue: 'markup',
  svelte: 'markup',
}

const compiled = new Map<string, { re: RegExp; classes: string[] }>()

function compile(family: keyof typeof RULES) {
  let c = compiled.get(family)
  if (!c) {
    const rules = RULES[family]
    c = {
      re: new RegExp(rules.map((r) => `(${r.re})`).join('|'), 'g'),
      classes: rules.map((r) => r.cls),
    }
    compiled.set(family, c)
  }
  return c
}

export function highlight(code: string, lang: Lang): string {
  const { re, classes } = compile(FAMILY[lang])
  let out = ''
  let last = 0
  re.lastIndex = 0
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m[0] === '') {
      re.lastIndex++
      continue
    }
    const group = m.slice(1).findIndex((g) => g !== undefined)
    out += esc(code.slice(last, m.index))
    out += `<span class="tok-${classes[group]}">${esc(m[0])}</span>`
    last = m.index + m[0].length
  }
  return out + esc(code.slice(last))
}
