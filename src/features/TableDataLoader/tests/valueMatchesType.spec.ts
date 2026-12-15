// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { ValueTypeName } from '../../../models/TableModel'
import { ColumnAppendState } from '../model/ColumnAppendState'
import { ColumnAppendType } from '../model/ColumnAppendType'
import { ColumnAssignmentState } from '../model/ColumnAssignmentState'
import { ColumnAssignmentType } from '../model/ColumnAssignmentType'
import { DelimiterType } from '../model/DelimiterType'
import { createNetworkFromTableData } from '../model/impl/CreateNetworkFromTable'
import { joinRowsToTable } from '../model/impl/JoinTableToNetwork'
import {
  generateInferredColumnAppend,
  generateInferredColumnAssignment,
  validateColumnValues,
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
      ['count', ValueTypeName.Integer],
      ['ok', ValueTypeName.Boolean],
    ])
    expect(
      generateInferredColumnAssignment(rows).map((c) => c.dataType),
    ).toEqual([
      ValueTypeName.String,
      ValueTypeName.Double,
      ValueTypeName.Integer,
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

// A cell of only spaces or tabs holds no value either. Inference, the
// invalid-value check and both writers must agree on that, or a column
// inferred as a number would be written with NaN for such a cell.
describe('a whitespace-only cell', () => {
  it('does not stop type inference', () => {
    const rows = [
      { name: 'a', count: '3', ok: 'true' },
      { name: 'b', count: '  ', ok: '\t' },
      { name: 'c', count: '4', ok: 'false' },
    ]

    expect(generateInferredColumnAppend(rows).map((c) => c.dataType)).toEqual([
      ValueTypeName.String,
      ValueTypeName.Integer,
      ValueTypeName.Boolean,
    ])
    expect(
      generateInferredColumnAssignment(rows).map((c) => c.dataType),
    ).toEqual([
      ValueTypeName.String,
      ValueTypeName.Integer,
      ValueTypeName.Boolean,
    ])
  })

  it('is not reported as an invalid value', () => {
    const column: ColumnAssignmentState = {
      name: 'count',
      dataType: ValueTypeName.Integer,
      meaning: ColumnAssignmentType.EdgeAttribute,
      invalidValues: [],
    }

    expect(
      validateColumnValues(column, [
        { count: '1' },
        { count: '  ' },
        { count: 'x' },
      ]),
    ).toEqual([2])
  })

  it('writes nothing when a table is joined to a network', () => {
    const columns: ColumnAppendState[] = [
      {
        name: 'key',
        dataType: ValueTypeName.String,
        meaning: ColumnAppendType.Key,
        rowsToJoin: [],
        invalidValues: [],
      },
      {
        name: 'count',
        dataType: ValueTypeName.Integer,
        meaning: ColumnAppendType.Attribute,
        rowsToJoin: [],
        invalidValues: [],
      },
    ]

    const result = joinRowsToTable(
      {
        id: 'nodes',
        columns: [{ name: 'name', type: ValueTypeName.String }],
        rows: new Map([['1', { name: 'A' }]]),
      },
      [{ key: 'A', count: '  ' }],
      columns,
      { name: 'name', type: ValueTypeName.String },
    )

    expect(result.rows.get('1')).toEqual({ name: 'A' })
  })

  it('writes nothing when a network is created from a table', () => {
    const columns: ColumnAssignmentState[] = [
      {
        name: 'source',
        dataType: ValueTypeName.String,
        meaning: ColumnAssignmentType.SourceNode,
        invalidValues: [],
      },
      {
        name: 'target',
        dataType: ValueTypeName.String,
        meaning: ColumnAssignmentType.TargetNode,
        invalidValues: [],
      },
      {
        name: 'count',
        dataType: ValueTypeName.Integer,
        meaning: ColumnAssignmentType.EdgeAttribute,
        invalidValues: [],
      },
    ]

    const result = createNetworkFromTableData(
      [{ source: 'A', target: 'B', count: '  ' }],
      columns,
      'test',
    )

    expect(result.cyNetwork.edgeTable.rows.get('e0')).toEqual({})
  })
})
