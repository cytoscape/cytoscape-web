import { IdType } from '../IdType'
import { Edge, Network } from '../NetworkModel'

export const UpdateEventType = {
  ADD: 'ADD',
  DELETE: 'DELETE',
} as const

export type UpdateEventType =
  (typeof UpdateEventType)[keyof typeof UpdateEventType]

export interface NetworkUpdatedEvent {
  networkId: IdType // Last modified network ID
  type: UpdateEventType // Type of modification, add or delete
  payload: IdType[] // List of node/edge IDs updated
}

export interface NetworkState {
  networks: Map<IdType, Network>
  // Will be set by this store when a network topology is updated
  lastUpdated?: NetworkUpdatedEvent

  /**
   * Monotonic counter per network, incremented whenever subscribers need to
   * re-snapshot membership (network add/delete and topology mutations).
   *
   * Networks are cytoscape-backed and mutate in place, so
   * `networks.set(id, network)` re-stores a reference that is already there.
   * Immer treats that as no change, `networks` keeps its identity, and
   * subscribers selecting `networks` never run. This counter is the value
   * that does change, so subscribers have something to select on.
   * Subscribers must keep their own snapshot of the previous topology —
   * the Network object cannot be diffed against itself.
   */
  topologyVersions: Map<IdType, number>

  /**
   * Networks created in this tab and not drawn yet: they are saved first.
   *
   * Drawing a large network keeps the main thread busy for seconds, and
   * nothing is written meanwhile: a tab reloaded or closed then loses a
   * network that exists nowhere else (#1141). `useFirstSave` saves a network
   * listed here when it is about to be drawn, and takes it off the list.
   */
  awaitingFirstSave: Set<IdType>
}

export interface AddNetworkOptions {
  /**
   * The network was read from IndexedDB or NDEx, so it can be read again and
   * need not be saved before it is drawn. Any other network is new.
   */
  isStored?: boolean
}

/**
 * Actions to mutate (update) network topology
 */
export interface NetworkUpdateActions {
  // Add node(s) to a network
  addNode: (networkId: IdType, nodeId: IdType) => void
  addNodes: (networkId: IdType, nodeIds: IdType[]) => void

  addNodesAndEdges: (networkId: IdType, nodes: IdType[], edges: Edge[]) => void

  // Add edge(s) to a network
  addEdge: (networkId: IdType, id: IdType, s: IdType, t: IdType) => void
  addEdges: (networkId: IdType, edges: Edge[]) => void

  // Delete nodes and edges from a network

  /**
   * Delete nodes and all edges connected to them
   *
   * @param networkId ID of the network to delete nodes from
   * @param nodeIds List of node IDs to be deleted
   * @returns List of deleted Edge objects connected to the deleted nodes. (Node IDs are not returned.)
   *
   * @description This function will delete the nodes and all edges connected to them.
   *
   */
  deleteNodes: (networkId: IdType, nodeIds: IdType[]) => Edge[]
  deleteEdges: (networkId: IdType, edgeIds: IdType[]) => void
  moveEdge: (
    networkId: IdType,
    edgeId: IdType,
    newSourceId: IdType,
    newTargetId: IdType,
  ) => { oldSourceId: IdType; oldTargetId: IdType }
}

/**
 * Actions to add/delete networks from the store
 */
export interface NetworkActions {
  // Add a network. A new one is listed in `awaitingFirstSave`
  add: (network: Network, options?: AddNetworkOptions) => void

  // Take a network off `awaitingFirstSave`: it may be drawn
  firstSaveDone: (networkId: IdType) => void

  // Delete a network
  delete: (networkId: IdType) => void

  setNetwork: (networkId: IdType, network: Network) => void

  // Delete all networks from the store
  deleteAll: () => void
}

export type NetworkStore = NetworkState & NetworkActions & NetworkUpdateActions
