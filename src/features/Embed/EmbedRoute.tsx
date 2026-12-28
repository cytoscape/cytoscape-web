import { ReactElement, useContext, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'

import { AppConfigContext } from '../../AppConfigContext'
import { DEEP_LINK_TIMEOUT_MS } from '../../boot/steps/resolveDeepLink'
import { withTimeout } from '../../utils/withTimeout'
import {
  EmbedStatus,
  runEmbedBoot,
  statusOf,
} from '../../boot/steps/runEmbedBoot'
import { useUiStateStore } from '../../data/hooks/stores/UiStateStore'
import { logUi } from '../../debug'
import { IdType } from '../../models/IdType'
import { ReadOnlyContext } from '../../ReadOnlyContext'
import { buildShareUrl } from '../FloatingToolBar/shareUrl'
import { isHCX } from '../HierarchyViewer/utils/hierarchyUtil'
import { useLoadNetworkIntoStores } from '../Workspace/useLoadNetworkIntoStores'
import { applyEmbedSelection } from './applyEmbedSelection'
import { EmbedHelp } from './EmbedHelp'
import { EmbedMessage } from './EmbedMessage'
import { readEmbedParams } from './embedParams'
import { EmbedViewer } from './EmbedViewer'

const NETWORK_TYPE_ERROR_PATTERNS = [
  /^failed to fetch\b/i,
  /^fetch failed\b/i,
  /^networkerror\b/i,
  /^load failed\b/i,
  /\bnetwork request failed\b/i,
]

const isNetworkError = (error: unknown): boolean => {
  if (statusOf(error) !== undefined) {
    return true
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { errorCode?: unknown }).errorCode === 'NETWORK_ERROR'
  ) {
    return true
  }
  if (error instanceof Error) {
    if (
      error.name === 'AbortError' ||
      error.name === 'TimeoutError' ||
      error.name === 'NDExNetworkError'
    ) {
      return true
    }
    if (error instanceof TypeError) {
      return NETWORK_TYPE_ERROR_PATTERNS.some((re) => re.test(error.message))
    }
  }
  return false
}

/**
 * Upper bound on the full CX2 fetch + validation + store load in embed mode.
 * Small networks keep the 30 s deep-link bound; larger in-limit networks
 * (up to ~30 MB) scale linearly at +3 s/MB up to 120 s so a slow but healthy
 * download does not trip "Could not reach NDEx".
 */
const MAX_EMBED_LOAD_TIMEOUT_MS = 120_000
const MS_PER_MB = 3_000
const BYTES_PER_MB = 1024 * 1024

export const embedLoadTimeoutMs = (cx2FileSize?: number): number => {
  if (cx2FileSize === undefined || cx2FileSize <= 0) {
    return DEEP_LINK_TIMEOUT_MS
  }
  const scaled =
    DEEP_LINK_TIMEOUT_MS + Math.ceil((cx2FileSize / BYTES_PER_MB) * MS_PER_MB)
  return Math.min(MAX_EMBED_LOAD_TIMEOUT_MS, scaled)
}

/**
 * Maps a failed network load to a status: a failed HTTP/fetch request is
 * "unreachable", anything else (including a converter/validator TypeError) is
 * "invalid", with its message.
 */
export const statusForLoadError = (
  error: unknown,
  name: string,
): EmbedStatus =>
  isNetworkError(error)
    ? { kind: 'unreachable' }
    : {
        kind: 'invalid',
        name,
        message:
          error instanceof Error && error.message !== ''
            ? error.message
            : 'Unknown error',
      }

const EmbedNetwork = ({ networkId }: { networkId: IdType }): ReactElement => {
  // Read once: the embed never changes its own URL
  const [params] = useState(() => readEmbedParams(window.location.search))
  const [status, setStatus] = useState<EmbedStatus>({ kind: 'loading' })
  const config = useContext(AppConfigContext)
  const loadNetworkIntoStores = useLoadNetworkIntoStores()

  const startedRef = useRef(false)
  useEffect(() => {
    // Once, StrictMode's second run included, as AppShell's boot
    if (startedRef.current) {
      return
    }
    startedRef.current = true

    const start = async (): Promise<void> => {
      let networkName = ''
      let timedOut = false
      try {
        const resolved = await runEmbedBoot({
          networkId,
          accessKey: params.accessKey,
          limits: config,
        })
        if (resolved.kind !== 'ready') {
          setStatus(resolved)
          return
        }
        networkName = resolved.summary.name
        const loadTimeoutMs = embedLoadTimeoutMs(resolved.summary.cx2FileSize)
        await withTimeout(
          loadNetworkIntoStores(networkId, () => timedOut),
          loadTimeoutMs,
          `NDEx did not respond within ${Math.round(loadTimeoutMs / 1000)}s`,
        ).catch((error) => {
          if (error instanceof Error && error.name === 'TimeoutError') {
            timedOut = true
          }
          throw error
        })
        useUiStateStore.getState().setActiveNetworkView(networkId)
        applyEmbedSelection(networkId, params, isHCX(resolved.summary))
        setStatus(resolved)
      } catch (error) {
        logUi.error(`[Embed]: failed to load network ${networkId}`, error)
        setStatus(statusForLoadError(error, networkName))
      }
    }
    void start()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ref-guarded run-once boot; the route remounts for another network
  }, [])

  const bareLinkOut = buildShareUrl(
    window.location.origin,
    config.urlBaseName,
    networkId,
    params.accessKey === undefined
      ? ''
      : new URLSearchParams({ accesskey: params.accessKey }).toString(),
  )

  switch (status.kind) {
    case 'loading':
      return <EmbedMessage title="Loading network…" showProgress />
    case 'not-found':
      return (
        <EmbedMessage
          title="Network not found"
          detail="NDEx has no public network with this UUID."
        />
      )
    case 'key-rejected':
      return (
        <EmbedMessage
          title="Network not available"
          detail="The share link for this network is off or has changed."
        />
      )
    case 'too-large':
      return (
        <EmbedMessage
          title={`${status.name} is too large to show here`}
          detail={`It has ${status.elementCount.toLocaleString()} nodes and edges.`}
          linkOutUrl={bareLinkOut}
        />
      )
    case 'unreachable':
      return (
        <EmbedMessage
          title="Could not reach NDEx"
          detail="Check the connection and reload."
          linkOutUrl={bareLinkOut}
        />
      )
    case 'invalid':
      return (
        <EmbedMessage
          title={`${status.name} could not be read`}
          detail={status.message}
          linkOutUrl={bareLinkOut}
        />
      )
    case 'ready':
      return (
        <EmbedViewer
          networkId={networkId}
          summary={status.summary}
          params={params}
        />
      )
  }
}

/**
 * Route element of `/embed/:networkId?` (EMBED_MODE_SPECIFICATION.md): one
 * NDEx network, read-only, for an iframe on someone else's page. With no
 * network id it shows how to build an embed URL.
 */
const EmbedRoute = (): ReactElement => {
  const { networkId } = useParams()
  if (networkId === undefined || networkId === '') {
    return <EmbedHelp />
  }
  return (
    <ReadOnlyContext.Provider value={true}>
      <EmbedNetwork key={networkId} networkId={networkId} />
    </ReadOnlyContext.Provider>
  )
}

export default EmbedRoute
