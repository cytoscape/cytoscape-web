// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { ValueTypeName } from '../ValueTypeName'
import { cellText } from './cellText'

describe('cellText', () => {
  it('writes a missing value as an empty string', () => {
    expect(cellText(undefined, ValueTypeName.String, '|')).toBe('')
    expect(cellText(null, ValueTypeName.Long, '|')).toBe('')
  })

  it('writes whole numbers of 1e21 and above in plain digits', () => {
    expect(cellText(1e21, ValueTypeName.Long, '|')).toBe('1000000000000000000000')
    expect(cellText(-1e21, ValueTypeName.Integer, '|')).toBe(
      '-1000000000000000000000',
    )
    expect(cellText([1e21, 2], ValueTypeName.ListLong, '|')).toBe(
      '1000000000000000000000|2',
    )
  })

  it('keeps the exponent for a Double', () => {
    expect(cellText(1e21, ValueTypeName.Double, '|')).toBe('1e+21')
  })

  it('joins list items with the delimiter', () => {
    expect(cellText(['a', 'b'], ValueTypeName.ListString, ';')).toBe('a;b')
    expect(cellText([true, false], ValueTypeName.ListBoolean, '|')).toBe(
      'true|false',
    )
  })
})
