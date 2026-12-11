import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  deleteDb,
  getStyleBindingFromDb,
  getUndoRedoStackFromDb,
  initializeDb,
  putUndoRedoStackToDb,
} from '@/data/db'
import { IdType } from '@/models/IdType'
import { Edit, UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
import { FALLBACK_STYLE_ID } from '@/models/VisualStyleModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { deleteSharedStyle, stackNamesStyle } from './deleteSharedStyle'
import { useUndoStore } from './UndoStore'
import { useVisualStyleStore } from './VisualStyleStore'

const store = () => useVisualStyleStore.getState()
const stackOf = (networkId: IdType) =>
  useUndoStore.getState().undoRedoStacks[networkId]

const switchEdit = (networkId: IdType, from: IdType, to: IdType): Edit => ({
  undoCommand: UndoCommandType.ASSIGN_STYLE,
  description: 'switch',
  undoParams: [networkId, from],
  redoParams: [networkId, to],
})
const shapeEdit = (networkId: IdType): Edit => ({
  undoCommand: UndoCommandType.SET_DEFAULT_VP_VALUE,
  description: 'shape',
  undoParams: [networkId, 'nodeShape', 'ellipse'],
  redoParams: [networkId, 'nodeShape', 'diamond'],
})

describe('deleteSharedStyle', () => {
  let doomed: IdType
  let other: IdType

  beforeEach(async () => {
    await deleteDb()
    ;(window as any).debug = {}
    await initializeDb()
    act(() => {
      store().deleteAll()
      useUndoStore.getState().deleteAllStacks()
      doomed = store().createStyle('Doomed', createVisualStyle())
      other = store().createStyle('Other', createVisualStyle())
    })
  })

  afterEach(async () => {
    await closeDb()
  })

  it('refuses a built-in and leaves history alone', () => {
    act(() => {
      useUndoStore.getState().setUndoStack('a', [shapeEdit('a')])
    })
    expect(deleteSharedStyle(FALLBACK_STYLE_ID)).toBeUndefined()
    expect(stackOf('a').undoStack).toHaveLength(1)
  })

  // Review on #1063: a network that moved away from the style still has
  // edits recorded under it. Undoing the switch fails once the style is
  // gone, and the older edits would land on the style it uses now.
  it('clears the history of networks whose history names the style', () => {
    act(() => {
      store().bindNetworkStyle('moved', {
        visualStyle: createVisualStyle(),
        fromCx2: false,
      })
      store().assignStyle('moved', other)
      useUndoStore
        .getState()
        .setUndoStack('moved', [
          shapeEdit('moved'),
          switchEdit('moved', doomed, other),
        ])
      useUndoStore.getState().setUndoStack('unrelated', [shapeEdit('x')])
    })

    act(() => {
      deleteSharedStyle(doomed)
    })

    expect(stackOf('moved').undoStack).toEqual([])
    expect(stackOf('unrelated').undoStack).toHaveLength(1)
  })

  it('clears the stored history of networks not loaded here', async () => {
    await putUndoRedoStackToDb('unloaded', {
      undoStack: [shapeEdit('unloaded'), switchEdit('unloaded', doomed, other)],
      redoStack: [],
    })
    await putUndoRedoStackToDb('untouched', {
      undoStack: [shapeEdit('untouched')],
      redoStack: [],
    })

    act(() => {
      deleteSharedStyle(doomed)
    })

    await vi.waitFor(async () => {
      expect(
        (await getUndoRedoStackFromDb('unloaded'))?.undoRedoStack.undoStack,
      ).toEqual([])
    })
    expect(
      (await getUndoRedoStackFromDb('untouched'))?.undoRedoStack.undoStack,
    ).toHaveLength(1)
  })

  // Review on #1063: the deletion notifies listeners (style:assigned); an
  // assignment one makes in response must stay undoable
  it('clears history before the deletion notifies listeners', async () => {
    act(() => {
      store().bindNetworkStyle('n', {
        visualStyle: createVisualStyle(),
        fromCx2: false,
      })
      store().assignStyle('n', doomed)
      useUndoStore.getState().setUndoStack('n', [shapeEdit('n')])
    })
    const listenerEdit = switchEdit('n', FALLBACK_STYLE_ID, other)
    const unsubscribe = useVisualStyleStore.subscribe((state, prev) => {
      if (
        state.bindings.n?.styleId === FALLBACK_STYLE_ID &&
        prev.bindings.n?.styleId === doomed
      ) {
        useUndoStore.getState().setUndoStack('n', [listenerEdit])
        store().assignStyle('n', other)
      }
    })
    try {
      act(() => {
        deleteSharedStyle(doomed)
      })
    } finally {
      unsubscribe()
    }

    expect(store().bindings.n.styleId).toBe(other)
    expect(stackOf('n').undoStack).toEqual([listenerEdit])
    // Review on #1063: the deletion's Minimal binding, captured before the
    // listener ran, must not be written over the listener's
    await vi.waitFor(async () => {
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe(other)
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect((await getStyleBindingFromDb('n'))?.styleId).toBe(other)
  })

  it('stackNamesStyle matches either side of a switch', () => {
    const stack = (edit: Edit) => ({ undoStack: [edit], redoStack: [] })
    expect(stackNamesStyle(stack(switchEdit('n', doomed, other)), doomed)).toBe(
      true,
    )
    expect(stackNamesStyle(stack(switchEdit('n', other, doomed)), doomed)).toBe(
      true,
    )
    expect(stackNamesStyle(stack(shapeEdit('n')), doomed)).toBe(false)
  })
})
