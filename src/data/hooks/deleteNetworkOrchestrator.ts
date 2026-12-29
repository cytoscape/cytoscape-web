import { useHcxValidatorStore } from '../../features/HierarchyViewer/store/HcxValidatorStore'
import { IdType } from '../../models/IdType'
import { logStore } from '../../debug'
import { clearUndoRedoStackFromDb } from '../db'
import { useAnnotationStore } from './stores/AnnotationStore'
import { useAppDataStore } from './stores/AppDataStore'
import { useFilterStore } from './stores/FilterStore'
import { useNetworkStore } from './stores/NetworkStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { useOpaqueAspectStore } from './stores/OpaqueAspectStore'
import { useTableStore } from './stores/TableStore'
import { useUiStateStore } from './stores/UiStateStore'
import { useUndoStore } from './stores/UndoStore'
import { useViewModelStore } from './stores/ViewModelStore'
import { useVisualStyleStore } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'

/**
 * Single source of truth for the network-deletion cascade (REVIEW.md A4).
 *
 * Before this existed, the ~10-store cascade was duplicated by hand
 * between `useDeleteCyNetwork` and `networkApi.deleteNetwork`, and the two
 * copies had already drifted: the App API never repaired
 * `currentNetworkId` with `navigate: false` (R2-13), and both omitted the
 * persisted UiStateStore entries and the in-memory FilterStore search
 * indexes. Every per-network store must be cleaned HERE and only here.
 *
 * Framework-agnostic: no React imports; stores are accessed via
 * `getState()` so both React hooks and the App API core can call it.
 */

export interface DeleteNetworkCascadeResult {
  /**
   * The current network id after the deletion — unchanged when a
   * non-current network was deleted, otherwise the first remaining
   * network (or '' when the workspace is empty).
   */
  readonly currentNetworkId: IdType
}

export const deleteNetworkFromAllStores = (
  networkId: IdType,
): DeleteNetworkCascadeResult => {
  useNetworkStore.getState().delete(networkId)
  useNetworkSummaryStore.getState().delete(networkId)
  // The list, its selection and its arrow map; the summary held the saved copy
  useAnnotationStore.getState().remove(networkId)
  useViewModelStore.getState().delete(networkId)
  // The network's binding goes; its style stays, as in Desktop (#1060)
  useVisualStyleStore.getState().unbindNetwork(networkId)
  useTableStore.getState().delete(networkId)
  useWorkspaceStore.getState().deleteNetworkModifiedStatus(networkId)
  useOpaqueAspectStore.getState().delete(networkId)
  useAppDataStore.getState().deleteNetwork(networkId)
  useUndoStore.getState().deleteStack(networkId)
  useUiStateStore.getState().deleteNetworkUiState(networkId)
  useFilterStore.getState().deleteNetworkIndex(networkId)
  // Filter configs are keyed by the network's subnetwork ids (#774)
  useFilterStore.getState().deleteNetworkFilterConfigs(networkId)
  // Which workspace filter was applied to it (and its subnetworks)
  useFilterStore.getState().deleteNetworkAppliedWorkspaceFilters(networkId)

  if (useUiStateStore.getState().ui.activeNetworkView === networkId) {
    useUiStateStore.getState().setActiveNetworkView('')
  }

  if (
    useHcxValidatorStore.getState().validationResults[networkId] !== undefined
  ) {
    useHcxValidatorStore.getState().deleteValidationResult(networkId)
  }

  // Remove from the workspace
  useWorkspaceStore.getState().deleteNetwork(networkId)

  // The orchestrator owns the invariant `currentNetworkId ∈ networkIds ∪
  // {''}` (R2-13): repair the pointer whenever the deleted network was
  // current — regardless of whether the caller navigates afterwards.
  const workspace = useWorkspaceStore.getState().workspace
  if (workspace.currentNetworkId === networkId) {
    const nextNetworkId = workspace.networkIds[0] ?? ''
    useWorkspaceStore.getState().setCurrentNetworkId(nextNetworkId)
  }

  return {
    currentNetworkId: useWorkspaceStore.getState().workspace.currentNetworkId,
  }
}

export const deleteAllNetworksFromAllStores = (): void => {
  useNetworkStore.getState().deleteAll()
  useNetworkSummaryStore.getState().deleteAll()
  useAnnotationStore.getState().removeAll()
  useViewModelStore.getState().deleteAll()
  // Every binding goes; the styles stay, including ones no network uses now
  useVisualStyleStore.getState().unbindAll()
  useTableStore.getState().deleteAll()
  useOpaqueAspectStore.getState().deleteAll()
  // deleteAllNetworks, not deleteAll: app-scoped entries (appData.setGlobal)
  // are not tied to a network and must survive an emptied workspace.
  useAppDataStore.getState().deleteAllNetworks()
  useUndoStore.getState().deleteAllStacks()
  // The store deletes only the rows of the stacks it holds, and networks not
  // opened in this tab have theirs only in the database
  void clearUndoRedoStackFromDb().catch((e) => {
    logStore.error(
      '[deleteAllNetworksFromAllStores]: Failed to clear the undo history',
      e,
    )
  })
  useWorkspaceStore.getState().deleteAllNetworkModifiedStatuses()
  useHcxValidatorStore.getState().deleteAllValidationResults()
  useUiStateStore.getState().deleteAllNetworkUiState()
  useFilterStore.getState().deleteAllNetworkIndexes()
  // Subnetwork filter configs only: the FILTER tab's workspace filters are
  // not tied to a network and survive an emptied workspace
  useFilterStore.getState().deleteAllFilterConfigs()
  useFilterStore.getState().deleteAllAppliedWorkspaceFilters()

  useWorkspaceStore.getState().deleteAllNetworks()
}
