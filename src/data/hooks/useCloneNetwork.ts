import { logApp } from '../../debug'
import { IdType } from '../../models/IdType'
import { MessageSeverity } from '../../models/MessageModel'
import { buildClonedNetworkSummary } from './cloneNetworkUtil'
import { useMessageStore } from './stores/MessageStore'
import { newLocalNetworkId } from './useAddLocalNetwork'
import {
  getNetworkSnapshot,
  useAddLocalNetworkCopy,
} from './useAddLocalNetworkCopy'

/**
 * Returns a function that makes a local, independent copy of a network in the
 * current workspace. The copy is produced by round-tripping the network through
 * CX2 so it is fully detached from the original, given a fresh id, and marked
 * local-only until the user saves it to NDEx (CW-755). No sign-in required.
 */
export const useCloneNetwork = () => {
  const addLocalNetworkCopy = useAddLocalNetworkCopy()
  const addMessage = useMessageStore((state) => state.addMessage)

  const cloneNetwork = (networkId: IdType): IdType | undefined => {
    const snapshot = getNetworkSnapshot(networkId)
    if (snapshot === undefined) {
      addMessage({
        message: 'Could not duplicate the network: it is not fully loaded yet.',
        duration: 4000,
        severity: MessageSeverity.WARNING,
      })
      return undefined
    }

    try {
      const newNetworkId = newLocalNetworkId()
      const clonedSummary = buildClonedNetworkSummary(
        snapshot.summary,
        newNetworkId,
      )
      addLocalNetworkCopy(
        newNetworkId,
        snapshot.cyNetwork,
        snapshot.summary,
        clonedSummary,
      )

      addMessage({
        message: `Created a local copy: "${clonedSummary.name}". Save it to NDEx to keep it.`,
        duration: 4000,
        severity: MessageSeverity.SUCCESS,
      })

      return newNetworkId
    } catch (e) {
      logApp.error(`[useCloneNetwork]: Failed to duplicate network`, e)
      addMessage({
        message: `Could not duplicate the network: ${
          e instanceof Error ? e.message : String(e)
        }`,
        duration: 4000,
        severity: MessageSeverity.ERROR,
      })
      return undefined
    }
  }

  return cloneNetwork
}
