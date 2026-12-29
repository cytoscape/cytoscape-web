import { act, renderHook } from '@testing-library/react'
import { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AppConfigContext, defaultAppConfig } from '../../AppConfigContext'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import { TableType } from '../../models/StoreModel/TableStoreModel'
import { createTable } from '../../models/TableModel/impl/inMemoryTable'
import { ValueTypeName } from '../../models/TableModel'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import { useTableStore } from './stores/TableStore'
import {
  getStyleDependencies,
  useVisualStyleStore,
} from './stores/VisualStyleStore'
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

const NETWORK_ID = 'undo-net-1'

const makeWrapper = (undoStackSize: number) => {
  return ({ children }: { children: ReactNode }) => (
    <AppConfigContext.Provider value={{ ...defaultAppConfig, undoStackSize }}>
      {children}
    </AppConfigContext.Provider>
  )
}

const seedTable = (): void => {
  const nodeTable = createTable(`${NETWORK_ID}-nodes`, [
    { name: 'name', type: ValueTypeName.String },
  ])
  nodeTable.rows.set('n1', { name: 'original' })
  const edgeTable = createTable(`${NETWORK_ID}-edges`)
  useTableStore.getState().add(NETWORK_ID, nodeTable, edgeTable)
}

const cellEdit = (
  previousValue: string,
  nextValue: string,
): {
  undoCommand: UndoCommandType
  description: string
  undoParams: any[]
  redoParams: any[]
} => ({
  undoCommand: UndoCommandType.SET_CELL_VALUE,
  description: `set cell to ${nextValue}`,
  undoParams: [NETWORK_ID, TableType.NODE, 'n1', 'name', previousValue],
  redoParams: [NETWORK_ID, TableType.NODE, 'n1', 'name', nextValue],
})

