import RedoIcon from '@mui/icons-material/Redo'
import { ReactElement } from 'react'

import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useUndoStore } from '../../../data/hooks/stores/UndoStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import type { IdType } from '../../../models'
import type { Edit } from '../../../models/StoreModel/UndoStoreModel'
import { BaseMenuItemProps } from '../BaseMenuItemProps'
import { DropdownMenuItem } from '../DropdownMenu'
import { needsRedoConfirmation } from './redoConfirmation'
import { redoShortcutLabel } from './useUndoRedoShortcuts'

interface RedoMenuItemProps extends BaseMenuItemProps {
  requestRedo: (edit: Edit | undefined) => void
}

export const RedoMenuItem = (props: RedoMenuItemProps): ReactElement => {
  const { requestRedo } = props
  const activeNetworkId: IdType = useUiStateStore(
    (state) => state.ui.activeNetworkView,
  )
  const currentNetworkId: IdType = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )

  const targetNetworkId: IdType =
    activeNetworkId === undefined || activeNetworkId === ''
      ? currentNetworkId
      : activeNetworkId

  const undoRedoStack = useUndoStore(
    (state) => state.undoRedoStacks[targetNetworkId],
  ) ?? { undoStack: [], redoStack: [] }

  const handleRedo = (): void => {
    const edit = undoRedoStack.redoStack.at(-1)
    requestRedo(edit)
    if (edit !== undefined && !needsRedoConfirmation(edit)) props.onClick()
  }

  const disabled = (undoRedoStack?.redoStack ?? []).length === 0
  const description =
    undoRedoStack?.redoStack?.[undoRedoStack.redoStack.length - 1]
      ?.description ?? ''

  return (
    <DropdownMenuItem
      label={disabled ? 'Redo' : `Redo - ${description}`}
      icon={<RedoIcon />}
      shortcut={redoShortcutLabel()}
      disabled={disabled}
      onClick={handleRedo}
    />
  )
}
