// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { Table, ValueTypeName } from '../../../../models/TableModel'
import { ColumnTypeConflictError } from '../../../../models/TableModel/impl/columnNames'
import { ColumnAppendState } from '../ColumnAppendState'
import { ColumnAppendType } from '../ColumnAppendType'
import {
  ELEMENT_ID_KEY,
  findValidRowsToJoin,
  firstAddedColumn,
  joinRowsToTable,
  networkKeyOptions,
} from './JoinTableToNetwork'

const append = (
  name: string,
  dataType: ValueTypeName = ValueTypeName.String,
): ColumnAppendState => ({
  name,
  dataType,
  meaning: ColumnAppendType.Attribute,
  invalidValues: [],
  rowsToJoin: [],
})

const key: ColumnAppendState = {
  name: 'key',
  dataType: ValueTypeName.String,
  meaning: ColumnAppendType.Key,
  invalidValues: [],
  rowsToJoin: [],
}

const makeTable = (): Table => ({
  id: 'nodes',
  columns: [
    { name: 'key', type: ValueTypeName.String },
    { name: 'label', type: ValueTypeName.String },
    { name: 'count', type: ValueTypeName.Long },
  ],
  rows: new Map([
    ['1', { key: 'a', label: 'old', count: 3 }],
    ['2', { key: 'b', label: 'keep', count: 4 }],
  ]),
})

const networkKey = { name: 'key', type: ValueTypeName.String }

describe('joinRowsToTable duplicate columns (#951)', () => {
  it('writes a case variant to the existing column', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', Label: 'new' }],
      [key, append('Label')],
      networkKey,
    )

    expect(joined.columns.map((c) => c.name)).toEqual(['key', 'label', 'count'])
    expect(joined.rows.get('1')).toEqual({
      key: 'a',
      label: 'new',
      count: 3,
    })
  })

  it('writes an exact name to the existing column without adding one', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', label: 'new' }],
      [key, append('label')],
      networkKey,
    )

    expect(joined.columns).toHaveLength(3)
    expect(joined.rows.get('1')?.label).toBe('new')
  })

  it('leaves the rows that have no matching key alone', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', Label: 'new' }],
      [key, append('Label')],
      networkKey,
    )

    expect(joined.rows.get('2')?.label).toBe('keep')
  })

  it('merges new columns: first spelling, last value in file order', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', note: 'x', NOTE: 'y' }],
      [key, append('note'), append('NOTE')],
      networkKey,
    )

    expect(joined.columns.map((c) => c.name)).toEqual([
      'key',
      'label',
      'count',
      'note',
    ])
    expect(joined.rows.get('1')?.note).toBe('y')
  })

  it('does not let an empty cell erase a value', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', Label: '' }],
      [key, append('Label')],
      networkKey,
    )

    expect(joined.rows.get('1')?.label).toBe('old')
  })

  it('fails when a value would be written to the other type', () => {
    expect(() =>
      joinRowsToTable(
        makeTable(),
        [{ key: 'a', Count: 'many' }],
        [key, append('Count')],
        networkKey,
      ),
    ).toThrow(ColumnTypeConflictError)
  })

  it('does not fail when no row would write the value', () => {
    expect(() =>
      joinRowsToTable(
        makeTable(),
        [{ key: 'missing', Count: 'many' }],
        [key, append('Count')],
        networkKey,
      ),
    ).not.toThrow()
  })

  it('does not fail for a differently typed column with no values', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', Count: '' }],
      [key, append('Count')],
      networkKey,
    )

    expect(joined.rows.get('1')?.count).toBe(3)
  })

  it('leaves the original table untouched when it fails', () => {
    const table = makeTable()

    expect(() =>
      joinRowsToTable(
        table,
        [{ key: 'a', Count: 'many' }],
        [key, append('Count')],
        networkKey,
      ),
    ).toThrow()

    expect(table.columns).toHaveLength(3)
    expect(table.rows.get('1')?.count).toBe(3)
  })

  it('still appends a genuinely new column', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', extra: 'v' }],
      [key, append('extra')],
      networkKey,
    )

    expect(joined.columns.map((c) => c.name)).toContain('extra')
    expect(joined.rows.get('1')?.extra).toBe('v')
  })

  it('keeps both columns of a table saved with duplicates', () => {
    const table = makeTable()
    table.columns.push({ name: 'LABEL', type: ValueTypeName.String })

    const joined = joinRowsToTable(
      table,
      [{ key: 'a', extra: 'v' }],
      [key, append('extra')],
      networkKey,
    )

    expect(joined.columns.map((c) => c.name)).toEqual([
      'key',
      'label',
      'count',
      'LABEL',
      'extra',
    ])
  })
})

