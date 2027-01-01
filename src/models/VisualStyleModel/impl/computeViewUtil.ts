import { logUi } from '../../../debug'
import { IdType } from '../../IdType'
import type { Edge, Network, Node } from '@/models/NetworkModel'
import { AttributeName, Table, ValueType } from '../../TableModel'
import { EdgeView, NetworkView, NodeView } from '../../ViewModel'
import {
  ContinuousMappingFunction,
  CustomGraphicsType,
  DiscreteMappingFunction,
  EdgeArrowShapeType,
  EdgeFillType,
  Mapper,
  MappingFunctionType,
  NodeLabelPositionType,
  NodeVisualPropertyName,
  PassthroughMappingFunction,
  StyleDependencies,
  VisualMappingFunction,
  VisualProperty,
  VisualPropertyName,
  VisualPropertyValueType,
  VisualStyle,
} from '..'
import {
  CustomGraphicsNameType,
  CustomGraphicsPositionType,
} from '../VisualPropertyValue/CustomGraphicsType'
import {
  computeNodeCustomGraphics,
  CustomGraphicsPair,
  MAX_CHART_NODES,
  NodeCustomGraphicsInput,
} from './customGraphics/customGraphicsLayers'
import {
  getCustomGraphicNodeVps,
  getNonCustomGraphicVps,
} from './customGraphicsImpl'
import {
  DEFAULT_CUSTOM_GRAPHICS_POSITION,
  DEFAULT_CUSTOM_GRAPHICS_SIZE,
} from './defaultVisualStyle'
import { SpecialPropertyName } from './CyjsProperties/CyjsStyleModels/directMappingSelector'
import { isOpenShape, openShapeToFilledShape } from './edgeArrowShapeImpl'
import * as MapperFactory from './mapperFactory'
import { computeNodeLabelPosition } from './nodeLabelPositionMap'
import { DEFAULT_STYLE_DEPENDENCIES } from './styleDependenciesImpl'
import * as VisualStyleFnImpl from './visualStyleFnImpl'

// Build mapping functions from all visual properties
const buildMappers = (vs: VisualStyle): Map<VisualPropertyName, Mapper> => {
  const mappers: Map<VisualPropertyName, Mapper> = new Map()
  const vpNames: VisualPropertyName[] = Object.keys(vs) as VisualPropertyName[]
  vpNames.forEach((vpName: VisualPropertyName) => {
    const vp: VisualProperty<VisualPropertyValueType> = vs[vpName]
    const vmf: VisualMappingFunction | undefined = vp.mapping
    if (vmf !== undefined) {
      let mapper: Mapper
      const mappingType: MappingFunctionType = vmf.type
      if (mappingType === MappingFunctionType.Discrete) {
        mapper = MapperFactory.createDiscreteMapper(
          vmf as DiscreteMappingFunction,
        )
      } else if (mappingType === MappingFunctionType.Continuous) {
        mapper = MapperFactory.createContinuousMapper(
          vmf as ContinuousMappingFunction,
        )
      } else if (mappingType === MappingFunctionType.Passthrough) {
        mapper = MapperFactory.createPassthroughMapper(
          vmf as PassthroughMappingFunction,
        )
      } else {
        throw new Error(`Unknown mapping type for ${vpName}`)
      }

      if (mapper !== undefined) {
        mappers.set(vpName, mapper)
      }
    }
  })
  return mappers
}

/** Inputs to a view computation beyond the network, style and tables. */
export interface NetworkViewOptions {
  /** See `NetworkViewSources.dependencies`. */
  readonly dependencies?: StyleDependencies
  /** See `NetworkViewSources.onChartsHidden`. */
  readonly onChartsHidden?: (chartNodeCount: number) => void
}

/** A node whose chart layers wait on the count of nodes with a chart. */
interface ChartNode {
  readonly input: NodeCustomGraphicsInput
  readonly values: Map<VisualPropertyName, VisualPropertyValueType>
  /** The pairs computed without chart layers. */
  readonly pairs: readonly CustomGraphicsPair[]
}

/** What every node's custom graphics computation shares. */
interface CustomGraphicsContext {
  readonly columns: Table['columns']
  readonly fitted: boolean
  readonly sizeLocked: boolean
  /** Nodes that resolve at least one chart layer. */
  readonly chartNodes: ChartNode[]
  /** Nodes that left out chart layers: above `MAX_CHART_NODES`, all of them. */
  hiddenChartNodes: number
}

