import { Network } from '../../../models/NetworkModel'
import { Table } from '../../../models/TableModel'
import { VisualStyle, VisualStyleSet } from '../../../models/VisualStyleModel'
export enum MergeType {
  union = 'Union',
  intersection = 'Intersection',
  difference = 'Difference',
}

export enum TableView {
  node = 'Node',
  edge = 'Edge',
  network = 'Network',
}

export type Pair<T1, T2> = [T1, T2]

export interface NetworktoMerge {
  nodes: NodeToMerge[]
  edges: EdgeToMerge[]
}

export interface NodeToMerge {
  id: number
  attributes: Map<string, any>
}

export interface EdgeToMerge {
  source: number
  target: number
  directed: boolean
  attributes: Map<string, any>
}

export interface NetworkRecord {
  network: Network
  nodeTable: Table
  edgeTable: Table
  netTable?: Table
  visualStyle?: VisualStyle
  /** The loaded network's named styles, when it was read from CX2 */
  visualStyleSet?: VisualStyleSet
  /** False when the loaded network carried no style (see CyNetwork) */
  sourceHasStyle?: boolean
}
