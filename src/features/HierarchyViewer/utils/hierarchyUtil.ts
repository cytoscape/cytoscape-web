import { HierarchyNode } from 'd3-hierarchy'

import { IdType } from '../../../models/IdType'
import {
  NetworkProperty,
  NetworkSummary,
} from '../../../models/NetworkSummaryModel'
import { Table, ValueType } from '../../../models/TableModel'
import { NodeView } from '../../../models/ViewModel'
import { D3TreeNode } from '../components/CirclePackingLayout/D3TreeNode'
import { CirclePackingView } from '../model/CirclePackingView'
import { HcxMetaData } from '../model/HcxMetaData'
import { HcxMetaTag } from '../model/HcxMetaTag'

/**
 * Checks if a network ID represents a subnetwork (interaction network).
 *
 * Subnetworks are networks that are derived from hierarchical networks (HCX format).
 * They represent interaction networks associated with specific subsystems in a hierarchy.
 *
 * **ID Format**: Subnetworks have IDs in the format `hierarchyId_subsystemId`, where:
 * - `hierarchyId` is the ID of the parent hierarchical network
 * - `subsystemId` is the ID of the subsystem within the hierarchy
 * - The underscore (`_`) is used as a separator
 *
 * **Examples**:
 * - `abc123_def456` → subnetwork (contains underscore)
 * - `hierarchyId_node1` → subnetwork (contains underscore)
 * - `network123` → not a subnetwork (no underscore)
 * - `hierarchyId` → not a subnetwork (no underscore)
 *
 * @param networkId - The network ID to check
 * @returns `true` if the network ID represents a subnetwork, `false` otherwise
 *
 * @example
 * ```typescript
 * isSubnetwork('hierarchyId_subsystemId') // true
 * isSubnetwork('abc_123') // true
 * isSubnetwork('network1') // false
 * isSubnetwork('') // false
 * ```
 */
export const isSubnetwork = (networkId: IdType): boolean => {
  return networkId.includes('_')
}

export const getHcxProps = (
  summaryObject: Record<string, any>,
): HcxMetaData | undefined => {
  const keys: string[] = Object.keys(summaryObject)

  if (keys.length === 0) {
    // in the future, hcx will have more validation/error handling
    return undefined
  }

  if (keys.includes(HcxMetaTag.interactionNetworkUUID)) {
    // This is a hierarchy data with link to an interaction network
    const hcxMetaData: HcxMetaData = {
      interactionNetworkHost: summaryObject[HcxMetaTag.interactionNetworkHost],
      interactionNetworkUUID: summaryObject[HcxMetaTag.interactionNetworkUUID],
      modelFileCount: summaryObject[HcxMetaTag.modelFileCount],
    }

    return hcxMetaData
  }

  return undefined
}

export const isHCX = (summary: NetworkSummary): boolean => {
  if (summary === undefined) {
    return false
  }

  if (summary.properties === undefined || summary.properties.length === 0) {
    return false
  }

  const networkPropObj: Record<string, ValueType> = summary.properties.reduce<{
    [key: string]: ValueType
  }>((acc, prop) => {
    acc[prop.predicateString] = prop.value
    return acc
  }, {})
  const metadata: HcxMetaData | undefined = getHcxProps(networkPropObj)

  return metadata !== undefined
}

const findAllDescendants = (
  root: HierarchyNode<D3TreeNode>,
  targetNodeId: string,
): HierarchyNode<D3TreeNode>[] => {
  let queue: HierarchyNode<D3TreeNode>[] = [root]
  // Find the target node

  let targetNode: HierarchyNode<D3TreeNode> | undefined
  while (queue.length > 0) {
    const node = queue.shift()
    if (node === undefined) {
      continue
    }
    if (node.data.id === targetNodeId) {
      targetNode = node
      break
    }
    if (node.children) {
      const children = node.children as HierarchyNode<D3TreeNode>[]
      queue.push(...children)
    }
  }
  // Collect all descendants
  queue = [targetNode as HierarchyNode<D3TreeNode>]
  const descendants: HierarchyNode<D3TreeNode>[] = []
  while (queue.length > 0) {
    const node = queue.shift()
    if (node === undefined) {
      continue
    }
    descendants.push(node)
    if (node.children) {
      const children = node.children as HierarchyNode<D3TreeNode>[]
      queue.push(...children)
    }
  }
  return descendants
}

const SCALING_FACTOR = 40

/**
 * Canonical decimal form of a member id: `HCX::members` may hold numbers or
 * padded strings (`'0189'`), while node ids are decimal strings (`'189'`).
 * Stripped as text, since going through Number would round a large id.
 */
const memberNodeId = (member: string | number): IdType =>
  String(member).replace(/^0+(?=\d)/, '')

