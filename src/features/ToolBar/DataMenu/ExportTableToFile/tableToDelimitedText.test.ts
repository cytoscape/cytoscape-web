// @vitest-environment node
import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'

import { ColumnAppendState } from '@/features/TableDataLoader/model/ColumnAppendState'
import { ColumnAppendType } from '@/features/TableDataLoader/model/ColumnAppendType'
import { joinRowsToTable } from '@/features/TableDataLoader/model/impl/JoinTableToNetwork'
import { ParsedRow } from '@/features/TableDataLoader/model/ParsedRow'
import { Column, Table, ValueType, ValueTypeName } from '@/models/TableModel'

import {
  LIST_ITEM_DELIMITER,
  TableFileFormat,
  tableToDelimitedText,
} from './tableToDelimitedText'

const columns: Column[] = [
  { name: 'name', type: ValueTypeName.String },
  { name: 'note', type: ValueTypeName.String },
  { name: 'degree', type: ValueTypeName.Integer },
  { name: 'count', type: ValueTypeName.Long },
  { name: 'score', type: ValueTypeName.Double },
  { name: 'seed', type: ValueTypeName.Boolean },
  { name: 'aliases', type: ValueTypeName.ListString },
  { name: 'ranks', type: ValueTypeName.ListInteger },
  { name: 'ids', type: ValueTypeName.ListLong },
  { name: 'weights', type: ValueTypeName.ListDouble },
  { name: 'flags', type: ValueTypeName.ListBoolean },
]

const makeTable = (): Table => ({
  id: 'nodes',
  columns,
  rows: new Map<string, Record<string, ValueType>>([
    [
      '1',
      {
        name: 'TP53',
        note: 'tumor, "guardian"\nof the genome\tp53',
        degree: 3,
        count: 9007199254740991,
        score: -0.25,
        seed: true,
        aliases: ['p53', 'LFS1'],
        ranks: [1, -2],
        ids: [10, 20],
        weights: [0.5, 1e-7],
        flags: [true, false],
      },
    ],
    [
      '2',
      {
        name: 'MDM2',
        note: ' padded ',
        degree: 0,
        count: 0,
        score: 1e21,
        seed: false,
        aliases: ['HDM2'],
        ranks: [7],
        ids: [30],
        weights: [2],
        flags: [false],
      },
    ],
    // Whole numbers that String() writes with an exponent (1e+21)
    [
      '4',
      {
        name: 'EGFR',
        degree: -1e21,
        count: 1e21,
        ranks: [1e21, 1],
        ids: [2, -1e21],
      },
    ],
    // No value in any column but the name
    ['3', { name: 'BRCA1' }],
  ]),
})

const FORMATS: TableFileFormat[] = ['csv', 'tsv']

