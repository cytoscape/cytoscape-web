// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { ValueTypeName } from '../../../models/TableModel'
import { DelimiterType } from '../model/DelimiterType'
import {
  generateInferredColumnAppend,
  generateInferredColumnAssignment,
  valueMatchesType,
} from '../model/impl/ParseValues'

describe('valueMatchesType', () => {
  it('returns true for string value and ValueTypeName.String', () => {
    const result = valueMatchesType('hello', ValueTypeName.String)
    expect(result).toBe(true)
  })

  it('returns true for integer value and ValueTypeName.Integer', () => {
    const result = valueMatchesType('123', ValueTypeName.Integer)
    expect(result).toBe(true)
  })

  it('returns true for long value and ValueTypeName.Long', () => {
    const result = valueMatchesType('1234567890', ValueTypeName.Long)
    expect(result).toBe(true)
  })

  it('returns true for double value and ValueTypeName.Double', () => {
    const result = valueMatchesType('3.14', ValueTypeName.Double)
    expect(result).toBe(true)
  })

  it('returns true for boolean value and ValueTypeName.Boolean', () => {
    const result = valueMatchesType('true', ValueTypeName.Boolean)
    expect(result).toBe(true)
  })

  it('returns true for list of strings value and ValueTypeName.ListString', () => {
    const result = valueMatchesType(
      'apple,banana,orange',
      ValueTypeName.ListString,
      DelimiterType.Comma,
    )
    expect(result).toBe(true)
  })

  it('returns true for list of integers value and ValueTypeName.ListInteger', () => {
    const result = valueMatchesType(
      '1,2,3',
      ValueTypeName.ListInteger,
      DelimiterType.Comma,
    )
    expect(result).toBe(true)
  })

  it('returns true for list of longs value and ValueTypeName.ListLong', () => {
    const result = valueMatchesType(
      '1234567890,9876543210',
      ValueTypeName.ListLong,
      DelimiterType.Comma,
    )
    expect(result).toBe(true)
  })

  it('returns true for list of doubles value and ValueTypeName.ListDouble', () => {
    const result = valueMatchesType(
      '1.23,4.56,7.89',
      ValueTypeName.ListDouble,
      DelimiterType.Comma,
    )
    expect(result).toBe(true)
  })

  it('returns true for list of booleans value and ValueTypeName.ListBoolean', () => {
    const result = valueMatchesType(
      'true,false,true',
      ValueTypeName.ListBoolean,
      DelimiterType.Comma,
    )
    expect(result).toBe(true)
  })

  it('returns false for invalid value and any other ValueTypeName', () => {
    const result = valueMatchesType('invalid', '' as ValueTypeName)
    expect(result).toBe(false)
  })

  // The pattern used to read as "starts with true" or "ends with false" (#1038)
  it.each(['truex', 'xfalse', 'true or false', 'maybe'])(
    'rejects %j as a Boolean',
    (value) => {
      expect(valueMatchesType(value, ValueTypeName.Boolean)).toBe(false)
      expect(
        valueMatchesType(
          `true,${value}`,
          ValueTypeName.ListBoolean,
          DelimiterType.Comma,
        ),
      ).toBe(false)
    },
  )

  it('accepts a Boolean in any case, with surrounding spaces', () => {
    expect(valueMatchesType('TRUE ', ValueTypeName.Boolean)).toBe(true)
    expect(valueMatchesType(' False', ValueTypeName.Boolean)).toBe(true)
    expect(
      valueMatchesType(
        'false, TRUE',
        ValueTypeName.ListBoolean,
        DelimiterType.Comma,
      ),
    ).toBe(true)
  })
})

// A row shorter than the header leaves its last cells undefined, and type
// inference checks them against every type (#1041 review)
describe('a missing cell', () => {
  it.each(Object.values(ValueTypeName))('does not match %s', (type) => {
    expect(valueMatchesType(undefined as unknown as string, type)).toBe(false)
  })

  it('does not stop type inference', () => {
    const rows = [
      { name: 'a', score: '1.5', ok: 'true' },
      { name: 'b', score: '2.5' },
    ]

    expect(
      generateInferredColumnAppend(rows).map((c) => [c.name, c.dataType]),
    ).toEqual([
      ['name', ValueTypeName.String],
      ['score', ValueTypeName.Double],
      ['ok', ValueTypeName.Boolean],
    ])
    expect(
      generateInferredColumnAssignment(rows).map((c) => c.dataType),
    ).toEqual([
      ValueTypeName.String,
      ValueTypeName.Double,
      ValueTypeName.Boolean,
    ])
  })
})

// An empty cell holds no value: it is skipped when values are checked and
// written (#1036), so it must not decide the column type either (#1059)
describe('an empty cell', () => {
  it('does not stop type inference', () => {
    const rows = [
      { name: 'a', score: '1.5', count: '3', ok: 'true' },
      { name: 'b', score: '', count: '', ok: '' },
      { name: 'c', score: '2.5', count: '4', ok: 'false' },
    ]

    expect(
      generateInferredColumnAppend(rows).map((c) => [c.name, c.dataType]),
    ).toEqual([
      ['name', ValueTypeName.String],
      ['score', ValueTypeName.Double],
      ['count', ValueTypeName.Double],
      ['ok', ValueTypeName.Boolean],
    ])
    expect(
      generateInferredColumnAssignment(rows).map((c) => c.dataType),
    ).toEqual([
      ValueTypeName.String,
      ValueTypeName.Double,
      ValueTypeName.Double,
      ValueTypeName.Boolean,
    ])
  })

  it('leaves a column with no values as String', () => {
    const rows = [
      { name: 'a', note: '' },
      { name: 'b', note: '' },
    ]

    expect(generateInferredColumnAppend(rows)[1].dataType).toBe(
      ValueTypeName.String,
    )
    expect(generateInferredColumnAssignment(rows)[1].dataType).toBe(
      ValueTypeName.String,
    )
  })
})
