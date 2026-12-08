import { TableDisplayConfiguration } from '../TableModel/TableDisplayConfiguration'

export interface VisualEditorProperties {
  nodeSizeLocked: boolean
  arrowColorMatchesEdge: boolean
  tableDisplayConfiguration: TableDisplayConfiguration
}

export type VisualStyleOptions = {
  visualEditorProperties: VisualEditorProperties
}
