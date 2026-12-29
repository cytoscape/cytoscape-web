import { OpaqueAspects } from '../../OpaqueAspectModel/OpaqueAspects'
import {
  ColumnConfiguration,
  TableConfig,
  TableDisplayConfiguration,
} from '../../TableModel/TableDisplayConfiguration'
import { StyleDependencies } from '../../VisualStyleModel'
import { readStyleDependencies } from '../../VisualStyleModel/impl/styleDependenciesImpl'
import {
  VisualEditorProperties,
  VisualStyleOptions,
} from '../../VisualStyleModel/VisualStyleOptions'
import { Cx2 } from '../Cx2'
import { Aspect } from '../Cx2/Aspect'
import { Attribute } from '../Cx2/CoreAspects/Attribute'
import { AttributeDeclarations } from '../Cx2/CoreAspects/AttributeDeclarations'
import { Edge } from '../Cx2/CoreAspects/Edge'
import { EdgeBypasses } from '../Cx2/CoreAspects/EdgeBypasses'
import {
  NetworkAttributes,
  NetworkAttributeValue,
} from '../Cx2/CoreAspects/NetworkAttributes'
import { Node } from '../Cx2/CoreAspects/Node'
import { NodeBypasses } from '../Cx2/CoreAspects/NodeBypasses'
import { VisualProperties } from '../Cx2/CoreAspects/VisualProperties'
import { CoreAspectTag } from '../Cx2/CoreAspectTag'
import { CxValue } from '../Cx2/CxValue'

export const CX_ANNOTATIONS_KEY = '__Annotations'

// Find the aspect by name. CX2 puts the CXVersion descriptor first and status
// last, but a reader must not rely on it: skipping the last entry dropped the
// edges of any file that put status elsewhere (#830).
const getAspect = (cx2: Cx2, aspectTag: string): object[] => {
  for (const aspect of cx2) {
    if (Object.prototype.hasOwnProperty.call(aspect, aspectTag)) {
      return (aspect as Aspect)[aspectTag]
    }
  }

  return []
}

const getVisualProperties = (cx2: Cx2): VisualProperties => {
  const filtered = cx2.filter((entry) => {
    return Object.prototype.hasOwnProperty.call(
      entry,
      CoreAspectTag.VisualProperties,
    )
  })

  if (filtered.length === 0) {
    return {
      visualProperties: [],
    }
  }
  const targetEntry: VisualProperties = filtered[0] as VisualProperties
  return targetEntry
}

const getNodeBypasses = (cx2: Cx2): NodeBypasses => {
  const filtered = cx2.filter((entry) => {
    return Object.prototype.hasOwnProperty.call(
      entry,
      CoreAspectTag.NodeBypasses,
    )
  })

  if (filtered.length === 0) {
    return {
      nodeBypasses: [],
    }
  }

  const targetEntry: NodeBypasses = filtered[0] as NodeBypasses
  return targetEntry
}

const getEdgeBypasses = (cx2: Cx2): EdgeBypasses => {
  const filtered = cx2.filter((entry) => {
    return Object.prototype.hasOwnProperty.call(
      entry,
      CoreAspectTag.EdgeBypasses,
    )
  })

  if (filtered.length === 0) {
    return {
      edgeBypasses: [],
    }
  }

  const targetEntry: EdgeBypasses = filtered[0] as EdgeBypasses
  return targetEntry
}

const getNetworkAttributes = (cx2: Cx2): NetworkAttributeValue[] => {
  const filtered = cx2.filter((entry) => {
    return Object.prototype.hasOwnProperty.call(
      entry,
      CoreAspectTag.NetworkAttributes,
    )
  })

  if (filtered.length === 0) {
    return []
  }

  const targetEntry: NetworkAttributes = filtered[0] as NetworkAttributes
  return targetEntry.networkAttributes
}

const getAttributeDeclarations = (cx2: Cx2): AttributeDeclarations => {
  const filtered = cx2.filter((entry) => {
    return Object.prototype.hasOwnProperty.call(
      entry,
      CoreAspectTag.AttributeDeclarations,
    )
  })

  if (filtered.length === 0) {
    return {
      attributeDeclarations: [
        {
          nodes: {},
          edges: {},
          networkAttributes: {},
        },
      ],
    }
  }

  const targetEntry: AttributeDeclarations =
    filtered[0] as AttributeDeclarations

  return targetEntry
}

type ObjType = 'node' | 'edge'

const getAttributes = (
  cx2: Cx2,
  type: ObjType,
): Map<string, Record<string, CxValue>> => {
  let objs: Node[] | Edge[] = []
  if (type === 'node') {
    objs = getNodes(cx2)
  } else if (type === 'edge') {
    objs = getEdges(cx2)
  }

  const attrs = new Map<string, Record<string, CxValue>>()

  objs.forEach((obj: Node | Edge) => {
    const attr: Attribute | undefined = obj.v

    if (attr !== undefined && attr !== null) {
      attrs.set(obj.id.toString(), attr)
    }
  })

  return attrs
}

