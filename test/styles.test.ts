import { describe, it, expect } from 'vitest'
import { getStyles, getTheme, ROBOT_SVG, WIDGET_CSS_VARS } from '../src/styles'

describe('styles', () => {
  it('getTheme returns light theme colors', () => {
    const theme = getTheme('light')
    expect(theme.bg).toBe('#fafafa')
    expect(theme.text).toBe('#1a1a1a')
    expect(theme.btnBg).toBe('#2563eb')
    // WCAG AA: 5.68:1 on #fafafa (was #888, 3.40:1)
    expect(theme.textMuted).toBe('#5B6275')
  })

  it('getTheme returns dark theme colors', () => {
    const theme = getTheme('dark')
    expect(theme.bg).toBe('#1a1a2e')
    expect(theme.text).toBe('#e0e0e0')
    // WCAG AA: white on #2563eb is 5.17:1 (was #3b82f6, 3.68:1)
    expect(theme.btnBg).toBe('#2563eb')
  })

  it('the button hover colour differs from the button colour in both themes', () => {
    for (const name of ['light', 'dark'] as const) {
      const theme = getTheme(name)
      expect(theme.btnHover).not.toBe(theme.btnBg)
    }
  })

  it('getStyles returns CSS string for light theme', () => {
    const css = getStyles('light')
    expect(css).toContain('.imrobot')
    expect(css).toContain('.imrobot-header')
    expect(css).toContain('.imrobot-challenge')
    expect(css).toContain('.imrobot-input')
    expect(css).toContain('.imrobot-btn')
    expect(css).toContain('#fafafa') // light bg
  })

  it('getStyles returns CSS string for dark theme', () => {
    const css = getStyles('dark')
    expect(css).toContain('#1a1a2e') // dark bg
    expect(css).toContain('#0f0f23') // dark input bg
  })

  it('ROBOT_SVG is a valid SVG string', () => {
    expect(ROBOT_SVG).toContain('<svg')
    expect(ROBOT_SVG).toContain('</svg>')
    expect(ROBOT_SVG).toContain('viewBox')
  })

  it('getStyles includes screenshot shield styles', () => {
    const css = getStyles('light')
    expect(css).toContain('imrobot-challenge--shielded')
    expect(css).toContain('imrobot-shield-notice')
    expect(css).toContain('blur')
  })

  it('getStyles includes timer styles', () => {
    const css = getStyles('light')
    expect(css).toContain('imrobot-timer')
    expect(css).toContain('imrobot-timer-fill')
    expect(css).toContain('imrobot-timer-fill--warn')
  })

  it('getTheme keeps returning plain hex (public ThemeColors contract)', () => {
    for (const name of ['light', 'dark'] as const) {
      for (const value of Object.values(getTheme(name))) {
        expect(value).toMatch(/^#[0-9a-fA-F]{3,8}$/)
      }
    }
  })

  it('getStyles exposes every colour as var(--imrobot-*, <getTheme hex>)', () => {
    for (const name of ['light', 'dark'] as const) {
      const css = getStyles(name)
      const theme = getTheme(name)
      for (const key of Object.keys(WIDGET_CSS_VARS) as Array<keyof typeof theme>) {
        expect(css).toContain(`var(${WIDGET_CSS_VARS[key]}, ${theme[key]})`)
      }
    }
  })

  it('getStyles uses no raw theme hex outside a var() fallback', () => {
    for (const name of ['light', 'dark'] as const) {
      const css = getStyles(name)
      // Strip every var(--imrobot-*, <fallback>) and check no theme colour is left bare.
      const stripped = css.replace(/var\(--imrobot-[a-z-]+, [^)]*\)/g, 'VAR')
      for (const value of Object.values(getTheme(name))) {
        expect(stripped).not.toContain(value)
      }
    }
  })

  it('with no variables set, the rendered colours equal getTheme()', () => {
    // A var() with its custom property unset computes to its fallback, so
    // resolving every fallback gives the CSS a host with no variables renders.
    for (const name of ['light', 'dark'] as const) {
      const theme = getTheme(name)
      let resolved = getStyles(name)
      // Innermost first, so a nested fallback (focus -> accent -> hex) resolves too.
      for (let prev = ''; prev !== resolved; ) {
        prev = resolved
        resolved = resolved.replace(/var\(--imrobot-[a-z-]+, ([^()]*)\)/g, '$1')
      }
      const block = (sel: string) => {
        const start = resolved.indexOf(`\n    ${sel} {`)
        expect(start, sel).toBeGreaterThanOrEqual(0)
        return resolved.slice(start, resolved.indexOf('}', start))
      }
      expect(block('.imrobot')).toContain(`background: ${theme.bg};`)
      expect(block('.imrobot')).toContain(`color: ${theme.text};`)
      expect(block('.imrobot')).toContain(`border: 2px solid ${theme.border};`)
      expect(block('.imrobot-btn')).toContain(`background: ${theme.btnBg};`)
      expect(block('.imrobot-btn')).toContain('color: #fff;')
      expect(block('.imrobot-footer')).toContain(`color: ${theme.textMuted};`)
      expect(block('.imrobot-input')).toContain(`background: ${theme.inputBg};`)
      expect(resolved).not.toContain('var(--imrobot-')
    }
  })

  it('gives touch screens 44 px targets in the standard size only', () => {
    const touch = '@media (max-width: 480px), (pointer: coarse)'
    for (const name of ['light', 'dark'] as const) {
      const css = getStyles(name)
      const at = css.indexOf(touch)
      expect(at).toBeGreaterThanOrEqual(0)
      const block = css.slice(at, css.indexOf('}', at))
      for (const sel of ['.imrobot-input', '.imrobot-btn', '.imrobot-status button']) {
        expect(block).toContain(sel)
      }
      expect(block).toContain('min-height: 44px;')
      expect(getStyles(name, 'compact')).not.toContain(touch)
    }
  })
})
