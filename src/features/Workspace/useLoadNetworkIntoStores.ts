import { useContext } from 'react'

import { AppConfigContext } from '../../AppConfigContext'
import { useLayoutStore } from '../../data/hooks/stores/LayoutStore'
import { useNetworkStore } from '../../data/hooks/stores/NetworkStore'
import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import { useOpaqueAspectStore } from '../../data/hooks/stores/OpaqueAspectStore'
import { useRendererFunctionStore } from '../../data/hooks/stores/RendererFunctionStore'
import { useTableStore } from '../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../data/hooks/stores/UiStateStore'
import { useUndoStore } from '../../data/hooks/stores/UndoStore'
import { useViewModelStore } from '../../data/hooks/stores/ViewModelStore'
import {
  bindLoadedNetworkStyle,
  waitForStoredStyles,
} from '../../data/hooks/stores/registerNetworkStyle'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { useLoadCyNetwork } from '../../data/hooks/useLoadCyNetwork'
import { useLoadNetworkSummaries } from '../../data/hooks/useLoadNetworkSummaries'
import { applyInitialLayout } from '../../data/hooks/useRegisterNetwork'
import { IdType } from '../../models/IdType'
import { isHCX } from '../HierarchyViewer/utils/hierarchyUtil'
import { validateAndRecordHcx } from '../HierarchyViewer/utils/validateAndRecordHcx'
import { createLayoutCompletionHandler } from './layoutCompletion'

/**
 * Returns a function that loads a network by ID and fills every store that
 * draws it: network data, visual styles, tables, views, opaque aspects and the
 * undo stack. It validates HCX networks and runs the default layout on a
 * network without one.
 *
 * Shared by the editor (WorkspaceEditor) and the embed (EmbedViewer), so both
 * show a network the same way.
 *
 * The returned function resolves true when the network loaded, and false when
 * `isRemoved` turned true while it loaded: its data is then discarded rather
 * than put back in the stores. It rejects on any load failure.
 */
export const useLoadNetworkIntoStores = (): ((
  networkId: IdType,
  isRemoved: () => boolean,
) => Promise<boolean>) => {
  const setVisualStyleOptions = useUiStateStore(
    (state) => state.setVisualStyleOptions,
  )
  const setNetworkModified: (id: IdType, isModified: boolean) => void =
    useWorkspaceStore((state) => state.setNetworkModified)
  const addStack = useUndoStore((state) => state.addStack)

  const setIsRunning: (isRunning: boolean, networkId?: IdType) => void =
    useLayoutStore((state) => state.setIsRunning)

  const updateSummary = useNetworkSummaryStore((state) => state.update)
  const addSummaries = useNetworkSummaryStore((state) => state.addAll)

  const loadCyNetwork = useLoadCyNetwork()
  const loadNetworkSummaries = useLoadNetworkSummaries()

  const addNewNetwork = useNetworkStore((state) => state.add)
  const addTable = useTableStore((state) => state.add)
  const addViewModel = useViewModelStore((state) => state.add)
  const addAllOpaqueAspects = useOpaqueAspectStore((state) => state.addAll)
  const updateNodePositions: (
    networkId: IdType,
    positions: Map<IdType, [number, number, number?]>,
  ) => void = useViewModelStore((state) => state.updateNodePositions)

  const getFunction = useRendererFunctionStore((state) => state.getFunction)

  const { maxNetworkElementsThreshold } = useContext(AppConfigContext)

  return async (networkId, isRemoved) => {
    // Cached summaries/content resolve immediately; the loaders only wait
    // for the auth token when they actually fetch from NDEx (cache miss).
    // From NDEx, the summary and the network download together: the
    // network loader does not need the summary first.
    const [summaryMap, cyNetworkData] = await Promise.all([
      loadNetworkSummaries([networkId]),
      loadCyNetwork(networkId),
    ])
    const summary = summaryMap[networkId]
    // The stored bindings must be in memory before binding this network: a
    // deep link can get here before the boot read finishes. If that read
    // failed, binding now could replace a stored binding never seen: fail
    // the load instead, and a retry reads again.
    if (!(await waitForStoredStyles())) {
      throw new Error(`Could not read the stored styles to load ${networkId}`)
    }
    // Deleted while it loaded: adding it now would bring it back
    if (isRemoved()) {
      return false
    }
    // Startup could not load this summary, and the network list shows only
    // networks that have one. Never replace one: it can have a local rename.
    if (
      summary !== undefined &&
      useNetworkSummaryStore.getState().summaries[networkId] === undefined
    ) {
      addSummaries({ [networkId]: summary })
    }
    const {
      network,
      nodeTable,
      edgeTable,
      networkViews,
      visualStyleOptions,
      otherAspects,
      undoRedoStack,
    } = cyNetworkData

    setVisualStyleOptions(networkId, visualStyleOptions)
    addNewNetwork(network)
    bindLoadedNetworkStyle(networkId, cyNetworkData)
    addTable(networkId, nodeTable, edgeTable)
    addViewModel(networkId, networkViews[0])
    if (otherAspects !== undefined) {
      addAllOpaqueAspects(networkId, otherAspects)
    }
    addStack(networkId, undoRedoStack)

    // Validate HCX networks if applicable
    if (isHCX(summary)) {
      validateAndRecordHcx(networkId, summary, nodeTable, edgeTable)
    }

    applyInitialLayout(
      networkId,
      summary,
      maxNetworkElementsThreshold,
      createLayoutCompletionHandler(networkId, {
        // Read from the store directly to get the value current at
        // callback time rather than the stale closure value.
        isNetworkModified: (id) =>
          useWorkspaceStore.getState().workspace.networkModified[id] === true,
        updateNodePositions,
        fitViewport: (id) => {
          const fitFunction = getFunction('cyjs', 'fit', id)
          if (fitFunction !== undefined) {
            fitFunction()
          }
        },
        // Only the layout field: the layout can wait for another one
        // (#982), and a whole summary copied now would overwrite a
        // rename made meanwhile.
        markLayoutApplied: (id) => updateSummary(id, { hasLayout: true }),
        setLayoutRunning: setIsRunning,
        setNetworkModified,
      }),
    )
    return true
  }
}
