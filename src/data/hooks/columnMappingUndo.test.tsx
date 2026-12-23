/**
 * Regression tests for #1053: Edit ▸ Undo of a column delete or rename must
 * put back the style mappings the edit changed, and Edit ▸ Redo must change
 * them again.
 *
 * Both column edit paths cascade to the mappings that read the column: the
 * App API always (delete removes them, rename retargets them), the Table
 * Browser toolbar by the user's choice in the dialog. The undo entry used to
 * record only the table or the names, so an undone delete left the style
 * without its mappings and an undone rename left them reading the new name.
 *
 * These run the real App API, the real undo stack and the real stores.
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
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import { VisualPropertyValueTypeName } from '../../models/VisualStyleModel/VisualPropertyValueTypeName'
import {
  ColumnMappingAction,
  finishColumnMappingCascade,
  findColumnMappingUndo,
  pendingColumnMappings,
} from '../tableDisplay/columnMappingUndo'
import {
  deleteColumnsUndoParams,
  deleteColumnUndoParams,
} from '../tableDisplay/columnConfiguration'
import { useTableStore } from './stores/TableStore'
import { useUiStateStore } from './stores/UiStateStore'
import { useUndoStore } from './stores/UndoStore'
import { useVisualStyleStore } from './stores/VisualStyleStore'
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

const NETWORK_ID: IdType = 'column-mapping-undo-net'

const wrapper = ({ children }: { children: ReactNode }) => (
  <AppConfigContext.Provider value={{ ...defaultAppConfig, undoStackSize: 10 }}>
    {children}
  </AppConfigContext.Provider>
)

const renderUndo = () => renderHook(() => useUndoStack(), { wrapper })

const vs = () => useVisualStyleStore.getState().visualStyles[NETWORK_ID]
const mappingOf = (vpName: string) => (vs() as any)[vpName]?.mapping

/**
 * Node table: score (Double), name. Edge table: score (Double), weight.
 * Node Fill Color reads node `score` (discrete, with a value), Node Size
 * reads node `score` (continuous), Node Label reads `name`, and Edge Width
 * reads edge `score`: a node-column edit must leave it alone.
 */
const seed = (): void => {
  const nodeTable = createTable(`${NETWORK_ID}-nodes`, [
    { name: 'name', type: ValueTypeName.String },
    { name: 'score', type: ValueTypeName.Double },
  ])
  nodeTable.rows.set('n1', { name: 'n1', score: 1 })
  nodeTable.rows.set('n2', { name: 'n2', score: 5 })
  const edgeTable = createTable(`${NETWORK_ID}-edges`, [
    { name: 'score', type: ValueTypeName.Double },
    { name: 'weight', type: ValueTypeName.Double },
  ])
  edgeTable.rows.set('e1', { score: 2, weight: 3 })
  useTableStore.getState().add(NETWORK_ID, nodeTable, edgeTable)

  const store = useVisualStyleStore.getState()
  store.bindNetworkStyle(NETWORK_ID, {
    visualStyle: createVisualStyle(),
    fromCx2: false,
  })
  store.createDiscreteMapping(
    NETWORK_ID,
    'nodeBackgroundColor',
    'score',
    ValueTypeName.Double,
  )
  store.setDiscreteMappingValue(
    NETWORK_ID,
    'nodeBackgroundColor',
    [1],
    '#FF0000',
  )
  store.createContinuousMapping(
    NETWORK_ID,
    'nodeWidth',
    VisualPropertyValueTypeName.Number,
    'score',
    [1, 5],
    ValueTypeName.Double,
  )
  store.createPassthroughMapping(
    NETWORK_ID,
    'nodeLabel',
    'name',
    ValueTypeName.String,
  )
  store.createContinuousMapping(
    NETWORK_ID,
    'edgeWidth',
    VisualPropertyValueTypeName.Number,
    'score',
    [2, 2],
    ValueTypeName.Double,
  )
}

const snapshot = () => ({
  fill: mappingOf('nodeBackgroundColor'),
  width: mappingOf('nodeWidth'),
  label: mappingOf('nodeLabel'),
  edgeWidth: mappingOf('edgeWidth'),
})

