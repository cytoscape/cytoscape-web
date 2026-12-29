import {
  Network,
  NetworkSummary,
  NetworkView,
  Table,
  VisualStyle,
  VisualStyleSet,
} from '../../models'
import { logApi } from '../../debug'
import { exportCyNetworkToCx2 } from '../../models/CxModel/impl'
import {
  hasImageCustomGraphics,
  IMAGE_CUSTOM_GRAPHICS_DESKTOP_WARNING,
  IMAGE_CUSTOM_GRAPHICS_WARNING_DURATION,
} from '../../models/CxModel/impl/customGraphicsCompat'
import { CyNetwork } from '../../models/CyNetworkModel'
import { IdType } from '../../models/IdType'
import { MessageSeverity } from '../../models/MessageModel'
import { OpaqueAspects } from '../../models/OpaqueAspectModel'
import { VisualStyleOptions } from '../../models/VisualStyleModel/VisualStyleOptions'
import {
  fetchNdexSummaries,
  getNetworkValidationStatus,
  updateNdexNetwork,
} from '../external-api/ndex'
import { toTime } from '../workspaceStyles/workspaceStylesDocument'
import { useMessageStore } from './stores/MessageStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import {
  resolveEffectiveStyle,
  useVisualStyleStore,
} from './stores/VisualStyleStore'

/** When NDEx says a network was modified, or undefined when it does not. */
const fetchModificationTime = async (
  networkId: IdType,
  accessToken: string,
): Promise<Date | undefined> => {
  try {
    const [summary] = await fetchNdexSummaries(networkId, accessToken)
    const time = summary?.modificationTime
    return toTime(time) === undefined ? undefined : time
  } catch (e) {
    logApi.warn(
      `[${fetchModificationTime.name}]:[${networkId}]: Could not read the modification time`,
      e,
    )
    return undefined
  }
}

/**
 * Hook that returns a function to save a CyNetwork to NDEx.
 *
 * Updates an existing network in NDEx.
 *
 * @returns Function to save a CyNetwork to NDEx
 */
export const useSaveCyNetworkToNDEx = () => {
  const updateSummary = useNetworkSummaryStore((state) => state.update)
  const addMessage = useMessageStore((state) => state.addMessage)
  const saveNetworkToNDEx = async (
    accessToken: string,
    networkId: string,
    network: Network,
    visualStyle: VisualStyle,
    summary: NetworkSummary,
    nodeTable: Table,
    edgeTable: Table,
    viewModel?: NetworkView,
    visualStyleOptions?: VisualStyleOptions,
    opaqueAspect?: OpaqueAspects,
    /** The set `visualStyle` was read with, for a network with no binding. */
    readStyleSet?: VisualStyleSet,
  ): Promise<void> => {
    if (viewModel === undefined) {
      throw new Error('Could not find the current network view model.')
    }
    // A bound network's effective style wins over the one passed in: the
    // caller may have read the network from IndexedDB or NDEx, whose copy
    // can predate an edit of its shared style (#1060). The bypasses of one
    // never opened here are only in that copy (#1072).
    const effectiveStyle = resolveEffectiveStyle(networkId, visualStyle)
    const cyNetwork: CyNetwork = {
      network,
      nodeTable,
      edgeTable,
      visualStyle: effectiveStyle?.visualStyle ?? visualStyle,
      visualStyleSet: effectiveStyle?.visualStyleSet ?? readStyleSet,
      networkViews: [viewModel],
      visualStyleOptions,
      otherAspects: opaqueAspect ? [opaqueAspect as any] : undefined,
      undoRedoStack: {
        undoStack: [],
        redoStack: [],
      },
    }
    const cx = exportCyNetworkToCx2(cyNetwork, summary)

    // Networks saved to NDEx are routinely opened in Cytoscape Desktop from
    // there, where custom-graphic images render as "?" — Desktop loads image
    // bytes from its own pool, not from the network file. Warn, but still save.
    if (hasImageCustomGraphics(cx)) {
      addMessage({
        message: IMAGE_CUSTOM_GRAPHICS_DESKTOP_WARNING,
        duration: IMAGE_CUSTOM_GRAPHICS_WARNING_DURATION,
        severity: MessageSeverity.WARNING,
      })
    }

    await updateNdexNetwork(networkId, cx, accessToken)
    const summaryIsValid = await getNetworkValidationStatus(
      networkId as string,
      accessToken,
    )

    if (!summaryIsValid) {
      throw new Error('The network is rejected by NDEx')
    }

    // The network is saved: not knowing the time of that is not a failure
    const modificationTime =
      (await fetchModificationTime(networkId, accessToken)) ??
      (await fetchModificationTime(networkId, accessToken))
    if (modificationTime !== undefined) {
      updateSummary(networkId, { modificationTime })
    }
    useVisualStyleStore
      .getState()
      .noteNetworkSaved(networkId, toTime(modificationTime))
  }
  return saveNetworkToNDEx
}
