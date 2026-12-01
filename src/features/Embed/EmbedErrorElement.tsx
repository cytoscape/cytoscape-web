import { ReactElement, useContext } from 'react'
import { useParams, useRouteError } from 'react-router-dom'

import { AppConfigContext } from '../../AppConfigContext'
import { ACCESS_KEY_QUERY_KEY } from '../../data/external-api/ndex/accessKeys'
import { logUi } from '../../debug'
import { buildShareUrl } from '../FloatingToolBar/shareUrl'
import { EmbedMessage } from './EmbedMessage'

/**
 * Query parameters carried over from an embed URL to the full editor on error.
 * Kept as literals here rather than importing `embedParams.ts` so the eagerly
 * loaded error boundary never pulls editor stores into the router chunk.
 */
const LINK_OUT_PARAMS = [
  'selectednodes',
  'selectededges',
  'selectedSubnetworkNodes',
  'activeNetworkViewTab',
  ACCESS_KEY_QUERY_KEY,
] as const

/**
 * Error element of the embed route. The editor's error page navigates to
 * `/error` and offers to reset the workspace; inside a frame the error stays
 * in place, with a link to open the network in the editor instead.
 *
 * Imported eagerly by the router, so it stays light: no stores, no viewer.
 */
export const EmbedErrorElement = (): ReactElement => {
  const error = useRouteError()
  const { networkId } = useParams()
  const { urlBaseName } = useContext(AppConfigContext)
  logUi.error('[Embed]: the embed failed', error)

  const currentParams = new URLSearchParams(window.location.search)
  const forwarded = new URLSearchParams()
  for (const key of LINK_OUT_PARAMS) {
    const value = currentParams.get(key)
    if (value !== null && value !== '') {
      forwarded.set(key, value)
    }
  }
  const query = forwarded.toString()

  return (
    <EmbedMessage
      title="Something went wrong"
      detail="The network could not be shown here."
      linkOutUrl={
        networkId === undefined
          ? undefined
          : buildShareUrl(window.location.origin, urlBaseName, networkId, query)
      }
    />
  )
}
