import { v4 as uuidv4 } from 'uuid'

import { CyNetwork } from '../../models/CyNetworkModel'
import {
  exportCyNetworkToCx2,
  getCyNetworkFromCx2,
} from '../../models/CxModel/impl'
import { IdType } from '../../models/IdType'
import { NetworkSummary } from '../../models/NetworkSummaryModel'
import { putNetworkSummaryToDb } from '../db'
import { useUrlNavigation } from './navigation/useUrlNavigation'
import { useNetworkStore } from './stores/NetworkStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { useOpaqueAspectStore } from './stores/OpaqueAspectStore'
import { useTableStore } from './stores/TableStore'
import { useUiStateStore } from './stores/UiStateStore'
import { useViewModelStore } from './stores/ViewModelStore'
import { resolveEffectiveStyle } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useRegisterNetwork } from './useRegisterNetwork'

/** A loaded network gathered from the stores, plus its summary. */
export interface NetworkSnapshot {
  readonly cyNetwork: CyNetwork
  readonly summary: NetworkSummary
}

/**
 * Gathers a network and everything that belongs to it from the stores, or
 * returns undefined when any part is not loaded yet.
 */
export const getNetworkSnapshot = (
  networkId: IdType,
): NetworkSnapshot | undefined => {
  const network = useNetworkStore.getState().networks.get(networkId)
  const tables = useTableStore.getState().tables[networkId]
  // The effective style, as every save and export writes it (#1060)
  const effectiveStyle = resolveEffectiveStyle(networkId)
  const visualStyle = effectiveStyle?.visualStyle
  const summary = useNetworkSummaryStore.getState().summaries[networkId]
  const visualStyleOptions =
    useUiStateStore.getState().ui.visualStyleOptions[networkId]
  const opaqueAspects = useOpaqueAspectStore.getState().opaqueAspects[networkId]
  const viewModel = useViewModelStore.getState().getViewModel(networkId)

  if (
    network === undefined ||
    tables === undefined ||
    visualStyle === undefined ||
    summary === undefined ||
    viewModel === undefined
  ) {
    return undefined
  }

  return {
    summary,
    cyNetwork: {
      network,
      nodeTable: tables.nodeTable,
      edgeTable: tables.edgeTable,
      visualStyle,
      // Without this the copy is round-tripped through a CX2 that has no
      // cyWebVisualStyles aspect, so it arrives with only the active style
      // and every other named style is lost.
      visualStyleSet: effectiveStyle?.visualStyleSet,
      networkViews: [viewModel],
      visualStyleOptions,
      otherAspects: opaqueAspects ? [opaqueAspects as any] : undefined,
      undoRedoStack: { undoStack: [], redoStack: [] },
    },
  }
}

/** Generates the id of a new local network. */
export const newLocalNetworkId = (): IdType => uuidv4()

/**
 * Returns a function that adds `cyNetwork` to the workspace as a new local
 * network, makes it current and navigates to it. The network is round-tripped
 * through CX2, so the copy is fully detached from the stores it was read
 * from. Throws when the CX2 conversion fails; callers report the error.
 *
 * Shared by Duplicate Network (CW-755) and New Network from the selection
 * (#1056).
 */
export const useAddLocalNetworkCopy = () => {
  const registerNetwork = useRegisterNetwork()
  const { navigateToNetwork } = useUrlNavigation()
  const addNetworkToWorkspace = useWorkspaceStore(
    (state) => state.addNetworkIds,
  )
  const setCurrentNetworkId = useWorkspaceStore(
    (state) => state.setCurrentNetworkId,
  )

  return (
    newNetworkId: IdType,
    cyNetwork: CyNetwork,
    sourceSummary: NetworkSummary,
    newSummary: NetworkSummary,
  ): void => {
    const cx = exportCyNetworkToCx2(cyNetwork, sourceSummary, newSummary.name)
    // A copy of a saved network keeps its columns as they are (#951)
    const copy = getCyNetworkFromCx2(newNetworkId, cx, {
      keepDuplicateColumns: true,
    })

    // Register the copy first, then add it to the workspace and navigate to it.
    addNetworkToWorkspace(newNetworkId)
    // The copy shares its source's style (#1060), with the source's bypasses
    // for the elements it kept: element ids survive the CX2 round trip.
    registerNetwork(newNetworkId, copy, newSummary, sourceSummary.externalId)
    void putNetworkSummaryToDb(newSummary)
    setCurrentNetworkId(newNetworkId)
    navigateToNetwork({
      workspaceId: useWorkspaceStore.getState().workspace.id,
      networkId: newNetworkId,
      searchParams: new URLSearchParams(location.search),
      replace: false,
    })
  }
}
