/**
 * Building a network with no nodes or edges: the model side of
 * Data → New Network → Empty (#1075).
 */
import type { IdType } from '../../IdType'
import NetworkFn from '../../NetworkModel'
import TableFn from '../../TableModel'
import ViewModelFn from '../../ViewModel'
import VisualStyleFn from '../../VisualStyleModel'
import type { CyNetwork } from '../CyNetwork'

const DEFAULT_NETWORK_NAME = 'Network'

/**
 * Names a new empty network: `Network`, or `Network <n>` with the first free
 * number from 1 when `existingNames` has that name already.
 */
export const suggestEmptyNetworkName = (
  existingNames: readonly string[],
): string => {
  const taken = new Set(existingNames)
  let name = DEFAULT_NETWORK_NAME
  for (let n = 1; taken.has(name); n++) {
    name = `${DEFAULT_NETWORK_NAME} ${n}`
  }
  return name
}

/**
 * A network with no elements. Its tables have the columns a SIF import
 * creates, so nodes and edges added by hand get a name.
 */
export const createEmptyCyNetwork = (id: IdType): CyNetwork => {
  const network = NetworkFn.createNetwork(id)
  return {
    network,
    nodeTable: TableFn.createTable(`${id}-nodes`, [
      { name: 'name', type: 'string' },
    ]),
    edgeTable: TableFn.createTable(`${id}-edges`, [
      { name: 'name', type: 'string' },
      { name: 'interaction', type: 'string' },
    ]),
    visualStyle: VisualStyleFn.createVisualStyle(),
    // Nothing to take a style from, so it is bound to Minimal (#1060)
    sourceHasStyle: false,
    networkViews: [ViewModelFn.createViewModel(network)],
    undoRedoStack: { undoStack: [], redoStack: [] },
  }
}
