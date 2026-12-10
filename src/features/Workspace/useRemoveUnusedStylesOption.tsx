import { Checkbox, FormControlLabel } from '@mui/material'
import { useEffect, useMemo, useState } from 'react'

import { deleteSharedStyle } from '@/data/hooks/stores/deleteSharedStyle'
import {
  getStylesOnlyUsedBy,
  getStyleUsage,
} from '@/data/hooks/stores/SharedStyleStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'

/**
 * The "Also remove styles no other network uses" option of a network-removal
 * confirmation (#1060, plan §6.3).
 *
 * `control` is the checkbox, or null when removing these networks would leave
 * no style unused. It is unchecked each time the dialog opens. Call `apply`
 * right after removing the networks: removal unbinds them synchronously, so
 * no workspace network uses those styles by then. That is checked again
 * before each deletion, since a listener told of the one before can assign a
 * style. Each is deleted through `deleteSharedStyle` (review on #1066): it
 * clears the undo history of every network whose history assigns the style,
 * and moves any binding left on it to Minimal. Those are the removed hierarchy's
 * subnetworks, whose bindings are cleaned up asynchronously.
 * `deleteSharedStyle` never deletes a built-in.
 *
 * Styles that no network used before are left alone, and the App API's
 * `deleteNetwork` keeps every style.
 */
export const useRemoveUnusedStylesOption = (
  networkIds: readonly IdType[],
  open: boolean,
): { control: React.ReactNode; apply: () => void } => {
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    if (open) {
      setChecked(false)
    }
  }, [open])

  const bindings = useVisualStyleStore((state) => state.bindings)
  const styles = useVisualStyleStore((state) => state.styles)
  const workspaceNetworkIds = useWorkspaceStore(
    (state) => state.workspace.networkIds,
  )

  const candidates = useMemo(
    () =>
      open
        ? getStylesOnlyUsedBy(
            { bindings, styles },
            networkIds,
            workspaceNetworkIds,
          )
        : [],
    [open, bindings, styles, networkIds, workspaceNetworkIds],
  )

  const count = candidates.length
  const control =
    count === 0 ? null : (
      <FormControlLabel
        sx={{ mt: 1 }}
        control={
          <Checkbox
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            inputProps={
              {
                'data-testid': 'remove-unused-styles-checkbox',
              } as React.InputHTMLAttributes<HTMLInputElement>
            }
          />
        }
        label={`Also remove ${count === 1 ? 'the style' : `${count} styles`} no other network uses`}
      />
    )

  const apply = (): void => {
    if (!checked || count === 0) {
      return
    }
    for (const styleId of candidates) {
      // Read fresh for each style: the removal just ran, and a listener told
      // of the last deletion may have assigned this one (review on #1069)
      const usage = getStyleUsage(
        useVisualStyleStore.getState(),
        useWorkspaceStore.getState().workspace.networkIds,
      )
      if (!Object.prototype.hasOwnProperty.call(usage, styleId)) {
        deleteSharedStyle(styleId)
      }
    }
  }

  return { control, apply }
}