const customGraphicsContext = (
  nodeTable: Table,
  { dependencies = DEFAULT_STYLE_DEPENDENCIES }: NetworkViewOptions,
): CustomGraphicsContext => ({
  columns: nodeTable.columns,
  fitted: dependencies.nodeCustomGraphicsSizeSync,
  sizeLocked: dependencies.nodeSizeLocked,
  chartNodes: [],
  hiddenChartNodes: 0,
})

const setPairs = (
  values: Map<VisualPropertyName, VisualPropertyValueType>,
  pairs: readonly CustomGraphicsPair[],
): void => {
  pairs.forEach(([name, value]) => {
    values.set(
      name as VisualPropertyName,
      value as unknown as VisualPropertyValueType,
    )
  })
}

/**
 * Draw the chart layers of every node that has one, unless more than
 * `MAX_CHART_NODES` nodes do. Nodes without a chart do not count, so a large
 * network with charts on a few nodes still draws them.
 */
const drawChartLayers = (context: CustomGraphicsContext): void => {
  const { chartNodes } = context
  if (chartNodes.length > MAX_CHART_NODES) {
    context.hiddenChartNodes = chartNodes.length
    return
  }
  for (const { input, values, pairs } of chartNodes) {
    pairs.forEach(([name]) => values.delete(name as VisualPropertyName))
    setPairs(
      values,
      computeNodeCustomGraphics({ ...input, chartsHidden: false }).pairs,
    )
  }
}

const reportHiddenCharts = (
  context: CustomGraphicsContext,
  options: NetworkViewOptions,
): void => {
  if (context.hiddenChartNodes === 0) return
  logUi.warn(
    `[computeView]: ${context.hiddenChartNodes} nodes have a chart, above ${MAX_CHART_NODES}; chart custom graphics are hidden`,
  )
  options.onChartsHidden?.(context.hiddenChartNodes)
}

/**
 *
 * Utility function to create new network view
 *
 * @param network Network data to be used to create view model
 * @returns NetworkView network view model
 */
export const createNewNetworkView = (
  network: Network,
  vs: VisualStyle,
  nodeTable: Table,
  edgeTable: Table,
  options: NetworkViewOptions = {},
): NetworkView => {
  const mappers = buildMappers(vs)
  const context = customGraphicsContext(nodeTable, options)
  const view: NetworkView = {
    id: network.id,
    values: new Map<VisualPropertyName, VisualPropertyValueType>(),
    nodeViews: nodeViewBuilder(
      network.nodes,
      VisualStyleFnImpl.nodeVisualProperties(vs),
      mappers,
      nodeTable,
      context,
    ),
    edgeViews: edgeViewBuilder(
      network.edges,
      VisualStyleFnImpl.edgeVisualProperties(vs),
      mappers,
      edgeTable,
    ),
    selectedNodes: [],
    selectedEdges: [],
  }
  reportHiddenCharts(context, options)
  return view
}
export const updateNetworkView = (
  network: Network,
  networkView: NetworkView,
  vs: VisualStyle,
  nodeTable: Table,
  edgeTable: Table,
  options: NetworkViewOptions = {},
): NetworkView => {
  // Extract positions from the existing network view
  const { nodeViews } = networkView
  const mappers = buildMappers(vs)
  const context = customGraphicsContext(nodeTable, options)

  const nodeViewCount = Object.keys(nodeViews).length
  const nodeCount = network.nodes.length
  if (nodeViewCount !== nodeCount) {
    logUi.warn(
      `[${updateNetworkView.name}]: nodeViews.length is not same as network.nodes.length`,
      nodeCount,
      nodeViewCount,
    )
  }

  const nextView: NetworkView = {
    id: network.id,
    values: new Map<VisualPropertyName, VisualPropertyValueType>(),
    nodeViews: nodeViewBuilder(
      network.nodes,
      VisualStyleFnImpl.nodeVisualProperties(vs),
      mappers,
      nodeTable,
      context,
      nodeViews,
    ),
    edgeViews: edgeViewBuilder(
      network.edges,
      VisualStyleFnImpl.edgeVisualProperties(vs),
      mappers,
      edgeTable,
    ),
    selectedNodes: networkView.selectedNodes,
    selectedEdges: networkView.selectedEdges,
    // Keep the identity of the view being updated. ViewModelStore.add replaces
    // a view only when its viewId matches; without one it appends a new view,
    // which is how every style or table change used to add a copy (#859).
    ...(networkView.type !== undefined && { type: networkView.type }),
    ...(networkView.viewId !== undefined && { viewId: networkView.viewId }),
  }

  reportHiddenCharts(context, options)
  return nextView
}

