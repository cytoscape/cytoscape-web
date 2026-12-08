import { logApp } from '../../debug'
import {
  extractSubnetwork,
  getSubnetworkElements,
  SubnetworkEdgeMode,
  suggestSubnetworkName,
} from '../../models/CyNetworkModel/impl/subnetwork'
import { IdType } from '../../models/IdType'
import { MessageSeverity } from '../../models/MessageModel'
import { buildClonedNetworkSummary } from './cloneNetworkUtil'
import { useMessageStore } from './stores/MessageStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import {
  getNetworkSnapshot,
  newLocalNetworkId,
  useAddLocalNetworkCopy,
} from './useAddLocalNetworkCopy'

const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * Returns a function that creates a new local network from the selection in
 * a network's primary view, adds it to the workspace and opens it (#1056):
 * Data → New Network → From Selected Nodes, All Edges / Selected Edges.
 * Which edges come along is set by `mode` (see `getSubnetworkElements`).
 */
export const useCreateNetworkFromSelection = () => {
  const addLocalNetworkCopy = useAddLocalNetworkCopy()
  const addMessage = useMessageStore((state) => state.addMessage)

  return (networkId: IdType, mode: SubnetworkEdgeMode): IdType | undefined => {
    const snapshot = getNetworkSnapshot(networkId)
    if (snapshot === undefined) {
      addMessage({
        message: 'Could not create the network: it is not fully loaded yet.',
        duration: 4000,
        severity: MessageSeverity.WARNING,
      })
      return undefined
    }

    const { cyNetwork, summary } = snapshot
    const [view] = cyNetwork.networkViews
    const elements = getSubnetworkElements(
      cyNetwork.network,
      view.selectedNodes,
      view.selectedEdges,
      mode,
    )
    if (elements.nodeIds.length === 0) {
      addMessage({
        message:
          mode === SubnetworkEdgeMode.SelectedEdges
            ? 'Select nodes or edges first.'
            : 'Select nodes first.',
        duration: 4000,
        severity: MessageSeverity.WARNING,
      })
      return undefined
    }

    try {
      const newNetworkId = newLocalNetworkId()
      const subnetwork = extractSubnetwork(cyNetwork, newNetworkId, elements)

      const summaries = useNetworkSummaryStore.getState().summaries
      const existingNames = useWorkspaceStore
        .getState()
        .workspace.networkIds.map((id) => summaries[id]?.name)
        .filter((name): name is string => name !== undefined)
      const name = suggestSubnetworkName(summary.name, existingNames)

      const newSummary = buildClonedNetworkSummary(summary, newNetworkId, {
        name,
        nodeCount: elements.nodeIds.length,
        edgeCount: elements.edgeIds.length,
        // The copy keeps the positions shown in the source. A source too
        // large for the initial layout keeps hasLayout false, and without
        // this a smaller copy would get the initial layout on registration,
        // replacing those positions.
        hasLayout: true,
      })
      addLocalNetworkCopy(newNetworkId, subnetwork, summary, newSummary)

      addMessage({
        message: `Created "${name}" with ${plural(
          elements.nodeIds.length,
          'node',
        )} and ${plural(elements.edgeIds.length, 'edge')}.`,
        duration: 4000,
        severity: MessageSeverity.SUCCESS,
      })
      return newNetworkId
    } catch (e) {
      logApp.error(
        `[useCreateNetworkFromSelection]: Failed to create network`,
        e,
      )
      addMessage({
        message: `Could not create the network: ${
          e instanceof Error ? e.message : String(e)
        }`,
        duration: 4000,
        severity: MessageSeverity.ERROR,
      })
      return undefined
    }
  }
}
