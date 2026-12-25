import { useEffect } from 'react'

import { logStore } from '../../debug'
import { IdType } from '../../models/IdType'
import { useNetworkStore } from './stores/NetworkStore'
import { flushPendingWrites } from './stores/persistenceScheduler'

/**
 * The longest a new network waits for IndexedDB. A database that does not
 * answer must not keep the network off the screen.
 */
export const MAX_FIRST_SAVE_WAIT_MS = 5000

/**
 * Saves a network created in this tab at once, without the write delay, and
 * returns whether it may be drawn: false until its rows are written.
 *
 * Always true for a network that is not new: one read from IndexedDB or NDEx,
 * or one already saved (see `NetworkState.awaitingFirstSave`). Later changes
 * never make it false again.
 */
export const useFirstSave = (networkId: IdType): boolean => {
  const isAwaiting = useNetworkStore((state) =>
    state.awaitingFirstSave.has(networkId),
  )
  const firstSaveDone = useNetworkStore((state) => state.firstSaveDone)

  useEffect(() => {
    if (!isAwaiting) {
      return
    }
    const timeLimit = setTimeout(() => {
      logStore.warn(
        `[useFirstSave]: ${networkId} is not saved after ${MAX_FIRST_SAVE_WAIT_MS} ms; drawing it anyway`,
      )
      firstSaveDone(networkId)
    }, MAX_FIRST_SAVE_WAIT_MS)
    void flushPendingWrites().then(() => firstSaveDone(networkId))
    return () => clearTimeout(timeLimit)
  }, [isAwaiting, networkId, firstSaveDone])

  return !isAwaiting
}