const nodeViewBuilder = (
  nodes: Node[],
  visualProps: Array<VisualProperty<VisualPropertyValueType>>,
  mappers: Map<VisualPropertyName, Mapper>,
  nodeTable: Table,
  context: CustomGraphicsContext,
  nodeViews?: Record<IdType, NodeView>,
): Record<IdType, NodeView> => {
  const result: Record<IdType, NodeView> = {}
  const slots = customGraphicSlotVps(visualProps)
  let idx: number = nodes.length
  if (idx !== nodes.length) {
    logUi.info(
      `[${nodeViewBuilder.name}]: # of nodes does not match to the # of node views:`,
    )
  }

  while (idx--) {
    const node = nodes[idx]
    const nodeId = node.id
    const nodeView: NodeView | undefined =
      nodeViews !== undefined ? nodeViews[nodeId] : undefined

    if (nodeView === undefined) {
      logUi.warn(
        `[${nodeViewBuilder.name}]: nodeView is undefined. This might break the view.`,
      )
    }

    const row = nodeTable.rows.get(nodeId) ?? {}
    const values = computeView(node.id, visualProps, mappers, row)
    if (slots !== undefined) {
      addCustomGraphics(nodeId, values, slots, mappers, row, context)
    }
    const nv: NodeView = {
      id: nodeId,
      values,
      x: nodeView !== undefined ? nodeView.x : 0,
      y: nodeView !== undefined ? nodeView.y : 0,
    }
    result[nv.id] = nv
  }
  drawChartLayers(context)
  return result
}

const edgeViewBuilder = (
  edges: Edge[],
  visualProps: Array<VisualProperty<VisualPropertyValueType>>,
  mappers: Map<VisualPropertyName, Mapper>,
  edgeTable: Table,
): Record<IdType, EdgeView> => {
  const result: Record<IdType, EdgeView> = {}
  let idx: number = edges.length

  while (idx--) {
    const edge = edges[idx]
    const ev: EdgeView = {
      id: edge.id,
      values: computeView(
        edge.id,
        visualProps,
        mappers,
        edgeTable.rows.get(edge.id) ?? {},
      ),
    }
    result[ev.id] = ev
  }
  return result
}

const computeNameAndPropertyPairs = (
  vpName: VisualPropertyName,
  value: VisualPropertyValueType,
): [string, VisualPropertyValueType][] => {
  if (vpName === VisualPropertyName.NodeLabelPosition) {
    const computedPosition = computeNodeLabelPosition(
      value as NodeLabelPositionType,
    )
    const { MARGIN_X, MARGIN_Y, JUSTIFICATION } = value as NodeLabelPositionType

    return [
      [
        SpecialPropertyName.NodeLabelHorizontalAlign,
        computedPosition.horizontalAlign,
      ],
      [
        SpecialPropertyName.NodeLabelVerticalAlign,
        computedPosition.verticalAlign,
      ],
      [SpecialPropertyName.NodeLabelMarginX, MARGIN_X],
      [SpecialPropertyName.NodeLabelMarginY, MARGIN_Y],
      [SpecialPropertyName.NodeLabelJustification, JUSTIFICATION],
    ]
  }
  if (
    vpName === VisualPropertyName.EdgeSourceArrowShape ||
    vpName === VisualPropertyName.EdgeTargetArrowShape
  ) {
    const fillPos =
      vpName === VisualPropertyName.EdgeSourceArrowShape
        ? SpecialPropertyName.SourceArrowFill
        : SpecialPropertyName.TargetArrowFill

    return [
      [
        fillPos,
        isOpenShape(value as EdgeArrowShapeType)
          ? EdgeFillType.Hollow
          : EdgeFillType.Filled,
      ],
      [
        vpName,
        isOpenShape(value as EdgeArrowShapeType)
          ? openShapeToFilledShape(value as EdgeArrowShapeType)
          : value,
      ],
    ]
  } else {
    return [[vpName, value]]
  }
}

