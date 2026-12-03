import { Edge as CxEdge } from '../../CxModel/Cx2/CoreAspects/Edge'
import { Node as CxNode } from '../../CxModel/Cx2/CoreAspects/Node'
import { translateCXEdgeId } from '@/models/NetworkModel/impl/edgeIds'
import { IdType } from '@/models/IdType'
import type { Network } from '@/models/NetworkModel'
import { isEdgeId } from '@/models/NetworkModel/impl/edgeIds'
import { VisualPropertyValueType } from '../../VisualStyleModel'
import {
  EdgeVisualPropertyName,
  NetworkVisualPropertyName,
  NodeVisualPropertyName,
} from '../../VisualStyleModel/VisualPropertyName'
import { EdgeView } from '../EdgeView'
import { NetworkView } from '../NetworkView'
import { NodeView } from '../NodeView'

// Default view type (a node-link diagram)
export const DEF_VIEW_TYPE = 'nodeLink'

/**
 * Internal helper to create a NetworkView from prepared node and edge views
 */
const createNetworkViewFromViews = (
  id: IdType,
  nodeViews: Record<IdType, NodeView>,
  edgeViews: Record<IdType, EdgeView>,
): NetworkView => {
  return {
    id,
    nodeViews,
    edgeViews,
    selectedNodes: [],
    selectedEdges: [],
    values: new Map<NetworkVisualPropertyName, VisualPropertyValueType>(),
  }
}

/**
 * Creates a view model from a Network object.
 * All node positions default to (0, 0) and no z-coordinate is set.
 *
 * @param network - The network to create a view model for
 * @param id - Optional explicit ID for the view model. Defaults to network.id
 * @returns A new NetworkView instance
 */
export const createViewModel = (network: Network, id?: IdType): NetworkView => {
  const viewId = id ?? network.id
  const nodeViews: Record<IdType, NodeView> = {}
  const edgeViews: Record<IdType, EdgeView> = {}

  network.nodes.forEach((node) => {
    const values = new Map<NodeVisualPropertyName, VisualPropertyValueType>()
    nodeViews[node.id] = {
      id: node.id,
      x: 0,
      y: 0,
      values,
    }
  })

  network.edges.forEach((edge) => {
    edgeViews[edge.id] = {
      id: edge.id,
      values: new Map<EdgeVisualPropertyName, VisualPropertyValueType>(),
    }
  })

  return createNetworkViewFromViews(viewId, nodeViews, edgeViews)
}

// NOTE: createViewModelFromCX has been moved to CxModel/impl/converters/viewModelConverter.ts
// The function has been removed from here to centralize CX2 conversion logic
export const addNodeViewsToModel = (
  networkView: NetworkView,
  nodeViews: NodeView[],
): NetworkView => {
  nodeViews.forEach((nodeView) => {
    networkView.nodeViews[nodeView.id] = nodeView
  })
  return networkView
}

export const addEdgeViewsToModel = (
  networkView: NetworkView,
  edgeViews: EdgeView[],
): NetworkView => {
  edgeViews.forEach((edgeView) => {
    networkView.edgeViews[edgeView.id] = edgeView
  })
  return networkView
}

export const addNodeViewToModel = (
  networkView: NetworkView,
  node: CxNode,
): NetworkView => {
  const nodeView: NodeView = {
    id: node.id.toString(),
    x: node.x ?? 0,
    y: node.y ?? 0,
    values: new Map<NodeVisualPropertyName, VisualPropertyValueType>(),
  }

  if (node.z !== undefined) {
    nodeView.z = node.z
  }

  networkView.nodeViews[node.id.toString()] = nodeView

  return networkView
}

export const addEdgeViewToModel = (
  networkView: NetworkView,
  edge: CxEdge,
): NetworkView => {
  const translatedId = translateCXEdgeId(edge.id.toString())
  const edgeView: EdgeView = {
    id: translatedId,
    values: new Map<EdgeVisualPropertyName, VisualPropertyValueType>(),
  }

  networkView.edgeViews[translatedId] = edgeView

  return networkView
}

/**
 * Generate a new view ID for a network view
 */
export const getNetworkViewId = (
  newView: NetworkView,
  views: NetworkView[],
): IdType => {
  let { type } = newView
  const { id } = newView
  if (type === undefined) {
    type = DEF_VIEW_TYPE
  }
  const prefix = `${id}-${type}`
  const existingIds: string[] = []

  views.forEach((view: NetworkView) => {
    const viewId: string = view.viewId ?? ''
    if (viewId.startsWith(prefix)) {
      existingIds.push(viewId)
    }
  })

  return `${id}-${type}-${existingIds.length + 1}`
}

/**
 * Set selected nodes and edges exclusively (replaces existing selection)
 */
export const exclusiveSelect = (
  networkView: NetworkView,
  selectedNodes: IdType[],
  selectedEdges: IdType[],
): NetworkView => {
  return {
    ...networkView,
    selectedNodes,
    selectedEdges,
  }
}

