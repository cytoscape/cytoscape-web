import { AttributeName } from './AttributeName'

/**
 * How the Table Browser lists the columns of a network's node and edge
 * tables: display choices only (order, width, shown or hidden). It is stored
 * in the network's visual style options (`VisualEditorProperties`) and saved
 * in the CX2 `visualEditorProperties` aspect. The functions that resolve it
 * against a table's columns are in `impl/tableDisplayConfiguration.ts`.
 */
export interface ColumnConfiguration {
  attributeName: AttributeName
  visible: boolean
  columnWidth?: number
}

export interface TableConfig {
  columnConfiguration: ColumnConfiguration[]
  sortColumn?: AttributeName
  sortDirection?: 'ascending' | 'descending'
}

export interface TableDisplayConfiguration {
  nodeTable: TableConfig
  edgeTable: TableConfig
}
