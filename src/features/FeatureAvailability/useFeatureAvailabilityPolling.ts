import { useEffect, useState } from 'react'

import {
  hasSeenDesktopPermissionNotice,
  subscribeDesktopPermissionNoticeSeen,
} from '../../data/hooks/useCytoscapeDesktopPermissionNotice'
import {
  FeatureAvailabilityState,
  initialState,
} from './FeatureAvailabilityContext'

/**
 * Cytoscape Desktop version endpoint URL.
 * This endpoint is polled to check if Cytoscape Desktop is running locally.
 */
const CYTOSCAPE_ENDPOINT = 'http://127.0.0.1:1234/v1/version'

/**
 * Polling interval in milliseconds.
 * The hook checks Cytoscape Desktop availability every 5 seconds.
 */
const POLLING_INTERVAL_MS = 5000

/**
 * Hook that manages feature availability state and polling logic.
 *
 * Detects Safari on mount (marking Cytoscape Desktop unavailable without
 * probing), and defers localhost polling until the one-time local-network
 * permission notice has been accepted so the browser's permission prompt
 * never appears before the explanation dialog.
 *
 * @returns The current feature availability state
 */
export const useFeatureAvailabilityPolling = (): FeatureAvailabilityState => {
  const [state, setState] = useState<FeatureAvailabilityState>(initialState)
  const [noticeSeen, setNoticeSeen] = useState<boolean>(() =>
    hasSeenDesktopPermissionNotice(),
  )

  useEffect(() => {
    const userAgent = navigator.userAgent.toLowerCase()
    const isSafari =
      userAgent.includes('safari') && !userAgent.includes('chrome')

    if (isSafari) {
      setState({ isSafari: true, isCyDeskAvailable: false })
      return
    }

    if (!noticeSeen) {
      if (hasSeenDesktopPermissionNotice()) {
        setNoticeSeen(true)
        return
      }
      return subscribeDesktopPermissionNoticeSeen(() => {
        setNoticeSeen(true)
      })
    }

    const pollCytoscapeDesktopAvailability = async (
      abortController: AbortController,
    ): Promise<void> => {
      try {
        const response = await fetch(CYTOSCAPE_ENDPOINT, {
          signal: abortController.signal,
        })
        if (abortController.signal.aborted) {
          return
        }
        setState((prev) => ({
          ...prev,
          isCyDeskAvailable: response.ok,
        }))
      } catch (error) {
        if (
          abortController.signal.aborted ||
          (error instanceof Error && error.name === 'AbortError')
        ) {
          return
        }
        setState((prev) => ({ ...prev, isCyDeskAvailable: false }))
      }
    }

    const abortController = new AbortController()
    void pollCytoscapeDesktopAvailability(abortController)
    const intervalId = setInterval(() => {
      void pollCytoscapeDesktopAvailability(abortController)
    }, POLLING_INTERVAL_MS)

    return () => {
      clearInterval(intervalId)
      abortController.abort()
    }
  }, [noticeSeen])

  return state
}
