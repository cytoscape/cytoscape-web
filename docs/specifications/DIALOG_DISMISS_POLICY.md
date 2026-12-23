# Dialog Dismissal Policy

> How modal surfaces close, and the one thing every modal must therefore provide.
> Origin: [#628](https://github.com/cytoscape/cytoscape-web/issues/628).

## Policy Statement

**A modal closes through one of its own buttons and nothing else.** Backdrop click and
<kbd>Esc</kbd> are inert on every modal in the app — with two documented exceptions: dialogs
rendered for third-party apps (see "Every app modal, structurally" below) also close on
<kbd>Esc</kbd>, and the Styles dialog closes on both (see "Dialogs that opt in" below).

**Every modal MUST offer a visible control that closes it**, reachable by keyboard. This is not a
style preference — it is the only exit, and a dialog without one traps the user.

Usually that control is labelled Cancel or Close. The label is not the requirement; leaving without
committing is. `WelcomeDialog`'s "Explore on my own" and `EmailVerification`'s "Log Out" both
qualify, and both read better than a generic Cancel would. A Submit or Confirm button does **not**
qualify — it commits rather than leaves.

Two mechanisms enforce this, one per surface type:

| Surface                | Mechanism                                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `<Dialog>`             | Render through `CyDialog` (`src/components/CyDialog.tsx`). Direct `Dialog` imports from `@mui/material` are blocked by lint. |
| Modal form `<Popover>` | `disableEscapeKeyDown={true}` + `hideBackdrop={true}` on the popover.                                                        |

## Usage

```tsx
import { CyDialog } from '@/components/CyDialog'

return (
  <CyDialog data-testid="my-dialog" open={open} maxWidth="sm" fullWidth>
    <DialogTitle>…</DialogTitle>
    <DialogContent>…</DialogContent>
    <DialogActions>
      <Button onClick={handleCancel}>Cancel</Button>
      <Button onClick={handleConfirm} variant="contained">
        Save
      </Button>
    </DialogActions>
  </CyDialog>
)
```

`CyDialog` removes `onClose` from the prop type, so passing one is a type error. The handler
belongs on a button. Every other `DialogProps` forwards untouched.

A read-only dialog with no action of its own (About, License, Citations) can use the shared
corner "X" instead of a Cancel/Close row, `DialogCloseButton` (`src/components/DialogCloseButton.tsx`).
Render it as a direct child of `CyDialog` and pad the title clear of it. Its label is always
exactly "Close":

```tsx
<CyDialog data-testid="my-dialog" open={open}>
  <DialogTitle sx={{ pr: 6 }}>…</DialogTitle>
  <DialogCloseButton data-testid="my-dialog-close-button" onClose={onClose} />
  <DialogContent>…</DialogContent>
</CyDialog>
```

## Dialogs that opt in

`onDismiss` on `CyDialog` makes a dialog close on backdrop click and <kbd>Esc</kbd> too. It is for
a dialog with nothing to lose: no form, no pending change. It still needs its visible Close button.

| Dialog                                         | Why it may                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `Vizmapper/StyleManager/StylePickerDialog.tsx` | A style browser: each action applies at once, so leaving discards nothing (#1094) |

`dialogPolicy.test.ts` holds the same list, so opting in another dialog fails the tests until it is
added there and here.

## Which surfaces this covers

**All 40 `<Dialog>` sites**, through `CyDialog`.

**Every app modal, structurally.** Third-party apps open dialogs through the
`modal-launcher` resource slot (#690) or the per-app Dialog API (`apis.dialog.open`): both
render the app's content inside the one host-owned `CyDialog` shell
(`AppManager/AppDialogShell.tsx`, mounted by `ModalLauncherHost.tsx` and `AppDialogHost.tsx`),
so the backdrop is inert without the app doing anything — and cannot be re-enabled by the
app. The shell also always renders a Close "X" in the top-right corner wired to the same
close path as the injected `requestClose` / `close`, so the "visible exit" requirement holds
even when an app modal renders no button of its own (or crashes into its error fallback).
Apps should still wire their own Cancel/Close buttons to that callback; the host X is the
structural guarantee, not a substitute.

**The exception: app dialogs close on <kbd>Esc</kbd>.** The shell listens for the key on the
dialog root itself (`CyDialog` keeps MUI's own Escape handling off) and runs that same close
path. App content never controls this — it cannot be turned off from inside the dialog. Because
of this, app dialogs are not rows in `test/playwright/dialog-dismiss.spec.ts`; their dismissal
(backdrop inert, Escape and "X" close) is asserted in `remote-app-load.spec.ts`. The Apps dropdown itself takes no app
components at all any more — `'apps-menu'` entries are plain data the host renders — so a
menu item cannot smuggle a dialog of its own into the shared menu.

**The four modal form popovers.** These are anchored but behave as modal editors, so they follow
the same rule through their own props:

| Popover                                       | Editing                     |
| --------------------------------------------- | --------------------------- |
| `Vizmapper/Forms/VisualPropertyValueForm.tsx` | a visual property's value   |
| `Vizmapper/Forms/MappingForm/index.tsx`       | a visual property's mapping |
| `Vizmapper/Forms/BypassForm.tsx`              | per-element bypasses        |
| `SummaryPanel/NetworkPropertyEditor.tsx`      | the network summary         |

`MappingForm` and `BypassForm` joined this list in the #628 sweep; before it they closed on
click-away and had no button of their own, which is exactly the inconsistency the policy exists to
remove. Both now carry a Close button.

The network search bar's "More Options" popup — #688,
`NetworkSearch/NetworkSearchOptionsPopover.tsx` — is deliberately in the **out-of-scope** class
instead: it behaves like the bar's other anchored surfaces and dismisses on click-away or Escape,
while still carrying a host-rendered Close button as an explicit exit.

**Out of scope: anchored, non-modal `<Menu>` / `<Popover>` surfaces** — context menus, palette
pickers, nested toolbar menus. Click-away dismissal is correct for a menu; see
`PopupPanel_docs/PopupPanel.md` and `EditMenu_docs/EditMenu.md`.

## Why a wrapper is required

MUI decides both dismiss paths from a single switch: pass `onClose` and backdrop click _and_
<kbd>Esc</kbd> close the dialog; omit it and neither does. Nothing filters the `reason` argument
MUI supplies, so the behaviour was previously whatever each author happened to pass.

Two guards that look like they work and do not — do not reintroduce them:

- `onKeyDown={(e) => e.stopPropagation()}` on a `<Dialog>` does **not** block <kbd>Esc</kbd>.
  `@mui/material/Modal/useModal.js` runs the user handler first, then its own escape logic
  regardless; its source comment states it "doesn't take `event.defaultPrevented` into account."
- `onClick={(e) => e.stopPropagation()}` on a `<Dialog>` does **not** block a backdrop click.
  `@mui/material/Dialog/Dialog.js` calls the user `onClick`, then fires
  `onClose(event, 'backdropClick')` regardless.

Worse, the `preventDefault()` some of those handlers paired with the `stopPropagation()` _did_
have an effect — a bubble-phase `preventDefault` on keydown suppresses text insertion, which is
why `LoadFromNdexDialog`'s search field carries a `stopPropagation()` of its own to escape it.

`disableEscapeKeyDown={false}` is also the default and does nothing. `CyDialog` sets the real one.

## What the rule costs

Stated plainly so it is a decision on record rather than an oversight:

- **Keyboard users lose the standard modal escape hatch.** <kbd>Esc</kbd> closing a dialog is a
  widely-held expectation and a WCAG-friendly default. Every dialog must therefore keep its Cancel
  or Close button reachable by keyboard.
- **Read-only dialogs pay the same tax as forms.** About, License and Citations could safely close
  on a stray click; under this policy they do not.

The gain is that dismissal is never ambiguous and never destructive: no click discards a
half-filled form, and no dialog closes into a state the user did not choose.

## Tests

- `src/components/CyDialog.spec.tsx` — asserts backdrop click and <kbd>Esc</kbd> leave the dialog
  open, that both call `onDismiss` when it is given, and that the dialog's own buttons still fire.
- `src/components/DialogCloseButton.spec.tsx` — the shared "X" is named exactly "Close" and fires
  `onClose`.
- `src/components/dialogPolicy.test.ts` — asserts **every** `CyDialog` in `src/` holds a control
  whose label, `aria-label` or `data-testid` reads as a way out (or a `<DialogCloseButton>`, which
  it recognises by name), and that the form popovers listed above
  keep both guard props. A Submit-only dialog fails. This is the check that keeps a dialog from
  shipping with no exit; it caught the service-app run dialog.
- `test/playwright/dialog-dismiss.spec.ts` — per dialog: <kbd>Esc</kbd> and a backdrop click leave
  it open, its button closes it. Add a row when adding a dialog.
- `.oxlintrc.json` — `no-restricted-imports` keeps new call sites off `@mui/material`'s `Dialog`.
