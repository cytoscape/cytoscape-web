// src/app-api/core/workspaceApi.ts
// Framework-agnostic Workspace API core — zero React imports.
// All store access via .getState(); no React hook subscriptions.

import {
  noteLoadedNetworkSwitch,
  requestNetworkLoad,
} from '../../data/hooks/navigation/networkLoadRequests'
import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import { useTableStore } from '../../data/hooks/stores/TableStore'
import { useViewModelStore } from '../../data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { logApi } from '../../debug'
import { IdType } from '../../models/IdType'
import { AppCodes, ApiResult, fail, ok } from '../types/ApiResult'

// ── Public types ─────────────────────────────────────────────────────────────

export interface WorkspaceInfo {
  workspaceId: IdType
  name: string
  /** Empty string when no networks are open */
  currentNetworkId: IdType
  networkCount: number
}

export interface WorkspaceNetworkInfo {
  networkId: IdType
  name: string
  description: string
  nodeCount: number
  edgeCount: number
  /** true when the network has unsaved local changes */
  isModified: boolean
}

export interface WorkspaceApi {
  /** Returns workspace metadata (id, name, current network id, count). Always succeeds. */
  getWorkspaceInfo(): ApiResult<WorkspaceInfo>

  /** Returns the ordered list of network IDs in the workspace. */
  getNetworkIds(): ApiResult<{ networkIds: IdType[] }>

  /**
   * Returns summary metadata for all networks in the workspace.
   * Networks whose summary is not found in NetworkSummaryStore are silently omitted.
   */
  getNetworks(): ApiResult<{ networks: WorkspaceNetworkInfo[] }>

  /**
   * Returns summary metadata for a single network.
   * fail(NetworkNotFound) if networkId is not in the workspace or its summary is missing.
   */
  getNetworkSummary(networkId: IdType): ApiResult<WorkspaceNetworkInfo>

  /**
   * Returns the currently active network ID.
   * fail(NoCurrentNetwork) when no networks are open or no network is selected.
   */
  getCurrentNetworkId(): ApiResult<{ networkId: IdType }>

  /**
   * Switches the active network in the workspace.
   * `network:switched` fires automatically via initEventBus.
   * A network whose data is not in the stores yet (after a page reload, one
   * not opened since) is loaded: the editor moves the URL to it, the same as
   * a click on it in the workspace list, and `network:loaded` fires once its
   * data is readable. A network already loaded is only made current.
   * With no workspace editor on the page, nothing loads: the call still
   * succeeds, but `network:loaded` does not follow.
   * fail(InvalidInput) for empty string. fail(NetworkNotFound) if not in workspace.
   */
  switchCurrentNetwork(networkId: IdType): ApiResult

  /**
   * Renames the workspace.
   * fail(InvalidInput) for empty/whitespace-only names.
   */
  setWorkspaceName(name: string): ApiResult
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Whether the network's data is readable: its node and edge tables and its
 * view are in the stores, the pair `network:loaded` waits for.
 */
const isNetworkLoaded = (networkId: IdType): boolean => {
  const tables = useTableStore.getState().tables[networkId]
  const views = useViewModelStore.getState().viewModels[networkId]
  return (
    tables?.nodeTable !== undefined &&
    tables?.edgeTable !== undefined &&
    views !== undefined &&
    views.length > 0
  )
}

// ── Implementation ────────────────────────────────────────────────────────────

export const workspaceApi: WorkspaceApi = {
  getWorkspaceInfo() {
    try {
      const { workspace } = useWorkspaceStore.getState()
      return ok<WorkspaceInfo>({
        workspaceId: workspace.id,
        name: workspace.name,
        currentNetworkId: workspace.currentNetworkId,
        networkCount: workspace.networkIds.length,
      })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getNetworkIds() {
    try {
      const { workspace } = useWorkspaceStore.getState()
      return ok({ networkIds: [...workspace.networkIds] })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getNetworks() {
    try {
      const { workspace } = useWorkspaceStore.getState()
      const { summaries } = useNetworkSummaryStore.getState()

      const networks: WorkspaceNetworkInfo[] = []
      for (const networkId of workspace.networkIds) {
        const summary = summaries[networkId]
        if (summary === undefined) continue // silently omit missing entries

        networks.push({
          networkId,
          name: summary.name,
          description: summary.description ?? '',
          nodeCount: summary.nodeCount,
          edgeCount: summary.edgeCount,
          isModified: workspace.networkModified[networkId] ?? false,
        })
      }

      return ok({ networks })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getNetworkSummary(networkId) {
    try {
      const { workspace } = useWorkspaceStore.getState()

      if (!workspace.networkIds.includes(networkId)) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      const { summaries } = useNetworkSummaryStore.getState()
      const summary = summaries[networkId]
      if (summary === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      return ok<WorkspaceNetworkInfo>({
        networkId,
        name: summary.name,
        description: summary.description ?? '',
        nodeCount: summary.nodeCount,
        edgeCount: summary.edgeCount,
        isModified: workspace.networkModified[networkId] ?? false,
      })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  getCurrentNetworkId() {
    try {
      const { workspace } = useWorkspaceStore.getState()

      if (
        workspace.networkIds.length === 0 ||
        workspace.currentNetworkId === ''
      ) {
        return fail(AppCodes.NO_CURRENT_NETWORK)
      }

      return ok({ networkId: workspace.currentNetworkId })
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  switchCurrentNetwork(networkId) {
    try {
      if (!networkId || networkId.trim() === '') {
        return fail(
          AppCodes.INVALID_INPUT,
          'networkId must be a non-empty string',
        )
      }

      const { workspace } = useWorkspaceStore.getState()
      if (!workspace.networkIds.includes(networkId)) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      useWorkspaceStore.getState().setCurrentNetworkId(networkId)
      // The URL is the only network-load trigger, and core has no router.
      // Without this, a network not loaded yet stayed current with no data:
      // "Loading network data..." for good, and panels reading its tables
      // threw. A loaded one is left alone: a load reads IndexedDB over the
      // stores and would replace what the caller writes to it next.
      if (isNetworkLoaded(networkId)) {
        noteLoadedNetworkSwitch(networkId)
      } else if (!requestNetworkLoad(networkId)) {
        logApi.warn(
          `[workspaceApi.switchCurrentNetwork]: ${networkId} is not loaded and no editor is mounted to load it`,
        )
      }
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },

  setWorkspaceName(name) {
    try {
      if (!name || name.trim() === '') {
        return fail(AppCodes.INVALID_INPUT, 'name must be a non-empty string')
      }

      useWorkspaceStore.getState().setName(name.trim())
      return ok()
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },
}
