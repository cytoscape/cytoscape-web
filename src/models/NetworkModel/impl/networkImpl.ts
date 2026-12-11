import { logModel } from '../../../debug'
import { IdType } from '../../IdType'
import { AttributeName, ValueType } from '../../TableModel'
import { Edge, Network, Node } from '..'

/**
 * Elements removed by `deleteNodes` or `deleteEdges`.
 *
 * `deletedEdges` holds every removed edge with the endpoints it had, once
 * each, including the edges `deleteNodes` removed because they touched a
 * deleted node. Undo re-adds them from this.
 */
export interface DeletedElements {
  readonly deletedNodeIds: IdType[]
  readonly deletedEdges: Edge[]
}

/**
 * Graph topology only: node ids and edges. Attributes live in the tables.
 *
 * Nodes and edges are kept in insertion order. Each node indexes the ids of
 * its outgoing and incoming edges, so the graph queries below cost the
 * degree of the nodes they visit, not the size of the network.
 *
 * Mutations happen in place through the `NetworkFn` functions, and the
 * object identity never changes. To detect a topology change, read
 * `NetworkStore.topologyVersions`.
 */
class NetworkImpl implements Network {
  readonly id: IdType

  readonly nodeMap = new Map<IdType, Node>()
  readonly edgeMap = new Map<IdType, Edge>()
  // Edge ids by source node and by target node. A self-loop is in both.
  readonly outEdges = new Map<IdType, Set<IdType>>()
  readonly inEdges = new Map<IdType, Set<IdType>>()

  // The arrays `nodes` and `edges` hand out, rebuilt after a mutation.
  // Never mutated after creation: a caller may hold one across a mutation.
  private nodeList: Node[] | undefined
  private edgeList: Edge[] | undefined

  constructor(id: IdType) {
    this.id = id
  }

  get nodes(): Node[] {
    this.nodeList ??= [...this.nodeMap.values()]
    return this.nodeList
  }

  get edges(): Edge[] {
    this.edgeList ??= [...this.edgeMap.values()]
    return this.edgeList
  }

  nodesChanged(): void {
    this.nodeList = undefined
  }

  edgesChanged(): void {
    this.edgeList = undefined
  }
}

const impl = (network: Network): NetworkImpl => network as NetworkImpl

const EMPTY: ReadonlySet<IdType> = new Set()

const link = (
  index: Map<IdType, Set<IdType>>,
  nodeId: IdType,
  edgeId: IdType,
): void => {
  const ids = index.get(nodeId)
  if (ids === undefined) index.set(nodeId, new Set([edgeId]))
  else ids.add(edgeId)
}

const unlink = (
  index: Map<IdType, Set<IdType>>,
  nodeId: IdType,
  edgeId: IdType,
): void => {
  const ids = index.get(nodeId)
  if (ids === undefined) return
  ids.delete(edgeId)
  if (ids.size === 0) index.delete(nodeId)
}

const isElementId = (net: NetworkImpl, id: IdType): boolean =>
  net.nodeMap.has(id) || net.edgeMap.has(id)

/**
 *
 * @param id Create an empty network
 * @returns Network instance
 */
export const createNetwork = (id: IdType): Network => new NetworkImpl(id)

export { isEdgeId, translateCXEdgeId, translateEdgeIdToCX } from './edgeIds'

/**
 * Build the implementation from a plain `{ id, nodes, edges }` network,
 * such as the one stored in IndexedDB.
 */
export const networkModelToImplNetwork = (network: Network): Network =>
  createNetworkFromLists(network.id, network.nodes, network.edges)

export const createNetworkFromLists = (
  id: IdType,
  nodes: Node[],
  edges: Edge[],
): Network => {
  const network: Network = new NetworkImpl(id)
  addNodes(
    network,
    nodes.map((node) => node.id),
  )
  addEdges(network, edges)
  return network
}

/**
 *
 * @param network
 * @param nodeId
 * @returns
 */
export const addNode = (network: Network, nodeId: IdType): Network =>
  addNodes(network, [nodeId])

/**
 * Add nodes. An id already used by a node or an edge is skipped with a
 * warning, as Cytoscape.js did.
 */
export const addNodes = (network: Network, nodeIds: IdType[]): Network => {
  const net = impl(network)
  let added = false
  for (const nodeId of nodeIds) {
    if (isElementId(net, nodeId)) {
      logModel.warn(
        `[addNodes] element ${nodeId} already exists in network ${net.id}`,
      )
      continue
    }
    net.nodeMap.set(nodeId, { id: nodeId })
    added = true
  }
  if (added) net.nodesChanged()
  return network
}

/**
 * Remove nodes and every edge touching them. Ids not in the network are
 * ignored.
 */
