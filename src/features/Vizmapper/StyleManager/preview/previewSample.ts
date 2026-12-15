/**
 * Builds the tiny graph a style thumbnail is rendered on.
 *
 * Pure model-layer code: no React, no Zustand, no cytoscape. The rendering
 * half lives in renderStylePreview.ts, which is where the DOM dependency is
 * confined so this file stays unit-testable.
 *
 * The graph is built from the STYLE ALONE, never from a network: node 1 on the
 * left, node 2 on the right, and three parallel edges from 1 to 2. Thumbnails
 * used to sample up to 8 nodes of the network being viewed; on any real
 * network those nodes came out too small to see, and the picture showed the
 * network as much as the style.
 *
 * Cytoscape Desktop draws a similar two-node graph but only with default
 * values, so styles that differ in their mappings look the same. Here the
 * table cells are made up from the style's own Discrete and Continuous
 * mappings, so a few mapped values show:
 *
 * - Discrete: node 1 gets the first key, node 2 the last. Edges 1, 2 and 3 get
 *   the first, middle (lower middle for an even count) and last key. With
 *   fewer keys than elements, the first elements get a key each and the rest
 *   no cell, so they draw the mapping default.
 * - Continuous: node 1 gets the minimum, node 2 the maximum. Edges get the
 *   minimum, the midpoint (rounded for an integer column) and the maximum.
 *
 * Passthrough mappings would need real data, so {@link toPreviewStyle} removes
 * them. A Node Label passthrough becomes a bypass on both nodes instead, with
 * made-up text ("Source" and "Target" for a string column): a style can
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

/** Node 1 (left, every edge's source) and node 2 (right, their target). */
export const STYLE_SAMPLE_NODE_IDS = ['n1', 'n2'] as const
/** Three parallel edges from node 1 to node 2. */
export const STYLE_SAMPLE_EDGE_IDS = ['e1', 'e2', 'e3'] as const

/** The passthrough a thumbnail replaces with labels; see the file comment. */
const NODE_LABEL: VisualPropertyName = 'nodeLabel'
/** Never drawn in a thumbnail; see the file comment. */
const EDGE_LABEL: VisualPropertyName = 'edgeLabel'

/** Half the distance between the node centers when the nodes are small. */
export const MIN_HALF_DISTANCE = 60
/** Clear space kept between the two nodes' borders, for the edges. */
const EDGE_GAP = 80

export interface PreviewPosition {
  x: number
  y: number
}

export interface PreviewSample {
  network: Network
  nodeTable: Table
  edgeTable: Table
  /**
   * Positions for the nodes. Kept beside the network rather than in a
   * NetworkView because applyVisualStyle() builds the view itself; the caller
   * stamps these onto the resulting nodeViews. The renderer replaces them with
   * {@link previewPositions} once it knows the nodes' widths.
   */
  positions: Record<IdType, PreviewPosition>
  /**
   * Identifies this sample for cache keys. The sample is a function of the
   * style alone, so every sample has the same key.
   */
  key: string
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
 * The keys a discrete mapping shows: node 1 the first, node 2 the last; edges
 * the first, the (lower) middle and the last. Fewer keys than elements fill
 * the first elements and leave the rest empty.
 */
const discreteValues = (
  keys: ValueType[],
  count: number,
): Array<ValueType | undefined> => {
  const n = keys.length
  if (n < count) return keys
  if (count === 2) return [keys[0], keys[n - 1]]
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
    cells: toCells(ids, discreteValues(keys, ids.length), type),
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
  const values = ids.length === 2 ? [min, max] : [min, mid, max]
  return {
    column: { name: mapping.attribute, type },
    cells: toCells(ids, values, type),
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

/**
 * Node positions that keep {@link EDGE_GAP} between the nodes' borders, so
 * large mapped sizes never overlap and the edges stay visible. Both nodes sit
 * on y = 0; the renderer fits the result into the thumbnail.
 */
export const previewPositions = (
  leftWidth: number,
  rightWidth: number,
): Record<IdType, PreviewPosition> => {
  const left = Number.isFinite(leftWidth) ? leftWidth : 0
  const right = Number.isFinite(rightWidth) ? rightWidth : 0
  const half = Math.max(MIN_HALF_DISTANCE, (left + right) / 4 + EDGE_GAP / 2)
  return {
    [STYLE_SAMPLE_NODE_IDS[0]]: { x: -half, y: 0 },
    [STYLE_SAMPLE_NODE_IDS[1]]: { x: half, y: 0 },
  }
}

/**
 * The graph a thumbnail of `style` is drawn on. Passthrough mappings get no
 * column; draw it with {@link toPreviewStyle}'s copy of the style.
 */
export const buildStyleSample = (style: VisualStyle): PreviewSample => {
  const [n1, n2] = STYLE_SAMPLE_NODE_IDS
  const nodes: Node[] = STYLE_SAMPLE_NODE_IDS.map((id) => ({ id }))
  const edges: Edge[] = STYLE_SAMPLE_EDGE_IDS.map((id) => ({
    id,
    s: n1,
    t: n2,
  }))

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
    positions: previewPositions(0, 0),
    key: SAMPLE_ID,
  }
}

/** Node 1 and node 2's label text, by the Node Label column's type. */
const LABEL_TEXT: Partial<Record<ValueTypeName, [string, string]>> = {
  [ValueTypeName.String]: ['Source', 'Target'],
  [ValueTypeName.Integer]: ['1', '2'],
  [ValueTypeName.Long]: ['1', '2'],
  [ValueTypeName.Double]: ['0.1', '0.2'],
  [ValueTypeName.Boolean]: ['true', 'false'],
}

/**
 * The copy of `style` a thumbnail draws:
 *
 * - No bypasses: they key off the element ids of one specific network, so on
 *   the preview graph they would miss or paint a meaningless override.
 * - No passthrough mappings, which would need a network's data, so the
 *   properties they drive show their defaults.
 * - A Node Label passthrough becomes a bypass on both nodes with made-up text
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
