/**
 * Builds the tiny graph a style thumbnail is rendered on.
 *
 * Pure model-layer code: no React, no Zustand, no cytoscape. The rendering
 * half lives in renderStylePreview.ts, which is where the DOM dependency is
 * confined so this file stays unit-testable.
 *
 * The graph is built from the STYLE ALONE, never from a network: a triangle of
 * three nodes and three edges. Thumbnails used to sample up to 8 nodes of the
 * network being viewed; on any real network those nodes came out too small to
 * see, and the picture showed the network as much as the style. A triangle,
 * rather than two nodes joined by parallel edges, because parallel edges are
 * not how most networks look (#1094).
 *
 * Cytoscape Desktop draws a fixed graph too, but only with default values, so
 * styles that differ in their mappings look the same. Here the table cells are
 * made up from the style's own Discrete and Continuous mappings, so a few
 * mapped values show. Nodes 1, 2 and 3, and edges 1, 2 and 3, get:
 *
 * - Discrete: the first, middle (lower middle for an even count) and last key.
 *   With fewer than three keys, the first elements get a key each and the rest
 *   no cell, so they draw the mapping default.
 * - Continuous: the minimum, the midpoint (rounded for an integer column) and
 *   the maximum.
 *
 * Passthrough mappings would need real data, so {@link toPreviewStyle} removes
 * them. A Node Label passthrough becomes a bypass on every node instead, with
 * made-up text ("Node A", "Node B"... for a string column): a style can
 * identify nodes by their label alone, with no shape, and without one the
 * thumbnail would show edges linking nothing. The label only has to show its
 * font, size and color, so its text never comes from the column, whose values
 * (another mapping's keys) can be long enough to zoom the thumbnail out until
 * the nodes are tiny again. Edge labels are not shown at all, whether set by
 * the default or a mapping: in a thumbnail this small they are clutter, and
 * Cytoscape Desktop does not preview them either.
 */
import { IdType } from '../../../../models/IdType'
import NetworkFn, { Edge, Network, Node } from '../../../../models/NetworkModel'
import TableFn, {
  AttributeName,
  Column,
  Table,
  ValueType,
  ValueTypeName,
} from '../../../../models/TableModel'
import { setCellValue } from '../../../../models/TableModel/impl/columnNames'
import {
  ContinuousMappingFunction,
  DiscreteMappingFunction,
  MappingFunctionType,
  VisualMappingFunction,
  VisualPropertyGroup,
  VisualPropertyName,
  VisualStyle,
} from '../../../../models/VisualStyleModel'
import { cloneVisualStyle } from '../../../../models/VisualStyleModel/impl/visualStyleSetImpl'

const SAMPLE_ID = 'style-preview'

/** Top, bottom left and bottom right; see {@link previewPositions}. */
export const STYLE_SAMPLE_NODE_IDS = ['n1', 'n2', 'n3'] as const
/** The triangle's sides: n1 -> n2, n2 -> n3, n3 -> n1. */
export const STYLE_SAMPLE_EDGE_IDS = ['e1', 'e2', 'e3'] as const

/** The passthrough a thumbnail replaces with labels; see the file comment. */
const NODE_LABEL: VisualPropertyName = 'nodeLabel'
/** Never drawn in a thumbnail; see the file comment. */
const EDGE_LABEL: VisualPropertyName = 'edgeLabel'

/** How a thumbnail image is laid out. */
export interface PreviewLayout {
  /** The image's size, in pixels. */
  width: number
  height: number
  /** Space between the image's edges and the graph, in image pixels. */
  padding: number
  /**
   * Image pixels per unit of node size: at 2, a node 75 wide is 150 pixels
   * wide, and its label and edges are doubled too. A larger zoom shortens the
   * edges to make room. Nodes that do not fit at this zoom are drawn smaller.
   */
  zoom: number
}

/** A node's size as the style draws it, before the zoom. */
export interface PreviewNodeSize {
  width: number
  height: number
}

/** Clear space kept between nodes too large for the zoom, for the edges. */
export const MIN_NODE_GAP = 40

export interface PreviewPosition {
  x: number
  y: number
}

export interface PreviewSample {
  network: Network
  nodeTable: Table
  edgeTable: Table
}

/** The cell values of one column, by element id. Missing ids get no cell. */
type Cells = Map<IdType, ValueType>

interface FilledColumn {
  column: Column
  cells: Cells
}

const INTEGER_TYPES: ReadonlySet<ValueTypeName> = new Set([
  ValueTypeName.Integer,
  ValueTypeName.Long,
  ValueTypeName.ListInteger,
  ValueTypeName.ListLong,
])

