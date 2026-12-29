import DeleteSweepIcon from '@mui/icons-material/DeleteSweep'
import { ReactElement } from 'react'

import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { BaseMenuItemProps } from '../BaseMenuItemProps'
import { DropdownMenuItem } from '../DropdownMenu'

/**
 * Data › Clear Workspace. Enabled without networks too: styles and filters can
 * be left. Disabled only until startup has loaded the workspace, which would
 * otherwise replace the cleared one.
 */
export const ClearWorkspaceMenuItem = (
  props: BaseMenuItemProps,
): ReactElement => {
  const isLoaded = useWorkspaceStore((state) => state.workspace.id !== '')

  return (
    <DropdownMenuItem
      label="Clear Workspace"
      icon={<DeleteSweepIcon />}
      disabled={!isLoaded}
      onClick={props.onClick}
    />
  )
}
