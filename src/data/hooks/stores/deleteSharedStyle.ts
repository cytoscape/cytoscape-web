/**
 * Delete a workspace style and settle what depends on it (#1060).
 *
 * The networks that used the style move to Minimal (the store does that) and
 * are marked modified, since what they draw with, and what their CX2 would
 * say, changed.
 *
 * Undo history is cleared, in memory and in IndexedDB, for every network that
 * uses the style AND every network whose history assigns it. A recorded
 * assignment naming the deleted style cannot be replayed, and dropping only
 * that entry would leave older edits, recorded under the deleted style,
 * landing on whichever style the network uses now (SHARED_VISUAL_STYLES.md).
 * The history is cleared BEFORE the deletion notifies listeners
 * (`style:switched`), so an assignment a listener makes in response stays
 * undoable.
 *
 * Returns the ids of the networks that moved, or undefined when the style is
 * unknown or a built-in (refused, nothing changed).
 */
import { logStore } from '@/debug'
import { IdType } from '@/models/IdType'
import {
  UndoCommandType,
  UndoRedoStack,
} from '@/models/StoreModel/UndoStoreModel'
import { clearMatchingUndoStacksInDb, putUndoRedoStackToDb } from '../../db'
import { getNetworksUsingStyle } from './SharedStyleStore'
import { useUndoStore } from './UndoStore'
import { useVisualStyleStore } from './VisualStyleStore'
import { useWorkspaceStore } from './WorkspaceStore'

const LABEL = 'deleteSharedStyle'

/** Whether a stack records an assignment to or from `styleId`. */
export const stackNamesStyle = (
  stack: UndoRedoStack,
  styleId: IdType,
): boolean =>
  [...(stack.undoStack ?? []), ...(stack.redoStack ?? [])].some(
    (edit) =>
      edit.undoCommand === UndoCommandType.ASSIGN_STYLE &&
      (edit.undoParams?.[1] === styleId || edit.redoParams?.[1] === styleId),
  )

export const deleteSharedStyle = (styleId: IdType): IdType[] | undefined => {
  const state = useVisualStyleStore.getState()
  const style = Object.prototype.hasOwnProperty.call(state.styles, styleId)
    ? state.styles[styleId]
    : undefined
  if (style === undefined || style.kind !== 'workspace') {
    return undefined
  }

  const { undoRedoStacks } = useUndoStore.getState()
  const affected = new Set<IdType>(getNetworksUsingStyle(state, styleId))
  for (const [networkId, stack] of Object.entries(undoRedoStacks)) {
    if (stackNamesStyle(stack, styleId)) {
      affected.add(networkId)
    }
  }
  for (const networkId of affected) {
    const empty = { undoStack: [], redoStack: [] }
    useUndoStore.getState().addStack(networkId, empty)
    void putUndoRedoStackToDb(networkId, empty).catch((e) => {
      logStore.error(
        `[${LABEL}]: Failed to persist the cleared undo stack of ${networkId}`,
        e,
      )
    })
  }
  // Networks not loaded here: their stacks are only in IndexedDB
  void clearMatchingUndoStacksInDb((stack) =>
    stackNamesStyle(stack, styleId),
  ).catch((e) => {
    logStore.error(`[${LABEL}]: Failed to clear stored undo stacks`, e)
  })

  const rebound = useVisualStyleStore.getState().deleteStyle(styleId)
  if (rebound === undefined) {
    return undefined
  }
  // Workspace networks only: a Hierarchy Viewer subnetwork moved to Minimal
  // is not a network the user saves
  const inWorkspace = new Set(useWorkspaceStore.getState().workspace.networkIds)
  for (const networkId of rebound) {
    if (inWorkspace.has(networkId)) {
      useWorkspaceStore.getState().setNetworkModified(networkId, true)
    }
  }
  return rebound
}
