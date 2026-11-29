import { describe, it, expect } from 'vitest'
import { chipValue } from '../demo/src/format'

describe('demo chipValue', () => {
  it('keeps printable ASCII as is', () => {
    expect(chipValue('apples:3 ~!')).toBe('apples:3 ~!')
  })
  it('escapes control and high bytes so XOR output never renders as tofu', () => {
    expect(chipValue('\x1fQS\x7f\xae')).toBe('\\x1fQS\\x7f\\xae')
    expect(chipValue('a☃')).toBe('a\\u{2603}')
  })
  it('doubles a literal backslash so escapes stay unambiguous', () => {
    expect(chipValue('\\x41')).toBe('\\\\x41')
    expect(chipValue('\\x41')).not.toBe(chipValue('A'))
  })
})
