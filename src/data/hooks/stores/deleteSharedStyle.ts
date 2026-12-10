/**
 * Delete a workspace style and settle what depends on it (#1060).
 *
 * The networks that used the style move to Minimal (the store does that).
 * Their undo history is cleared, in memory and in IndexedDB: a recorded style
 * assignment naming the deleted style cannot be replayed, and dropping only that
 * entry would leave older edits landing on whichever style happened to be in
 * use (SHARED_VISUAL_STYLES.md). They are also marked modified, since what they
 * draw with, and what their CX2 would say, changed.
 *
 * Returns the ids of the networks that moved, or undefined when the style is
 * unknown or a built-in (refused, nothing changed).
 */
import { logStore } from '@/debug'
import { IdType } from '@/models/IdType'
import { putUndoRedoStackToDb } from '../../db'
import { useUndoStore } from './UndoStore'
import { useVisualStyleStore } from './VisualStyleStore'
import { useWorkspaceStore } from './WorkspaceStore'

export const deleteSharedStyle = (styleId: IdType): IdType[] | undefined => {
  const rebound = useVisualStyleStore.getState().deleteStyle(styleId)
  if (rebound === undefined) {
    return undefined
  }
  for (const networkId of rebound) {
    const empty = { undoStack: [], redoStack: [] }
    useUndoStore.getState().addStack(networkId, empty)
    void putUndoRedoStackToDb(networkId, empty).catch((e) => {
      logStore.error(
        `[deleteSharedStyle]: Failed to persist the cleared undo stack of ${networkId}`,
        e,
      )
    })
    useWorkspaceStore.getState().setNetworkModified(networkId, true)
  }
  return rebound
}
