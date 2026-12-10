import { Checkbox, FormControlLabel } from '@mui/material'
import { useEffect, useMemo, useState } from 'react'

import { getStylesOnlyUsedBy } from '@/data/hooks/stores/SharedStyleStore'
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
 * the styles only they used are unused by then. `deleteUnusedStyles` checks
 * that again and never deletes a built-in.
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
  const deleteUnusedStyles = useVisualStyleStore(
    (state) => state.deleteUnusedStyles,
  )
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
    if (checked && count > 0) {
      deleteUnusedStyles(candidates)
    }
  }

  return { control, apply }
}
