import HighlightAltIcon from '@mui/icons-material/HighlightAlt'
import { ReactElement } from 'react'

import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { useCreateNetworkFromSelection } from '../../../data/hooks/useCreateNetworkFromSelection'
import { SubnetworkEdgeMode } from '../../../models/CyNetworkModel/impl/subnetwork'
import { IdType } from '../../../models/IdType'
import { BaseMenuItemProps } from '../BaseMenuItemProps'
import { DropdownMenuItem } from '../DropdownMenu'

const LABELS: Record<SubnetworkEdgeMode, string> = {
  [SubnetworkEdgeMode.AllEdges]: 'From Selected Nodes, All Edges',
  [SubnetworkEdgeMode.SelectedEdges]: 'From Selected Nodes, Selected Edges',
}

const TEST_IDS: Record<SubnetworkEdgeMode, string> = {
  [SubnetworkEdgeMode.AllEdges]: 'new-network-selected-nodes-all-edges',
  [SubnetworkEdgeMode.SelectedEdges]:
    'new-network-selected-nodes-selected-edges',
}

interface NewNetworkFromSelectionMenuItemProps extends BaseMenuItemProps {
  readonly mode: SubnetworkEdgeMode
}

/**
 * Data → New Network → From Selected Nodes, All Edges / Selected Edges
 * (#1056): creates a local network from the selection in the current
 * network's view, as Cytoscape Desktop's File → New Network items do.
 */
export const NewNetworkFromSelectionMenuItem = ({
  mode,
  onClick,
}: NewNetworkFromSelectionMenuItemProps): ReactElement => {
  const createNetworkFromSelection = useCreateNetworkFromSelection()

  const currentNetworkId: IdType = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  // A hierarchy's subsystem view keeps its own selection; these items act on
  // the current network's view only, as Delete Selected Nodes does.
  const activeNetworkView: IdType = useUiStateStore(
    (state) => state.ui.activeNetworkView,
  )
  const selectedNodeCount = useViewModelStore(
    (state) => state.getViewModel(currentNetworkId)?.selectedNodes.length ?? 0,
  )
  const selectedEdgeCount = useViewModelStore(
    (state) => state.getViewModel(currentNetworkId)?.selectedEdges.length ?? 0,
  )

  const hasSelection =
    mode === SubnetworkEdgeMode.SelectedEdges
      ? selectedNodeCount > 0 || selectedEdgeCount > 0
      : selectedNodeCount > 0
  const inSubnetworkView =
    activeNetworkView !== undefined &&
    activeNetworkView !== '' &&
    activeNetworkView !== currentNetworkId

  let tooltip = ''
  if (currentNetworkId === '') {
    tooltip = 'Load a network first'
  } else if (inSubnetworkView) {
    tooltip = 'Select nodes in the main network view'
  } else if (!hasSelection) {
    tooltip =
      mode === SubnetworkEdgeMode.SelectedEdges
        ? 'Select nodes or edges first'
        : 'Select nodes first'
  }
  const disabled = tooltip !== ''

  const handleClick = (): void => {
    onClick()
    if (!disabled) {
      createNetworkFromSelection(currentNetworkId, mode)
    }
  }

  return (
    <DropdownMenuItem
      label={LABELS[mode]}
      icon={<HighlightAltIcon />}
      tooltip={tooltip}
      disabled={disabled}
      dataTestId={TEST_IDS[mode]}
      onClick={handleClick}
    />
  )
}