const getNodes = (cx2: Cx2): Node[] => {
  return getAspect(cx2, CoreAspectTag.Nodes) as Node[]
}

const getNodeAttributes = (cx2: Cx2): Map<string, Record<string, CxValue>> =>
  getAttributes(cx2, 'node')
const getEdgeAttributes = (cx2: Cx2): Map<string, Record<string, CxValue>> =>
  getAttributes(cx2, 'edge')

const getEdges = (cx2: Cx2): Edge[] => {
  return getAspect(cx2, CoreAspectTag.Edges) as Edge[]
}

/**
 * The `properties` of the first `visualEditorProperties` aspect, as they are
 * in the document, or undefined.
 */
const getRawVisualEditorProperties = (cx2: Cx2): unknown => {
  const entry = cx2.find((aspect) =>
    Object.prototype.hasOwnProperty.call(
      aspect,
      CoreAspectTag.VisualEditorProperties,
    ),
  )
  const values: unknown =
    entry === undefined ? undefined : Object.values(entry)[0]
  const first: unknown = Array.isArray(values) ? values[0] : undefined
  return typeof first === 'object' && first !== null
    ? Object.values(first)[0]
    : undefined
}

/**
 * The options of the document's style (#1155). CX2 has one set of them, for
 * the active style.
 */
const getStyleDependencies = (cx2: Cx2): StyleDependencies =>
  readStyleDependencies(getRawVisualEditorProperties(cx2))

/** What `visualEditorProperties` says of the network: its table display. */
const getVisualEditorProperties = (cx2: Cx2): VisualStyleOptions => {
  const attributeDeclarations =
    getAttributeDeclarations(cx2).attributeDeclarations[0]

  const nodeAttributeNames = Object.keys(attributeDeclarations.nodes || {})
  const edgeAttributeNames = Object.keys(attributeDeclarations.edges || {})

  const nodeColumnConfiguration = nodeAttributeNames.map((attributeName) => ({
    attributeName,
    visible: true,
  }))
  const edgeColumnConfiguration = edgeAttributeNames.map((attributeName) => ({
    attributeName,
    visible: true,
  }))

  const properties = getRawVisualEditorProperties(cx2) as
    | Partial<VisualEditorProperties>
    | null
    | undefined

  // When a CX2 network is imported, every node and edge column must have an
  // entry: the stored ones first, then the columns they do not name. The input
  // is not changed, as it can hold frozen store objects (Duplicate Network).
  const withMissingColumns = (
    table: TableConfig,
    generated: ColumnConfiguration[],
  ): TableConfig => ({
    ...table,
    columnConfiguration: [
      ...table.columnConfiguration,
      ...generated.filter(
        ({ attributeName }) =>
          !table.columnConfiguration.some(
            (c) => c.attributeName === attributeName,
          ),
      ),
    ],
  })

  const stored = properties?.tableDisplayConfiguration
  const tableDisplayConfiguration: TableDisplayConfiguration =
    stored === undefined || stored === null
      ? {
          nodeTable: { columnConfiguration: nodeColumnConfiguration },
          edgeTable: { columnConfiguration: edgeColumnConfiguration },
        }
      : {
          ...stored,
          nodeTable: withMissingColumns(
            stored.nodeTable,
            nodeColumnConfiguration,
          ),
          edgeTable: withMissingColumns(
            stored.edgeTable,
            edgeColumnConfiguration,
          ),
        }

  return {
    visualEditorProperties: { tableDisplayConfiguration },
  }
}

/**
 * Extract optional aspects from CX2
 *
 * Filters out core CX2 aspects and returns only optional/custom aspects.
 *
 * @param cx2 - CX2 data object
 * @returns Array of optional Aspects (opaque aspects)
 */
const getOptionalAspects = (cx2: Cx2): OpaqueAspects[] => {
  const CoreAspectTagValueSet = new Set<string>(
    Object.values(CoreAspectTag) as string[],
  )
  const optionalAspects: OpaqueAspects[] = []
  for (const entry of cx2) {
    if (entry !== undefined) {
      const key = Object.keys(entry)[0]
      if (
        !CoreAspectTagValueSet.has(key) &&
        key !== 'status' &&
        key !== 'CXVersion'
      ) {
        optionalAspects.push(entry as OpaqueAspects)
      }
    }
  }
  return optionalAspects
}

export {
  getAttributeDeclarations,
  getEdgeAttributes,
  getEdgeBypasses,
  getEdges,
  getNetworkAttributes,
  getNodeAttributes,
  getNodeBypasses,
  getNodes,
  getOptionalAspects,
  getStyleDependencies,
  getVisualEditorProperties,
  getVisualProperties,
}
