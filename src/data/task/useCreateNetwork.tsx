/**
 * @deprecated The Module Federation exposure of this hook (cyweb/CreateNetwork) is deprecated for external apps.
 * This hook is still used internally by the host application — it is NOT being removed.
 * External apps should use `cyweb/NetworkApi` (`useNetworkApi`) instead of importing this hook directly.
 * This cyweb/CreateNetwork Module Federation export will be removed after 2 release cycles.
 */
import { useCallback } from 'react'
import { v4 as uuidv4 } from 'uuid'

import { IdType } from '../../models'
import { CyNetwork } from '../../models/CyNetworkModel'
import NetworkFn, {
  Edge,
  Network,
  NetworkAttributes,
  Node,
} from '../../models/NetworkModel'
import { NetworkSummary } from '../../models/NetworkSummaryModel'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { NetworkStore } from '../../models/StoreModel/NetworkStoreModel'
import {
  TableRecord,
  TableStore,
} from '../../models/StoreModel/TableStoreModel'
import TableFn, {
  AttributeName,
  Table,
  ValueType,
} from '../../models/TableModel'
import { createViewModel } from '../../models/ViewModel/impl/viewModelImpl'
import VisualStyleFn, { VisualStyle } from '../../models/VisualStyleModel'
import { useNetworkStore } from '../hooks/stores/NetworkStore'
import { useNetworkSummaryStore } from '../hooks/stores/NetworkSummaryStore'
import { useTableStore } from '../hooks/stores/TableStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'
import { bindFallbackStyle } from '../hooks/stores/registerNetworkStyle'
import { useVisualStyleStore } from '../hooks/stores/VisualStyleStore'

const toNode = (id: IdType): Node => {
  return {
    id,
  }
}

const toEdge = (edge: [IdType, IdType], index: number): Edge => {
  return {
    id: 'e' + index,
    s: edge[0],
    t: edge[1],
  }
}

const createNodeIdMap = (nodeIdSet: Set<IdType>): Map<IdType, IdType> => {
  const idMap = new Map<string, IdType>()
  let nodeCount = 0
  nodeIdSet.forEach((id: IdType) => {
    idMap.set(id, nodeCount.toString())
    nodeCount++
  })
  return idMap
}

/**
 * Create a network object from the given edge list
 *
 * @param edgeList List of edges in the form of [source, target, edge type?]
 *
 * @returns Network object
 */
export const createNetworkFromEdgeList = (
  edgeList: Array<[IdType, IdType, string?]>,
  nodeIdMap: Map<IdType, IdType>,
): Network => {
  // Generate a new UUID for the network
  const id: IdType = uuidv4()

  const nodes: Node[] = Array.from(nodeIdMap.values()).map(toNode)

  let edgeIndex = 0
  const edges: Edge[] = edgeList.map(
    (edge: [IdType, IdType, string?]): Edge => {
      const sourceId = nodeIdMap.get(edge[0])
      const targetId = nodeIdMap.get(edge[1])
      if (sourceId && targetId) {
        return toEdge([sourceId, targetId], edgeIndex++)
      } else {
        // Skip the edge if source or target is not found
        throw new Error(`Node not found for edge: ${edge}`)
      }
    },
  )
  return NetworkFn.createNetworkFromLists(id, nodes, edges)
}

/**
 * Create a table data object for the given network
 *  with minimal columns (e.g., name for nodes, interaction for edges)
 *
 * @param network
 * @returns
 */
const createTableData = (
  network: Network,
  nodeIdMap: Map<IdType, IdType>,
): TableRecord => {
  const networkId: IdType = network.id
  const nodeTableData = new Map<IdType, Record<AttributeName, ValueType>>()
  const edgeTableData = new Map<IdType, Record<AttributeName, ValueType>>()
  const nodeNames = Array.from(nodeIdMap.keys())
  nodeNames.forEach((nodeName: string) => {
    const nodeId = nodeIdMap.get(nodeName)
    if (nodeId) {
      nodeTableData.set(nodeId, { name: nodeName })
    }
  })

  // Add base columns (e.g., name)
  const nodeTable: Table = TableFn.createTable(
    networkId,
    [{ name: 'name', type: 'string' }],
    nodeTableData,
  )
  const edgeTable: Table = TableFn.createTable(networkId, [], edgeTableData)

  return { nodeTable, edgeTable }
}

/**
 * Create a complete network object with view and style for the given network
 *
 * @param network
 *
 * @returns CyNetwork object
 */
const createViewForNetwork = (
  network: Network,
  nodeIdMap: Map<IdType, IdType>,
): CyNetwork => {
  const networkId: IdType = network.id
  const networkView = createViewModel(network)
  const { nodeTable, edgeTable } = createTableData(network, nodeIdMap)
  const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
  const networkAttributes: NetworkAttributes = {
    id: networkId,
    attributes: {},
  }
  const undoRedoStack = {
    undoStack: [],
    redoStack: [],
  }

  const cyNetwork: CyNetwork = {
    network,
    nodeTable,
    edgeTable,
    visualStyle,
    networkViews: [networkView],
    networkAttributes,
    undoRedoStack,
  }

  return cyNetwork
}

interface CreateNetworkProps {
  name: string
  description?: string
  edgeList: Array<[IdType, IdType, string?]>
}

/**
 * Return a function to create a network with view and style
 * for the given edge list.
 *
 * Network-unique IDs will be assigned to nodes and edges
 * automatically and values in the edge list will be used as
 * names for nodes and interactions for edges.
 *
 * After network creation, tables keeps the map of IDs to names.
 *
 */
export const useCreateNetwork = (): (({
  name,
  description,
  edgeList,
}: CreateNetworkProps) => CyNetwork) => {
  const addNetwork = useNetworkStore((state: NetworkStore) => state.add)
  const addTable = useTableStore((state: TableStore) => state.add)
  const addViewModel = useViewModelStore((state) => state.add)
  const addSummary = useNetworkSummaryStore((state) => state.add)

  const createNetwork = useCallback(
    ({ name, description, edgeList }: CreateNetworkProps) => {
      // Replace original IDs with integer-based IDs
      // Get unique nodes from the edge list
      const nodeSet = new Set<IdType>(
        edgeList.flatMap((edge) => [edge[0], edge[1]]),
      )
      const nodeIdMap: Map<IdType, IdType> = createNodeIdMap(nodeSet)

      // Create a simple network object from source-target edge list
      const network: Network = createNetworkFromEdgeList(edgeList, nodeIdMap)

      // Add all required objects to the network
      const cyNetwork: CyNetwork = createViewForNetwork(network, nodeIdMap)
      const summary: NetworkSummary = createNetworkSummary({
        networkId: network.id,
        name: name || `CyWeb Network (${network.id})`,
        description,
        nodeCount: network.nodes.length,
        edgeCount: network.edges.length,
      })

      addNetwork(network)
      // An edge list has no style: Minimal, which already labels nodes by the
      // `name` column (#1060). Editing it here would restyle every network
      // that uses Minimal.
      bindFallbackStyle(network.id)
      addTable(network.id, cyNetwork.nodeTable, cyNetwork.edgeTable)
      addViewModel(network.id, cyNetwork.networkViews[0])
      addSummary(network.id, summary)

      // The network draws with Minimal, not the default style the model
      // helper built: hand back what it actually uses.
      return {
        ...cyNetwork,
        visualStyle:
          useVisualStyleStore.getState().visualStyles[network.id] ??
          cyNetwork.visualStyle,
      }
    },
    [addNetwork, addTable, addViewModel, addSummary],
  )

  return createNetwork
}