export const deleteNodes = (
  network: Network,
  nodeIds: IdType[],
): DeletedElements => {
  const net = impl(network)
  const deletedNodeIds: IdType[] = []
  const deletedEdges: Edge[] = []
  for (const nodeId of nodeIds) {
    if (!net.nodeMap.has(nodeId)) continue
    for (const edgeId of [
      ...(net.outEdges.get(nodeId) ?? EMPTY),
      ...(net.inEdges.get(nodeId) ?? EMPTY),
    ]) {
      const edge = removeEdge(net, edgeId)
      if (edge !== undefined) deletedEdges.push(edge)
    }
    net.nodeMap.delete(nodeId)
    deletedNodeIds.push(nodeId)
  }
  if (deletedNodeIds.length > 0) net.nodesChanged()
  if (deletedEdges.length > 0) net.edgesChanged()
  return { deletedNodeIds, deletedEdges }
}

export const addEdge = (network: Network, edge: Edge): Network =>
  addEdges(network, [edge])

/**
 * Add edges. Throws, adding none, when an edge names a source or target that
 * is not in the network. An id already used by a node or an edge is skipped
 * with a warning, as Cytoscape.js did.
 */
export const addEdges = (network: Network, edges: Edge[]): Network => {
  const net = impl(network)
  for (const edge of edges) {
    if (!net.nodeMap.has(edge.s)) {
      throw new Error(
        `Can not create edge \`${edge.id}\` with nonexistent source \`${edge.s}\``,
      )
    }
    if (!net.nodeMap.has(edge.t)) {
      throw new Error(
        `Can not create edge \`${edge.id}\` with nonexistent target \`${edge.t}\``,
      )
    }
  }
  let added = false
  for (const { id, s, t } of edges) {
    if (isElementId(net, id)) {
      logModel.warn(
        `[addEdges] element ${id} already exists in network ${net.id}`,
      )
      continue
    }
    net.edgeMap.set(id, { id, s, t })
    link(net.outEdges, s, id)
    link(net.inEdges, t, id)
    added = true
  }
  if (added) net.edgesChanged()
  return network
}

const removeEdge = (net: NetworkImpl, edgeId: IdType): Edge | undefined => {
  const edge = net.edgeMap.get(edgeId)
  if (edge === undefined) return undefined
  net.edgeMap.delete(edgeId)
  unlink(net.outEdges, edge.s, edgeId)
  unlink(net.inEdges, edge.t, edgeId)
  return edge
}

/**
 * Remove edges. Ids not in the network are ignored.
 */
export const deleteEdges = (
  network: Network,
  edgeIds: IdType[],
): DeletedElements => {
  const net = impl(network)
  const deletedEdges: Edge[] = []
  for (const edgeId of edgeIds) {
    const edge = removeEdge(net, edgeId)
    if (edge !== undefined) deletedEdges.push(edge)
  }
  if (deletedEdges.length > 0) net.edgesChanged()
  return { deletedNodeIds: [], deletedEdges }
}

export const addNodeRow = (
  network: Network,
  newNodeId: IdType,
  _row?: Record<AttributeName, ValueType>,
): Network => addNode(network, newNodeId)

export const addNodesWithRows = (
  network: Network,
  nodes:
    | [Node, Record<AttributeName, ValueType>?]
    | Array<[Node, Record<AttributeName, ValueType>?]>,
): Network => {
  if (!Array.isArray(nodes)) {
    // Add single node
    addNode(network, (nodes[0] as Node).id)
  }
  return network
}

/**
 * Move an edge to new source/target endpoints, preserving the edge ID and
 * its position in `network.edges`.
 *
 * @param network The network containing the edge
 * @param edgeId The ID of the edge to move
 * @param newSourceId The new source node ID
 * @param newTargetId The new target node ID
 * @returns The old source and target IDs before the move
 */
export const moveEdge = (
  network: Network,
  edgeId: IdType,
  newSourceId: IdType,
  newTargetId: IdType,
): { oldSourceId: IdType; oldTargetId: IdType } => {
  const net = impl(network)
  const edge = net.edgeMap.get(edgeId)

  if (edge === undefined) {
    throw new Error(`Edge ${edgeId} not found in network ${network.id}`)
  }
  if (!net.nodeMap.has(newSourceId)) {
    throw new Error(
      `Source node ${newSourceId} not found in network ${network.id}`,
    )
  }
  if (!net.nodeMap.has(newTargetId)) {
    throw new Error(
      `Target node ${newTargetId} not found in network ${network.id}`,
    )
  }

  const { s: oldSourceId, t: oldTargetId } = edge
  unlink(net.outEdges, oldSourceId, edgeId)
  unlink(net.inEdges, oldTargetId, edgeId)
  // A new object, so lists and deleted-element records handed out earlier
  // keep the old endpoints. Map.set on an existing key keeps its position.
  net.edgeMap.set(edgeId, { id: edgeId, s: newSourceId, t: newTargetId })
  link(net.outEdges, newSourceId, edgeId)
  link(net.inEdges, newTargetId, edgeId)
  net.edgesChanged()

  return { oldSourceId, oldTargetId }
}