/** What TableToolbar's delete form does, `action` being the dialog choice. */
const toolbarDelete = (
  postEdit: ReturnType<typeof useUndoStack>['postEdit'],
  tableType: 'node' | 'edge',
  column: string,
  action: 'delete' | undefined,
): void => {
  const table =
    useTableStore.getState().tables[NETWORK_ID][
      tableType === 'node' ? 'nodeTable' : 'edgeTable'
    ]
  const pending = pendingColumnMappings(action)
  const params = deleteColumnUndoParams(
    NETWORK_ID,
    tableType,
    table,
    column,
    undefined,
    pending,
  )
  postEdit(UndoCommandType.DELETE_COLUMN, 'delete', params, params)
  useTableStore.getState().deleteColumn(NETWORK_ID, tableType, column)
  finishColumnMappingCascade(NETWORK_ID, tableType, column, pending)
}

/** What TableToolbar's rename form does. */
const toolbarRename = (
  postEdit: ReturnType<typeof useUndoStack>['postEdit'],
  tableType: 'node' | 'edge',
  from: string,
  to: string,
  action: ColumnMappingAction | undefined,
): void => {
  const pending = pendingColumnMappings(action)
  const tail = pending === undefined ? [] : [pending]
  postEdit(
    UndoCommandType.RENAME_COLUMN,
    'rename',
    [NETWORK_ID, tableType, to, from, ...tail],
    [NETWORK_ID, tableType, from, to, ...tail],
  )
  useTableStore.getState().setColumnName(NETWORK_ID, tableType, from, to)
  finishColumnMappingCascade(NETWORK_ID, tableType, from, pending, to)
}