describe('useUndoStack', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useTableStore.getState().deleteAll()
      useWorkspaceStore.getState().setCurrentNetworkId(NETWORK_ID)
      useUiStateStore.getState().setActiveNetworkView('')
      seedTable()
    })
  })

  it('postEdit caps the undo stack at undoStackSize and clears the redo stack', () => {
    const { result } = renderHook(() => useUndoStack(), {
      wrapper: makeWrapper(3),
    })

    act(() => {
      useUndoStore.getState().setRedoStack(NETWORK_ID, [cellEdit('x', 'y')])
      for (let i = 0; i < 5; i++) {
        result.current.postEdit(
          UndoCommandType.SET_CELL_VALUE,
          `edit ${i}`,
          [NETWORK_ID, TableType.NODE, 'n1', 'name', `v${i}`],
          [NETWORK_ID, TableType.NODE, 'n1', 'name', `v${i + 1}`],
        )
      }
    })

    const stacks = useUndoStore.getState().undoRedoStacks[NETWORK_ID]
    expect(stacks.undoStack).toHaveLength(3)
    expect(stacks.redoStack).toEqual([])
  })

  // REVIEW.md round-2 B10: `slice(-0)` returns the whole array, so a
  // config of 0 (disable undo) produced UNBOUNDED growth instead.
  it('undoStackSize 0 disables the stack instead of unbounding it (regression: B10)', () => {
    const { result } = renderHook(() => useUndoStack(), {
      wrapper: makeWrapper(0),
    })

    act(() => {
      result.current.postEdit(
        UndoCommandType.SET_CELL_VALUE,
        'edit',
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'a'],
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'b'],
      )
      result.current.postEdit(
        UndoCommandType.SET_CELL_VALUE,
        'edit 2',
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'b'],
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'c'],
      )
    })

    expect(
      useUndoStore.getState().undoRedoStacks[NETWORK_ID]?.undoStack ?? [],
    ).toHaveLength(0)
  })

  // REVIEW.md round-2 B5: a stack persisted by a different app version can
  // contain a command name this build does not know. That used to throw
  // `TypeError: undoCommand is not a function` AND leave the edit on the
  // stack, so every retry re-threw.
  it('discards an unknown persisted command instead of throwing (regression: B5)', () => {
    const { result } = renderHook(() => useUndoStack(), {
      wrapper: makeWrapper(10),
    })

    act(() => {
      useUndoStore.getState().setUndoStack(NETWORK_ID, [
        {
          undoCommand: 'COMMAND_FROM_THE_FUTURE' as UndoCommandType,
          description: 'unknown',
          undoParams: [],
          redoParams: [],
        },
      ])
    })

    expect(() => {
      act(() => {
        result.current.undoLastEdit()
      })
    }).not.toThrow()
    // The unusable edit is discarded so the stack is not wedged
    expect(
      useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack,
    ).toHaveLength(0)
  })

  // REVIEW.md round-2 B5 (second half): a command that throws (e.g. its
  // network is gone) used to escape into the click handler and the edit
  // stayed on the stack forever.
  it('pops an edit whose command throws instead of wedging the stack (regression: B5)', () => {
    const { result } = renderHook(() => useUndoStack(), {
      wrapper: makeWrapper(10),
    })

    act(() => {
      useUndoStore.getState().setUndoStack(NETWORK_ID, [
        {
          undoCommand: UndoCommandType.CREATE_NODES,
          description: 'create on a network that no longer exists',
          undoParams: ['no-such-network', ['n1']],
          redoParams: ['no-such-network', ['n1']],
        },
      ])
    })

    expect(() => {
      act(() => {
        result.current.undoLastEdit()
      })
    }).not.toThrow()
    expect(
      useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack,
    ).toHaveLength(0)
  })

  // REVIEW.md round-2 B4: undoLastEdit used render-captured stacks, so two
  // calls before a re-render undid the same edit twice.
  it('two undos in a single tick undo two distinct edits (regression: B4)', () => {
    const { result } = renderHook(() => useUndoStack(), {
      wrapper: makeWrapper(10),
    })

    act(() => {
      useTableStore
        .getState()
        .setValue(NETWORK_ID, TableType.NODE, 'n1', 'name', 'first')
      result.current.postEdit(
        UndoCommandType.SET_CELL_VALUE,
        'first edit',
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'original'],
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'first'],
      )
      useTableStore
        .getState()
        .setValue(NETWORK_ID, TableType.NODE, 'n1', 'name', 'second')
      result.current.postEdit(
        UndoCommandType.SET_CELL_VALUE,
        'second edit',
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'first'],
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'second'],
      )
    })

    act(() => {
      // Same tick: no re-render between the two calls
      result.current.undoLastEdit()
      result.current.undoLastEdit()
    })

    const stacks = useUndoStore.getState().undoRedoStacks[NETWORK_ID]
    expect(stacks.undoStack).toHaveLength(0)
    expect(stacks.redoStack).toHaveLength(2)
    expect(
      useTableStore.getState().tables[NETWORK_ID].nodeTable.rows.get('n1')
        ?.name,
    ).toBe('original')
  })

  // REVIEW.md round-2 B6: clearStack was literally `() => {}`.
  it('clearStack actually clears the stacks (regression: B6)', () => {
    const { result } = renderHook(() => useUndoStack(), {
      wrapper: makeWrapper(10),
    })

    act(() => {
      result.current.postEdit(
        UndoCommandType.SET_CELL_VALUE,
        'edit',
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'a'],
        [NETWORK_ID, TableType.NODE, 'n1', 'name', 'b'],
      )
    })
    expect(
      useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack,
    ).toHaveLength(1)

    act(() => {
      result.current.clearStack()
    })

    expect(useUndoStore.getState().undoRedoStacks[NETWORK_ID]).toBeUndefined()
  })

  describe('SET_STYLE_DEPENDENCY', () => {
    const locked = () =>
      getStyleDependencies(useVisualStyleStore.getState(), NETWORK_ID)
        .nodeSizeLocked
    const stacks = () => useUndoStore.getState().undoRedoStacks[NETWORK_ID]

    beforeEach(() => {
      act(() => {
        useVisualStyleStore.getState().deleteAll()
        useVisualStyleStore.getState().bindNetworkStyle(NETWORK_ID)
        useVisualStyleStore
          .getState()
          .setStyleDependencies(NETWORK_ID, { nodeSizeLocked: true })
      })
    })

    const post = (undoParams: unknown[], redoParams: unknown[]) => {
      const { result } = renderHook(() => useUndoStack(), {
        wrapper: makeWrapper(10),
      })
      act(() => {
        result.current.postEdit(
          UndoCommandType.SET_STYLE_DEPENDENCY,
          'Turn on "Lock node width and height"',
          undoParams as any[],
          redoParams as any[],
        )
      })
      return result
    }

    it('undoes and redoes', () => {
      const result = post(
        [NETWORK_ID, 'nodeSizeLocked', false],
        [NETWORK_ID, 'nodeSizeLocked', true],
      )
      act(() => result.current.undoLastEdit())
      expect(locked()).toBe(false)
      act(() => result.current.redoLastEdit())
      expect(locked()).toBe(true)
    })

    it.each([
      ['an unknown name', [NETWORK_ID, 'nope', false]],
      ['a reserved name', [NETWORK_ID, '__proto__', false]],
      ['a value that is not a boolean', [NETWORK_ID, 'nodeSizeLocked', 0]],
      ['missing params', []],
    ])('discards an edit with %s', (_label, params) => {
      const result = post(params, params)
      act(() => result.current.undoLastEdit())
      expect(locked()).toBe(true)
      expect(stacks().undoStack).toHaveLength(0)
      expect(stacks().redoStack).toHaveLength(0)
    })

    // Another tab gave the network a style that has not arrived here yet: the
    // store ignores the edit, so it must not count as replayed
    const bindToMissingStyle = () =>
      act(() => {
        useVisualStyleStore.getState().applyStoredBinding(NETWORK_ID, {
          networkId: NETWORK_ID,
          styleId: 'not-here-yet',
          bypasses: {},
        })
      })

    it('discards an undo or a redo the store would ignore', () => {
      const undoParams = [NETWORK_ID, 'nodeSizeLocked', false]
      const redoParams = [NETWORK_ID, 'nodeSizeLocked', true]

      const undone = post(undoParams, redoParams)
      bindToMissingStyle()
      act(() => undone.current.undoLastEdit())
      expect(stacks().undoStack).toHaveLength(0)
      expect(stacks().redoStack).toHaveLength(0)

      act(() => {
        useVisualStyleStore.getState().deleteAll()
        useVisualStyleStore.getState().bindNetworkStyle(NETWORK_ID)
      })
      const redone = post(undoParams, redoParams)
      act(() => redone.current.undoLastEdit())
      expect(stacks().redoStack).toHaveLength(1)
      bindToMissingStyle()
      act(() => redone.current.redoLastEdit())
      expect(stacks().undoStack).toHaveLength(0)
      expect(stacks().redoStack).toHaveLength(0)
    })
  })

  describe('ASSIGN_STYLE', () => {
    // NETWORK_ID bound to a style of its own, plus a second registry style
    // (#1060). Returns both ids with the first one assigned.
    const seedTwoStyles = (): { defaultId: string; copyId: string } => {
      let defaultId: string | undefined
      let copyId: string | undefined
      act(() => {
        defaultId = useVisualStyleStore
          .getState()
          .bindNetworkStyle(NETWORK_ID, {
            visualStyle: createVisualStyle(),
            fromCx2: false,
          })
        copyId = useVisualStyleStore
          .getState()
          .createStyle('Publication', createVisualStyle())
      })
      return { defaultId: defaultId as string, copyId: copyId as string }
    }

    const activeStyleId = (): string =>
      useVisualStyleStore.getState().bindings[NETWORK_ID].styleId

    const nodeShape = (): unknown =>
      useVisualStyleStore.getState().visualStyles[NETWORK_ID].nodeShape
        .defaultValue

    beforeEach(() => {
      act(() => {
        useVisualStyleStore.getState().deleteAll()
      })
    })

    it('undo returns to the previous style and redo goes forward again', () => {
      const { result } = renderHook(() => useUndoStack(), {
        wrapper: makeWrapper(10),
      })
      const { defaultId, copyId } = seedTwoStyles()

      act(() => {
        useVisualStyleStore.getState().assignStyle(NETWORK_ID, copyId)
        result.current.postEdit(
          UndoCommandType.ASSIGN_STYLE,
          'Switch style to "Publication"',
          [NETWORK_ID, defaultId],
          [NETWORK_ID, copyId],
        )
      })
      expect(activeStyleId()).toBe(copyId)

      act(() => {
        result.current.undoLastEdit()
      })
      expect(activeStyleId()).toBe(defaultId)

      act(() => {
        result.current.redoLastEdit()
      })
      expect(activeStyleId()).toBe(copyId)
    })

    // The load-bearing case, and the reason assigning a style does not clear
    // the undo history: an edit recorded under style A must still undo against A
    // after the user has switched to B. The switch reverts FIRST, which puts A
    // back in place before the older edit replays.
    it('restores the style before undoing edits recorded under it', () => {
      const { result } = renderHook(() => useUndoStack(), {
        wrapper: makeWrapper(10),
      })
      const { defaultId, copyId } = seedTwoStyles()

      // 1. Edit a visual property while "Default" is active, recorded as undoable
      act(() => {
        useVisualStyleStore
          .getState()
          .setDefault(NETWORK_ID, 'nodeShape', 'diamond')
        result.current.postEdit(
          UndoCommandType.SET_DEFAULT_VP_VALUE,
          'set node shape',
          [NETWORK_ID, 'nodeShape', 'ellipse'],
          [NETWORK_ID, 'nodeShape', 'diamond'],
        )
      })
      expect(nodeShape()).toBe('diamond')

      // 2. Switch to the other style
      act(() => {
        useVisualStyleStore.getState().assignStyle(NETWORK_ID, copyId)
        result.current.postEdit(
          UndoCommandType.ASSIGN_STYLE,
          'Switch style to "Publication"',
          [NETWORK_ID, defaultId],
          [NETWORK_ID, copyId],
        )
      })
      expect(activeStyleId()).toBe(copyId)

      // 3. First undo reverts the SWITCH, not the visual property edit
      act(() => {
        result.current.undoLastEdit()
      })
      expect(activeStyleId()).toBe(defaultId)
      expect(nodeShape()).toBe('diamond')

      // 4. Second undo now lands on the style the edit was recorded under
      act(() => {
        result.current.undoLastEdit()
      })
      expect(activeStyleId()).toBe(defaultId)
      expect(nodeShape()).toBe('ellipse')
    })

    // #1060 phase 5: SWITCH_STYLE is gone. An entry recorded with it is
    // unknown, and undo discards only that entry: the edit behind it would
    // then replay on whichever style the network uses. The v17 upgrade and
    // the snapshot import clear such histories for that reason
    // (clearHistoryWithStyleSwitches).
    it('discards an unknown command alone, keeping the edit behind it', () => {
      const { result } = renderHook(() => useUndoStack(), {
        wrapper: makeWrapper(10),
      })
      seedTwoStyles()
      const olderEdit = {
        undoCommand: UndoCommandType.SET_DEFAULT_VP_VALUE,
        description: 'set node shape',
        undoParams: [NETWORK_ID, 'nodeShape', 'ellipse'],
        redoParams: [NETWORK_ID, 'nodeShape', 'diamond'],
      }
      act(() => {
        useUndoStore.getState().setUndoStack(NETWORK_ID, [
          olderEdit,
          {
            undoCommand: 'SWITCH_STYLE' as any,
            description: 'Switch style to "Gone"',
            undoParams: [NETWORK_ID, 'legacy-style-id'],
            redoParams: [NETWORK_ID, 'legacy-style-id'],
          },
        ])
      })

      act(() => {
        result.current.undoLastEdit()
      })

      const stacks = useUndoStore.getState().undoRedoStacks[NETWORK_ID]
      expect(stacks.undoStack).toEqual([olderEdit])
      expect(stacks.redoStack).toHaveLength(0)
    })

    it('discards the edit when the target style no longer exists', () => {
      // assignStyle only warns on an unknown style, so without the explicit
      // throw in the command map the edit would move to the redo stack as
      // though the switch had happened.
      const { result } = renderHook(() => useUndoStack(), {
        wrapper: makeWrapper(10),
      })
      seedTwoStyles()

      act(() => {
        useUndoStore.getState().setUndoStack(NETWORK_ID, [
          {
            undoCommand: UndoCommandType.ASSIGN_STYLE,
            description: 'Switch style to "Gone"',
            undoParams: [NETWORK_ID, 'deleted-style-id'],
            redoParams: [NETWORK_ID, 'deleted-style-id'],
          },
        ])
      })

      act(() => {
        result.current.undoLastEdit()
      })

      const stacks = useUndoStore.getState().undoRedoStacks[NETWORK_ID]
      expect(stacks.undoStack).toHaveLength(0)
      // Not moved to redo: its outcome is unknown, so replaying it forward
      // would be a guess.
      expect(stacks.redoStack).toHaveLength(0)
    })
  })
})
