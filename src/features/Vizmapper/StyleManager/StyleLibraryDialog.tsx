import DeleteIcon from '@mui/icons-material/DeleteOutlined'
import EditIcon from '@mui/icons-material/EditOutlined'
import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  List,
  ListItem,
  ListItemText,
  Tooltip,
  Typography,
} from '@mui/material'
import { useEffect, useState } from 'react'

import { CyDialog } from '@/components/CyDialog'
import { useStyleLibraryStore } from '@/data/hooks/stores/StyleLibraryStore'
import { IdType } from '@/models/IdType'
import { StyleTemplate } from '@/models/VisualStyleModel'
import { WorkspaceStyleDialogs } from './WorkspaceStyleDialogs'

interface StyleLibraryDialogProps {
  open: boolean
  onApply: (template: StyleTemplate) => void
  onClose: () => void
}

/**
 * Browser for the workspace-level style library.
 *
 * Applying a template COPIES it into the current network's style set;
 * the library entry itself stays untouched.
 */
export const StyleLibraryDialog = (
  props: StyleLibraryDialogProps,
): React.ReactElement => {
  const { open, onApply, onClose } = props

  const templates = useStyleLibraryStore((state) => state.templates)
  const hydrate = useStyleLibraryStore((state) => state.hydrate)

  const [renameTargetId, setRenameTargetId] = useState<IdType | undefined>()
  const [deleteTargetId, setDeleteTargetId] = useState<IdType | undefined>()

  useEffect(() => {
    if (open) {
      void hydrate()
    }
  }, [open, hydrate])

  const templateList = Object.values(templates)

  return (
    <>
      <CyDialog
        open={open}
        fullWidth
        maxWidth="sm"
        data-testid="style-library-dialog"
      >
        <DialogTitle>Workspace Styles</DialogTitle>
        <DialogContent>
          {templateList.length === 0 ? (
            <Typography
              variant="body2"
              sx={{ color: 'text.secondary', py: 2 }}
              data-testid="style-library-empty-message"
            >
              No workspace styles yet. Use &ldquo;Save Style to Workspace&rdquo;
              in the style menu to add the current style. Workspace styles stay
              in this browser and are available to every network here.
            </Typography>
          ) : (
            <List dense data-testid="style-library-list">
              {templateList.map((template) => (
                <ListItem
                  key={template.id}
                  data-testid={`style-library-item-${template.id}`}
                  secondaryAction={
                    <>
                      <Button
                        size="small"
                        sx={{ mr: 1 }}
                        onClick={() => onApply(template)}
                        data-testid={`style-library-apply-button-${template.id}`}
                      >
                        Apply
                      </Button>
                      <Tooltip title="Rename">
                        <IconButton
                          size="small"
                          onClick={() => setRenameTargetId(template.id)}
                          data-testid={`style-library-rename-button-${template.id}`}
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Delete">
                        <IconButton
                          size="small"
                          onClick={() => setDeleteTargetId(template.id)}
                          data-testid={`style-library-delete-button-${template.id}`}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </>
                  }
                >
                  <ListItemText primary={template.name} />
                </ListItem>
              ))}
            </List>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} data-testid="style-library-close-button">
            Close
          </Button>
        </DialogActions>
      </CyDialog>
      <WorkspaceStyleDialogs
        renameTargetId={renameTargetId}
        deleteTargetId={deleteTargetId}
        onRenameClose={() => setRenameTargetId(undefined)}
        onDeleteClose={() => setDeleteTargetId(undefined)}
      />
    </>
  )
}
