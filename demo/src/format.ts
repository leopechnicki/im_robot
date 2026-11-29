/** "4 ms", "0.3 ms", "12 ms": the real measured figure, one decimal under 10 ms. */
export function fmtMs(ms: number): string {
  return ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`
}

/** "0.004 s" for the timeout line; four decimals below 1 ms. */
export function fmtSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(ms < 1 ? 4 : 3)} s`
}

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * A pipeline value as shown in a chip. `xor_encode` / `byte_xor` produce control
 * and high bytes that render as tofu; show those as `\xNN` escapes (`\u{...}`
 * above 0xFF) so every step stays legible. Printable ASCII and `\` are kept,
 * with `\` doubled so an escape is never ambiguous.
 */
export function chipValue(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (ch === '\\') out += '\\\\'
    else if (c >= 0x20 && c <= 0x7e) out += ch
    else if (c <= 0xff) out += '\\x' + c.toString(16).padStart(2, '0')
    else out += `\\u{${c.toString(16)}}`
  }
  return out
}
