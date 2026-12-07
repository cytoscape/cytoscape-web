// src/data/hooks/stores/TableScrollStore.ts
//
// Zustand store holding a request for the Table Browser to scroll a column
// into view (#1042). The App API (`table.scrollToColumn`) and the forms that
// add columns (Insert new column, Table from File) cannot reach the grid, so
// they leave a request here; the Table Browser carries it out and clears it
// (see `useColumnScrollRequest`). Immer, like every store; no persistence —
// a request is short-lived.

import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'

import type {
  ColumnScrollRequest,
  TableScrollStoreModel,
} from '../../../models/StoreModel/TableScrollStoreModel'
import { getTableBrowserTable } from '../../../models/UiModel/impl/uiImpl'
import { useUiStateStore } from './UiStateStore'
import { useWorkspaceStore } from './WorkspaceStore'

export const useTableScrollStore = create(
  immer<TableScrollStoreModel>((set) => ({
    request: null,

    requestScrollToColumn(request: ColumnScrollRequest): boolean {
      const shown = getTableBrowserTable(
        useUiStateStore.getState().ui,
        useWorkspaceStore.getState().workspace.currentNetworkId,
      )
      if (
        shown === undefined ||
        shown.networkId !== request.networkId ||
        shown.tableType !== request.tableType
      ) {
        return false
      }
      // A copy of the fields only; Immer freezes it, so a caller can change
      // neither its own object nor the stored request afterwards
      set((state) => {
        state.request = {
          networkId: request.networkId,
          tableType: request.tableType,
          columnName: request.columnName,
        }
      })
      return true
    },

    clearRequest() {
      set((state) => {
        state.request = null
      })
    },
  })),
)