/**
 * Toggle selection of nodes and edges
 */
export const toggleSelected = (
  networkView: NetworkView,
  eles: IdType[],
): NetworkView => {
  const selectedNodesSet = new Set(networkView.selectedNodes)
  const selectedEdgesSet = new Set(networkView.selectedEdges)

  const nodeEles = eles.filter((id) => !isEdgeId(id))
  const edgeEles = eles.filter((id) => isEdgeId(id))

  nodeEles.forEach((id) => {
    if (selectedNodesSet.has(id)) {
      selectedNodesSet.delete(id)
    } else {
      selectedNodesSet.add(id)
    }
  })

  edgeEles.forEach((id) => {
    if (selectedEdgesSet.has(id)) {
      selectedEdgesSet.delete(id)
    } else {
      selectedEdgesSet.add(id)
    }
  })

  return {
    ...networkView,
    selectedNodes: Array.from(selectedNodesSet),
    selectedEdges: Array.from(selectedEdgesSet),
  }
}

/**
 * Add nodes and edges to selection without removing existing
 */
export const additiveSelect = (
  networkView: NetworkView,
  eles: IdType[],
): NetworkView => {
  const selectedNodesSet = new Set(networkView.selectedNodes)
  const selectedEdgesSet = new Set(networkView.selectedEdges)

  for (let i = 0; i < eles.length; i++) {
    const eleId = eles[i]
    if (isEdgeId(eleId)) {
      selectedEdgesSet.add(eleId)
    } else {
      selectedNodesSet.add(eleId)
    }
  }

  return {
    ...networkView,
    selectedNodes: Array.from(selectedNodesSet),
    selectedEdges: Array.from(selectedEdgesSet),
  }
}

/**
 * Remove nodes and edges from selection without affecting others
 */
export const additiveUnselect = (
  networkView: NetworkView,
  eles: IdType[],
): NetworkView => {
  const selectedNodesSet = new Set(networkView.selectedNodes)
  const selectedEdgesSet = new Set(networkView.selectedEdges)

  for (let i = 0; i < eles.length; i++) {
    const eleId = eles[i]
    if (isEdgeId(eleId)) {
      selectedEdgesSet.delete(eleId)
    } else {
      selectedNodesSet.delete(eleId)
    }
  }

  return {
    ...networkView,
    selectedNodes: Array.from(selectedNodesSet),
    selectedEdges: Array.from(selectedEdgesSet),
  }
}

/**
 * Set the position of a node
 */
export const setNodePosition = (
  networkView: NetworkView,
  nodeId: IdType,
  position: [number, number, number?],
): NetworkView => {
  const nodeView: NodeView | undefined = networkView.nodeViews[nodeId]
  if (nodeView === null || nodeView === undefined) {
    return networkView
  }

  const newNodeView: NodeView = {
    ...nodeView,
    x: position[0],
    y: position[1],
  }

  if (position[2] !== undefined) {
    newNodeView.z = position[2]
  }

  return {
    ...networkView,
    nodeViews: {
      ...networkView.nodeViews,
      [nodeId]: newNodeView,
    },
  }
}

/**
 * Whether a value is a node position, `[x, y]` or `[x, y, z]` with every
 * coordinate a finite number. For positions that come from outside the store:
 * an app API call, or an undo entry read back from IndexedDB.
 *
 * Each index is read explicitly: every() skips the holes of a sparse array,
 * so `[, 0]` would pass and write an undefined coordinate.
 */
export const isNodePosition = (
  value: unknown,
): value is [number, number, number?] =>
  Array.isArray(value) &&
  (value.length === 2 || value.length === 3) &&
  Number.isFinite(value[0]) &&
  Number.isFinite(value[1]) &&
  (value.length === 2 || Number.isFinite(value[2]))

/**
 * Update multiple node positions
 */
export const updateNodePositions = (
  networkView: NetworkView,
  positions: Map<IdType, [number, number, number?]>,
): NetworkView => {
  const newNodeViews: Record<IdType, NodeView> = { ...networkView.nodeViews }

  Object.keys(newNodeViews).forEach((nodeId: IdType) => {
    const nodeView: NodeView = newNodeViews[nodeId]
    const newPosition: [number, number, number?] | undefined =
      positions.get(nodeId)
    if (newPosition !== undefined) {
      const updatedNodeView: NodeView = {
        ...nodeView,
        x: newPosition[0],
        y: newPosition[1],
      }
      if (newPosition[2] !== undefined) {
        updatedNodeView.z = newPosition[2]
      }
      newNodeViews[nodeId] = updatedNodeView
    }
  })

  return {
    ...networkView,
    nodeViews: newNodeViews,
  }
}

/**
 * Delete nodes and edges from the view
 */
