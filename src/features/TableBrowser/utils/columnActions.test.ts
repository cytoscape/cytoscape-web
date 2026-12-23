import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableScrollStore } from '../../../data/hooks/stores/TableScrollStore'
import {
  DEFAULT_UI_STATE,
  useUiStateStore,
} from '../../../data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { Table, ValueTypeName } from '../../../models/TableModel'
import {
  ActionColumn,
  ColumnActionContext,
  columnValuesText,
  deleteTableColumns,
  duplicateTableColumn,
  renameTableColumn,
  sortByColumn,
} from './columnActions'

const nodeTable: Table = {
  id: 'net-nodes',
  columns: ['name', 'foo', 'id'].map((name) => ({
    name,
    type: ValueTypeName.String,
  })),
  rows: new Map(),
}

const column = (
  id: string,
  overrides: Partial<ActionColumn> = {},
): ActionColumn => ({
  id,
  title: id,
  type: ValueTypeName.String,
  ...overrides,
})

const virtualColumn = column('__elementId', {
  isVirtual: true,
  getValue: (row) => row.id,
})

const entry = (name: string, visible = true, columnWidth?: number) => ({
  attributeName: name,
  visible,
  columnWidth,
})

const contextWith = (entries = ['name', 'foo', 'id'].map((n) => entry(n))) => {
  const setTableDisplayConfiguration = vi.fn()
  const context: ColumnActionContext = {
    networkId: 'net',
    tableType: 'node',
    currentTable: nodeTable,
    tableDisplayConfiguration: {
      nodeTable: { columnConfiguration: entries },
      edgeTable: { columnConfiguration: [] },
    },
    createUpdatedTableDisplayConfiguration: (updates) => updates,
    setTableDisplayConfiguration,
  }
  /** The updates of the last configuration write */
  const written = () => setTableDisplayConfiguration.mock.calls.at(-1)?.[1]
  const writtenNames = () =>
    written().columnConfiguration.map((e: any) => e.attributeName)
  return { context, written, writtenNames, setTableDisplayConfiguration }
}

describe('sortByColumn', () => {
  it.each([
    ['asc', 'ascending'],
    ['desc', 'descending'],
  ] as const)('sorts %s and saves the sort', (direction, saved) => {
    const { context, written } = contextWith()
    const setSort = vi.fn()
    const setNetworkModified = vi.fn()

    sortByColumn({
      ...context,
      column: column('foo', { type: ValueTypeName.Integer }),
      direction,
      setSort,
      setNetworkModified,
    })

    expect(setSort).toHaveBeenCalledWith({
      column: 'foo',
      direction,
      valueType: ValueTypeName.Integer,
    })
    expect(written()).toEqual({ sortColumn: 'foo', sortDirection: saved })
    expect(setNetworkModified).toHaveBeenCalledWith('net', true)
  })

  it('sorts by a virtual column', () => {
    const { context, written } = contextWith()
    const setSort = vi.fn()
    sortByColumn({
      ...context,
      column: column('__sourceNodeName', { isVirtual: true }),
      direction: 'asc',
      setSort,
      setNetworkModified: vi.fn(),
    })
    expect(setSort).toHaveBeenCalledWith(
      expect.objectContaining({ column: '__sourceNodeName', direction: 'asc' }),
    )
    expect(written()).toEqual({
      sortColumn: '__sourceNodeName',
      sortDirection: 'ascending',
    })
  })
})

