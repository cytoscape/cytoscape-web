import { IdType } from '../../../models/IdType'

interface ResolveShownSubNetworkIdParams {
  // Subnetwork last registered and rendered by SubNetworkPanel
  queryNetworkId: IdType
  // ID of the subnetwork returned by the query for the selected subsystem;
  // undefined while that query has no data
  fetchedNetworkId: IdType | undefined
  hasError: boolean
  // True while the panel shows its loading overlay and status card
  isLoading: boolean
  hasViewModel: boolean
}

/**
 * Decide which subnetwork SubNetworkPanel publishes as shown (#758).
 *
 * `queryNetworkId` keeps naming the previous subnetwork while a newly selected
 * subsystem loads or after its fetch fails. Publishing it then would point the
 * share URL at a subnetwork the user no longer sees, so return an ID only when
 * it matches the data fetched for the selected subsystem and the panel is
 * actually rendering it.
 *
 * @returns the shown subnetwork's ID, or '' when none is shown
 */
export const resolveShownSubNetworkId = ({
  queryNetworkId,
  fetchedNetworkId,
  hasError,
  isLoading,
  hasViewModel,
}: ResolveShownSubNetworkIdParams): IdType => {
  if (
    queryNetworkId === '' ||
    hasError ||
    isLoading ||
    !hasViewModel ||
    fetchedNetworkId !== queryNetworkId
  ) {
    return ''
  }
  return queryNetworkId
}

export type SubNetworkPanelView =
  | 'network'
  | 'processing'
  | 'loading'
  | 'error'
  | 'renderFailed'

interface ResolveSubNetworkPanelViewParams {
  isFetching: boolean
  isProcessing: boolean
  hasError: boolean
  // Processing the fetched data ended without rendering it
  renderFailed: boolean
  // Result of resolveShownSubNetworkId
  shownSubNetworkId: IdType
}

/**
 * Decide what SubNetworkPanel renders.
 *
 * The subnetwork counts as shown only once it is the one fetched for the
 * selected subsystem. Anything else still pending, including a query paused
 * while the browser is offline, is `loading` or `processing`: the panel keeps
 * the previous subnetwork under a dimming overlay with a status card (Q-41).
 */
export const resolveSubNetworkPanelView = ({
  isFetching,
  isProcessing,
  hasError,
  renderFailed,
  shownSubNetworkId,
}: ResolveSubNetworkPanelViewParams): SubNetworkPanelView => {
  if (isProcessing) {
    return 'processing'
  }
  if (isFetching) {
    return 'loading'
  }
  if (hasError) {
    return 'error'
  }
  if (renderFailed) {
    return 'renderFailed'
  }
  if (shownSubNetworkId === '') {
    return 'loading'
  }
  return 'network'
}