export const deleteObjects = (
  networkView: NetworkView,
  ids: IdType[],
): NetworkView => {
  const newNodeViews: Record<IdType, NodeView> = { ...networkView.nodeViews }
  const newEdgeViews: Record<IdType, EdgeView> = { ...networkView.edgeViews }

  ids.forEach((id) => {
    if (newNodeViews[id] !== undefined) {
      delete newNodeViews[id]
    } else if (newEdgeViews[id] !== undefined) {
      delete newEdgeViews[id]
    }
  })

  // Deleted elements must not linger in the selection state
  const deletedIds = new Set(ids)

  return {
    ...networkView,
    nodeViews: newNodeViews,
    edgeViews: newEdgeViews,
    selectedNodes: networkView.selectedNodes.filter(
      (id) => !deletedIds.has(id),
    ),
    selectedEdges: networkView.selectedEdges.filter(
      (id) => !deletedIds.has(id),
    ),
  }
}

/**
 * Add a single node view
 */
export const addNodeViewDirect = (
  networkView: NetworkView,
  nodeView: NodeView,
): NetworkView => {
  return {
    ...networkView,
    nodeViews: {
      ...networkView.nodeViews,
      [nodeView.id]: nodeView,
    },
  }
}

/**
 * Add a node view with position
 *
 * @param networkView - The network view to add the node view to
 * @param nodeId - The ID of the node
 * @param position - The position [x, y, z?] of the node
 * @returns Updated network view with the new node view
 */
export const addNodeViewWithPosition = (
  networkView: NetworkView,
  nodeId: IdType,
  position: [number, number, number?],
): NetworkView => {
  const nodeView: NodeView = {
    id: nodeId,
    x: position[0],
    y: position[1],
    z: position[2],
    values: new Map(),
  }

  return addNodeViewDirect(networkView, nodeView)
}

/**
 * Add a single edge view
 */
export const addEdgeViewDirect = (
  networkView: NetworkView,
  edgeView: EdgeView,
): NetworkView => {
  return {
    ...networkView,
    edgeViews: {
      ...networkView.edgeViews,
      [edgeView.id]: edgeView,
    },
  }
}

/**
 * Delete node views
 */
export const deleteNodeViews = (
  networkView: NetworkView,
  nodeIds: IdType[],
): NetworkView => {
  const newNodeViews: Record<IdType, NodeView> = { ...networkView.nodeViews }

  nodeIds.forEach((id) => {
    delete newNodeViews[id]
  })

  return {
    ...networkView,
    nodeViews: newNodeViews,
  }
}

/**
 * Delete edge views
 */
export const deleteEdgeViews = (
  networkView: NetworkView,
  edgeIds: IdType[],
): NetworkView => {
  const newEdgeViews: Record<IdType, EdgeView> = { ...networkView.edgeViews }

  edgeIds.forEach((edgeId) => {
    delete newEdgeViews[edgeId]
  })

  return {
    ...networkView,
    edgeViews: newEdgeViews,
  }
}

const lacksValues = <T extends NodeView | EdgeView>(
  stored: Record<IdType, T>,
  computed: Record<IdType, T>,
): boolean => {
  for (const id in computed) {
    const view = stored[id]
    if (view === undefined || view.values.size === 0) return true
  }
  return false
}

/**
 * True when `stored` is missing computed values for an element `computed`
 * holds: a view loaded from IndexedDB, or an element added since the last
 * render. False when every element already has values, as after a delete.
 */
export const lacksComputedValues = (
  stored: NetworkView,
  computed: NetworkView,
): boolean =>
  lacksValues(stored.nodeViews, computed.nodeViews) ||
  lacksValues(stored.edgeViews, computed.edgeViews)

const carryValues = <T extends NodeView | EdgeView>(
  incoming: Record<IdType, T>,
  current: Record<IdType, T>,
): Record<IdType, T> | undefined => {
  let carried: Record<IdType, T> | undefined
  for (const id in incoming) {
    const view = incoming[id]
    const previous = current[id]
    if (view.values.size > 0 || previous === undefined) continue
    if (previous.values.size === 0) continue
    carried ??= { ...incoming }
    carried[id] = { ...view, values: previous.values }
  }
  return carried
}

/**
 * Give element views that arrive without computed values the values the
 * current view already holds.
 *
 * The `cyNetworkViews` row does not store per-element values; the renderer
 * computes them. A view read back from that row (cross-tab hydration, a reload
 * of an open network) would otherwise replace computed values with empty Maps
 * that no render recomputes until the style or a table changes.
 *
 * @returns `incoming` itself when no element needed values.
 */
export const carryComputedValues = (
  incoming: NetworkView,
  current: NetworkView,
): NetworkView => {
  const nodeViews = carryValues(incoming.nodeViews, current.nodeViews)
  const edgeViews = carryValues(incoming.edgeViews, current.edgeViews)
  if (nodeViews === undefined && edgeViews === undefined) {
    return incoming
  }
  return {
    ...incoming,
    nodeViews: nodeViews ?? incoming.nodeViews,
    edgeViews: edgeViews ?? incoming.edgeViews,
  }
}