const computeViewModelStyleProperties = (
  id: IdType,

  vp: VisualProperty<VisualPropertyValueType>,
  mappers: Map<AttributeName, Mapper>,
  row: Record<AttributeName, ValueType>,
) => {
  const { defaultValue, mapping, bypassMap } = vp
  const bypass = bypassMap.get(id)
  let pairsToAdd: [string, VisualPropertyValueType][] = []
  if (bypass !== undefined) {
    pairsToAdd = computeNameAndPropertyPairs(vp.name, bypass)
  } else if (mapping !== undefined) {
    // Mapping is available.
    // TODO: compute mapping
    const attrName: string = mapping.attribute
    const attributeValueAssigned: ValueType | undefined = row[attrName]

    if (attributeValueAssigned !== undefined) {
      const mapper: Mapper | undefined = mappers.get(vp.name)
      if (mapper === undefined) {
        throw new Error(
          `Mapping is defined, but Mapper for ${vp.name} is not found`,
        )
      }
      const computedValue: VisualPropertyValueType = mapper(
        attributeValueAssigned,
      )
      pairsToAdd = computeNameAndPropertyPairs(vp.name, computedValue)
    } else {
      pairsToAdd = computeNameAndPropertyPairs(vp.name, defaultValue)
    }
  } else {
    pairsToAdd = computeNameAndPropertyPairs(vp.name, defaultValue)
  }

  return pairsToAdd
}

const computeView = (
  id: IdType,
  visualProperties: Array<VisualProperty<VisualPropertyValueType>>,
  mappers: Map<AttributeName, Mapper>,
  row: Record<AttributeName, ValueType>,
): Map<VisualPropertyName, VisualPropertyValueType> => {
  const pairs = new Map<VisualPropertyName, VisualPropertyValueType>()

  getNonCustomGraphicVps(visualProperties).forEach(
    (vp: VisualProperty<VisualPropertyValueType>) => {
      const pairsToAdd = computeViewModelStyleProperties(id, vp, mappers, row)
      pairsToAdd.forEach(([computedName, computedValue]) => {
        pairs.set(computedName as VisualPropertyName, computedValue)
      })
    },
  )

  return pairs
}

/** One slot's graphic, Size and Position visual properties. */
interface SlotVps {
  readonly graphic: VisualProperty<VisualPropertyValueType>
  readonly size: VisualProperty<VisualPropertyValueType> | undefined
  readonly position: VisualProperty<VisualPropertyValueType> | undefined
}

/**
 * The nine slots with their Size and Position, in slot order. `undefined`
 * when no slot can draw: every default is `None` and no slot has a bypass or
 * a mapping, so nodes skip the slot computation.
 */
const customGraphicSlotVps = (
  visualProps: Array<VisualProperty<VisualPropertyValueType>>,
): SlotVps[] | undefined => {
  const byName = new Map(visualProps.map((vp) => [vp.name as string, vp]))
  const slots = getCustomGraphicNodeVps(visualProps).map((graphic) => {
    const n = graphic.name.slice(-1)
    return {
      graphic,
      size: byName.get(`nodeImageChartSize${n}`),
      position: byName.get(`nodeImageChartPosition${n}`),
    }
  })
  const active = slots.some(
    ({ graphic }) =>
      graphic.mapping !== undefined ||
      graphic.bypassMap.size > 0 ||
      (graphic.defaultValue as CustomGraphicsType).name !==
        CustomGraphicsNameType.None,
  )
  return active ? slots : undefined
}

/**
 * One visual property's value at one element: bypass, then mapping, then
 * default. A mapped cell that is missing takes the default.
 */
const resolveValue = (
  id: IdType,
  vp: VisualProperty<VisualPropertyValueType>,
  mappers: Map<AttributeName, Mapper>,
  row: Record<AttributeName, ValueType>,
): VisualPropertyValueType => {
  const bypass = vp.bypassMap.get(id)
  if (bypass !== undefined) return bypass
  if (vp.mapping === undefined) return vp.defaultValue
  const cell = row[vp.mapping.attribute]
  if (cell === undefined) return vp.defaultValue
  const mapper = mappers.get(vp.name)
  if (mapper === undefined) {
    logUi.warn(
      `[computeView]: Mapping is defined, but Mapper for ${vp.name} is not found`,
    )
    return vp.defaultValue
  }
  return mapper(cell)
}

/**
 * Returns a function giving a node's `nodeWidth` and `nodeHeight` as
 * `computeView` stores them in `NodeView.values`: bypass, then mapping, then
 * default. For a view whose per-node values are not computed yet, such as a
 * view read back from IndexedDB (`serializeNetworkView` stores none) before
 * the network renders.
 */
