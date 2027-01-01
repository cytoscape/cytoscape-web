// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { ValueTypeName } from '../../../models/TableModel'
import { applyDecimalDelimiter } from '../model/impl/ParseValues'

const convert = (
  cell: string | undefined,
  dataType: ValueTypeName,
  decimalDelimiter = ',',
  delimiter?: string,
) =>
  applyDecimalDelimiter(
    [{ col: cell }],
    [{ name: 'col', dataType, delimiter }],
    decimalDelimiter,
  )[0].col

describe('applyDecimalDelimiter', () => {
  it('changes the decimal delimiter of a number to a dot', () => {
    expect(convert('1,5', ValueTypeName.Double)).toBe('1.5')
    expect(convert('-1,5e-3', ValueTypeName.Double)).toBe('-1.5e-3')
    expect(convert('1_5', ValueTypeName.Double, '_')).toBe('1.5')
  })

  it.each([
    ValueTypeName.String,
    ValueTypeName.ListString,
    ValueTypeName.Boolean,
  ])('keeps the text of a %s column', (type) => {
    expect(convert('Smith, John', type)).toBe('Smith, John')
    expect(convert('1,5', type)).toBe('1,5')
  })

  it('keeps a cell of a number column that is not a number', () => {
    expect(convert('Smith, John', ValueTypeName.Double)).toBe('Smith, John')
    expect(convert('1.234,5', ValueTypeName.Double)).toBe('1.234,5')
    expect(convert('', ValueTypeName.Double)).toBe('')
    expect(convert(undefined, ValueTypeName.Double)).toBeUndefined()
  })

  it('changes every number of a list', () => {
    expect(convert('1,5|2,5', ValueTypeName.ListDouble, ',', '|')).toBe(
      '1.5|2.5',
    )
  })

  it('reads the delimiter as a decimal mark when lists use the same one', () => {
    expect(convert('1,5', ValueTypeName.ListLong)).toBe('1.5')
  })

  it('returns the same rows when the delimiter is a dot', () => {
    const rows = [{ col: '1.5' }]
    const columns = [{ name: 'col', dataType: ValueTypeName.Double }]
    expect(applyDecimalDelimiter(rows, columns, '.')).toBe(rows)
  })
})
