import { logStore } from '@/debug'
import { IdType } from '@/models/IdType'
import { putUndoRedoStackToDb } from '../../db'
import { useUndoStore } from './UndoStore'

/**
 * Empty a network's undo and redo stacks, in memory and in IndexedDB.
 *
 * For a change of the network's style that records no undo entry (#1060).
 * Style edits replay on whichever style the network uses then, so those
 * recorded under its earlier style would change the new one, and every other
 * network using it. Call it BEFORE the change notifies listeners, so what one
 * records in response stays undoable.
 */
export const clearUndoHistory = (networkId: IdType): void => {
  const empty = { undoStack: [], redoStack: [] }
  useUndoStore.getState().addStack(networkId, empty)
  void putUndoRedoStackToDb(networkId, empty).catch((e) => {
    logStore.error(
      `[clearUndoHistory]: Failed to persist the cleared undo stack of ${networkId}`,
      e,
    )
  })
}
