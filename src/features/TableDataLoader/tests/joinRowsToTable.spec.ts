// @vitest-environment node
import type { ParsedRow } from '@/features/TableDataLoader/model/ParsedRow'
import { Column, Table } from '@/models/TableModel'
import { describe, expect, it } from 'vitest'

import { ColumnAppendState } from '../model/ColumnAppendState'
import { ColumnAppendType } from '../model/ColumnAppendType'
import { joinRowsToTable } from '../model/impl/JoinTableToNetwork'

describe('joinRowsToTable', () => {
  it('joins string keys that overlap with Object prototype properties', () => {
    const table: Table = {
      id: 'test',
      columns: [{ name: 'key', type: 'string' }],
      rows: new Map([
        ['1', { key: '__proto__' }],
        ['2', { key: 'constructor' }],
      ]),
    }
    const rows: ParsedRow[] = [
      { key: '__proto__', score: 1 },
      { key: 'constructor', score: 2 },
    ]
    const columns: ColumnAppendState[] = [
      {
        name: 'key',
        dataType: 'string',
        meaning: ColumnAppendType.Key,
        rowsToJoin: [],
        invalidValues: [],
      },
      {
        name: 'score',
        dataType: 'integer',
        meaning: ColumnAppendType.Attribute,
        rowsToJoin: [],
        invalidValues: [],
      },
    ]

    const result = joinRowsToTable(table, rows, columns, {
      name: 'key',
      type: 'string',
    })

    expect(result.rows.get('1')).toEqual({ key: '__proto__', score: 1 })
    expect(result.rows.get('2')).toEqual({ key: 'constructor', score: 2 })
  })

  it('appends columns correctly', () => {
    const table: Table = {
      id: 'test',
      columns: [{ name: 'id', type: 'string' }],
      rows: new Map([['1', { id: '1' }]]),
    }
    const rows: ParsedRow[] = [
      { xId: '1', f: 1 },
      { xId: '3', f: 2 },
    ]
    const columns: ColumnAppendState[] = [
      {
        name: 'xId',
        dataType: 'integer',
        meaning: ColumnAppendType.Key,
        rowsToJoin: [],
        invalidValues: [],
      },
      {
        name: 'f',
        dataType: 'integer',
        meaning: ColumnAppendType.Attribute,
        rowsToJoin: [],
        invalidValues: [],
      },
    ]
    const networkKeyColumn: Column = { name: 'id', type: 'string' }

    const result = joinRowsToTable(
      table,
      rows,
      columns,
      networkKeyColumn,
    )

    expect(result.columns).toEqual([
      { name: 'id', type: 'string' },
      { name: 'f', type: 'integer' },
    ])

    // expect(result.rows).toEqual(new Map([['1', { id: '1', name: '1', age: 1 }]]));
  })

  it('appends rows correctly', () => {
    const table: Table = {
      id: 'test',
      columns: [{ name: 'id', type: 'string' }],
      rows: new Map([['1', { id: '1' }]]),
    }
    const rows: ParsedRow[] = [
      { xId: '1', f: 1 },
      { xId: '3', f: 2 },
    ]
    const columns: ColumnAppendState[] = [
      {
        name: 'xId',
        dataType: 'string',
        meaning: ColumnAppendType.Key,
        rowsToJoin: [],
        invalidValues: [],
      },
      {
        name: 'f',
        dataType: 'integer',
        meaning: ColumnAppendType.Attribute,
        rowsToJoin: [],
        invalidValues: [],
      },
    ]
    const networkKeyColumn: Column = { name: 'id', type: 'string' }

    const result = joinRowsToTable(table, rows, columns, networkKeyColumn)

    expect(result.columns).toEqual([
      { name: 'id', type: 'string' },
      { name: 'f', type: 'integer' },
    ])

    expect(result.rows).toEqual(new Map([['1', { id: '1', f: 1 }]]))
  })

  it('joins case-insensitively when caseSensitive is false', () => {
    const table: Table = {
      id: 'test',
      columns: [{ name: 'name', type: 'string' }],
      rows: new Map([['1', { name: 'John' }]]),
    }
    const rows: ParsedRow[] = [{ key: 'john', score: 7 }]
    const columns: ColumnAppendState[] = [
      {
        name: 'key',
        dataType: 'string',
        meaning: ColumnAppendType.Key,
        rowsToJoin: [],
        invalidValues: [],
      },
      {
        name: 'score',
        dataType: 'integer',
        meaning: ColumnAppendType.Attribute,
        rowsToJoin: [],
        invalidValues: [],
      },
    ]
    const networkKeyColumn: Column = { name: 'name', type: 'string' }

    const insensitive = joinRowsToTable(
      table,
      rows,
      columns,
      networkKeyColumn,
      false,
    )
    expect(insensitive.rows.get('1')).toEqual({ name: 'John', score: 7 })

    const sensitive = joinRowsToTable(
      table,
      rows,
      columns,
      networkKeyColumn,
      true,
    )
    expect(sensitive.rows.get('1')).toEqual({ name: 'John' })
  })

  it('is case-sensitive by default', () => {
    const table: Table = {
      id: 'test',
      columns: [{ name: 'name', type: 'string' }],
      rows: new Map([['1', { name: 'John' }]]),
    }

    const rows: ParsedRow[] = [{ key: 'john', score: 7 }]

    const columns: ColumnAppendState[] = [
      {
        name: 'key',
        dataType: 'string',
        meaning: ColumnAppendType.Key,
        rowsToJoin: [],
        invalidValues: [],
      },
      {
        name: 'score',
        dataType: 'integer',
        meaning: ColumnAppendType.Attribute,
        rowsToJoin: [],
        invalidValues: [],
      },
    ]

    const networkKeyColumn: Column = { name: 'name', type: 'string' }

    const result = joinRowsToTable(table, rows, columns, networkKeyColumn)

    expect(result.rows.get('1')).toEqual({ name: 'John' })
  })
  //   it('does not append rows if key column is missing', () => {
  //     const table: Table = {
  //       columns: [{ name: 'id', type: 'string' }],
  //       rows: new Map([[0, { id: '1' }]]),
  //     };
  //     const rows: ParsedRow[] = [{ id: '2' }, { id: '3' }];
  //     const columns: ColumnAppendState[] = [
  //       { name: 'name', dataType: 'string', meaning: ColumnAppendType.Attribute },
  //       { name: 'age', dataType: 'integer', meaning: ColumnAppendType.Attribute },
  //     ];
  //     const networkKeyColumn: Column = { name: 'key', type: 'string' };

  //     const result = joinRowsToTable(table, rows, columns, networkKeyColumn);

  //     expect(result).toEqual(table);
  //   });
})