describe('joinRowsToTable value types', () => {
  it('writes each value in its column data type, as the file gives text', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', score: '1.5', hits: '7', ok: 'true', tags: 'x|y' }],
      [
        key,
        append('score', ValueTypeName.Double),
        append('hits', ValueTypeName.Integer),
        append('ok', ValueTypeName.Boolean),
        { ...append('tags', ValueTypeName.ListString), delimiter: '|' },
      ],
      networkKey,
    )

    expect(joined.rows.get('1')).toEqual({
      key: 'a',
      label: 'old',
      count: 3,
      score: 1.5,
      hits: 7,
      ok: true,
      tags: ['x', 'y'],
    })
  })

  it('writes no value for an empty cell', () => {
    const joined = joinRowsToTable(
      makeTable(),
      [{ key: 'a', score: '' }],
      [key, append('score', ValueTypeName.Double)],
      networkKey,
    )

    expect(joined.rows.get('1')).toEqual({ key: 'a', label: 'old', count: 3 })
  })
})

describe('joinRowsToTable into an existing column (#1038)', () => {
  it('writes the value in the existing column type, whatever the spelling', () => {
    for (const name of ['count', 'Count']) {
      const joined = joinRowsToTable(
        makeTable(),
        [{ key: 'a', [name]: '7' }],
        [key, append(name, ValueTypeName.Long)],
        networkKey,
      )

      expect(joined.columns).toEqual(makeTable().columns)
      expect(joined.rows.get('1')).toEqual({ key: 'a', label: 'old', count: 7 })
    }
  })

  it('fails on a value of another type, and writes nothing', () => {
    const table = makeTable()
    expect(() =>
      joinRowsToTable(
        table,
        [{ key: 'a', count: '7.5' }],
        [key, append('count', ValueTypeName.Double)],
        networkKey,
      ),
    ).toThrow(ColumnTypeConflictError)
    expect(table.rows.get('1')).toEqual({ key: 'a', label: 'old', count: 3 })
  })
})

describe('firstAddedColumn (#1042)', () => {
  it('names the first column the join added, in file order', () => {
    const before = makeTable()
    const joined = joinRowsToTable(
      before,
      [{ key: 'a', zeta: 'z', alpha: 'y' }],
      [key, append('zeta'), append('alpha')],
      networkKey,
    )

    expect(firstAddedColumn(before, joined)?.name).toBe('zeta')
  })

  it('skips a file column that writes to an existing column', () => {
    const before = makeTable()
    const joined = joinRowsToTable(
      before,
      [{ key: 'a', label: 'new', extra: 'e' }],
      [key, append('label'), append('extra')],
      networkKey,
    )

    expect(firstAddedColumn(before, joined)?.name).toBe('extra')
  })

  it('is undefined when the join added no column', () => {
    const before = makeTable()
    const joined = joinRowsToTable(
      before,
      [{ key: 'a', Label: 'new' }],
      [key, append('Label')],
      networkKey,
    )

    expect(firstAddedColumn(before, joined)).toBeUndefined()
  })
})

// Export Table to File writes the element id in an `id` column; Table from
// File joins such a file back on the element id
describe('joining on the element id', () => {
  const idKey: ColumnAppendState = { ...key, name: 'id' }

  it('is offered first, before the key columns of the table', () => {
    const options = networkKeyOptions(makeTable().columns)
    expect(options[0]).toBe(ELEMENT_ID_KEY)
    expect(options.slice(1).map((c) => c.name)).toEqual([
      'key',
      'label',
      'count',
    ])
  })

  it('is offered for a table with no columns', () => {
    expect(networkKeyOptions([])).toEqual([ELEMENT_ID_KEY])
  })

  it('matches file rows to the row ids', () => {
    const rows = [
      { id: '2', label: 'from file' },
      { id: '9', label: 'no such element' },
    ]
    expect(
      findValidRowsToJoin(makeTable(), rows, idKey, ELEMENT_ID_KEY),
    ).toEqual([0])

    const joined = joinRowsToTable(
      makeTable(),
      rows,
      [idKey, append('label')],
      ELEMENT_ID_KEY,
    )
    expect(joined.rows.get('1')?.label).toBe('old')
    expect(joined.rows.get('2')?.label).toBe('from file')
  })

  it('does not read a table column named like the option', () => {
    const table = makeTable()
    table.columns.push({
      name: ELEMENT_ID_KEY.name,
      type: ValueTypeName.String,
    })
    table.rows.set('1', { ...table.rows.get('1'), [ELEMENT_ID_KEY.name]: '2' })
    const rows = [{ id: '1', label: 'by id' }]

    const joined = joinRowsToTable(
      table,
      rows,
      [idKey, append('label')],
      ELEMENT_ID_KEY,
    )
    expect(joined.rows.get('1')?.label).toBe('by id')
  })
})