/**
 * Positions for the nodes of a subsystem's interaction network, at the
 * centres of its leaf circles in the Cell View, scaled to network
 * coordinates.
 *
 * A node matches a leaf by name first. A node no name matches, matches a
 * protein ring by member id: when `HCX::members` are numeric ids (MuSIC), the
 * interconnect query returns nodes with those ids and gene-symbol names, so
 * no name matches. Nodes that match neither get no position.
 *
 * Walks `children` rather than calling d3 methods, so `cpViewModel` may be a
 * structured clone posted to a Web Worker.
 */
export const applyCpLayout = (
  cpViewModel: CirclePackingView,
  subsystemNodeId: string,
  interactionNetworkId: IdType,
  interactionNetworkTable: Table,
  nodeViews: Record<string, NodeView>,
): Map<IdType, [number, number]> => {
  // ID format is parentID-node name
  // const cpViewModel = getCpViewModel()
  if (cpViewModel === undefined) {
    return new Map()
  }

  const { hierarchy } = cpViewModel
  if (hierarchy === undefined) {
    return new Map()
  }

  const descendantNodes: HierarchyNode<D3TreeNode>[] = findAllDescendants(
    hierarchy,
    subsystemNodeId,
  )
  const allDescendants: string[] = descendantNodes.map((node) => node.data.id)

  // Filter to get only the leaf nodes
  const leavesInCircle = allDescendants.filter(
    (nodeId: string) => nodeId.split('-').length > 1,
  )

  const cpNodeViews = cpViewModel.nodeViews
  const { rows } = interactionNetworkTable

  // Leaf ids by the node names they match. A leaf id is
  // `<parent>-<name>`, or `<parent>-<n>d-<name>` for a duplicate subsystem
  // node; a name may hold one '-'. When several leaves match a name, the last
  // one wins. Indexed once: scanning every leaf per node took 155 ms on the
  // MuSIC root (Q-41).
  const duplicateSuffix = /^-?\d+d?$/
  const leafByName: Map<string, string> = new Map()
  leavesInCircle.forEach((cpNodeId: string) => {
    const parts: string[] = cpNodeId.split('-')
    const names: string[] = [parts[1], `${parts[1]}-${parts[2]}`]
    if (duplicateSuffix.test(parts[1])) {
      names.push(parts[2], `${parts[2]}-${parts[3]}`)
    }
    names.forEach((name) => leafByName.set(name, cpNodeId))
  })

  const id2name: Map<IdType, string> = new Map()
  Object.keys(nodeViews).forEach((nodeId: string) => {
    const row = rows.get(nodeId)
    if (row === undefined) {
      return
    }
    const cpNodeId: string | undefined = leafByName.get(row.name as string)
    if (cpNodeId !== undefined) {
      id2name.set(nodeId, cpNodeId)
    }
  })

  const positionMap: Map<IdType, [number, number]> = new Map()
  id2name.forEach((nodeName: string, nodeId: string) => {
    const cpNodeView = cpNodeViews[nodeName]
    if (cpNodeView === undefined) {
      return
    } else {
      positionMap.set(nodeId, [
        cpNodeView.x * SCALING_FACTOR,
        cpNodeView.y * SCALING_FACTOR,
      ])
    }
  })

  // Nodes no name matched: match protein rings by member id
  descendantNodes.forEach((node) => {
    const { id, originalId, isMember } = node.data
    // Typed string, but numeric HCX::members arrive as numbers
    if (isMember !== true || originalId === undefined) {
      return
    }
    const nodeId: IdType = memberNodeId(originalId)
    if (
      positionMap.has(nodeId) ||
      nodeViews[nodeId] === undefined ||
      !rows.has(nodeId)
    ) {
      return
    }
    const cpNodeView = cpNodeViews[id]
    if (cpNodeView === undefined) {
      return
    }
    positionMap.set(nodeId, [
      cpNodeView.x * SCALING_FACTOR,
      cpNodeView.y * SCALING_FACTOR,
    ])
  })

  return positionMap
}

/**
 * Check if the current network is a hierarchy or not
 * based on the network summary
 *
 * @param summary - network summary
 *
 * @returns HCX metadata if the network is a hierarchy, otherwise undefined
 *
 */
export const getHcxMetadata = (
  summary: NetworkSummary,
): HcxMetaData | undefined => {
  if (summary === undefined) {
    return undefined
  }
  const networkProps: NetworkProperty[] = summary.properties
  if (networkProps === undefined || networkProps.length === 0) {
    return undefined
  }

  const networkPropObj: Record<string, ValueType> = networkProps.reduce<{
    [key: string]: ValueType
  }>((acc, prop) => {
    acc[prop.predicateString] = prop.value
    return acc
  }, {})
  const metadata: HcxMetaData | undefined = getHcxProps(networkPropObj)

  if (metadata !== undefined) {
    return metadata
  } else {
    return undefined
  }
}
