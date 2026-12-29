import DeleteSweepIcon from '@mui/icons-material/DeleteSweep'
import { ReactElement, useSyncExternalStore } from 'react'

import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import {
  isCrossTabSyncReady,
  onCrossTabSyncReady,
} from '../../../data/sync/crossTabSyncGate'
import { BaseMenuItemProps } from '../BaseMenuItemProps'
import { DropdownMenuItem } from '../DropdownMenu'

/**
 * Data › Clear Workspace. Enabled without networks too: styles and filters can
 * be left. Disabled only until startup has ended: it replaces the workspace,
 * and then navigates to the network it read, which would be gone.
 */
export const ClearWorkspaceMenuItem = (
  props: BaseMenuItemProps,
): ReactElement => {
  const isLoaded = useWorkspaceStore((state) => state.workspace.id !== '')
  const isStartupDone = useSyncExternalStore(
    onCrossTabSyncReady,
    isCrossTabSyncReady,
  )

  return (
    <DropdownMenuItem
      label="Clear Workspace"
      icon={<DeleteSweepIcon />}
      disabled={!isLoaded || !isStartupDone}
      dataTestId="clear-workspace-menu-item"
      onClick={props.onClick}
    />
  )
}
