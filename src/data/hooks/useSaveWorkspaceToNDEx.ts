import { logApi } from '../../debug'
import {
  Network,
  NetworkSummary,
  NetworkView,
  VisualStyle,
  VisualStyleSet,
} from '../../models'
import { MessageSeverity } from '../../models/MessageModel'
import { OpaqueAspects } from '../../models/OpaqueAspectModel'
import { TableRecord } from '../../models/StoreModel/TableStoreModel'
import { VisualStyleOptions } from '../../models/VisualStyleModel/VisualStyleOptions'
import { getWorkspaceFromDb } from '../db'
import {
  createNdexWorkspace,
  TimeOutErrorIndicator,
  TimeOutErrorMessage,
  updateNdexWorkspace,
} from '../external-api/ndex'
import { useFilterStore } from './stores/FilterStore'
import { useMessageStore } from './stores/MessageStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { waitForStoredStyles } from './stores/registerNetworkStyle'
import {
  resolveEffectiveStyle,
  useVisualStyleStore,
} from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useLoadCyNetwork } from './useLoadCyNetwork'
import { useSaveCyNetworkCopyToNDEx } from './useSaveCyNetworkCopyToNDEx'
import { useSaveCyNetworkToNDEx } from './useSaveCyNetworkToNDEx'
import { buildWorkspaceFilters } from '../workspaceFilters/workspaceFiltersDocument'
import {
  buildWorkspaceStyles,
  toTime,
} from '../workspaceStyles/workspaceStylesDocument'

/**
 * Hook that returns a function to save a workspace to NDEx.
 *
 * Saves all networks in the workspace and the workspace itself to NDEx, with its
 * styles and which network uses which (#1072), and its filters (#1162).
 * A failed network save is reported and skipped. A failed workspace save
 * rejects without a message, so the caller must report it.
 *
 * @returns Function to save a workspace to NDEx
 */
