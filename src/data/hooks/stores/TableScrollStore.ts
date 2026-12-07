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

/** Does the Table Browser show the table `request` is for, right now? */
const isShown = (request: ColumnScrollRequest): boolean => {
  const shown = getTableBrowserTable(
    useUiStateStore.getState().ui,
    useWorkspaceStore.getState().workspace.currentNetworkId,
  )
  return (
    shown !== undefined &&
    shown.networkId === request.networkId &&
    shown.tableType === request.tableType
  )
}

export const useTableScrollStore = create(
  immer<TableScrollStoreModel>((set) => ({
    request: null,

    requestScrollToColumn(request: ColumnScrollRequest): boolean {
      if (!isShown(request)) return false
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

/**
 * A request lives only while the browser shows its table. When the panel
 * collapses, the tab changes or another network is shown before the browser
 * carried a request out, it is dropped here rather than by the browser: a
 * collapsed browser is unmounted, and a request left behind would run when
 * it opens again. Checked on every change of either store; cheap, and a
 * no-op while there is no request.
 */
const dropRequestNoLongerShown = (): void => {
  const { request, clearRequest } = useTableScrollStore.getState()
  if (request !== null && !isShown(request)) clearRequest()
}
useUiStateStore.subscribe(dropRequestNoLongerShown)
useWorkspaceStore.subscribe(dropRequestNoLongerShown)
