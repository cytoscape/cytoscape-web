import { IdType } from '../../../models/IdType'

/**
 * Asks the editor to load a workspace network, for code that has no router.
 *
 * The URL is the only network-load trigger: `WorkspaceEditor` loads the
 * network the route names. Core code (the App API) cannot navigate, so making
 * a network current there loads nothing; a network whose data is not in the
 * stores yet then stays "Loading network data..." for good, and every panel
 * that reads its tables finds none. A request lets the editor, which owns the
 * router, move the URL to the network so it loads the same way a click on it
 * does (`useUrlFollowsNetworkLoadRequest`).
 *
 * Framework-agnostic: no React, no router.
 */
type NetworkLoadListener = (networkId: IdType) => void

const listeners = new Set<NetworkLoadListener>()

/**
 * Asks every listener to load `networkId`.
 *
 * @returns false when nothing listens (no editor is mounted), so the request
 *   was not heard
 */
export const requestNetworkLoad = (networkId: IdType): boolean => {
  if (listeners.size === 0) {
    return false
  }
  for (const listener of listeners) {
    listener(networkId)
  }
  return true
}

/**
 * Listens for load requests.
 *
 * @returns the function that stops listening
 */
export const onNetworkLoadRequest = (
  listener: NetworkLoadListener,
): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
