import DeleteForeverIcon from '@mui/icons-material/DeleteForever'
import {
  Box,
  Button,
  CircularProgress,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Radio,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import React, {
  ReactElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'

import { appRootHref } from '@/boot/appRootHref'
import { CyDialog } from '@/components/CyDialog'
import { AppConfigContext } from '../../../AppConfigContext'
import {
  deleteNdexWorkspace,
  fetchMyNdexWorkspaces,
} from '../../../data/external-api/ndex'
import { useCredentialStore } from '../../../data/hooks/stores/CredentialStore'
import { useMessageStore } from '../../../data/hooks/stores/MessageStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { useLoadWorkspace } from '../../../data/hooks/useLoadWorkspace'
import { logUi } from '../../../debug'
import { MessageSeverity } from '../../../models/MessageModel'
import { isBuiltinEdited } from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import { dateFormatter } from '../../../utils/dateFormat'
import { withTimeout } from '../../../utils/withTimeout'
import { ConfirmationDialog } from '../../ConfirmationDialog'

/**
 * How long opening or deleting a workspace waits for a token. Opening goes on
 * without one; deleting fails.
 */
export const TOKEN_TIMEOUT_MS = 5000

export const LoadWorkspaceDialog: React.FC<{
  open: boolean
  handleClose: () => void
}> = ({ open, handleClose }): ReactElement => {
  const [myWorkspaces, setMyWorkspaces] = useState<any[]>([])
  // An empty list means "no workspaces" only once NDEx has answered (#1145)
  const [listStatus, setListStatus] = useState<'loading' | 'loaded' | 'failed'>(
    'loading',
  )
  // The dialog stays mounted, so a request can outlive the opening it was for
  const lastFetchRef = useRef(0)
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(
    null,
  )
  const currentWorkspaceId = useWorkspaceStore((state) => state.workspace.id)
  const setWorkspaceIsRemote = useWorkspaceStore((state) => state.setIsRemote)
  const { ndexBaseUrl } = useContext(AppConfigContext)
  const getToken = useCredentialStore((state) => state.getToken)
  const addMessage = useMessageStore((state) => state.addMessage)
  const loadWorkspace = useLoadWorkspace()

  // Opening a workspace resets the built-in styles (#1072). Worth saying only if
  // one was changed, or if that is not known: the stored styles were not read.
  const resetsBuiltinStyles = useVisualStyleStore(
    (state) =>
      !state.initialized || Object.values(state.styles).some(isBuiltinEdited),
  )

  const [openDialog, setOpenDialog] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [showLoadConfirmDialog, setShowLoadConfirmDialog] = useState(false)
  // From the confirmation until the page reloads, or the opening fails. The
  // database is replaced only after NDEx has answered, so the dialog must stay
  // and offer nothing else meanwhile. The ref stops a second click that comes
  // before the state is drawn.
  const [isOpening, setIsOpening] = useState(false)
  const isOpeningRef = useRef(false)

  const handleDeleteWorkspaceClick = (): void => {
    setOpenDialog(true)
  }

  const handleCloseDialog = (): void => {
    setOpenDialog(false)
  }

  const fetchWorkspaces = useCallback(async (): Promise<void> => {
    const fetchId = ++lastFetchRef.current
    setListStatus('loading')
    try {
      const workspaces = await fetchMyNdexWorkspaces(await getToken())
      if (fetchId !== lastFetchRef.current) return
      setMyWorkspaces(workspaces)
      setListStatus('loaded')
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'Unknown error occurred'
      logUi.error(
        `[${LoadWorkspaceDialog.name}]:[fetchWorkspaces] Error fetching workspaces from NDEx`,
        error,
      )
      if (fetchId !== lastFetchRef.current) return
      setListStatus('failed')
      addMessage({
        message: `Failed to fetch workspaces from NDEx: ${errorMessage}`,
        duration: 4000,
        severity: MessageSeverity.ERROR,
      })
    }
  }, [getToken, addMessage])

  useEffect(() => {
    if (open) {
      fetchWorkspaces()
    }
  }, [open, fetchWorkspaces])

  const handleRowSelect = (workspaceId: string): void => {
    if (isOpening) return
    setSelectedWorkspaceId((prevId) =>
      prevId === workspaceId ? null : workspaceId,
    )
  }

  const handleOpenWorkspace = (): void => {
    const selectedWorkspace = myWorkspaces.find(
      (workspace) => workspace.workspaceId === selectedWorkspaceId,
    )
    if (selectedWorkspace) {
      setShowLoadConfirmDialog(true)
    } else {
      addMessage({
        message: 'Selected workspace not found',
        duration: 4000,
        severity: MessageSeverity.WARNING,
      })
    }
  }

  // A token refresh has no time limit of its own, and the dialogs have no way
  // out while they wait for it
  const getTokenInTime = async (): Promise<string> =>
    await withTimeout(
      getToken(),
      TOKEN_TIMEOUT_MS,
      `No token within ${TOKEN_TIMEOUT_MS} ms`,
    )

  // The workspace is already here. A token is only for the modification times of
  // its private networks, which it can be opened without.
  const getTokenIfAny = async (): Promise<string | undefined> => {
    try {
      return await getTokenInTime()
    } catch (e) {
      logUi.warn('[LoadWorkspaceDialog]: Could not get a token', e)
      return undefined
    }
  }

  const handleConfirmLoadWorkspace = async (): Promise<void> => {
    if (isOpeningRef.current) return
    const selectedWorkspace = myWorkspaces.find(
      (workspace) => workspace.workspaceId === selectedWorkspaceId,
    )
    if (selectedWorkspace) {
      isOpeningRef.current = true
      setIsOpening(true)
      try {
        await loadWorkspace(selectedWorkspace, await getTokenIfAny())
        handleClose()
        // Load the page again, at the app root: the current address names a
        // network of the previous workspace, and startup would add it to this
        // one. `replace`, so that Back does not return to that address.
        window.location.replace(appRootHref())
      } catch (e) {
        const errorMessage =
          e instanceof Error
            ? e.message
            : typeof e === 'string'
              ? e
              : 'Unknown error occurred'
        logUi.error(
          `[${handleConfirmLoadWorkspace.name}]: Failed to open workspace`,
          e,
        )
        addMessage({
          message: `Failed to open workspace: ${errorMessage}`,
          duration: 4000,
          severity: MessageSeverity.ERROR,
        })
        setShowLoadConfirmDialog(false)
        isOpeningRef.current = false
        setIsOpening(false)
      }
    } else {
      addMessage({
        message: 'Selected workspace not found',
        duration: 4000,
        severity: MessageSeverity.WARNING,
      })
      setShowLoadConfirmDialog(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (selectedWorkspaceId !== null) {
      const selectedWorkspace = myWorkspaces.find(
        (workspace) => workspace.workspaceId === selectedWorkspaceId,
      )
      if (selectedWorkspace) {
        setIsDeleting(true)
        try {
          const token = await getTokenInTime()
          await deleteNdexWorkspace(
            selectedWorkspace.workspaceId,
            token,
            ndexBaseUrl,
          )
          if (currentWorkspaceId === selectedWorkspace.workspaceId) {
            // It is now only in this browser: Save Workspace, which reads this
            // from the store, creates a new one. No page reload is needed.
            setWorkspaceIsRemote(false)
          }
          setMyWorkspaces((workspaces) =>
            workspaces.filter(
              (workspace) =>
                workspace.workspaceId !== selectedWorkspace.workspaceId,
            ),
          )
          // Not awaited: the deletion is done. It also replaces a request made
          // before the deletion, whose answer may still have the workspace.
          void fetchWorkspaces()
          setSelectedWorkspaceId(null)
          addMessage({
            message: 'Workspace deleted successfully',
            duration: 3000,
            severity: MessageSeverity.SUCCESS,
          })
        } catch (e) {
          const errorMessage =
            e instanceof Error
              ? e.message
              : typeof e === 'string'
                ? e
                : 'Unknown error occurred'
          logUi.error(
            `[${handleConfirmDelete.name}]: Failed to delete workspace`,
            e,
          )
          addMessage({
            message: `Failed to delete workspace: ${errorMessage}`,
            duration: 4000,
            severity: MessageSeverity.ERROR,
          })
        } finally {
          setIsDeleting(false)
        }
      } else {
        addMessage({
          message: 'Selected workspace not found',
          duration: 4000,
          severity: MessageSeverity.WARNING,
        })
      }
    } else {
      addMessage({
        message: 'No workspace selected',
        duration: 4000,
        severity: MessageSeverity.WARNING,
      })
    }
    setOpenDialog(false)
  }

  const selectedName = myWorkspaces.find(
    (w) => w.workspaceId === selectedWorkspaceId,
  )?.name
  const confirmationMessage =
    `Are you sure you want to load ${
      selectedWorkspaceId ? `the workspace "${selectedName}"` : 'this workspace'
    }? This will replace all existing networks, styles and filters in your workspace` +
    `${resetsBuiltinStyles ? ' and reset your changes to built-in styles' : ''}. ` +
    'Your favorite styles are kept. This action cannot be undone.'

  const renderNoWorkspaces = (): ReactElement => {
    if (listStatus === 'loading') {
      return (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress
            aria-label="Loading workspaces"
            data-testid="load-workspace-list-loading"
          />
        </Box>
      )
    }
    return (
      <Typography
        variant="subtitle1"
        align="center"
        sx={{ mt: 2 }}
        data-testid="load-workspace-list-status"
      >
        {listStatus === 'failed'
          ? 'Your workspaces could not be loaded from NDEx.'
          : 'No workspaces available. Please create a new workspace.'}
      </Typography>
    )
  }

  return (
    <CyDialog
      data-testid="load-workspace-dialog"
      open={open}
      fullWidth
      maxWidth="lg"
    >
      <DialogTitle>My Workspaces</DialogTitle>
      <DialogContent>
        {myWorkspaces.length === 0 ? (
          renderNoWorkspaces()
        ) : (
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Select</TableCell>
                <TableCell>Name</TableCell>
                <TableCell>Number of Networks</TableCell>
                <TableCell>Creation Time</TableCell>
                <TableCell>Modification Time</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {myWorkspaces.map((workspace) => (
                <TableRow
                  key={workspace.workspaceId}
                  onClick={() => handleRowSelect(workspace.workspaceId)}
                  hover
                >
                  <TableCell padding="checkbox">
                    <Radio
                      data-testid={`load-workspace-radio-${workspace.workspaceId}`}
                      checked={selectedWorkspaceId === workspace.workspaceId}
                      disabled={isOpening}
                      onChange={() => handleRowSelect(workspace.workspaceId)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </TableCell>
                  <TableCell>{workspace.name}</TableCell>
                  <TableCell>
                    {workspace.networkIDs ? workspace.networkIDs.length : 0}
                  </TableCell>
                  <TableCell>{dateFormatter(workspace.creationTime)}</TableCell>
                  <TableCell>
                    {dateFormatter(workspace.modificationTime)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
      <DialogActions
        sx={{
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            width: '100%',
          }}
        >
          <Button
            data-testid="load-workspace-delete-button"
            variant="outlined"
            color="error"
            startIcon={<DeleteForeverIcon />}
            onClick={handleDeleteWorkspaceClick}
            disabled={selectedWorkspaceId == null || isOpening}
          >
            Delete Workspace
          </Button>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            {isOpening && (
              <Box
                role="status"
                data-testid="load-workspace-opening-status"
                sx={{ display: 'flex', alignItems: 'center', mr: 2 }}
              >
                <CircularProgress size={20} sx={{ mr: 1 }} />
                <Typography variant="body2">Opening workspace...</Typography>
              </Box>
            )}
            <Button
              data-testid="load-workspace-cancel-button"
              variant="outlined"
              color="primary"
              onClick={handleClose}
              disabled={isOpening}
              sx={{ mr: 2 }}
            >
              Cancel
            </Button>
            <Button
              data-testid="load-workspace-open-button"
              variant="contained"
              onClick={handleOpenWorkspace}
              disabled={selectedWorkspaceId == null || isOpening}
            >
              Open Workspace
            </Button>
          </Box>
          <CyDialog open={openDialog}>
            <DialogTitle>Delete Workspace</DialogTitle>
            <DialogContent>
              <DialogContentText>
                Are you sure you want to delete this workspace? This action
                cannot be undone.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button
                variant="outlined"
                onClick={handleCloseDialog}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                data-testid="load-workspace-delete-confirm-button"
                variant="contained"
                color="error"
                startIcon={<DeleteForeverIcon />}
                onClick={handleConfirmDelete}
                disabled={isDeleting}
              >
                Delete
              </Button>
            </DialogActions>
          </CyDialog>
        </Box>
      </DialogActions>
      <ConfirmationDialog
        title="Load Workspace"
        message={confirmationMessage}
        onConfirm={handleConfirmLoadWorkspace}
        onCancel={() => setShowLoadConfirmDialog(false)}
        open={showLoadConfirmDialog}
        setOpen={setShowLoadConfirmDialog}
        buttonTitle="Load (cannot be undone)"
        isAlert={true}
      />
    </CyDialog>
  )
}

export default LoadWorkspaceDialog
