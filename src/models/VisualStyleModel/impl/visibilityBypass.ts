import { IdType } from '../../IdType'
import { Edge, Node } from '../../NetworkModel'
import {
  EdgeVisualPropertyName,
  NodeVisualPropertyName,
} from '../VisualPropertyName'
import { VisibilityType } from '../VisualPropertyValue/VisibilityType'
import { VisualStyle } from '../VisualStyle'

/**
 * Whether a visibility bypass of the style hides a node or an edge: what
 * "Show All" can show again. Elements a mapping or the default hides are
 * not counted, since removing bypasses does not show them.
 */
export const hasHiddenElements = (visualStyle: VisualStyle): boolean =>
  [
    NodeVisualPropertyName.NodeVisibility,
    EdgeVisualPropertyName.EdgeVisibility,
  ].some((vpName) => {
    const bypassMap = visualStyle[vpName]?.bypassMap
    if (bypassMap === undefined) return false
    for (const value of bypassMap.values()) {
      if (value === VisibilityType.None) return true
    }
    return false
  })

/** How many nodes and edges of a network are hidden */
export interface HiddenElementCounts {
  readonly nodes: number
  readonly edges: number
}

/**
 * How many of a network's nodes and edges its visibility bypasses keep off
 * the canvas. An edge of a hidden node is counted even without a bypass of
 * its own, since it is not drawn: a filter about nodes writes none. As in
 * `hasHiddenElements`, elements a mapping or the default hides are not
 * counted, nor are bypasses of elements the network does not have.
 */
export const countHiddenElements = (
  visualStyle: VisualStyle,
  nodes: readonly Node[],
  edges: readonly Edge[],
): HiddenElementCounts => {
  if (!hasHiddenElements(visualStyle)) return { nodes: 0, edges: 0 }
  const nodeBypasses =
    visualStyle[NodeVisualPropertyName.NodeVisibility].bypassMap
  const edgeBypasses =
    visualStyle[EdgeVisualPropertyName.EdgeVisibility].bypassMap
  const isNodeHidden = (id: IdType): boolean =>
    nodeBypasses.get(id) === VisibilityType.None

  return {
    nodes: nodes.filter(({ id }) => isNodeHidden(id)).length,
    edges: edges.filter(
      ({ id, s, t }) =>
        edgeBypasses.get(id) === VisibilityType.None ||
        isNodeHidden(s) ||
        isNodeHidden(t),
    ).length,
  }
}