describe('columnValuesText', () => {
  it('lists the values in row order, without the column name', () => {
    const rows = [{ foo: 'b' }, { foo: 'a' }, { foo: 'c' }]
    expect(columnValuesText(column('foo'), rows)).toBe('b\na\nc')
  })

  it('keeps one line per row for missing values', () => {
    const rows = [{ foo: 1 }, {}, { foo: null }, { foo: 0 }]
    expect(
      columnValuesText(column('foo', { type: ValueTypeName.Integer }), rows),
    ).toBe('1\n\n\n0')
  })

  it('writes booleans and lists as text', () => {
    expect(
      columnValuesText(column('foo', { type: ValueTypeName.Boolean }), [
        { foo: false },
      ]),
    ).toBe('false')
    expect(
      columnValuesText(column('foo', { type: ValueTypeName.ListString }), [
        { foo: ['x', 'y'] },
      ]),
    ).toMatch(/^x, ?y$/)
  })

  it('quotes a value that would break into several cells', () => {
    const rows = [{ foo: 'two\nlines' }, { foo: 'a\tb' }, { foo: 'say "hi"' }]
    expect(columnValuesText(column('foo'), rows)).toBe(
      '"two\nlines"\n"a\tb"\n"say ""hi"""',
    )
  })

  it('copies the shown value of a virtual column', () => {
    expect(columnValuesText(virtualColumn, [{ id: 'e1' }, { id: 'e2' }])).toBe(
      'e1\ne2',
    )
  })

  it('is empty for a table with no rows', () => {
    expect(columnValuesText(column('foo'), [])).toBe('')
  })
})

// #1042: the copy comes right after the original
describe('duplicateTableColumn', () => {
  const COPY = 'foo_copy_1'
  const duplicate = (
    context: ColumnActionContext,
    copyName: string | undefined = COPY,
    id = 'foo',
  ) => {
    const setNetworkModified = vi.fn()
    const duplicateColumn = vi.fn(() => copyName)
    const result = duplicateTableColumn({
      ...context,
      column: column(id),
      duplicateColumn,
      setNetworkModified,
    })
    return { result, duplicateColumn, setNetworkModified }
  }

  it('puts the copy right after the original', () => {
    const { context, writtenNames } = contextWith()

    const { result, duplicateColumn } = duplicate(context)

    expect(result).toBe(COPY)
    expect(duplicateColumn).toHaveBeenCalledWith('net', 'node', 'foo')
    expect(writtenNames()).toEqual(['name', 'foo', COPY, 'id'])
  })

  it('counts hidden columns when it places the copy', () => {
    const { context, writtenNames } = contextWith([
      entry('name'),
      entry('hidden', false),
      entry('foo'),
      entry('id'),
    ])

    duplicate(context)

    expect(writtenNames()).toEqual(['name', 'hidden', 'foo', COPY, 'id'])
  })

  it('puts the copy of the last column last', () => {
    const { context, writtenNames } = contextWith()

    duplicate(context, 'id_copy_1', 'id')

    expect(writtenNames()).toEqual(['name', 'foo', 'id', 'id_copy_1'])
  })

  it('keeps the width of the original', () => {
    const { context, written } = contextWith([
      entry('name'),
      entry('foo', true, 210),
      entry('id'),
    ])

    duplicate(context)

    expect(written().columnConfiguration[2]).toEqual(entry(COPY, true, 210))
  })

  it('scrolls to the copy', () => {
    act(() => {
      useUiStateStore.setState({ ui: DEFAULT_UI_STATE })
      useWorkspaceStore.getState().setCurrentNetworkId('net')
      useTableScrollStore.setState({ request: null })
    })

    duplicate(contextWith().context)

    expect(useTableScrollStore.getState().request).toEqual({
      networkId: 'net',
      tableType: 'node',
      columnName: COPY,
    })
  })

  it('writes nothing when the copy was not made', () => {
    const { context, setTableDisplayConfiguration } = contextWith()
    const setNetworkModified = vi.fn()

    const result = duplicateTableColumn({
      ...context,
      column: column('foo'),
      duplicateColumn: () => undefined,
      setNetworkModified,
    })

    expect(result).toBeUndefined()
    expect(setTableDisplayConfiguration).not.toHaveBeenCalled()
    expect(setNetworkModified).not.toHaveBeenCalled()
  })
})