export const nodeSizeResolver = (
  vs: VisualStyle,
  nodeTable: Table | undefined,
): ((nodeId: IdType) => { width: number; height: number }) => {
  const mappers = buildMappers(vs)
  const widthVp = vs[NodeVisualPropertyName.NodeWidth]
  const heightVp = vs[NodeVisualPropertyName.NodeHeight]
  return (nodeId) => {
    const row = nodeTable?.rows.get(nodeId) ?? {}
    const size = (vp: VisualProperty<VisualPropertyValueType> | undefined) =>
      vp === undefined ? NaN : Number(resolveValue(nodeId, vp, mappers, row))
    return { width: size(widthVp), height: size(heightVp) }
  }
}

/** One custom graphics slot's Size and Position at one node. */
export interface CustomGraphicsSlotLayout {
  readonly size: number
  readonly position: CustomGraphicsPositionType
}

/** How a node's custom graphics are sized and placed, as Desktop lays them out. */
export interface CustomGraphicsLayout {
  /**
   * `nodeCustomGraphicsSizeSync`, Desktop's "Lock Size to Node": each graphic
   * is the node's size. When false, each is its slot's `size` square.
   */
  readonly fitted: boolean
  /** The nine slots, in slot order: `nodeImageChartSize<n>` and `nodeImageChartPosition<n>`. */
  readonly slots: readonly CustomGraphicsSlotLayout[]
}

/**
 * Returns a function giving a node's custom graphics layout: each slot's Size
 * and Position resolved as `computeView` resolves them (bypass, then mapping,
 * then default), with the network's size-sync setting. For the node graphics
 * render hook, so an app can lay out its graphics the way the slots say.
 */
export const customGraphicsLayoutResolver = (
  vs: VisualStyle,
  visualEditorProperties: Partial<VisualEditorProperties> | undefined,
): ((
  nodeId: IdType,
  row: Record<AttributeName, ValueType>,
) => CustomGraphicsLayout) => {
  const mappers = buildMappers(vs)
  const fitted = customGraphicsSizeSync(visualEditorProperties)
  const byName = new Map(
    Object.values(vs).map((vp) => [
      vp.name as string,
      vp as VisualProperty<VisualPropertyValueType>,
    ]),
  )
  const slotVps = Array.from({ length: 9 }, (_, i) => ({
    size: byName.get(`nodeImageChartSize${i + 1}`),
    position: byName.get(`nodeImageChartPosition${i + 1}`),
  }))
  return (nodeId, row) => ({
    fitted,
    slots: slotVps.map(({ size, position }) => ({
      size: Number(
        size === undefined
          ? DEFAULT_CUSTOM_GRAPHICS_SIZE
          : resolveValue(nodeId, size, mappers, row),
      ),
      position: (position === undefined
        ? DEFAULT_CUSTOM_GRAPHICS_POSITION
        : resolveValue(
            nodeId,
            position,
            mappers,
            row,
          )) as CustomGraphicsPositionType,
    })),
  })
}

/**
 * Add the view model pairs that draw the node's nine custom graphics slots
 * (customGraphicsLayers.ts), without chart layers. A node with a chart layer
 * joins `context.chartNodes`; `drawChartLayers` adds its charts once every
 * node is counted. Reads the node's computed width and height, with
 * `nodeSizeLocked` applied as viewToCyData applies it.
 */
const addCustomGraphics = (
  id: IdType,
  values: Map<VisualPropertyName, VisualPropertyValueType>,
  slots: readonly SlotVps[],
  mappers: Map<AttributeName, Mapper>,
  row: Record<AttributeName, ValueType>,
  context: CustomGraphicsContext,
): void => {
  const height = Number(values.get(NodeVisualPropertyName.NodeHeight))
  const width = context.sizeLocked
    ? height
    : Number(values.get(NodeVisualPropertyName.NodeWidth))
  const input: NodeCustomGraphicsInput = {
    slots: slots.map(({ graphic, size, position }) => ({
      graphic: resolveValue(id, graphic, mappers, row) as CustomGraphicsType,
      size: Number(
        size === undefined
          ? DEFAULT_CUSTOM_GRAPHICS_SIZE
          : resolveValue(id, size, mappers, row),
      ),
      position: (position === undefined
        ? DEFAULT_CUSTOM_GRAPHICS_POSITION
        : resolveValue(
            id,
            position,
            mappers,
            row,
          )) as CustomGraphicsPositionType,
    })),
    width,
    height,
    fitted: context.fitted,
    chartsHidden: true,
    columns: context.columns,
    row,
  }
  const { pairs, hiddenCharts } = computeNodeCustomGraphics(input)
  if (hiddenCharts > 0) context.chartNodes.push({ input, values, pairs })
  setPairs(values, pairs)
}
