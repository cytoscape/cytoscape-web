/**
 * Regression tests for #1051: Edit ▸ Undo of a column delete must put the
 * column back where the Table Browser listed it — same position, width and
 * shown/hidden state — not last, shown, at the default width.
 *
 * Both delete paths drop the column's entry from the stored
 * `tableDisplayConfiguration`. The undo used to restore only the table, so
 * the restored column was one the configuration did not name, and
 * `resolveTableDisplayConfiguration` lists those last.
 *
 * These run the real App API delete, the real undo stack and the real stores.
 */
import { act, renderHook } from '@testing-library/react'
import { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { tableApi } from '../../app-api/core/tableApi'
import { AppConfigContext, defaultAppConfig } from '../../AppConfigContext'
import { IdType } from '../../models/IdType'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import { ValueTypeName } from '../../models/TableModel'
import { createTable } from '../../models/TableModel/impl/inMemoryTable'
import { resolveTableDisplayConfiguration } from '../../models/TableModel/impl/tableDisplayConfiguration'
import {
  ColumnConfiguration,
  TableDisplayConfiguration,
} from '../../models/TableModel/TableDisplayConfiguration'
import {
  deleteColumnsUndoParams,
  deleteColumnUndoParams,
  dropColumnEntries,
} from '../tableDisplay/columnConfiguration'
import { findColumnEntry } from '../../models/TableModel/impl/tableDisplayConfiguration'
import { useTableStore } from './stores/TableStore'
import { useUiStateStore } from './stores/UiStateStore'
import { useUndoStore } from './stores/UndoStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useUndoStack } from './useUndoStack'

// Mock the database module so store persistence does not hit IndexedDB
vi.mock('../db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (
      key.startsWith('put') ||
      key.startsWith('delete') ||
      key.startsWith('clear')
    ) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const NETWORK_ID: IdType = 'delete-column-undo-net'

const wrapper = ({ children }: { children: ReactNode }) => (
  <AppConfigContext.Provider value={{ ...defaultAppConfig, undoStackSize: 10 }}>
    {children}
  </AppConfigContext.Provider>
)

// B sits in the middle, has a width, and is hidden: all three must survive
const NODE_CONFIG: ColumnConfiguration[] = [
  { attributeName: 'name', visible: true, columnWidth: 120 },
  { attributeName: 'A', visible: true, columnWidth: 80 },
  { attributeName: 'B', visible: false, columnWidth: 210 },
  { attributeName: 'C', visible: true, columnWidth: undefined },
]
const EDGE_CONFIG: ColumnConfiguration[] = [
  { attributeName: 'interaction', visible: true, columnWidth: 90 },
  { attributeName: 'weight', visible: true, columnWidth: 150 },
  { attributeName: 'source', visible: false, columnWidth: 60 },
]

const seedTables = (): void => {
  const nodeTable = createTable(
    `${NETWORK_ID}-nodes`,
    ['name', 'A', 'B', 'C'].map((name) => ({
      name,
      type: ValueTypeName.String,
    })),
  )
  nodeTable.rows.set('n1', { name: 'n1', A: 'a', B: 'b', C: 'c' })
  const edgeTable = createTable(
    `${NETWORK_ID}-edges`,
    ['interaction', 'weight', 'source'].map((name) => ({
      name,
      type: ValueTypeName.String,
    })),
  )
  useTableStore.getState().add(NETWORK_ID, nodeTable, edgeTable)
}

const seedConfiguration = (): void => {
  useUiStateStore.getState().setTableDisplayConfiguration(NETWORK_ID, {
    nodeTable: { columnConfiguration: NODE_CONFIG },
    edgeTable: { columnConfiguration: EDGE_CONFIG },
  })
}

const storedConfig = (): TableDisplayConfiguration | undefined =>
  useUiStateStore.getState().ui.visualStyleOptions?.[NETWORK_ID]
    ?.visualEditorProperties?.tableDisplayConfiguration

/** What the Table Browser lists: the stored configuration, resolved. */
const listed = (): TableDisplayConfiguration => {
  const tables = useTableStore.getState().tables[NETWORK_ID]
  return resolveTableDisplayConfiguration(
    storedConfig(),
    tables.nodeTable.columns,
    tables.edgeTable.columns,
  )
}

const renderUndo = () => renderHook(() => useUndoStack(), { wrapper })

describe('undo of a column delete keeps its Table Browser position (#1051)', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useTableStore.getState().deleteAll()
      useUiStateStore.getState().deleteNetworkUiState(NETWORK_ID)
      useWorkspaceStore.getState().setCurrentNetworkId(NETWORK_ID)
      seedTables()
    })
  })

  it('App API delete of a node column: undo restores position, width and visibility', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      expect(tableApi.deleteColumn(NETWORK_ID, 'node', 'B').success).toBe(true)
    })
    expect(
      listed().nodeTable.columnConfiguration.map((c) => c.attributeName),
    ).toEqual(['name', 'A', 'C'])

    act(() => result.current.undoLastEdit())

    expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
    // Persisted through the setter, not only resolved on read
    expect(storedConfig()?.nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
  })

  it('App API delete of an edge column: undo restores its place', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      tableApi.deleteColumn(NETWORK_ID, 'edge', 'weight')
    })
    act(() => result.current.undoLastEdit())

    expect(listed().edgeTable.columnConfiguration).toEqual(EDGE_CONFIG)
    expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
  })

  it('redo deletes the column again and drops its entry', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      tableApi.deleteColumn(NETWORK_ID, 'node', 'B')
    })
    act(() => result.current.undoLastEdit())
    act(() => result.current.redoLastEdit())

    expect(
      useTableStore
        .getState()
        .tables[NETWORK_ID].nodeTable.columns.map((c) => c.name),
    ).toEqual(['name', 'A', 'C'])
    expect(
      storedConfig()?.nodeTable.columnConfiguration.map((c) => c.attributeName),
    ).toEqual(['name', 'A', 'C'])

    // ...and a second undo still puts it back in place
    act(() => result.current.undoLastEdit())
    expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
  })

  it('undo of a rename keeps the column where it was, with its settings', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      tableApi.renameColumn(NETWORK_ID, 'node', 'A', 'X')
    })
    act(() => result.current.undoLastEdit())
    expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)

    act(() => result.current.redoLastEdit())
    expect(listed().nodeTable.columnConfiguration[1]).toEqual({
      ...NODE_CONFIG[1],
      attributeName: 'X',
    })
  })

  it('delete B, rename C to B, undo both: B and C get their own settings back', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      tableApi.deleteColumn(NETWORK_ID, 'node', 'B')
    })
    act(() => {
      tableApi.renameColumn(NETWORK_ID, 'node', 'C', 'B')
    })
    act(() => result.current.undoLastEdit())
    act(() => result.current.undoLastEdit())

    expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
  })

  it('App API delete with a stale stored configuration: undo restores the place the Table Browser showed', () => {
    // The stored configuration names X, which the table no longer has (a
    // rename that was undone leaves this), and does not name A. The Table
    // Browser lists [B, C, A]: B is first, not second.
    act(() => {
      useUiStateStore.getState().setTableDisplayConfiguration(NETWORK_ID, {
        nodeTable: {
          columnConfiguration: [
            { attributeName: 'X', visible: true, columnWidth: 70 },
            { attributeName: 'B', visible: true, columnWidth: 210 },
            { attributeName: 'C', visible: true, columnWidth: undefined },
            { attributeName: 'name', visible: true, columnWidth: 120 },
          ],
        },
        edgeTable: { columnConfiguration: EDGE_CONFIG },
      })
    })
    const order = () =>
      listed().nodeTable.columnConfiguration.map((c) => c.attributeName)
    expect(order()).toEqual(['B', 'C', 'name', 'A'])
    const { result } = renderUndo()

    act(() => {
      tableApi.deleteColumn(NETWORK_ID, 'node', 'B')
    })
    // A Table Browser edit in between (a resize of C) writes the resolved
    // configuration back, as every edit there does
    act(() => {
      const current = listed()
      useUiStateStore.getState().setTableDisplayConfiguration(NETWORK_ID, {
        ...current,
        nodeTable: {
          ...current.nodeTable,
          columnConfiguration: current.nodeTable.columnConfiguration.map((c) =>
            c.attributeName === 'C' ? { ...c, columnWidth: 99 } : c,
          ),
        },
      })
    })
    act(() => result.current.undoLastEdit())

    expect(order()).toEqual(['B', 'C', 'name', 'A'])
    expect(listed().nodeTable.columnConfiguration[0]).toEqual({
      attributeName: 'B',
      visible: true,
      columnWidth: 210,
    })
  })

  it('Table Browser delete (params built from the resolved configuration): undo restores its place', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    // What TableToolbar does: record the edit, delete the column, and write
    // the resolved configuration without the column's entry
    act(() => {
      const before = listed()
      const nodeTable = useTableStore.getState().tables[NETWORK_ID].nodeTable
      const params = deleteColumnUndoParams(
        NETWORK_ID,
        'node',
        nodeTable,
        'B',
        findColumnEntry(before.nodeTable.columnConfiguration, 'B'),
      )
      result.current.postEdit(
        UndoCommandType.DELETE_COLUMN,
        'Delete node column B',
        params,
        params,
      )
      useTableStore.getState().deleteColumn(NETWORK_ID, 'node', 'B')
      useUiStateStore.getState().setTableDisplayConfiguration(NETWORK_ID, {
        ...before,
        nodeTable: {
          ...before.nodeTable,
          columnConfiguration: before.nodeTable.columnConfiguration.filter(
            (c) => c.attributeName !== 'B',
          ),
        },
      })
    })
    act(() => result.current.undoLastEdit())

    expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
  })

  it('no stored configuration: undo restores the column and writes none', () => {
    const { result } = renderUndo()

    act(() => {
      tableApi.deleteColumn(NETWORK_ID, 'node', 'B')
    })
    act(() => result.current.undoLastEdit())

    expect(storedConfig()).toBeUndefined()
    expect(
      listed().nodeTable.columnConfiguration.map((c) => c.attributeName),
    ).toEqual(['name', 'A', 'B', 'C'])
  })

  it('an older undo entry without the configuration entry still undoes (column listed last)', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      const nodeTable = useTableStore.getState().tables[NETWORK_ID].nodeTable
      const legacyParams = [NETWORK_ID, 'node', nodeTable, { id: 'B' }]
      result.current.postEdit(
        UndoCommandType.DELETE_COLUMN,
        'Delete node column B',
        legacyParams,
        legacyParams,
      )
      tableApi.deleteColumn(NETWORK_ID, 'node', 'B')
      // drop the newer entry the API call pushed, keep the legacy one
      const stack = useUndoStore.getState().undoRedoStacks[NETWORK_ID]
      useUndoStore
        .getState()
        .setUndoStack(NETWORK_ID, stack.undoStack.slice(0, 1))
    })
    act(() => result.current.undoLastEdit())

    expect(listed().nodeTable.columnConfiguration.at(-1)).toEqual({
      attributeName: 'B',
      visible: true,
      columnWidth: undefined,
    })
  })

  it('ignores a persisted entry whose display fields are malformed (column listed last, shown)', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      tableApi.deleteColumn(NETWORK_ID, 'node', 'B')
      // Replace the recorded entry with one that has a valid name and index
      // but no `visible`: restored as is, it would hide the column
      const stack = useUndoStore.getState().undoRedoStacks[NETWORK_ID]
      const edit = stack.undoStack[0]
      const params = [
        ...edit.undoParams.slice(0, 4),
        { entry: { attributeName: 'B' }, index: 2 },
      ]
      useUndoStore
        .getState()
        .setUndoStack(NETWORK_ID, [
          { ...edit, undoParams: params, redoParams: params },
        ])
    })
    act(() => result.current.undoLastEdit())

    expect(listed().nodeTable.columnConfiguration.at(-1)).toEqual({
      attributeName: 'B',
      visible: true,
      columnWidth: undefined,
    })
  })

  it('ignores a malformed configuration entry in a persisted undo entry', () => {
    act(() => seedConfiguration())
    const { result } = renderUndo()

    act(() => {
      const nodeTable = useTableStore.getState().tables[NETWORK_ID].nodeTable
      const params = [
        NETWORK_ID,
        'node',
        nodeTable,
        { id: 'B' },
        { entry: { attributeName: 42 }, index: -3 },
      ]
      result.current.postEdit(
        UndoCommandType.DELETE_COLUMN,
        'Delete node column B',
        params,
        params,
      )
      useTableStore.getState().deleteColumn(NETWORK_ID, 'node', 'B')
    })
    act(() => result.current.undoLastEdit())

    expect(
      storedConfig()?.nodeTable.columnConfiguration.map((c) => c.attributeName),
    ).toEqual(['name', 'A', 'B', 'C'])
  })

  describe('several columns deleted together', () => {
    // Selected out of table order, with entries that are not next to each
    // other: each must still go back to its own place
    const deleteTogether = (
      postEdit: ReturnType<typeof useUndoStack>['postEdit'],
      names: string[],
      entries: unknown[] = names.map((name) =>
        findColumnEntry(NODE_CONFIG, name),
      ),
    ): void => {
      const params = deleteColumnsUndoParams(
        NETWORK_ID,
        'node',
        useTableStore.getState().tables[NETWORK_ID].nodeTable,
        names,
        entries as any,
      )
      postEdit(UndoCommandType.DELETE_COLUMNS, 'delete', params, params)
      names.forEach((name) =>
        useTableStore.getState().deleteColumn(NETWORK_ID, 'node', name),
      )
      dropColumnEntries(NETWORK_ID, 'node', names)
    }
    const names = () =>
      listed().nodeTable.columnConfiguration.map((c) => c.attributeName)

    it('one undo restores them all in place, redo deletes them again', () => {
      act(() => seedConfiguration())
      const { result } = renderUndo()

      act(() => deleteTogether(result.current.postEdit, ['C', 'name', 'B']))
      expect(names()).toEqual(['A'])

      act(() => result.current.undoLastEdit())
      expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
      expect(
        useTableStore.getState().tables[NETWORK_ID].nodeTable.rows.get('n1'),
      ).toEqual({ name: 'n1', A: 'a', B: 'b', C: 'c' })

      act(() => result.current.redoLastEdit())
      expect(names()).toEqual(['A'])

      act(() => result.current.undoLastEdit())
      expect(listed().nodeTable.columnConfiguration).toEqual(NODE_CONFIG)
    })

    it('skips malformed persisted entries', () => {
      act(() => seedConfiguration())
      const { result } = renderUndo()

      act(() =>
        deleteTogether(
          result.current.postEdit,
          ['A', 'B'],
          [
            { entry: { attributeName: 42 }, index: -3 },
            findColumnEntry(NODE_CONFIG, 'B'),
          ],
        ),
      )
      act(() => result.current.undoLastEdit())

      // A is listed last, as any column the configuration does not name
      expect(names()).toEqual(['name', 'C', 'B', 'A'])
    })
  })
})
