import { logStore } from '../../debug'
import { createWorkspace } from '../../models/WorkspaceModel/impl/workspaceImpl'
import { deleteOtherWorkspacesFromDb } from '../db'
import { deleteAllNetworksFromAllStores } from './deleteNetworkOrchestrator'
import { useFilterStore } from './stores/FilterStore'
import { useVisualStyleStore } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'

/**
 * Start over with an empty workspace, like Cytoscape Desktop's Close Session:
 * the networks with all that belongs to them (style bindings and options,
 * undo history, applied filters), the styles and the FILTER tab's filters go.
 *
 * What belongs to the user or the browser stays: favorite styles, installed
 * apps and their global data, and settings. Edited presets go back to the
 * originals, as when a workspace is opened from NDEx (#1072).
 *
 * The workspace becomes an untitled local one, so Save Workspace asks for a
 * name instead of overwriting the NDEx workspace it came from. It keeps its
 * id, which is in the URL of every tab and is the key of its stored row.
 *
 * Every deletion goes through the stores, so no reload is needed and other
 * tabs follow through cross-tab sync. Framework-agnostic; the caller moves the
 * URL off the deleted network (`useClearWorkspace`).
 */
export const clearWorkspace = (): void => {
  deleteAllNetworksFromAllStores()
  // After the networks: no binding is left to move to Minimal
  useVisualStyleStore.getState().deleteAllButFavorites()
  useFilterStore.getState().deleteAllWorkspaceFilters()

  const { workspace, set } = useWorkspaceStore.getState()
  set({ ...createWorkspace(), id: workspace.id })
  void deleteOtherWorkspacesFromDb(workspace.id).catch((e) => {
    logStore.error(
      '[clearWorkspace]: Failed to delete the rows of earlier workspaces',
      e,
    )
  })
}
