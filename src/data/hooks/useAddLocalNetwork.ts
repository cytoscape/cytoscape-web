import { v4 as uuidv4 } from 'uuid'

import { CyNetwork } from '../../models/CyNetworkModel'
import { IdType } from '../../models/IdType'
import { NetworkSummary } from '../../models/NetworkSummaryModel'
import { putNetworkSummaryToDb } from '../db'
import { useUrlNavigation } from './navigation/useUrlNavigation'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useRegisterNetwork } from './useRegisterNetwork'

/** Generates the id of a new local network. */
export const newLocalNetworkId = (): IdType => uuidv4()

/** The names of the networks in the workspace. */
export const getWorkspaceNetworkNames = (): string[] => {
  const summaries = useNetworkSummaryStore.getState().summaries
  return useWorkspaceStore
    .getState()
    .workspace.networkIds.map((id) => summaries[id]?.name)
    .filter((name): name is string => name !== undefined)
}

/**
 * Returns a function that adds `cyNetwork` to the workspace as a new local
 * network, makes it current and navigates to it. A copy passes the id of its
 * source as `shareStyleOf`, to share its style (see `useRegisterNetwork`).
 *
 * Shared by every item of Data → New Network (#1056, #1075).
 */
export const useAddLocalNetwork = () => {
  const registerNetwork = useRegisterNetwork()
  const { navigateToNetwork } = useUrlNavigation()
  const addNetworkToWorkspace = useWorkspaceStore(
    (state) => state.addNetworkIds,
  )
  const setCurrentNetworkId = useWorkspaceStore(
    (state) => state.setCurrentNetworkId,
  )

  return (
    networkId: IdType,
    cyNetwork: CyNetwork,
    summary: NetworkSummary,
    shareStyleOf?: IdType,
  ): void => {
    addNetworkToWorkspace(networkId)
    registerNetwork(networkId, cyNetwork, summary, shareStyleOf)
    void putNetworkSummaryToDb(summary)
    setCurrentNetworkId(networkId)
    navigateToNetwork({
      workspaceId: useWorkspaceStore.getState().workspace.id,
      networkId,
      searchParams: new URLSearchParams(location.search),
      replace: false,
      // Every caller answers a menu click, and the network is already current:
      // a throttled navigation would leave the URL on another one
      userInitiated: true,
    })
  }
}
