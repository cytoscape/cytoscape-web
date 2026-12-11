// src/app-api/core/exportApi.ts
// Framework-agnostic Export API core — zero React imports.
// All store access via .getState(); no React hook subscriptions.

import { useNetworkStore } from '../../data/hooks/stores/NetworkStore'
import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import { useOpaqueAspectStore } from '../../data/hooks/stores/OpaqueAspectStore'
import { useTableStore } from '../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../data/hooks/stores/UiStateStore'
import { useViewModelStore } from '../../data/hooks/stores/ViewModelStore'
import { resolveEffectiveStyle } from '../../data/hooks/stores/VisualStyleStore'
import { Cx2 } from '../../models/CxModel/Cx2'
import { exportCyNetworkToCx2 } from '../../models/CxModel/impl/exporter'
import { CyNetwork } from '../../models/CyNetworkModel/CyNetwork'
import { IdType } from '../../models/IdType'
import { AppCodes, ApiResult, fail, ok } from '../types/ApiResult'

// ── Public types ─────────────────────────────────────────────────────────────

// Re-export the canonical Cx2 model type so ExportApi consumers see the
// same Cx2 they get from cyweb/ApiTypes (previously a loose any[] alias).
export type { Cx2 }

export interface ExportOptions {
  /** Optional override for the network name in the exported CX2 */
  networkName?: string
}

export interface ExportApi {
  exportToCx2(networkId: IdType, options?: ExportOptions): ApiResult<Cx2>
}

// ── Core implementation ──────────────────────────────────────────────────────

export const exportApi: ExportApi = {
  exportToCx2(networkId, options = {}): ApiResult<Cx2> {
    try {
      // 1. NetworkStore
      const network = useNetworkStore.getState().networks.get(networkId)
      if (network === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      // 2. TableStore
      const tableRecord = useTableStore.getState().tables[networkId]
      if (tableRecord === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      // 3. VisualStyleStore
      // The effective style, as every save and export writes it (#1060)
      const effectiveStyle = resolveEffectiveStyle(networkId)
      const visualStyle = effectiveStyle?.visualStyle
      if (visualStyle === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      // 4. ViewModelStore
      const viewModel = useViewModelStore.getState().getViewModel(networkId)
      if (viewModel === undefined) {
        return fail(AppCodes.NETWORK_NOT_FOUND, networkId)
      }

      // 5. OpaqueAspectStore (optional)
      const opaqueAspect =
        useOpaqueAspectStore.getState().opaqueAspects[networkId]

      // 6. NetworkSummaryStore (passed separately to exporter)
      const summary = useNetworkSummaryStore.getState().summaries[networkId]

      // 7. UiStateStore: visualEditorProperties (Lock Size to Node, arrow
      // colour match, custom graphics size sync, table column
      // configuration). Without it the exporter writes the defaults.
      const visualStyleOptions =
        useUiStateStore.getState().ui.visualStyleOptions[networkId]

      // Assemble CyNetwork
      const cyNetwork: CyNetwork = {
        network,
        nodeTable: tableRecord.nodeTable,
        edgeTable: tableRecord.edgeTable,
        visualStyle,
        visualStyleSet: effectiveStyle?.visualStyleSet,
        networkViews: [viewModel],
        visualStyleOptions,
        otherAspects: opaqueAspect !== undefined ? [opaqueAspect] : undefined,
        undoRedoStack: { undoStack: [], redoStack: [] },
      }

      const cx2 = exportCyNetworkToCx2(
        cyNetwork,
        summary,
        options.networkName,
      ) as Cx2
      return ok(cx2)
    } catch (e) {
      return fail(AppCodes.OPERATION_FAILED, String(e))
    }
  },
}