export const useSaveWorkspace = () => {
  const deleteNetworkModifiedStatus = useWorkspaceStore(
    (state) => state.deleteNetworkModifiedStatus,
  )
  const addMessage = useMessageStore((state) => state.addMessage)
  const saveNetworkToNDEx = useSaveCyNetworkToNDEx()
  const saveCopyToNDEx = useSaveCyNetworkCopyToNDEx()
  const loadCyNetwork = useLoadCyNetwork()
  const setId = useWorkspaceStore((state) => state.setId)
  const renameWorkspace = useWorkspaceStore((state) => state.setName)
  const setIsRemote = useWorkspaceStore((state) => state.setIsRemote)

  const saveWorkspace = async (
    accessToken: string,
    allNetworkId: string[],
    networkModifiedStatus: Record<string, boolean | undefined>,
    networks: Map<string, Network>,
    visualStyles: Record<string, VisualStyle>,
    summaries: Record<string, NetworkSummary>,
    tables: Record<string, TableRecord>,
    viewModels: Record<string, NetworkView[]>,
    networkVisualStyleOpt: Record<string, VisualStyleOptions>,
    opaqueAspects: Record<string, OpaqueAspects>,
    isUpdate: boolean,
    workspaceName: string,
    currentWorkspaceId: string,
    workspaceToBeOverwritten?: string,
  ): Promise<void> => {
    // The styles are sent with the workspace: without the stored ones, this
    // save would overwrite those on NDEx with an incomplete list (#1072)
    if (!(await waitForStoredStyles())) {
      throw new Error(
        'the styles stored in this browser could not be read. Reload Cytoscape Web and try again.',
      )
    }
    // The same goes for the filters (#1162)
    if (!(await useFilterStore.getState().ensureWorkspaceFilters())) {
      throw new Error(
        'the filters stored in this browser could not be read. Reload Cytoscape Web and try again.',
      )
    }
    // Throws when there are too many to open again, before anything is saved
    buildWorkspaceFilters(useFilterStore.getState().workspaceFilters)

    // Save all networks to NDEx
    for (const networkId of allNetworkId) {
      let network = networks.get(networkId) as Network
      let visualStyle = visualStyles[networkId]
      const summary = summaries[networkId]
      let nodeTable = tables[networkId]?.nodeTable
      let edgeTable = tables[networkId]?.edgeTable
      let networkViews: NetworkView[] = viewModels[networkId]
      let visualStyleOptions: VisualStyleOptions | undefined =
        networkVisualStyleOpt[networkId]

      let opaqueAspect = opaqueAspects[networkId]
      let visualStyleSet: VisualStyleSet | undefined

      try {
        if (!network || !visualStyle || !nodeTable || !edgeTable) {
          const res = await loadCyNetwork(networkId, accessToken)
          // Using parentheses to perform destructuring assignment correctly
          ;({
            network,
            nodeTable,
            edgeTable,
            visualStyle,
            networkViews,
            visualStyleOptions,
            visualStyleSet,
          } = res)
          // The read returns the stored copy of the style, which can predate
          // an edit of its shared style made through another network: a bound
          // network is saved with its effective style (#1060). The bypasses of
          // one never opened here are only in the copy just read, and stay
          // there: it can change on NDEx before it is opened (#1072).
          visualStyle =
            resolveEffectiveStyle(networkId, visualStyle)?.visualStyle ??
            visualStyle

          if (res.otherAspects) {
            opaqueAspect = res.otherAspects.reduce(
              (acc: OpaqueAspects, aspect: OpaqueAspects) => {
                const [aspectName, aspectData] = Object.entries(aspect)[0]
                acc[aspectName] = aspectData
                return acc
              },
              {} as OpaqueAspects,
            )
          } else {
            opaqueAspect = {}
          }
        }
        if (summary.isNdex === false) {
          await saveCopyToNDEx(
            accessToken,
            network,
            visualStyle,
            summary,
            nodeTable,
            edgeTable,
            networkViews?.[0],
            visualStyleOptions,
            opaqueAspect,
            true,
            visualStyleSet,
          )
          continue
        }

        if (networkModifiedStatus[networkId] === true) {
          await saveNetworkToNDEx(
            accessToken,
            networkId,
            network,
            visualStyle,
            summary,
            nodeTable,
            edgeTable,
            networkViews?.[0],
            visualStyleOptions,
            opaqueAspect,
            visualStyleSet,
          )
          deleteNetworkModifiedStatus(networkId)
        }
      } catch (e) {
        const errorMessage =
          e instanceof Error
            ? e.message
            : typeof e === 'string'
              ? e
              : 'Unknown error occurred'
        if (errorMessage.includes(TimeOutErrorIndicator)) {
          addMessage({
            message: TimeOutErrorMessage,
            duration: 3000,
            severity: MessageSeverity.ERROR,
          })
        } else {
          addMessage({
            message: `Error: Unable to save ${summary.isNdex ? 'the network' : 'a copy of the local network'}(${summary.name}) to NDEx: ${errorMessage}`,
            duration: 3000,
            severity: MessageSeverity.ERROR,
          })
        }
        logApi.error(
          `[${saveWorkspace.name}]:[${networkId}]: Unable to save workspace ${e}`,
        )
      }
    }

    // Save workspace to NDEx
    try {
      const workspace = await getWorkspaceFromDb(currentWorkspaceId)
      // No app lists (#1026). Installed apps belong to the browser, and
      // loading a workspace never installs them.
      const workspaceData = {
        name: workspaceName,
        options: {
          currentNetwork: workspace.currentNetworkId,
          visualStyles: buildWorkspaceStyles(
            useVisualStyleStore.getState(),
            workspace.networkIds,
            // Read now: each network just saved has a new time
            (networkId) =>
              toTime(
                useNetworkSummaryStore.getState().summaries[networkId]
                  ?.modificationTime,
              ),
          ),
          // From the store: the last edits may not be in the database yet
          filters: buildWorkspaceFilters(
            useFilterStore.getState().workspaceFilters,
          ),
        },
        networkIDs: workspace.networkIds,
      }

      if (isUpdate) {
        const targetWorkspaceId = workspaceToBeOverwritten ?? currentWorkspaceId
        await updateNdexWorkspace(targetWorkspaceId, workspaceData, accessToken)
        if (workspaceToBeOverwritten) {
          setId(workspaceToBeOverwritten)
        }
      } else {
        const response = await createNdexWorkspace(workspaceData, accessToken)
        const { uuid } = response
        // Safeguard: a non-string id becomes an invalid IndexedDB key and every
        // subsequent workspace persist throws "not a valid key". Fail loudly
        // instead of corrupting the workspace id.
        if (typeof uuid !== 'string' || uuid === '') {
          logApi.error(
            '[saveWorkspace]: NDEx returned an invalid workspace id',
            uuid,
          )
          throw new Error('NDEx did not return a valid workspace id')
        }
        setId(uuid)
      }
      setIsRemote(true)
      renameWorkspace(workspaceName)
      addMessage({
        message: 'Saved workspace to NDEx successfully.',
        duration: 3000,
        severity: MessageSeverity.SUCCESS,
      })
    } catch (e) {
      // No banner here: every caller shows its own, worded for its action
      // (save, update, overwrite). Showing one here too gave the user two
      // banners for one failure (#541).
      logApi.error(
        `[${saveWorkspace.name}]: Failed to save workspace to NDEx`,
        e,
      )
      throw e
    }
  }
  return saveWorkspace
}
