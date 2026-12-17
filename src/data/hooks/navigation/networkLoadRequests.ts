import { IdType } from '../../../models/IdType'

/**
 * Tells the editor which network an app switched to, for code that has no
 * router.
 *
 * The URL is the only network-load trigger: `WorkspaceEditor` loads the
 * network the route names, then makes it current. Core code (the App API)
 * cannot navigate, so on its own:
 *
 * - switching to a network whose data is not in the stores loads nothing. It
 *   stays "Loading network data..." for good, and panels that read its tables
 *   find none. `requestNetworkLoad` has the editor move the URL to it.
 * - switching to a loaded network leaves the URL alone, so a load still
 *   running for the network the URL names would make that one current again.
 *   `noteLoadedNetworkSwitch` tells the editor the app has moved on.
 *
 * `useUrlFollowsNetworkLoadRequest` is the editor's side. Framework-agnostic:
 * no React, no router.
 */
export interface NetworkSwitchListener {
  /** The app switched to a network that has to be loaded */
  onLoadRequest: (networkId: IdType) => void
  /** The app switched to a network that is already loaded */
  onLoadedSwitch: (networkId: IdType) => void
}

const listeners = new Set<NetworkSwitchListener>()

/**
 * Asks the editor to load `networkId`, which the caller has made current.
 *
 * @returns false when nothing listens (no editor is mounted), so the request
 *   was not heard
 */
export const requestNetworkLoad = (networkId: IdType): boolean => {
  if (listeners.size === 0) {
    return false
  }
  for (const listener of listeners) {
    listener.onLoadRequest(networkId)
  }
  return true
}

/** Says the caller made `networkId`, which is already loaded, current. */
export const noteLoadedNetworkSwitch = (networkId: IdType): void => {
  for (const listener of listeners) {
    listener.onLoadedSwitch(networkId)
  }
}

/**
 * Listens for both.
 *
 * @returns the function that stops listening
 */
export const listenForNetworkSwitches = (
  listener: NetworkSwitchListener,
): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
