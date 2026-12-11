// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  ColumnConfiguration,
  TableConfig,
  TableDisplayConfiguration,
} from '../TableDisplayConfiguration'
import {
  findColumnEntry,
  insertColumnEntry,
  isDeletedColumnEntry,
  renameColumnEntry,
  resolveTableConfig,
  resolveTableDisplayConfiguration,
} from './tableDisplayConfiguration'

const cols = (...names: string[]) => names.map((name) => ({ name }))

describe('resolveTableConfig', () => {
  it('lists a column the configuration does not name at the end, shown', () => {
    const config: TableConfig = {
      columnConfiguration: [{ attributeName: 'name', visible: true }],
      sortColumn: 'name',
      sortDirection: 'ascending',
    }

    const result = resolveTableConfig(config, cols('name', 'score', 'type'))

    expect(result).toEqual({
      columnConfiguration: [
        { attributeName: 'name', visible: true },
        { attributeName: 'score', visible: true, columnWidth: undefined },
        { attributeName: 'type', visible: true, columnWidth: undefined },
      ],
      sortColumn: 'name',
      sortDirection: 'ascending',
    })
    expect(config.columnConfiguration).toHaveLength(1)
  })

  it('keeps the stored order, widths and hidden entries', () => {
    const config: TableConfig = {
      columnConfiguration: [
        { attributeName: 'b', visible: true, columnWidth: 80 },
        { attributeName: 'a', visible: false },
      ],
    }

    const result = resolveTableConfig(config, cols('a', 'b', 'c'))

    expect(result.columnConfiguration).toEqual([
      { attributeName: 'b', visible: true, columnWidth: 80 },
      { attributeName: 'a', visible: false },
      { attributeName: 'c', visible: true, columnWidth: undefined },
    ])
  })

  it('drops the entries of columns the table no longer has', () => {
    const config: TableConfig = {
      columnConfiguration: [
        { attributeName: 'gone', visible: true },
        { attributeName: 'name', visible: true },
      ],
    }

    expect(
      resolveTableConfig(config, cols('name')).columnConfiguration,
    ).toEqual([{ attributeName: 'name', visible: true }])
  })

  it('returns the stored configuration itself when it already matches', () => {
    const config: TableConfig = {
      columnConfiguration: [
        { attributeName: 'name', visible: true },
        { attributeName: 'score', visible: false },
      ],
    }

    expect(resolveTableConfig(config, cols('score', 'name'))).toBe(config)
  })

  it('matches names ignoring case and takes the table spelling', () => {
    const width = { attributeName: 'Score', visible: true, columnWidth: 60 }
    const result = resolveTableConfig(
      { columnConfiguration: [width] },
      cols('score'),
    )

    expect(result.columnConfiguration).toEqual([
      { attributeName: 'score', visible: true, columnWidth: 60 },
    ])
  })

  it('keeps columns whose names differ only by case apart', () => {
    const result = resolveTableConfig(
      {
        columnConfiguration: [
          { attributeName: 'Score', visible: true, columnWidth: 70 },
          { attributeName: 'name', visible: true },
        ],
      },
      cols('name', 'score', 'Score'),
    )

    expect(result.columnConfiguration).toEqual([
      { attributeName: 'Score', visible: true, columnWidth: 70 },
      { attributeName: 'name', visible: true },
      { attributeName: 'score', visible: true, columnWidth: undefined },
    ])
  })

  it('matches no column when a name fits several ignoring case', () => {
    const result = resolveTableConfig(
      {
        columnConfiguration: [
          { attributeName: 'SCORE', visible: false, columnWidth: 70 },
        ],
      },
      cols('score', 'Score'),
    )

    expect(result.columnConfiguration).toEqual([
      { attributeName: 'score', visible: true, columnWidth: undefined },
      { attributeName: 'Score', visible: true, columnWidth: undefined },
    ])
  })

  it('keeps only the first entry of a column listed twice', () => {
    const result = resolveTableConfig(
      {
        columnConfiguration: [
          { attributeName: 'name', visible: true, columnWidth: 50 },
          { attributeName: 'NAME', visible: false },
        ],
      },
      cols('name'),
    )

    expect(result.columnConfiguration).toEqual([
      { attributeName: 'name', visible: true, columnWidth: 50 },
    ])
  })

  it('lists every column, in table order, without a configuration', () => {
    expect(resolveTableConfig(undefined, cols('b', 'a'))).toEqual({
      columnConfiguration: [
        { attributeName: 'b', visible: true, columnWidth: undefined },
        { attributeName: 'a', visible: true, columnWidth: undefined },
      ],
    })
  })

  it('handles column names that are Object.prototype keys', () => {
    const result = resolveTableConfig(
      {
        columnConfiguration: [{ attributeName: 'constructor', visible: true }],
      },
      cols('__proto__', 'constructor', 'toString'),
    )

    expect(result.columnConfiguration.map((c) => c.attributeName)).toEqual([
      'constructor',
      '__proto__',
      'toString',
    ])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('skips malformed stored entries instead of throwing', () => {
    const config = {
      columnConfiguration: [
        null,
        { visible: true },
        { attributeName: 42, visible: true },
        { attributeName: 'name', visible: true },
      ],
    } as unknown as TableConfig

    expect(
      resolveTableConfig(config, cols('name')).columnConfiguration,
    ).toEqual([{ attributeName: 'name', visible: true }])
    expect(
      resolveTableConfig(
        { columnConfiguration: 'oops' } as unknown as TableConfig,
        cols('name'),
      ).columnConfiguration,
    ).toEqual([
      { attributeName: 'name', visible: true, columnWidth: undefined },
    ])
  })
})

describe('resolveTableDisplayConfiguration', () => {
  const config: TableDisplayConfiguration = {
    nodeTable: {
      columnConfiguration: [{ attributeName: 'name', visible: true }],
    },
    edgeTable: {
      columnConfiguration: [{ attributeName: 'interaction', visible: true }],
    },
  }

  it('returns the stored configuration itself when both tables match', () => {
    expect(
      resolveTableDisplayConfiguration(
        config,
        cols('name'),
        cols('interaction'),
      ),
    ).toBe(config)
  })

  it('resolves each table against its own columns', () => {
    const result = resolveTableDisplayConfiguration(
      config,
      cols('name', 'score'),
      cols('interaction'),
    )

    expect(
      result.nodeTable.columnConfiguration.map((c) => c.attributeName),
    ).toEqual(['name', 'score'])
    expect(result.edgeTable).toBe(config.edgeTable)
  })

  it('builds a configuration from the columns when none is stored', () => {
    const result = resolveTableDisplayConfiguration(
      undefined,
      cols('name'),
      cols(),
    )

    expect(result).toEqual({
      nodeTable: {
        columnConfiguration: [
          { attributeName: 'name', visible: true, columnWidth: undefined },
        ],
      },
      edgeTable: { columnConfiguration: [] },
    })
  })
})

describe('deleted column entries (#1051)', () => {
  const entries: ColumnConfiguration[] = [
    { attributeName: 'name', visible: true, columnWidth: 100 },
    { attributeName: 'B', visible: false, columnWidth: 210 },
    { attributeName: 'C', visible: true },
  ]

  it('findColumnEntry returns the entry and its index, by exact name', () => {
    expect(findColumnEntry(entries, 'B')).toEqual({
      entry: entries[1],
      index: 1,
    })
    expect(findColumnEntry(entries, 'b')).toBeUndefined()
    expect(findColumnEntry([], 'B')).toBeUndefined()
  })

  it('insertColumnEntry puts the entry back at its index', () => {
    const without = [entries[0], entries[2]]
    expect(insertColumnEntry(without, { entry: entries[1], index: 1 })).toEqual(
      entries,
    )
  })

  it('insertColumnEntry clamps an index past the end', () => {
    expect(
      insertColumnEntry([entries[0]], { entry: entries[1], index: 5 }),
    ).toEqual([entries[0], entries[1]])
  })

  it('insertColumnEntry replaces a stale entry that has the column name', () => {
    // The column did not exist while it was deleted, so an entry with its
    // name belongs to another column (a rename the undo did not revert):
    // the saved entry wins, at its recorded index
    const stale = { attributeName: 'B', visible: true, columnWidth: 55 }
    const result = insertColumnEntry([entries[0], entries[2], stale], {
      entry: entries[1],
      index: 1,
    })
    expect(result).toEqual(entries)
  })

  it('renameColumnEntry renames the entry in place and drops a stale one', () => {
    expect(renameColumnEntry(entries, 'B', 'X')).toEqual([
      entries[0],
      { ...entries[1], attributeName: 'X' },
      entries[2],
    ])
    // An entry already named `to` is stale: the renamed one replaces it
    expect(renameColumnEntry(entries, 'name', 'C')).toEqual([
      { ...entries[0], attributeName: 'C' },
      entries[1],
    ])
    // Nothing to rename, or the same name: unchanged
    expect(renameColumnEntry(entries, 'Z', 'C')).toEqual(entries)
    expect(renameColumnEntry(entries, 'B', 'B')).toEqual(entries)
    // A change of case only keeps the entry where it is
    expect(renameColumnEntry(entries, 'B', 'b')[1]).toEqual({
      ...entries[1],
      attributeName: 'b',
    })
  })

  it('isDeletedColumnEntry accepts only a well-formed value', () => {
    expect(isDeletedColumnEntry({ entry: entries[1], index: 0 })).toBe(true)
    expect(isDeletedColumnEntry(undefined)).toBe(false)
    expect(isDeletedColumnEntry(null)).toBe(false)
    expect(isDeletedColumnEntry('B')).toBe(false)
    expect(isDeletedColumnEntry({ entry: entries[1] })).toBe(false)
    expect(isDeletedColumnEntry({ entry: entries[1], index: -1 })).toBe(false)
    expect(isDeletedColumnEntry({ entry: entries[1], index: 1.5 })).toBe(false)
    expect(
      isDeletedColumnEntry({ entry: { attributeName: 42 }, index: 0 }),
    ).toBe(false)
    expect(
      isDeletedColumnEntry(JSON.parse('{"__proto__":{"x":1},"index":0}')),
    ).toBe(false)
  })

  it('isDeletedColumnEntry rejects an entry with malformed display fields', () => {
    const at = (entry: unknown) => ({ entry, index: 1 })
    // `visible` undefined would hide the column once restored
    expect(isDeletedColumnEntry(at({ attributeName: 'B' }))).toBe(false)
    expect(
      isDeletedColumnEntry(at({ attributeName: 'B', visible: 'yes' })),
    ).toBe(false)
    for (const columnWidth of ['wide', NaN, Infinity, -5, 0, null]) {
      expect(
        isDeletedColumnEntry(
          at({ attributeName: 'B', visible: true, columnWidth }),
        ),
      ).toBe(false)
    }
    expect(
      isDeletedColumnEntry(at({ attributeName: 'B', visible: false })),
    ).toBe(true)
    expect(
      isDeletedColumnEntry(
        at({ attributeName: 'B', visible: true, columnWidth: undefined }),
      ),
    ).toBe(true)
    expect(
      isDeletedColumnEntry(
        at({ attributeName: 'B', visible: true, columnWidth: 140 }),
      ),
    ).toBe(true)
  })
})
