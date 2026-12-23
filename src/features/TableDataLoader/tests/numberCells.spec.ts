// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { Table, ValueTypeName } from '../../../models/TableModel'
import { ColumnAppendState } from '../model/ColumnAppendState'
import { ColumnAppendType } from '../model/ColumnAppendType'
import { ColumnAssignmentState } from '../model/ColumnAssignmentState'
import { ColumnAssignmentType } from '../model/ColumnAssignmentType'
import { createNetworkFromTableData } from '../model/impl/CreateNetworkFromTable'
import { joinRowsToTable } from '../model/impl/JoinTableToNetwork'
import {
  inferColumnType,
  parseValue,
  validateColumnValues,
  valueMatchesType,
} from '../model/impl/ParseValues'

const inferred = (cells: string[]): ValueTypeName | undefined =>
  inferColumnType(cells).inferredType

// Cytoscape Desktop guesses Integer, then Long, then Double
// (TypeUtil.guessDataTypes)
describe('a whole-number column', () => {
  it('infers as Integer', () => {
    expect(inferred(['1', '2', '3'])).toBe(ValueTypeName.Integer)
    expect(inferred(['-7', '+8'])).toBe(ValueTypeName.Integer)
  })

  it('infers as Long when a value does not fit in 32 bits', () => {
    expect(inferred(['1', '3000000000'])).toBe(ValueTypeName.Long)
  })

  it('infers as Double when a value has a fraction', () => {
    expect(inferred(['1', '2.5'])).toBe(ValueTypeName.Double)
  })

  it('checks the Integer and Long ranges', () => {
    expect(valueMatchesType('2147483647', ValueTypeName.Integer)).toBe(true)
    expect(valueMatchesType('2147483648', ValueTypeName.Integer)).toBe(false)
    expect(valueMatchesType('-2147483648', ValueTypeName.Integer)).toBe(true)
    expect(valueMatchesType('9223372036854775807', ValueTypeName.Long)).toBe(
      true,
    )
    expect(valueMatchesType('9223372036854775808', ValueTypeName.Long)).toBe(
      false,
    )
  })
})

describe('a list of whole numbers', () => {
  it('checks the Integer range of each item', () => {
    expect(valueMatchesType('1,2', ValueTypeName.ListInteger)).toBe(true)
    expect(valueMatchesType('1,3000000000', ValueTypeName.ListInteger)).toBe(
      false,
    )
    expect(valueMatchesType('1,3000000000', ValueTypeName.ListLong)).toBe(true)
  })
})

describe('a number with spaces around it', () => {
  it('names one node in a number-typed node column', () => {
    const columns: ColumnAssignmentState[] = [
      {
        name: 'source',
        dataType: ValueTypeName.Integer,
        meaning: ColumnAssignmentType.SourceNode,
        invalidValues: [],
      },
      {
        name: 'target',
        dataType: ValueTypeName.Integer,
        meaning: ColumnAssignmentType.TargetNode,
        invalidValues: [],
      },
    ]
    const rows = [
      { source: ' 1', target: '2' },
      { source: '1', target: '2 ' },
    ]
    const { cyNetwork } = createNetworkFromTableData(rows, columns, 'test')
    expect(cyNetwork.network.nodes).toHaveLength(2)
  })

  it('matches the number types', () => {
    expect(valueMatchesType(' 5', ValueTypeName.Integer)).toBe(true)
    expect(valueMatchesType('5 ', ValueTypeName.Long)).toBe(true)
    expect(valueMatchesType(' 2.5 ', ValueTypeName.Double)).toBe(true)
  })

  it('reads as the number', () => {
    expect(parseValue(' 5', ValueTypeName.Integer)).toBe(5)
    expect(parseValue(' 2.5 ', ValueTypeName.Double)).toBe(2.5)
  })

  it('does not make a numeric column String', () => {
    expect(inferred([' 5', '6', ' 7 '])).toBe(ValueTypeName.Integer)
  })
})

describe('a missing-number token', () => {
  it('does not make a numeric column String', () => {
    expect(inferred(['1', 'NA', '3'])).toBe(ValueTypeName.Integer)
    expect(inferred(['1.5', 'NaN', '#NUM!', 'null'])).toBe(ValueTypeName.Double)
  })

  it('stays text in a text column, and alone', () => {
    expect(inferred(['a', 'NA', 'b'])).toBe(ValueTypeName.String)
    expect(inferred(['abc', 'NA'])).toBe(ValueTypeName.String)
    expect(inferred(['foo', 'NA', 'NA'])).toBe(ValueTypeName.String)
    expect(inferred(['1', 'abc', 'NA'])).toBe(ValueTypeName.String)
    expect(inferred(['NA', 'NaN'])).toBe(ValueTypeName.String)
  })

  it('is invalid in a source or target node column of a number type', () => {
    const column: ColumnAssignmentState = {
      name: 'source',
      dataType: ValueTypeName.Integer,
      meaning: ColumnAssignmentType.SourceNode,
      invalidValues: [],
    }
    expect(
      validateColumnValues(column, [{ source: '1' }, { source: 'NA' }]),
    ).toEqual([1])
  })

  it('is matched exactly, so Na (sodium) is text', () => {
    expect(inferred(['1', 'Na'])).toBe(ValueTypeName.String)
  })

  it('is not an invalid value in a number column', () => {
    const column: ColumnAppendState = {
      name: 'count',
      dataType: ValueTypeName.Integer,
      meaning: ColumnAppendType.Attribute,
      invalidValues: [],
      rowsToJoin: [],
    }
    const rows = [{ count: '1' }, { count: 'NA' }, { count: 'x' }]
    expect(validateColumnValues(column, rows)).toEqual([2])
  })

  it('writes no value to a number column and text to a String column', () => {
    const table: Table = {
      id: 'nodes',
      columns: [{ name: 'name', type: ValueTypeName.String }],
      rows: new Map([
        ['1', { name: 'a' }],
        ['2', { name: 'b' }],
      ]),
    }
    const columns: ColumnAppendState[] = [
      {
        name: 'key',
        dataType: ValueTypeName.String,
        meaning: ColumnAppendType.Key,
        invalidValues: [],
        rowsToJoin: [],
      },
      {
        name: 'count',
        dataType: ValueTypeName.Integer,
        meaning: ColumnAppendType.Attribute,
        invalidValues: [],
        rowsToJoin: [],
      },
      {
        name: 'note',
        dataType: ValueTypeName.String,
        meaning: ColumnAppendType.Attribute,
        invalidValues: [],
        rowsToJoin: [],
      },
    ]
    const rows = [
      { key: 'a', count: 'NA', note: 'NA' },
      { key: 'b', count: ' 5', note: 'x' },
    ]

    const joined = joinRowsToTable(table, rows, columns, table.columns[0])

    expect(joined.rows.get('1')).toEqual({ name: 'a', note: 'NA' })
    expect(joined.rows.get('2')).toEqual({ name: 'b', count: 5, note: 'x' })
  })
})