describe('undo of a column edit restores the style mappings it changed (#1053)', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useTableStore.getState().deleteAll()
      useVisualStyleStore.getState().unbindNetwork(NETWORK_ID)
      useUiStateStore.getState().deleteNetworkUiState(NETWORK_ID)
      useWorkspaceStore.getState().setCurrentNetworkId(NETWORK_ID)
      seed()
    })
  })

  it('columns deleted together: one undo restores the mappings of each', () => {
    const before = snapshot()
    const { result } = renderUndo()

    act(() => {
      const names = ['score', 'name']
      const pending = pendingColumnMappings('delete')
      const params = deleteColumnsUndoParams(
        NETWORK_ID,
        'node',
        useTableStore.getState().tables[NETWORK_ID].nodeTable,
        names,
        [],
        pending,
      )
      result.current.postEdit(
        UndoCommandType.DELETE_COLUMNS,
        'delete',
        params,
        params,
      )
      names.forEach((name) =>
        useTableStore.getState().deleteColumn(NETWORK_ID, 'node', name),
      )
      finishColumnMappingCascade(NETWORK_ID, 'node', names, pending)
    })
    // The edge mapping on an edge column of the same name is left alone
    const cleared = {
      fill: undefined,
      width: undefined,
      label: undefined,
      edgeWidth: before.edgeWidth,
    }
    expect(snapshot()).toEqual(cleared)

    act(() => result.current.undoLastEdit())
    expect(snapshot()).toEqual(before)

    act(() => result.current.redoLastEdit())
    expect(snapshot()).toEqual(cleared)
  })

  describe('App API', () => {
    it('delete of a node column: undo puts its mappings back exactly, redo removes them again', () => {
      const before = snapshot()
      expect(before.fill.vpValueMap.get(1)).toBe('#FF0000')
      const { result } = renderUndo()

      act(() => {
        expect(tableApi.deleteColumn(NETWORK_ID, 'node', 'score').success).toBe(
          true,
        )
      })
      expect(mappingOf('nodeBackgroundColor')).toBeUndefined()
      expect(mappingOf('nodeWidth')).toBeUndefined()
      // The edge mapping reads the EDGE column of that name: untouched
      expect(mappingOf('edgeWidth')).toEqual(before.edgeWidth)

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)
      expect(mappingOf('nodeBackgroundColor').vpValueMap.get(1)).toBe('#FF0000')

      act(() => result.current.redoLastEdit())
      expect(mappingOf('nodeBackgroundColor')).toBeUndefined()
      expect(mappingOf('nodeWidth')).toBeUndefined()
      expect(mappingOf('edgeWidth')).toEqual(before.edgeWidth)

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)
    })

    it('delete of an edge column: undo restores the edge mapping only', () => {
      const before = snapshot()
      const { result } = renderUndo()

      act(() => {
        tableApi.deleteColumn(NETWORK_ID, 'edge', 'score')
      })
      expect(mappingOf('edgeWidth')).toBeUndefined()
      expect(mappingOf('nodeWidth')).toEqual(before.width)

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)
    })

    it('rename: undo points the mappings back at the old name, redo at the new one', () => {
      const before = snapshot()
      const { result } = renderUndo()

      act(() => {
        tableApi.renameColumn(NETWORK_ID, 'node', 'score', 'weight')
      })
      expect(mappingOf('nodeBackgroundColor').attribute).toBe('weight')
      expect(mappingOf('nodeWidth').attribute).toBe('weight')
      expect(mappingOf('edgeWidth').attribute).toBe('score')

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)

      act(() => result.current.redoLastEdit())
      expect(mappingOf('nodeBackgroundColor')).toEqual({
        ...before.fill,
        attribute: 'weight',
      })
      expect(mappingOf('nodeWidth')).toEqual({
        ...before.width,
        attribute: 'weight',
      })
      expect(mappingOf('edgeWidth')).toEqual(before.edgeWidth)
    })

    it('delete of a column no mapping reads records the choice with no mappings, and undo leaves the style alone', () => {
      const before = snapshot()
      const { result } = renderUndo()

      act(() => {
        tableApi.deleteColumn(NETWORK_ID, 'edge', 'weight')
      })
      const entry =
        useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack[0]
      // The choice is kept so redo can apply it (see the listener tests)
      expect(findColumnMappingUndo(entry.undoParams)).toEqual({
        kind: 'columnMappings',
        action: 'delete',
        mappings: [],
      })

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)
    })
  })

  describe('Table Browser toolbar', () => {
    it('delete with "Delete the style mapping(s)": undo restores them, redo deletes them', () => {
      const before = snapshot()
      const { result } = renderUndo()

      act(() =>
        toolbarDelete(result.current.postEdit, 'node', 'score', 'delete'),
      )
      expect(mappingOf('nodeBackgroundColor')).toBeUndefined()
      expect(mappingOf('edgeWidth')).toEqual(before.edgeWidth)

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)

      act(() => result.current.redoLastEdit())
      expect(mappingOf('nodeBackgroundColor')).toBeUndefined()
      expect(mappingOf('nodeWidth')).toBeUndefined()
    })

    it('delete with "Leave the mapping(s) as is": nothing recorded, mappings untouched throughout', () => {
      const before = snapshot()
      const { result } = renderUndo()

      act(() =>
        toolbarDelete(result.current.postEdit, 'node', 'score', undefined),
      )
      expect(snapshot()).toEqual(before)
      const entry =
        useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack[0]
      expect(findColumnMappingUndo(entry.undoParams)).toBeUndefined()

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)
      act(() => result.current.redoLastEdit())
      expect(snapshot()).toEqual(before)
    })

    it('rename with "Update the style mapping(s)": undo restores, redo retargets', () => {
      const before = snapshot()
      const { result } = renderUndo()

      act(() =>
        toolbarRename(result.current.postEdit, 'node', 'score', 'w', 'rename'),
      )
      expect(mappingOf('nodeWidth').attribute).toBe('w')

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)

      act(() => result.current.redoLastEdit())
      expect(mappingOf('nodeWidth')).toEqual({
        ...before.width,
        attribute: 'w',
      })
      expect(mappingOf('edgeWidth')).toEqual(before.edgeWidth)
    })

    it('rename with "Delete the style mapping(s)": redo repeats the delete', () => {
      const before = snapshot()
      const { result } = renderUndo()

      act(() =>
        toolbarRename(result.current.postEdit, 'node', 'score', 'w', 'delete'),
      )
      expect(mappingOf('nodeWidth')).toBeUndefined()

      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)

      act(() => result.current.redoLastEdit())
      expect(mappingOf('nodeWidth')).toBeUndefined()
      expect(mappingOf('nodeBackgroundColor')).toBeUndefined()
    })
  })

  describe('a store listener that changes mappings during the column write', () => {
    // initEventBus dispatches data:changed from a TableStore subscription,
    // synchronously inside the write: an app's listener can set a mapping
    // before the cascade runs. The cascade must work on the mappings as they
    // are then, not write back the copy recorded before the write (PR #1055
    // review).
    const BLUE_ON_NAME = {
      type: 'passthrough',
      attribute: 'name',
      visualPropertyType: 'color',
      defaultValue: '#0000FF',
    } as any

    /** Map Node Fill Color to `name` once the node table loses `column`. */
    const remapWhenColumnGoes = (column: string): (() => void) =>
      useTableStore.subscribe((state, prev) => {
        const had = prev.tables[NETWORK_ID]?.nodeTable.columns.some(
          (c) => c.name === column,
        )
        const has = state.tables[NETWORK_ID]?.nodeTable.columns.some(
          (c) => c.name === column,
        )
        if (had === true && has === false) {
          useVisualStyleStore
            .getState()
            .setMapping(NETWORK_ID, 'nodeBackgroundColor', BLUE_ON_NAME)
        }
      })

    it('App API rename leaves the mapping the listener set', () => {
      const before = snapshot()
      const unsubscribe = remapWhenColumnGoes('score')
      try {
        act(() => {
          tableApi.renameColumn(NETWORK_ID, 'node', 'score', 'weight')
        })
      } finally {
        unsubscribe()
      }
      expect(mappingOf('nodeBackgroundColor')).toEqual(BLUE_ON_NAME)
      // The mapping still reading the column follows the rename
      expect(mappingOf('nodeWidth')).toEqual({
        ...before.width,
        attribute: 'weight',
      })
    })

    it('undo restores only what the cascade changed, not a mapping the listener replaced', () => {
      const before = snapshot()
      const { result } = renderUndo()
      const unsubscribe = remapWhenColumnGoes('score')
      try {
        act(() => {
          tableApi.renameColumn(NETWORK_ID, 'node', 'score', 'weight')
        })
      } finally {
        unsubscribe()
      }
      act(() => result.current.undoLastEdit())
      // The cascade never touched Node Fill Color: the listener's mapping
      // stays, the cascaded Node Size reads `score` again
      expect(mappingOf('nodeBackgroundColor')).toEqual(BLUE_ON_NAME)
      expect(mappingOf('nodeWidth')).toEqual(before.width)
    })

    it('App API delete leaves the mapping the listener set', () => {
      const unsubscribe = remapWhenColumnGoes('score')
      try {
        act(() => {
          tableApi.deleteColumn(NETWORK_ID, 'node', 'score')
        })
      } finally {
        unsubscribe()
      }
      expect(mappingOf('nodeBackgroundColor')).toEqual(BLUE_ON_NAME)
      expect(mappingOf('nodeWidth')).toBeUndefined()
    })

    /**
     * Map Edge Width to edge `weight` once the edge table loses `weight`:
     * a listener that maps the old column during the write.
     */
    const mapWeightWhenItGoes = (): (() => void) =>
      useTableStore.subscribe((state, prev) => {
        const had = prev.tables[NETWORK_ID]?.edgeTable.columns.some(
          (c) => c.name === 'weight',
        )
        const has = state.tables[NETWORK_ID]?.edgeTable.columns.some(
          (c) => c.name === 'weight',
        )
        if (had === true && has === false) {
          useVisualStyleStore.getState().setMapping(NETWORK_ID, 'edgeWidth', {
            ...mappingOf('edgeWidth'),
            attribute: 'weight',
          })
        }
      })

    // No mapping read `weight` when it was deleted or renamed, so the record
    // lists none; redo must still apply the choice to what a listener maps
    // during the write, as the edit itself does (PR #1055 review)
    it('redo of an App API delete that no mapping read still deletes a mapping a listener adds', () => {
      const { result } = renderUndo()
      act(() => {
        tableApi.deleteColumn(NETWORK_ID, 'edge', 'weight')
      })
      act(() => result.current.undoLastEdit())

      const unsubscribe = mapWeightWhenItGoes()
      try {
        act(() => result.current.redoLastEdit())
      } finally {
        unsubscribe()
      }
      expect(mappingOf('edgeWidth')).toBeUndefined()

      // Undo restores what the redo's cascade deleted, which the record
      // taken before the write did not list (PR #1055 review)
      act(() => result.current.undoLastEdit())
      expect(mappingOf('edgeWidth')?.attribute).toBe('weight')
    })

    it('redo of an App API rename that no mapping read still retargets a mapping a listener adds', () => {
      const { result } = renderUndo()
      act(() => {
        tableApi.renameColumn(NETWORK_ID, 'edge', 'weight', 'w2')
      })
      act(() => result.current.undoLastEdit())

      const unsubscribe = mapWeightWhenItGoes()
      try {
        act(() => result.current.redoLastEdit())
      } finally {
        unsubscribe()
      }
      expect(mappingOf('edgeWidth').attribute).toBe('w2')

      // Undo points it back at the column that exists again, not at the
      // now-missing w2 (PR #1055 review)
      act(() => result.current.undoLastEdit())
      expect(mappingOf('edgeWidth').attribute).toBe('weight')
    })

    it('undo of an App API delete restores a mapping a listener added during the write', () => {
      const { result } = renderUndo()
      const unsubscribe = mapWeightWhenItGoes()
      try {
        act(() => {
          tableApi.deleteColumn(NETWORK_ID, 'edge', 'weight')
        })
      } finally {
        unsubscribe()
      }
      expect(mappingOf('edgeWidth')).toBeUndefined()

      act(() => result.current.undoLastEdit())
      expect(mappingOf('edgeWidth')?.attribute).toBe('weight')
    })

    it('undo of a toolbar rename restores a mapping a listener added during the write', () => {
      const { result } = renderUndo()
      const unsubscribe = mapWeightWhenItGoes()
      try {
        act(() =>
          toolbarRename(
            result.current.postEdit,
            'edge',
            'weight',
            'w2',
            'rename',
          ),
        )
      } finally {
        unsubscribe()
      }
      expect(mappingOf('edgeWidth').attribute).toBe('w2')

      act(() => result.current.undoLastEdit())
      expect(mappingOf('edgeWidth').attribute).toBe('weight')
    })

    it('toolbar rename and redo leave the mapping the listener set', () => {
      const before = snapshot()
      const { result } = renderUndo()
      act(() =>
        toolbarRename(result.current.postEdit, 'node', 'score', 'w', 'rename'),
      )
      act(() => result.current.undoLastEdit())
      expect(snapshot()).toEqual(before)

      const unsubscribe = remapWhenColumnGoes('score')
      try {
        act(() => result.current.redoLastEdit())
      } finally {
        unsubscribe()
      }
      expect(mappingOf('nodeBackgroundColor')).toEqual(BLUE_ON_NAME)
      expect(mappingOf('nodeWidth')).toEqual({
        ...before.width,
        attribute: 'w',
      })
    })
  })

  describe('legacy and malformed entries', () => {
    it('an entry recorded before #1053 (no mapping record) undoes the column as before', () => {
      const { result } = renderUndo()
      act(() => {
        const nodeTable = useTableStore.getState().tables[NETWORK_ID].nodeTable
        const params = [NETWORK_ID, 'node', nodeTable, { id: 'score' }]
        result.current.postEdit(
          UndoCommandType.DELETE_COLUMN,
          'legacy delete',
          params,
          params,
        )
        useTableStore.getState().deleteColumn(NETWORK_ID, 'node', 'score')
        useVisualStyleStore
          .getState()
          .setMapping(NETWORK_ID, 'nodeWidth', undefined)
      })

      act(() => result.current.undoLastEdit())
      expect(
        useTableStore
          .getState()
          .tables[NETWORK_ID].nodeTable.columns.map((c) => c.name),
      ).toContain('score')
      expect(mappingOf('nodeWidth')).toBeUndefined()
    })

    it('a malformed record is ignored rather than applied', () => {
      const proto = Object.prototype as any
      const bad = [
        { kind: 'columnMappings', action: 'delete', mappings: 'nope' },
        {
          kind: 'columnMappings',
          action: 'delete',
          mappings: [
            {
              vpName: '__proto__',
              mapping: {
                type: 'passthrough',
                attribute: 'x',
                visualPropertyType: 'string',
                polluted: true,
              },
            },
          ],
        },
        {
          kind: 'columnMappings',
          action: 'delete',
          mappings: [
            {
              vpName: 'nodeBackgroundColor',
              // discrete without its value map
              mapping: {
                type: 'discrete',
                attribute: 'x',
                visualPropertyType: 'color',
              },
            },
          ],
        },
        { kind: 'columnMappings', action: 'explode', mappings: [] },
        {
          kind: 'columnMappings',
          action: 'delete',
          mappings: [
            {
              vpName: 'nodeWidth',
              // continuous without its endpoints: the mapper reads min.value
              mapping: {
                type: 'continuous',
                attribute: 'x',
                visualPropertyType: 'number',
                controlPoints: [],
              },
            },
          ],
        },
      ]
      bad.push({
        kind: 'columnMappings',
        action: 'delete',
        mappings: [
          {
            vpName: 'nodeWidth',
            // valid endpoints, but a control point the mapper cannot read
            mapping: {
              type: 'continuous',
              attribute: 'x',
              visualPropertyType: 'number',
              min: { value: 1, vpValue: 1 },
              max: { value: 5, vpValue: 9 },
              controlPoints: [null],
            },
          },
        ],
      } as any)
      bad.forEach((record) => {
        expect(findColumnMappingUndo([undefined, record])).toBeUndefined()
      })

      const before = snapshot()
      const { result } = renderUndo()
      act(() => {
        const params = [NETWORK_ID, 'node', 'score', 'score2', bad[1]]
        result.current.postEdit(
          UndoCommandType.RENAME_COLUMN,
          'tampered',
          params,
          params,
        )
      })
      act(() => result.current.undoLastEdit())
      expect(proto.polluted).toBeUndefined()
      expect(snapshot()).toEqual(before)
    })
  })
})
