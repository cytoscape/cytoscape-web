import { ToolbarMenuItem as MenuItem } from '@/features/ToolBar/menuItemModel'
import { useCallback } from 'react'

import { RootMenu } from '../../../models/AppModel/RootMenu'
import { ConfirmationDialog } from '../../ConfirmationDialog'
import { appendServiceMenuItems } from '../AppMenu/appendServiceMenuItems'
import { useServiceAppMenu } from '../AppMenu/useServiceAppMenu'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { DropdownMenu } from '../DropdownMenu'
import { useMenuBarMenu } from '../MenuBar'
import { CreateEdgeMenuItem } from './CreateEdgeMenuItem'
import { CreateNodeMenuItem } from './CreateNodeMenuItem'
import { DeleteSelectedEdgesMenuItem } from './DeleteSelectedEdgesMenuItem'
import { DeleteSelectedNodesMenuItem } from './DeleteSelectedNodesMenuItem'
import { RedoMenuItem } from './RedoMenuItem'
import { UndoMenuItem } from './UndoMenuItem'
import { useAnnotationClipboardShortcuts } from './useAnnotationClipboardShortcuts'
import { useAnnotationShortcuts } from './useAnnotationShortcuts'
import { useDeleteSelectionShortcut } from './useDeleteSelectionShortcut'
import {
  REDO_KEY_SHORTCUTS,
  UNDO_KEY_SHORTCUTS,
  useUndoRedoShortcuts,
} from './useUndoRedoShortcuts'

export const EditMenu = () => {
  const { open, setOpen } = useMenuBarMenu('edit-menu')
  const { confirmation, requestRedo } = useUndoRedoShortcuts()
  useDeleteSelectionShortcut()
  useAnnotationShortcuts()
  useAnnotationClipboardShortcuts()

  const hasNoNetworks =
    useWorkspaceStore((state) => state.workspace.networkIds).length === 0

  const handleClose = (): void => {
    setOpen(false)
  }

  const closeMenu = useCallback((): void => {
    setOpen(false)
  }, [setOpen])

  // Service apps whose cyWebMenuItem.root resolves to the Edit menu.
  const { menuItems: serviceMenuItems, dialogs } = useServiceAppMenu(
    RootMenu.Edit,
    closeMenu,
  )

  const builtInItems: MenuItem[] = [
    {
      template: <CreateNodeMenuItem onClick={handleClose} />,
    },
    {
      template: <CreateEdgeMenuItem onClick={handleClose} />,
    },
    {
      template: <DeleteSelectedNodesMenuItem onClick={handleClose} />,
    },
    {
      template: <DeleteSelectedEdgesMenuItem onClick={handleClose} />,
    },
    {
      separator: true,
    },
    {
      template: <UndoMenuItem onClick={handleClose} />,
      keyShortcuts: UNDO_KEY_SHORTCUTS,
    },
    {
      template: (
        <RedoMenuItem onClick={handleClose} requestRedo={requestRedo} />
      ),
      keyShortcuts: REDO_KEY_SHORTCUTS,
    },
  ]
  const menuItems = appendServiceMenuItems(builtInItems, serviceMenuItems)

  return (
    <>
      <DropdownMenu
        id="edit-menu"
        label="Edit"
        menuItems={menuItems}
        open={open}
        disabled={hasNoNetworks}
        disabledTooltip="Load or create a network first"
        onOpenChange={setOpen}
      />
      {dialogs}
      {confirmation !== null && (
        <ConfirmationDialog
          open
          setOpen={() => confirmation.onCancel()}
          title="Confirm Redo"
          message={`Redoing “${confirmation.edit.description}” will delete network elements. Continue?`}
          buttonTitle="Redo"
          onConfirm={confirmation.onConfirm}
          onCancel={confirmation.onCancel}
        />
      )}
    </>
  )
}