// #951: names compare ignoring case
describe('renameTableColumn', () => {
  const setColumnName = vi.fn()
  const postEdit = vi.fn()
  beforeEach(() => vi.clearAllMocks())
  const rename = (newName: string, id = 'foo') =>
    renameTableColumn({
      ...contextWith().context,
      column: column(id),
      newName,
      setColumnName,
      postEdit,
    })

  it.each(['name', 'NAME', 'foo'])('rejects the duplicate %s', (name) => {
    expect(rename(name)).toBe(
      `${name} already exists. Please enter a new unique column name`,
    )
    expect(setColumnName).not.toHaveBeenCalled()
    expect(postEdit).not.toHaveBeenCalled()
  })

  it.each(['id', 'ID', 'Id'])('rejects the reserved name %s', (name) => {
    expect(rename(name)).toMatch(/reserved/)
    expect(setColumnName).not.toHaveBeenCalled()
  })

  it('rejects a case-only rename of an imported id column', () => {
    expect(rename('ID', 'id')).toMatch(/reserved/)
    expect(setColumnName).not.toHaveBeenCalled()
  })

  it('allows changing only the case of its own name', () => {
    expect(rename('Foo')).toBeUndefined()
    expect(setColumnName).toHaveBeenCalledWith('net', 'node', 'foo', 'Foo')
  })
})

describe('renameTableColumn on a missing column', () => {
  it('reports it and records no edit', () => {
    const { context } = contextWith()
    const setColumnName = vi.fn()
    const postEdit = vi.fn()
    const problem = renameTableColumn({
      ...context,
      column: column('gone'),
      newName: 'other',
      setColumnName,
      postEdit,
    })
    expect(problem).toMatch(/no longer/)
    expect(postEdit).not.toHaveBeenCalled()
    expect(setColumnName).not.toHaveBeenCalled()
  })
})

describe('deleteTableColumns', () => {
  const run = (columns: ActionColumn[]) => {
    const fixture = contextWith()
    const deleteColumn = vi.fn()
    const postEdit = vi.fn()
    deleteTableColumns({ ...fixture.context, columns, deleteColumn, postEdit })
    return { ...fixture, deleteColumn, postEdit }
  }

  it('deletes one column as a DELETE_COLUMN edit', () => {
    const { deleteColumn, postEdit, writtenNames } = run([column('foo')])

    expect(postEdit).toHaveBeenCalledTimes(1)
    expect(postEdit.mock.calls[0].slice(0, 2)).toEqual([
      UndoCommandType.DELETE_COLUMN,
      'Delete node column foo',
    ])
    expect(deleteColumn.mock.calls).toEqual([['net', 'node', 'foo']])
    expect(writtenNames()).toEqual(['name', 'id'])
  })

  it('deletes several columns as one edit, leaving virtual ones out', () => {
    const { deleteColumn, postEdit, writtenNames } = run([
      virtualColumn,
      column('name'),
      column('id'),
    ])

    expect(postEdit).toHaveBeenCalledTimes(1)
    expect(postEdit.mock.calls[0].slice(0, 2)).toEqual([
      UndoCommandType.DELETE_COLUMNS,
      'Delete 2 node columns',
    ])
    expect(deleteColumn.mock.calls.map((call) => call[2])).toEqual([
      'name',
      'id',
    ])
    expect(writtenNames()).toEqual(['foo'])
  })

  it('deletes nothing when one of the columns is gone', () => {
    const { deleteColumn, postEdit } = run([column('foo'), column('gone')])
    expect(postEdit).not.toHaveBeenCalled()
    expect(deleteColumn).not.toHaveBeenCalled()
  })

  it('does nothing for virtual columns alone', () => {
    const { deleteColumn, postEdit } = run([virtualColumn])
    expect(postEdit).not.toHaveBeenCalled()
    expect(deleteColumn).not.toHaveBeenCalled()
  })
})
