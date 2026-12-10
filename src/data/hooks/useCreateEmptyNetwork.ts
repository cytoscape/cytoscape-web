import { logApp } from '../../debug'
import {
  createEmptyCyNetwork,
  suggestEmptyNetworkName,
} from '../../models/CyNetworkModel'
import { MessageSeverity } from '../../models/MessageModel'
import { Visibility } from '../../models/NetworkSummaryModel'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { onCrossTabSyncReady } from '../sync/crossTabSyncGate'
import { useMessageStore } from './stores/MessageStore'
import {
  getWorkspaceNetworkNames,
  newLocalNetworkId,
  useAddLocalNetwork,
} from './useAddLocalNetwork'

/**
 * Returns a function that creates a local network with no nodes or edges,
 * adds it to the workspace and opens it (#1075): Data → New Network → Empty.
 * The network uses the Minimal style.
 *
 * The toolbar is usable while the app is still starting. Startup replaces the
 * workspace and then navigates to its current network, so a network added
 * before that would be lost: the command waits until startup ends, also when
 * it failed. Afterwards it runs at once.
 */
export const useCreateEmptyNetwork = () => {
  const addLocalNetwork = useAddLocalNetwork()
  const addMessage = useMessageStore((state) => state.addMessage)

  const createEmptyNetwork = (): void => {
    try {
      const networkId = newLocalNetworkId()
      const name = suggestEmptyNetworkName(getWorkspaceNetworkNames())
      const summary = createNetworkSummary({
        networkId,
        name,
        visibility: Visibility.LOCAL,
        // There is nothing to lay out, and an initial layout that ran later
        // would move the nodes the user has placed by hand.
        hasLayout: true,
      })
      addLocalNetwork(networkId, createEmptyCyNetwork(networkId), summary)

      addMessage({
        message: `Created an empty network: "${name}".`,
        duration: 4000,
        severity: MessageSeverity.SUCCESS,
      })
    } catch (e) {
      logApp.error(`[useCreateEmptyNetwork]: Failed to create network`, e)
      addMessage({
        message: `Could not create the network: ${
          e instanceof Error ? e.message : String(e)
        }`,
        duration: 4000,
        severity: MessageSeverity.ERROR,
      })
    }
  }

  return (): void => {
    onCrossTabSyncReady(createEmptyNetwork)
  }
}
