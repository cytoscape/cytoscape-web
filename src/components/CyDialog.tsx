import Dialog, { DialogProps } from '@mui/material/Dialog'

/**
 * `Dialog` that closes through one of its own buttons.
 *
 * Backdrop click and Escape are both inert unless the dialog opts in with
 * `onDismiss`. See `docs/specifications/DIALOG_DISMISS_POLICY.md` for the rule
 * and its one hard requirement: **every dialog must offer a visible control
 * that closes it**. A Submit button does not count — it commits rather than
 * leaves.
 *
 * MUI decides both dismiss paths from one switch — pass `onClose` and backdrop
 * click *and* Escape close the dialog; omit it and neither does. `onClose` is
 * therefore removed from the prop type: passing one is a type error, and the
 * handler belongs on a button instead. `disableEscapeKeyDown` is removed for
 * the same reason.
 *
 * Note that `stopPropagation()` on a `<Dialog>`'s own `onClick`/`onKeyDown`
 * does not block either path — MUI runs the user handler first and dismisses
 * anyway (`Dialog.js` `handleBackdropClick`, `Modal/useModal.js`
 * `createHandleKeyDown`). This wrapper is the only thing that does.
 */
export type CyDialogProps = Omit<
  DialogProps,
  'onClose' | 'disableEscapeKeyDown'
> & {
  /**
   * Also close on backdrop click and Escape. Only for a dialog with nothing to
   * lose (no form, no pending change), and listed as an exception in the
   * policy. Named apart from MUI's `onClose` so that opting in is deliberate.
   */
  onDismiss?: () => void
}

export const CyDialog = (props: CyDialogProps): JSX.Element => {
  const { children, onDismiss, ...dialogProps } = props

  return (
    <Dialog
      {...dialogProps}
      // After the spread on purpose, so the policy holds even if a call site
      // spreads a props object past the type check.
      onClose={onDismiss === undefined ? undefined : () => onDismiss()}
      disableEscapeKeyDown={onDismiss === undefined}
    >
      {children}
    </Dialog>
  )
}
