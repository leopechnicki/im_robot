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
