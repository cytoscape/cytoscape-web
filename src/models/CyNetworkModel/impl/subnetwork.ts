/**
 * Building a new network from the selection of an existing one — the model
 * side of Data → New Network → From Selected Nodes, All Edges / Selected
 * Edges (#1056). It mirrors Cytoscape Desktop's
 * `NewNetworkSelectedNodesOnlyTask` and `NewNetworkSelectedNodesEdgesTask`.
 */
import type { IdType } from '../../IdType'
import type { Edge, Network } from '../../NetworkModel'
import type { AttributeName, Table, ValueType } from '../../TableModel'
import type { EdgeView, NetworkView, NodeView } from '../../ViewModel'
import type {
  NamedVisualStyle,
  VisualProperty,
  VisualPropertyValueType,
  VisualStyle,
  VisualStyleSet,
} from '../../VisualStyleModel'
import { VisualPropertyGroup } from '../../VisualStyleModel/VisualPropertyGroup'
import type { CyNetwork } from '../CyNetwork'

/** Which edges join the selected nodes in the new network. */
export const SubnetworkEdgeMode = {
  /** Every edge whose source and target are both kept. */
  AllEdges: 'allEdges',
  /** Only the selected edges; their endpoints are kept too. */
  SelectedEdges: 'selectedEdges',
} as const

export type SubnetworkEdgeMode =
  (typeof SubnetworkEdgeMode)[keyof typeof SubnetworkEdgeMode]

/** The nodes and edges of the new network, in the source network's order. */
export interface SubnetworkElements {
  readonly nodeIds: IdType[]
  readonly edgeIds: IdType[]
}

/**
 * Works out which elements go into the new network.
 *
 * - `AllEdges`: the selected nodes, and every edge (self-loops and parallel
 *   edges included) whose source and target are both selected. The edge
 *   selection is ignored.
 * - `SelectedEdges`: the selected nodes plus the endpoints of the selected
 *   edges, and only the selected edges — as Cytoscape Desktop does, so a
 *   selection of edges alone is enough.
 *
 * Ids not in the network are ignored, and the result follows the network's
 * own order, so a stale or tampered selection cannot add elements.
 */
export const getSubnetworkElements = (
  network: Network,
  selectedNodeIds: readonly IdType[],
  selectedEdgeIds: readonly IdType[],
  mode: SubnetworkEdgeMode,
): SubnetworkElements => {
  const nodeSet = new Set<IdType>(selectedNodeIds)
  let keepEdge: (edge: Edge) => boolean

  if (mode === SubnetworkEdgeMode.SelectedEdges) {
    const edgeSet = new Set<IdType>(selectedEdgeIds)
    const selectedEdges = network.edges.filter((edge) => edgeSet.has(edge.id))
    for (const edge of selectedEdges) {
      nodeSet.add(edge.s)
      nodeSet.add(edge.t)
    }
    keepEdge = (edge) => edgeSet.has(edge.id)
  } else {
    keepEdge = (edge) => nodeSet.has(edge.s) && nodeSet.has(edge.t)
  }

  const nodeIds = network.nodes
    .filter((node) => nodeSet.has(node.id))
    .map((node) => node.id)
  if (nodeIds.length === 0) {
    return { nodeIds: [], edgeIds: [] }
  }
  const edgeIds = network.edges.filter(keepEdge).map((edge) => edge.id)
  return { nodeIds, edgeIds }
}

const filterRecord = <T>(
  record: Record<IdType, T>,
  ids: readonly IdType[],
): Record<IdType, T> => {
  // A null-prototype object: element ids are data, and an id such as
  // `__proto__` must stay an ordinary key.
  const result: Record<IdType, T> = Object.create(null)
  for (const id of ids) {
    if (Object.prototype.hasOwnProperty.call(record, id)) {
      result[id] = record[id]
    }
  }
  return result
}

const filterTable = (table: Table, ids: readonly IdType[]): Table => {
  const rows = new Map<IdType, Record<AttributeName, ValueType>>()
  for (const id of ids) {
    const row = table.rows.get(id)
    if (row !== undefined) {
      rows.set(id, { ...row })
    }
  }
  return { id: table.id, columns: [...table.columns], rows }
}

const filterVisualStyle = (
  style: VisualStyle,
  nodeIds: ReadonlySet<IdType>,
  edgeIds: ReadonlySet<IdType>,
): VisualStyle => {
  const result = {} as Record<string, VisualProperty<VisualPropertyValueType>>
  for (const [name, vp] of Object.entries(style) as Array<
    [string, VisualProperty<VisualPropertyValueType>]
  >) {
    const keep =
      vp.group === VisualPropertyGroup.Node
        ? nodeIds
        : vp.group === VisualPropertyGroup.Edge
          ? edgeIds
          : undefined
    const bypassMap = new Map<IdType, VisualPropertyValueType>()
    vp.bypassMap.forEach((value, id) => {
      if (keep === undefined || keep.has(id)) {
        bypassMap.set(id, value)
      }
    })
    result[name] = { ...vp, bypassMap }
  }
  return result as VisualStyle
}

