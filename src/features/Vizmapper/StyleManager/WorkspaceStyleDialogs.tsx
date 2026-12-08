import {
  Button,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material'

import { CyDialog } from '@/components/CyDialog'
import { useStyleLibraryStore } from '@/data/hooks/stores/StyleLibraryStore'
import { IdType } from '@/models/IdType'
import { StyleNameDialog } from './StyleNameDialog'

interface WorkspaceStyleDialogsProps {
  /** Template to rename; the rename prompt is open while this is set. */
  renameTargetId?: IdType
  /** Template to delete; the confirmation is open while this is set. */
  deleteTargetId?: IdType
  onRenameClose: () => void
  onDeleteClose: () => void
}

/**
 * Rename prompt and delete confirmation for a workspace style (library
 * template). Shared by the Workspace Styles list dialog and the Styles picker's
 * tile menu, so both act on the library the same way.
 *
 * These touch only the browser-local library, never a network, so they neither
 * record an undo entry nor mark any network modified.
 */
export const WorkspaceStyleDialogs = (
  props: WorkspaceStyleDialogsProps,
): React.ReactElement => {
  const { renameTargetId, deleteTargetId, onRenameClose, onDeleteClose } = props

  const templates = useStyleLibraryStore((state) => state.templates)
  const renameTemplate = useStyleLibraryStore((state) => state.renameTemplate)
  const deleteTemplate = useStyleLibraryStore((state) => state.deleteTemplate)

  const renameTarget =
    renameTargetId !== undefined ? templates[renameTargetId] : undefined
  const deleteTarget =
    deleteTargetId !== undefined ? templates[deleteTargetId] : undefined

  return (
    <>
      <StyleNameDialog
        open={renameTarget !== undefined}
        title="Rename Workspace Style"
        confirmLabel="Rename"
        initialName={renameTarget?.name ?? ''}
        onConfirm={(name) => {
          if (renameTargetId !== undefined) {
            renameTemplate(renameTargetId, name)
          }
        }}
        onClose={onRenameClose}
      />
      {/*
        Confirmation-gated like network style deletion in StyleManager.tsx. A
        library template is workspace-level and there is no undo for it, so a
        misplaced click on a hover-revealed icon destroyed it outright.
      */}
      <CyDialog
        open={deleteTarget !== undefined}
        data-testid="style-library-delete-dialog"
      >
        <DialogTitle>Delete Workspace Style</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Delete the workspace style &ldquo;{deleteTarget?.name}&rdquo;? This
            cannot be undone. Networks already using a copy of it are not
            affected.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={onDeleteClose}
            data-testid="style-library-delete-cancel-button"
          >
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              if (deleteTargetId !== undefined) {
                deleteTemplate(deleteTargetId)
              }
              onDeleteClose()
            }}
            data-testid="style-library-delete-confirm-button"
          >
            Delete
          </Button>
        </DialogActions>
      </CyDialog>
    </>
  )
}
