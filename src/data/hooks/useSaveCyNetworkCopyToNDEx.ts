import {
  Network,
  NetworkSummary,
  NetworkView,
  Table,
  VisualStyle,
  VisualStyleSet,
} from '../../models'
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
import { putNetworkSummaryToDb } from '../db'
import {
  fetchNdexSummaries,
  getNdexClient,
  getNetworkValidationStatus,
} from '../external-api/ndex'
import { toTime } from '../workspaceStyles/workspaceStylesDocument'
import { useUrlNavigation } from './navigation/useUrlNavigation'
import { useMessageStore } from './stores/MessageStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { bindSavedCopy } from './stores/registerNetworkStyle'
import { resolveEffectiveStyle } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useDeleteCyNetwork } from './useDeleteCyNetwork'

/**
 * Hook that returns a function to save a copy of a CyNetwork to NDEx.
 *
 * The copy will be added to the current workspace and optionally replace the original.
 *
 * @returns Function to save a copy of a CyNetwork to NDEx
 */
export const useSaveCyNetworkCopyToNDEx = () => {
  const addNetworkToWorkspace = useWorkspaceStore(
    (state) => state.addNetworkIds,
  )
  const { deleteNetwork: deleteNetworkFromWorkspace } = useDeleteCyNetwork()
  const setCurrentNetworkId = useWorkspaceStore(
    (state) => state.setCurrentNetworkId,
  )
  const { navigateToNetwork } = useUrlNavigation()
  const workspace = useWorkspaceStore((state) => state.workspace)
  const addSummary = useNetworkSummaryStore((state) => state.add)
  const addMessage = useMessageStore((state) => state.addMessage)
  const saveCopyToNDEx = async (
    accessToken: string,
    network: Network,
    visualStyle: VisualStyle,
    summary: NetworkSummary,
    nodeTable: Table,
    edgeTable: Table,
    viewModel?: NetworkView,
    visualStyleOptions?: VisualStyleOptions,
    opaqueAspect?: OpaqueAspects,
    deleteOriginal?: boolean,
    /** The set `visualStyle` was read with, for a network with no binding. */
    readStyleSet?: VisualStyleSet,
  ): Promise<string> => {
    if (viewModel === undefined) {
      throw new Error('Could not find the current network view model.')
    }
    // A bound network's effective style wins over the one passed in: the
    // caller may have read the network from IndexedDB or NDEx, whose copy
    // can predate an edit of its shared style (#1060)
    const effectiveStyle = resolveEffectiveStyle(network.id, visualStyle)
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
    const cx = exportCyNetworkToCx2(
      cyNetwork,
      summary,
      deleteOriginal ? summary.name : `Copy of ${summary.name}`,
    )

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

    const ndexClient = getNdexClient(accessToken)
    const { uuid } = await ndexClient.networks.createNetworkFromRawCX2(cx)
    const summaryIsValid = await getNetworkValidationStatus(
      uuid as string,
      accessToken,
    )

    if (!summaryIsValid) {
      throw new Error('The network is rejected by NDEx')
    }

    const newSummary = await fetchNdexSummaries(uuid, accessToken)
    await putNetworkSummaryToDb(newSummary[0])
    addSummary(uuid, newSummary[0])

    // Before the workspace has it: opening it binds it to a style
    bindSavedCopy(
      uuid as IdType,
      network.id,
      toTime(newSummary[0].modificationTime),
    )
    addNetworkToWorkspace(uuid as IdType) // add the new network to the workspace
    if (setCurrentNetworkId) {
      setCurrentNetworkId(uuid as string)
      navigateToNetwork({
        workspaceId: workspace.id,
        networkId: uuid as string,
        searchParams: new URLSearchParams(location.search),
        replace: false,
      })
    }
    if (deleteOriginal === true) {
      deleteNetworkFromWorkspace(network.id, { navigate: false })
      const nextNetworkId =
        workspace.networkIds.filter(
          (networkId) => networkId !== network.id,
        )?.[0] ?? ''
      setCurrentNetworkId(nextNetworkId)
      navigateToNetwork({
        workspaceId: workspace.id,
        networkId: nextNetworkId,
        searchParams: new URLSearchParams(location.search),
        replace: true,
      })
    }
    return uuid
  }
  return saveCopyToNDEx
}
