import { useEffect, useRef } from 'react'

import { onNetworkLoadRequest } from '../../data/hooks/navigation/networkLoadRequests'
import { useUrlNavigation } from '../../data/hooks/navigation/useUrlNavigation'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { logUi } from '../../debug'
import { IdType } from '../../models/IdType'

/** Just past urlManager's 300 ms throttle window */
const RETRY_DELAY_MS = 350
const MAX_ATTEMPTS = 3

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
 * Only while the requested network is still the current one: a request is
 * dropped once something else became current, so it cannot pull the URL back
 * to a network the user or another call has already left.
 *
 * @param urlNetworkId - The route's networkId, as `WorkspaceEditor` reads it
 */
export const useUrlFollowsNetworkLoadRequest = (
  urlNetworkId: IdType | undefined,
): void => {
  const { navigateToNetwork } = useUrlNavigation()

  // Read by the listener below. Refs, not effect dependencies: re-subscribing
  // whenever they change would drop a pending retry.
  const urlNetworkIdRef = useRef<IdType | undefined>(urlNetworkId)
  const navigateRef = useRef(navigateToNetwork)
  useEffect(() => {
    urlNetworkIdRef.current = urlNetworkId
    navigateRef.current = navigateToNetwork
  })

  useEffect(() => {
    let attempts = 0
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    const follow = (networkId: IdType): void => {
      retryTimer = undefined
      if (urlNetworkIdRef.current === networkId) {
        return
      }
      const { workspace } = useWorkspaceStore.getState()
      if (
        workspace.currentNetworkId !== networkId ||
        !workspace.networkIds.includes(networkId) ||
        attempts >= MAX_ATTEMPTS
      ) {
        return
      }
      attempts += 1
      logUi.info(
        `[useUrlFollowsNetworkLoadRequest]: navigating to ${networkId} to load it`,
      )
      navigateRef.current({
        workspaceId: workspace.id,
        networkId,
        searchParams: new URLSearchParams(location.search),
        replace: false,
      })
      // urlManager silently drops a navigation within 300 ms of the previous
      // one. Look again once that window has passed; `follow` stops once the
      // URL names the network or it is no longer current.
      retryTimer = setTimeout(() => follow(networkId), RETRY_DELAY_MS)
    }

    const unsubscribe = onNetworkLoadRequest((networkId) => {
      attempts = 0
      clearTimeout(retryTimer)
      follow(networkId)
    })

    return () => {
      unsubscribe()
      clearTimeout(retryTimer)
    }
  }, [])
}