describe('tableToDelimitedText', () => {
  it('writes a header row and one line per row, in table order', () => {
    const table: Table = {
      id: 'nodes',
      columns: [
        { name: 'name', type: ValueTypeName.String },
        { name: 'degree', type: ValueTypeName.Integer },
        { name: 'aliases', type: ValueTypeName.ListString },
      ],
      rows: new Map<string, Record<string, ValueType>>([
        ['1', { name: 'a', degree: 2, aliases: ['x', 'y'] }],
        ['2', { name: 'b', degree: 0, aliases: [] }],
        ['3', { name: 'c' }],
      ]),
    }

    expect(tableToDelimitedText(table, 'csv')).toBe(
      'name,degree,aliases\r\na,2,x|y\r\nb,0,\r\nc,,',
    )
    expect(tableToDelimitedText(table, 'tsv')).toBe(
      'name\tdegree\taliases\r\na\t2\tx|y\r\nb\t0\t\r\nc\t\t',
    )
  })

  it('quotes a cell that holds the delimiter, a quote or a line break', () => {
    const table: Table = {
      id: 'nodes',
      columns: [{ name: 'a,b', type: ValueTypeName.String }],
      rows: new Map([
        ['1', { 'a,b': 'x, y' }],
        ['2', { 'a,b': 'say "hi"' }],
        ['3', { 'a,b': 'line 1\nline 2' }],
      ]),
    }

    expect(tableToDelimitedText(table, 'csv')).toBe(
      '"a,b"\r\n"x, y"\r\n"say ""hi"""\r\n"line 1\nline 2"',
    )
    // A comma needs no quotes in a TSV file
    expect(tableToDelimitedText(table, 'tsv')).toBe(
      'a,b\r\nx, y\r\n"say ""hi"""\r\n"line 1\nline 2"',
    )
  })

  it('writes only the rows asked for, in table order', () => {
    const text = tableToDelimitedText(makeTable(), 'csv', {
      rowIds: ['3', '1', 'gone'],
    })

    const parsed = Papa.parse<ParsedRow>(text, { header: true })
    expect(parsed.data.map((row) => row.name)).toEqual(['TP53', 'BRCA1'])
  })

  it('writes the element id first when asked to', () => {
    const table: Table = {
      id: 'edges',
      columns: [{ name: 'interaction', type: ValueTypeName.String }],
      rows: new Map<string, Record<string, ValueType>>([
        ['e1', { interaction: 'binds' }],
        ['e2', {}],
      ]),
    }

    expect(tableToDelimitedText(table, 'csv', { includeId: true })).toBe(
      'id,interaction\r\ne1,binds\r\ne2,',
    )
    expect(
      tableToDelimitedText(table, 'tsv', { rowIds: ['e2'], includeId: true }),
    ).toBe('id\tinteraction\r\ne2\t')
    // No columns: the ids alone
    expect(
      tableToDelimitedText({ ...table, columns: [] }, 'csv', {
        includeId: true,
      }),
    ).toBe('id\r\ne1\r\ne2')
  })

  // A column named like an Object.prototype member, with no value in a row
  it('writes an empty cell for a column the row has no value for', () => {
    const table: Table = {
      id: 'nodes',
      columns: [
        { name: 'toString', type: ValueTypeName.String },
        { name: 'constructor', type: ValueTypeName.String },
      ],
      rows: new Map<string, Record<string, ValueType>>([
        ['1', {}],
        ['2', { toString: 'kept', constructor: 'too' }],
      ]),
    }

    expect(tableToDelimitedText(table, 'csv')).toBe(
      'toString,constructor\r\n,\r\nkept,too',
    )
  })

  // What the import cannot tell apart again
  it('joins list items with | even when an item holds one', () => {
    const table: Table = {
      id: 'nodes',
      columns: [{ name: 'aliases', type: ValueTypeName.ListString }],
      rows: new Map<string, Record<string, ValueType>>([
        ['1', { aliases: ['a|b', 'c'] }],
      ]),
    }

    expect(tableToDelimitedText(table, 'csv')).toBe('aliases\r\na|b|c')
  })

  it('writes only the header row for a table without rows', () => {
    const table: Table = { id: 'edges', columns, rows: new Map() }

    expect(tableToDelimitedText(table, 'tsv')).toBe(
      columns.map((c) => c.name).join('\t'),
    )
  })

  // The file must load again through Data > Import > Table from File. This
  // runs the import's own parse and join as the form does with File Delimiter
  // set to Comma or Tab, `name` as the key, and every column set to its data
  // type with `|` as the List Delimiter. The form guesses the types from the
  // values (an Integer column as Double, a list column as String), so the
  // user sets them; the guess is not part of this test.
  it.each(FORMATS)('reads back through Table from File (%s)', (format) => {
    const table = makeTable()
    const text = tableToDelimitedText(table, format)

    const parsed = Papa.parse<ParsedRow>(text, {
      header: true,
      skipEmptyLines: true,
      delimiter: format === 'csv' ? ',' : '\t',
    })
    expect(parsed.errors).toEqual([])
    expect(parsed.meta.fields).toEqual(columns.map((c) => c.name))

    const keyColumn = columns[0]
    const fileColumns: ColumnAppendState[] = columns.map((column) => ({
      name: column.name,
      dataType: column.type,
      meaning:
        column === keyColumn
          ? ColumnAppendType.Key
          : ColumnAppendType.Attribute,
      delimiter: LIST_ITEM_DELIMITER,
      invalidValues: [],
      rowsToJoin: [],
    }))
    // The network the file is joined to: the same rows with the key only
    const target: Table = {
      id: 'nodes',
      columns: [keyColumn],
      rows: new Map(
        [...table.rows].map(([id, row]) => [id, { name: row.name }]),
      ),
    }

    const joined = joinRowsToTable(target, parsed.data, fileColumns, keyColumn)

    expect(joined.columns).toEqual(columns)
    expect(joined.rows).toEqual(table.rows)
  })

  // An empty String, an empty list and no value all write an empty cell, and
  // the import skips empty cells: the read-back row has no value there.
  it('reads an empty String or empty list back as no value', () => {
    const fileColumns = [
      { name: 'name', type: ValueTypeName.String },
      { name: 'note', type: ValueTypeName.String },
      { name: 'aliases', type: ValueTypeName.ListString },
    ]
    const table: Table = {
      id: 'nodes',
      columns: fileColumns,
      rows: new Map<string, Record<string, ValueType>>([
        ['1', { name: 'a', note: '', aliases: [] }],
      ]),
    }
    const text = tableToDelimitedText(table, 'csv')
    expect(text).toBe('name,note,aliases\r\na,,')

    const parsed = Papa.parse<ParsedRow>(text, { header: true })
    const joined = joinRowsToTable(
      {
        id: 'nodes',
        columns: [fileColumns[0]],
        rows: new Map([['1', { name: 'a' }]]),
      },
      parsed.data,
      fileColumns.map((column, i) => ({
        name: column.name,
        dataType: column.type,
        meaning: i === 0 ? ColumnAppendType.Key : ColumnAppendType.Attribute,
        delimiter: LIST_ITEM_DELIMITER,
        invalidValues: [],
        rowsToJoin: [],
      })),
      fileColumns[0],
    )

    expect(joined.rows.get('1')).toEqual({ name: 'a' })
  })
})
