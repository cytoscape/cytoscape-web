import { TableDisplayConfiguration } from '../TableModel/TableDisplayConfiguration'

/**
 * What a network keeps from the CX2 `visualEditorProperties` aspect. The rest of
 * that aspect, the lock and arrow color options, belongs to the network's
 * shared style: see `StyleDependencies` (#1155).
 */
export interface VisualEditorProperties {
  tableDisplayConfiguration: TableDisplayConfiguration
}

export type VisualStyleOptions = {
  visualEditorProperties: VisualEditorProperties
}
