import { useCallback, useEffect, useRef } from 'react'

import { listenForNetworkSwitches } from '../../data/hooks/navigation/networkLoadRequests'
import { useUrlNavigation } from '../../data/hooks/navigation/useUrlNavigation'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { logUi } from '../../debug'
import { IdType } from '../../models/IdType'

/**
 * Moves the URL to a network that code without a router asked to load
 * (`requestNetworkLoad`), so the editor loads it.
 *
 * The URL is the only network-load trigger: `WorkspaceEditor` loads the
 * network the route names. The App API's `switchCurrentNetwork` makes a
 * network current but cannot navigate, so after a page reload a network not
 * opened since stayed current with no data — "Loading network data..." for
 * good, and the Style panel's mapping form threw reading its table. This
 * navigates the way a click on the network in the workspace list does: a new
 * history entry, keeping the search parameters.
 *
 * @param urlNetworkId - The route's networkId, as `WorkspaceEditor` reads it
 * @returns whether an app has switched away from a network, to one that was
 *   already loaded, since the URL moved to it. That switch leaves the URL
 *   alone, so a load of the network must ask before making it current. Only
 *   app switches count: Back and Forward rely on the load to change the
 *   current network, and so does the first upload to NDEx, which sets another
 *   one after navigating (`useSaveCyNetworkCopyToNDEx`).
 */
export const useUrlFollowsNetworkLoadRequest = (
  urlNetworkId: IdType | undefined,
): ((networkId: IdType) => boolean) => {
  const { navigateToNetwork } = useUrlNavigation()

  const navigateRef = useRef(navigateToNetwork)
  useEffect(() => {
    navigateRef.current = navigateToNetwork
  })

  /** The loaded network an app switched to last, until the URL moves on */
  const switchedToRef = useRef<IdType | undefined>(undefined)
  /** The network this hook is moving the URL to */
  const requestedRef = useRef<IdType | undefined>(undefined)

  useEffect(() => {
    // The URL arriving at a requested network is not a move away from what an
    // app switched to after the request: both can happen in one tick, before
    // the route catches up.
    if (requestedRef.current !== urlNetworkId) {
      switchedToRef.current = undefined
    }
    requestedRef.current = undefined
  }, [urlNetworkId])

  useEffect(
    () =>
      listenForNetworkSwitches({
        onLoadRequest: (networkId) => {
          const { workspace } = useWorkspaceStore.getState()
          if (
            workspace.currentNetworkId !== networkId ||
            !workspace.networkIds.includes(networkId)
          ) {
            return
          }
          switchedToRef.current = undefined
          requestedRef.current = networkId
          logUi.info(
            `[useUrlFollowsNetworkLoadRequest]: navigating to ${networkId} to load it`,
          )
          navigateRef.current({
            workspaceId: workspace.id,
            networkId,
            searchParams: new URLSearchParams(location.search),
            replace: false,
            // Checked against the real URL only. urlManager's other guards go
            // by the path and time it remembers, which Back does not update,
            // and a dropped call would leave the network unloaded.
            userInitiated: true,
          })
        },
        onLoadedSwitch: (networkId) => {
          switchedToRef.current = networkId
        },
      }),
    [],
  )

  return useCallback((networkId) => {
    const switchedTo = switchedToRef.current
    return (
      switchedTo !== undefined &&
      switchedTo !== networkId &&
      useWorkspaceStore.getState().workspace.currentNetworkId === switchedTo
    )
  }, [])
}
