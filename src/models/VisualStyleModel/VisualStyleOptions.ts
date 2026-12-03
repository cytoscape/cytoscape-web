import { AttributeName } from '../TableModel'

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

export interface VisualEditorProperties {
  nodeSizeLocked: boolean
  arrowColorMatchesEdge: boolean
  /**
   * Scale custom graphics with the node size (Desktop's "Lock Size to Node",
   * `NODE_CUSTOMGRAPHICS_SIZE_SYNC`). Absent means true, Desktop's default;
   * read it through `customGraphicsSizeSync()`.
   */
  nodeCustomGraphicsSizeSync?: boolean
  tableDisplayConfiguration: TableDisplayConfiguration
}

/** The default of `nodeCustomGraphicsSizeSync`, as in Cytoscape Desktop. */
export const DEFAULT_CUSTOM_GRAPHICS_SIZE_SYNC = true

/** Whether custom graphics scale with the node size. */
export const customGraphicsSizeSync = (
  properties: Partial<VisualEditorProperties> | undefined,
): boolean =>
  properties?.nodeCustomGraphicsSizeSync ?? DEFAULT_CUSTOM_GRAPHICS_SIZE_SYNC

export type VisualStyleOptions = {
  visualEditorProperties: VisualEditorProperties
}