const filterView = (
  view: NetworkView,
  newNetworkId: IdType,
  elements: SubnetworkElements,
): NetworkView => ({
  ...view,
  id: newNetworkId,
  // The store generates a view id for the new network.
  viewId: undefined,
  nodeViews: filterRecord<NodeView>(view.nodeViews, elements.nodeIds),
  edgeViews: filterRecord<EdgeView>(view.edgeViews, elements.edgeIds),
  // Cytoscape Desktop also starts the new network with nothing selected.
  selectedNodes: [],
  selectedEdges: [],
})

/**
 * Returns a copy of `source` holding only `elements`, under `newNetworkId`:
 * topology, table rows (all columns), node positions, and the bypasses of the
 * kept elements in every named visual style. The source is not changed.
 *
 * Opaque aspects are dropped: their content is unknown to Cytoscape Web, and
 * it may name nodes or edges that the new network does not have.
 */
export const extractSubnetwork = (
  source: CyNetwork,
  newNetworkId: IdType,
  elements: SubnetworkElements,
): CyNetwork => {
  const nodeSet = new Set(elements.nodeIds)
  const edgeSet = new Set(elements.edgeIds)
  const filterStyle = (style: VisualStyle): VisualStyle =>
    filterVisualStyle(style, nodeSet, edgeSet)

  const network: Network = {
    id: newNetworkId,
    nodes: source.network.nodes
      .filter((node) => nodeSet.has(node.id))
      .map((node) => ({ id: node.id })),
    edges: source.network.edges
      .filter((edge) => edgeSet.has(edge.id))
      .map((edge) => ({ id: edge.id, s: edge.s, t: edge.t })),
  }

  let visualStyleSet: VisualStyleSet | undefined
  if (source.visualStyleSet !== undefined) {
    const styles: Record<IdType, NamedVisualStyle> = {}
    for (const [id, named] of Object.entries(source.visualStyleSet.styles)) {
      styles[id] = { ...named, visualStyle: filterStyle(named.visualStyle) }
    }
    visualStyleSet = {
      activeStyleId: source.visualStyleSet.activeStyleId,
      styles,
    }
  }

  return {
    network,
    networkAttributes:
      source.networkAttributes !== undefined
        ? {
            id: newNetworkId,
            attributes: { ...source.networkAttributes.attributes },
          }
        : undefined,
    nodeTable: filterTable(source.nodeTable, elements.nodeIds),
    edgeTable: filterTable(source.edgeTable, elements.edgeIds),
    visualStyle: filterStyle(source.visualStyle),
    visualStyleSet,
    networkViews: source.networkViews.map((view) =>
      filterView(view, newNetworkId, elements),
    ),
    visualStyleOptions: source.visualStyleOptions,
    otherAspects: undefined,
    undoRedoStack: { undoStack: [], redoStack: [] },
  }
}

const DEFAULT_NETWORK_NAME = 'Network'

/**
 * Names the new network as Cytoscape Desktop does
 * (`CyNetworkNaming.getSuggestedSubnetworkTitle`): `<source>(n)`, with `n`
 * one past a numeric suffix the source name already has, then raised until
 * no network in `existingNames` has that name.
 */
export const suggestSubnetworkName = (
  sourceName: string,
  existingNames: readonly string[],
): string => {
  let base = sourceName === '' ? DEFAULT_NETWORK_NAME : sourceName
  // BigInt: the suffix can be any length, and a Number counter stops
  // advancing at 2^53, so a taken name there would loop forever.
  let start = 0n

  // Parsed by hand rather than with a regular expression: the name is
  // user-controlled.
  if (base.endsWith(')')) {
    const open = base.lastIndexOf('(')
    const digits = open >= 0 ? base.slice(open + 1, -1) : ''
    let allDigits = digits.length > 0
    for (const ch of digits) {
      if (ch < '0' || ch > '9') {
        allDigits = false
        break
      }
    }
    if (allDigits) {
      base = base.slice(0, open)
      start = BigInt(digits)
    }
  }

  const taken = new Set(existingNames)
  for (let i = start + 1n; ; i++) {
    const candidate = `${base}(${i})`
    if (!taken.has(candidate)) {
      return candidate
    }
  }
}
