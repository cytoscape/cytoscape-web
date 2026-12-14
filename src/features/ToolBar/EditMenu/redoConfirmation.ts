import { useCallback, useState } from 'react'

import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import type { Edit } from '../../../models/StoreModel/UndoStoreModel'

export interface RedoConfirmation {
  edit: Edit
  onCancel: () => void
  onConfirm: () => void
}

const DELETION_COMMANDS = new Set<UndoCommandType>([
  UndoCommandType.DELETE_NODES,
  UndoCommandType.DELETE_EDGES,
  UndoCommandType.DELETE_ELEMENTS,
])

export const needsRedoConfirmation = (edit: Edit): boolean =>
  DELETION_COMMANDS.has(edit.undoCommand)

export const useRedoConfirmation = (redoLastEdit: () => void) => {
  const [confirmation, setConfirmation] = useState<RedoConfirmation | null>(
    null,
  )

  const requestRedo = useCallback(
    (edit: Edit | undefined, confirm: (edit: Edit) => void): void => {
      if (edit === undefined) return
      if (!needsRedoConfirmation(edit)) {
        redoLastEdit()
        return
      }
      confirm(edit)
    },
    [redoLastEdit],
  )

  const askForConfirmation = useCallback(
    (edit: Edit): void => {
      setConfirmation({
        edit,
        onCancel: () => setConfirmation(null),
        onConfirm: () => {
          setConfirmation(null)
          redoLastEdit()
        },
      })
    },
    [redoLastEdit],
  )

  return { confirmation, requestRedo, askForConfirmation }
}
