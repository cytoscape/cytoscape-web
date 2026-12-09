// @vitest-environment node
import { describe, expect, it } from 'vitest'

import type { Column } from '../../../../../models/TableModel/Column'
import type { ValueType } from '../../../../../models/TableModel/ValueType'
import { ValueTypeName } from '../../../../../models/TableModel/ValueTypeName'
import {
  getNumericColumnNames,
  hasNumericColumns,
  isNumericColumn,
} from './numericColumnUtils'

const col = (name: string, type: ValueTypeName): Column => ({ name, type })

const rowsFrom = (
  records: Record<string, ValueType>[],
): Map<string, Record<string, ValueType>> =>
  new Map(records.map((r, i) => [`row-${i}`, r]))

describe('isNumericColumn', () => {
  it.each([
    [ValueTypeName.Integer],
    [ValueTypeName.Double],
    [ValueTypeName.Long],
  ])('accepts a %s-typed column regardless of values', (type) => {
    expect(isNumericColumn(col('c', type), ['not-a-number'])).toBe(true)
  })

  it('accepts a string-typed column whose values are all numbers', () => {
    expect(isNumericColumn(col('c', ValueTypeName.String), [1, 2.5, -3])).toBe(
      true,
    )
  })

  it('ignores null and undefined values when checking', () => {
    expect(
      isNumericColumn(col('c', ValueTypeName.String), [1, null, undefined, 2]),
    ).toBe(true)
  })

  it('rejects a string column with any non-numeric value', () => {
    expect(isNumericColumn(col('c', ValueTypeName.String), [1, 'two'])).toBe(
      false,
    )
  })

  it('rejects a column with no non-null values, even a numeric-typed one', () => {
    expect(isNumericColumn(col('c', ValueTypeName.Integer), [])).toBe(false)
    expect(
      isNumericColumn(col('c', ValueTypeName.Integer), [null, undefined]),
    ).toBe(false)
  })
})

describe('getNumericColumnNames', () => {
  const columns = [
    col('score', ValueTypeName.Double),
    col('name', ValueTypeName.String),
    col('degree', ValueTypeName.String), // numeric by value, not by type
  ]
  const rows = rowsFrom([
    { score: 0.5, name: 'a', degree: 3 },
    { score: 1.5, name: 'b', degree: 7 },
  ])

  it('returns columns that are numeric by type or by value', () => {
    expect(getNumericColumnNames(columns, rows)).toEqual(['score', 'degree'])
  })

  it('returns an empty list for empty rows', () => {
    expect(getNumericColumnNames(columns, new Map())).toEqual([])
  })

  describe('with number list columns', () => {
    const listColumns = [
      col('score', ValueTypeName.Double),
      col('ints', ValueTypeName.ListInteger),
      col('doubles', ValueTypeName.ListDouble),
      col('longs', ValueTypeName.ListLong),
      col('genes', ValueTypeName.ListString),
      col('empty', ValueTypeName.ListDouble),
    ]
    const listRows = rowsFrom([
      {
        score: 1,
        ints: [1, 2],
        doubles: [0.5],
        longs: [3],
        genes: ['a'],
      },
    ])

    it('leaves list columns out by default', () => {
      expect(getNumericColumnNames(listColumns, listRows)).toEqual(['score'])
    })

    it('adds list_of_integer, list_of_double and list_of_long columns when asked', () => {
      expect(getNumericColumnNames(listColumns, listRows, true)).toEqual([
        'score',
        'ints',
        'doubles',
        'longs',
      ])
    })
  })
})

describe('hasNumericColumns', () => {
  it('is true when at least one column is numeric', () => {
    expect(
      hasNumericColumns(
        [col('name', ValueTypeName.String), col('n', ValueTypeName.Integer)],
        rowsFrom([{ name: 'a', n: 1 }]),
      ),
    ).toBe(true)
  })

  it('is false for undefined columns, undefined rows, or empty rows', () => {
    const columns = [col('n', ValueTypeName.Integer)]
    expect(hasNumericColumns(undefined, rowsFrom([{ n: 1 }]))).toBe(false)
    expect(hasNumericColumns(columns, undefined)).toBe(false)
    expect(hasNumericColumns(columns, new Map())).toBe(false)
  })

  it('counts a list_of_double column', () => {
    expect(
      hasNumericColumns(
        [col('name', ValueTypeName.String), col('x', ValueTypeName.ListDouble)],
        rowsFrom([{ name: 'a', x: [1.5, 2] }]),
      ),
    ).toBe(true)
  })

  it('skips list columns when includeLists is false', () => {
    const columns = [
      col('name', ValueTypeName.String),
      col('x', ValueTypeName.ListDouble),
    ]
    const rows = rowsFrom([{ name: 'a', x: [1.5, 2] }])
    expect(hasNumericColumns(columns, rows, false)).toBe(false)
    expect(
      hasNumericColumns(
        [...columns, col('n', ValueTypeName.Integer)],
        rowsFrom([{ name: 'a', x: [1.5, 2], n: 3 }]),
        false,
      ),
    ).toBe(true)
  })

  it('is false when no column qualifies', () => {
    expect(
      hasNumericColumns(
        [col('name', ValueTypeName.String)],
        rowsFrom([{ name: 'a' }]),
      ),
    ).toBe(false)
  })
})
