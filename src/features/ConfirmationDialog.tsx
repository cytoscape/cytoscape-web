import Button from '@mui/material/Button'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'

import { CyDialog } from '@/components/CyDialog'

interface ConfirmationDialogProps {
  open: boolean
  setOpen: (open: boolean) => void
  title: string
  message: string
  buttonTitle?: string
  onConfirm: () => void
  onCancel?: () => void
  isAlert?: boolean
  confirmDisabled?: boolean
  /** Extra content under the message, e.g. an option the confirm applies. */
  children?: React.ReactNode
}
export const ConfirmationDialog = (
  props: ConfirmationDialogProps,
): JSX.Element => {
  const {
    open,
    setOpen,
    message,
    title,
    buttonTitle,
    onConfirm,
    onCancel,
    isAlert,
    confirmDisabled,
    children,
  } = props

  // The Cancel button is the only way out: nothing dismisses on backdrop click
  // or Escape (docs/specifications/DIALOG_DISMISS_POLICY.md).
  const cancel = (): void => {
    setOpen(false)
    if (onCancel) {
      onCancel()
    }
  }

  const handleCancel = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation()
    cancel()
  }
  const handleConfirm = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation()
    setOpen(false)
    onConfirm()
  }

  return (
    <CyDialog
      data-testid="confirmation-dialog"
      open={open}
      aria-labelledby="confirmation-dialog-title"
      aria-describedby="confirmation-dialog-description"
    >
      <DialogTitle id="confirmation-dialog-title">{title}</DialogTitle>
      <DialogContent>
        <DialogContentText
          id="confirmation-dialog-description"
          // Callers build multi-line messages (one parse error per line);
          // without this the newlines collapse into one run-on paragraph.
          sx={{ whiteSpace: 'pre-line' }}
        >
          {message}
        </DialogContentText>
        {children !== undefined && (
          // The dialog is portaled, but React events still bubble through
          // the component tree: a click on an option here must not reach a
          // clickable row the dialog is rendered in (a WORKSPACE row
          // navigates). The buttons stop propagation for the same reason.
          <div onClick={(e) => e.stopPropagation()}>{children}</div>
        )}
      </DialogContent>
      <DialogActions>
        <Button
          data-testid="confirmation-dialog-cancel"
          variant="outlined"
          onClick={handleCancel}
        >
          Cancel
        </Button>
        <Button
          data-testid="confirmation-dialog-confirm"
          variant="contained"
          color={isAlert ? 'error' : 'primary'}
          onClick={handleConfirm}
          disabled={confirmDisabled ?? false}
          autoFocus
        >
          {buttonTitle === undefined || buttonTitle === '' ? 'OK' : buttonTitle}
        </Button>
      </DialogActions>
    </CyDialog>
  )
}