const isListType = (type: ValueTypeName): boolean => type.startsWith('list_of_')

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** A column type from a scalar value, for mappings that record none. */
const typeOfValue = (value: ValueType | undefined): ValueTypeName => {
  if (typeof value === 'boolean') return ValueTypeName.Boolean
  if (typeof value === 'number') return ValueTypeName.Double
  return ValueTypeName.String
}

/** Pair element ids with values; an undefined value gets no cell. */
const toCells = (
  ids: readonly IdType[],
  values: Array<ValueType | undefined>,
  type: ValueTypeName,
): Cells => {
  const cells: Cells = new Map()
  ids.forEach((id, i) => {
    const value = values[i]
    if (value === undefined || value === null) return
    // A discrete mapping looks a list up by its first element
    // (createDiscreteMapper), so a one-element list reaches the same key.
    cells.set(id, isListType(type) ? ([value] as ValueType) : value)
  })
  return cells
}

/**
 * The keys a discrete mapping shows on the three elements: the first, the
 * (lower) middle and the last. Fewer than three fill the first elements and
 * leave the rest empty.
 */
const discreteValues = (keys: ValueType[]): ValueType[] => {
  const n = keys.length
  if (n < 3) return keys
  return [keys[0], keys[Math.floor((n - 1) / 2)], keys[n - 1]]
}

const discreteColumn = (
  mapping: DiscreteMappingFunction,
  ids: readonly IdType[],
): FilledColumn => {
  const keys = [...mapping.vpValueMap.keys()].filter(
    (key) => key !== undefined && key !== null,
  )
  const type = mapping.attributeType ?? typeOfValue(keys[0])
  return {
    column: { name: mapping.attribute, type },
    cells: toCells(ids, discreteValues(keys), type),
  }
}

const continuousColumn = (
  mapping: ContinuousMappingFunction,
  ids: readonly IdType[],
): FilledColumn | undefined => {
  const min = mapping.min?.value
  const max = mapping.max?.value
  if (!isFiniteNumber(min) || !isFiniteNumber(max)) return undefined
  const type = mapping.attributeType ?? ValueTypeName.Double
  const rawMid = min + (max - min) / 2
  const mid = INTEGER_TYPES.has(type) ? Math.round(rawMid) : rawMid
  return {
    column: { name: mapping.attribute, type },
    cells: toCells(ids, [min, mid, max], type),
  }
}

/** The column one mapping fills, if it fills any. */
const columnFor = (
  mapping: VisualMappingFunction,
  ids: readonly IdType[],
): FilledColumn | undefined => {
  switch (mapping.type) {
    case MappingFunctionType.Discrete:
      return discreteColumn(mapping as DiscreteMappingFunction, ids)
    case MappingFunctionType.Continuous:
      return continuousColumn(mapping as ContinuousMappingFunction, ids)
    default:
      return undefined
  }
}

/**
 * Build one group's table. Discrete and Continuous mappings fill their columns
 * first, in visual-property order, and the first mapping to name a column
 * wins it: a cell holds one value.
 */
const buildTable = (
  style: VisualStyle,
  group: VisualPropertyGroup,
  ids: readonly IdType[],
): Table => {
  const filled = new Map<AttributeName, FilledColumn>()
  const vps = Object.values(style).filter((vp) => vp.group === group)

  vps.forEach((vp) => {
    const mapping = vp.mapping
    if (mapping === undefined || filled.has(mapping.attribute)) return
    const column = columnFor(mapping, ids)
    if (column !== undefined) filled.set(mapping.attribute, column)
  })

  const rows = new Map<IdType, Record<AttributeName, ValueType>>(
    ids.map((id) => [id, {}]),
  )
  filled.forEach(({ cells }, name) => {
    cells.forEach((value, id) => {
      const row = rows.get(id)
      // setCellValue: a plain assignment to `__proto__` would replace the
      // row's prototype instead of storing the cell.
      if (row !== undefined) setCellValue(row, name, value)
    })
  })

  return TableFn.createTable(
    SAMPLE_ID,
    [...filled.values()].map(({ column }) => column),
    rows,
  )
}

const sizeOrZero = (size: number): number => (Number.isFinite(size) ? size : 0)

/**
 * Node centers for a thumbnail, given the nodes' sizes in
 * {@link STYLE_SAMPLE_NODE_IDS} order: node 1 at the middle of the top edge,
 * nodes 2 and 3 in the bottom corners. The triangle takes the image's
 * proportions and is sized so that, fitted to the image, the nodes' borders
 * touch the padding and the zoom comes out as `layout.zoom`.
 *
 * Nodes too large for that (a continuous size mapping can reach hundreds) keep
 * {@link MIN_NODE_GAP} between them instead, and the fit zooms out.
 */
