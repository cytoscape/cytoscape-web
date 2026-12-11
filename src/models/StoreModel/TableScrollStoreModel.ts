// src/models/StoreModel/TableScrollStoreModel.ts
//
// TypeScript interface for the TableScrollStore: a request for the Table
// Browser to bring one column into view (#1042).

import { IdType } from '../IdType'
import { AttributeName } from '../TableModel'
import { TableType } from './TableStoreModel'

/** Scroll the Table Browser so this column of this table is visible */
export interface ColumnScrollRequest {
  readonly networkId: IdType
  readonly tableType: TableType
  readonly columnName: AttributeName
}

export interface TableScrollState {
  /**
   * The request the Table Browser has yet to carry out, or null. The Table
   * Browser reads it, scrolls, and clears it, so it lives only until the
   * next render of the browser.
   */
  readonly request: ColumnScrollRequest | null
}

export interface TableScrollActions {
  /**
   * Ask the Table Browser to scroll to a column. Recorded only when the
   * Table Browser shows that table now — the bottom panel is open on the
   * matching Nodes or Edges tab of that network (`getTableBrowserTable`);
   * otherwise nothing is recorded and false is returned. A request never
   * opens the panel, switches its tab or switches the network, and one that
   * could not be carried out now is not kept for later. A later request
   * replaces an earlier one.
   *
   * @returns whether the request was recorded
   */
  requestScrollToColumn(request: ColumnScrollRequest): boolean
  /** Drop the request: the Table Browser calls this once it has scrolled */
  clearRequest(): void
}

export type TableScrollStoreModel = TableScrollState & TableScrollActions
