import { DataEditorRef } from '@glideapps/glide-data-grid'
import { RefObject, useEffect } from 'react'

import { useTableScrollStore } from '../../../data/hooks/stores/TableScrollStore'
import { IdType } from '../../../models/IdType'
import { TableType } from '../../../models/StoreModel/TableStoreModel'
import { TableBrowserTab } from '../components/TableBrowserTabs'

export interface UseColumnScrollRequestProps {
  networkId: IdType
  currentTabIndex: number
  /** The grid's columns, in grid order (virtual columns included) */
  allColumns: readonly { id: string; isVirtual?: boolean }[]
  nodeDataEditorRef: RefObject<DataEditorRef>
  edgeDataEditorRef: RefObject<DataEditorRef>
  /**
   * The grid shown has laid itself out at the pane's measured width
   * (`useGridLaidOut`). Before that a freshly mounted grid (panel opened, tab
   * changed) has no scroller and Glide's `scrollTo` does nothing, or it is
   * sized to the window and a scroll can leave the column out of the pane.
   */
  gridSized: boolean
}

const tableTypeOfTab = (tabIndex: number): TableType | undefined =>
  tabIndex === TableBrowserTab.NODES
    ? 'node'
    : tabIndex === TableBrowserTab.EDGES
      ? 'edge'
      : undefined

/**
 * Carry out the TableScrollStore's request to bring a column into view
 * (#1042), then clear it.
 *
 * Waits until the grids have their measured width. The request is honoured
 * only when it names the network and table this
 * browser shows and a column the grid lists; any other request is dropped,
 * never kept for later. Glide scrolls only when the column is outside the
 * viewport, and only horizontally. Row -1 is the header, which has bounds
 * even when the table has no rows.
 */
export const useColumnScrollRequest = ({
  networkId,
  currentTabIndex,
  allColumns,
  nodeDataEditorRef,
  edgeDataEditorRef,
  gridSized,
}: UseColumnScrollRequestProps): void => {
  const request = useTableScrollStore((state) => state.request)
  const clearRequest = useTableScrollStore((state) => state.clearRequest)

  useEffect(() => {
    // Not yet: kept for the render that has the measured width
    if (request === null || !gridSized) return
    const tableType = tableTypeOfTab(currentTabIndex)
    if (request.networkId === networkId && request.tableType === tableType) {
      const col = allColumns.findIndex(
        (c) => c.isVirtual !== true && c.id === request.columnName,
      )
      const editorRef =
        tableType === 'node' ? nodeDataEditorRef : edgeDataEditorRef
      if (col >= 0) editorRef.current?.scrollTo(col, -1, 'horizontal')
    }
    clearRequest()
  }, [
    request,
    networkId,
    currentTabIndex,
    allColumns,
    nodeDataEditorRef,
    edgeDataEditorRef,
    gridSized,
    clearRequest,
  ])
}