export const previewPositions = (
  { width, height, padding, zoom }: PreviewLayout,
  nodeSizes: PreviewNodeSize[],
): Record<IdType, PreviewPosition> => {
  const [top, bottomLeft, bottomRight] = STYLE_SAMPLE_NODE_IDS
  const [, w2, w3] = nodeSizes.map((size) => sizeOrZero(size.width))
  const [h1, h2, h3] = nodeSizes.map((size) => sizeOrZero(size.height))
  const bottomHeight = Math.max(h2, h3)

  // Center to center: what the image has room for, less half a node each side
  const dx = Math.max(
    (width - 2 * padding) / zoom - (w2 + w3) / 2,
    (w2 + w3) / 2 + MIN_NODE_GAP,
  )
  const dy = Math.max(
    (height - 2 * padding) / zoom - (h1 + bottomHeight) / 2,
    (h1 + bottomHeight) / 2 + MIN_NODE_GAP,
  )
  return {
    [top]: { x: dx / 2, y: 0 },
    [bottomLeft]: { x: 0, y: dy },
    [bottomRight]: { x: dx, y: dy },
  }
}

/**
 * The graph a thumbnail of `style` is drawn on. Passthrough mappings get no
 * column; draw it with {@link toPreviewStyle}'s copy of the style, and place
 * its nodes with {@link previewPositions}.
 */
export const buildStyleSample = (style: VisualStyle): PreviewSample => {
  const [n1, n2, n3] = STYLE_SAMPLE_NODE_IDS
  const [e1, e2, e3] = STYLE_SAMPLE_EDGE_IDS
  const nodes: Node[] = STYLE_SAMPLE_NODE_IDS.map((id) => ({ id }))
  const edges: Edge[] = [
    { id: e1, s: n1, t: n2 },
    { id: e2, s: n2, t: n3 },
    { id: e3, s: n3, t: n1 },
  ]

  return {
    network: NetworkFn.createNetworkFromLists(SAMPLE_ID, nodes, edges),
    nodeTable: buildTable(
      style,
      VisualPropertyGroup.Node,
      STYLE_SAMPLE_NODE_IDS,
    ),
    edgeTable: buildTable(
      style,
      VisualPropertyGroup.Edge,
      STYLE_SAMPLE_EDGE_IDS,
    ),
  }
}

/** The three nodes' label text, by the Node Label column's type. */
const LABEL_TEXT: Partial<Record<ValueTypeName, [string, string, string]>> = {
  [ValueTypeName.String]: ['Node A', 'Node B', 'Node C'],
  [ValueTypeName.Integer]: ['1', '2', '3'],
  [ValueTypeName.Long]: ['1', '2', '3'],
  [ValueTypeName.Double]: ['0.1', '0.2', '0.3'],
  [ValueTypeName.Boolean]: ['true', 'false', 'true'],
}

/**
 * The copy of `style` a thumbnail draws:
 *
 * - No bypasses: they key off the element ids of one specific network, so on
 *   the preview graph they would miss or paint a meaningless override.
 * - No passthrough mappings, which would need a network's data, so the
 *   properties they drive show their defaults.
 * - A Node Label passthrough becomes a bypass on every node with made-up text
 *   for its column type. A list column gets no label. See the file comment.
 * - No edge labels, whether set by the default or by any mapping: a long one
 *   widens what the renderer fits, which shrinks the nodes again.
 */
export const toPreviewStyle = (style: VisualStyle): VisualStyle => {
  const copy = cloneVisualStyle(style)
  Object.values(copy).forEach((vp) => {
    vp.bypassMap = new Map()
    if (vp.mapping?.type === MappingFunctionType.Passthrough) {
      delete vp.mapping
    }
  })

  const label = style[NODE_LABEL]?.mapping
  if (label?.type === MappingFunctionType.Passthrough) {
    const text = LABEL_TEXT[label.attributeType ?? ValueTypeName.String]
    if (text !== undefined) {
      copy[NODE_LABEL].bypassMap = new Map(
        STYLE_SAMPLE_NODE_IDS.map((id, i) => [id, text[i]]),
      )
    }
  }

  const edgeLabel = copy[EDGE_LABEL]
  if (edgeLabel !== undefined) {
    delete edgeLabel.mapping
    edgeLabel.defaultValue = ''
  }
  return copy
}