// ── Graph queries ───────────────────────────────────────────────────────────
//
// Semantics follow the Cytoscape.js collection methods they replace
// (`connectedEdges`, `neighborhood`, `outgoers`, `incomers`, `successors`,
// `predecessors`, `roots`, `leaves`). A node id not in the network yields an
// empty result. Order is not part of the contract.

export const hasNode = (network: Network, nodeId: IdType): boolean =>
  impl(network).nodeMap.has(nodeId)

export const getEdge = (network: Network, edgeId: IdType): Edge | undefined =>
  impl(network).edgeMap.get(edgeId)

const edgesOf = (
  net: NetworkImpl,
  index: Map<IdType, Set<IdType>>,
  nodeId: IdType,
): Edge[] => {
  const ids = index.get(nodeId)
  if (ids === undefined) return []
  const edges: Edge[] = []
  for (const id of ids) {
    const edge = net.edgeMap.get(id)
    if (edge !== undefined) edges.push(edge)
  }
  return edges
}

/** Edges with the node as source or target; a self-loop is listed once. */
export const getConnectedEdges = (
  network: Network,
  nodeId: IdType,
): Edge[] => {
  const net = impl(network)
  const outgoing = edgesOf(net, net.outEdges, nodeId)
  const incoming = edgesOf(net, net.inEdges, nodeId).filter(
    (edge) => edge.s !== nodeId,
  )
  return [...outgoing, ...incoming]
}

/**
 * Nodes one edge away in either direction, once each. A node with a
 * self-loop is its own neighbor.
 */
export const getConnectedNodes = (
  network: Network,
  nodeId: IdType,
): IdType[] => {
  const neighbors = new Set<IdType>()
  for (const edge of getConnectedEdges(network, nodeId)) {
    neighbors.add(edge.s === nodeId ? edge.t : edge.s)
  }
  return [...neighbors]
}

const oneHop = (
  network: Network,
  nodeId: IdType,
  direction: 'out' | 'in',
): { nodeIds: IdType[]; edgeIds: IdType[] } => {
  const net = impl(network)
  const edges = edgesOf(
    net,
    direction === 'out' ? net.outEdges : net.inEdges,
    nodeId,
  )
  const nodeIds = new Set<IdType>()
  for (const edge of edges) nodeIds.add(direction === 'out' ? edge.t : edge.s)
  return { nodeIds: [...nodeIds], edgeIds: edges.map((edge) => edge.id) }
}

/** Targets of the node's outgoing edges, and those edges. */
export const getOutgoers = (
  network: Network,
  nodeId: IdType,
): { nodeIds: IdType[]; edgeIds: IdType[] } => oneHop(network, nodeId, 'out')

/** Sources of the node's incoming edges, and those edges. */
export const getIncomers = (
  network: Network,
  nodeId: IdType,
): { nodeIds: IdType[]; edgeIds: IdType[] } => oneHop(network, nodeId, 'in')

const allHops = (
  network: Network,
  nodeId: IdType,
  direction: 'out' | 'in',
): IdType[] => {
  const net = impl(network)
  const index = direction === 'out' ? net.outEdges : net.inEdges
  const seen = new Set<IdType>()
  const queue: IdType[] = [nodeId]
  for (let i = 0; i < queue.length; i++) {
    for (const edge of edgesOf(net, index, queue[i])) {
      const next = direction === 'out' ? edge.t : edge.s
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return [...seen]
}

/**
 * Every node reachable along outgoing edges. Includes the start node when a
 * cycle or self-loop leads back to it.
 */
export const getSuccessors = (network: Network, nodeId: IdType): IdType[] =>
  allHops(network, nodeId, 'out')

/**
 * Every node that reaches this one along outgoing edges. Includes the start
 * node when a cycle or self-loop leads back to it.
 */
export const getPredecessors = (network: Network, nodeId: IdType): IdType[] =>
  allHops(network, nodeId, 'in')

const hasNonLoopEdge = (
  net: NetworkImpl,
  index: Map<IdType, Set<IdType>>,
  nodeId: IdType,
): boolean =>
  edgesOf(net, index, nodeId).some((edge) => edge.s !== edge.t)

/** Nodes with no incoming edge from another node; self-loops do not count. */
export const getRoots = (network: Network): IdType[] => {
  const net = impl(network)
  return [...net.nodeMap.keys()].filter(
    (nodeId) => !hasNonLoopEdge(net, net.inEdges, nodeId),
  )
}

/** Nodes with no outgoing edge to another node; self-loops do not count. */
export const getLeaves = (network: Network): IdType[] => {
  const net = impl(network)
  return [...net.nodeMap.keys()].filter(
    (nodeId) => !hasNonLoopEdge(net, net.outEdges, nodeId),
  )
}
